precision highp float;
precision highp sampler3D;

in vec3 vRayDir;
out vec4 fragColor;

uniform float uTime;
uniform vec3  uCamPos;
uniform vec3  uSunDir;
uniform vec2  uWindDir;
uniform vec2  uWindOffset;
uniform float uCloudAltLow;
uniform float uCloudAltHigh;
uniform float uCloudScale;
uniform float uCloudCover;
uniform float uCloudShadowStrength;
uniform float uFishbowlShadowStrength;
uniform float uCloudMorphSpeed;
uniform sampler2D uCloudNoiseTex;
uniform sampler3D uCloudBase3D;
uniform sampler3D uCloudDetail3D;
uniform vec4 uCloudSeed;
uniform vec4 uCloudShape;
uniform vec4 uCloudDynamics;
uniform float uRayStrength;
uniform float uHazeDensity;
uniform float uNearRadius;
uniform float uFarRadius;
uniform float uBaseElevation;
uniform float uRimBlend;
uniform float uFogDisabled;
uniform sampler2D uCityMapTex;
uniform vec4 uCityMapBounds;
uniform int   uSteps;
uniform int   uOctaves;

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
uniform float uLinearHDR;

const mat2 ROT_SCALED = mat2(1.616, 1.212, -1.212, 1.616);
const mat2 ROT37      = mat2(0.7986355, -0.6018150, 0.6018150, 0.7986355);
const float PLANET_R  = 450000.0;
const float INV_2R    = 0.5 / PLANET_R;

float hash21(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float ignNoise(vec2 fragCoord) {
  return fract(52.9829189 * fract(dot(fragCoord, vec2(0.06711056, 0.00583715))));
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

float mountainFbm3(vec2 p) {
  float v = 0.5714 * noise2D(p);
  p = ROT_SCALED * p + vec2(13.7, 7.3);
  v += 0.2857 * noise2D(p);
  p = ROT_SCALED * p + vec2(13.7, 7.3);
  v += 0.1429 * noise2D(p);
  return v;
}

float hgNorm(float cosTheta, float g) {
  float g2 = g * g;
  float r = inversesqrt(max(1.0 + g2 - 2.0 * g * cosTheta, 1e-4));
  return (1.0 - g2) * r * r * r;
}

vec3 softShoulder(vec3 c, float knee) {
  vec3 lo = min(c, vec3(knee));
  vec3 hi = max(c - vec3(knee), vec3(0.0));
  float m = max(1.0 - knee, 0.05);
  return lo + m * (hi / (hi + m));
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

// Rigid World-Space Multi-Type Weather Footprint (matches cloud_shadow_chunk.glsl 1:1; zero rayWarp squiggles)
float evalMultiTypeFootprint(
  vec2 uv1, vec2 uv2, float cumAmt, float strAmt, float coverScale, float lowPresFade,
  out float outPeakSeed, out float outPuffToCum, out float outLocalStr
) {
  vec4 n1 = textureLod(uCloudNoiseTex, uv1, 0.0);
  vec4 n2 = textureLod(uCloudNoiseTex, uv2, 0.0);
  outPeakSeed = n1.g * 0.55 + n2.g * 0.45;

  float moisture = n1.a * 0.52 + n2.a * 0.48;
  float spatial  = n2.a * 0.65 + (1.0 - n1.a) * 0.35;
  float strRatio = clamp(strAmt / max(cumAmt + strAmt, 0.001), 0.0, 1.0);

  outLocalStr  = (cumAmt < 0.03)
    ? 1.0
    : clamp(smoothstep(0.56 - strRatio * 0.56, 1.08 - strRatio * 0.56, spatial) * smoothstep(0.02, 0.18, strRatio), 0.0, 1.0);
  outPuffToCum = (cumAmt < 0.03)
    ? 1.0
    : smoothstep(0.16, 0.52, spatial + (cumAmt - 0.58) * 0.35);

  float smallPuffs = smoothstep(0.36, 0.86, n1.g) * smoothstep(0.26, 0.72, n1.r);
  float medCum     = clamp((mix(n1.r, max(n1.r, n2.r), 0.44) * (0.78 + 0.22 * n2.r) - 0.05) / 0.76, 0.0, 1.0);
  float wideStr    = clamp((max(n1.r * 0.54 + n2.a * 0.46, n2.r * 0.60 + n1.a * 0.40) - 0.10) / 0.74, 0.0, 1.0);

  float baseField = mix(mix(smallPuffs * 0.78 + medCum * 0.44, medCum, outPuffToCum), wideStr, outLocalStr);
  float lo = mix(0.62, 0.15, coverScale) + (0.5 - moisture) * mix(0.24, 0.15, outLocalStr);
  float invEdgeW = 1.0 / mix(0.22, 0.28, outLocalStr);
  float tCov = clamp((baseField - lo) * invEdgeW, 0.0, 1.0);
  return tCov * tCov * (3.0 - 2.0 * tCov) * lowPresFade;
}

// Flat physical LCL base (h=0) with varied cloud-top heights across puffs, cumulus congestus, and stratocumulus
float evalCloudMaxH(float cov, float cumAmt, float puffToCum, float localStr, float peakSeed) {
  float sm = clamp((cov - 0.08) * (1.0 / 0.68), 0.0, 1.0);
  sm = sm * sm * (3.0 - 2.0 * sm);
  float towerScale = mix(0.52, 1.0, clamp(cumAmt, 0.0, 1.0));

  float puffMax = mix(0.26, 0.48, cov);
  float cumMax  = clamp((mix(0.38, 0.98, sqrt(cov)) + (peakSeed - 0.45) * 0.22 * sm) * towerScale, 0.26, 0.99);
  float strMax  = clamp(mix(0.26, 0.54, cov) + (peakSeed - 0.45) * 0.08 * sm, 0.24, 0.60);

  return clamp(mix(mix(puffMax, cumMax, puffToCum), strMax, localStr), 0.24, 1.0);
}

float heightGradFast(float h, float maxH, float invHb, float invTopSpan) {
  float tb = clamp(h * invHb, 0.0, 1.0);
  float tt = clamp((maxH - h) * invTopSpan, 0.0, 1.0);
  return (tb * tb * (3.0 - 2.0 * tb)) * (tt * tt * (3.0 - 2.0 * tt));
}

// Fast 3-tap isotropic R8 3D light-march (zero detail fetch inside light loop -> ~2x faster on Intel iGPU)
float marchLight3D(
  vec3 basePos3D, float h, vec3 lightStepBase, float lightStepH,
  float invCov, float maxH, float invHb, float invTopSpan, float distLod
) {
  float tau = 0.0;

  const float D0 = 85.0;
  float h0 = h + lightStepH * D0;
  if (h0 > 0.0 && h0 < maxH) {
    float bc0 = textureLod(uCloudBase3D, basePos3D + lightStepBase * D0, distLod * 0.85).r;
    tau += clamp(1.0 - (1.0 - bc0) * invCov, 0.0, 1.0) * heightGradFast(h0, maxH, invHb, invTopSpan) * 1.15;
  }

  const float D1 = 240.0;
  float h1 = h + lightStepH * D1;
  if (h1 > 0.0 && h1 < maxH) {
    float bc1 = textureLod(uCloudBase3D, basePos3D + lightStepBase * D1, min(distLod + 0.7, 1.8)).r;
    tau += clamp(1.0 - (1.0 - bc1) * invCov, 0.0, 1.0) * heightGradFast(h1, maxH, invHb, invTopSpan) * 1.65;
  }

  const float D2 = 580.0;
  float h2 = h + lightStepH * D2;
  if (h2 > 0.0 && h2 < maxH) {
    float bc2 = textureLod(uCloudBase3D, basePos3D + lightStepBase * D2, min(distLod + 1.3, 2.3)).r;
    tau += clamp(1.0 - (1.0 - bc2) * invCov, 0.0, 1.0) * heightGradFast(h2, maxH, invHb, invTopSpan) * 2.10;
  }

  return tau;
}

float cloudShadowFast(vec2 worldXZ) {
  float shapeLen = dot(uCloudShape, uCloudShape);
  float cumW = shapeLen > 0.001 ? uCloudShape.x : 0.82;
  float strW = shapeLen > 0.001 ? uCloudShape.y : 0.35;
  float lowPres = clamp(max(cumW, strW), 0.0, 1.0);
  if (lowPres <= 0.02) return 0.0;

  float sizeScale = uCloudDynamics.x > 0.01 ? uCloudDynamics.x : 1.0;
  float lifeSpeed = uCloudDynamics.y > 0.00001 ? uCloudDynamics.y : 0.0006;
  vec2 wOff = activeWindOff();
  vec2 uvW = worldXZ * (uCloudScale * 0.11 / sizeScale) - wOff;

  vec2 wUnit = normalize(uWindDir + vec2(1e-5));
  vec2 wUv = vec2(dot(uvW, wUnit), dot(uvW, vec2(-wUnit.y, wUnit.x)));
  float coverScale = clamp(uCloudCover * (0.45 + 0.55 * lowPres), 0.0, 1.0);
  float pkTmp, p2cTmp, lsTmp;
  return evalMultiTypeFootprint(
    uvW + uCloudSeed.xy,
    ROT37 * (wUv * vec2(0.50, 0.78)) - layer2Drift(wOff, lifeSpeed) + uCloudSeed.zw,
    cumW, strW, coverScale, smoothstep(0.02, 0.25, lowPres), pkTmp, p2cTmp, lsTmp
  );
}

float cloudShadowAt(vec3 worldPos, vec3 sun) {
  if (sun.y <= 0.02 || uNightFactor > 0.94) return 0.0;
  float midAlt = uCloudAltLow + 280.0;
  if (worldPos.y >= midAlt) return 0.0;
  float t = shellHitDist(worldPos.y, sun.y, midAlt);
  if (t >= 42000.0) return 0.0;
  float d = cloudShadowFast(worldPos.xz + sun.xz * t);
  float distFade = 1.0 - smoothstep(22000.0, 42000.0, t);
  return smoothstep(0.08, 0.80, d) * smoothstep(0.02, 0.22, sun.y) * distFade;
}

float mountainHeightDist(vec2 worldXZ, float dist, float mtnStartDist) {
  float rf = clamp((dist - mtnStartDist) * (1.0 / 7400.0), 0.0, 1.0);
  if (rf <= 0.001) return uBaseElevation;
  float rimFade = rf * rf * (3.0 - 2.0 * rf);
  vec2 q = worldXZ * 0.00012;
  float base = mountainFbm3(q);
  float ridge = 1.0 - abs(noise2D(q * 1.85 + vec2(5.2, 1.3)) * 2.0 - 1.0);
  float h = (base * 340.0 + ridge * ridge * 260.0) * rimFade;
  return uBaseElevation + h;
}

vec3 mountainNormal(vec2 xz, float hC, float mtnStartDist) {
  float e = 75.0;
  vec2 pX = xz + vec2(e, 0.0);
  vec2 pZ = xz + vec2(0.0, e);
  float hX = mountainHeightDist(pX, length(pX - uCamPos.xz), mtnStartDist);
  float hZ = mountainHeightDist(pZ, length(pZ - uCamPos.xz), mtnStartDist);
  return normalize(vec3(hC - hX, e, hC - hZ));
}

vec3 applyFakeGI(vec3 albedo, vec3 n, vec3 sun, float shadow) {
  float ndl = max(dot(n, sun), 0.0);
  float shadAmp = clamp(uFishbowlShadowStrength > 0.001 ? uFishbowlShadowStrength : 0.62, 0.0, 1.0);
  vec3 direct = uSunColor * ndl * (1.0 - shadow * shadAmp * 0.90);
  vec3 skyFill = mix(uSkyHorizon, uSkyZenith, clamp(n.y * 0.5 + 0.5, 0.0, 1.0)) * (0.45 - shadow * shadAmp * 0.12);
  float bW = max(-n.y, 0.0) * 0.45 + (1.0 - abs(n.y)) * 0.22;
  vec3 bounce = uGroundBounce * bW * (1.0 - shadow * 0.30);
  return albedo * (direct + skyFill + bounce);
}

void main() {
  vec3 rd = normalize(vRayDir);
  vec3 sun = normalize(uSunDir);
  vec3 moon = dot(uMoonDir, uMoonDir) > 1e-4 ? normalize(uMoonDir) : vec3(-0.415, 0.356, -0.837);
  vec3 skyMidCol = dot(uSkyMid, uSkyMid) > 1e-6 ? uSkyMid : mix(uSkyHorizon, uSkyZenith, 0.45);
  vec3 skyWarmCol = dot(uSkyHorizonWarm, uSkyHorizonWarm) > 1e-6 ? uSkyHorizonWarm : uSkyHorizon;
  vec3 cloudUnderCol = dot(uCloudUnderlit, uCloudUnderlit) > 1e-6 ? uCloudUnderlit : uCloudLit;
  vec3 cloudRimCol = dot(uCloudRimColor, uCloudRimColor) > 1e-6 ? uCloudRimColor : uSunColor;
  float hazeAmp = clamp(uHazeDensity > 0.001 ? uHazeDensity : 0.55, 0.0, 1.0);

  // 1. Multi-band atmospheric sky gradient + humid horizon haze + limb-darkened sun disc
  float elev = clamp(rd.y, 0.0, 1.0);
  vec2 rdH = normalize(rd.xz + vec2(1e-5));
  vec2 sunH = normalize(sun.xz + vec2(1e-5));
  float sunHorizAlign = max(dot(rdH, sunH), 0.0);
  float horizonBand = exp(-elev * mix(5.2, 2.7, uSunsetFactor));
  float warmGlow = pow(sunHorizAlign, mix(2.4, 1.35, uSunsetFactor)) * horizonBand;

  vec3 horizDirCol = mix(uSkyHorizon, skyWarmCol, clamp(warmGlow * (0.42 + 0.54 * uSunsetFactor) + uSunsetFactor * 0.20, 0.0, 1.0));
  float dayHumid = (1.0 - uSunsetFactor) * (1.0 - uNightFactor) * hazeAmp;
  horizDirCol = mix(horizDirCol, vec3(0.84, 0.89, 0.94), dayHumid * 0.32 * exp(-elev * 7.5));

  vec3 skyCol = mix(horizDirCol, skyMidCol, smoothstep(0.0, 0.36, elev));
  skyCol = mix(skyCol, uSkyZenith, smoothstep(0.22, 0.86, elev));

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
  vec3 sunDiscCol = mix(uSunColor, vec3(1.0, 0.96, 0.86), discCore * 0.85) * (discHalo * 0.55 + discCore * 0.95);
  if (uLinearHDR > 0.5) {
    skyCol = pow(max(skyCol, vec3(0.0)), vec3(2.2)) * mix(1.42, 1.18, uSunsetFactor);
    vec3 sunLin = pow(max(uSunColor, vec3(0.0)), vec3(2.2));
    skyCol += sunLin * (mieGlow * 1.95 + discHalo * 3.2 + discCore * 14.0) * (1.0 - uNightFactor * 0.94);
  } else {
    skyCol += (uSunColor * mieGlow + sunDiscCol) * (1.0 - uNightFactor * 0.94);
    skyCol = softShoulder(skyCol, mix(0.92, 0.86, uSunsetFactor));
  }

  // Twinkling stars & crescent moon (drawn before clouds so opaque clouds occlude them)
  float moonVis = smoothstep(0.28, 0.72, max(uNightFactor, uSunsetFactor * 0.65)) * smoothstep(0.02, 0.14, moon.y);
  if (rd.y > 0.02 && (uNightFactor > 0.08 || uSunsetFactor > 0.35)) {
    float starVis = smoothstep(0.18, 0.85, uNightFactor) * smoothstep(0.04, 0.30, rd.y);
    if (starVis > 0.005) {
      vec2 starGrid = floor((rd.xz / max(rd.y + 0.35, 0.25)) * 220.0);
      float sh = hash21(starGrid);
      if (sh > 0.9935) {
        float twinkle = 0.65 + 0.35 * sin(uTime * (2.5 + fract(sh * 91.7) * 4.0) + sh * 62.0);
        float starGain = (uLinearHDR > 0.5) ? 2.4 : 0.9;
        skyCol += vec3(0.85, 0.90, 1.0) * smoothstep(0.9935, 0.9995, sh) * twinkle * starVis * starGain;
      }
    }
    if (moonVis > 0.01) {
      float mDot = dot(rd, moon);
      float haloGain = (uLinearHDR > 0.5) ? 0.32 : 0.22;
      skyCol += vec3(0.75, 0.82, 0.96) * pow(max(mDot, 0.0), 180.0) * haloGain * moonVis;
      if (mDot > 0.99965) {
        vec3 mRight = normalize(cross(vec3(0.0, 1.0, 0.0), moon));
        vec3 mUp = cross(moon, mRight);
        vec2 mUv = vec2(dot(rd - moon, mRight), dot(rd - moon, mUp)) / 0.0145;
        float r2 = dot(mUv, mUv);
        if (r2 < 1.0) {
          float cut = length(mUv - vec2(0.42, 0.22));
          float cres = smoothstep(0.72, 0.86, cut) * smoothstep(1.0, 0.82, r2);
          vec3 moonRgb = (uLinearHDR > 0.5) ? vec3(2.2, 2.05, 1.85) : vec3(0.98, 0.96, 0.90);
          skyCol = mix(skyCol, moonRgb, cres * moonVis * 0.95);
        }
      }
    }
  }

  vec3 col = skyCol;

  // 2. Crepuscular Rays + Feathery Cirrus + Mackerel Altocumulus + Rigid 3D Low Cloudscape
  if (rd.y > -0.008) {
    float horizonFade = smoothstep(-0.006, 0.024, rd.y);
    float shapeLen = dot(uCloudShape, uCloudShape);
    float cumAmt  = shapeLen > 0.001 ? uCloudShape.x : 0.82;
    float strAmt  = shapeLen > 0.001 ? uCloudShape.y : 0.35;
    float altoAmt = shapeLen > 0.001 ? uCloudShape.z : 0.48;
    float cirrAmt = shapeLen > 0.001 ? uCloudShape.w : 0.42;

    // Realistic 3:1 aspect shell: 1,050m max cumulus tower height over 3-4km wide banks
    float baseAlt    = max(uCloudAltLow, uCamPos.y + 340.0);
    float cloudThick = 1050.0;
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

    // 2A. 4-tap crepuscular rays (active during sunset/overcast when low clouds exist)
    float rayVis = max(uSunsetFactor, smoothstep(0.56, 0.76, uCloudCover) * 0.78) * smoothstep(0.02, 0.25, max(cumAmt, strAmt));
    float rayAmp = clamp(uRayStrength, 0.0, 1.4) * rayVis * sunAbove * (1.0 - uNightFactor * 0.90);
    if (rayAmp > 0.01 && sunDot > 0.08 && rd.y > 0.004) {
      float rayMaxDist = min(tEnter, 16000.0);
      float litAcc = 0.0;
      float shadAcc = 0.0;
      float wTot = 0.0;
      for (int i = 0; i < 4; i++) {
        float f = (float(i) + 0.5) / 4.0;
        float s = mix(240.0, rayMaxDist, f * f);
        vec3 sp = uCamPos + rd * s;
        float tS = min(shellHitDist(sp.y, max(sun.y, 0.04), baseAlt + 280.0), 18000.0);
        float cBlock = cloudShadowFast(sp.xz + sun.xz * tS);
        float w = 1.0 - 0.35 * f;
        litAcc  += (1.0 - smoothstep(0.18, 0.72, cBlock)) * w;
        shadAcc += smoothstep(0.22, 0.76, cBlock) * w;
        wTot += w;
      }
      float rayLit = litAcc / wTot;
      float rayShad = shadAcc / wTot;
      float rayCone = pow(sunDot, mix(2.2, 1.25, uSunsetFactor)) * smoothstep(0.95, 0.04, elev) * horizonFade;
      col *= mix(1.0, 1.0 - 0.24 * rayAmp * rayCone, rayShad);
      vec3 beamTint = mix(uSunColor, cloudRimCol, 0.45 + 0.40 * uSunsetFactor);
      col += beamTint * (rayLit * rayLit) * rayCone * rayAmp * mix(0.14, 0.28, uSunsetFactor);
    }

    // 2B. High Cirrus ice filaments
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
          mix(cloudUnderCol, cloudRimCol, 0.45 + 0.45 * pow(sunHorizAlign, 1.8)),
          clamp(uSunsetFactor * 1.2, 0.0, 1.0)
        );
        cirrCol = mix(cirrCol, vec3(0.08, 0.11, 0.18), uNightFactor * 0.88);
        if (uLinearHDR > 0.5) {
          cirrCol = pow(max(cirrCol, vec3(0.0)), vec3(2.2)) * mix(1.55, 1.45, uSunsetFactor);
        }
        col = mix(col, cirrCol, cirrMask * cirrAmt * mix(0.34, 0.62, uSunsetFactor) * horizonFade);
      }
    }

    // 2C. Mid-High Altocumulus / Mackerel-Sky cloudlets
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
        if (uLinearHDR > 0.5) {
          altoCol = pow(max(altoCol, vec3(0.0)), vec3(2.2)) * mix(1.55, 1.45, uSunsetFactor);
        }
        col = mix(col, altoCol, altoRipples * mix(0.42, 0.74, uSunsetFactor) * horizonFade);
      }
    }

    // 2D. Flat 32-Step Rigid World-Space 3D Cloudscape (No rayWarp, No Nested Loops, ~3.5ms iGPU)
    float maxReach = 62000.0;
    if (tEnter < maxReach && max(cumAmt, strAmt) > 0.02) {
      float tEnd = min(tExit, min(tEnter + 20000.0, maxReach));
      float marchSpan = max(tEnd - tEnter, 1.0);

      float c0 = uCamPos.y * (1.0 + uCamPos.y * INV_2R);
      float c1 = (1.0 + uCamPos.y / PLANET_R) * rd.y;
      float invThick = 1.0 / cloudThick;

      float sizeScale = uCloudDynamics.x > 0.01 ? uCloudDynamics.x : 1.0;
      float lifeSpeed = uCloudDynamics.y > 0.00001 ? uCloudDynamics.y : 0.0006;
      float uvPerMeter = (uCloudScale * 0.11) / sizeScale;
      float baseTileM = 2200.0 * sizeScale;
      float detTileM  = 520.0 * sizeScale;
      float uvToBase  = 1.0 / (uvPerMeter * baseTileM);
      float uvToDet   = 1.0 / (uvPerMeter * detTileM);

      // Strictly rigid world-space affine UVs (0 ray-dependent warp -> 0 squiggly distortion!)
      vec2 uvOrig = uCamPos.xz * uvPerMeter - wOff;
      vec2 uvDir  = rd.xz * uvPerMeter;
      mat2 M2 = ROT37 * mat2(0.50 * wUnit.x, -0.78 * wUnit.y, 0.50 * wUnit.y, 0.78 * wUnit.x);
      vec2 uv1Orig = uvOrig + uCloudSeed.xy;
      vec2 uv2Orig = M2 * uvOrig - layer2Drift(wOff, lifeSpeed) + uCloudSeed.zw;
      vec2 uv2Dir  = M2 * uvDir;

      vec2 baseOrig = uvOrig * uvToBase + uCloudSeed.xy * 0.5;
      vec2 baseDir  = uvDir * uvToBase;
      vec2 detOrig  = ROT37 * (uvOrig * uvToDet) + uCloudSeed.zw;
      vec2 detDir   = ROT37 * (uvDir * uvToDet);
      float thickToBase = cloudThick / baseTileM;
      float thickToDet  = cloudThick / detTileM;
      float morphOff = uTime * (uCloudMorphSpeed > 0.0001 ? uCloudMorphSpeed : 0.0035) * 0.20;

      float lowPres = clamp(max(cumAmt, strAmt), 0.0, 1.0);
      float lowPresFade = smoothstep(0.02, 0.25, lowPres);
      float coverScale = clamp(uCloudCover * (0.45 + 0.55 * lowPres), 0.0, 1.0);

      // Hoisted lighting invariants
      float moonWeight = smoothstep(0.42, 0.88, uNightFactor);
      vec3 sunMarchDir = normalize(vec3(sun.x, max(sun.y, 0.16), sun.z));
      vec3 lightDir    = normalize(mix(sunMarchDir, moon, moonWeight));
      float lightCos   = mix(sunCos, dot(rd, moon), moonWeight);
      float lightDot   = max(lightCos, 0.0);
      float lightVis   = mix(sunCloudVis, moonVis, moonWeight);
      bool lightOn     = (lightVis > 0.005);

      vec3 lightStepBase = vec3(lightDir.x, lightDir.z, lightDir.y) / baseTileM;
      float lightStepH   = lightDir.y * invThick;

      float hgFwd  = clamp(hgNorm(lightCos, 0.64) * 0.18, 0.0, 1.85);
      float hgBack = clamp(hgNorm(lightCos, -0.22) * 0.28, 0.0, 0.85);
      float phase  = mix(hgBack, hgFwd, 0.64) * lightVis;

      float extEighth = mix(0.82, 0.62, uSunsetFactor) * 0.125;
      float powderWeight = 0.46 * (1.0 - lightDot);
      float sunAlignW = 0.38 + 0.62 * pow(sunHorizAlign, 1.25);

      vec3 daySkyFill    = mix(uSkyHorizon, skyMidCol, 0.48) * 0.86;
      vec3 sunsetSkyFill = mix(skyMidCol, skyWarmCol, 0.34) * 0.92;
      vec3 nightSkyFill  = mix(uSkyZenith, uSkyHorizon, 0.35) * 0.55 + vec3(0.022, 0.030, 0.056);
      vec3 skyFillCol    = mix(mix(daySkyFill, sunsetSkyFill, uSunsetFactor), nightSkyFill, moonWeight);

      vec3 dayBellyCol    = mix(uCloudShadow, mix(uSkyHorizon, skyMidCol, 0.5), 0.28);
      vec3 sunsetBellyCol = mix(uCloudShadow * 1.15, mix(skyMidCol, skyWarmCol, 0.26), 0.44);
      vec3 nightBellyCol  = mix(uSkyZenith, uSkyHorizon, 0.28) * 0.38 + vec3(0.015, 0.020, 0.038);
      vec3 baseShadowTint = mix(mix(dayBellyCol, sunsetBellyCol, uSunsetFactor), nightBellyCol, moonWeight);

      vec3 nightLitCol = vec3(0.24, 0.32, 0.50);
      vec3 nightRimCol = vec3(0.48, 0.60, 0.86);
      vec3 cityGlow    = mix(uGroundBounce * 0.09, vec3(0.024, 0.019, 0.018), moonWeight);

      // Gentle 1-fineStep IGN micro-offset breaks up horizontal iso-rings while staying invisible at ~18% step alpha
      float jitter = ignNoise(gl_FragCoord.xy);
      float fineDt = clamp(28.0 + tEnter * 0.0028, 28.0, 95.0);
      float coarseDt = clamp(85.0 + marchSpan * 0.012, fineDt * 2.0, 260.0);
      float t = tEnter + jitter * fineDt;
      float tPrev = tEnter;
      float tConfirm = -1.0;
      bool inEnvelope = false;
      int emptyRun = 0;

      vec3 accumLight = vec3(0.0);
      float T = 1.0;
      float weightedDist = 0.0;
      float weightSum = 0.0;

      const int MAX_STEPS = 42;
      for (int i = 0; i < MAX_STEPS; i++) {
        if (t > tEnd) break;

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
            coarseDt = min(coarseDt * 1.04, 380.0);
          }
          continue;
        }

        float peakSeed, puffToCum, localStr;
        float cov = evalMultiTypeFootprint(
          uv1Orig + uvDir * t, uv2Orig + uv2Dir * t,
          cumAmt, strAmt, coverScale, lowPresFade, peakSeed, puffToCum, localStr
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
            coarseDt = min(coarseDt * 1.04, 380.0);
          }
          continue;
        }

        // First hit on 2D envelope: 2 inline 2D-only bisection checks locate exact continuous entry,
        // and tConfirm locks inEnvelope=true past the confirmed hit (eliminates blue dotted frame lines).
        if (!inEnvelope) {
          float loT = tPrev;
          float hiT = t;
          float m1 = 0.5 * (loT + hiT);
          float hm1 = shellHeightNorm(m1, c0, c1, baseAlt, invThick);
          if (hm1 > 0.0 && hm1 < 1.0) {
            float pk1, p2c1, ls1;
            float cov1 = evalMultiTypeFootprint(uv1Orig + uvDir * m1, uv2Orig + uv2Dir * m1, cumAmt, strAmt, coverScale, lowPresFade, pk1, p2c1, ls1);
            if (cov1 > 0.006 && hm1 < evalCloudMaxH(cov1, cumAmt, p2c1, ls1, pk1)) hiT = m1; else loT = m1;
          } else {
            loT = m1;
          }
          float m2 = 0.5 * (loT + hiT);
          float hm2 = shellHeightNorm(m2, c0, c1, baseAlt, invThick);
          if (hm2 > 0.0 && hm2 < 1.0) {
            float pk2, p2c2, ls2;
            float cov2 = evalMultiTypeFootprint(uv1Orig + uvDir * m2, uv2Orig + uv2Dir * m2, cumAmt, strAmt, coverScale, lowPresFade, pk2, p2c2, ls2);
            if (cov2 > 0.006 && hm2 < evalCloudMaxH(cov2, cumAmt, p2c2, ls2, pk2)) hiT = m2; else loT = m2;
          } else {
            loT = m2;
          }
          inEnvelope = true;
          emptyRun = 0;
          fineDt = clamp(28.0 + hiT * 0.0028, 28.0, 95.0);
          tConfirm = hiT;
          t = max(tEnter, loT) + jitter * fineDt;
          tPrev = t;
          continue;
        }
        emptyRun = 0;

        float invHb      = 1.0 / mix(0.14, 0.22, localStr);
        float invTopSpan = 1.0 / max(maxH * (1.0 - mix(0.56, 0.50, localStr)), 0.06);
        float hGrad      = heightGradFast(h, maxH, invHb, invTopSpan);

        // Distance-only LOD keeps close cauliflower crisp while filtering distant voxels smoothly
        float distLod = clamp(log2(max(t * (1.0 / 7800.0), 1.0)), 0.0, 1.45);
        vec3 basePos3D = vec3(baseOrig + baseDir * t, h * thickToBase);
        float baseCloud = textureLod(uCloudBase3D, basePos3D, distLod * 0.85).r;

        float invCov = 1.0 / clamp(0.18 + cov * 0.88, 0.18, 1.0);
        float cloud = clamp(1.0 - (1.0 - baseCloud) * invCov, 0.0, 1.0) * hGrad;

        if (cloud > 0.004) {
          float detErodeBase = mix(mix(0.54, 0.48, puffToCum), 0.24, localStr);
          vec3 detPos3D = vec3(detOrig + detDir * t, h * thickToDet - morphOff);
          float highFbm = textureLod(uCloudDetail3D, detPos3D, distLod).r;
          float hCarve = mix(0.32, 1.0, smoothstep(0.04, 0.34, h / maxH));
          float e = (1.0 - highFbm) * detErodeBase * hCarve * (1.0 - cloud * 0.50);
          float d = clamp((cloud - e) / max(1.0 - e, 0.12), 0.0, 1.0);

          if (d > 0.004) {
            float directScat = 0.0;
            float primaryLit = 0.0;
            float tau = 1.5;

            if (lightOn) {
              tau = marchLight3D(basePos3D, h, lightStepBase, lightStepH, invCov, maxH, invHb, invTopSpan, distLod);
              float z = exp(-tau * extEighth);
              float z2 = z * z;
              float z3 = z2 * z;
              float z4 = z2 * z2;
              float oct0 = z4 * z4;
              float multiScat = clamp(oct0 * 0.70 + 0.40 * z3 + 0.14 * z, 0.0, 1.08);
              float powder = 1.0 - exp(-2.0 * max(d * 2.2 + tau * 0.28, 0.04));
              float powderMix = mix(1.0, 2.0 * powder, powderWeight);
              primaryLit = oct0 * powderMix;
              directScat = clamp(multiScat * mix(1.0, 0.62 + 0.62 * powder, 0.45), 0.0, 1.0);
            }

            // Dynamic underside shading driven by actual overhead thickness & cloud mass
            float hRel = clamp(h / maxH, 0.0, 1.0);
            float overheadMass = clamp((maxH - h) * (0.35 + 0.65 * cov) * 1.25, 0.0, 1.0);
            float depthShade = mix(0.56, 1.0, exp(-tau * 0.26));
            float rawBaseAO = mix(1.0, mix(0.50, 0.90, smoothstep(0.0, 0.68, hRel)), overheadMass) * depthShade;
            float baseAO = mix(rawBaseAO, max(rawBaseAO, 0.68), uSunsetFactor * 0.70 * (1.0 - moonWeight));

            vec3 shadowCol = mix(baseShadowTint * baseAO, skyFillCol, 0.22 + 0.28 * hRel) + cityGlow * (1.0 - hRel);

            float underMask = clamp((1.0 - hRel * 0.68) * sunAlignW, 0.0, 1.0);
            vec3 daySunLit  = mix(uCloudLit, cloudUnderCol, uSunsetFactor * (0.46 + 0.50 * underMask));
            vec3 litTint    = mix(daySunLit, nightLitCol, moonWeight);

            float underAfterglow = (1.0 - hRel) * sunAlignW * uSunsetFactor * sunCloudVis * (1.0 - moonWeight);
            float litW = clamp(directScat * 0.90 * (0.14 + 0.86 * lightVis)
                             + hRel * 0.12 * lightVis
                             + underAfterglow * 0.34 * exp(-tau * 0.22), 0.0, 1.0);
            vec3 stepCol = mix(shadowCol, litTint, litW);

            vec3 activeRimCol = mix(cloudRimCol, nightRimCol, moonWeight);
            float thinEdge = 1.0 - smoothstep(0.18, 0.80, d);
            float rimScale = mix((0.26 + 0.92 * uSunsetFactor) * sunCloudVis, 0.46 * moonVis, moonWeight);
            float rimGlow = thinEdge * (0.30 + 0.70 * primaryLit) * rimScale;
            stepCol += activeRimCol * (phase * primaryLit * (0.34 + 0.66 * thinEdge) + rimGlow * 0.36);

            float extinctionK = mix(0.0125, 0.0085, localStr);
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
        if (uLinearHDR > 0.5) {
          cloudRgb = pow(max(cloudRgb, vec3(0.0)), vec3(2.2)) * mix(1.72, 1.50, uSunsetFactor);
          vec3 punchLin = pow(max(mix(vec3(1.0, 0.98, 0.94), cloudRimCol, uSunsetFactor), vec3(0.0)), vec3(2.2));
          cloudRgb += punchLin * sunPunch * 2.8;
        } else {
          cloudRgb += mix(vec3(1.0, 0.98, 0.94), cloudRimCol, uSunsetFactor) * sunPunch * 0.82;
          cloudRgb = softShoulder(cloudRgb, mix(0.96, 0.88, uSunsetFactor));
        }

        float avgDist = weightedDist / max(weightSum, 1e-4);
        float distFade = 1.0 - smoothstep(42000.0, maxReach, avgDist);
        float aerialMix = clamp((1.0 - exp(-max(avgDist - 7000.0, 0.0) * mix(0.000024, 0.000044, hazeAmp))), 0.0, 0.68);
        vec3 horizTarget = (uLinearHDR > 0.5)
          ? pow(max(horizDirCol, vec3(0.0)), vec3(2.2)) * mix(1.42, 1.18, uSunsetFactor)
          : horizDirCol;
        vec3 aerialCol = mix(horizTarget, skyCol, 0.72);
        cloudRgb = mix(cloudRgb, aerialCol, aerialMix);

        col = mix(col, cloudRgb, cloudAlpha * horizonFade * distFade);
      }
    }
  }

  // Cool blue-indigo Rayleigh aerial perspective target for distant Western Ghats ridges
  vec3 warmFogCol = mix(uSkyHorizon, skyWarmCol, clamp(pow(sunHorizAlign, 1.8) * (0.32 + 0.50 * uSunsetFactor) + uSunsetFactor * 0.15, 0.0, 1.0));
  vec3 blueAerialCol = mix(vec3(0.56, 0.68, 0.80), uSkyZenith * 0.78, clamp(uSunsetFactor * 0.85 + uNightFactor, 0.0, 1.0));
  vec3 mtnFogCol = mix(warmFogCol, blueAerialCol, mix(0.32, 0.52, hazeAmp) * (1.0 - uNightFactor * 0.4));

  // 3. 3D-parallax distant city apron fading into Western Ghats mountains (24 monotone steps)
  float mtnStartDist = uNearRadius + 2400.0;
  float maxMtnRdY = max((uBaseElevation + 605.0 - uCamPos.y) / max(mtnStartDist, 1.0), 0.0);
  if (rd.y < maxMtnRdY) {
    float horizLen = max(length(rd.xz), 0.001);
    float tGround = (rd.y < -0.001 && uCamPos.y > uBaseElevation) ? ((uBaseElevation - uCamPos.y) / rd.y) : uFarRadius;
    float tHit = -1.0;
    bool hitFlatGround = false;

    if (rd.y < -0.001 && (uCamPos.y <= uBaseElevation || (tGround * horizLen) <= mtnStartDist)) {
      tHit = (uCamPos.y <= uBaseElevation) ? (mtnStartDist / horizLen) : tGround;
      hitFlatGround = true;
    } else {
      float tMin = min(mtnStartDist / horizLen, uFarRadius);
      float tMax = min(uFarRadius, tGround);
      float tPrev = tMin;
      float tLo = tMin;
      float tHi = -1.0;
      float dLo = (uCamPos.y + rd.y * tMin) - uBaseElevation;
      float dHi = 0.0;

      if (tMax > tMin) {
        const int MTN_STEPS = 24;
        for (int i = 1; i <= MTN_STEPS; i++) {
          float f = float(i) / float(MTN_STEPS);
          float t = mix(tMin, tMax, mix(f, f * f, 0.25));
          vec3 p = uCamPos + rd * t;
          if (rd.y >= 0.0 && p.y > uBaseElevation + 605.0) break;
          float d = p.y - mountainHeightDist(p.xz, t * horizLen, mtnStartDist);
          if (d < 0.0) {
            tLo = tPrev;
            tHi = t;
            dHi = d;
            break;
          }
          tPrev = t;
          dLo = d;
        }
      }

      if (tHi > 0.0) {
        for (int r = 0; r < 3; r++) {
          float mid = 0.5 * (tLo + tHi);
          vec3 pm = uCamPos + rd * mid;
          float dm = pm.y - mountainHeightDist(pm.xz, mid * horizLen, mtnStartDist);
          if (dm < 0.0) { tHi = mid; dHi = dm; } else { tLo = mid; dLo = dm; }
        }
        float frac = clamp(dLo / max(dLo - dHi, 1e-4), 0.0, 1.0);
        tHit = mix(tLo, tHi, frac);
      } else if (rd.y < -0.001 && tGround <= uFarRadius) {
        tHit = tGround;
        hitFlatGround = true;
      }
    }

    if (tHit > 0.0) {
      vec3 hitPos = uCamPos + rd * tHit;
      vec3 n = hitFlatGround ? vec3(0.0, 1.0, 0.0) : mountainNormal(hitPos.xz, hitPos.y, mtnStartDist);
      float horizDist = tHit * horizLen;

      float cityBldg = 0.0;
      float cityRoad = 0.0;
      float cityWater = 0.0;
      float roofTint = 0.5;
      float mapSpanX = uCityMapBounds.z - uCityMapBounds.x;
      float mapSpanZ = uCityMapBounds.w - uCityMapBounds.y;
      if (mapSpanX > 1.0 && mapSpanZ > 1.0 &&
          hitPos.x >= uCityMapBounds.x && hitPos.x <= uCityMapBounds.z &&
          hitPos.z >= uCityMapBounds.y && hitPos.z <= uCityMapBounds.w) {
        vec2 mapUv = vec2(
          (hitPos.x - uCityMapBounds.x) / mapSpanX,
          (hitPos.z - uCityMapBounds.y) / mapSpanZ
        );
        vec4 m = texture(uCityMapTex, mapUv);
        cityBldg = m.r;
        cityRoad = m.g;
        cityWater = m.b;
        roofTint = m.a;
      }

      vec3 roadCol = vec3(0.36, 0.37, 0.38);
      vec3 countryside = mix(vec3(0.22, 0.33, 0.21), vec3(0.29, 0.39, 0.25), noise2D(hitPos.xz * 0.0025));
      float slope = 1.0 - n.y;
      vec3 forestCol = mix(vec3(0.19, 0.32, 0.20), vec3(0.28, 0.39, 0.25), noise2D(hitPos.xz * 0.002));
      vec3 mtnCol = mix(forestCol, vec3(0.40, 0.43, 0.42), smoothstep(0.26, 0.62, slope));
      float toMtn = smoothstep(45.0, 180.0, hitPos.y - uBaseElevation);
      vec3 baseGround = mix(countryside, mtnCol, toMtn);

      float cliffMask = 1.0 - smoothstep(0.22, 0.46, slope);
      vec3 albedo = mix(baseGround, roadCol, cityRoad * 0.60 * cliffMask);
      if (cityBldg > 0.16 && cliffMask > 0.01) {
        float inv2aa = 0.5 / clamp(horizDist * 0.000045, 0.035, 0.24);
        vec2 pA = mat2(0.927, -0.375, 0.375, 0.927) * hitPos.xz * 0.048;
        vec2 idA = floor(pA);
        vec2 fA = fract(pA);
        float hA1 = hash21(idA);
        float hA2 = hash21(idA + vec2(31.7, 17.3));
        float hA3 = hash21(idA + vec2(7.1, 53.9));
        vec2 dA = abs(fA - vec2(0.28 + 0.44 * hA1, 0.28 + 0.44 * hA2));
        vec2 sA = vec2(0.15 + 0.17 * hA3, 0.14 + 0.16 * fract(hA1 * 7.3));
        vec2 uA = clamp((sA - dA) * inv2aa + 0.5, 0.0, 1.0);
        uA = uA * uA * (3.0 - 2.0 * uA);
        float bA = uA.x * uA.y * step(0.18, hA2);

        vec2 pB = mat2(0.766, 0.643, -0.643, 0.766) * hitPos.xz * 0.076 + vec2(11.4, -6.7);
        vec2 idB = floor(pB);
        vec2 fB = fract(pB);
        float hB1 = hash21(idB + vec2(5.2, 9.8));
        float hB2 = hash21(idB + vec2(41.1, 23.6));
        vec2 dB = abs(fB - vec2(0.30 + 0.40 * hB1, 0.30 + 0.40 * hB2));
        vec2 sB = vec2(0.14 + 0.14 * hB2, 0.13 + 0.14 * hB1);
        vec2 uB = clamp((sB - dB) * inv2aa + 0.5, 0.0, 1.0);
        uB = uB * uB * (3.0 - 2.0 * uB);
        float bB = uB.x * uB.y * step(0.28, hB1);

        float parcel = max(bA, bB * 0.85);
        float tone = (bA >= bB * 0.85) ? hA1 : hB2;
        float huePick = fract(tone * 1.7 + roofTint);
        vec3 concreteRoof = mix(vec3(0.42, 0.44, 0.46), vec3(0.64, 0.65, 0.66), tone);
        vec3 accentRoof = (huePick > 0.55) ? vec3(0.35, 0.45, 0.58) : vec3(0.52, 0.38, 0.32);
        vec3 roofCol = mix(concreteRoof, accentRoof, smoothstep(0.60, 0.88, huePick));
        vec3 urbanGround = mix(vec3(0.22, 0.29, 0.21), vec3(0.34, 0.35, 0.33), noise2D(hitPos.xz * 0.022));
        vec3 urbanBlock = mix(urbanGround, roofCol, parcel);
        float bldgMask = smoothstep(0.16, 0.62, cityBldg) * cliffMask;
        albedo = mix(albedo, urbanBlock, bldgMask * 0.92);
      }

      float nearFog = clamp((horizDist - 500.0) / mix(4400.0, 3200.0, hazeAmp), 0.0, 0.72);
      float farFog = 1.0 - exp(-max(horizDist - 2000.0, 0.0) * mix(0.00009, 0.00015, hazeAmp));
      float fog = mix(clamp(max(nearFog, farFog * 0.92), 0.0, 0.90), clamp(farFog * 0.30, 0.0, 0.48), clamp(uFogDisabled, 0.0, 1.0));

      float shadow = cloudShadowAt(hitPos, sun);
      float distShadow = shadow * (1.0 - fog * 0.34) * (1.0 - uNightFactor * 0.85);
      vec3 shaded = applyFakeGI(albedo, n, sun, distShadow);
      shaded = mix(shaded, blueAerialCol * 0.42, uSunsetFactor * smoothstep(3200.0, 11000.0, horizDist) * 0.65);
      shaded *= mix(1.0, 0.22, uNightFactor);

      if (cityWater > 0.12 && hitPos.y - uBaseElevation < 35.0) {
        float f1 = 1.0 - clamp(-rd.y, 0.0, 1.0);
        float fresnel = f1 * f1 * f1;
        vec3 reflDir = reflect(rd, vec3(0.0, 1.0, 0.0));
        float sp = max(dot(reflDir, sun), 0.0);
        float sp2 = sp * sp;
        float sp4 = sp2 * sp2;
        float sp8 = sp4 * sp4;
        float sp16 = sp8 * sp8;
        float spec = (sp16 * sp16 * sp16) * (1.0 - distShadow * 0.8) * sunAbove * (1.0 - uNightFactor);
        vec3 waterBase = mix(vec3(0.14, 0.26, 0.32), vec3(0.03, 0.05, 0.10), uNightFactor);
        vec3 waterRgb = mix(waterBase, warmFogCol * 0.95, 0.38 + 0.55 * fresnel) + uSunColor * spec * (0.55 + 0.65 * uSunsetFactor);
        shaded = mix(shaded, waterRgb, smoothstep(0.12, 0.65, cityWater));
      }

      col = mix(shaded, mtnFogCol, fog);
    }
  }

  fragColor = vec4(col, 1.0);
}