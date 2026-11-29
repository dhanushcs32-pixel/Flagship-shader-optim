import * as THREE from 'three';

const PROPS_BASE = './assets/props_v1';
const PROPS_VER = 'v1';

function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
        a |= 0;
        a = (a + 0x6D2B79F5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }

function riverCenterX(z) {
    const d = Math.max(0.0, -85.0 - z);
    const meander = 4.8 * Math.sin(z * 0.015 + 0.35)
        + 2.4 * Math.cos(z * 0.035 - 0.80)
        + 1.1 * Math.sin(z * 0.072 + 1.70);
    return -42.5 + 0.0052 * d * d + meander;
}

function riverHalfW(z) {
    const d = Math.max(0.0, -85.0 - z);
    const slope = 0.0104 * d;
    const varW = 21.5 + 3.6 * Math.sin(z * 0.021 - 0.50) + 1.7 * Math.cos(z * 0.053 + 1.10);
    return varW * Math.min(1.45, Math.hypot(1.0, slope));
}

function boardwalkCenterX(z) {
    const zc = clamp(z, -24.0, 34.0);
    return 0.54 * Math.sin(zc * 0.145) + 0.26 * Math.cos(zc * 0.08 - 0.45);
}

const SDF_SHARED_GLSL = /* glsl */ `
vec3 qrot(vec4 q, vec3 v) {
  return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v);
}
vec3 qrotInv(vec4 q, vec3 v) {
  return v + 2.0 * cross(-q.xyz, cross(-q.xyz, v) + q.w * v);
}

// Exact half-texel-clamped 3D SDF brick fetch (zero trilinear bleed across adjacent bricks!)
float sampleSdfBrick(sampler3D tex, vec3 p, float brickIdx, float maxDist) {
  vec3 uvw = clamp(p * 0.5 + 0.5, vec3(0.5 / 64.0), vec3(63.5 / 64.0));
  float w = (brickIdx + uvw.z) * 0.125;
  float q = textureLod(tex, vec3(uvw.x, uvw.y, w), 0.0).r;
  return (q * 2.0 - 1.0) * maxDist;
}

// Lightweight per-rock 3D angular granite cleavage warp (gives infinite unique silhouettes from 8 bricks!)
float rockCleavageWarp(vec3 p, vec4 seedPh) {
  float s1 = sin(p.x * 5.8 + p.z * 4.3 + seedPh.x) * cos(p.y * 6.4 - p.x * 3.9 + seedPh.y);
  float s2 = sin(p.z * 11.2 - p.y * 9.5 + seedPh.z) * cos(p.x * 10.6 + p.y * 7.8 - seedPh.w);
  // Absolute ridge folds create sharp cleaved stone edges instead of blobby waves
  float ridge = abs(s1) * 0.68 + abs(s2) * 0.32 - 0.42;
  // Fade smoothly near box boundary so displaced granite never clips the [-1, +1]^3 box!
  float edgeD = max(abs(p.x), max(abs(p.y), abs(p.z)));
  float boxSafe = 1.0 - smoothstep(0.76, 0.96, edgeD);
  return ridge * 0.044 * boxSafe;
}

vec2 intersectUnitBox(vec3 ro, vec3 rd) {
  vec3 invD = 1.0 / mix(rd, vec3(1e-6), lessThan(abs(rd), vec3(1e-6)));
  vec3 t0 = (-1.0 - ro) * invD;
  vec3 t1 = ( 1.0 - ro) * invD;
  vec3 tMin = min(t0, t1);
  vec3 tMax = max(t0, t1);
  float tEnter = max(max(tMin.x, max(tMin.y, tMin.z)), 0.0);
  float tExit  = min(tMax.x, min(tMax.y, tMax.z));
  return vec2(tEnter, tExit);
}
`;

const SDF_BOULDER_VERT = /* glsl */ `
precision highp float;

in vec4 aInstPosBrick;  // xyz = world center, w = brick index (0..7)
in vec4 aInstScaleSeed; // xyz = half-extents (sx, sy, sz), w = unique fracture seed
in vec4 aInstQuat;      // xyzw = unit rotation quaternion
in vec4 aInstTintMoss;  // rgb = linear rock tint, a = mossiness (0..1)

out vec3 vLocalPos;
out vec3 vWorldPos;
flat out vec3 vInstPos;
flat out vec3 vInstScale;
flat out vec3 vInvScale;
flat out vec4 vInstQuat;
flat out vec3 vInstTint;
flat out float vBrickIdx;
flat out float vSeed;
flat out float vMoss;
flat out vec3 vRoL;
flat out vec4 vSeedPh;
flat out vec4 vProjRow2;
flat out vec4 vProjRow3;

vec3 qrotV(vec4 q, vec3 v) {
  return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v);
}
vec3 qrotInvV(vec4 q, vec3 v) {
  return v + 2.0 * cross(-q.xyz, cross(-q.xyz, v) + q.w * v);
}

void main() {
  vec3 localScaled = position * aInstScaleSeed.xyz;
  vec3 wp = aInstPosBrick.xyz + qrotV(aInstQuat, localScaled);
  vec3 invScale = 1.0 / max(aInstScaleSeed.xyz, vec3(1e-3));

  vLocalPos  = position;
  vWorldPos  = wp;
  vInstPos   = aInstPosBrick.xyz;
  vInstScale = aInstScaleSeed.xyz;
  vInvScale  = invScale;
  vInstQuat  = aInstQuat;
  vInstTint  = aInstTintMoss.rgb;
  vBrickIdx  = aInstPosBrick.w;
  vSeed      = aInstScaleSeed.w;
  vMoss      = aInstTintMoss.a;
  vRoL       = qrotInvV(aInstQuat, cameraPosition - aInstPosBrick.xyz) * invScale;
  vSeedPh    = aInstScaleSeed.w * vec4(1.7, 2.3, 4.1, 3.1);
  vProjRow2  = vec4(projectionMatrix[0][2], projectionMatrix[1][2], projectionMatrix[2][2], projectionMatrix[3][2]);
  vProjRow3  = vec4(projectionMatrix[0][3], projectionMatrix[1][3], projectionMatrix[2][3], projectionMatrix[3][3]);

  gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
}
`;

const SDF_SHADOW_VERT = /* glsl */ `
precision highp float;

in vec4 aInstPosBrick;
in vec4 aInstScaleSeed;
in vec4 aInstQuat;

out vec3 vLocalPos;
flat out vec3 vInstPos;
flat out vec3 vInstScale;
flat out vec4 vInstQuat;
flat out float vBrickIdx;
flat out vec3 vRoL;
flat out vec3 vRdLOrtho;
flat out vec4 vProjRow2;
flat out vec4 vProjRow3;

vec3 qrotV(vec4 q, vec3 v) {
  return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v);
}
vec3 qrotInvV(vec4 q, vec3 v) {
  return v + 2.0 * cross(-q.xyz, cross(-q.xyz, v) + q.w * v);
}

void main() {
  // Conservative orientation-safe submerged riverbed boulder cull (zero shadow fragments underwater!)
  if (aInstPosBrick.y + length(aInstScaleSeed.xyz) < -0.35) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  vec3 localScaled = position * aInstScaleSeed.xyz;
  vec3 wp = aInstPosBrick.xyz + qrotV(aInstQuat, localScaled);
  vec3 invScale = 1.0 / max(aInstScaleSeed.xyz, vec3(1e-3));

  vLocalPos  = position;
  vInstPos   = aInstPosBrick.xyz;
  vInstScale = aInstScaleSeed.xyz;
  vInstQuat  = aInstQuat;
  vBrickIdx  = aInstPosBrick.w;
  vProjRow2  = vec4(projectionMatrix[0][2], projectionMatrix[1][2], projectionMatrix[2][2], projectionMatrix[3][2]);
  vProjRow3  = vec4(projectionMatrix[0][3], projectionMatrix[1][3], projectionMatrix[2][3], projectionMatrix[3][3]);

  if (vProjRow3.w > 0.5) {
    vec3 rdW = normalize(-vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2]));
    vRdLOrtho = normalize(qrotInvV(aInstQuat, rdW) * invScale);
    vRoL = vec3(0.0);
  } else {
    vRoL = qrotInvV(aInstQuat, cameraPosition - aInstPosBrick.xyz) * invScale;
    vRdLOrtho = vec3(0.0, 0.0, -1.0);
  }
  gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
}
`;

function buildSDFBoulderFrag(cloudShadowChunk) {
    return /* glsl */ `
precision highp float;
precision highp sampler3D;
#define texture2D texture

uniform sampler3D uSdfTex;
uniform float uSdfMaxDist;
uniform sampler2D uBoulderMap;
uniform sampler2D uBoulderNorm;
uniform sampler2D uBoulderRough;
uniform float uHasBoulderPBR;
uniform sampler2D uRiverGravelMap;
uniform sampler2D uCorridorDemTex;
uniform vec4  uCorridorDemBounds;
uniform float uCorridorDemEnabled;

uniform float uTime;
uniform vec3  uSunDir;
uniform vec2  uWindDir;
uniform float uCloudAltLow;
uniform float uCloudScale;
uniform float uCloudCover;
uniform float uCloudShadowStrength;
uniform vec3  uSkyHorizon;
uniform vec3  uSkyHorizonWarm;
uniform vec3  uSkyMid;
uniform vec3  uSkyZenith;
uniform vec3  uSunColor;
uniform float uSunsetFactor;
uniform float uNightFactor;
uniform float uLinearHDR;
uniform vec3  uSunLin;
uniform vec3  uSkyZenLin;
uniform vec3  uSkyHorizLin;
uniform float uSunIntensity;
uniform float uHemiIntensity;
uniform sampler2D uValleyShadowTex;
uniform vec4  uValleyShadowBounds;
uniform float uValleyShadowEnabled;
uniform float uDebugMode;

in vec3  vLocalPos;
in vec3  vWorldPos;
flat in vec3  vInstPos;
flat in vec3  vInstScale;
flat in vec3  vInvScale;
flat in vec4  vInstQuat;
flat in vec3  vInstTint;
flat in float vBrickIdx;
flat in float vSeed;
flat in float vMoss;
flat in vec3  vRoL;
flat in vec4  vSeedPh;
flat in vec4 vProjRow2;
flat in vec4 vProjRow3;

out vec4 fragColor;

${cloudShadowChunk}
${SDF_SHARED_GLSL}

float evalDetailedSdf(vec3 p, float brickIdx, vec4 seedPh, bool useDetail) {
  float d = sampleSdfBrick(uSdfTex, p, brickIdx, uSdfMaxDist);
  if (useDetail && d < 0.085) {
    d += rockCleavageWarp(p, seedPh);
  }
  return d;
}

void main() {
  vec3 toBox = vWorldPos - cameraPosition;
  float boxDist2 = dot(toBox, toBox);
  // Full visibility across the Beas River + top-down overview (fast 10-step trace beyond 38m!)
  if (boxDist2 > 21025.0) discard;
  float boxDist = sqrt(boxDist2);
  vec3 rdW = toBox / max(boxDist, 1e-4);

  // Zero-qrotInv local ray setup: vLocalPos on BackSide proxy box is the exact local exit point!
  vec3 rayL = vLocalPos - vRoL;
  float tMax = length(rayL);
  if (tMax < 1e-5) discard;
  vec3 rdL = rayL / tMax;
  vec3 invD = 1.0 / mix(rdL, vec3(1e-6), lessThan(abs(rdL), vec3(1e-6)));
  vec3 tMin = min((-1.0 - vRoL) * invD, (1.0 - vRoL) * invD);
  float t = max(max(tMin.x, max(tMin.y, tMin.z)), 0.0);
  if (t >= tMax) discard;

  bool useDetail = (boxDist < 24.0);
  float epsHit = mix(0.0022, 0.0055, smoothstep(14.0, 48.0, boxDist));
  bool hit = false;
  vec3 hitL = vRoL + rdL * t;
  int stepsUsed = 0;
  int maxSteps = (boxDist < 38.0) ? 20 : 10;

  for (int i = 0; i < 20; i++) {
    if (i >= maxSteps) break;
    stepsUsed = i + 1;
    hitL = vRoL + rdL * t;
    float dBase = sampleSdfBrick(uSdfTex, hitL, vBrickIdx, uSdfMaxDist);
    float d = dBase;
    if (useDetail && dBase < 0.085) {
      d = dBase + rockCleavageWarp(hitL, vSeedPh);
      if (d < epsHit) { hit = true; break; }
      t += max(d * 0.72, 0.003);
    } else {
      if (d < epsHit) { hit = true; break; }
      t += max(d, 0.004);
    }
    if (t > tMax) break;
  }

  if (!hit) discard;

  // Exact world-space hit position & hardware gl_FragDepth (seamless Beas water, GTAO, SSCS & RC GI!)
  vec3 hitW = vInstPos + qrot(vInstQuat, hitL * vInstScale);
  vec4 viewPos = viewMatrix * vec4(hitW, 1.0);
  float clipZ = dot(vProjRow2, viewPos);
  float clipW = dot(vProjRow3, viewPos);
  gl_FragDepth = clamp((clipZ / clipW) * 0.5 + 0.5, 0.0, 0.999999);

  if (uDebugMode > 0.5) {
    // Pipeline Inspector X-Ray: visualizes SDF step count heatmap (cyan = fast 4 steps, amber = grazing edge)
    float heat = clamp(float(stepsUsed) / 18.0, 0.0, 1.0);
    fragColor = vec4(mix(vec3(0.08, 1.85, 1.45), vec3(2.4, 0.45, 0.12), heat), 1.0);
    return;
  }

  // Exact 4-tap tetrahedron local gradient -> inverse-transpose world normal R * (nL / scale)
  float gEps = useDetail ? 0.0085 : 0.015;
  const vec3 k0 = vec3( 1.0, -1.0, -1.0);
  const vec3 k1 = vec3(-1.0, -1.0,  1.0);
  const vec3 k2 = vec3(-1.0,  1.0, -1.0);
  const vec3 k3 = vec3( 1.0,  1.0,  1.0);
  vec3 nL = normalize(
    k0 * evalDetailedSdf(hitL + k0 * gEps, vBrickIdx, vSeedPh, useDetail) +
    k1 * evalDetailedSdf(hitL + k1 * gEps, vBrickIdx, vSeedPh, useDetail) +
    k2 * evalDetailedSdf(hitL + k2 * gEps, vBrickIdx, vSeedPh, useDetail) +
    k3 * evalDetailedSdf(hitL + k3 * gEps, vBrickIdx, vSeedPh, useDetail)
  );
  vec3 geoNW = normalize(qrot(vInstQuat, nL * vInvScale));

  // Analytical 2-tap SDF crevice Ambient Occlusion (crisp dark rock ledges & cleavage seams!)
  float aoD1 = sampleSdfBrick(uSdfTex, hitL + nL * 0.10, vBrickIdx, uSdfMaxDist);
  float aoD2 = sampleSdfBrick(uSdfTex, hitL + nL * 0.26, vBrickIdx, uSdfMaxDist);
  float sdfAO = pow(clamp((aoD1 / 0.10) * 0.55 + (aoD2 / 0.26) * 0.45, 0.18, 1.0), 1.75);

  // World-space 2K Triplanar Granite Albedo, Normal & Roughness (zero UV seams on infinite-zoom boulders!)
  vec3 tw = abs(geoNW);
  tw = tw * tw * tw * tw;
  tw *= step(vec3(0.02), tw);
  tw /= max(tw.x + tw.y + tw.z, 1e-4);

  vec3 texCoord  = hitW * 0.85 + vec3(vSeed * 0.13, vSeed * 0.07, -vSeed * 0.11);
  vec3 texCoord2 = hitW * 2.45 + vec3(-vSeed * 0.19, vSeed * 0.11, vSeed * 0.17);
  vec3 dtx  = dFdx(texCoord);  vec3 dty  = dFdy(texCoord);
  vec3 dtx2 = dFdx(texCoord2); vec3 dty2 = dFdy(texCoord2);
  vec3 alb = vec3(0.24, 0.23, 0.215);
  float rough = 0.86;
  vec3 N = geoNW;

  if (uHasBoulderPBR > 0.5) {
    vec3 albLo = vec3(0.0);
    float rAccum = 0.0;
    vec3 pert = vec3(0.0);
    if (tw.x > 0.0) {
      albLo  += textureGrad(uBoulderMap,   texCoord.zy, dtx.zy, dty.zy).rgb * tw.x;
      rAccum += textureGrad(uBoulderRough, texCoord.zy, dtx.zy, dty.zy).g * tw.x;
      vec2 nX = textureGrad(uBoulderNorm,  texCoord.zy, dtx.zy, dty.zy).rg * 2.0 - 1.0;
      pert   += vec3(0.0, nX.y, nX.x) * tw.x;
    }
    if (tw.y > 0.0) {
      albLo  += textureGrad(uBoulderMap,   texCoord.xz, dtx.xz, dty.xz).rgb * tw.y;
      rAccum += textureGrad(uBoulderRough, texCoord.xz, dtx.xz, dty.xz).g * tw.y;
      vec2 nY = textureGrad(uBoulderNorm,  texCoord.xz, dtx.xz, dty.xz).rg * 2.0 - 1.0;
      pert   += vec3(nY.x, 0.0, nY.y) * tw.y;
    }
    if (tw.z > 0.0) {
      albLo  += textureGrad(uBoulderMap,   texCoord.xy, dtx.xy, dty.xy).rgb * tw.z;
      rAccum += textureGrad(uBoulderRough, texCoord.xy, dtx.xy, dty.xy).g * tw.z;
      vec2 nZ = textureGrad(uBoulderNorm,  texCoord.xy, dtx.xy, dty.xy).rg * 2.0 - 1.0;
      pert   += vec3(nZ.x, nZ.y, 0.0) * tw.z;
    }
    // High-frequency mineral grain keeps close-up SDF boulders razor-sharp!
    vec2 microUv = (tw.y > 0.5) ? texCoord2.xz : texCoord2.zy;
    vec2 microDx = (tw.y > 0.5) ? dtx2.xz : dtx2.zy;
    vec2 microDy = (tw.y > 0.5) ? dty2.xz : dty2.zy;
    float microGrain = textureGrad(uBoulderMap, microUv, microDx, microDy).g;
    alb = albLo * mix(0.76, 1.22, clamp(microGrain * 1.85, 0.0, 1.0));
    rough = clamp(rAccum * 0.92 + 0.06, 0.42, 0.96);
    vec2 nMicro = (textureGrad(uBoulderNorm, microUv, microDx, microDy).rg * 2.0 - 1.0) * 0.42;
    pert = pert * 1.28 + vec3(nMicro.x, 0.0, nMicro.y) * 0.65;
    pert -= geoNW * dot(pert, geoNW);
    N = normalize(geoNW + pert);
  }

  // Deepen pale granite scan to match rich damp Himalayan river stone
  float rawRockL = dot(alb, vec3(0.2126, 0.7152, 0.0722));
  alb = mix(vec3(rawRockL), alb, 0.55) * vInstTint * 0.54;

  // Seamless Terrain-to-Boulder Skirt Burial + Lush Himalayan Top Moss Cap (from Corridor DEM)
  float contactAO = 1.0;
  if (uCorridorDemEnabled > 0.5) {
    vec2 gbUv = (hitW.xz - uCorridorDemBounds.xy) * uCorridorDemBounds.zw;
    if (gbUv.x >= 0.004 && gbUv.x <= 0.996 && gbUv.y >= 0.004 && gbUv.y <= 0.996) {
      float groundY = texture(uCorridorDemTex, gbUv).r;
      float gbH = hitW.y - groundY;
      vec2 gbN = texture(uCloudNoiseTex, hitW.xz * 0.16 + vec2(hitW.y * 0.08, 0.21)).rg;
      float gbBreak = (gbN.r - 0.5) * 0.18;
      // Tight damp gravel/sand burial collar & dark contact-shadow rim fuse boulders into the floor!
      float skirt = 1.0 - smoothstep(-0.04, 0.22, gbH + gbBreak * 0.65);
      vec3 rawSh = texture(uRiverGravelMap, hitW.xz * 0.35).rgb;
      float shL = dot(rawSh, vec3(0.2126, 0.7152, 0.0722));
      vec3 coolSandSkirt = mix(vec3(shL), rawSh, 0.35) * vec3(0.72, 0.74, 0.78);
      alb = mix(alb, coolSandSkirt, skirt * 0.74);
      contactAO = mix(0.34, 1.0, smoothstep(-0.02, 0.24, gbH));

      // Patchy organic damp moss nestled in rock crevices (never solid flat paint!)
      float mossPatch = texture(uCloudNoiseTex, hitW.xz * 0.62 + vec2(vSeed * 0.03)).b;
      float topMoss = smoothstep(0.66, 0.92, N.y)
                    * smoothstep(0.18, 0.48, gbH)
                    * smoothstep(0.28, 0.75, hitW.y)
                    * smoothstep(0.52, 0.82, gbN.g * 0.55 + mossPatch * 0.45 + (vMoss - 0.5) * 0.22);
      alb = mix(alb, vec3(0.036, 0.056, 0.020), topMoss * 0.62);
      rough = mix(rough, 0.95, topMoss * 0.75);
    }
  }

  // Physical Beas River Capillary Wetness (waterY = -0.35: dark wet granite + glossy water film!)
  float wHeight = (hitW.y - (-0.35)) - texture(uCloudNoiseTex, hitW.xz * 0.12).r * 0.18;
  float wPorous = 1.0 - smoothstep(-0.04, 0.52, wHeight);
  float wFilm   = 1.0 - smoothstep(-0.08, 0.26, wHeight);
  if (wPorous > 0.004) {
    vec3 wetAlb = pow(max(alb, vec3(1e-4)), vec3(1.48)) * 0.54;
    alb = mix(alb, wetAlb, wPorous * 0.90);
    rough = mix(rough, 0.12, wFilm * 0.86);
  }

  // Physically-Based GGX Sun + Alpine Shadow + Cloud Shadow + Cool Sky/Ground IBL
  vec3 V = -rdW;
  vec3 sun = normalize(uSunDir);
  float sunUp = smoothstep(-0.04, 0.14, sun.y) * (1.0 - uNightFactor * 0.92);

  float mtnSunVis = 1.0;
  float canyonAO = 1.0;
  if (uValleyShadowEnabled > 0.5) {
    vec2 vShadUv = (hitW.xz - uValleyShadowBounds.xy) * uValleyShadowBounds.zw;
    if (vShadUv.x >= 0.0 && vShadUv.x <= 1.0 && vShadUv.y >= 0.0 && vShadUv.y <= 1.0) {
      vec2 vs = texture(uValleyShadowTex, vShadUv).rg;
      mtnSunVis = mix(0.08, 1.0, vs.r);
      canyonAO  = vs.g;
    }
  }
  float shadVis = clamp(uCloudShadowStrength * 1.15, 0.0, 0.95);
  float cShad = (sun.y > 0.02 && mtnSunVis > 0.09 && shadVis > 0.005)
    ? roamerCloudShadow(hitW, sun, uCloudAltLow, uTime, uWindDir, uCloudScale, uCloudCover)
    : 0.0;
  float directVis = mtnSunVis * (1.0 - cShad * shadVis);

  float ndl = max(dot(N, sun), 0.0);
  float ndv = max(dot(N, V), 0.001);
  vec3 H = normalize(sun + V);
  float ndh = max(dot(N, H), 0.0);
  float vdh = max(dot(V, H), 0.0);

  // GGX microfacet specular (gives crisp sunlit granite crystals + wet river stone sheen)
  float a = max(rough * rough, 0.04);
  float a2 = a * a;
  float denom = ndh * ndh * (a2 - 1.0) + 1.0;
  float D = a2 / max(3.14159265 * denom * denom, 1e-4);
  float k = (rough + 1.0) * (rough + 1.0) * 0.125;
  float G = (ndv / (ndv * (1.0 - k) + k)) * (ndl / (ndl * (1.0 - k) + k));
  float f0 = mix(0.04, 0.06, wFilm);
  float f1 = max(1.0 - vdh, 0.0);
  float f2 = f1 * f1;
  float F = f0 + (1.0 - f0) * (f2 * f2 * f1);
  float spec = (D * G * F) / max(4.0 * ndv * ndl, 0.001);

  vec3 sunRad = uSunLin * uSunIntensity * sunUp * directVis;
  vec3 direct = ((alb * (1.0 - f0) * (1.0 / 3.14159265)) + vec3(spec)) * sunRad * ndl * mix(0.55, 1.05, sdfAO);

  // Cool alpine sky-dome fill + warm gravel/river bounce + wet dielectric Fresnel reflection
  float upF = clamp(N.y * 0.5 + 0.5, 0.0, 1.0);
  vec3 skyDome = (uSkyZenLin * 0.48 + uSkyHorizLin * 0.30) * (0.36 + uHemiIntensity * 0.52);
  vec3 groundBnc = mix(vec3(0.085, 0.082, 0.078), vec3(0.14, 0.09, 0.05), uSunsetFactor);
  vec3 ambient = alb * mix(groundBnc, skyDome, upF) * (1.0 - uNightFactor * 0.86) * sdfAO * contactAO * mix(1.0, canyonAO, 0.68);

  vec3 R = reflect(-V, N);
  vec3 envRefl = mix(uSkyHorizLin, uSkyZenLin, clamp(R.y * 0.85, 0.0, 1.0)) * (1.0 - uNightFactor * 0.88);
  float ef1 = max(1.0 - ndv, 0.0);
  float ef2 = ef1 * ef1;
  float envFres = f0 + (1.0 - f0) * (ef2 * ef2 * sqrt(ef1));
  vec3 specAmb = envRefl * envFres * (1.0 - rough * 0.85) * (0.35 + 0.65 * wFilm) * sdfAO * contactAO;

  vec3 col = direct + ambient + specAmb;
  fragColor = vec4(max(col, vec3(0.0)), 1.0);
}
`;
}

// Fast 10-step Orthographic/Perspective Shadow Depth Caster (bit-exact Three.js RGBADepthPacking!)
const SDF_SHADOW_FRAG = /* glsl */ `
precision highp float;
precision highp sampler3D;

uniform sampler3D uSdfTex;
uniform float uSdfMaxDist;

in vec3  vLocalPos;
flat in vec3  vInstPos;
flat in vec3  vInstScale;
flat in vec4  vInstQuat;
flat in float vBrickIdx;
flat in vec3  vRoL;
flat in vec3  vRdLOrtho;
flat in vec4 vProjRow2;
flat in vec4 vProjRow3;

out vec4 fragColor;

${SDF_SHARED_GLSL}

const float PackUpscale = 256.0 / 255.0;
const vec3 PackFactors = vec3(256.0 * 256.0 * 256.0, 256.0 * 256.0, 256.0);
const float ShiftRight8 = 1.0 / 256.0;
vec4 packDepthToRGBA(const in float v) {
  vec4 r = vec4(fract(v * PackFactors), v);
  r.yzw -= r.xyz * ShiftRight8;
  return r * PackUpscale;
}

void main() {
  // Support BOTH orthographic DirectionalLight shadow maps AND perspective cameras cleanly (zero fragment qrotInv)!
  vec3 roL;
  vec3 rdL;
  float t;
  float tMax;
  if (vProjRow3.w > 0.5) {
    rdL = vRdLOrtho;
    roL = vLocalPos - rdL * 4.0;
    vec2 tHitBox = intersectUnitBox(roL, rdL);
    if (tHitBox.x >= tHitBox.y) discard;
    t = tHitBox.x;
    tMax = tHitBox.y;
  } else {
    vec3 rayL = vLocalPos - vRoL;
    tMax = length(rayL);
    if (tMax < 1e-5) discard;
    rdL = rayL / tMax;
    roL = vRoL;
    vec3 invD = 1.0 / mix(rdL, vec3(1e-6), lessThan(abs(rdL), vec3(1e-6)));
    vec3 tMin = min((-1.0 - roL) * invD, (1.0 - roL) * invD);
    t = max(max(tMin.x, max(tMin.y, tMin.z)), 0.0);
    if (t >= tMax) discard;
  }
  bool hit = false;
  vec3 hitL = roL + rdL * t;

  for (int i = 0; i < 12; i++) {
    hitL = roL + rdL * t;
    float d = sampleSdfBrick(uSdfTex, hitL, vBrickIdx, uSdfMaxDist);
    if (d < 0.008) { hit = true; break; }
    t += max(d, 0.008);
    if (t > tMax) break;
  }
  if (!hit) discard;

  vec3 hitW = vInstPos + qrot(vInstQuat, hitL * vInstScale);
  vec4 viewPos = viewMatrix * vec4(hitW, 1.0);
  float clipZ = dot(vProjRow2, viewPos);
  float clipW = dot(vProjRow3, viewPos);
  float fragD = clamp((clipZ / clipW) * 0.5 + 0.5, 0.0, 0.999999);
  gl_FragDepth = fragD;
  fragColor = packDepthToRGBA(fragD);
}
`;

export async function createSDFBoulderSystem({
    parentGroup,
    sampleValleyY,
    shoalBoulders = [],
    cloudUniforms,
    valleyShadowUniforms,
    corridorDemUniforms,
    cloudShadowChunk,
    sharedRiverGravelMap,
    pbrPack = null,
}) {
    if (!parentGroup || typeof sampleValleyY !== 'function') return null;

    const [binRes, metaRes] = await Promise.all([
        fetch(`${PROPS_BASE}/boulders_sdf_8x64.bin?v=${PROPS_VER}`),
        fetch(`${PROPS_BASE}/boulders_sdf_meta.json?v=${PROPS_VER}`).catch(() => null),
    ]);
    if (!binRes.ok) {
        throw new Error(`SDF boulder brick fetch failed (${binRes.status})`);
    }
    const [rawBuf, meta] = await Promise.all([
        binRes.arrayBuffer(),
        metaRes?.ok ? metaRes.json().catch(() => null) : null,
    ]);
    const bytes = new Uint8Array(rawBuf);
    const maxDist = meta?.maxDist ?? meta?.max_dist ?? 0.85;

    // 64 x 64 x 512 R8 3D Texture (exact 2.0 MB VRAM!)
    const sdfTex = new THREE.Data3DTexture(bytes, 64, 64, 512);
    sdfTex.format = THREE.RedFormat;
    sdfTex.type = THREE.UnsignedByteType;
    sdfTex.internalFormat = 'R8';
    sdfTex.minFilter = THREE.LinearFilter;
    sdfTex.magFilter = THREE.LinearFilter;
    sdfTex.wrapS = THREE.ClampToEdgeWrapping;
    sdfTex.wrapT = THREE.ClampToEdgeWrapping;
    sdfTex.wrapR = THREE.ClampToEdgeWrapping;
    sdfTex.unpackAlignment = 1;
    sdfTex.generateMipmaps = false;
    sdfTex.colorSpace = THREE.NoColorSpace;
    sdfTex.needsUpdate = true;

    // Generate ~360 varied natural Himalayan boulders (mid-stream shoals + near shore + far shingle bar + hero outcrops)
    const rand = mulberry32(41789);
    const entries = [];
    const tmpEuler = new THREE.Euler();
    const tmpQuat = new THREE.Quaternion();

    const pushBoulder = (wx, wz, rMin, rMax, brickPool, sinkFrac = 0.34, forceY = null) => {
        // Keep boardwalk deck & main leafy walking lane unobstructed
        if (wz > -20.0 && wz < 25.0 && Math.abs(wx - boardwalkCenterX(wz)) < 1.85) return;
        const gy = forceY !== null ? forceY : sampleValleyY(wx, wz);
        if (!Number.isFinite(gy)) return;

        const brick = brickPool[Math.floor(rand() * brickPool.length)];
        const baseR = rMin + rand() * (rMax - rMin);
        const sx = baseR * (0.82 + rand() * 0.46);
        const sz = baseR * (0.80 + rand() * 0.48);
        const sy = baseR * (0.52 + rand() * 0.36);

        // Keep stratified slabs/terraced rocks mostly upright with natural geological tilt
        const isStratified = (brick === 0 || brick === 3 || brick === 6);
        tmpEuler.set(
            (rand() - 0.5) * (isStratified ? 0.28 : 0.72),
            rand() * Math.PI * 2,
            (rand() - 0.5) * (isStratified ? 0.28 : 0.72)
        );
        tmpQuat.setFromEuler(tmpEuler);

        const lum = 0.62 + rand() * 0.44;
        const warm = (rand() - 0.46) * 0.16;
        entries.push({
            x: wx,
            y: gy + sy * (0.58 - sinkFrac),
            z: wz,
            brick,
            sx, sy, sz,
            seed: rand() * 250.0,
            qx: tmpQuat.x, qy: tmpQuat.y, qz: tmpQuat.z, qw: tmpQuat.w,
            r: lum * (1.0 + warm),
            g: lum * (1.0 + warm * 0.35),
            b: lum * (1.02 - warm * 0.85),
            moss: rand(),
        });
    };

    // 1) Exact 1:1 Mid-Stream Shoal & Waterline Boulders matching baked river bow-waves & Kelvin V-wakes!
    for (let i = 0; i < shoalBoulders.length; i++) {
        const [bx, bz, sc] = shoalBoulders[i];
        const gy = sampleValleyY(bx, bz);
        const nearEdge = riverCenterX(bz) + riverHalfW(bz);
        const inWater = bx < nearEdge - 0.3;
        pushBoulder(
            bx, bz,
            sc * 0.68, sc * 0.84,
            inWater ? [0, 2, 4, 5, 7] : [0, 1, 3, 4, 5, 6],
            inWater ? 0.44 : 0.36,
            inWater ? (-0.35 + sc * 0.04) : gy
        );
    }

    // 2) Natural Flood-Sorted Alluvial Shoal Beds (deeply embedded anchor rocks + tight graded companion stone nests!)
    const heroClusters = [
        [-5.2, -15.5], [-8.8, -11.0], [-5.4, -5.5], [-10.5, 0.5],
        [-5.8,  4.8],  [-11.2, 9.2],  [-5.0, 14.2], [-9.2, 19.5],
        [-6.2, 25.5],  [-9.8, 31.0],  [-5.8, 37.5], [-8.8, 44.0],
    ];
    for (const [cx, cz] of heroClusters) {
        // Deeply buried (0.50) anchor boulder surrounded by 5-7 tightly nested smaller river stones!
        pushBoulder(cx, cz, 0.50, 0.92, [0, 2, 4, 5, 6, 7], 0.50);
        const subN = 5 + Math.floor(rand() * 3);
        for (let k = 0; k < subN; k++) {
            const a = rand() * Math.PI * 2;
            const d = 0.52 + Math.pow(rand(), 0.78) * 1.85;
            pushBoulder(cx + Math.cos(a) * d, cz + Math.sin(a) * d, 0.16, 0.44, [0, 2, 4, 5, 7], 0.52);
        }
    }

    // 2B) Trapped River Stones Packed Right Against Washed-Up Driftwood Logs (so logs look caught in flood cobbles!)
    const logTrapSpots = [
        [-3.8, 22.4], [-5.4, 4.2], [-4.2, 37.5], [-8.6, 14.2], [-7.9, 28.6],
    ];
    for (const [lx, lz] of logTrapSpots) {
        for (let k = 0; k < 4; k++) {
            const a = rand() * Math.PI * 2;
            const d = 0.45 + rand() * 1.10;
            pushBoulder(lx + Math.cos(a) * d, lz + Math.sin(a) * d, 0.16, 0.38, [0, 2, 4, 5, 7], 0.52);
        }
    }

    // 3) Waterline-Biased Cobble Bars along the Near Beas Shore (leaves open pale sand/gravel pockets like 160715!)
    for (let i = 0; i < 145; i++) {
        const z = -48.0 + rand() * 118.0;
        const cx = boardwalkCenterX(z);
        const nearBank = riverCenterX(z) + riverHalfW(z);
        // Cluster 75% tightly near the waterline cobble bed, 25% along mid-beach flood bars
        const tShore = rand() < 0.75 ? Math.pow(rand(), 1.85) * 0.45 : (0.35 + rand() * 0.60);
        const x = nearBank - 2.4 + tShore * ((cx - 2.85) - (nearBank - 2.4));
        if (x > cx - 2.85) continue;
        const gy = sampleValleyY(x, z);
        if (gy > 0.98) continue;
        pushBoulder(x, z, 0.16, 0.56, [0, 2, 4, 5, 6, 7], 0.54);
    }

    // 4) Far-Bank Waterline & Shingle Bar Boulders across the Beas (95 rocks)
    for (let i = 0; i < 95; i++) {
        const z = -56.0 + rand() * 145.0;
        const farBank = riverCenterX(z) - riverHalfW(z);
        const x = farBank - 3.8 + rand() * 7.6;
        pushBoulder(x, z, 0.28, 0.78, [0, 2, 4, 5, 6, 7], 0.50);
    }

    // 5) Submerged & Half-Submerged Riverbed Stones across the Beas Channel (visible through dark clear water!)
    for (let i = 0; i < 65; i++) {
        const z = -42.0 + rand() * 118.0;
        const rc = riverCenterX(z);
        const rw = riverHalfW(z);
        const x = rc + (rand() * 2.0 - 1.0) * (rw - 2.0);
        const gy = sampleValleyY(x, z);
        pushBoulder(x, z, 0.26, 0.72, [0, 2, 4, 5, 7], 0.55, Math.min(gy + 0.12, -0.45));
    }

    const count = entries.length;
    const posBrick = new Float32Array(count * 4);
    const scaleSeed = new Float32Array(count * 4);
    const quats = new Float32Array(count * 4);
    const tintMoss = new Float32Array(count * 4);

    let minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9, minZ = 1e9, maxZ = -1e9;
    let maxR = 1.0;
    for (let i = 0; i < count; i++) {
        const e = entries[i];
        posBrick[i * 4] = e.x; posBrick[i * 4 + 1] = e.y; posBrick[i * 4 + 2] = e.z; posBrick[i * 4 + 3] = e.brick;
        scaleSeed[i * 4] = e.sx; scaleSeed[i * 4 + 1] = e.sy; scaleSeed[i * 4 + 2] = e.sz; scaleSeed[i * 4 + 3] = e.seed;
        quats[i * 4] = e.qx; quats[i * 4 + 1] = e.qy; quats[i * 4 + 2] = e.qz; quats[i * 4 + 3] = e.qw;
        tintMoss[i * 4] = e.r; tintMoss[i * 4 + 1] = e.g; tintMoss[i * 4 + 2] = e.b; tintMoss[i * 4 + 3] = e.moss;

        if (e.x < minX) minX = e.x; if (e.x > maxX) maxX = e.x;
        if (e.y < minY) minY = e.y; if (e.y > maxY) maxY = e.y;
        if (e.z < minZ) minZ = e.z; if (e.z > maxZ) maxZ = e.z;
        const r = Math.hypot(e.sx, e.sy, e.sz);
        if (r > maxR) maxR = r;
    }

    const baseBox = new THREE.BoxGeometry(2, 2, 2); // local [-1, +1]^3
    const instGeo = new THREE.InstancedBufferGeometry();
    instGeo.index = baseBox.index;
    instGeo.attributes.position = baseBox.attributes.position;
    instGeo.setAttribute('aInstPosBrick', new THREE.InstancedBufferAttribute(posBrick, 4));
    instGeo.setAttribute('aInstScaleSeed', new THREE.InstancedBufferAttribute(scaleSeed, 4));
    instGeo.setAttribute('aInstQuat', new THREE.InstancedBufferAttribute(quats, 4));
    instGeo.setAttribute('aInstTintMoss', new THREE.InstancedBufferAttribute(tintMoss, 4));
    instGeo.instanceCount = count;
    instGeo.boundingSphere = new THREE.Sphere(
        new THREE.Vector3(0.5 * (minX + maxX), 0.5 * (minY + maxY), 0.5 * (minZ + maxZ)),
        0.5 * Math.hypot(maxX - minX, maxY - minY, maxZ - minZ) + maxR
    );

    const dummyTex = new THREE.DataTexture(new Uint8Array([128, 128, 255, 255]), 1, 1, THREE.RGBAFormat);
    dummyTex.needsUpdate = true;

    const uBoulderMap = { value: pbrPack?.boulder?.map || dummyTex };
    const uBoulderNorm = { value: pbrPack?.boulder?.normalMap || dummyTex };
    const uBoulderRough = { value: pbrPack?.boulder?.roughnessMap || dummyTex };
    const uHasBoulderPBR = { value: pbrPack?.boulder?.map ? 1.0 : 0.0 };
    const sharedSunIntensity = { value: 2.2 };
    const sharedHemiIntensity = { value: 0.45 };
    const sharedDebugMode = { value: 0.0 };

    const sharedKeys = [
        'uTime', 'uSunDir', 'uWindDir', 'uWindOffset',
        'uCloudAltLow', 'uCloudScale', 'uCloudCover', 'uCloudShadowStrength',
        'uCloudNoiseTex', 'uCloudSeed', 'uCloudShape', 'uCloudDynamics',
        'uSkyZenith', 'uSkyMid', 'uSkyHorizon', 'uSkyHorizonWarm',
        'uSunColor', 'uSunsetFactor', 'uNightFactor', 'uLinearHDR',
        'uCloudPre0', 'uCloudPre1', 'uCloudPre2', 'uCloudPreM2',
        'uSunLin', 'uSkyZenLin', 'uSkyHorizLin',
    ];

    const uniforms = {
        uSdfTex: { value: sdfTex },
        uSdfMaxDist: { value: maxDist },
        uBoulderMap,
        uBoulderNorm,
        uBoulderRough,
        uHasBoulderPBR,
        uRiverGravelMap: sharedRiverGravelMap || { value: dummyTex },
        uCorridorDemTex: corridorDemUniforms.uCorridorDemTex,
        uCorridorDemBounds: corridorDemUniforms.uCorridorDemBounds,
        uCorridorDemEnabled: corridorDemUniforms.uCorridorDemEnabled,
        uValleyShadowTex: valleyShadowUniforms.uValleyShadowTex,
        uValleyShadowBounds: valleyShadowUniforms.uValleyShadowBounds,
        uValleyShadowEnabled: valleyShadowUniforms.uValleyShadowEnabled,
        uSunIntensity: sharedSunIntensity,
        uHemiIntensity: sharedHemiIntensity,
        uDebugMode: sharedDebugMode,
    };
    for (const k of sharedKeys) {
        if (cloudUniforms[k]) uniforms[k] = cloudUniforms[k];
    }

    const mat = new THREE.ShaderMaterial({
        glslVersion: THREE.GLSL3,
        vertexShader: SDF_BOULDER_VERT,
        fragmentShader: buildSDFBoulderFrag(cloudShadowChunk),
        uniforms,
        side: THREE.BackSide, // Camera-inside-box immune!
        transparent: false,
        depthWrite: true,
        depthTest: true,
    });
    for (const k of sharedKeys) {
        if (cloudUniforms[k]) mat.uniforms[k] = cloudUniforms[k];
    }

    const depthMat = new THREE.ShaderMaterial({
        glslVersion: THREE.GLSL3,
        vertexShader: SDF_SHADOW_VERT,
        fragmentShader: SDF_SHADOW_FRAG,
        uniforms: {
            uSdfTex: { value: sdfTex },
            uSdfMaxDist: { value: maxDist },
        },
        side: THREE.BackSide,
        transparent: false,
        depthWrite: true,
        depthTest: true,
    });

    const mesh = new THREE.Mesh(instGeo, mat);
    mesh.name = 'SDFRaymarchedRiverBoulders';
    mesh.customDepthMaterial = depthMat;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.frustumCulled = true;
    parentGroup.add(mesh);

    console.info(
        `[UltraSDF] 3D SDF-Brick Boulders active: ${count} infinite-zoom rocks in 1 draw call `
        + `(${count * 12} proxy tris, 2.0 MB R8 3D texture, gl_FragDepth + RGBADepthPacking shadows).`
    );

    return {
        mesh,
        count,
        setPBRPack(pack) {
            if (!pack?.boulder?.map) return;
            uBoulderMap.value = pack.boulder.map;
            if (pack.boulder.normalMap) uBoulderNorm.value = pack.boulder.normalMap;
            if (pack.boulder.roughnessMap) uBoulderRough.value = pack.boulder.roughnessMap;
            uHasBoulderPBR.value = 1.0;
        },
        syncLights(sunIntensity, hemiIntensity) {
            if (Number.isFinite(sunIntensity)) sharedSunIntensity.value = sunIntensity;
            if (Number.isFinite(hemiIntensity)) sharedHemiIntensity.value = hemiIntensity;
        },
        setDebugMode(on) {
            sharedDebugMode.value = on ? 1.0 : 0.0;
        },
        dispose() {
            baseBox.dispose();
            instGeo.dispose();
            mat.dispose();
            depthMat.dispose();
            sdfTex.dispose();
            dummyTex.dispose();
        },
    };
}