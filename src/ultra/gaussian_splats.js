import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const SPLAT_BASE = './assets/splats';
const HERO_MESH_BASE = './assets/splats/hero_meshes';
const SPLAT_VER = 'ph_v13';
const ENABLE_PRELOADED_SPLATS = false; // Replaced by 1-draw 3D SDF-Brick Boulders + 325-tri Baked Logs + POM Debris Decals!
const CURATED_LIGHT_ONLY = true; // Skips heavy 100k-tri trees & clashing oversized slabs

function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
function srgbToLin(c) { return Math.pow(Math.max(c, 1e-4), 2.2); }

function shortestAxisNormal(sx, sy, sz, qx, qy, qz, qw, flipDownward, out) {
    const xx = qx * qx, yy = qy * qy, zz = qz * qz;
    const xy = qx * qy, xz = qx * qz, yz = qy * qz;
    const wx = qw * qx, wy = qw * qy, wz = qw * qz;
    let nx, ny, nz;
    if (sx <= sy && sx <= sz) {
        nx = 1 - 2 * (yy + zz); ny = 2 * (xy + wz); nz = 2 * (xz - wy);
    } else if (sy <= sx && sy <= sz) {
        nx = 2 * (xy - wz); ny = 1 - 2 * (xx + zz); nz = 2 * (yz + wx);
    } else {
        nx = 2 * (xz + wy); ny = 2 * (yz - wx); nz = 1 - 2 * (xx + yy);
    }
    if (flipDownward && ny < -0.15) { nx = -nx; ny = -ny; nz = -nz; }
    const inv = 1.0 / (Math.hypot(nx, ny, nz) || 1.0);
    out[0] = nx * inv; out[1] = ny * inv; out[2] = nz * inv;
}

function shuffleRawSplats(raw, seedInit = 1337) {
    const n = raw.count;
    let s = seedInit >>> 0;
    const swap3 = (arr, a, b) => {
        const a3 = a * 3, b3 = b * 3;
        for (let k = 0; k < 3; k++) {
            const t = arr[a3 + k]; arr[a3 + k] = arr[b3 + k]; arr[b3 + k] = t;
        }
    };
    const swap4 = (arr, a, b) => {
        const a4 = a * 4, b4 = b * 4;
        for (let k = 0; k < 4; k++) {
            const t = arr[a4 + k]; arr[a4 + k] = arr[b4 + k]; arr[b4 + k] = t;
        }
    };
    for (let i = n - 1; i > 0; i--) {
        s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
        const j = s % (i + 1);
        swap3(raw.centers, i, j);
        swap3(raw.scales, i, j);
        swap4(raw.quats, i, j);
        swap4(raw.colOp, i, j);
        swap4(raw.normWind, i, j);
        const ts = raw.seeds[i]; raw.seeds[i] = raw.seeds[j]; raw.seeds[j] = ts;
    }
}

const SPLAT_VERT = /* glsl */ `
precision highp float;

in vec3 aCenter;
in vec3 aScale;
in vec4 aQuat;         // (x, y, z, w) unit quaternion
in vec4 aColorOpacity; // linear RGB + opacity
in vec4 aNormalWind;   // xyz = local covariance normal, w = matClass (0=rock, 1=bark/wood, 2=foliage/tree)
in float aSeed;

uniform vec2  uViewport;
uniform float uDebugMode;
uniform float uMaxDist;
uniform float uLodAreaScale;
uniform float uLodFactor;

out vec2  vLocalPos;
out vec3  vColor;
out float vOpacity;
out vec3  vWorldNormal;
out vec3  vWorldPos;
out float vViewDist;
out float vDiskRad;
out float vLodFactor;
out float vMatClass;

mat3 quatToMat3(vec4 q) {
  float x = q.x, y = q.y, z = q.z, w = q.w;
  float xx = x * x, yy = y * y, zz = z * z;
  float xy = x * y, xz = x * z, yz = y * z;
  float wx = w * x, wy = w * y, wz = w * z;
  return mat3(
    vec3(1.0 - 2.0 * (yy + zz), 2.0 * (xy + wz),       2.0 * (xz - wy)),
    vec3(2.0 * (xy - wz),       1.0 - 2.0 * (xx + zz), 2.0 * (yz + wx)),
    vec3(2.0 * (xz + wy),       2.0 * (yz - wx),       1.0 - 2.0 * (xx + yy))
  );
}

void main() {
  vec4 worldPos4 = modelMatrix * vec4(aCenter, 1.0);
  vec4 viewPos = viewMatrix * worldPos4;
  float d = -viewPos.z;
  if (d < 0.14 || d > uMaxDist) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }

  vec3 nW = normalize(mat3(modelMatrix) * aNormalWind.xyz);
  vec3 viewDirW = normalize(cameraPosition - worldPos4.xyz);

  // Backface cull solid rocks/stumps/logs; keep two-sided leaves/grass/ferns visible from every angle
  if (aNormalWind.w < 1.5 && dot(nW, viewDirW) < -0.10 && uDebugMode < 0.5) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }

  vec4 clipCenter = projectionMatrix * viewPos;
  float clipLim = clipCenter.w * 1.22;
  if (abs(clipCenter.x) > clipLim || abs(clipCenter.y) > clipLim) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }

  float scaleMul = (uDebugMode > 0.5) ? 0.42 : 1.0;
  vec3 sc = max(aScale * (scaleMul * uLodAreaScale), vec3(0.002));
  mat3 R = quatToMat3(aQuat);

  // 100% WORLD-LOCKED 2DGS Tangent Disks (zero camera-dependent tilt -> zero moving particles)
  if (sc.z < 0.45 * min(sc.x, sc.y)) {
    const float SIGMA_2D = 1.55;
    vec3 tW = mat3(modelMatrix) * (R[0] * (sc.x * SIGMA_2D));
    vec3 bW = mat3(modelMatrix) * (R[1] * (sc.y * SIGMA_2D));
    vec3 wp = worldPos4.xyz + tW * position.x + bW * position.y;
    vLocalPos = position.xy * SIGMA_2D;
    vWorldPos = wp;
    gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
  } else {
    mat3 M = mat3(R[0] * sc.x, R[1] * sc.y, R[2] * sc.z);
    mat3 T = mat3(modelViewMatrix) * M;
    float fx = projectionMatrix[0][0] * 0.5 * uViewport.x;
    float fy = projectionMatrix[1][1] * 0.5 * uViewport.y;
    float limX = 1.3 * (0.5 * uViewport.x / max(fx, 1.0));
    float limY = 1.3 * (0.5 * uViewport.y / max(fy, 1.0));
    float tx = clamp(viewPos.x / d, -limX, limX) * d;
    float ty = clamp(viewPos.y / d, -limY, limY) * d;
    float invD = 1.0 / d;
    float invD2 = invD * invD;
    vec3 jRow0 = vec3(fx * invD, 0.0, fx * tx * invD2);
    vec3 jRow1 = vec3(0.0, fy * invD, fy * ty * invD2);
    vec3 a0 = vec3(dot(jRow0, T[0]), dot(jRow0, T[1]), dot(jRow0, T[2]));
    vec3 a1 = vec3(dot(jRow1, T[0]), dot(jRow1, T[1]), dot(jRow1, T[2]));
    float covXX = dot(a0, a0) + 0.22;
    float covXY = dot(a0, a1);
    float covYY = dot(a1, a1) + 0.22;
    float mid = 0.5 * (covXX + covYY);
    float det = max(covXX * covYY - covXY * covXY, 1e-4);
    float disc = sqrt(max(0.08, mid * mid - det));
    float l1 = mid + disc;
    float l2 = max(mid - disc, 0.08);
    vec2 rawMaj = vec2(covXY, l1 - covXX);
    vec2 majDir = (dot(rawMaj, rawMaj) > 1e-8) ? normalize(rawMaj) : vec2(1.0, 0.0);
    vec2 minDir = vec2(-majDir.y, majDir.x);
    const float SIGMA = 1.85;
    float r1 = min(SIGMA * sqrt(l1), 56.0);
    float r2 = min(SIGMA * sqrt(l2), 56.0);
    if (r1 < 0.45 && r2 < 0.45) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      return;
    }
    vec2 pxOff = majDir * (position.x * r1) + minDir * (position.y * r2);
    vec2 ndcOff = (pxOff * 2.0) / max(uViewport, vec2(1.0));
    vLocalPos = position.xy * SIGMA;
    vWorldPos = worldPos4.xyz;
    gl_Position = vec4(clipCenter.xy + ndcOff * clipCenter.w, clipCenter.z, clipCenter.w);
  }

  vColor = aColorOpacity.rgb;
  vOpacity = aColorOpacity.a;
  vWorldNormal = nW;
  vViewDist = length(worldPos4.xyz - cameraPosition);
  vDiskRad = 0.5 * (sc.x + sc.y);
  vLodFactor = uLodFactor;
  vMatClass = aNormalWind.w;
}
`;

function buildSplatFrag(cloudShadowChunk) {
    return /* glsl */ `
precision highp float;
#define texture2D texture

uniform float uTime;
uniform vec3  uSunDir;
uniform vec2  uWindDir;
uniform float uCloudAltLow;
uniform float uCloudScale;
uniform float uCloudCover;
uniform float uCloudShadowStrength;
uniform float uSunsetFactor;
uniform float uNightFactor;
uniform vec3  uSunLin;
uniform vec3  uSkyZenLin;
uniform vec3  uSkyHorizLin;
uniform float uSunIntensity;
uniform float uHemiIntensity;
uniform float uDebugMode;
uniform sampler2D uValleyShadowTex;
uniform vec4  uValleyShadowBounds;
uniform float uValleyShadowEnabled;
uniform sampler2D uRockDetMap;
uniform sampler2D uRockDetNorm;
uniform sampler2D uBarkDetMap;
uniform sampler2D uBarkDetNorm;
uniform float uDetailEnabled;
uniform float uProxInner;

in vec2  vLocalPos;
in vec3  vColor;
in float vOpacity;
in vec3  vWorldNormal;
in vec3  vWorldPos;
in float vViewDist;
in float vDiskRad;
in float vLodFactor;
in float vMatClass;

out vec4 fragColor;

${cloudShadowChunk}

float evalGGX(vec3 N, vec3 V, vec3 L, float rough) {
  vec3 H = normalize(L + V);
  float ndh = max(dot(N, H), 0.0);
  float ndv = max(dot(N, V), 0.001);
  float ndl = max(dot(N, L), 0.001);
  float a = max(rough * rough, 0.04);
  float a2 = a * a;
  float dDen = ndh * ndh * (a2 - 1.0) + 1.0;
  float D = a2 / (3.14159265 * dDen * dDen);
  float k = (rough + 1.0);
  k = (k * k) * 0.125;
  float G = (ndv / (ndv * (1.0 - k) + k)) * (ndl / (ndl * (1.0 - k) + k));
  float f1 = 1.0 - max(dot(H, V), 0.0);
  float f2 = f1 * f1;
  float F = 0.04 + 0.96 * (f2 * f2 * f1);
  return min((D * G * F) / (4.0 * ndv * ndl), 4.0);
}

vec3 sampleTriAlb(sampler2D tex, vec3 p, vec3 tw) {
  return texture(tex, p.zy).rgb * tw.x
       + texture(tex, p.xz).rgb * tw.y
       + texture(tex, p.xy).rgb * tw.z;
}

vec3 sampleTriNormPert(sampler2D tex, vec3 p, vec3 tw) {
  vec2 nx = texture(tex, p.zy).rg * 2.0 - 1.0;
  vec2 ny = texture(tex, p.xz).rg * 2.0 - 1.0;
  vec2 nz = texture(tex, p.xy).rg * 2.0 - 1.0;
  return vec3(ny.x * tw.y + nz.x * tw.z, nx.y * tw.x + nz.y * tw.z, nx.x * tw.x + ny.y * tw.y);
}

void main() {
  float r2 = dot(vLocalPos, vLocalPos);
  if (r2 > 2.40) discard;

  if (uDebugMode > 0.5) {
    if (r2 > 1.85) discard;
    float rim = smoothstep(1.0, 1.85, r2);
    vec3 lodCol = mix(vec3(0.75, 0.25, 1.35), vec3(0.18, 1.75, 2.15), vLodFactor);
    float ring = 1.0 - smoothstep(0.0, 0.35, abs(vViewDist - uProxInner));
    vec3 xCol = mix(lodCol, vec3(0.6, 3.0, 3.2), max(rim * 0.55, ring));
    gl_FragDepth = gl_FragCoord.z;
    fragColor = vec4(xCol, 1.0);
    return;
  }

  float pushM = r2 * 0.26 * clamp(vDiskRad, 0.003, 0.036);
  float viewZ = max(vViewDist, 0.16);
  float dz = (0.100003 / (viewZ * viewZ)) * pushM;
  gl_FragDepth = clamp(gl_FragCoord.z + dz, 0.0, 0.99999);

  vec3 N = normalize(vWorldNormal);
  if (!gl_FrontFacing && vMatClass > 1.5) N = -N;
  vec3 sun = normalize(uSunDir);
  vec3 V = normalize(cameraPosition - vWorldPos);
  float sunUp = smoothstep(-0.04, 0.14, sun.y) * (1.0 - uNightFactor * 0.92);

  float mtnSunVis = 1.0;
  float canyonAO = 1.0;
  if (uValleyShadowEnabled > 0.5) {
    vec2 vShadUv = (vWorldPos.xz - uValleyShadowBounds.xy) * uValleyShadowBounds.zw;
    if (vShadUv.x >= 0.0 && vShadUv.x <= 1.0 && vShadUv.y >= 0.0 && vShadUv.y <= 1.0) {
      vec2 vs = texture(uValleyShadowTex, vShadUv).rg;
      mtnSunVis = mix(0.08, 1.0, vs.r);
      canyonAO  = vs.g;
    }
  }
  float shadVis = clamp(uCloudShadowStrength * 1.15, 0.0, 0.95);
  float cShad = (sun.y > 0.02 && mtnSunVis > 0.09 && shadVis > 0.005)
    ? roamerCloudShadow(vWorldPos, sun, uCloudAltLow, uTime, uWindDir, uCloudScale, uCloudCover)
    : 0.0;
  float directVis = mtnSunVis * (1.0 - cShad * shadVis);

  if (sun.y > 0.05 && vWorldPos.y < 13.5 && vWorldPos.x > -7.5 && vWorldPos.x < 17.5 && vWorldPos.z > -32.0 && vWorldPos.z < 56.0) {
    float goboX = smoothstep(-7.5, -1.5, vWorldPos.x) * (1.0 - smoothstep(9.5, 17.5, vWorldPos.x));
    float goboZ = smoothstep(-32.0, -20.0, vWorldPos.z) * (1.0 - smoothstep(42.0, 56.0, vWorldPos.z));
    float goboY = 1.0 - smoothstep(6.2, 13.5, vWorldPos.y);
    float goboW = goboX * goboZ * goboY * smoothstep(0.05, 0.20, sun.y) * (1.0 - uNightFactor * 0.92);
    if (goboW > 0.005) {
      vec2 goboXZ = vWorldPos.xz + sun.xz * ((11.5 - vWorldPos.y) / max(sun.y, 0.22));
      vec2 gDrift = uWindDir * (uTime * 0.65);
      float g1 = texture(uCloudNoiseTex, goboXZ * 0.052 + gDrift * 0.14).g;
      float g2 = texture(uCloudNoiseTex, goboXZ * 0.135 - gDrift * 0.24 + vec2(0.31, 0.67)).b;
      float dapple = smoothstep(0.28, 0.72, g1 * 0.56 + g2 * 0.44);
      directVis *= mix(1.0, 0.32 + 0.68 * dapple, goboW * 0.76);
    }
  }

  float nearDetail = 1.0 - smoothstep(1.2, uProxInner + 2.0, vViewDist);
  float ultraClose = 1.0 - smoothstep(0.35, 3.8, vViewDist);
  bool isFoliageMat = (vMatClass > 1.5);
  bool isBarkMat    = (vMatClass > 0.5 && vMatClass <= 1.5);
  vec3 microAlb = vColor;
  float rough = isFoliageMat ? 0.58 : (isBarkMat ? 0.82 : 0.68);
  float microCavAO = 1.0;

  if (nearDetail > 0.01 && uDetailEnabled > 0.5 && !isFoliageMat) {
    vec3 tw = abs(N);
    tw = tw * tw * tw;
    tw /= max(tw.x + tw.y + tw.z, 1e-4);

    float freq1 = isBarkMat ? 1.8 : 2.2;
    float freq2 = isBarkMat ? 5.6 : 6.8;

    vec3 dAlb1 = isBarkMat ? sampleTriAlb(uBarkDetMap, vWorldPos * freq1, tw) : sampleTriAlb(uRockDetMap, vWorldPos * freq1, tw);
    vec3 dAlb2 = isBarkMat ? sampleTriAlb(uBarkDetMap, vWorldPos * freq2, tw) : sampleTriAlb(uRockDetMap, vWorldPos * freq2, tw);
    float l1 = dot(dAlb1, vec3(0.299, 0.587, 0.114));
    float l2 = dot(dAlb2, vec3(0.299, 0.587, 0.114));

    float hp1 = clamp(pow(max(l1 / 0.10, 0.04), 0.55), 0.50, 1.52);
    float hp2 = clamp(pow(max(l2 / 0.10, 0.04), 0.50), 0.58, 1.44);
    float hpComb = mix(hp1, hp1 * 0.60 + hp2 * 0.40, ultraClose);

    float mossMask = smoothstep(0.014, 0.075, vColor.g - vColor.r * 0.90);
    float surfelLuma = max(dot(vColor, vec3(0.299, 0.587, 0.114)), 0.018);
    vec3 matched2K = dAlb1 * clamp(surfelLuma / max(l1, 0.025), 0.50, 2.0) * mix(1.0, hp2, ultraClose * 0.68);
    vec3 sharpSurf = mix(vColor * hpComb, matched2K, ultraClose * (1.0 - mossMask * 0.78) * 0.74);
    microAlb = mix(vColor, sharpSurf, nearDetail * 0.95);
    microCavAO = mix(1.0, smoothstep(0.45, 1.05, hp1), nearDetail * 0.65);

    vec3 nP1 = isBarkMat ? sampleTriNormPert(uBarkDetNorm, vWorldPos * freq1, tw) : sampleTriNormPert(uRockDetNorm, vWorldPos * freq1, tw);
    vec3 nP2 = isBarkMat ? sampleTriNormPert(uBarkDetNorm, vWorldPos * freq2, tw) : sampleTriNormPert(uRockDetNorm, vWorldPos * freq2, tw);
    N = normalize(N + (nP1 * 0.85 + nP2 * (0.55 * ultraClose)) * nearDetail);

    rough = mix(rough * mix(1.18, 0.48, clamp(hpComb - 0.35, 0.0, 1.0)), 0.92, mossMask * 0.85);
  } else if (isFoliageMat) {
    float vein = texture(uCloudNoiseTex, vWorldPos.xz * 7.5 + vec2(vWorldPos.y * 5.2)).b;
    microAlb *= mix(0.86, 1.18, vein);
  }

  float ndl = max(dot(N, sun), 0.0);
  float wrap = clamp((dot(N, sun) + 0.28) / 1.28, 0.0, 1.0);
  vec3 direct = (microAlb * (1.0 / 3.14159265)) * uSunLin * uSunIntensity * (ndl * 0.86 + wrap * 0.14) * sunUp * directVis;

  float spec = evalGGX(N, V, sun, rough) * ndl * sunUp * directVis;
  vec3 specCol = uSunLin * (uSunIntensity * 0.24 * spec * microCavAO);

  vec3 sss = vec3(0.0);
  if (isFoliageMat) {
    float bt = clamp(dot(V, -sun), 0.0, 1.0);
    float bt2 = bt * bt;
    sss = microAlb * vec3(1.15, 1.25, 0.55) * uSunLin * (0.14 + 0.65 * bt2 * bt2) * sunUp * directVis;
  }

  float upF = clamp(N.y * 0.5 + 0.5, 0.0, 1.0);
  vec3 skyDome = (uSkyZenLin * 0.46 + uSkyHorizLin * 0.44) * (0.30 + uHemiIntensity * 0.56);
  vec3 groundLin = mix(vec3(0.09, 0.075, 0.05), vec3(0.16, 0.095, 0.048), uSunsetFactor);
  vec3 ambient = microAlb * mix(groundLin, skyDome, upF) * (1.0 - uNightFactor * 0.86) * mix(1.0, canyonAO, 0.65) * microCavAO;

  vec3 col = direct + specCol + sss + ambient;

  if (vWorldPos.y < 0.25 && vWorldPos.x < -3.0 && !isFoliageMat) {
    float wet = (1.0 - smoothstep(-0.22, 0.25, vWorldPos.y)) * smoothstep(-3.0, -5.5, vWorldPos.x);
    float wetSpec = evalGGX(N, V, sun, 0.18) * ndl * sunUp * directVis * wet;
    col = col * mix(1.0, 0.54, wet * 0.72) + uSunLin * (wetSpec * 0.55);
  }

  fragColor = vec4(max(col, vec3(0.0)), 1.0);
}
`;
}

function decodeDotSplatRaw(buffer, { maxSplats = 160000, autoNormalize = false, flipDownward = false, matClass = 0.0 } = {}) {
    const total = Math.floor(buffer.byteLength / 32);
    const stride = Math.max(1, Math.ceil(total / maxSplats));
    const count = Math.ceil(total / stride);
    const strideScale = Math.sqrt(stride);

    const f32 = new Float32Array(buffer);
    const u8 = new Uint8Array(buffer);
    const centers = new Float32Array(count * 3);
    const scales = new Float32Array(count * 3);
    const quats = new Float32Array(count * 4);
    const colOp = new Float32Array(count * 4);
    const normWind = new Float32Array(count * 4);
    const seeds = new Float32Array(count);
    const _n = [0, 1, 0];

    let minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9, minZ = 1e9, maxZ = -1e9;
    let k = 0;
    for (let i = 0; i < total && k < count; i += stride) {
        const fOff = i * 8, uOff = i * 32;
        const x = f32[fOff], y = -f32[fOff + 1], z = -f32[fOff + 2];
        const sx = Math.max(0.002, f32[fOff + 3]) * strideScale;
        const sy = Math.max(0.002, f32[fOff + 4]) * strideScale;
        const sz = Math.max(0.002, f32[fOff + 5]) * strideScale;

        const r = u8[uOff + 24] / 255, g = u8[uOff + 25] / 255, b = u8[uOff + 26] / 255, a = u8[uOff + 27] / 255;
        let qw = (u8[uOff + 28] - 128) / 128;
        let qx = (u8[uOff + 29] - 128) / 128;
        let qy = -(u8[uOff + 30] - 128) / 128;
        let qz = -(u8[uOff + 31] - 128) / 128;
        const qInv = 1.0 / (Math.hypot(qx, qy, qz, qw) || 1.0);
        qx *= qInv; qy *= qInv; qz *= qInv; qw *= qInv;

        centers[k * 3] = x; centers[k * 3 + 1] = y; centers[k * 3 + 2] = z;
        scales[k * 3] = sx; scales[k * 3 + 1] = sy; scales[k * 3 + 2] = sz;
        quats[k * 4] = qx; quats[k * 4 + 1] = qy; quats[k * 4 + 2] = qz; quats[k * 4 + 3] = qw;
        colOp[k * 4] = srgbToLin(r); colOp[k * 4 + 1] = srgbToLin(g); colOp[k * 4 + 2] = srgbToLin(b); colOp[k * 4 + 3] = a;
        shortestAxisNormal(sx, sy, sz, qx, qy, qz, qw, flipDownward, _n);
        normWind[k * 4] = _n[0]; normWind[k * 4 + 1] = _n[1]; normWind[k * 4 + 2] = _n[2]; normWind[k * 4 + 3] = matClass;
        seeds[k] = ((i * 2654435761) >>> 0) / 4294967296;

        if (x < minX) minX = x; if (x > maxX) maxX = x;
        if (y < minY) minY = y; if (y > maxY) maxY = y;
        if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
        k++;
    }

    if (autoNormalize && k > 0) {
        const cx = 0.5 * (minX + maxX), cz = 0.5 * (minZ + maxZ);
        const maxSpan = Math.max(maxX - minX, maxY - minY, maxZ - minZ, 0.05);
        const autoScale = (maxSpan > 7.5 || maxSpan < 0.45) ? (2.2 / maxSpan) : 1.0;
        for (let i = 0; i < k; i++) {
            centers[i * 3] = (centers[i * 3] - cx) * autoScale;
            centers[i * 3 + 1] = (centers[i * 3 + 1] - minY) * autoScale;
            centers[i * 3 + 2] = (centers[i * 3 + 2] - cz) * autoScale;
            scales[i * 3] *= autoScale;
            scales[i * 3 + 1] *= autoScale;
            scales[i * 3 + 2] *= autoScale;
        }
    }
    return { count: k, centers, scales, quats, colOp, normWind, seeds };
}

function rawToGeometry(raw, basePlane, boundingSphere = null) {
    const k = raw.count;
    const geo = new THREE.InstancedBufferGeometry();
    geo.index = basePlane.index;
    geo.attributes.position = basePlane.attributes.position;
    geo.setAttribute('aCenter', new THREE.InstancedBufferAttribute(raw.centers.subarray(0, k * 3), 3));
    geo.setAttribute('aScale', new THREE.InstancedBufferAttribute(raw.scales.subarray(0, k * 3), 3));
    geo.setAttribute('aQuat', new THREE.InstancedBufferAttribute(raw.quats.subarray(0, k * 4), 4));
    geo.setAttribute('aColorOpacity', new THREE.InstancedBufferAttribute(raw.colOp.subarray(0, k * 4), 4));
    geo.setAttribute('aNormalWind', new THREE.InstancedBufferAttribute(raw.normWind.subarray(0, k * 4), 4));
    geo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(raw.seeds.subarray(0, k), 1));
    geo.instanceCount = k;
    if (boundingSphere) geo.boundingSphere = boundingSphere;
    return geo;
}

function parse3DGSPLY(buffer, basePlane, maxSplats = 160000) {
    const bytes = new Uint8Array(buffer);
    const headerStr = new TextDecoder().decode(bytes.subarray(0, Math.min(bytes.length, 16384)));
    let endIdx = headerStr.indexOf('end_header\n');
    let headerLen = endIdx >= 0 ? endIdx + 11 : -1;
    if (headerLen < 0) {
        endIdx = headerStr.indexOf('end_header\r\n');
        headerLen = endIdx >= 0 ? endIdx + 12 : -1;
    }
    if (headerLen < 0) throw new Error('Invalid PLY header');

    const lines = headerStr.slice(0, endIdx).split(/\r?\n/);
    let vertexCount = 0;
    let inVertex = false;
    const props = {};
    let rowStride = 0;
    const typeSize = { char: 1, uchar: 1, short: 2, ushort: 2, int: 4, uint: 4, float: 4, double: 8 };

    for (const rawLine of lines) {
        const parts = rawLine.trim().split(/\s+/);
        if (parts[0] === 'element') {
            inVertex = parts[1] === 'vertex';
            if (inVertex) vertexCount = parseInt(parts[2], 10) || 0;
        } else if (parts[0] === 'property' && inVertex && parts[1] !== 'list') {
            const sz = typeSize[parts[1]] || 4;
            props[parts[2]] = { offset: rowStride, type: parts[1] };
            rowStride += sz;
        }
    }
    if (vertexCount <= 0 || !props.x) throw new Error('PLY contains no 3DGS vertices');

    const dv = new DataView(buffer, headerLen);
    const stride = Math.max(1, Math.ceil(vertexCount / maxSplats));
    const count = Math.ceil(vertexCount / stride);
    const strideScale = Math.sqrt(stride);

    const centers = new Float32Array(count * 3);
    const scales = new Float32Array(count * 3);
    const quats = new Float32Array(count * 4);
    const colOp = new Float32Array(count * 4);
    const normWind = new Float32Array(count * 4);
    const seeds = new Float32Array(count);
    const SH_C0 = 0.28209479177387814;
    const _n = [0, 1, 0];

    const readVal = (rowOff, p, fallback = 0) => {
        if (!p) return fallback;
        const o = rowOff + p.offset;
        if (p.type === 'float') return dv.getFloat32(o, true);
        if (p.type === 'uchar') return dv.getUint8(o) / 255;
        if (p.type === 'double') return dv.getFloat64(o, true);
        return fallback;
    };

    let minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9, minZ = 1e9, maxZ = -1e9;
    let k = 0;
    for (let i = 0; i < vertexCount && k < count; i += stride) {
        const off = i * rowStride;
        const x = readVal(off, props.x);
        const y = -readVal(off, props.y);
        const z = -readVal(off, props.z);
        const sx = (props.scale_0 ? Math.exp(clamp(readVal(off, props.scale_0, -3.5), -9, 3)) : 0.03) * strideScale;
        const sy = (props.scale_1 ? Math.exp(clamp(readVal(off, props.scale_1, -3.5), -9, 3)) : 0.03) * strideScale;
        const sz = (props.scale_2 ? Math.exp(clamp(readVal(off, props.scale_2, -3.5), -9, 3)) : 0.03) * strideScale;

        let qw = readVal(off, props.rot_0, 1.0);
        let qx = readVal(off, props.rot_1, 0.0);
        let qy = -readVal(off, props.rot_2, 0.0);
        let qz = -readVal(off, props.rot_3, 0.0);
        const qInv = 1.0 / (Math.hypot(qx, qy, qz, qw) || 1.0);
        qx *= qInv; qy *= qInv; qz *= qInv; qw *= qInv;

        const r = props.f_dc_0 ? clamp(0.5 + SH_C0 * readVal(off, props.f_dc_0), 0, 1) : readVal(off, props.red, 0.5);
        const g = props.f_dc_1 ? clamp(0.5 + SH_C0 * readVal(off, props.f_dc_1), 0, 1) : readVal(off, props.green, 0.5);
        const b = props.f_dc_2 ? clamp(0.5 + SH_C0 * readVal(off, props.f_dc_2), 0, 1) : readVal(off, props.blue, 0.5);
        const rawOp = props.opacity ? readVal(off, props.opacity, 2.0) : 2.0;
        const op = 1.0 / (1.0 + Math.exp(-clamp(rawOp, -12, 12)));

        centers[k * 3] = x; centers[k * 3 + 1] = y; centers[k * 3 + 2] = z;
        scales[k * 3] = sx; scales[k * 3 + 1] = sy; scales[k * 3 + 2] = sz;
        quats[k * 4] = qx; quats[k * 4 + 1] = qy; quats[k * 4 + 2] = qz; quats[k * 4 + 3] = qw;
        colOp[k * 4] = srgbToLin(r); colOp[k * 4 + 1] = srgbToLin(g); colOp[k * 4 + 2] = srgbToLin(b); colOp[k * 4 + 3] = op;
        shortestAxisNormal(sx, sy, sz, qx, qy, qz, qw, true, _n);
        normWind[k * 4] = _n[0]; normWind[k * 4 + 1] = _n[1]; normWind[k * 4 + 2] = _n[2]; normWind[k * 4 + 3] = 0.0;
        seeds[k] = ((i * 2654435761) >>> 0) / 4294967296;

        if (x < minX) minX = x; if (x > maxX) maxX = x;
        if (y < minY) minY = y; if (y > maxY) maxY = y;
        if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
        k++;
    }

    const cx = 0.5 * (minX + maxX), cz = 0.5 * (minZ + maxZ);
    const maxSpan = Math.max(maxX - minX, maxY - minY, maxZ - minZ, 0.05);
    const autoScale = (maxSpan > 7.5 || maxSpan < 0.45) ? (2.2 / maxSpan) : 1.0;
    for (let i = 0; i < k; i++) {
        centers[i * 3] = (centers[i * 3] - cx) * autoScale;
        centers[i * 3 + 1] = (centers[i * 3 + 1] - minY) * autoScale;
        centers[i * 3 + 2] = (centers[i * 3 + 2] - cz) * autoScale;
        scales[i * 3] *= autoScale;
        scales[i * 3 + 1] *= autoScale;
        scales[i * 3 + 2] *= autoScale;
    }
    return { geo: rawToGeometry({ count: k, centers, scales, quats, colOp, normWind, seeds }, basePlane), count: k };
}

function detectClosestPoplarBases(scene, sampleValleyY, maxCount = 3) {
    if (!scene) return [];
    const clusters = [];
    const tmpV = new THREE.Vector3();
    scene.traverse((obj) => {
        if (!obj.isMesh || !obj.geometry?.attributes?.position) return;
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        if (!mats.some((m) => m?.userData?.roamerHeroBark)) return;
        obj.updateWorldMatrix(true, false);
        const pos = obj.geometry.attributes.position;
        for (let i = 0; i < pos.count; i++) {
            tmpV.fromBufferAttribute(pos, i).applyMatrix4(obj.matrixWorld);
            if (tmpV.z < 12.0 || tmpV.z > 42.0 || tmpV.x < -5.5 || tmpV.x > 4.5) continue;
            const gy = sampleValleyY(tmpV.x, tmpV.z);
            if (Math.abs(tmpV.y - gy) > 0.65) continue;
            let found = null;
            for (const cl of clusters) {
                const dx = tmpV.x - cl.cx, dz = tmpV.z - cl.cz;
                if (dx * dx + dz * dz < 1.35 * 1.35) { found = cl; break; }
            }
            if (!found) clusters.push({ sx: tmpV.x, sz: tmpV.z, cx: tmpV.x, cz: tmpV.z, count: 1 });
            else {
                found.sx += tmpV.x; found.sz += tmpV.z; found.count++;
                found.cx = found.sx / found.count; found.cz = found.sz / found.count;
            }
        }
    });
    const valid = clusters.filter((c) => c.count >= 8).sort((a, b) => a.cz - b.cz);
    const picked = [];
    for (const c of valid) {
        if (picked.some((p) => Math.hypot(p.cx - c.cx, p.cz - c.cz) < 4.2)) continue;
        picked.push(c);
        if (picked.length >= maxCount) break;
    }
    return picked;
}

// Complete Paired 2DGS (.splat) + Roamer Proximity 2K (.glb) Nature Staging
// Multi-variant rows (grass, dandelion, shrub_01, shrub_02, fir_sapling) rotated along Z (yaw ~1.55) to hug path & bank!
const BASE_PLACEMENTS = [
    // 1. Shoreline Rock Outcrops, Cobble Bars & Mossy/Angular Boulders (Pack 1 + 2 + 3)
    { file: 'shore_rock_outcrop.splat', x: -7.8, z: 27.2, yaw: -0.45, scale: 0.54, sink: 0.18, conform: 0.85, budget: 18000, matClass: 0, heroDist: 9.0, tint: [0.88, 0.86, 0.84] },
    { file: 'shore_cobble_cluster.splat', x: -9.4, z: 5.5, yaw: 0.08, scale: 0.62, sink: 0.20, conform: 0.86, budget: 18000, matClass: 0, heroDist: 9.5, tint: [0.88, 0.86, 0.83] },
    { file: 'mossy_river_boulder.splat', x: -6.5, z: 10.6, yaw: 1.85, scale: 0.66, sink: 0.34, conform: 0.45, budget: 16000, matClass: 0, heroDist: 9.0, tint: [0.84, 0.82, 0.78] },
    { file: 'mossy_river_boulder.splat', x: -6.8, z: 34.8, yaw: -1.15, scale: 0.68, sink: 0.34, conform: 0.45, budget: 16000, matClass: 0, heroDist: 9.0, tint: [0.86, 0.84, 0.80] },
    { file: 'river_boulder_granite.splat', x: -5.8, z: 18.6, yaw: 0.75, scale: 0.92, sink: 0.22, conform: 0.40, budget: 16000, matClass: 0, heroDist: 9.0, tint: [0.90, 0.88, 0.85] },
    { file: 'river_boulder_granite.splat', x: -6.4, z: 39.2, yaw: -2.15, scale: 1.00, sink: 0.24, conform: 0.40, budget: 16000, matClass: 0, heroDist: 9.0, tint: [0.88, 0.87, 0.84] },
    { file: 'river_boulder_mossy_02.splat', x: -6.2, z: 22.4, yaw: 0.40, scale: 0.96, sink: 0.16, conform: 0.38, budget: 16000, matClass: 0, heroDist: 9.0, tint: [0.88, 0.88, 0.82] },
    { file: 'river_boulder_mossy_02.splat', x: -5.4, z: 30.8, yaw: 2.50, scale: 0.88, sink: 0.16, conform: 0.38, budget: 16000, matClass: 0, heroDist: 9.0, tint: [0.86, 0.88, 0.80] },
    { file: 'river_boulder_angular.splat', x: -8.6, z: 17.8, yaw: -0.90, scale: 0.72, sink: 0.28, conform: 0.40, budget: 16000, matClass: 0, heroDist: 9.5, tint: [0.84, 0.82, 0.80] },
    { file: 'river_boulder_angular.splat', x: -8.4, z: 36.2, yaw: 1.15, scale: 0.76, sink: 0.28, conform: 0.40, budget: 16000, matClass: 0, heroDist: 9.5, tint: [0.82, 0.80, 0.78] },
    // Pack 4: Broad layered rock bank slabs & fractured boulder clusters
    { file: 'mossy_bank_outcrop.splat',     x: -8.2,  z: 13.5, yaw:  0.42, scale: 0.50, sink: 0.14, conform: 0.85, budget: 16000, matClass: 0, heroDist: 9.5,  tint: [0.86, 0.84, 0.80] },
    { file: 'mossy_bank_outcrop.splat',     x: -8.6,  z: 42.5, yaw: -0.75, scale: 0.52, sink: 0.15, conform: 0.85, budget: 16000, matClass: 0, heroDist: 9.5,  tint: [0.84, 0.83, 0.80] },
    { file: 'river_pebble_cluster.splat',   x: -5.4,  z:  2.2, yaw:  0.65, scale: 0.95, sink: 0.18, conform: 0.45, budget: 15000, matClass: 0, heroDist: 9.0,  tint: [0.88, 0.86, 0.82] },
    { file: 'river_pebble_cluster.splat',   x: -6.0,  z: 25.2, yaw: -1.35, scale: 0.98, sink: 0.18, conform: 0.45, budget: 15000, matClass: 0, heroDist: 9.0,  tint: [0.86, 0.85, 0.82] },

    // 2. Mossy Stumps, Fallen Cedar Logs & Tangled Dry Branches
    { file: 'mossy_tree_stump.splat', x: 2.25, z: 31.8, yaw: -0.85, scale: 1.02, sink: 0.04, conform: 0.20, budget: 16000, matClass: 1, heroDist: 9.5, tint: [0.92, 0.90, 0.84] },
    { file: 'fallen_mossy_log.splat', x: -3.5, z: 22.8, yaw: 1.62, scale: 1.00, sink: 0.06, conform: 0.65, budget: 14000, matClass: 1, heroDist: 9.5, tint: [0.90, 0.88, 0.82] },
    { file: 'weathered_driftwood_branch.splat', x: -9.0, z: 14.2, yaw: 1.28, scale: 0.82, sink: 0.20, conform: 0.70, budget: 15000, matClass: 1, heroDist: 9.5, tint: [0.88, 0.85, 0.80] },
    { file: 'tangled_dry_branches.splat', x: -2.65, z: 34.8, yaw: 0.95, scale: 1.12, sink: 0.03, conform: 0.65, budget: 12000, matClass: 1, heroDist: 9.5, tint: [0.92, 0.90, 0.85] },
    // Pack 4: Exposed bank root mounds (root_cluster_01) & trailside bark debris (bark_debris_01)
    { file: 'mossy_stump_fungi.splat',          x: -3.6,  z: 16.4, yaw:  1.48, scale: 0.64, sink: 0.18, conform: 0.72, budget: 16000, matClass: 1, heroDist: 9.5, tint: [0.86, 0.84, 0.78] },
    { file: 'mossy_stump_fungi.splat',          x: -3.4,  z: 36.8, yaw: -1.65, scale: 0.66, sink: 0.18, conform: 0.72, budget: 16000, matClass: 1, heroDist: 9.5, tint: [0.84, 0.82, 0.76] },
    { file: 'forest_floor_branches.splat',      x:  1.95, z: 28.8, yaw:  0.65, scale: 1.65, sink: 0.02, conform: 0.50, budget: 10000, matClass: 1, heroDist: 9.5, noShadow: true, tint: [0.90, 0.88, 0.84] },
    { file: 'forest_floor_branches.splat',      x: -1.75, z: 33.4, yaw: -1.20, scale: 1.75, sink: 0.02, conform: 0.50, budget: 10000, matClass: 1, heroDist: 9.5, noShadow: true, tint: [0.88, 0.86, 0.82] },
    { file: 'forest_floor_branches.splat',      x:  1.85, z: 38.6, yaw:  2.15, scale: 1.60, sink: 0.02, conform: 0.50, budget: 10000, matClass: 1, heroDist: 9.5, noShadow: true, tint: [0.92, 0.89, 0.84] },

    // 3. Real 2K Scanned Riverbank Grass, Dandelions, Ferns, Shrubs & Nettles (replaces flat grass cards!)
    { file: 'riverbank_tall_grass.splat', x: -2.15, z: 4.2, yaw: 1.56, scale: 1.38, sink: 0.03, conform: 0.92, budget: 14000, matClass: 2, heroDist: 10.5, noShadow: true, tint: [0.86, 0.90, 0.74] },
    { file: 'riverbank_tall_grass.splat', x: -2.10, z: 14.8, yaw: 1.54, scale: 1.42, sink: 0.03, conform: 0.92, budget: 14000, matClass: 2, heroDist: 10.5, noShadow: true, tint: [0.88, 0.88, 0.70] },
    { file: 'riverbank_tall_grass.splat', x: -2.20, z: 31.2, yaw: 1.58, scale: 1.36, sink: 0.03, conform: 0.92, budget: 14000, matClass: 2, heroDist: 10.5, noShadow: true, tint: [0.90, 0.86, 0.68] },
    { file: 'riverbank_tall_grass.splat', x: 2.65, z: 9.8, yaw: 1.58, scale: 1.32, sink: 0.03, conform: 0.92, budget: 14000, matClass: 2, heroDist: 10.5, noShadow: true, tint: [0.84, 0.92, 0.74] },
    { file: 'wild_sedge_tuft.splat', x: 2.48, z: 27.5, yaw: 1.57, scale: 1.30, sink: 0.02, conform: 0.92, budget: 12000, matClass: 2, heroDist: 10.0, noShadow: true, tint: [0.92, 0.94, 0.78] },
    { file: 'wild_sedge_tuft.splat', x: -2.35, z: 37.8, yaw: 1.55, scale: 1.35, sink: 0.02, conform: 0.92, budget: 12000, matClass: 2, heroDist: 10.0, noShadow: true, tint: [0.90, 0.92, 0.76] },
    { file: 'wild_river_shrub.splat', x: 2.55, z: -1.8, yaw: 1.54, scale: 1.28, sink: 0.03, conform: 0.90, budget: 14000, matClass: 2, heroDist: 10.5, noShadow: true, tint: [0.86, 0.92, 0.76] },
    { file: 'wild_river_shrub.splat', x: -2.40, z: 20.4, yaw: 1.52, scale: 1.32, sink: 0.03, conform: 0.90, budget: 14000, matClass: 2, heroDist: 10.5, noShadow: true, tint: [0.88, 0.90, 0.74] },
    { file: 'lush_bank_fern.splat', x: -3.70, z: -5.2, yaw: 1.50, scale: 0.64, sink: 0.08, conform: 0.85, budget: 16000, matClass: 2, heroDist: 11.0, tint: [0.88, 0.92, 0.76] },
    { file: 'lush_bank_fern.splat', x: -3.55, z: 42.2, yaw: 1.48, scale: 0.66, sink: 0.08, conform: 0.85, budget: 16000, matClass: 2, heroDist: 11.0, tint: [0.90, 0.88, 0.72] },
    { file: 'forest_ground_clump.splat', x: 2.55, z: 4.5, yaw: 1.70, scale: 0.82, sink: 0.02, conform: 0.85, budget: 12000, matClass: 2, heroDist: 10.5, noShadow: true, tint: [0.88, 0.94, 0.78] },
    { file: 'forest_ground_clump.splat', x: 2.55, z: 18.0, yaw: 3.05, scale: 0.82, sink: 0.02, conform: 0.85, budget: 12000, matClass: 2, heroDist: 10.5, noShadow: true, tint: [0.90, 0.94, 0.80] },
    { file: 'forest_ground_clump.splat', x: -2.05, z: 28.5, yaw: 0.75, scale: 0.86, sink: 0.02, conform: 0.85, budget: 12000, matClass: 2, heroDist: 10.5, noShadow: true, tint: [0.92, 0.90, 0.74] },
    { file: 'forest_ground_clump.splat', x: 2.35, z: 36.2, yaw: 2.30, scale: 0.84, sink: 0.02, conform: 0.85, budget: 12000, matClass: 2, heroDist: 10.5, noShadow: true, tint: [0.88, 0.94, 0.78] },
    { file: 'wild_understory_weeds.splat', x: 2.60, z: 18.6, yaw: 0.60, scale: 1.55, sink: 0.02, conform: 0.20, budget: 9000, matClass: 2, heroDist: 10.0, noShadow: true, tint: [0.90, 0.94, 0.76] },
    // Pack 4: Lightweight single-specimen shrubs, shoreline reeds & flowering celandine (2.4k-4.3k tris each!)
    { file: 'lush_bush_single.splat',      x:  2.55, z:  1.8, yaw:  0.40, scale: 2.05, sink: 0.02, conform: 0.15, budget:  7000, matClass: 2, heroDist: 11.5, noShadow: true, tint: [0.90, 0.94, 0.80] },
    { file: 'lush_bush_single.splat',      x: -2.15, z: 11.2, yaw:  2.10, scale: 2.20, sink: 0.02, conform: 0.15, budget:  7000, matClass: 2, heroDist: 11.5, noShadow: true, tint: [0.88, 0.92, 0.76] },
    { file: 'lush_bush_single.splat',      x:  2.45, z: 22.8, yaw: -1.15, scale: 1.95, sink: 0.02, conform: 0.15, budget:  7000, matClass: 2, heroDist: 11.5, noShadow: true, tint: [0.92, 0.94, 0.80] },
    { file: 'lush_bush_single.splat',      x: -2.05, z: 35.6, yaw:  1.35, scale: 2.15, sink: 0.02, conform: 0.15, budget:  7000, matClass: 2, heroDist: 11.5, noShadow: true, tint: [0.90, 0.92, 0.78] },
    { file: 'river_reeds_clump.splat',     x: -4.40, z:  6.2, yaw:  0.80, scale: 2.25, sink: 0.03, conform: 0.35, budget:  7000, matClass: 2, heroDist: 11.5, noShadow: true, tint: [0.88, 0.92, 0.76] },
    { file: 'river_reeds_clump.splat',     x: -4.20, z: 17.6, yaw:  2.45, scale: 2.40, sink: 0.03, conform: 0.35, budget:  7000, matClass: 2, heroDist: 11.5, noShadow: true, tint: [0.90, 0.90, 0.74] },
    { file: 'river_reeds_clump.splat',     x: -3.90, z: 26.8, yaw: -0.65, scale: 2.15, sink: 0.03, conform: 0.35, budget:  7000, matClass: 2, heroDist: 11.5, noShadow: true, tint: [0.88, 0.90, 0.74] },
    { file: 'river_reeds_clump.splat',     x: -4.60, z: 32.2, yaw:  1.75, scale: 2.35, sink: 0.03, conform: 0.35, budget:  7000, matClass: 2, heroDist: 11.5, noShadow: true, tint: [0.90, 0.88, 0.72] },
    { file: 'river_reeds_clump.splat',     x: -4.10, z: 40.4, yaw: -2.10, scale: 2.20, sink: 0.03, conform: 0.35, budget:  7000, matClass: 2, heroDist: 11.5, noShadow: true, tint: [0.86, 0.90, 0.74] },
    { file: 'wild_trail_clover.splat',     x:  2.65, z:  7.4, yaw:  0.55, scale: 1.65, sink: 0.02, conform: 0.30, budget:  7000, matClass: 2, heroDist: 11.0, noShadow: true, tint: [0.92, 0.96, 0.82] },
    { file: 'wild_trail_clover.splat',     x:  2.60, z: 15.2, yaw:  2.30, scale: 1.75, sink: 0.02, conform: 0.30, budget:  7000, matClass: 2, heroDist: 11.0, noShadow: true, tint: [0.90, 0.96, 0.80] },
    { file: 'wild_trail_clover.splat',     x:  2.20, z: 30.8, yaw: -0.95, scale: 1.60, sink: 0.02, conform: 0.30, budget:  7000, matClass: 2, heroDist: 11.0, noShadow: true, tint: [0.92, 0.95, 0.80] },
    { file: 'wild_trail_clover.splat',     x:  2.40, z: 34.4, yaw:  1.45, scale: 1.70, sink: 0.02, conform: 0.30, budget:  7000, matClass: 2, heroDist: 11.0, noShadow: true, tint: [0.90, 0.96, 0.82] },

    // 4. Repaired Non-Decimated Hero Trees & Single-Specimen Himalayan Fir Saplings (spaced so <=2 heavy GLBs active at once)
    { file: 'riverbank_hero_tree.splat',   x: -4.2,  z: 25.4, yaw:  0.55, scale: 1.15, sink: 0.12, conform: 0.10, budget: 20000, matClass: 2, heroDist: 11.0, tint: [0.92, 0.94, 0.82] },
    { file: 'riverbank_hero_tree.splat',   x: -4.6,  z: -11.5, yaw: 2.35, scale: 1.25, sink: 0.14, conform: 0.10, budget: 20000, matClass: 2, heroDist: 11.0, tint: [0.94, 0.92, 0.78] },
    { file: 'lush_shore_tree_02.splat',    x: -4.8,  z: 12.2, yaw:  1.15, scale: 1.18, sink: 0.14, conform: 0.10, budget: 20000, matClass: 2, heroDist: 11.0, tint: [0.92, 0.94, 0.84] },
    { file: 'lush_shore_tree_02.splat',    x: -5.2,  z: 42.8, yaw: -0.95, scale: 1.24, sink: 0.14, conform: 0.10, budget: 20000, matClass: 2, heroDist: 11.0, tint: [0.94, 0.92, 0.80] },
    { file: 'riverbank_sapling.splat',     x: -6.8,  z: -12.5, yaw: 0.85, scale: 0.92, sink: 0.16, conform: 0.12, budget: 18000, matClass: 2, heroDist: 11.5, tint: [0.88, 0.94, 0.82] },
    { file: 'riverbank_sapling.splat',     x: -7.2,  z: 38.4, yaw:  2.40, scale: 0.86, sink: 0.16, conform: 0.12, budget: 18000, matClass: 2, heroDist: 11.5, tint: [0.86, 0.94, 0.80] },
];

function buildClusterGeometry(rawSrc, p, basePlane, sampleValleyY, seedIdx) {
    const n = rawSrc.count;
    const centers = new Float32Array(n * 3);
    const scales = new Float32Array(n * 3);
    const quats = new Float32Array(n * 4);
    const colOp = new Float32Array(n * 4);
    const normWind = new Float32Array(n * 4);
    const seeds = new Float32Array(n);

    const qRot = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), p.yaw);
    const qSrc = new THREE.Quaternion();
    const qOut = new THREE.Quaternion();
    const vPos = new THREE.Vector3();
    const vNrm = new THREE.Vector3();
    const baseY = typeof sampleValleyY === 'function' ? sampleValleyY(p.x, p.z) : 0.0;

    let minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9, minZ = 1e9, maxZ = -1e9;
    for (let i = 0; i < n; i++) {
        const i3 = i * 3, i4 = i * 4;
        vPos.set(rawSrc.centers[i3] * p.scale, rawSrc.centers[i3 + 1] * p.scale, rawSrc.centers[i3 + 2] * p.scale).applyQuaternion(qRot);
        const wx = p.x + vPos.x;
        const wz = p.z + vPos.z;
        const localGroundY = (p.conform > 0 && typeof sampleValleyY === 'function')
            ? baseY + (sampleValleyY(wx, wz) - baseY) * p.conform
            : baseY;
        const wy = localGroundY + vPos.y - p.sink;

        qSrc.set(rawSrc.quats[i4], rawSrc.quats[i4 + 1], rawSrc.quats[i4 + 2], rawSrc.quats[i4 + 3]);
        qOut.multiplyQuaternions(qRot, qSrc);
        vNrm.set(rawSrc.normWind[i4], rawSrc.normWind[i4 + 1], rawSrc.normWind[i4 + 2]).applyQuaternion(qRot).normalize();

        centers[i3] = wx; centers[i3 + 1] = wy; centers[i3 + 2] = wz;
        scales[i3] = rawSrc.scales[i3] * p.scale;
        scales[i3 + 1] = rawSrc.scales[i3 + 1] * p.scale;
        scales[i3 + 2] = rawSrc.scales[i3 + 2] * p.scale;
        quats[i4] = qOut.x; quats[i4 + 1] = qOut.y; quats[i4 + 2] = qOut.z; quats[i4 + 3] = qOut.w;
        colOp[i4] = rawSrc.colOp[i4] * p.tint[0];
        colOp[i4 + 1] = rawSrc.colOp[i4 + 1] * p.tint[1];
        colOp[i4 + 2] = rawSrc.colOp[i4 + 2] * p.tint[2];
        colOp[i4 + 3] = rawSrc.colOp[i4 + 3];
        normWind[i4] = vNrm.x; normWind[i4 + 1] = vNrm.y; normWind[i4 + 2] = vNrm.z; normWind[i4 + 3] = p.matClass ?? 0.0;
        seeds[i] = rawSrc.seeds[i];

        if (wx < minX) minX = wx; if (wx > maxX) maxX = wx;
        if (wy < minY) minY = wy; if (wy > maxY) maxY = wy;
        if (wz < minZ) minZ = wz; if (wz > maxZ) maxZ = wz;
    }

    const rawOut = { count: n, centers, scales, quats, colOp, normWind, seeds };
    shuffleRawSplats(rawOut, 7919 + seedIdx * 104729);

    const center = new THREE.Vector3(0.5 * (minX + maxX), 0.5 * (minY + maxY), 0.5 * (minZ + maxZ));
    const radius = Math.max(0.5, 0.5 * Math.hypot(maxX - minX, maxY - minY, maxZ - minZ) + 0.35);
    const sphere = new THREE.Sphere(center, radius);
    return { geo: rawToGeometry(rawOut, basePlane, sphere), center, radius, fullCount: n, baseY };
}

function hideLegacyFlatGrassCards(scene) {
    if (!scene) return 0;
    let hidden = 0;
    scene.traverse((obj) => {
        if (!obj.isMesh || !obj.material) return;
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        if (mats.some((m) => m?.userData?.pbrSlot === 'scrub_grass')) {
            obj.visible = false;
            hidden++;
        }
    });
    return hidden;
}

export function createStochasticGaussianSplatSystem({
    scene,
    parentGroup,
    camera,
    sampleValleyY,
    cloudUniforms,
    valleyShadowUniforms,
    cloudShadowChunk,
    detailTextures = null,
    patchMaterial = null,
    width = window.innerWidth,
    height = window.innerHeight,
    pixelRatio = 1,
}) {
    const basePlane = new THREE.PlaneGeometry(2, 2);
    const fragSrc = buildSplatFrag(cloudShadowChunk);

    const sharedKeys = [
        'uTime', 'uSunDir', 'uWindDir', 'uWindOffset',
        'uCloudAltLow', 'uCloudScale', 'uCloudCover', 'uCloudShadowStrength',
        'uCloudNoiseTex', 'uCloudSeed', 'uCloudShape', 'uCloudDynamics',
        'uSunsetFactor', 'uNightFactor',
        'uCloudPre0', 'uCloudPre1', 'uCloudPre2', 'uCloudPreM2',
        'uSunLin', 'uSkyZenLin', 'uSkyHorizLin',
    ];

    const viewportUni = { value: new THREE.Vector2(Math.max(2, width * pixelRatio), Math.max(2, height * pixelRatio)) };
    const sunIntUni = { value: 2.2 };
    const hemiIntUni = { value: 0.45 };
    const debugModeUni = { value: 0.0 };
    const proxInnerUni = { value: 9.5 };

    const rockDetMapUni = { value: detailTextures?.map?.value || cloudUniforms.uCloudNoiseTex.value };
    const rockDetNormUni = { value: detailTextures?.normalMap?.value || cloudUniforms.uCloudNoiseTex.value };
    const barkDetMapUni = { value: detailTextures?.map?.value || cloudUniforms.uCloudNoiseTex.value };
    const barkDetNormUni = { value: detailTextures?.normalMap?.value || cloudUniforms.uCloudNoiseTex.value };
    const detailEnabledUni = { value: 0.0 };

    const createdMaterials = [];
    function createClusterMaterial() {
        const lodAreaScaleUni = { value: 1.0 };
        const lodFactorUni = { value: 1.0 };
        const uniforms = {
            uViewport: viewportUni,
            uMaxDist: { value: 68.0 },
            uProxInner: proxInnerUni,
            uLodAreaScale: lodAreaScaleUni,
            uLodFactor: lodFactorUni,
            uSunIntensity: sunIntUni,
            uHemiIntensity: hemiIntUni,
            uDebugMode: debugModeUni,
            uValleyShadowTex: valleyShadowUniforms.uValleyShadowTex,
            uValleyShadowBounds: valleyShadowUniforms.uValleyShadowBounds,
            uValleyShadowEnabled: valleyShadowUniforms.uValleyShadowEnabled,
            uRockDetMap: rockDetMapUni,
            uRockDetNorm: rockDetNormUni,
            uBarkDetMap: barkDetMapUni,
            uBarkDetNorm: barkDetNormUni,
            uDetailEnabled: detailEnabledUni,
        };
        for (const k of sharedKeys) {
            if (cloudUniforms[k]) uniforms[k] = cloudUniforms[k];
        }
        const mat = new THREE.ShaderMaterial({
            glslVersion: THREE.GLSL3,
            vertexShader: SPLAT_VERT,
            fragmentShader: fragSrc,
            uniforms,
            side: THREE.DoubleSide,
            transparent: false,
            depthWrite: true,
            depthTest: true,
        });
        for (const k of sharedKeys) {
            if (cloudUniforms[k]) mat.uniforms[k] = cloudUniforms[k];
        }
        createdMaterials.push(mat);
        return { mat, lodAreaScaleUni, lodFactorUni };
    }

    const clusterEntries = [];
    const importedMeshes = [];
    const tmpFwd = new THREE.Vector3();
    const gltfLoader = new GLTFLoader();
    const heroGlbCache = new Map();

    // Roamer Proximity Sphere 2K .glb Loader (handles both opaque rocks/bark AND alpha-cutout MASK foliage!)
    async function tryLoadHeroMeshTemplate(splatFilename, matClass = 0, noShadow = false) {
        const glbName = splatFilename.replace(/\.splat$/i, '.glb');
        if (heroGlbCache.has(glbName)) return heroGlbCache.get(glbName);
        const promise = (async () => {
            try {
                const url = `${HERO_MESH_BASE}/${glbName}?v=${SPLAT_VER}`;
                const head = await fetch(url, { method: 'HEAD' });
                if (!head.ok) return null;
                const gltf = await gltfLoader.loadAsync(url);
                const root = gltf.scene;
                root.updateMatrixWorld(true);
                const box = new THREE.Box3().setFromObject(root);
                const center = new THREE.Vector3();
                box.getCenter(center);
                const wrapper = new THREE.Group();
                root.position.set(-center.x, -box.min.y, -center.z);
                wrapper.add(root);

                const isTallTree = /tree|sapling/i.test(glbName);
                wrapper.traverse((obj) => {
                    if (!obj.isMesh) return;
                    obj.castShadow = !noShadow;
                    obj.receiveShadow = true;
                    obj.userData.skipReflection = !isTallTree;
                    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
                    for (const m of mats) {
                        if (!m || !m.isMeshStandardMaterial) continue;
                        if (m.map) {
                            m.map.colorSpace = THREE.SRGBColorSpace;
                            m.map.anisotropy = 4;
                        }
                        if (m.normalMap) m.normalMap.anisotropy = 4;
                        if (m.roughnessMap) m.roughnessMap.anisotropy = 4;
                        m.metalness = 0.0;

                        const tag = `${obj.name || ''} ${m.name || ''}`;
                        const isBarkSub = /trunk|bark|stem|wood|branch/i.test(tag) && m.alphaTest <= 0.01 && !m.transparent;
                        // CRITICAL: Only matClass === 2 (plants/trees) can ever be swaying foliage!
                        // Prevents doubleSided Poly Haven rocks, stumps, root collars & logs from swaying!
                        const isLeafSub = (matClass === 2) && !isBarkSub && (
                            m.alphaTest > 0.01 ||
                            Boolean(m.transparent) ||
                            !isTallTree ||
                            /leaf|leaves|fern|grass|weed|nettle|shrub|needle|foliage|dandelion|flower|frond|plant/i.test(tag)
                        );

                        if (isLeafSub) {
                            m.transparent = false;
                            m.alphaTest = 0.16;
                            m.alphaToCoverage = false;
                            m.side = THREE.DoubleSide;
                            m.roughness = 0.78;
                            m.envMapIntensity = 0.28;
                            m.userData.roamerFoliage = {
                                windAmp: isTallTree ? 0.020 : 0.028,
                                anchorMode: isTallTree ? 2.0 : 1.0,
                                sssStrength: 0.36,
                                sssColor: new THREE.Color(0xb8ae52),
                                cuticleGain: 0.36,
                                bounceGain: 0.60,
                            };
                        } else {
                            delete m.userData.roamerFoliage;
                            m.envMapIntensity = 0.30;
                            m.userData.roamerGroundBlend = { mode: matClass === 0 ? 1.0 : 3.0 };
                            if (matClass === 0) {
                                m.userData.roamerWetShore = { waterY: -0.35, darken: 0.86, sheen: 0.84, contactAO: 0.0 };
                            }
                        }
                        if (patchMaterial) patchMaterial(m);
                    }
                });
                return wrapper;
            } catch {
                return null;
            }
        })();
        heroGlbCache.set(glbName, promise);
        return promise;
    }

    (async () => {
        if (!ENABLE_PRELOADED_SPLATS) {
            console.info('[Ultra3DGS] Standby (foundation-first mode; live .splat/.ply drag-and-drop active).');
            return;
        }
        const HEAVY_OR_CLASHING = new Set([
            'riverbank_hero_tree.splat',
            'lush_shore_tree_02.splat',
            'riverbank_sapling.splat',
            'mossy_stump_fungi.splat',
            'mossy_bank_outcrop.splat',
            'shore_cobble_cluster.splat',
        ]);
        const placements = CURATED_LIGHT_ONLY
            ? BASE_PLACEMENTS.filter((p) => !HEAVY_OR_CLASHING.has(p.file))
            : [...BASE_PLACEMENTS];
        const trunkBases = detectClosestPoplarBases(scene, sampleValleyY, 3);
        for (let i = 0; i < trunkBases.length; i++) {
            const tr = trunkBases[i];
            placements.push({
                file: 'gnarled_root_collar.splat',
                x: tr.cx,
                z: tr.cz,
                yaw: i * 1.72 + 0.4,
                scale: 0.88,
                sink: 0.06,
                conform: 0.40,
                budget: 14000,
                matClass: 1,
                heroDist: 9.0,
                tint: [0.88, 0.86, 0.80],
            });
        }

        const uniqueFiles = [...new Set(placements.map((p) => p.file))];
        const fileMeta = {};
        for (const p of placements) {
            if (!fileMeta[p.file]) fileMeta[p.file] = { matClass: p.matClass ?? 0, noShadow: Boolean(p.noShadow) };
        }
        const buffers = {};
        const heroTemplates = {};
        await Promise.all(
            uniqueFiles.map(async (f) => {
                try {
                    const meta = fileMeta[f];
                    const [res, heroTpl] = await Promise.all([
                        fetch(`${SPLAT_BASE}/${f}?v=${SPLAT_VER}`),
                        tryLoadHeroMeshTemplate(f, meta.matClass, meta.noShadow),
                    ]);
                    if (res.ok) buffers[f] = await res.arrayBuffer();
                    if (heroTpl) heroTemplates[f] = heroTpl;
                } catch (err) {
                    console.warn(`[Ultra3DGS] Could not fetch ${f}:`, err);
                }
            })
        );

        // Once real 3D scanned grass strips are loaded, hide the legacy flat grass-card fence rows cleanly!
        let hiddenGrass = 0;
        if (buffers['riverbank_tall_grass.splat'] && heroTemplates['riverbank_tall_grass.splat']) {
            hiddenGrass = hideLegacyFlatGrassCards(scene);
        }

        let totalSurfels = 0;
        let heroMeshCount = 0;
        for (let i = 0; i < placements.length; i++) {
            const p = placements[i];
            if (!buffers[p.file]) continue;
            // Distant 2DGS proxy only needs 55% surfels (scaled 1.32x) since anything close swaps to its 2K .glb!
            const leanBudget = Math.max(4200, Math.round((p.budget || 14000) * 0.55));
            const rawSrc = decodeDotSplatRaw(buffers[p.file], {
                maxSplats: leanBudget,
                autoNormalize: false,
                flipDownward: false,
                matClass: p.matClass ?? 0.0,
            });
            const built = buildClusterGeometry(rawSrc, p, basePlane, sampleValleyY, i);
            const { mat, lodAreaScaleUni, lodFactorUni } = createClusterMaterial();
            lodAreaScaleUni.value = 1.24;

            const mesh = new THREE.Mesh(built.geo, mat);
            mesh.name = `Stochastic3DGS_${p.file}_${i}`;
            mesh.frustumCulled = true;
            mesh.castShadow = false;
            mesh.receiveShadow = false;
            mesh.userData.skipReflection = true;
            mesh.userData.skipClay = true;
            parentGroup.add(mesh);

            let heroMesh = null;
            if (heroTemplates[p.file]) {
                heroMesh = heroTemplates[p.file].clone(true);
                heroMesh.position.set(p.x, built.baseY - p.sink, p.z);
                heroMesh.rotation.y = p.yaw;
                heroMesh.scale.setScalar(p.scale);
                if (p.conform > 0 && typeof sampleValleyY === 'function') {
                    heroMesh.updateMatrixWorld(true);
                    const tmpV = new THREE.Vector3();
                    const invM = new THREE.Matrix4();
                    heroMesh.traverse((obj) => {
                        if (!obj.isMesh || !obj.geometry?.attributes?.position) return;
                        const geo = obj.geometry.clone();
                        const pos = geo.attributes.position;
                        invM.copy(obj.matrixWorld).invert();
                        for (let vi = 0; vi < pos.count; vi++) {
                            tmpV.fromBufferAttribute(pos, vi).applyMatrix4(obj.matrixWorld);
                            tmpV.y += (sampleValleyY(tmpV.x, tmpV.z) - built.baseY) * p.conform;
                            tmpV.applyMatrix4(invM);
                            pos.setXYZ(vi, tmpV.x, tmpV.y, tmpV.z);
                        }
                        pos.needsUpdate = true;
                        geo.computeBoundingBox();
                        geo.computeBoundingSphere();
                        obj.geometry = geo;
                    });
                }
                heroMesh.visible = false;
                parentGroup.add(heroMesh);
                heroMeshCount++;
            }

            const isTinyProp = built.radius < 1.35 || p.file === 'forest_floor_branches.splat';
            const heroEnter = isTinyProp ? Math.min(p.heroDist ?? 7.0, 6.8) : Math.min(p.heroDist ?? 8.5, 8.5);
            const maxCullDist = isTinyProp ? 28.0 : 48.0;
            clusterEntries.push({
                mesh,
                heroMesh,
                geo: built.geo,
                center: built.center,
                radius: built.radius,
                fullCount: built.fullCount,
                heroEnter,
                heroExit: heroEnter + 1.8,
                maxCullDist,
                tier: 1,
                usingHero: false,
                lodAreaScaleUni,
                lodFactorUni,
            });
            totalSurfels += built.fullCount;
        }

        console.info(
            `[Ultra3DGS] Complete Nature Pack active: ${clusterEntries.length} hybrid 2DGS clusters `
            + `(${totalSurfels.toLocaleString()} max surfels + ${heroMeshCount} Roamer Proximity 2K .glb hero swaps`
            + `${hiddenGrass ? `, replaced ${hiddenGrass} legacy flat grass meshes` : ''}).`
        );
    })();

    let toastEl = null;
    let toastTimer = null;
    function showToast(msg) {
        if (typeof document === 'undefined') return;
        if (!toastEl) {
            toastEl = document.createElement('div');
            toastEl.style.cssText = [
                'position:fixed;bottom:64px;left:50%;transform:translateX(-50%);z-index:9999;',
                'padding:8px 16px;border-radius:999px;pointer-events:none;font-family:system-ui,sans-serif;',
                'background:rgba(12,20,28,0.86);border:1px solid rgba(110,235,180,0.45);backdrop-filter:blur(8px);',
                'color:#e6fff3;font-size:12px;letter-spacing:0.03em;transition:opacity 0.25s;opacity:0;',
            ].join('');
            document.body.appendChild(toastEl);
        }
        toastEl.textContent = msg;
        toastEl.style.opacity = '1';
        if (toastTimer) clearTimeout(toastTimer);
        toastTimer = setTimeout(() => { toastEl.style.opacity = '0'; }, 3800);
    }

    if (typeof window !== 'undefined') {
        window.addEventListener('dragover', (ev) => ev.preventDefault());
        window.addEventListener('drop', async (ev) => {
            ev.preventDefault();
            const file = ev.dataTransfer?.files?.[0];
            if (!file) return;
            const lower = file.name.toLowerCase();
            if (!lower.endsWith('.splat') && !lower.endsWith('.ply')) return;

            try {
                const buf = await file.arrayBuffer();
                const parsed = lower.endsWith('.splat')
                    ? (() => {
                        const raw = decodeDotSplatRaw(buf, { maxSplats: 120000, autoNormalize: true, flipDownward: true, matClass: 0.0 });
                        return { geo: rawToGeometry(raw, basePlane), count: raw.count };
                    })()
                    : parse3DGSPLY(buf, basePlane);

                camera.getWorldDirection(tmpFwd);
                const dropX = camera.position.x + tmpFwd.x * 3.8;
                const dropZ = camera.position.z + tmpFwd.z * 3.8;
                const dropY = typeof sampleValleyY === 'function' ? sampleValleyY(dropX, dropZ) : camera.position.y - 1.5;

                const { mat } = createClusterMaterial();
                const mesh = new THREE.Mesh(parsed.geo, mat);
                mesh.name = `Stochastic3DGS_Drop_${file.name}`;
                mesh.position.set(dropX, dropY, dropZ);
                mesh.frustumCulled = false;
                mesh.userData.skipReflection = true;
                parentGroup.add(mesh);
                importedMeshes.push(mesh);

                showToast(`3DGS Loaded "${file.name}" (${parsed.count.toLocaleString()} splats) — Grounded & live relit!`);
            } catch (err) {
                showToast(`Could not parse 3DGS "${file.name}": ${err.message}`);
                console.warn('[Ultra3DGS] Drop parse failed:', err);
            }
        });
    }

    return {
        setDetailPack(pack) {
            if (!pack) return;
            const rock = pack.boulder || pack.river_boulder || pack.cliff_rock;
            const bark = pack.bark || pack.plank || pack.weathered_planks || rock;
            if (rock?.map) rockDetMapUni.value = rock.map;
            if (rock?.normalMap) rockDetNormUni.value = rock.normalMap;
            if (bark?.map) barkDetMapUni.value = bark.map;
            if (bark?.normalMap) barkDetNormUni.value = bark.normalMap;
            if (rock?.map || bark?.map) detailEnabledUni.value = 1.0;
        },
        syncLights(sunIntensity, hemiIntensity) {
            if (Number.isFinite(sunIntensity)) sunIntUni.value = sunIntensity;
            if (Number.isFinite(hemiIntensity)) hemiIntUni.value = hemiIntensity;

            if (camera && clusterEntries.length > 0) {
                const camP = camera.position;
                const debugOn = debugModeUni.value > 0.5;
                let activeHeroCount = 0;
                for (let i = 0; i < clusterEntries.length; i++) {
                    const e = clusterEntries[i];
                    const surfDist = Math.max(0.0, camP.distanceTo(e.center) - e.radius);

                    if (surfDist > (e.maxCullDist ?? 48.0)) {
                        e.mesh.visible = false;
                        if (e.heroMesh) e.heroMesh.visible = false;
                        continue;
                    }

                    // Roamer Proximity Sphere: seamless swap to native 2K .glb inside heroEnter (with 1.8m hysteresis)
                    if (e.heroMesh && !debugOn && (e.usingHero || activeHeroCount < 6)) {
                        if (!e.usingHero && surfDist < e.heroEnter) e.usingHero = true;
                        else if (e.usingHero && surfDist > e.heroExit) e.usingHero = false;
                        if (e.usingHero) {
                            e.mesh.visible = false;
                            e.heroMesh.visible = true;
                            activeHeroCount++;
                            continue;
                        }
                        e.heroMesh.visible = false;
                    } else if (e.heroMesh) {
                        e.heroMesh.visible = false;
                        e.usingHero = false;
                    }

                    e.mesh.visible = true;
                    // Earlier far-tier decimation (14m / 19m) -> massive iGPU triangle savings with zero popping
                    if (e.tier === 1 && surfDist > 19.0) {
                        e.tier = 0;
                        e.geo.instanceCount = Math.max(128, Math.round(e.fullCount * 0.32));
                        e.lodAreaScaleUni.value = 1.24 / Math.sqrt(0.32);
                        e.lodFactorUni.value = 0.0;
                    } else if (e.tier === 0 && surfDist < 14.0) {
                        e.tier = 1;
                        e.geo.instanceCount = e.fullCount;
                        e.lodAreaScaleUni.value = 1.24;
                        e.lodFactorUni.value = 1.0;
                    }
                }
            }
        },
        setDebugMode(enabled) {
            debugModeUni.value = enabled ? 1.0 : 0.0;
        },
        resize(newW, newH, newPR = 1) {
            viewportUni.value.set(Math.max(2, newW * newPR), Math.max(2, newH * newPR));
        },
        dispose() {
            basePlane.dispose();
            clusterEntries.forEach((e) => e.geo.dispose());
            importedMeshes.forEach((m) => m.geometry.dispose());
            createdMaterials.forEach((m) => m.dispose());
        },
    };
}