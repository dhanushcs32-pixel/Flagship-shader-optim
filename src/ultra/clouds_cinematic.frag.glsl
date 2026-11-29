precision highp float;
precision highp sampler3D;

in vec3 vRayDir;
out vec4 fragColor;

uniform float uTime;
uniform float uFrameIndex;
uniform float uCloudQuality; // 1.0 main pass, 0.5 planar reflection pass
uniform float uSkyDepthCull; // 1.0 in half-res main sky pass -> discards occluded terrain/tree pixels!
uniform sampler2D uSkySceneDepth;
uniform vec2  uSkyFullRes;
uniform vec3  uCamPos;
uniform vec3  uSunDir;
uniform vec2  uWindDir;
uniform vec2  uWindOffset;
uniform float uCloudAltLow;
uniform float uCloudAltHigh;
uniform float uCloudScale;
uniform float uCloudCover;
uniform float uCloudMorphSpeed;
uniform sampler2D uCloudNoiseTex;
uniform sampler3D uCloudBase3D;
uniform sampler3D uCloudDetail3D;
uniform vec4 uCloudSeed;
uniform vec4 uCloudShape;
uniform vec4 uCloudDynamics;
uniform float uRayStrength;
uniform float uHazeDensity;
uniform vec4 uCloudPre0;
uniform vec4 uCloudPre1;
uniform vec4 uCloudPre2;
uniform vec4 uCloudPreM2;

uniform vec3 uSkyZenith;
uniform vec3 uSkyMid;
uniform vec3 uSkyHorizon;
uniform vec3 uSkyHorizonWarm;
uniform vec3 uSunColor;
uniform vec3 uCloudLit;
uniform vec3 uCloudUnderlit;
uniform vec3 uCloudShadow;
uniform vec3 uCloudRimColor;
uniform vec3 uGroundBounce;
uniform float uSunsetFactor;
uniform float uNightFactor;
uniform vec3 uMoonDir;
uniform vec3 uSunLin;
uniform vec3 uCloudPunchLin;

const mat2 ROT37     = mat2(0.7986355, -0.6018150, 0.6018150, 0.7986355);
const float PLANET_R = 450000.0;
const float INV_2R   = 0.5 / PLANET_R;

float hash21(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float noise2D(vec2 p) {
  vec2 i = floor(p);
  vec2 f = p - i;
  vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

// Spatiotemporal golden-ratio Interleaved Gradient Noise (resolved noise-free by 16-frame TAA)
float temporalIGN(vec2 fragCoord, float frameIdx) {
  float ign = fract(52.9829189 * fract(dot(fragCoord, vec2(0.06711056, 0.00583715))));
  return fract(ign + 0.61803398875 * mod(frameIdx, 64.0));
}

vec3 srgbToLin(vec3 c) {
  return pow(max(c, vec3(0.0)), vec3(2.2));
}

float hgNorm(float cosTheta, float g) {
  float g2 = g * g;
  float r = inversesqrt(max(1.0 + g2 - 2.0 * g * cosTheta, 1e-4));
  return (1.0 - g2) * r * r * r;
}

float shellHitDist(float y0, float dirY, float alt) {
  float b = (PLANET_R + y0) * dirY;
  float c = min((y0 - alt) * (2.0 * PLANET_R + y0 + alt), -1.0);
  return max(-b + sqrt(max(b * b - c, 0.0)), 0.0);
}

float shellHeightNorm(float t, float c0, float c1, float baseAlt, float invThick) {
  float u = (INV_2R * t + c1) * t + c0;
  float alt = u * (1.0 - INV_2R * u);
  return (alt - baseAlt) * invThick;
}

vec2 activeWindOff() {
  return (dot(uWindOffset, uWindOffset) > 1e-8 ? uWindOffset : uWindDir * uTime) * 0.18;
}

vec2 layer2Drift(vec2 wOff, float lifeSpeed) {
  return vec2(wOff.x * 0.05 - wOff.y * 0.03, wOff.y * 0.05 + wOff.x * 0.03)
       + vec2(lifeSpeed * uTime, -lifeSpeed * uTime * 0.63);
}

float evalMultiTypeFootprint(
  vec2 uv1, vec2 uv2,
  out float outPeakSeed, out float outPuffToCum, out float outLocalStr
) {
  vec4 n1 = textureLod(uCloudNoiseTex, uv1, 0.0);
  vec4 n2 = textureLod(uCloudNoiseTex, uv2, 0.0);
  outPeakSeed = n1.g * 0.55 + n2.g * 0.45;

  float moisture = n1.a * 0.52 + n2.a * 0.48;
  float spatial  = n2.a * 0.65 + (1.0 - n1.a) * 0.35;
  float ts = clamp((spatial - uCloudPre2.x) * 1.92307692, 0.0, 1.0);
  float tp = clamp((spatial + uCloudPre2.z - 0.16) * 2.77777778, 0.0, 1.0);
  outLocalStr  = mix(ts * ts * (3.0 - 2.0 * ts) * uCloudPre2.y, 1.0, uCloudPre1.w);
  outPuffToCum = mix(tp * tp * (3.0 - 2.0 * tp), 1.0, uCloudPre1.w);

  float smallPuffs = smoothstep(0.36, 0.86, n1.g) * smoothstep(0.26, 0.72, n1.r);
  float medCum     = clamp((mix(n1.r, max(n1.r, n2.r), 0.44) * (0.78 + 0.22 * n2.r) - 0.05) * 1.31578947, 0.0, 1.0);
  float wideStr    = clamp((max(n1.r * 0.54 + n2.a * 0.46, n2.r * 0.60 + n1.a * 0.40) - 0.10) * 1.35135135, 0.0, 1.0);

  float baseField = mix(mix(smallPuffs * 0.78 + medCum * 0.44, medCum, outPuffToCum), wideStr, outLocalStr);
  float lo = uCloudPre1.z + (0.5 - moisture) * mix(0.24, 0.15, outLocalStr);
  float invEdgeW = 1.0 / mix(0.22, 0.28, outLocalStr);
  float tCov = clamp((baseField - lo) * invEdgeW, 0.0, 1.0);
  return tCov * tCov * (3.0 - 2.0 * tCov) * uCloudPre0.w;
}

float evalCloudMaxH(float cov, float cumAmt, float puffToCum, float localStr, float peakSeed) {
  float sm = clamp((cov - 0.08) * (1.0 / 0.68), 0.0, 1.0);
  sm = sm * sm * (3.0 - 2.0 * sm);
  float towerScale = mix(0.54, 1.0, clamp(cumAmt, 0.0, 1.0));

  float puffMax = mix(0.26, 0.50, cov);
  float cumMax  = clamp((mix(0.40, 0.99, sqrt(cov)) + (peakSeed - 0.45) * 0.24 * sm) * towerScale, 0.26, 0.99);
  float strMax  = clamp(mix(0.26, 0.54, cov) + (peakSeed - 0.45) * 0.08 * sm, 0.24, 0.60);

  return clamp(mix(mix(puffMax, cumMax, puffToCum), strMax, localStr), 0.24, 1.0);
}

float heightGradFast(float h, float maxH, float invHb, float invTopSpan) {
  float tb = clamp(h * invHb, 0.0, 1.0);
  float tt = clamp((maxH - h) * invTopSpan, 0.0, 1.0);
  return (tb * tb * (3.0 - 2.0 * tb)) * (tt * tt * (3.0 - 2.0 * tt));
}

// 6-step Schneider / Horizon: Zero Dawn cone-sampled light march + long-range inter-cloud shadow tap
// Step 0 includes 64^3 Detail erosion so individual cauliflower lobes cast soft 3D crease shadows!
float marchConeLight3D(
  vec3 basePos3D, vec3 detPos3D, float h,
  vec3 lStepBase, vec3 lStepDet, float lStepH,
  vec3 coneU, vec3 coneV,
  float invCov, float maxH, float invHb, float invTopSpan,
  float detErodeBase, float distLod, bool highQual
) {
  float tau = 0.0;

  // Step 0 (52m): Base + Detail cauliflower micro self-shadowing
  const float D0 = 52.0;
  float h0 = h + lStepH * D0;
  if (h0 > 0.0 && h0 < maxH) {
    float bc0 = textureLod(uCloudBase3D, basePos3D + lStepBase * D0, distLod * 0.6).r;
    float c0  = clamp(1.0 - (1.0 - bc0) * invCov, 0.0, 1.0) * heightGradFast(h0, maxH, invHb, invTopSpan);
    if (highQual && distLod < 0.75 && c0 > 0.02) {
      float df0 = textureLod(uCloudDetail3D, detPos3D + lStepDet * D0, distLod * 0.7).r;
      float e0  = (1.0 - df0) * detErodeBase * mix(0.32, 1.0, smoothstep(0.04, 0.34, h0 / maxH)) * (1.0 - c0 * 0.50);
      c0 = clamp((c0 - e0) / max(1.0 - e0, 0.12), 0.0, 1.0);
    }
    tau += c0 * 0.92;
  }

  // Steps 1..4: widening cone taps for soft multi-turret cumulus self-shadowing
  const float D1 = 128.0;
  float h1 = h + lStepH * D1;
  if (h1 > 0.0 && h1 < maxH) {
    vec3 off1 = lStepBase * D1 + (coneU * 0.24 + coneV * 0.16) * 0.04;
    float bc1 = textureLod(uCloudBase3D, basePos3D + off1, min(distLod + 0.35, 1.4)).r;
    tau += clamp(1.0 - (1.0 - bc1) * invCov, 0.0, 1.0) * heightGradFast(h1, maxH, invHb, invTopSpan) * 1.12;
  }

  const float D2 = 260.0;
  float h2 = h + lStepH * D2;
  if (h2 > 0.0 && h2 < maxH) {
    vec3 off2 = lStepBase * D2 + (-coneU * 0.32 + coneV * 0.28) * 0.07;
    float bc2 = textureLod(uCloudBase3D, basePos3D + off2, min(distLod + 0.70, 1.8)).r;
    tau += clamp(1.0 - (1.0 - bc2) * invCov, 0.0, 1.0) * heightGradFast(h2, maxH, invHb, invTopSpan) * 1.38;
  }

  const float D3 = 480.0;
  float h3 = h + lStepH * D3;
  if (h3 > 0.0 && h3 < maxH) {
    vec3 off3 = lStepBase * D3 + (coneU * 0.18 - coneV * 0.40) * 0.10;
    float bc3 = textureLod(uCloudBase3D, basePos3D + off3, min(distLod + 1.1, 2.1)).r;
    tau += clamp(1.0 - (1.0 - bc3) * invCov, 0.0, 1.0) * heightGradFast(h3, maxH, invHb, invTopSpan) * 1.65;
  }

  if (highQual) {
    const float D4 = 780.0;
    float h4 = h + lStepH * D4;
    if (h4 > 0.0 && h4 < maxH) {
      vec3 off4 = lStepBase * D4 + (-coneU * 0.36 - coneV * 0.24) * 0.14;
      float bc4 = textureLod(uCloudBase3D, basePos3D + off4, min(distLod + 1.5, 2.5)).r;
      tau += clamp(1.0 - (1.0 - bc4) * invCov, 0.0, 1.0) * heightGradFast(h4, maxH, invHb, invTopSpan) * 1.85;
    }

    // Step 5 (3x cone length): distant neighbor cloud inter-shadowing
    const float D5 = 1350.0;
    float h5 = h + lStepH * D5;
    if (h5 > 0.0 && h5 < maxH) {
      float bc5 = textureLod(uCloudBase3D, basePos3D + lStepBase * D5, 2.5).r;
      tau += clamp(1.0 - (1.0 - bc5) * invCov, 0.0, 1.0) * heightGradFast(h5, maxH, invHb, invTopSpan) * 1.60;
    }
  }

  return tau;
}

void main() {
  if (uSkyDepthCull > 0.5) {
    ivec2 maxPx = ivec2(uSkyFullRes) - ivec2(1);
    ivec2 b = ivec2(gl_FragCoord.xy) * 2;
    float d0 = texelFetch(uSkySceneDepth, clamp(b,                ivec2(0), maxPx), 0).r;
    float d1 = texelFetch(uSkySceneDepth, clamp(b + ivec2(-1,-1), ivec2(0), maxPx), 0).r;
    float d2 = texelFetch(uSkySceneDepth, clamp(b + ivec2( 2,-1), ivec2(0), maxPx), 0).r;
    float d3 = texelFetch(uSkySceneDepth, clamp(b + ivec2(-1, 2), ivec2(0), maxPx), 0).r;
    float d4 = texelFetch(uSkySceneDepth, clamp(b + ivec2( 2, 2), ivec2(0), maxPx), 0).r;
    if (max(d0, max(max(d1, d2), max(d3, d4))) < 0.99985) discard;
  }

  vec3 rd = normalize(vRayDir);
  vec3 sun = normalize(uSunDir);
  vec3 moon = dot(uMoonDir, uMoonDir) > 1e-4 ? normalize(uMoonDir) : vec3(-0.415, 0.356, -0.837);
  vec3 skyMidCol = dot(uSkyMid, uSkyMid) > 1e-6 ? uSkyMid : mix(uSkyHorizon, uSkyZenith, 0.45);
  vec3 skyWarmCol = dot(uSkyHorizonWarm, uSkyHorizonWarm) > 1e-6 ? uSkyHorizonWarm : uSkyHorizon;
  vec3 cloudUnderCol = dot(uCloudUnderlit, uCloudUnderlit) > 1e-6 ? uCloudUnderlit : uCloudLit;
  vec3 cloudRimCol = dot(uCloudRimColor, uCloudRimColor) > 1e-6 ? uCloudRimColor : uSunColor;
  float hazeAmp = clamp(uHazeDensity > 0.001 ? uHazeDensity : 0.55, 0.0, 1.0);
  bool highQual = (uCloudQuality > 0.75);

  // 1. Physical Linear-HDR Multi-Band Sky Gradient + Limb-Darkened Sun Disc
  float elev = clamp(rd.y, 0.0, 1.0);
  vec2 rdH = normalize(rd.xz + vec2(1e-5));
  vec2 sunH = normalize(sun.xz + vec2(1e-5));
  float sunHorizAlign = max(dot(rdH, sunH), 0.0);
  float logSunHoriz = log2(max(sunHorizAlign, 1e-5)); // shared log2 for all azimuth powers
  float horizonBand = exp(-elev * mix(5.2, 2.7, uSunsetFactor));
  float warmGlow = exp2(logSunHoriz * mix(2.4, 1.35, uSunsetFactor)) * horizonBand;

  vec3 horizDirCol = mix(uSkyHorizon, skyWarmCol, clamp(warmGlow * (0.42 + 0.54 * uSunsetFactor) + uSunsetFactor * 0.20, 0.0, 1.0));
  float dayHumid = (1.0 - uSunsetFactor) * (1.0 - uNightFactor) * hazeAmp;
  horizDirCol = mix(horizDirCol, vec3(0.84, 0.89, 0.94), dayHumid * 0.32 * exp(-elev * 7.5));

  vec3 skySrgb = mix(horizDirCol, skyMidCol, smoothstep(0.0, 0.36, elev));
  skySrgb = mix(skySrgb, uSkyZenith, smoothstep(0.22, 0.86, elev));

  // Twilight arch opposite the setting sun: cool Earth-shadow wedge below pink Belt of Venus
  if (uSunsetFactor > 0.02 && rd.y > -0.02) {
    float antiSun = max(-dot(rdH, sunH), 0.0);
    float anti2 = antiSun * antiSun;
    float hs = 0.045 + 0.085 * uSunsetFactor;
    float wedge = 1.0 - smoothstep(0.45 * hs, hs, elev);
    float belt  = smoothstep(0.55 * hs, hs + 0.03, elev) * (1.0 - smoothstep(hs + 0.03, hs + 0.30, elev));
    float twVis = anti2 * uSunsetFactor * (1.0 - uNightFactor * 0.82);
    skySrgb = mix(skySrgb, vec3(0.22, 0.28, 0.45), wedge * twVis * 0.42);
    skySrgb += vec3(0.20, 0.08, 0.13) * belt * twVis;
  }

  float sunCos = dot(rd, sun);
  float sunDot = max(sunCos, 0.0);
  float sd2  = sunDot * sunDot;
  float sd4  = sd2 * sd2;
  float sd8  = sd4 * sd4;
  float sd9  = sd8 * sunDot;
  float sd16 = sd8 * sd8;
  float sd20 = sd16 * sd4;
  float sd32 = sd16 * sd16;
  float sd64 = sd32 * sd32;

  float sunAbove = smoothstep(-0.10, 0.03, sun.y);
  float sunCloudVis = smoothstep(-0.15, 0.03, sun.y);
  float discVis = smoothstep(-0.022, 0.012, sun.y) * smoothstep(-0.008, 0.018, rd.y);
  float mieGlow = sd9  * (0.10 + 0.18 * uSunsetFactor) * sunAbove
                + sd64 * (0.18 + 0.16 * uSunsetFactor) * sunAbove;
  float discCore = smoothstep(0.99968, 0.99988, sunDot) * discVis;
  float discHalo = smoothstep(0.99920, 0.99972, sunDot) * discVis;

  vec3 skyLin = srgbToLin(skySrgb) * mix(1.42, 1.18, uSunsetFactor);
  skyLin += uSunLin * (mieGlow * 1.95 + discHalo * 3.2 + discCore * 14.0) * (1.0 - uNightFactor * 0.94);

  // Analytic Milky Way + magnitude/color-temp stars + moon with subtle earthshine
  float moonVis = smoothstep(0.28, 0.72, max(uNightFactor, uSunsetFactor * 0.65)) * smoothstep(0.02, 0.14, moon.y);
  if (rd.y > 0.02 && (uNightFactor > 0.08 || uSunsetFactor > 0.35)) {
    float starVis = smoothstep(0.18, 0.85, uNightFactor) * smoothstep(0.04, 0.30, rd.y);
    if (starVis > 0.005) {
      // Subtle tilted Himalayan night Milky Way band with central dust rift
      if (uNightFactor > 0.35) {
        vec3 galN = normalize(vec3(0.60, 0.46, -0.65));
        vec3 galU = normalize(cross(vec3(0.0, 1.0, 0.0), galN));
        vec3 galV = cross(galN, galU);
        float gLat = dot(rd, galN);
        vec2 gCoord = vec2(atan(dot(rd, galV), dot(rd, galU)), gLat) * vec2(2.6, 5.2);
        float mwPatch = noise2D(gCoord) * 0.60 + noise2D(gCoord * 2.3 + vec2(4.1, 7.3)) * 0.40;
        float dustRift = 1.0 - 0.58 * exp(-180.0 * gLat * gLat) * smoothstep(0.32, 0.74, noise2D(gCoord * 3.1 + vec2(11.2, 2.7)));
        float mwGlow = exp(-34.0 * gLat * gLat) * dustRift * smoothstep(0.25, 0.82, mwPatch);
        skyLin += mix(vec3(0.028, 0.036, 0.062), vec3(0.062, 0.056, 0.072), mwPatch) * mwGlow * smoothstep(0.35, 0.85, uNightFactor) * starVis;
      }

      vec2 starGrid = floor((rd.xz / max(rd.y + 0.35, 0.25)) * 220.0);
      float sh = hash21(starGrid);
      if (sh > 0.9935) {
        float twinkle = 0.65 + 0.35 * sin(uTime * (2.5 + fract(sh * 91.7) * 4.0) + sh * 62.0);
        float uMag = fract(sh * 43.17);
        float mag = 0.55 + 0.45 * uMag * uMag;
        float temp = fract(sh * 127.3);
        vec3 starCol = mix(vec3(1.0, 0.78, 0.56), mix(vec3(0.96, 0.97, 1.0), vec3(0.72, 0.84, 1.0), smoothstep(0.45, 1.0, temp)), smoothstep(0.0, 0.55, temp));
        skyLin += starCol * smoothstep(0.9935, 0.9995, sh) * twinkle * starVis * (2.6 * mag);
      }
    }
    if (moonVis > 0.01) {
      float mDot = dot(rd, moon);
      if (mDot > 0.90) {
        skyLin += vec3(0.75, 0.82, 0.96) * pow(mDot, 180.0) * 0.32 * moonVis;
      }
      if (mDot > 0.99965) {
        vec3 mRight = normalize(cross(vec3(0.0, 1.0, 0.0), moon));
        vec3 mUp = cross(moon, mRight);
        vec2 mUv = vec2(dot(rd - moon, mRight), dot(rd - moon, mUp)) / 0.0145;
        float r2 = dot(mUv, mUv);
        if (r2 < 1.0) {
          float cut = length(mUv - vec2(0.42, 0.22));
          float cres = smoothstep(0.72, 0.86, cut) * smoothstep(1.0, 0.82, r2);
          float earthshine = smoothstep(1.0, 0.84, r2) * (1.0 - cres);
          skyLin += vec3(0.07, 0.09, 0.14) * earthshine * moonVis;
          skyLin = mix(skyLin, vec3(2.2, 2.05, 1.85), cres * moonVis * 0.95);
        }
      }
    }
  }

  vec3 col = skyLin;

  // 2. Feathery Cirrus + Mackerel Altocumulus + Blue-Noise Temporally Accumulated 128^3 3D Clouds
  if (rd.y > -0.008) {
    float horizonFade = smoothstep(-0.006, 0.024, rd.y);
    float highHorizonFade = smoothstep(0.010, 0.085, rd.y);
    float shapeLen = dot(uCloudShape, uCloudShape);
    float cumAmt  = shapeLen > 0.001 ? uCloudShape.x : 0.82;
    float strAmt  = shapeLen > 0.001 ? uCloudShape.y : 0.35;
    float altoAmt = shapeLen > 0.001 ? uCloudShape.z : 0.48;
    float cirrAmt = shapeLen > 0.001 ? uCloudShape.w : 0.42;

    float baseAlt    = max(uCloudAltLow, uCamPos.y + 340.0);
    float cloudThick = 1120.0;
    float topAlt     = baseAlt + cloudThick;
    float altoAlt    = topAlt + 1250.0;
    float highAlt    = max(uCloudAltHigh, altoAlt + 1600.0);

    float tEnter = shellHitDist(uCamPos.y, rd.y, baseAlt);
    float tExit  = shellHitDist(uCamPos.y, rd.y, topAlt);
    float dAlto  = min(shellHitDist(uCamPos.y, rd.y, altoAlt), 58000.0);
    float dHigh  = min(shellHitDist(uCamPos.y, rd.y, highAlt), 74000.0);

    vec2 wUnit = normalize(uWindDir + vec2(1e-5));
    mat2 windBasis = mat2(wUnit.x, -wUnit.y, wUnit.y, wUnit.x);
    vec2 wOff = activeWindOff();

    // 2A. High Cirrus ice filaments
    if (cirrAmt > 0.03 && rd.y > 0.01) {
      vec2 cirrXZ = uCamPos.xz + rd.xz * dHigh;
      mat2 jetRot = mat2(0.8829, -0.4695, 0.4695, 0.8829) * windBasis;
      vec2 cirrUv = jetRot * (cirrXZ * (uCloudScale * 0.11) - wOff * 1.45) + uCloudSeed.zw * 0.73;
      vec2 cirrFlow = (texture(uCloudNoiseTex, cirrUv * 0.28 + vec2(0.19, 0.63)).rg - 0.5) * 0.18;
      vec2 stretched = (cirrUv + cirrFlow) * vec2(0.26, 1.25);
      float patchMask = smoothstep(0.32, 0.78, texture(uCloudNoiseTex, ROT37 * (cirrUv * 0.42) + uCloudSeed.xy).a);
      float streak1 = texture(uCloudNoiseTex, stretched).r;
      float streak2 = texture(uCloudNoiseTex, ROT37 * (stretched * 1.65) + uCloudSeed.xy * 1.7).b;
      float cirrMask = smoothstep(0.46, 0.88, streak1 * 0.60 + streak2 * 0.40) * patchMask;
      if (cirrMask > 0.005) {
        vec3 cirrCol = mix(
          mix(skyMidCol, uCloudLit, 0.86),
          mix(cloudUnderCol, cloudRimCol, 0.45 + 0.45 * exp2(logSunHoriz * 1.8)),
          clamp(uSunsetFactor * 1.2, 0.0, 1.0)
        );
        cirrCol = mix(cirrCol, vec3(0.08, 0.11, 0.18), uNightFactor * 0.88);
        vec3 cirrLin = srgbToLin(cirrCol) * mix(1.55, 1.45, uSunsetFactor);
        col = mix(col, cirrLin, cirrMask * cirrAmt * mix(0.34, 0.62, uSunsetFactor) * highHorizonFade);
      }
    }

    // 2B. Mid-High Altocumulus cloudlets
    if (altoAmt > 0.03 && rd.y > 0.01) {
      vec2 altoXZ = uCamPos.xz + rd.xz * dAlto;
      mat2 altoRot = mat2(0.9511, -0.3090, 0.3090, 0.9511) * windBasis;
      vec2 altoUv = altoRot * (altoXZ * (uCloudScale * 0.20) - wOff * 1.22) + uCloudSeed.xy * 1.31;
      vec4 a1 = texture(uCloudNoiseTex, altoUv * vec2(1.05, 1.35));
      vec4 a2 = texture(uCloudNoiseTex, ROT37 * (altoUv * 0.618) + uCloudSeed.zw + vec2(uTime * 0.004, -uTime * 0.003));
      float altoPatch = smoothstep(0.32, 0.74, a1.a * 0.55 + a2.a * 0.45);
      float altoRipples = smoothstep(0.34, 0.78, a1.b * 0.62 + a2.b * 0.38) * altoPatch * altoAmt;
      if (altoRipples > 0.005) {
        float altoSunLit = clamp(1.0 - texture(uCloudNoiseTex, altoUv * vec2(1.05, 1.35) + altoRot * sunH * 0.025).b * 0.78, 0.0, 1.0);
        vec3 altoDay = mix(mix(skyMidCol, uCloudShadow, 0.42), uCloudLit, 0.38 + 0.62 * altoSunLit);
        vec3 altoSunset = mix(mix(uCloudShadow, skyMidCol, 0.35), mix(cloudUnderCol, cloudRimCol, 0.58), clamp(altoSunLit * 1.18 * sunCloudVis, 0.0, 1.0));
        vec3 altoCol = mix(altoDay, altoSunset, clamp(uSunsetFactor * 1.15, 0.0, 1.0));
        altoCol = mix(altoCol, vec3(0.07, 0.09, 0.16), uNightFactor * 0.88);
        vec3 altoLin = srgbToLin(altoCol) * mix(1.55, 1.45, uSunsetFactor);
        col = mix(col, altoLin, altoRipples * mix(0.42, 0.74, uSunsetFactor) * highHorizonFade);
      }
    }

    // 2C. Temporally Jittered 128^3 + 64^3 Volumetric Cloudscape with 6-Step Cone Lighting
    float maxReach = 62000.0;
    if (tEnter < maxReach && max(cumAmt, strAmt) > 0.02) {
      float tEnd = min(tExit, min(tEnter + 20000.0, maxReach));
      float marchSpan = max(tEnd - tEnter, 1.0);

      float c0 = uCamPos.y * (1.0 + uCamPos.y * INV_2R);
      float c1 = (1.0 + uCamPos.y / PLANET_R) * rd.y;
      float invThick = 1.0 / cloudThick;

      float sizeScale = uCloudDynamics.x > 0.01 ? uCloudDynamics.x : 1.0;
      float uvPerMeter = uCloudPre0.x;
      float baseTileM = 2200.0 * sizeScale;
      float detTileM  = 500.0 * sizeScale;
      float uvToBase  = 1.0 / (uvPerMeter * baseTileM);
      float uvToDet   = 1.0 / (uvPerMeter * detTileM);

      vec2 uvOrig = uCamPos.xz * uvPerMeter - uCloudPre0.yz;
      vec2 uvDir  = rd.xz * uvPerMeter;
      mat2 M2 = mat2(uCloudPreM2.xy, uCloudPreM2.zw);
      vec2 uv1Orig = uvOrig + uCloudSeed.xy;
      vec2 uv2Orig = M2 * uvOrig - uCloudPre1.xy + uCloudSeed.zw;
      vec2 uv2Dir  = M2 * uvDir;

      vec2 baseOrig = uvOrig * uvToBase + uCloudSeed.xy * 0.5;
      vec2 baseDir  = uvDir * uvToBase;
      vec2 detOrig  = ROT37 * (uvOrig * uvToDet) + uCloudSeed.zw;
      vec2 detDir   = ROT37 * (uvDir * uvToDet);
      float thickToBase = cloudThick / baseTileM;
      float thickToDet  = cloudThick / detTileM;
      float morphOff = uTime * (uCloudMorphSpeed > 0.0001 ? uCloudMorphSpeed : 0.0035) * 0.20;

      // Hoisted lighting invariants + tangent cone basis for 6-step cone light-marching
      float moonWeight = smoothstep(0.42, 0.88, uNightFactor);
      vec3 sunMarchDir = normalize(vec3(sun.x, max(sun.y, 0.16), sun.z));
      vec3 lightDir    = normalize(mix(sunMarchDir, moon, moonWeight));
      float lightCos   = mix(sunCos, dot(rd, moon), moonWeight);
      float lightDot   = max(lightCos, 0.0);
      float lightVis   = mix(sunCloudVis, moonVis, moonWeight);
      bool lightOn     = (lightVis > 0.005);

      vec3 lightStepBase = vec3(lightDir.x, lightDir.z, lightDir.y) / baseTileM;
      vec2 lightDetXZ    = ROT37 * (lightDir.xz / detTileM);
      vec3 lightStepDet  = vec3(lightDetXZ.x, lightDetXZ.y, lightDir.y / detTileM);
      float lightStepH   = lightDir.y * invThick;

      vec3 lAxis = normalize(vec3(lightDir.x, lightDir.z, lightDir.y));
      vec3 coneU = normalize(cross(abs(lAxis.z) < 0.9 ? vec3(0.0, 0.0, 1.0) : vec3(1.0, 0.0, 0.0), lAxis));
      vec3 coneV = cross(lAxis, coneU);

      // Dual-lobe Henyey-Greenstein phase (crisp silver linings + bright sunlit creases)
      float hgFwd  = clamp(hgNorm(lightCos, 0.70) * 0.16, 0.0, 2.20);
      float hgBack = clamp(hgNorm(lightCos, -0.24) * 0.30, 0.0, 0.90);
      float phase  = mix(hgBack, hgFwd, 0.65) * lightVis;

      float extEighth = mix(0.76, 0.58, uSunsetFactor) * 0.125;
      float powderWeight = 0.52 * (1.0 - lightDot);
      float sunAlignW = 0.38 + 0.62 * exp2(logSunHoriz * 1.25);

      vec3 daySkyFill    = mix(uSkyHorizon, skyMidCol, 0.48) * 0.86;
      vec3 sunsetSkyFill = mix(skyMidCol, skyWarmCol, 0.34) * 0.92;
      vec3 nightSkyFill  = mix(uSkyZenith, uSkyHorizon, 0.35) * 0.55 + vec3(0.022, 0.030, 0.056);
      vec3 skyFillCol    = mix(mix(daySkyFill, sunsetSkyFill, uSunsetFactor), nightSkyFill, moonWeight);

      vec3 dayBellyCol    = mix(uCloudShadow, mix(uSkyHorizon, skyMidCol, 0.5), 0.26);
      vec3 sunsetBellyCol = mix(uCloudShadow * 1.15, mix(skyMidCol, skyWarmCol, 0.26), 0.44);
      vec3 nightBellyCol  = mix(uSkyZenith, uSkyHorizon, 0.28) * 0.38 + vec3(0.015, 0.020, 0.038);
      vec3 baseShadowTint = mix(mix(dayBellyCol, sunsetBellyCol, uSunsetFactor), nightBellyCol, moonWeight);

      vec3 nightLitCol = vec3(0.24, 0.32, 0.50);
      vec3 nightRimCol = vec3(0.48, 0.60, 0.86);
      vec3 cityGlow    = mix(uGroundBounce * 0.09, vec3(0.024, 0.019, 0.018), moonWeight);
      vec3 activeRimCol = mix(cloudRimCol, nightRimCol, moonWeight);
      float rimScale = mix((0.28 + 0.96 * uSunsetFactor) * sunCloudVis, 0.46 * moonVis, moonWeight);

      // Spatiotemporal blue-noise jitter + footprint-aware empty-space stride (never skips clouds vertically)
      float jitter = temporalIGN(gl_FragCoord.xy, uFrameIndex);
      float stepMul = highQual ? 1.0 : 1.75;
      float fineDt = clamp((24.0 + tEnter * 0.0024) * stepMul, 24.0, 125.0);
      float horizLen = max(length(rd.xz), 1e-4);
      float footStride = min(240.0 / horizLen, 150.0 / max(abs(rd.y), 0.15));
      float coarseDt = clamp(max((80.0 + marchSpan * 0.011) * stepMul, min(footStride, 260.0)), fineDt * 2.0, 320.0);
      float t = tEnter + jitter * fineDt;
      float tPrev = tEnter;
      float tConfirm = -1.0;
      bool inEnvelope = false;
      int emptyRun = 0;
      int frameParity = int(mod(uFrameIndex, 2.0));
      int denseHitIdx = 0;
      float cachedTau = 1.5;
      bool hasCachedTau = false;

      vec3 accumLight = vec3(0.0);
      float T = 1.0;
      float weightedDist = 0.0;
      float weightSum = 0.0;

      int maxSteps = highQual ? 46 : 24;
      for (int i = 0; i < 46; i++) {
        if (i >= maxSteps || t > tEnd) break;

        float h = shellHeightNorm(t, c0, c1, baseAlt, invThick);
        if (h <= 0.0 || h >= 1.0) {
          if (inEnvelope && t > tConfirm) {
            emptyRun++;
            if (emptyRun >= 3) inEnvelope = false;
          }
          tPrev = t;
          if (inEnvelope) {
            t += fineDt;
          } else {
            t += coarseDt;
            coarseDt = min(coarseDt * 1.04, 420.0);
          }
          continue;
        }

        float peakSeed, puffToCum, localStr;
        float cov = evalMultiTypeFootprint(
          uv1Orig + uvDir * t, uv2Orig + uv2Dir * t,
          peakSeed, puffToCum, localStr
        );
        float maxH = (cov > 0.006) ? evalCloudMaxH(cov, cumAmt, puffToCum, localStr, peakSeed) : 0.0;

        if (cov <= 0.006 || h >= maxH) {
          if (inEnvelope) {
            if (t > tConfirm) {
              emptyRun++;
              if (emptyRun >= 3) inEnvelope = false;
            }
            tPrev = t;
            t += fineDt;
          } else {
            tPrev = t;
            t += coarseDt;
            coarseDt = min(coarseDt * 1.04, 420.0);
          }
          continue;
        }

        // Exact 2D-envelope entry lock + tConfirm prevents any ping-pong gaps
        if (!inEnvelope) {
          float loT = tPrev;
          float hiT = t;
          float m1 = 0.5 * (loT + hiT);
          float hm1 = shellHeightNorm(m1, c0, c1, baseAlt, invThick);
          if (hm1 > 0.0 && hm1 < 1.0) {
            float pk1, p2c1, ls1;
            float cov1 = evalMultiTypeFootprint(uv1Orig + uvDir * m1, uv2Orig + uv2Dir * m1, pk1, p2c1, ls1);
            if (cov1 > 0.006 && hm1 < evalCloudMaxH(cov1, cumAmt, p2c1, ls1, pk1)) hiT = m1; else loT = m1;
          } else {
            loT = m1;
          }
          inEnvelope = true;
          emptyRun = 0;
          fineDt = clamp((24.0 + hiT * 0.0024) * stepMul, 24.0, 125.0);
          tConfirm = hiT;
          t = max(tEnter, loT) + jitter * fineDt;
          tPrev = t;
          continue;
        }
        emptyRun = 0;

        float invHb      = 1.0 / mix(0.13, 0.21, localStr);
        float invTopSpan = 1.0 / max(maxH * (1.0 - mix(0.58, 0.52, localStr)), 0.06);
        float hGrad      = heightGradFast(h, maxH, invHb, invTopSpan);

        float distLod = clamp(log2(max(t * (1.0 / 9200.0), 1.0)), 0.0, 1.35);
        vec3 basePos3D = vec3(baseOrig + baseDir * t, h * thickToBase);
        float baseCloud = textureLod(uCloudBase3D, basePos3D, distLod * 0.75).r;

        float invCov = 1.0 / clamp(0.18 + cov * 0.88, 0.18, 1.0);
        float cloud = clamp(1.0 - (1.0 - baseCloud) * invCov, 0.0, 1.0) * hGrad;

        if (cloud > 0.004) {
          float detErodeBase = mix(mix(0.56, 0.50, puffToCum), 0.24, localStr);
          vec3 detPos3D = vec3(detOrig + detDir * t, h * thickToDet - morphOff);
          float highFbm = textureLod(uCloudDetail3D, detPos3D, distLod).r;
          float hCarve = mix(0.30, 1.0, smoothstep(0.04, 0.34, h / maxH));
          float e = (1.0 - highFbm) * detErodeBase * hCarve * (1.0 - cloud * 0.48);
          float d = clamp((cloud - e) / max(1.0 - e, 0.12), 0.0, 1.0);

          if (d > 0.004) {
            // Subtle S-curve sharpens outer cauliflower puffs while preserving interior density
            d = mix(d, d * d * (3.0 - 2.0 * d), 0.35);
            float directScat = 0.0;
            float primaryLit = 0.0;
            float tau = 1.5;
            float z2 = 0.72;
            float z3 = 0.68;

            if (lightOn) {
              // TAA-alternated alternate-step light reuse (~48% fewer 6-tap cone marches; zero flicker under TAA)
              if (!hasCachedTau || ((denseHitIdx & 1) == frameParity)) {
                cachedTau = marchConeLight3D(
                  basePos3D, detPos3D, h,
                  lightStepBase, lightStepDet, lightStepH,
                  coneU, coneV,
                  invCov, maxH, invHb, invTopSpan,
                  detErodeBase, distLod, highQual
                );
                hasCachedTau = true;
              }
              tau = cachedTau;
              denseHitIdx++;
              float z = exp(-tau * extEighth);
              z2 = z * z;
              z3 = z2 * z;
              float z4 = z2 * z2;
              float oct0 = z4 * z4;
              float multiScat = clamp(oct0 * 0.72 + 0.38 * z3 + 0.14 * z, 0.0, 1.12);
              float powder = 1.0 - exp(-2.0 * max(d * 2.4 + tau * 0.26, 0.04));
              float powderMix = mix(1.0, 2.0 * powder, powderWeight);
              primaryLit = oct0 * powderMix;
              directScat = clamp(multiScat * mix(1.0, 0.60 + 0.65 * powder, 0.48), 0.0, 1.0);
            }

            float hRel = clamp(h / maxH, 0.0, 1.0);
            float overheadMass = clamp((maxH - h) * (0.35 + 0.65 * cov) * 1.25, 0.0, 1.0);
            float depthShade = mix(0.52, 1.0, z3);
            float rawBaseAO = mix(1.0, mix(0.46, 0.90, smoothstep(0.0, 0.68, hRel)), overheadMass) * depthShade;
            float baseAO = mix(rawBaseAO, max(rawBaseAO, 0.68), uSunsetFactor * 0.70 * (1.0 - moonWeight));

            vec3 shadowCol = mix(baseShadowTint * baseAO, skyFillCol, 0.22 + 0.28 * hRel) + cityGlow * (1.0 - hRel);

            float underMask = clamp((1.0 - hRel * 0.68) * sunAlignW, 0.0, 1.0);
            vec3 daySunLit  = mix(uCloudLit, cloudUnderCol, uSunsetFactor * (0.46 + 0.50 * underMask));
            vec3 litTint    = mix(daySunLit, nightLitCol, moonWeight);

            float underAfterglow = (1.0 - hRel) * sunAlignW * uSunsetFactor * sunCloudVis * (1.0 - moonWeight);
            float litW = clamp(directScat * 0.90 * (0.14 + 0.86 * lightVis)
                             + hRel * 0.12 * lightVis
                             + underAfterglow * 0.34 * z2, 0.0, 1.0);
            vec3 stepCol = mix(shadowCol, litTint, litW);

            float thinEdge = 1.0 - smoothstep(0.18, 0.80, d);
            float rimGlow = thinEdge * (0.30 + 0.70 * primaryLit) * rimScale;
            stepCol += activeRimCol * (phase * primaryLit * (0.36 + 0.64 * thinEdge) + rimGlow * 0.38);

            float extinctionK = mix(0.015, 0.010, localStr);
            float alpha = 1.0 - exp(-d * fineDt * extinctionK);
            accumLight += T * alpha * stepCol;
            weightedDist += T * alpha * t;
            weightSum += T * alpha;
            T *= (1.0 - alpha);
            if (T < 0.02) {
              T = 0.0;
              break;
            }
          }
        }

        tPrev = t;
        t += fineDt;
        fineDt = min(fineDt * 1.035, 130.0);
      }

      float cloudAlpha = clamp((1.0 - T) / 0.98, 0.0, 1.0);
      if (cloudAlpha > 0.002) {
        vec3 cloudRgb = accumLight / max(1.0 - T, 1e-4);
        float thinEdgeTrans = smoothstep(0.05, 0.42, T) * (1.0 - smoothstep(0.62, 0.98, T));
        float sunPunch = sd20 * thinEdgeTrans * sunAbove * (1.0 - uNightFactor * 0.90);

        vec3 cloudLin = srgbToLin(cloudRgb) * mix(1.75, 1.52, uSunsetFactor);
        cloudLin += uCloudPunchLin * sunPunch * 3.0;

        float avgDist = weightedDist / max(weightSum, 1e-4);
        float distFade = 1.0 - smoothstep(42000.0, maxReach, avgDist);
        float aerialMix = clamp((1.0 - exp(-max(avgDist - 7000.0, 0.0) * mix(0.000024, 0.000044, hazeAmp))), 0.0, 0.68);
        vec3 horizLin = srgbToLin(horizDirCol) * mix(1.42, 1.18, uSunsetFactor);
        vec3 aerialCol = mix(horizLin, skyLin, 0.72);
        cloudLin = mix(cloudLin, aerialCol, aerialMix);

        col = mix(col, cloudLin, cloudAlpha * horizonFade * distFade);
      }
    }
  }

  fragColor = vec4(max(col, vec3(0.0)), 1.0);
}