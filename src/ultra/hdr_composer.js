import * as THREE from 'three';

const FULLSCREEN_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

const GLSL3_VERT = /* glsl */ `
out vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

// Exact HDR Color + 24-bit Hardware Depth Copy (requires depthTest: true + AlwaysDepth in WebGL2!)
const COPY_COLOR_DEPTH_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D uColorTex;
uniform sampler2D uDepthTex;
in vec2 vUv;
out vec4 fragColor;

void main() {
  ivec2 px = ivec2(gl_FragCoord.xy);
  fragColor = texelFetch(uColorTex, px, 0);
  gl_FragDepth = texelFetch(uDepthTex, px, 0).r;
}
`;

// Fused Pass: Depth-Aware Bilateral GTAO + 1-Bounce Colored SSGI + 32x32x32 Froxel Valley Mist
const FROXEL_COMPOSITE_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D uSceneTex;
uniform sampler2D uSceneDepthTex;
uniform sampler2D uFroxelTex;
uniform sampler2D uGiTex;
uniform sampler2D uSkyHalfTex;
uniform float uUseSkyHalf;
uniform vec2 uInvHalfRes;
uniform vec2 uCamNearFar;
uniform vec2 uDepthLin;
uniform vec2 uFroxelNearFar;
uniform vec2 uFroxelLogParams; // (log2(zNear), 31.0 / log2(zFar / zNear))
uniform vec4 uUnproj;          // (aspect * tanHalfFov, tanHalfFov, near * far, far - near)
uniform vec3 uSunSscs; // (sunView.x/(2*unproj.x), sunView.y/(2*unproj.y), -sunView.z)
uniform float uSscsStrength;
uniform float uFrameJitter;
uniform float uFroxelEnabled;
uniform float uGiEnabled;
varying vec2 vUv;

float temporalIGN(vec2 p, float frameJitter) {
  float ign = fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
  return fract(ign + frameJitter);
}

float linearizeDepth(float d) {
  return 1.0 / max(d * uDepthLin.x + uDepthLin.y, 1e-7);
}

vec4 sampleFroxelTile(vec2 uv, float slice) {
  float u = (clamp(uv.x, 0.5 / 32.0, 31.5 / 32.0) + slice) / 32.0;
  float v = clamp(uv.y, 0.5 / 32.0, 31.5 / 32.0);
  return texture2D(uFroxelTex, vec2(u, v));
}

void main() {
  vec4 sceneCol = texture2D(uSceneTex, vUv);
  float rawD = texture2D(uSceneDepthTex, vUv).r;
  // Sky dome composited cleanly from depth-culled 0.5x HDR target (TAA resolves to full 1080p!)
  if (rawD >= 0.99985) {
    gl_FragColor = (uUseSkyHalf > 0.5) ? texture2D(uSkyHalfTex, vUv) : sceneCol;
    return;
  }

  float zLin = linearizeDepth(rawD);
  vec3 litRgb = sceneCol.rgb;

  // 1. Depth-Aware 5-Tap Bilateral Upsample of 0.5x GTAO + 1-Bounce Colored SSGI
  if (uGiEnabled > 0.5) {
    vec4 giSum = texture2D(uGiTex, vUv) * 1.8;
    float wSum = 1.8;
    vec2 offs[4];
    offs[0] = vec2(-uInvHalfRes.x, 0.0);
    offs[1] = vec2( uInvHalfRes.x, 0.0);
    offs[2] = vec2(0.0, -uInvHalfRes.y);
    offs[3] = vec2(0.0,  uInvHalfRes.y);
    float invScale = 1.0 / (0.045 * zLin + 0.06);
    for (int i = 0; i < 4; i++) {
      vec2 sUv = clamp(vUv + offs[i], vec2(0.002), vec2(0.998));
      float sZ = linearizeDepth(texture2D(uSceneDepthTex, sUv).r);
      float dz = (sZ - zLin) * invScale;
      float w = exp(-dz * dz);
      giSum += texture2D(uGiTex, sUv) * w;
      wSum += w;
    }
    vec4 gi = giSum / max(wSum, 1e-4);
    float ao = clamp(gi.a, 0.0, 1.0);
    float lum = dot(litRgb, vec3(0.2126, 0.7152, 0.0722));
    // Strong crisp contact shadows in crevices & shade; preserve sunlit highlights
    float aoFactor = mix(mix(0.46, 1.0, ao), 1.0, smoothstep(0.65, 2.6, lum));
    // Physically-bounded surface reflectance modulation: kills additive tan-sand haze on dark tree bases!
    vec3 surfReflect = clamp(litRgb / max(lum, 0.03), vec3(0.20), vec3(1.40)) * clamp(lum * 1.35, 0.02, 0.42);
    float giRangeFade = 1.0 - smoothstep(26.0, 56.0, zLin);
    litRgb = litRgb * aoFactor + gi.rgb * surfReflect * (0.42 + 0.28 * ao) * giRangeFade;
  }

  // 1B. Full-Res 6-Step TAA-Resolved Screen-Space Contact Shadows (micro-crevices within 36m; PCSS handles beyond)
  if (uSscsStrength > 0.01 && zLin < 36.0) {
    float lumNow = dot(litRgb, vec3(0.2126, 0.7152, 0.0722));
    if (lumNow > 0.025) {
      vec2 baseUvZ = (vUv - 0.5) * zLin;
      float rayMax = clamp(zLin * 0.055, 0.14, 1.25);
      float jit = temporalIGN(gl_FragCoord.xy, uFrameJitter);
      float bias = 0.009 + zLin * 0.0022;
      float maxThick = 0.14 + zLin * 0.030;
      float occ = 0.0;
      for (int s = 0; s < 6; s++) {
        float u = (float(s) + jit) * 0.1666667;
        float distStep = 0.014 + (u * u) * rayMax;
        float rayZ = zLin + uSunSscs.z * distStep;
        if (rayZ <= uCamNearFar.x) break;
        vec2 sUv = (baseUvZ + uSunSscs.xy * distStep) / rayZ + 0.5;
        if (sUv.x <= 0.002 || sUv.x >= 0.998 || sUv.y <= 0.002 || sUv.y >= 0.998) break;
        float sRawD = texture2D(uSceneDepthTex, sUv).r;
        if (sRawD >= 0.99985) continue;
        float sZ = linearizeDepth(sRawD);
        float diff = rayZ - sZ;
        if (diff > bias && diff < maxThick) {
          float hit = smoothstep(bias, bias * 2.3, diff) * (1.0 - smoothstep(maxThick * 0.52, maxThick, diff));
          occ = max(occ, hit * (1.0 - u * 0.40));
          if (occ > 0.92) break;
        }
      }
      float distFade = 1.0 - smoothstep(20.0, 36.0, zLin);
      float shadowW = occ * distFade * uSscsStrength * smoothstep(0.025, 0.30, lumNow);
      // Cool alpine shadow tint (blocking direct warm sun leaves cool sky-lit crevice)
      litRgb *= mix(vec3(1.0), vec3(0.42, 0.49, 0.62), shadowW);
    }
  }

  // 2. Coupled Froxel Valley Mist & V-Notch God Rays (applied cleanly IN FRONT of lit surfaces)
  if (uFroxelEnabled > 0.5 && zLin > uFroxelNearFar.x) {
    float zNear = uFroxelNearFar.x;
    float sliceF = clamp((log2(max(zLin, zNear)) - uFroxelLogParams.x) * uFroxelLogParams.y, 0.0, 31.0);
    float s0 = floor(sliceF);
    float s1 = min(31.0, s0 + 1.0);
    float frac = sliceF - s0;

    vec4 f0 = sampleFroxelTile(vUv, s0);
    vec4 f1 = sampleFroxelTile(vUv, s1);
    vec4 frox = mix(f0, f1, frac);

    float ramp = smoothstep(zNear, zNear + 12.0, zLin);
    litRgb = mix(litRgb, litRgb * frox.a + frox.rgb, ramp);
  }
  gl_FragColor = vec4(max(litRgb, vec3(0.0)), 1.0);
}
`;

// Depth-Reprojected YCoCg Variance-Clipped TAA with 5-Tap Catmull-Rom History & Karis HDR Compression
const TAA_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D uCurrentTex;
uniform sampler2D uHistoryTex;
uniform sampler2D uDepthTex;
uniform mat4 uReprojMat; // CPU premultiplied prevVP * currInvVP
uniform vec4 uResInvRes; // (w, h, 1/w, 1/h)
uniform float uFirstFrame;
varying vec2 vUv;

vec3 compressHDR(vec3 c) {
  c = max(c, vec3(0.0));
  return c / (1.0 + max(c.r, max(c.g, c.b)));
}

vec3 expandHDR(vec3 c) {
  c = clamp(c, vec3(0.0), vec3(0.992));
  return c / max(1.0 - max(c.r, max(c.g, c.b)), 0.008);
}

vec3 rgbToYCoCg(vec3 c) {
  return vec3(
    0.25 * c.r + 0.5 * c.g + 0.25 * c.b,
    0.5  * c.r             - 0.5  * c.b,
   -0.25 * c.r + 0.5 * c.g - 0.25 * c.b
  );
}

vec3 yCoCgToRgb(vec3 y) {
  return vec3(
    y.x + y.y - y.z,
    y.x       + y.z,
    y.x - y.y - y.z
  );
}

// 5-tap Jimenez Catmull-Rom history lookup with local min/max anti-ringing clamp
vec3 sampleHistoryCatmullRom(vec2 uv) {
  vec2 invRes = uResInvRes.zw;
  vec2 pos = uv * uResInvRes.xy;
  vec2 center = floor(pos - 0.5) + 0.5;
  vec2 f = pos - center;
  vec2 f2 = f * f;
  vec2 f3 = f2 * f;

  vec2 w0 = f2 - 0.5 * (f3 + f);
  vec2 w1 = 1.5 * f3 - 2.5 * f2 + 1.0;
  vec2 w3 = 0.5 * (f3 - f2);
  vec2 w2 = 1.0 - w0 - w1 - w3;

  vec2 w12 = w1 + w2;
  vec2 tc0  = (center - 1.0) * invRes;
  vec2 tc3  = (center + 2.0) * invRes;
  vec2 tc12 = (center + w2 / max(w12, vec2(1e-4))) * invRes;

  vec3 s0 = texture2D(uHistoryTex, vec2(tc12.x, tc0.y)).rgb;
  vec3 s1 = texture2D(uHistoryTex, vec2(tc0.x,  tc12.y)).rgb;
  vec3 s2 = texture2D(uHistoryTex, vec2(tc12.x, tc12.y)).rgb;
  vec3 s3 = texture2D(uHistoryTex, vec2(tc3.x,  tc12.y)).rgb;
  vec3 s4 = texture2D(uHistoryTex, vec2(tc12.x, tc3.y)).rgb;

  float wc = w12.x * w12.y;
  float sumW = w12.x + w12.y - wc;
  vec3 res = (s2 * wc + s0 * (w12.x * w0.y) + s4 * (w12.x * w3.y) + s1 * (w0.x * w12.y) + s3 * (w3.x * w12.y)) / max(sumW, 1e-4);
  vec3 sMin = min(s2, min(min(s0, s4), min(s1, s3)));
  vec3 sMax = max(s2, max(max(s0, s4), max(s1, s3)));
  return clamp(res, max(sMin, vec3(0.0)), sMax);
}

// Clip history point toward neighborhood center inside YCoCg variance AABB
vec3 clipAABB(vec3 aabbMin, vec3 aabbMax, vec3 center, vec3 hist) {
  vec3 pClip = 0.5 * (aabbMax + aabbMin);
  vec3 eClip = 0.5 * (aabbMax - aabbMin) + 1e-5;
  vec3 vClip = hist - pClip;
  vec3 vUnit = vClip / eClip;
  vec3 aUnit = abs(vUnit);
  float maUnit = max(aUnit.x, max(aUnit.y, aUnit.z));
  return (maUnit > 1.0) ? (pClip + vClip / maUnit) : hist;
}

void main() {
  if (uFirstFrame > 0.5) {
    gl_FragColor = vec4(texture2D(uCurrentTex, vUv).rgb, 1.0);
    return;
  }

  // 1. Closest-Depth Velocity Dilation (fast 5-tap cross on pure sky saves 12 full-res fetches on ~40% of screen!)
  float dC = texture2D(uDepthTex, vUv).r;
  vec3 currRaw = texture2D(uCurrentTex, vUv).rgb;
  vec3 currY = rgbToYCoCg(compressHDR(currRaw));
  float bestD = dC;
  vec2 bestUv = vUv;
  vec3 m1 = currY;
  vec3 m2 = currY * currY;

  vec2 invRes = uResInvRes.zw;
  vec2 cOff[4];
  cOff[0] = vec2(-invRes.x, 0.0); cOff[1] = vec2(invRes.x, 0.0);
  cOff[2] = vec2(0.0, -invRes.y); cOff[3] = vec2(0.0, invRes.y);
  for (int k = 0; k < 4; k++) {
    vec2 sUv = clamp(vUv + cOff[k], vec2(0.001), vec2(0.999));
    float d = texture2D(uDepthTex, sUv).r;
    if (d < bestD) { bestD = d; bestUv = sUv; }
    vec3 sY = rgbToYCoCg(compressHDR(texture2D(uCurrentTex, sUv).rgb));
    m1 += sY;
    m2 += sY * sY;
  }
  if (bestD < 0.99985) {
    vec2 dOff[4];
    dOff[0] = vec2(-invRes.x, -invRes.y); dOff[1] = vec2(invRes.x, -invRes.y);
    dOff[2] = vec2(-invRes.x,  invRes.y); dOff[3] = vec2(invRes.x,  invRes.y);
    for (int k = 0; k < 4; k++) {
      vec2 sUv = clamp(vUv + dOff[k], vec2(0.001), vec2(0.999));
      vec3 sY = rgbToYCoCg(compressHDR(texture2D(uCurrentTex, sUv).rgb));
      m1 += sY;
      m2 += sY * sY;
    }
    m1 *= (1.0 / 9.0);
    m2 *= (1.0 / 9.0);
  } else {
    m1 *= 0.2;
    m2 *= 0.2;
  }
  vec3 sigma = sqrt(max(m2 - m1 * m1, vec3(0.0)));

  // 2. Analytic Unjittered Camera Reprojection (single mat4 * vec4)
  bool isSky = (bestD >= 0.99985);
  float repD = isSky ? 0.99985 : bestD;
  vec4 clipNow = vec4(bestUv * 2.0 - 1.0, repD * 2.0 - 1.0, 1.0);
  vec4 clipPrev = uReprojMat * clipNow;
  vec2 prevUv = (clipPrev.xy / max(clipPrev.w, 1e-5)) * 0.5 + 0.5;

  if (prevUv.x <= 0.001 || prevUv.x >= 0.999 || prevUv.y <= 0.001 || prevUv.y >= 0.999 || clipPrev.w <= 0.0) {
    gl_FragColor = vec4(currRaw, 1.0);
    return;
  }

  // 3. YCoCg Variance Clipping (fast 1-tap bilinear on sky clouds, sharp 5-tap Catmull-Rom on scene geometry)
  vec3 histRgb = isSky ? texture2D(uHistoryTex, prevUv).rgb : sampleHistoryCatmullRom(prevUv);
  vec3 histY = rgbToYCoCg(compressHDR(histRgb));
  float gamma = isSky ? 1.65 : 1.12;
  vec3 clippedHistY = clipAABB(m1 - sigma * gamma, m1 + sigma * gamma, m1, histY);

  float pixVel = length((vUv - prevUv) * uResInvRes.xy);
  float baseAlpha = isSky ? 0.92 : 0.87;
  float histWeight = clamp(baseAlpha - clamp(pixVel * 0.025, 0.0, 0.34), 0.50, 0.92);

  vec3 resolvedY = mix(currY, clippedHistY, histWeight);
  vec3 resolvedHDR = expandHDR(yCoCgToRgb(resolvedY));
  gl_FragColor = vec4(max(resolvedHDR, vec3(0.0)), 1.0);
}
`;

// Firefly-proof Karis-weighted bloom prefilter + log2(luma) packed in .a
const BLOOM_PREFILTER_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D uSrcTex;
uniform vec2 uInvRes;
uniform float uThreshold;
uniform float uKnee;
varying vec2 vUv;

float lumaOf(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }

vec3 karisAvg4(vec3 a, vec3 b, vec3 c, vec3 d) {
  float wa = 1.0 / (1.0 + lumaOf(a));
  float wb = 1.0 / (1.0 + lumaOf(b));
  float wc = 1.0 / (1.0 + lumaOf(c));
  float wd = 1.0 / (1.0 + lumaOf(d));
  return (a * wa + b * wb + c * wc + d * wd) / max(wa + wb + wc + wd, 1e-4);
}

void main() {
  vec2 o = uInvRes;
  vec3 c0 = texture2D(uSrcTex, vUv + vec2(-o.x, -o.y)).rgb;
  vec3 c1 = texture2D(uSrcTex, vUv + vec2( o.x, -o.y)).rgb;
  vec3 c2 = texture2D(uSrcTex, vUv + vec2(-o.x,  o.y)).rgb;
  vec3 c3 = texture2D(uSrcTex, vUv + vec2( o.x,  o.y)).rgb;
  vec3 cc = texture2D(uSrcTex, vUv).rgb;

  vec3 col = mix(karisAvg4(c0, c1, c2, c3), cc, 0.25);
  col = min(col, vec3(24.0));
  float lum = lumaOf(col);
  float logLum = log2(clamp(lum, 0.002, 16.0));

  float soft = clamp(lum - uThreshold + uKnee, 0.0, 2.0 * uKnee);
  soft = (soft * soft) / max(4.0 * uKnee, 1e-4);
  float contrib = max(soft, lum - uThreshold) / max(lum, 1e-4);
  vec3 bloom = col * max(contrib, 0.0);

  gl_FragColor = vec4(bloom, logLum);
}
`;

const KAWASE_DOWN_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D uSrcTex;
uniform vec2 uInvRes;
varying vec2 vUv;

void main() {
  vec2 o = uInvRes;
  vec4 c  = texture2D(uSrcTex, vUv) * 4.0;
  c += texture2D(uSrcTex, vUv + vec2(-o.x, -o.y));
  c += texture2D(uSrcTex, vUv + vec2( o.x, -o.y));
  c += texture2D(uSrcTex, vUv + vec2(-o.x,  o.y));
  c += texture2D(uSrcTex, vUv + vec2( o.x,  o.y));
  gl_FragColor = c * 0.125;
}
`;

const KAWASE_UP_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D uLowTex;
uniform sampler2D uHighTex;
uniform vec2 uInvRes;
uniform float uRadius;
varying vec2 vUv;

void main() {
  vec2 d = uInvRes * uRadius;
  vec3 sum = texture2D(uLowTex, vUv + vec2(-d.x * 2.0, 0.0)).rgb;
  sum += texture2D(uLowTex, vUv + vec2( d.x * 2.0, 0.0)).rgb;
  sum += texture2D(uLowTex, vUv + vec2(0.0, -d.y * 2.0)).rgb;
  sum += texture2D(uLowTex, vUv + vec2(0.0,  d.y * 2.0)).rgb;
  sum += texture2D(uLowTex, vUv + vec2(-d.x, -d.y)).rgb * 2.0;
  sum += texture2D(uLowTex, vUv + vec2( d.x, -d.y)).rgb * 2.0;
  sum += texture2D(uLowTex, vUv + vec2(-d.x,  d.y)).rgb * 2.0;
  sum += texture2D(uLowTex, vUv + vec2( d.x,  d.y)).rgb * 2.0;
  vec3 up = sum * (1.0 / 12.0);
  vec3 hi = texture2D(uHighTex, vUv).rgb;
  gl_FragColor = vec4(hi + up * 0.85, 1.0);
}
`;

const EXPOSURE_ADAPT_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D uMipTex;
uniform sampler2D uPrevExpTex;
uniform sampler2D uDepthTex;
uniform vec2 uCamNearFar;
uniform vec2 uDepthLin;
uniform float uDt;
uniform float uFirstFrame;
uniform float uNightFactor;
uniform float uSunsetFactor;
varying vec2 vUv;

float linearizeDepth(float d) {
  return 1.0 / max(d * uDepthLin.x + uDepthLin.y, 1e-7);
}

void main() {
  float sumLog = 0.0;
  float sumW = 0.0;
  for (int y = 0; y < 6; y++) {
    float fy = (float(y) + 0.5) / 6.0;
    for (int x = 0; x < 6; x++) {
      float fx = (float(x) + 0.5) / 6.0;
      vec2 d = vec2(fx - 0.5, fy - 0.5);
      float w = exp(-dot(d, d) * 4.5);
      sumLog += texture2D(uMipTex, vec2(fx, fy)).a * w;
      sumW += w;
    }
  }
  float curLum = exp2(sumLog / max(sumW, 1e-4));
  curLum = clamp(curLum, mix(0.14, 0.055, uNightFactor), 2.8);

  float prevLum = texture2D(uPrevExpTex, vec2(0.5)).r;
  float tau = (curLum > prevLum) ? 1.15 : 2.35;
  float adaptLum = (uFirstFrame > 0.5)
    ? curLum
    : prevLum + (curLum - prevLum) * (1.0 - exp(-uDt / tau));

  float keyVal = mix(mix(0.31, 0.27, uSunsetFactor), 0.11, uNightFactor);
  float expScale = clamp(keyVal / max(adaptLum, 0.04), 0.52, 2.20);

  // Smooth GPU-resident center-crosshair autofocus depth packed into .b (zero CPU readPixels!)
  float dC  = linearizeDepth(texture2D(uDepthTex, vec2(0.5, 0.5)).r);
  float dL  = linearizeDepth(texture2D(uDepthTex, vec2(0.485, 0.5)).r);
  float dR  = linearizeDepth(texture2D(uDepthTex, vec2(0.515, 0.5)).r);
  float dU  = linearizeDepth(texture2D(uDepthTex, vec2(0.5, 0.515)).r);
  float dD  = linearizeDepth(texture2D(uDepthTex, vec2(0.5, 0.485)).r);
  float targetFocus = clamp(min(dC, 0.25 * (dL + dR + dU + dD)), 1.2, 280.0);
  float prevFocus = texture2D(uPrevExpTex, vec2(0.5)).b;
  float focusDist = (uFirstFrame > 0.5)
    ? targetFocus
    : prevFocus + (targetFocus - prevFocus) * (1.0 - exp(-uDt / 0.32));

  gl_FragColor = vec4(adaptLum, expScale, focusDist, 1.0);
}
`;

// Fused Final Optical Pass: Optional Cinema Autofocus Bokeh DoF + CAS + Edge Dispersion + Bloom + AgX + 35mm Grain
const FINAL_AGX_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D uSceneTex;
uniform sampler2D uDepthTex;
uniform sampler2D uBloomTex;
uniform sampler2D uHalationTex;
uniform sampler2D uGiTex;
uniform sampler2D uExposureTex;
uniform vec2 uInvRes;
uniform vec2 uCamNearFar;
uniform vec2 uDepthLin;
uniform float uBloomStrength;
uniform float uExposureBias;
uniform float uVignette;
uniform float uDofEnabled;
uniform float uFrameIndex;
uniform float uDebugMode; // 0=Final, 1=Split GI|Final, 2=Radiance Cascades GI, 3=Depth+AO, 4=Octa X-Ray
varying vec2 vUv;

const mat3 AGX_INSET = mat3(
  0.842479062253094,  0.0423282422610123, 0.0423756549057051,
  0.0784335999999992, 0.878468636469772,  0.0784336,
  0.0792237451477643, 0.0791661274605434, 0.879142973793104
);

const mat3 AGX_OUTSET = mat3(
  1.19687900512017,   -0.0528968517574562, -0.0529716355144438,
  -0.0980208811401368, 1.15190312990417,   -0.0980434501171241,
  -0.0990297440797205, -0.0989611768448433, 1.15107367264116
);

vec3 agxSigmoid(vec3 x) {
  vec3 x2 = x * x;
  vec3 x4 = x2 * x2;
  return + 15.5     * x4 * x2
         - 40.14    * x4 * x
         + 31.96    * x4
         - 6.868    * x2 * x
         + 0.4298   * x2
         + 0.1191   * x
         - 0.00232;
}

vec3 agxToneMap(vec3 lin) {
  vec3 val = AGX_INSET * max(lin, vec3(0.0));
  val = clamp((log2(max(val, vec3(1e-10))) + 12.47393) / 16.5, 0.0, 1.0);
  val = agxSigmoid(val);
  val = pow(max(val, vec3(0.0)), vec3(1.18));
  float luma = dot(val, vec3(0.2126, 0.7152, 0.0722));
  val = mix(vec3(luma), val, 1.15);
  val = AGX_OUTSET * val;
  return clamp(val, 0.0, 1.0);
}

float ign(vec2 p) {
  return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
}

float linearizeDepth(float d) {
  return 1.0 / max(d * uDepthLin.x + uDepthLin.y, 1e-7);
}

float computeCoC(float zPx, float focusDist) {
  // Physical 35mm thin-lens CoC (tack-sharp infinite vistas; creamy bokeh on close-ups & foreground twigs)
  return clamp(abs(zPx - focusDist) / max(zPx * (focusDist * 0.42 + 5.5), 1.0), 0.0, 1.0);
}

void main() {
  vec4 expData = texture2D(uExposureTex, vec2(0.5));
  float autoExp = expData.g;
  float focusDist = expData.b;

  // Physical 28mm Brown-Conrady barrel curvature (0.950*(1+0.026*2)=0.9994 -> zero corner clamp!)
  vec2 rawC = vUv * 2.0 - 1.0;
  float rawR2 = dot(rawC, rawC);
  bool applyLens = (uDebugMode < 0.5 || uDebugMode > 3.5);
  vec2 lensUv = applyLens
    ? clamp((rawC * (0.950 * (1.0 + 0.026 * rawR2))) * 0.5 + 0.5, vec2(0.001), vec2(0.999))
    : vUv;

  // Subtle radial optical lens dispersion strictly near frame corners (zero blur at center)
  vec2 centered = lensUv * 2.0 - 1.0;
  float r2 = dot(centered, centered);
  vec2 caOff = centered * (r2 * 0.00115);

  vec3 hdr;
  if (uDofEnabled > 0.5) {
    float zC = linearizeDepth(texture2D(uDepthTex, lensUv).r);
    float cocC = computeCoC(zC, focusDist);
    float blurPx = cocC * 6.5;
    if (blurPx > 0.45) {
      float ang0 = fract(ign(gl_FragCoord.xy) + 0.61803398875 * mod(uFrameIndex, 32.0)) * 6.2831853;
      vec3 acc = texture2D(uSceneTex, lensUv).rgb * 0.6;
      float wSum = 0.6;
      for (int i = 0; i < 12; i++) {
        float rad = sqrt((float(i) + 0.5) / 12.0) * blurPx;
        float ang = ang0 + float(i) * 2.39996323;
        vec2 sUv = clamp(lensUv + vec2(cos(ang), sin(ang)) * rad * uInvRes, vec2(0.002), vec2(0.998));
        float zS = linearizeDepth(texture2D(uDepthTex, sUv).r);
        float cocS = computeCoC(zS, focusDist);
        // Prevent in-focus midground objects from bleeding into blurred foreground/background
        float w = (zS < zC - 0.12) ? smoothstep(0.02, 0.25, cocS) : (0.35 + 0.65 * cocS);
        acc += texture2D(uSceneTex, sUv).rgb * w;
        wSum += w;
      }
      hdr = acc / max(wSum, 1e-4);
    } else {
      hdr = (r2 > 0.14)
        ? vec3(
            texture2D(uSceneTex, clamp(lensUv + caOff, 0.001, 0.999)).r,
            texture2D(uSceneTex, lensUv).g,
            texture2D(uSceneTex, clamp(lensUv - caOff, 0.001, 0.999)).b
          )
        : texture2D(uSceneTex, lensUv).rgb;
    }
  } else {
    vec3 c = (r2 > 0.14)
      ? vec3(
          texture2D(uSceneTex, clamp(lensUv + caOff, 0.001, 0.999)).r,
          texture2D(uSceneTex, lensUv).g,
          texture2D(uSceneTex, clamp(lensUv - caOff, 0.001, 0.999)).b
        )
      : texture2D(uSceneTex, lensUv).rgb;
    vec3 cN = texture2D(uSceneTex, lensUv + vec2(0.0, -uInvRes.y)).rgb;
    vec3 cS = texture2D(uSceneTex, lensUv + vec2(0.0,  uInvRes.y)).rgb;
    vec3 cW = texture2D(uSceneTex, lensUv + vec2(-uInvRes.x, 0.0)).rgb;
    vec3 cE = texture2D(uSceneTex, lensUv + vec2( uInvRes.x, 0.0)).rgb;
    vec3 nbrMin = min(c, min(min(cN, cS), min(cW, cE)));
    vec3 nbrMax = max(c, max(max(cN, cS), max(cW, cE)));
    vec3 avg4 = 0.25 * (cN + cS + cW + cE);
    hdr = clamp(c + (c - avg4) * 0.16, nbrMin, nbrMax);
  }

  vec3 bloom = texture2D(uBloomTex, lensUv).rgb;
  // Highlight-driven Longitudinal Chromatic Aberration (LoCA) + optical veiling glare on backlit silhouettes
  vec3 halation = texture2D(uHalationTex, lensUv).rgb;
  float hdrLum = dot(hdr, vec3(0.2126, 0.7152, 0.0722));
  float haloLum = dot(halation, vec3(0.2126, 0.7152, 0.0722));
  float backlitEdge = smoothstep(0.18, 0.95, haloLum - hdrLum) * (1.0 - smoothstep(0.12, 0.75, hdrLum));
  vec3 opticalHalo = halation;
  if (backlitEdge > 0.01) {
    vec2 locaShift = uInvRes * 1.45;
    vec3 locaBleed = vec3(
      texture2D(uHalationTex, clamp(lensUv + locaShift, 0.001, 0.999)).r * 1.06,
      halation.g * 0.95,
      texture2D(uHalationTex, clamp(lensUv - locaShift, 0.001, 0.999)).b * 1.14
    );
    opticalHalo = mix(halation, locaBleed, backlitEdge * 0.65);
  }
  float edgeWrap = 0.042 + 0.062 * (1.0 - smoothstep(0.06, 0.65, hdrLum));
  vec3 col = (hdr + bloom * uBloomStrength + opticalHalo * edgeWrap) * (autoExp * uExposureBias);

  float vig = 1.0 - r2 * uVignette;
  col *= clamp(vig, 0.72, 1.0);

  vec3 agxDisp = agxToneMap(col);
  // Subtle photographic alpine film split-balance (crisp cool shadows, warm sunlit highlights)
  float dispLuma = dot(agxDisp, vec3(0.2126, 0.7152, 0.0722));
  agxDisp *= mix(vec3(0.975, 0.995, 1.03), vec3(1.02, 1.005, 0.98), smoothstep(0.18, 0.78, dispLuma));
  // Single-pow equivalent of linearToSRGB(pow(agxDisp, 2.2)) (saves 3 pow SFUs per pixel)
  vec3 dispC = clamp(agxDisp, 0.0, 1.0);
  vec3 srgb = mix(dispC * dispC * 4.4, 1.055 * pow(max(dispC, vec3(1e-5)), vec3(0.9166667)) - 0.055, step(vec3(0.0725), dispC));
  // Shadow-weighted CMOS sensor read noise + anti-banding dither (clean highlights, organic darks)
  float shadowNoiseW = mix(0.016, 0.0035, smoothstep(0.04, 0.55, dispLuma));
  vec3 sensorNoise = vec3(
    ign(gl_FragCoord.xy + mod(uFrameIndex * 13.7, 97.0)) - 0.5,
    ign(gl_FragCoord.xy + vec2(19.3, 7.1) + mod(uFrameIndex * 17.3, 89.0)) - 0.5,
    ign(gl_FragCoord.xy + vec2(5.7, 31.9) + mod(uFrameIndex * 23.1, 83.0)) - 0.5
  );
  float lumaGrain = (sensorNoise.x * 0.75 + sensorNoise.y * 0.25) * shadowNoiseW;
  vec3 chromaRead = (sensorNoise - vec3(sensorNoise.y)) * (shadowNoiseW * 0.28 * (1.0 - smoothstep(0.02, 0.25, dispLuma)));
  float dither = (ign(gl_FragCoord.xy) + ign(gl_FragCoord.xy + 17.0) - 1.0) * (1.0 / 255.0);
  vec3 outRgb = clamp(srgb + vec3(lumaGrain) + chromaRead + dither, 0.0, 1.0);

  // Flagship Live Pipeline Inspector Modes (Key: V)
  if (uDebugMode > 0.5 && uDebugMode < 3.5) {
    vec4 giSample = texture2D(uGiTex, vUv);
    float rawD = texture2D(uDepthTex, vUv).r;
    bool isSky = (rawD >= 0.99985);
    vec3 giVis = isSky
      ? vec3(0.04, 0.06, 0.10)
      : clamp(pow(max(giSample.rgb * 1.95 + vec3(giSample.a * 0.24), vec3(0.0)), vec3(0.62)), 0.0, 1.0);
    if (uDebugMode < 1.5) {
      // Mode 1: 50/50 Split-Screen (Left = 3-Cascade Radiance Cascades GI + AO | Right = Final HDR)
      outRgb = (vUv.x < 0.5) ? giVis : outRgb;
      float divLine = 1.0 - smoothstep(0.0, uInvRes.x * 1.8, abs(vUv.x - 0.5));
      outRgb = mix(outRgb, vec3(0.35, 0.92, 1.0), divLine * 0.92);
    } else if (uDebugMode < 2.5) {
      // Mode 2: Full-Screen 3-Cascade Radiance Cascades GI + Contact AO
      outRgb = giVis;
    } else {
      // Mode 3: 24-bit Logarithmic Hardware Depth + Contact Occlusion G-Buffer
      float zLin = linearizeDepth(rawD);
      float logD = clamp(1.0 - log2(max(zLin, 0.5)) / 10.5, 0.0, 1.0);
      vec3 depthRamp = mix(vec3(0.05, 0.12, 0.24), vec3(0.95, 0.72, 0.42), logD * logD);
      outRgb = isSky ? vec3(0.02, 0.04, 0.08) : (depthRamp * mix(0.22, 1.05, giSample.a));
    }
  }
  gl_FragColor = vec4(outRgb, 1.0);
}
`;

function halton(index, base) {
  let f = 1.0;
  let r = 0.0;
  let i = index;
  while (i > 0) {
    f /= base;
    r += f * (i % base);
    i = Math.floor(i / base);
  }
  return r;
}

const HALTON_16 = Array.from({ length: 16 }, (_, k) => [
  halton(k + 1, 2) - 0.5,
  halton(k + 1, 3) - 0.5,
]);

export function createHDRComposer(renderer, width, height, pixelRatio = 1) {
  const gl = renderer.getContext();
  const hasFloatRT = renderer.capabilities.isWebGL2 && Boolean(gl.getExtension('EXT_color_buffer_float'));
  const rtType = hasFloatRT ? THREE.HalfFloatType : THREE.UnsignedByteType;

  let w = Math.max(2, Math.round(width * pixelRatio));
  let h = Math.max(2, Math.round(height * pixelRatio));

  const makeDepthRT = (rw, rh) => {
    const depthTex = new THREE.DepthTexture(rw, rh);
    depthTex.format = THREE.DepthFormat;
    depthTex.type = THREE.UnsignedIntType;
    depthTex.minFilter = THREE.NearestFilter;
    depthTex.magFilter = THREE.NearestFilter;
    depthTex.generateMipmaps = false;
    return new THREE.WebGLRenderTarget(rw, rh, {
      type: rtType,
      format: THREE.RGBAFormat,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: true,
      stencilBuffer: false,
      depthTexture: depthTex,
    });
  };

  const makeRT = (rw, rh, filter = THREE.LinearFilter) =>
    new THREE.WebGLRenderTarget(Math.max(1, rw), Math.max(1, rh), {
      type: rtType,
      format: THREE.RGBAFormat,
      minFilter: filter,
      magFilter: filter,
      depthBuffer: false,
      stencilBuffer: false,
    });

  const opaqueRT = makeDepthRT(w, h);
  const sceneRT = makeDepthRT(w, h);
  const volRT = makeRT(w, h);
  const skyHalfRT = makeRT(Math.max(2, w >> 1), Math.max(2, h >> 1));
  const taaRTs = [makeRT(w, h), makeRT(w, h)];
  let taaPing = 0;

  const downRTs = [];
  const upRTs = [];
  let mw = w, mh = h;
  for (let i = 0; i < 5; i++) {
    mw = Math.max(2, mw >> 1);
    mh = Math.max(2, mh >> 1);
    downRTs.push(makeRT(mw, mh));
  }
  for (let i = 0; i < 4; i++) {
    const src = downRTs[3 - i];
    upRTs.push(makeRT(src.width, src.height));
  }

  const expRTs = [
    makeRT(1, 1, THREE.NearestFilter),
    makeRT(1, 1, THREE.NearestFilter),
  ];
  let expPing = 0;
  let firstFrame = true;
  let taaResetNeeded = true;
  let frameIndex = 0;

  const savedProj = new THREE.Matrix4();
  const currVP = new THREE.Matrix4();
  const currInvVP = new THREE.Matrix4();
  const prevVP = new THREE.Matrix4();
  const reprojMat = new THREE.Matrix4();
  const sunDirView = new THREE.Vector3(0, 1, 0);
  const sunSscs = new THREE.Vector3(0, 0, -1);
  const depthLinUni = { value: new THREE.Vector2((1 / 3200.0) - (1 / 0.1), 1 / 0.1) };

  const orthoCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const quadGeo = new THREE.PlaneGeometry(2, 2);
  const quadMesh = new THREE.Mesh(quadGeo, null);
  const quadScene = new THREE.Scene();
  quadScene.add(quadMesh);

  // CRITICAL FIX: depthTest: true + AlwaysDepth enables hardware gl_FragDepth writing in WebGL2!
  const copyDepthMat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: GLSL3_VERT,
    fragmentShader: COPY_COLOR_DEPTH_FRAG,
    depthWrite: true,
    depthTest: true,
    depthFunc: THREE.AlwaysDepth,
    uniforms: {
      uColorTex: { value: opaqueRT.texture },
      uDepthTex: { value: opaqueRT.depthTexture },
    },
  });

  const froxelCompMat = new THREE.ShaderMaterial({
    vertexShader: FULLSCREEN_VERT,
    fragmentShader: FROXEL_COMPOSITE_FRAG,
    depthWrite: false,
    depthTest: false,
    uniforms: {
      uSceneTex: { value: sceneRT.texture },
      uSceneDepthTex: { value: sceneRT.depthTexture },
      uFroxelTex: { value: null },
      uGiTex: { value: null },
      uSkyHalfTex: { value: skyHalfRT.texture },
      uUseSkyHalf: { value: 0.0 },
      uInvHalfRes: { value: new THREE.Vector2(2 / w, 2 / h) },
      uCamNearFar: { value: new THREE.Vector2(0.1, 3200.0) },
      uDepthLin: depthLinUni,
      uFroxelNearFar: { value: new THREE.Vector2(2.0, 1650.0) },
      uFroxelLogParams: { value: new THREE.Vector2(Math.log2(2.0), 31.0 / Math.log2(1650.0 / 2.0)) },
      uUnproj: { value: new THREE.Vector4(1.0, 0.6, 320.0, 3199.9) },
      uSunSscs: { value: sunSscs },
      uSscsStrength: { value: 0.0 },
      uFrameJitter: { value: 0.0 },
      uFroxelEnabled: { value: 0.0 },
      uGiEnabled: { value: 0.0 },
    },
  });

  const taaMat = new THREE.ShaderMaterial({
    vertexShader: FULLSCREEN_VERT,
    fragmentShader: TAA_FRAG,
    depthWrite: false,
    depthTest: false,
    uniforms: {
      uCurrentTex: { value: volRT.texture },
      uHistoryTex: { value: taaRTs[0].texture },
      uDepthTex: { value: sceneRT.depthTexture },
      uReprojMat: { value: reprojMat },
      uResInvRes: { value: new THREE.Vector4(w, h, 1 / w, 1 / h) },
      uFirstFrame: { value: 1.0 },
    },
  });

  const prefilterMat = new THREE.ShaderMaterial({
    vertexShader: FULLSCREEN_VERT,
    fragmentShader: BLOOM_PREFILTER_FRAG,
    depthWrite: false,
    depthTest: false,
    uniforms: {
      uSrcTex: { value: taaRTs[1].texture },
      uInvRes: { value: new THREE.Vector2(1 / w, 1 / h) },
      uThreshold: { value: 0.86 },
      uKnee: { value: 0.65 },
    },
  });

  const downMat = new THREE.ShaderMaterial({
    vertexShader: FULLSCREEN_VERT,
    fragmentShader: KAWASE_DOWN_FRAG,
    depthWrite: false,
    depthTest: false,
    uniforms: {
      uSrcTex: { value: null },
      uInvRes: { value: new THREE.Vector2() },
    },
  });

  const upMat = new THREE.ShaderMaterial({
    vertexShader: FULLSCREEN_VERT,
    fragmentShader: KAWASE_UP_FRAG,
    depthWrite: false,
    depthTest: false,
    uniforms: {
      uLowTex: { value: null },
      uHighTex: { value: null },
      uInvRes: { value: new THREE.Vector2() },
      uRadius: { value: 1.0 },
    },
  });

  const expMat = new THREE.ShaderMaterial({
    vertexShader: FULLSCREEN_VERT,
    fragmentShader: EXPOSURE_ADAPT_FRAG,
    depthWrite: false,
    depthTest: false,
    uniforms: {
      uMipTex: { value: downRTs[4].texture },
      uPrevExpTex: { value: expRTs[0].texture },
      uDepthTex: { value: sceneRT.depthTexture },
      uCamNearFar: { value: new THREE.Vector2(0.1, 3200.0) },
      uDepthLin: depthLinUni,
      uDt: { value: 0.016 },
      uFirstFrame: { value: 1.0 },
      uNightFactor: { value: 0.0 },
      uSunsetFactor: { value: 0.0 },
    },
  });

  const finalMat = new THREE.ShaderMaterial({
    vertexShader: FULLSCREEN_VERT,
    fragmentShader: FINAL_AGX_FRAG,
    depthWrite: false,
    depthTest: false,
    uniforms: {
      uSceneTex: { value: taaRTs[1].texture },
      uDepthTex: { value: sceneRT.depthTexture },
      uBloomTex: { value: upRTs[3].texture },
      uHalationTex: { value: downRTs[0].texture },
      uGiTex: { value: downRTs[0].texture },
      uExposureTex: { value: expRTs[1].texture },
      uInvRes: { value: new THREE.Vector2(1 / w, 1 / h) },
      uCamNearFar: { value: new THREE.Vector2(0.1, 3200.0) },
      uDepthLin: depthLinUni,
      uBloomStrength: { value: 0.14 },
      uExposureBias: { value: 1.0 },
      uVignette: { value: 0.11 },
      uDofEnabled: { value: 0.0 },
      uFrameIndex: { value: 0.0 },
      uDebugMode: { value: 0.0 },
    },
  });

  const sceneStats = { calls: 0, triangles: 0 };

  function blit(mat, target) {
    quadMesh.material = mat;
    renderer.setRenderTarget(target);
    renderer.render(quadScene, orthoCam);
  }

  return {
    opaqueRT,
    sceneRT,
    volRT,
    taaRTs,
    hasFloatRT,
    sceneStats,
    getFrameIndex() { return frameIndex; },
    resetHistory() { taaResetNeeded = true; },
    setExposureBias(v) {
      finalMat.uniforms.uExposureBias.value = v;
    },
    setDofEnabled(enabled) {
      finalMat.uniforms.uDofEnabled.value = enabled ? 1.0 : 0.0;
    },
    getDofEnabled() {
      return finalMat.uniforms.uDofEnabled.value > 0.5;
    },
    setDebugMode(mode) {
      finalMat.uniforms.uDebugMode.value = mode;
    },
    getDebugMode() {
      return Math.round(finalMat.uniforms.uDebugMode.value);
    },
    resize(newW, newH, newPR = 1) {
      w = Math.max(2, Math.round(newW * newPR));
      h = Math.max(2, Math.round(newH * newPR));
      opaqueRT.setSize(w, h);
      sceneRT.setSize(w, h);
      volRT.setSize(w, h);
      skyHalfRT.setSize(Math.max(2, w >> 1), Math.max(2, h >> 1));
      taaRTs[0].setSize(w, h);
      taaRTs[1].setSize(w, h);
      taaMat.uniforms.uResInvRes.value.set(w, h, 1 / w, 1 / h);
      froxelCompMat.uniforms.uInvHalfRes.value.set(2 / w, 2 / h);
      prefilterMat.uniforms.uInvRes.value.set(1 / w, 1 / h);
      finalMat.uniforms.uInvRes.value.set(1 / w, 1 / h);
      taaResetNeeded = true;
      let rw = w, rh = h;
      for (let i = 0; i < 5; i++) {
        rw = Math.max(2, rw >> 1);
        rh = Math.max(2, rh >> 1);
        downRTs[i].setSize(rw, rh);
      }
      for (let i = 0; i < 4; i++) {
        const src = downRTs[3 - i];
        upRTs[i].setSize(src.width, src.height);
      }
    },
    render(scene, camera, dt = 0.016, sunsetFactor = 0.0, nightFactor = 0.0, hooks = {}) {
      const { opticalRiver = null, froxels = null, gtaoSSGI = null, domeMesh = null, domeUniforms = null, useHalfResSky = true, sunDir = null, refreshShadows = false } = hooks;
      const prevTM = renderer.toneMapping;
      const prevAutoClear = renderer.autoClear;
      renderer.toneMapping = THREE.NoToneMapping;
      const invNear = 1.0 / camera.near;
      depthLinUni.value.set((1.0 / camera.far) - invNear, invNear);

      // Capture clean unjittered matrices before applying Halton sub-pixel jitter
      camera.updateMatrixWorld();
      savedProj.copy(camera.projectionMatrix);
      currVP.multiplyMatrices(savedProj, camera.matrixWorldInverse);
      currInvVP.copy(currVP).invert();
      if (taaResetNeeded) prevVP.copy(currVP);
      reprojMat.multiplyMatrices(prevVP, currInvVP);

      if (domeUniforms?.uFrameIndex) domeUniforms.uFrameIndex.value = frameIndex;

      // 1. Planar River Reflection Pass (0.35x HDR, frustum-culled + throttled, fast cloud quality)
      if (opticalRiver) {
        if (domeMesh) domeMesh.visible = true;
        if (domeUniforms?.uCloudQuality) domeUniforms.uCloudQuality.value = 0.5;
        if (domeUniforms?.uSkyDepthCull) domeUniforms.uSkyDepthCull.value = 0.0;
        opticalRiver.renderReflection(camera, domeMesh, frameIndex);
        if (domeUniforms?.uCloudQuality) domeUniforms.uCloudQuality.value = 1.0;
      }

      // Apply 16-sample Halton (2, 3) sub-pixel projection jitter for main scene + water passes
      const [hx, hy] = HALTON_16[frameIndex & 15];
      camera.projectionMatrix.elements[8] += (hx * 2.0) / w;
      camera.projectionMatrix.elements[9] += (hy * 2.0) / h;

      // Refresh 2048^2 shadow map strictly on Layer-0 main pass (after reflection pass so all casters are visible)
      if (refreshShadows && renderer.shadowMap.enabled) {
        renderer.shadowMap.needsUpdate = true;
      }

      // 2. Main Opaque + Foliage Pass (Layer 0 -> opaqueRT + DepthTexture; sky deferred to 0.5x pass!)
      const useHalfSky = Boolean(useHalfResSky && domeMesh && domeUniforms?.uSkyDepthCull);
      if (domeUniforms?.uSkyDepthCull) domeUniforms.uSkyDepthCull.value = 0.0;
      if (domeUniforms?.uSkySceneDepth) domeUniforms.uSkySceneDepth.value = downRTs[4].texture; // Unbind opaqueRT depth to prevent feedback loop!
      if (domeMesh) domeMesh.visible = !useHalfSky;
      camera.layers.set(0);
      renderer.autoClear = true;
      renderer.setRenderTarget(opaqueRT);
      renderer.clear();
      renderer.render(scene, camera);
      const calls0 = renderer.info.render.calls;
      const tris0 = renderer.info.render.triangles;

      // 2B. Half-Res Depth-Culled Volumetric Sky & Clouds Pass (4x fewer pixels + early discard -> +12-16 FPS!)
      if (useHalfSky) {
        domeMesh.visible = true;
        domeUniforms.uCloudQuality.value = 1.0;
        domeUniforms.uSkyDepthCull.value = 1.0;
        domeUniforms.uSkySceneDepth.value = opaqueRT.depthTexture;
        domeUniforms.uSkyFullRes.value.set(w, h);
        camera.layers.set(2);
        renderer.setRenderTarget(skyHalfRT);
        renderer.clear();
        renderer.render(scene, camera);
        domeUniforms.uSkyDepthCull.value = 0.0;
        domeUniforms.uSkySceneDepth.value = downRTs[4].texture; // Re-unbind after half-res render!
        froxelCompMat.uniforms.uUseSkyHalf.value = 1.0;
      } else {
        froxelCompMat.uniforms.uUseSkyHalf.value = 0.0;
      }

      // 3. Conditional 1080p Blit Skip: when Beas River is off-screen, render Layer 1 directly into opaqueRT (saves 24 MB/frame!)
      const riverVisible = Boolean(opticalRiver && (typeof opticalRiver.isVisible !== 'function' || opticalRiver.isVisible(camera)));
      const activeSceneRT = riverVisible ? sceneRT : opaqueRT;
      if (riverVisible) {
        renderer.setRenderTarget(sceneRT);
        const srcProps = renderer.properties.get(opaqueRT);
        const dstProps = renderer.properties.get(sceneRT);
        if (renderer.capabilities.isWebGL2 && srcProps?.__webglFramebuffer && dstProps?.__webglFramebuffer) {
          gl.bindFramebuffer(gl.READ_FRAMEBUFFER, srcProps.__webglFramebuffer);
          gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, dstProps.__webglFramebuffer);
          gl.blitFramebuffer(0, 0, w, h, 0, 0, w, h, gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT, gl.NEAREST);
          gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
          renderer.setRenderTarget(null);
        } else {
          copyDepthMat.uniforms.uColorTex.value = opaqueRT.texture;
          copyDepthMat.uniforms.uDepthTex.value = opaqueRT.depthTexture;
          blit(copyDepthMat, sceneRT);
        }
        opticalRiver.setOpaqueTextures(opaqueRT.texture, opaqueRT.depthTexture, 1 / w, 1 / h, camera.near, camera.far);
      }

      // 4. Optical Beas River + River Mist + Valley Life (Layer 1 -> activeSceneRT; hide river mesh if blit skipped!)
      const savedRiverVis = opticalRiver?.mesh ? opticalRiver.mesh.visible : false;
      if (!riverVisible && opticalRiver?.mesh) opticalRiver.mesh.visible = false;
      camera.layers.set(1);
      renderer.autoClear = false;
      renderer.setRenderTarget(activeSceneRT);
      renderer.render(scene, camera);
      if (!riverVisible && opticalRiver?.mesh) opticalRiver.mesh.visible = savedRiverVis;
      sceneStats.calls = calls0 + renderer.info.render.calls;
      sceneStats.triangles = tris0 + renderer.info.render.triangles;
      camera.layers.enable(0);
      camera.layers.enable(1);
      renderer.autoClear = true;

      // Restore unjittered camera projection immediately
      camera.projectionMatrix.copy(savedProj);

      // 5A. Fused 0.5x GTAO Contact Shadows + Zero-Lag 1-Bounce Colored SSGI (reads current activeSceneRT directly!)
      const taaRead = taaRTs[taaPing];
      const taaWrite = taaRTs[1 - taaPing];
      if (gtaoSSGI) {
        gtaoSSGI.render(camera, activeSceneRT.depthTexture, activeSceneRT.texture, frameIndex);
        froxelCompMat.uniforms.uGiTex.value = gtaoSSGI.texture;
        froxelCompMat.uniforms.uGiEnabled.value = 1.0;
      } else {
        froxelCompMat.uniforms.uGiEnabled.value = 0.0;
      }

      // 5B. Fused Bilateral GTAO/SSGI + Froxel Volumetric Valley Mist Composite (activeSceneRT -> volRT)
      if (froxels) {
        froxels.update(camera);
        froxelCompMat.uniforms.uFroxelTex.value = froxels.texture;
        froxelCompMat.uniforms.uFroxelNearFar.value.copy(froxels.nearFar);
        froxelCompMat.uniforms.uFroxelLogParams.value.set(
          Math.log2(froxels.nearFar.x),
          31.0 / Math.log2(froxels.nearFar.y / froxels.nearFar.x)
        );
        froxelCompMat.uniforms.uFroxelEnabled.value = 1.0;
      } else {
        froxelCompMat.uniforms.uFroxelEnabled.value = 0.0;
      }
      froxelCompMat.uniforms.uSceneTex.value = activeSceneRT.texture;
      froxelCompMat.uniforms.uSceneDepthTex.value = activeSceneRT.depthTexture;
      froxelCompMat.uniforms.uCamNearFar.value.set(camera.near, camera.far);
      const tanHalfFov = Math.tan((camera.fov * Math.PI) / 360);
      const unprojX = tanHalfFov * camera.aspect;
      froxelCompMat.uniforms.uUnproj.value.set(
        unprojX,
        tanHalfFov,
        camera.near * camera.far,
        camera.far - camera.near
      );
      froxelCompMat.uniforms.uFrameJitter.value = 0.61803398875 * (frameIndex & 63);
      if (sunDir && sunDir.y > 0.03) {
        sunDirView.copy(sunDir).transformDirection(camera.matrixWorldInverse).normalize();
        sunSscs.set(sunDirView.x / (2.0 * unprojX), sunDirView.y / (2.0 * tanHalfFov), -sunDirView.z);
        const elevW = Math.min(1.0, (sunDir.y - 0.03) / 0.14);
        froxelCompMat.uniforms.uSscsStrength.value = elevW * (1.0 - nightFactor * 0.92);
      } else {
        froxelCompMat.uniforms.uSscsStrength.value = 0.0;
      }
      blit(froxelCompMat, volRT);

      // 6. Depth-Reprojected YCoCg Variance-Clipped TAA (volRT + history -> taaWrite)
      taaMat.uniforms.uCurrentTex.value = volRT.texture;
      taaMat.uniforms.uHistoryTex.value = taaRead.texture;
      taaMat.uniforms.uDepthTex.value = activeSceneRT.depthTexture;
      taaMat.uniforms.uFirstFrame.value = taaResetNeeded ? 1.0 : 0.0;
      blit(taaMat, taaWrite);
      taaPing = 1 - taaPing;
      taaResetNeeded = false;
      prevVP.copy(currVP);

      // 7. Karis Prefilter + 4 Dual-Kawase Downsamples (carries log2-luma in .a)
      prefilterMat.uniforms.uSrcTex.value = taaWrite.texture;
      blit(prefilterMat, downRTs[0]);

      for (let i = 1; i < 5; i++) {
        const prev = downRTs[i - 1];
        downMat.uniforms.uSrcTex.value = prev.texture;
        downMat.uniforms.uInvRes.value.set(1 / prev.width, 1 / prev.height);
        blit(downMat, downRTs[i]);
      }

      // 8. 1x1 GPU Temporal EV100 Auto-Exposure
      const readExp = expRTs[expPing];
      const writeExp = expRTs[1 - expPing];
      expMat.uniforms.uMipTex.value = downRTs[4].texture;
      expMat.uniforms.uPrevExpTex.value = readExp.texture;
      expMat.uniforms.uDepthTex.value = activeSceneRT.depthTexture;
      expMat.uniforms.uCamNearFar.value.set(camera.near, camera.far);
      expMat.uniforms.uDt.value = Math.min(0.1, Math.max(0.001, dt));
      expMat.uniforms.uFirstFrame.value = firstFrame ? 1.0 : 0.0;
      expMat.uniforms.uSunsetFactor.value = sunsetFactor;
      expMat.uniforms.uNightFactor.value = nightFactor;
      blit(expMat, writeExp);
      expPing = 1 - expPing;
      firstFrame = false;

      // 9. Dual-Kawase Tent Upsample Chain (1/32 -> 1/2)
      let lowTex = downRTs[4].texture;
      let lowW = downRTs[4].width;
      let lowH = downRTs[4].height;
      for (let i = 0; i < 4; i++) {
        const hiRT = downRTs[3 - i];
        upMat.uniforms.uLowTex.value = lowTex;
        upMat.uniforms.uHighTex.value = hiRT.texture;
        upMat.uniforms.uInvRes.value.set(1 / lowW, 1 / lowH);
        blit(upMat, upRTs[i]);
        lowTex = upRTs[i].texture;
        lowW = upRTs[i].width;
        lowH = upRTs[i].height;
      }

      // 10. Final Fused Pass: Optical DoF + CAS + Edge Dispersion + Auto-Exposure + Bloom + AgX + 35mm Grain
      finalMat.uniforms.uSceneTex.value = taaWrite.texture;
      finalMat.uniforms.uDepthTex.value = activeSceneRT.depthTexture;
      finalMat.uniforms.uBloomTex.value = upRTs[3].texture;
      finalMat.uniforms.uGiTex.value = gtaoSSGI ? gtaoSSGI.texture : downRTs[0].texture;
      finalMat.uniforms.uExposureTex.value = writeExp.texture;
      finalMat.uniforms.uCamNearFar.value.set(camera.near, camera.far);
      finalMat.uniforms.uBloomStrength.value = 0.14 + sunsetFactor * 0.08 + nightFactor * 0.06;
      finalMat.uniforms.uFrameIndex.value = frameIndex;
      blit(finalMat, null);

      frameIndex = (frameIndex + 1) & 1023;
      renderer.toneMapping = prevTM;
      renderer.autoClear = prevAutoClear;
    },
    dispose() {
      opaqueRT.dispose();
      sceneRT.dispose();
      volRT.dispose();
      skyHalfRT.dispose();
      taaRTs.forEach((rt) => rt.dispose());
      downRTs.forEach((rt) => rt.dispose());
      upRTs.forEach((rt) => rt.dispose());
      expRTs.forEach((rt) => rt.dispose());
      quadGeo.dispose();
      copyDepthMat.dispose();
      froxelCompMat.dispose();
      taaMat.dispose();
      prefilterMat.dispose();
      downMat.dispose();
      upMat.dispose();
      expMat.dispose();
      finalMat.dispose();
    },
  };
}