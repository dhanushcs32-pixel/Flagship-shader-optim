// Shared world-space cloud density, 3-line slanted shadow projection,
// and 3-term fake GI (sun + sky hemisphere + ground bounce).
// Compatible with both GLSL ES 1.00 and GLSL ES 3.00.

uniform sampler2D uCloudNoiseTex;
uniform vec2 uWindOffset;
uniform vec4 uCloudSeed;
uniform vec4 uCloudShape;
uniform vec4 uCloudDynamics;
uniform vec4 uCloudPre0;
uniform vec4 uCloudPre1;
uniform vec4 uCloudPre2;
uniform vec4 uCloudPreM2;

vec2 roamerHash22(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy) * 2.0 - 1.0;
}

// 2D Simplex noise in [0, 1] (triangular lattice: zero 90-degree axis artifacts)
float roamerSimplex2D(vec2 p) {
  const float K1 = 0.366025404;
  const float K2 = 0.211324865;
  vec2 i = floor(p + (p.x + p.y) * K1);
  vec2 a = p - i + (i.x + i.y) * K2;
  float m = step(a.y, a.x);
  vec2 o = vec2(m, 1.0 - m);
  vec2 b = a - o + K2;
  vec2 c = a - 1.0 + 2.0 * K2;
  vec3 h = max(0.5 - vec3(dot(a, a), dot(b, b), dot(c, c)), 0.0);
  vec3 h2 = h * h;
  vec3 h4 = h2 * h2;
  vec2 g0 = roamerHash22(i);
  vec2 g1 = roamerHash22(i + o);
  vec2 g2 = roamerHash22(i + 1.0);
  vec3 invLen = inversesqrt(vec3(dot(g0, g0), dot(g1, g1), dot(g2, g2)) + 1e-4);
  vec3 n = h4 * invLen * vec3(dot(a, g0), dot(b, g1), dot(c, g2));
  return clamp(dot(n, vec3(70.0)) * 0.5 + 0.5, 0.0, 1.0);
}

// World-locked aperiodic dual-layer cloud density (matches fishbowl_dome 1:1 with zero tiling).
float roamerCloudDensityAt(vec2 worldXZ, float time, vec2 windDir, float cloudScale, float cloudCover) {
  if (uCloudPre2.w < 0.5) return 0.0;
  vec2 uvW = worldXZ * uCloudPre0.x - uCloudPre0.yz;
  vec4 n1 = texture2D(uCloudNoiseTex, uvW + uCloudSeed.xy);
  vec2 uv2 = uCloudPreM2.xy * uvW.x + uCloudPreM2.zw * uvW.y - uCloudPre1.xy + uCloudSeed.zw;
  vec4 n2 = texture2D(uCloudNoiseTex, uv2);

  float moisture = n1.a * 0.52 + n2.a * 0.48;
  float spatial  = n2.a * 0.65 + (1.0 - n1.a) * 0.35;
  float ts = clamp((spatial - uCloudPre2.x) * 1.92307692, 0.0, 1.0);
  float tp = clamp((spatial + uCloudPre2.z - 0.16) * 2.77777778, 0.0, 1.0);
  float localStr  = mix(ts * ts * (3.0 - 2.0 * ts) * uCloudPre2.y, 1.0, uCloudPre1.w);
  float puffToCum = mix(tp * tp * (3.0 - 2.0 * tp), 1.0, uCloudPre1.w);

  float smallPuffs = smoothstep(0.36, 0.86, n1.g) * smoothstep(0.26, 0.72, n1.r);
  float medCum     = clamp((mix(n1.r, max(n1.r, n2.r), 0.44) * (0.78 + 0.22 * n2.r) - 0.05) * 1.31578947, 0.0, 1.0);
  float wideStr    = clamp((max(n1.r * 0.54 + n2.a * 0.46, n2.r * 0.60 + n1.a * 0.40) - 0.10) * 1.35135135, 0.0, 1.0);

  float baseField = mix(mix(smallPuffs * 0.78 + medCum * 0.44, medCum, puffToCum), wideStr, localStr);
  float lo = uCloudPre1.z + (0.5 - moisture) * mix(0.24, 0.15, localStr);
  float tCov = clamp((baseField - lo) / mix(0.22, 0.28, localStr), 0.0, 1.0);
  return tCov * tCov * (3.0 - 2.0 * tCov) * uCloudPre0.w;
}

// Curved-Earth slanted sun-ray shadow projection (matches 3D volumetric cloud shell 1:1).
// Returns 0.0 (sunlit) .. 1.0 (full cloud shadow) for any 3D worldPos (wall, roof, ground, or fishbowl).
float roamerCloudShadow(vec3 worldPos, vec3 sunDir, float cloudAlt, float time, vec2 windDir, float cloudScale, float cloudCover) {
  if (sunDir.y <= 0.02) return 0.0;
  float midAlt = cloudAlt + 280.0;
  if (worldPos.y >= midAlt) return 0.0;
  const float RE = 450000.0;
  float b = (RE + worldPos.y) * sunDir.y;
  float c = (worldPos.y - midAlt) * (2.0 * RE + worldPos.y + midAlt);
  float t = max(-b + sqrt(max(b * b - c, 0.0)), 0.0);
  if (t >= 42000.0) return 0.0;
  vec2 cloudXZ = worldPos.xz + sunDir.xz * t;
  float d = roamerCloudDensityAt(cloudXZ, time, windDir, cloudScale, cloudCover);
  float distFade = 1.0 - smoothstep(22000.0, 42000.0, t);
  return smoothstep(0.08, 0.80, d) * smoothstep(0.02, 0.22, sunDir.y) * distFade;
}

// 3-term fake GI: directional sun + cool sky hemisphere + warm ground bounce.
vec3 roamerApplyFakeGI(
  vec3 albedo, vec3 normal, vec3 sunDir, float cloudShadow,
  vec3 sunColor, vec3 skyZenith, vec3 skyHorizon, vec3 groundBounce
) {
  float ndl = max(dot(normal, sunDir), 0.0);
  vec3 direct = sunColor * ndl * (1.0 - cloudShadow * 0.72);
  vec3 skyFill = mix(skyHorizon, skyZenith, clamp(normal.y * 0.5 + 0.5, 0.0, 1.0)) * (0.42 - cloudShadow * 0.12);
  float bounceWeight = max(-normal.y, 0.0) * 0.45 + (1.0 - abs(normal.y)) * 0.22;
  vec3 bounce = groundBounce * bounceWeight * (1.0 - cloudShadow * 0.5);
  return albedo * (direct + skyFill + bounce);
}
