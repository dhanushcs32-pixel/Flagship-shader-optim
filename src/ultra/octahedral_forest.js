import * as THREE from 'three';

const IMPOSTOR_BASE = './assets/impostors';

const DEFAULT_META = {
    deodar_mature: { gridSize: 8, centerY: 7.00, radius: 8.9729, height: 14.00 },
    deodar_spire: { gridSize: 8, centerY: 7.75, radius: 8.2611, height: 15.50 },
    broadleaf_alder: { gridSize: 8, centerY: 5.50, radius: 7.2476, height: 11.00 },
    broadleaf_poplar: { gridSize: 8, centerY: 6.50, radius: 6.9457, height: 13.00 },
    riparian_thicket: { gridSize: 8, centerY: 1.90, radius: 3.4918, height: 3.80 },
};

function buildOctaVert(cloudShadowChunk) {
    return /* glsl */ `
precision highp float;
#undef texture2D
#define texture2D(s, uv) textureLod(s, uv, 0.0)

in vec4 aInstPosScale; // xyz = ground base pos, w = uniform scale
in vec4 aInstYawTint;  // x = yaw (rad), yzw = linear RGB tint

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
uniform vec3  uSunColor;
uniform float uSunsetFactor;
uniform float uNightFactor;
uniform float uLinearHDR;
uniform float uAlpenglowAmp;
uniform sampler2D uValleyShadowTex;
uniform vec4  uValleyShadowBounds;
uniform float uValleyShadowEnabled;
uniform float uCenterY;
uniform float uRadius;
uniform float uWindAmp;
uniform float uAspectY;

out vec2  vQuadPos;
out vec3  vWorldPos;
flat out vec3  vViewDirL;
flat out vec3  vBbRightL;
flat out vec3  vBbUpL;
flat out vec3  vTint;
flat out vec2  vYawCS;
flat out vec3  vViewDirW;
flat out float vCamDist;
flat out vec2  vShadVis; // x = directVis, y = canyonAO
flat out vec3  vAlpen;
flat out vec4  vHaze;    // rgb = hazeLin, a = hazeMix

${cloudShadowChunk}

void main() {
  float sc = aInstPosScale.w;
  float worldR = uRadius * sc;
  vec3 sphereCenter = aInstPosScale.xyz + vec3(0.0, uCenterY * sc * uAspectY, 0.0);

  vec3 toCamW = cameraPosition - sphereCenter;
  float dist = max(length(toCamW), 1e-4);
  vec3 viewDirW = toCamW / dist;

  vec3 worldUp = (abs(viewDirW.y) > 0.995) ? vec3(0.0, 0.0, -1.0) : vec3(0.0, 1.0, 0.0);
  vec3 bbRight = normalize(cross(worldUp, viewDirW));
  vec3 bbUp    = cross(viewDirW, bbRight);

  // Gentle wind sway anchored at ground base
  float swayMask = smoothstep(-0.78, 0.85, position.y);
  vec2 windN = normalize(uWindDir + vec2(1e-4, 0.0));
  float ph = dot(aInstPosScale.xz, windN) * 0.16 - uTime * 1.45;
  float sway = (sin(ph) * 0.65 + sin(ph * 2.1 + aInstPosScale.y * 0.35) * 0.35) * uWindAmp * sc * swayMask;
  vec3 windOff = vec3(windN.x * sway, 0.0, windN.y * sway);

  vec3 wp = sphereCenter + (bbRight * position.x + bbUp * (position.y * uAspectY)) * worldR + windOff;

  // Rotate camera & billboard axes into tree's unrotated local space (-yaw around Y)
  float yaw = aInstYawTint.x;
  float cy = cos(yaw);
  float sy = sin(yaw);
  vViewDirL = vec3(cy * viewDirW.x - sy * viewDirW.z, viewDirW.y, sy * viewDirW.x + cy * viewDirW.z);
  vBbRightL = vec3(cy * bbRight.x  - sy * bbRight.z,  bbRight.y,  sy * bbRight.x  + cy * bbRight.z);
  vBbUpL    = vec3(cy * bbUp.x     - sy * bbUp.z,     bbUp.y,     sy * bbUp.x     + cy * bbUp.z);
  vYawCS    = vec2(cy, sy);
  vViewDirW = viewDirW;
  vCamDist  = dist;

  // Hoist valley shadow, cloud shadow, alpenglow & Rayleigh aerial haze once per tree!
  vec3 sun = normalize(uSunDir);
  float mtnSunVis = 1.0;
  float canyonAO = 1.0;
  if (uValleyShadowEnabled > 0.5) {
    vec2 vShadUv = (sphereCenter.xz - uValleyShadowBounds.xy) * uValleyShadowBounds.zw;
    if (vShadUv.x >= 0.0 && vShadUv.x <= 1.0 && vShadUv.y >= 0.0 && vShadUv.y <= 1.0) {
      vec2 vs = textureLod(uValleyShadowTex, vShadUv, 0.0).rg;
      mtnSunVis = mix(0.08, 1.0, vs.r);
      canyonAO  = vs.g;
    }
  }
  float shadVis = clamp(uCloudShadowStrength * 1.15, 0.0, 0.95);
  float cShad = (sun.y > 0.02 && mtnSunVis > 0.09 && shadVis > 0.005)
    ? roamerCloudShadow(sphereCenter, sun, uCloudAltLow, uTime, uWindDir, uCloudScale, uCloudCover)
    : 0.0;
  vShadVis = vec2(mtnSunVis * (1.0 - cShad * shadVis), canyonAO);

  vAlpen = vec3(0.0);
  if (uSunsetFactor > 0.005 && sphereCenter.y > 45.0) {
    float ridgeH = smoothstep(45.0, 310.0, sphereCenter.y);
    vAlpen = mix(uSunColor, uSkyHorizonWarm, 0.55) * ridgeH * uSunsetFactor
      * (1.0 - uNightFactor * 0.92) * mtnSunVis * (1.0 - cShad * 0.7) * uAlpenglowAmp * 0.42;
  }

  float airD = max(dist - 95.0, 0.0);
  float altThin = mix(1.0, 0.74, smoothstep(60.0, 460.0, sphereCenter.y));
  float rayK = mix(0.00095, 0.00135, uSunsetFactor);
  float hazeT = clamp((1.0 - exp(-airD * rayK)) * altThin * smoothstep(95.0, 185.0, dist), 0.0, 0.78);
  vec3 hazeLin = vec3(0.0);
  float hazeMix = 0.0;
  if (hazeT > 0.001) {
    vec2 dirH = normalize((-toCamW).xz + vec2(1e-4));
    vec2 sunH = normalize(sun.xz + vec2(1e-4));
    float sunAlign = max(dot(dirH, sunH), 0.0);
    vec3 coolAir = mix(uSkyHorizon, uSkyMid, 0.34) * vec3(0.96, 0.99, 1.05);
    vec3 hazeSrgb = mix(
      coolAir,
      uSkyHorizonWarm,
      clamp(pow(max(sunAlign, 1e-4), 1.8) * (0.35 + 0.55 * uSunsetFactor) + uSunsetFactor * 0.20, 0.0, 1.0)
    );
    hazeSrgb = mix(hazeSrgb, vec3(0.05, 0.07, 0.12), uNightFactor * 0.90);
    hazeLin = pow(max(hazeSrgb, vec3(1e-4)), vec3(2.2)) * mix(1.0, 1.24, step(0.5, uLinearHDR));
    hazeMix = clamp(hazeT * mix(0.68, 0.82, uSunsetFactor), 0.0, 0.76);
  }
  vHaze = vec4(hazeLin, hazeMix);

  vQuadPos = position.xy;
  vWorldPos = wp;
  vTint = aInstYawTint.yzw;

  gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
}
`;
}

function buildOctaFrag(cloudShadowChunk) {
    return /* glsl */ `
precision highp float;
#define texture2D texture

uniform sampler2D uAlbedoAtlas;
uniform sampler2D uNormalDepthAtlas;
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
uniform float uSssStrength;
uniform vec3  uSssColor;
uniform float uAlpenglowAmp;
uniform float uDebugMode;
uniform sampler2D uValleyShadowTex;
uniform vec4  uValleyShadowBounds;
uniform float uValleyShadowEnabled;

in vec2  vQuadPos;
in vec3  vWorldPos;
flat in vec3  vViewDirL;
flat in vec3  vBbRightL;
flat in vec3  vBbUpL;
flat in vec3  vTint;
flat in vec2  vYawCS;
flat in vec3  vViewDirW;
flat in float vCamDist;
flat in vec2  vShadVis;
flat in vec3  vAlpen;
flat in vec4  vHaze;

out vec4 fragColor;

uniform sampler2D uCloudNoiseTex;

vec3 tileIdxToDir(vec2 idx) {
  vec2 uv = idx * (1.0 / 7.0);
  float a = 2.0 * uv.x - 1.0;
  float b = 2.0 * uv.y - 1.0;
  float ox = 0.5 * (a + b);
  float oz = 0.5 * (a - b);
  float oy = max(0.0, 1.0 - abs(ox) - abs(oz));
  return normalize(vec3(ox, oy, oz));
}

void sampleOctTile(vec2 idx, vec3 pLocal, vec3 viewDirL, float mipLod, bool doParallax, out vec4 alb, out vec3 nrm) {
  vec3 tDir = tileIdxToDir(idx);
  vec3 tWorldUp = (tDir.y >= 0.999) ? vec3(0.0, 0.0, -1.0) : vec3(0.0, 1.0, 0.0);
  vec3 tRight = normalize(cross(tWorldUp, tDir));
  vec3 tUp    = cross(tDir, tRight);

  float denom = max(dot(viewDirL, tDir), 0.35);
  vec3 hitP = pLocal - viewDirL * (dot(pLocal, tDir) / denom);
  vec2 localUv = vec2(dot(hitP, tRight), dot(hitP, tUp)) * 0.5 + 0.5;
  if (localUv.x <= 0.002 || localUv.x >= 0.998 || localUv.y <= 0.002 || localUv.y >= 0.998) {
    alb = vec4(0.0);
    nrm = vec3(0.0, 1.0, 0.0);
    return;
  }

  vec2 atlasUv = (idx + clamp(localUv, 0.006, 0.994)) * 0.125;
  vec4 nd0 = textureLod(uNormalDepthAtlas, atlasUv, mipLod);
  if (doParallax) {
    float depthOff = (nd0.a - 0.5) * 0.78;
    vec3 pRef = pLocal - viewDirL * ((dot(pLocal, tDir) - depthOff) / denom);
    vec2 refUv = vec2(dot(pRef, tRight), dot(pRef, tUp)) * 0.5 + 0.5;
    if (refUv.x > 0.002 && refUv.x < 0.998 && refUv.y > 0.002 && refUv.y < 0.998) {
      atlasUv = (idx + clamp(refUv, 0.006, 0.994)) * 0.125;
      nd0 = textureLod(uNormalDepthAtlas, atlasUv, mipLod);
    }
  }
  alb = textureLod(uAlbedoAtlas, atlasUv, mipLod);
  nrm = normalize(nd0.rgb * 2.0 - 1.0);
}

void main() {
  vec3 viewDirL = normalize(vViewDirL);
  vec3 hemiDir = normalize(vec3(viewDirL.x, max(viewDirL.y, 0.0001), viewDirL.z));
  float invL1 = 1.0 / (abs(hemiDir.x) + hemiDir.y + abs(hemiDir.z));
  vec2 octP = hemiDir.xz * invL1;
  vec2 octUv = clamp(vec2(0.5 * (octP.x + octP.y + 1.0), 0.5 * (octP.x - octP.y + 1.0)), 0.0, 1.0);

  // Locate enclosing cell & split into 3-vertex barycentric triangle
  vec2 grid = octUv * 7.0;
  vec2 cell = min(floor(grid), vec2(6.0));
  vec2 f = clamp(grid - cell, 0.0, 1.0);

  vec2 t0 = cell;
  vec2 t1 = cell + vec2(1.0, 1.0);
  vec2 t2;
  float w0, w1, w2;
  if (f.x > f.y) {
    t2 = cell + vec2(1.0, 0.0);
    w0 = 1.0 - f.x;
    w1 = f.y;
    w2 = f.x - f.y;
  } else {
    t2 = cell + vec2(0.0, 1.0);
    w0 = 1.0 - f.y;
    w1 = f.x;
    w2 = f.y - f.x;
  }

  // Smooth cubic w^3 octahedral morphing: true 3D viewing-angle shift when orbiting/flying (kills sprite-following look!)
  w0 = w0 * w0 * w0;
  w1 = w1 * w1 * w1;
  w2 = w2 * w2 * w2;
  float wNorm = 1.0 / max(w0 + w1 + w2, 1e-4);
  w0 *= wNorm; w1 *= wNorm; w2 *= wNorm;

  // Crisp negative mip bias keeps pine boughs & needles razor-sharp across the river
  vec2 qUv = vQuadPos * 0.5 + 0.5;
  vec2 ddx = dFdx(qUv) * 256.0;
  vec2 ddy = dFdy(qUv) * 256.0;
  float mipLod = clamp(0.5 * log2(max(max(dot(ddx, ddx), dot(ddy, ddy)), 1.0)) - 1.45, 0.0, 0.72);

  vec3 pLocal = vBbRightL * vQuadPos.x + vBbUpL * vQuadPos.y;
  vec4 a0 = vec4(0.0), a1 = vec4(0.0), a2 = vec4(0.0);
  vec3 n0 = vec3(0.0, 1.0, 0.0), n1 = n0, n2 = n0;
  bool doParallax = (vCamDist < 160.0);
  if (vCamDist >= 320.0 && uDebugMode < 0.5) {
    // Distant mountain tier (>320m): single dominant octahedral view (cuts 9 fetches -> 2!)
    vec2 domT = (w0 >= w1 && w0 >= w2) ? t0 : ((w1 >= w2) ? t1 : t2);
    sampleOctTile(domT, pLocal, viewDirL, mipLod, false, a0, n0);
    w0 = 1.0; w1 = 0.0; w2 = 0.0;
  } else {
    if (w0 > 0.01) sampleOctTile(t0, pLocal, viewDirL, mipLod, doParallax, a0, n0);
    if (w1 > 0.01) sampleOctTile(t1, pLocal, viewDirL, mipLod, doParallax, a1, n1);
    if (w2 > 0.01) sampleOctTile(t2, pLocal, viewDirL, mipLod, doParallax, a2, n2);
  }

  float alpha = a0.a * w0 + a1.a * w1 + a2.a * w2;
  if (uDebugMode > 0.5) {
    // X-Ray wireframe border + 2-triangle diagonal proving every tree is a single 2-tri quad!
    float edgeX = step(0.968, abs(vQuadPos.x));
    float edgeY = step(0.968, abs(vQuadPos.y));
    float diag  = 1.0 - smoothstep(0.008, 0.022, abs(vQuadPos.x - vQuadPos.y));
    float wire  = max(max(edgeX, edgeY), diag * 0.65);
    if (wire > 0.25) {
      fragColor = vec4(vec3(0.18, 2.4, 2.8) * wire, 1.0);
      return;
    }
  }
  // High-frequency 3D leaf-tuft breakup carves crisp botanical silhouettes & kills soft 256px sponge edges
  vec2 tuftUv = vWorldPos.xz * 0.34 + vec2(vWorldPos.y * 0.42, -vWorldPos.y * 0.28);
  float tuftN = texture(uCloudNoiseTex, tuftUv).b * 0.62 + texture(uCloudNoiseTex, tuftUv * 2.4 + vec2(0.31, 0.73)).g * 0.38;
  float sharpAlpha = alpha + (tuftN - 0.52) * 0.22 * (1.0 - smoothstep(0.68, 0.96, alpha));
  if (sharpAlpha < 0.54) discard;

  float wa0 = a0.a * w0;
  float wa1 = a1.a * w1;
  float wa2 = a2.a * w2;
  float waSum = max(wa0 + wa1 + wa2, 1e-4);
  vec3 albLin = (a0.rgb * wa0 + a1.rgb * wa1 + a2.rgb * wa2) / waSum;
  // Gentle saturation restraint prevents atlas + tint from blowing out into neon orange or lime
  float rawLum = dot(albLin, vec3(0.2126, 0.7152, 0.0722));
  albLin = mix(vec3(rawLum), albLin, 0.80) * vTint * mix(0.84, 1.20, tuftN);

  vec3 nLocal = normalize((n0 * wa0 + n1 * wa1 + n2 * wa2) / waSum);
  float cy = vYawCS.x;
  float sy = vYawCS.y;
  vec3 N = normalize(vec3(cy * nLocal.x + sy * nLocal.z, nLocal.y, -sy * nLocal.x + cy * nLocal.z));
  // Screen-space foliage luminance micro-bump breaks up smooth sphere shading into crisp leaf clusters
  float albLum = dot(albLin, vec3(0.2126, 0.7152, 0.0722));
  float dlx = clamp(dFdx(albLum) * 10.5, -0.62, 0.62);
  float dly = clamp(dFdy(albLum) * 10.5, -0.62, 0.62);
  vec3 viewRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
  vec3 viewUp    = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
  N = normalize(N - viewRight * dlx - viewUp * dly);

  // Vertex-hoisted shadows, alpenglow & Rayleigh haze -> zero per-pixel cloud/valley fetches!
  vec3 sun = normalize(uSunDir);
  vec3 V = vViewDirW;
  float sunUp = smoothstep(-0.04, 0.14, sun.y) * (1.0 - uNightFactor * 0.92);
  float directVis = vShadVis.x;
  float canyonAO = vShadVis.y;

  float ndl = max(dot(N, sun), 0.0);
  float wrap = clamp((dot(N, sun) + 0.42) / 1.42, 0.0, 1.0);
  vec3 direct = (albLin * (1.0 / 3.14159265)) * uSunLin * uSunIntensity * (ndl * 0.80 + wrap * 0.24) * sunUp * directVis;

  float bt = clamp(dot(V, -sun), 0.0, 1.0);
  float bt2 = bt * bt;
  vec3 sss = albLin * uSssColor * uSunLin * (0.14 + 0.65 * bt2 * bt2) * uSssStrength * sunUp * directVis;

  float upF = clamp(N.y * 0.5 + 0.5, 0.0, 1.0);
  vec3 skyDome = (uSkyZenLin * 0.48 + uSkyHorizLin * 0.42) * (0.34 + uHemiIntensity * 0.65);
  vec3 groundLin = mix(vec3(0.10, 0.082, 0.056), vec3(0.18, 0.10, 0.052), uSunsetFactor);
  vec3 skyAmb = mix(groundLin, skyDome, upF) * (1.0 - uNightFactor * 0.86);
  vec3 ambient = max(albLin, vec3(0.014)) * skyAmb * mix(1.0, canyonAO, 0.65);

  vec3 col = direct + sss + ambient + albLin * vAlpen;
  if (vHaze.a > 0.001) {
    col = mix(col, vHaze.rgb, vHaze.a);
  }

  if (uDebugMode > 0.5) {
    // Visualize live 3-view octahedral barycentric blend weights inside the tree silhouette
    col = mix(col * 0.45, vec3(w0 * 1.4, w1 * 1.4, w2 * 1.4), 0.72);
  }
  fragColor = vec4(max(col, vec3(0.0)), 1.0);
}
`;
}

export async function createOctahedralForestSystem({
    parentGroup,
    cloudUniforms,
    valleyShadowUniforms,
    cloudShadowChunk,
    maxAnisotropy = 4,
}) {
    let metaRaw = {};
    try {
        const res = await fetch(`${IMPOSTOR_BASE}/impostors_meta.json`);
        if (res.ok) metaRaw = await res.json();
    } catch (err) {
        console.warn('[UltraOcta] Using default impostor metadata:', err);
    }

    const texLoader = new THREE.TextureLoader();
    const loadTex = (url, isSRGB) =>
        new Promise((resolve, reject) => {
            texLoader.load(
                url,
                (t) => {
                    t.flipY = true;
                    t.wrapS = THREE.ClampToEdgeWrapping;
                    t.wrapT = THREE.ClampToEdgeWrapping;
                    t.generateMipmaps = true;
                    t.minFilter = THREE.LinearMipmapLinearFilter;
                    t.magFilter = THREE.LinearFilter;
                    t.anisotropy = Math.min(4, maxAnisotropy);
                    t.colorSpace = isSRGB ? THREE.SRGBColorSpace : THREE.NoColorSpace;
                    t.needsUpdate = true;
                    resolve(t);
                },
                undefined,
                reject
            );
        });

    const speciesNames = Object.keys(DEFAULT_META);
    const speciesData = {};

    await Promise.all(
        speciesNames.map(async (name) => {
            const m = metaRaw.species?.[name] || metaRaw[name] || DEFAULT_META[name];
            const def = DEFAULT_META[name];
            const [albedoTex, normalDepthTex] = await Promise.all([
                loadTex(`${IMPOSTOR_BASE}/${name}_albedo.png`, true),
                loadTex(`${IMPOSTOR_BASE}/${name}_normal_depth.png`, false),
            ]);
            speciesData[name] = {
                meta: {
                    centerY: m.centerY ?? m.center_y ?? def.centerY,
                    radius: m.radius ?? def.radius,
                    height: m.height ?? def.height,
                },
                albedoTex,
                normalDepthTex,
            };
        })
    );

    const sharedSunIntensity = { value: 2.2 };
    const sharedHemiIntensity = { value: 0.45 };
    const sharedDebugMode = { value: 0.0 };
    const vertSrc = buildOctaVert(cloudShadowChunk);
    const fragSrc = buildOctaFrag(cloudShadowChunk);
    const basePlane = new THREE.PlaneGeometry(2, 2);

    const sharedKeys = [
        'uTime', 'uSunDir', 'uWindDir', 'uWindOffset',
        'uCloudAltLow', 'uCloudScale', 'uCloudCover', 'uCloudShadowStrength',
        'uCloudNoiseTex', 'uCloudSeed', 'uCloudShape', 'uCloudDynamics',
        'uSkyZenith', 'uSkyMid', 'uSkyHorizon', 'uSkyHorizonWarm',
        'uSunColor', 'uSunsetFactor', 'uNightFactor', 'uLinearHDR',
        'uCloudPre0', 'uCloudPre1', 'uCloudPre2', 'uCloudPreM2',
        'uSunLin', 'uSkyZenLin', 'uSkyHorizLin',
    ];

    const createdMeshes = [];

    function addSpeciesBatch(speciesName, entries, options = {}) {
        const sp = speciesData[speciesName];
        if (!sp || !entries || entries.length === 0) return null;

        const count = entries.length;
        const posScale = new Float32Array(count * 4);
        const yawTint = new Float32Array(count * 4);
        let minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9, minZ = 1e9, maxZ = -1e9;
        let maxRad = 1.0;
        for (let i = 0; i < count; i++) {
            const e = entries[i];
            posScale[i * 4] = e.x;
            posScale[i * 4 + 1] = e.y;
            posScale[i * 4 + 2] = e.z;
            posScale[i * 4 + 3] = e.scale;
            yawTint[i * 4] = e.yaw;
            yawTint[i * 4 + 1] = e.r;
            yawTint[i * 4 + 2] = e.g;
            yawTint[i * 4 + 3] = e.b;
            const r = sp.meta.radius * e.scale;
            const cy = e.y + sp.meta.centerY * e.scale;
            if (e.x < minX) minX = e.x; if (e.x > maxX) maxX = e.x;
            if (cy < minY) minY = cy; if (cy > maxY) maxY = cy;
            if (e.z < minZ) minZ = e.z; if (e.z > maxZ) maxZ = e.z;
            if (r > maxRad) maxRad = r;
        }

        const instGeo = new THREE.InstancedBufferGeometry();
        instGeo.index = basePlane.index;
        instGeo.attributes.position = basePlane.attributes.position;
        instGeo.setAttribute('aInstPosScale', new THREE.InstancedBufferAttribute(posScale, 4));
        instGeo.setAttribute('aInstYawTint', new THREE.InstancedBufferAttribute(yawTint, 4));
        instGeo.instanceCount = count;
        instGeo.boundingSphere = new THREE.Sphere(
            new THREE.Vector3(0.5 * (minX + maxX), 0.5 * (minY + maxY), 0.5 * (minZ + maxZ)),
            0.5 * Math.hypot(maxX - minX, maxY - minY, maxZ - minZ) + maxRad
        );

        const isConifer = speciesName.startsWith('deodar');
        const uniforms = {
            uAlbedoAtlas: { value: sp.albedoTex },
            uNormalDepthAtlas: { value: sp.normalDepthTex },
            uCenterY: { value: sp.meta.centerY },
            uRadius: { value: sp.meta.radius },
            uWindAmp: { value: options.windAmp ?? (isConifer ? 0.08 : 0.12) },
            uAspectY: { value: options.aspectY ?? (speciesName === 'riparian_thicket' ? 0.62 : 1.0) },
            uSunIntensity: sharedSunIntensity,
            uHemiIntensity: sharedHemiIntensity,
            uSssStrength: { value: options.sssStrength ?? (isConifer ? 0.16 : 0.34) },
            uSssColor: { value: new THREE.Color(isConifer ? 0x7b984d : 0xdcb052) },
            uAlpenglowAmp: { value: options.alpenglow ?? 0.42 },
            uDebugMode: sharedDebugMode,
            uValleyShadowTex: valleyShadowUniforms.uValleyShadowTex,
            uValleyShadowBounds: valleyShadowUniforms.uValleyShadowBounds,
            uValleyShadowEnabled: valleyShadowUniforms.uValleyShadowEnabled,
        };
        for (const k of sharedKeys) {
            if (cloudUniforms[k]) uniforms[k] = cloudUniforms[k];
        }

        const mat = new THREE.ShaderMaterial({
            glslVersion: THREE.GLSL3,
            vertexShader: vertSrc,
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

        const mesh = new THREE.Mesh(instGeo, mat);
        mesh.name = options.name || `OctaForest_${speciesName}`;
        mesh.frustumCulled = true;
        mesh.castShadow = false;
        mesh.receiveShadow = false;
        if (options.skipReflection) mesh.userData.skipReflection = true;
        parentGroup.add(mesh);
        createdMeshes.push(mesh);
        return mesh;
    }

    return {
        speciesData,
        addSpeciesBatch,
        syncLights(sunIntensity, hemiIntensity) {
            if (Number.isFinite(sunIntensity)) sharedSunIntensity.value = sunIntensity;
            if (Number.isFinite(hemiIntensity)) sharedHemiIntensity.value = hemiIntensity;
        },
        setDebugMode(mode) {
            sharedDebugMode.value = mode ? 1.0 : 0.0;
        },
        reseatOnDEM(sampleDEM, isOnMountainZone) {
            if (!sampleDEM || !isOnMountainZone) return 0;
            let moved = 0;
            for (const mesh of createdMeshes) {
                if (mesh.name.includes('MtnSlope')) continue;
                const attr = mesh.geometry?.attributes?.aInstPosScale;
                if (!attr) continue;
                let touched = false;
                for (let i = 0; i < attr.count; i++) {
                    const x = attr.getX(i);
                    const z = attr.getZ(i);
                    if (!isOnMountainZone(x, z)) continue;
                    const demY = sampleDEM(x, z);
                    if (Number.isFinite(demY) && demY > 0.5) {
                        attr.setY(i, demY - 0.55);
                        touched = true;
                        moved++;
                    }
                }
                if (touched) attr.needsUpdate = true;
            }
            return moved;
        },
        dispose() {
            basePlane.dispose();
            for (const m of createdMeshes) {
                m.geometry.dispose();
                m.material.dispose();
            }
            for (const s of Object.values(speciesData)) {
                s.albedoTex.dispose();
                s.normalDepthTex.dispose();
            }
        },
    };
}