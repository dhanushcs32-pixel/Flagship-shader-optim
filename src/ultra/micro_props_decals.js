import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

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

function wallLineX(z) {
    return 3.32 + 0.12 * Math.sin(z * 0.17 + 0.4);
}

const DECAL_VERT = /* glsl */ `
precision highp float;

in vec4 aInstPosScale; // xyz = ground anchor, w = world size (m)
in vec4 aInstBasisA;   // xyz = world tangent T (unit), w = tile index (0..15)
in vec4 aInstBasisB;   // xyz = world bitangent B (unit), w = flipX (+1 or -1)
in vec3 aInstTint;     // linear RGB tint

out vec2  vTileUv;
out vec2  vTileOrigin;
out vec3  vWorldPos;
out vec3  vTan;
out vec3  vBitan;
out vec3  vNorm;
out vec3  vTint;
out float vFlipX;
flat out vec4 vProjRow2;
flat out vec4 vProjRow3;

void main() {
  vec3 T = aInstBasisA.xyz;
  vec3 B = aInstBasisB.xyz;
  vec3 N = normalize(cross(B, T));
  if (N.y < 0.0) N = -N;

  float sz = aInstPosScale.w;
  // Hover 6mm above terrain mesh along surface normal so depth-lifted POM never z-fights ground
  vec3 wp = aInstPosScale.xyz + T * (position.x * sz) + B * (position.y * sz) + N * 0.008;

  float tileIdx = aInstBasisA.w;
  float col = mod(tileIdx, 4.0);
  float row = floor(tileIdx * 0.25);

  float flipX = aInstBasisB.w;
  float uLocal = (flipX < 0.0) ? (0.5 - position.x) : (position.x + 0.5);
  float vLocal = 0.5 - position.y; // flipY = false: top of tile is +B

  vTileOrigin = vec2(col, row) * 0.25;
  vTileUv = vec2(uLocal, vLocal);
  vWorldPos = wp;
  vTan = T * flipX;
  vBitan = B;
  vNorm = N;
  vTint = aInstTint;
  vFlipX = flipX;
  vProjRow2 = vec4(projectionMatrix[0][2], projectionMatrix[1][2], projectionMatrix[2][2], projectionMatrix[3][2]);
  vProjRow3 = vec4(projectionMatrix[0][3], projectionMatrix[1][3], projectionMatrix[2][3], projectionMatrix[3][3]);

  gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
}
`;

function buildDecalFrag(cloudShadowChunk) {
    return /* glsl */ `
precision highp float;
#define texture2D texture

uniform sampler2D uDecalAlbedo;
uniform sampler2D uDecalNHAO; // RG = tangent normal XY, B = linear height (0..1), A = Cycles AO
uniform float uMaxHeightM;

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
uniform sampler2D uValleyShadowTex;
uniform vec4  uValleyShadowBounds;
uniform float uValleyShadowEnabled;

in vec2  vTileUv;
in vec2  vTileOrigin;
in vec3  vWorldPos;
in vec3  vTan;
in vec3  vBitan;
in vec3  vNorm;
in vec3  vTint;
in float vFlipX;
flat in vec4 vProjRow2;
flat in vec4 vProjRow3;

out vec4 fragColor;

${cloudShadowChunk}

void main() {
  vec3 toCam = cameraPosition - vWorldPos;
  float camDist = length(toCam);
  if (camDist > 40.0) discard;
  vec3 V = toCam / max(camDist, 1e-4);

  vec3 T = normalize(vTan);
  vec3 B = normalize(vBitan);
  vec3 N0 = normalize(vNorm);

  // 4-step Steep Relief POM within 16m gives twigs, branches & stone chips real 3D height!
  vec2 curLocal = vTileUv;
  float hitH = 0.0;
  float pomFade = 1.0 - smoothstep(10.0, 17.0, camDist);

  if (pomFade > 0.02) {
    vec3 vTanSpace = vec3(dot(V, T), -dot(V, B), max(dot(V, N0), 0.30));
    vec2 pShift = (vTanSpace.xy / vTanSpace.z) * (uMaxHeightM * pomFade * 0.95);
    vec2 stepUv = pShift * 0.25;
    float layerH = 1.0;
    float prevH = 0.0;
    for (int s = 0; s < 4; s++) {
      vec2 aUv = vTileOrigin + clamp(curLocal, vec2(0.004), vec2(0.996)) * 0.25;
      float h = textureLod(uDecalNHAO, aUv, 0.0).b;
      if (h >= layerH) {
        float afterD = h - layerH;
        float beforeD = prevH - (layerH + 0.25);
        float wt = clamp(afterD / max(afterD - beforeD, 1e-4), 0.0, 1.0);
        curLocal += stepUv * wt;
        hitH = mix(h, prevH, wt);
        break;
      }
      prevH = h;
      hitH = h;
      curLocal -= stepUv;
      layerH -= 0.25;
    }
    if (curLocal.x < 0.002 || curLocal.x > 0.998 || curLocal.y < 0.002 || curLocal.y > 0.998) discard;
  }

  vec2 atlasUv = vTileOrigin + clamp(curLocal, vec2(0.004), vec2(0.996)) * 0.25;
  vec4 albSample = texture(uDecalAlbedo, atlasUv);
  if (albSample.a < 0.34) discard;

  vec4 nhao = texture(uDecalNHAO, atlasUv);
  float hFinal = max(hitH, nhao.b);
  float bakedAO = clamp(nhao.a, 0.26, 1.0);

  // Lift hardware gl_FragDepth by physical debris height so GTAO & SSCS cast real micro-shadows under twigs!
  vec3 liftedW = vWorldPos + N0 * (hFinal * uMaxHeightM);
  vec4 viewPos = viewMatrix * vec4(liftedW, 1.0);
  float clipZ = dot(vProjRow2, viewPos);
  float clipW = dot(vProjRow3, viewPos);
  gl_FragDepth = clamp((clipZ / clipW) * 0.5 + 0.5, 0.0, 0.999999);

  // Tangent-space normal -> world space
  vec2 nXY = nhao.rg * 2.0 - 1.0;
  float nZ = sqrt(max(1.0 - dot(nXY, nXY), 0.08));
  vec3 N = normalize(T * (nXY.x * 1.15) - B * (nXY.y * 1.15) + N0 * nZ);

  vec3 alb = albSample.rgb * vTint;

  // Wet shoreline hydration if decal sits near Beas River edge
  float wHeight = (liftedW.y - (-0.35)) - 0.08;
  float wPorous = 1.0 - smoothstep(-0.02, 0.42, wHeight);
  if (wPorous > 0.004) {
    alb = mix(alb, pow(max(alb, vec3(1e-4)), vec3(1.45)) * 0.56, wPorous * 0.85);
  }

  // Live Himalayan Sun + Valley Shadow + Slanted Cloud Shadow + Sky/Ground Bounce
  vec3 sun = normalize(uSunDir);
  float sunUp = smoothstep(-0.04, 0.14, sun.y) * (1.0 - uNightFactor * 0.92);
  float mtnSunVis = 1.0;
  float canyonAO = 1.0;
  if (uValleyShadowEnabled > 0.5) {
    vec2 vShadUv = (liftedW.xz - uValleyShadowBounds.xy) * uValleyShadowBounds.zw;
    if (vShadUv.x >= 0.0 && vShadUv.x <= 1.0 && vShadUv.y >= 0.0 && vShadUv.y <= 1.0) {
      vec2 vs = texture(uValleyShadowTex, vShadUv).rg;
      mtnSunVis = mix(0.08, 1.0, vs.r);
      canyonAO  = vs.g;
    }
  }
  float shadVis = clamp(uCloudShadowStrength * 1.15, 0.0, 0.95);
  float cShad = (sun.y > 0.02 && mtnSunVis > 0.09 && shadVis > 0.005)
    ? roamerCloudShadow(liftedW, sun, uCloudAltLow, uTime, uWindDir, uCloudScale, uCloudCover)
    : 0.0;
  float directVis = mtnSunVis * (1.0 - cShad * shadVis);

  float ndl = max(dot(N, sun), 0.0);
  vec3 direct = (alb * (1.0 / 3.14159265)) * uSunLin * uSunIntensity * ndl * sunUp * directVis * mix(0.62, 1.06, bakedAO);

  float upF = clamp(N.y * 0.5 + 0.5, 0.0, 1.0);
  vec3 skyDome = (uSkyZenLin * 0.54 + uSkyHorizLin * 0.36) * (0.46 + uHemiIntensity * 0.58);
  vec3 groundBnc = mix(vec3(0.14, 0.12, 0.09), vec3(0.20, 0.12, 0.06), uSunsetFactor);
  vec3 ambient = alb * mix(groundBnc, skyDome, upF) * (1.0 - uNightFactor * 0.86) * bakedAO * mix(1.0, canyonAO, 0.68);

  fragColor = vec4(max(direct + ambient, vec3(0.0)), 1.0);
}
`;
}

// Part A: Direct GPU-Instanced Poly Haven 2K Photogrammetry Logs, Stumps, Reeds, Ferns & Hero Rocks (ZERO .splat overdraw!)
async function buildMicroLogsAndStumps({ parentGroup, sampleValleyY, patchMaterial, maxAnisotropy = 4 }) {
    const HERO_DIR = './assets/splats/hero_meshes';
    const loader = new GLTFLoader();

    // Curated lightweight Poly Haven photogrammetry scans (1 instanced draw call per asset!)
    const catalog = [
        {
            file: 'fallen_mossy_log.glb', matClass: 1, castShadow: true,
            spots: [
                // Sunk deeply (0.18..0.22m) & slope-aligned so logs rest half-buried in cobble bars (zero hovering tips!)
                { x: -3.8, z: 22.4, yaw: 1.58, sc: 0.92, sink: 0.20, align: 0.92 },
                { x: -5.4, z:  4.2, yaw: 0.42, sc: 0.86, sink: 0.19, align: 0.92 },
                { x: -4.2, z: 37.5, yaw: 2.35, sc: 0.88, sink: 0.20, align: 0.92 },
            ],
        },
        {
            file: 'mossy_tree_stump.glb', matClass: 1, castShadow: true,
            spots: [
                // Seated strictly in the upper leafy bank/path margin (never out on open river gravel!)
                { x:  2.35, z: 31.8, yaw: -0.85, sc: 0.92, sink: 0.14, align: 0.25 },
                { x: -2.45, z: 12.6, yaw:  1.45, sc: 0.84, sink: 0.14, align: 0.25 },
                { x:  2.75, z: 42.2, yaw:  0.40, sc: 0.88, sink: 0.14, align: 0.25 },
            ],
        },
        {
            file: 'weathered_driftwood_branch.glb', matClass: 1, castShadow: true,
            spots: [
                { x: -8.6, z: 14.2, yaw: 1.28, sc: 0.78, sink: 0.22, align: 0.88 },
                { x: -7.9, z: 28.6, yaw: 2.15, sc: 0.76, sink: 0.22, align: 0.88 },
            ],
        },
        {
            file: 'tangled_dry_branches.glb', matClass: 1, castShadow: false,
            spots: [
                { x: -2.55, z: 34.8, yaw: 0.95, sc: 1.02, sink: 0.08, align: 0.75 },
                { x:  2.20, z: 26.8, yaw: 2.20, sc: 0.95, sink: 0.08, align: 0.75 },
                { x: -3.20, z: 22.8, yaw: -0.55, sc: 0.96, sink: 0.08, align: 0.75 },
            ],
        },
        {
            file: 'river_reeds_clump.glb', matClass: 2, castShadow: false,
            spots: [
                // Nestled directly beside fallen logs, boulder shoals & the bank edge (zero random lawn reeds!)
                { x: -3.35, z: 21.8, yaw:  0.80, sc: 2.10, sink: 0.06, align: 0.25 },
                { x: -4.85, z:  4.6, yaw:  2.45, sc: 2.25, sink: 0.06, align: 0.25 },
                { x: -3.75, z: 37.0, yaw: -0.65, sc: 2.05, sink: 0.06, align: 0.25 },
                { x: -2.95, z: 12.1, yaw:  1.75, sc: 2.15, sink: 0.06, align: 0.25 },
                { x: -4.40, z: -5.8, yaw:  1.15, sc: 2.15, sink: 0.06, align: 0.25 },
            ],
        },
        {
            file: 'lush_bush_single.glb', matClass: 2, castShadow: false,
            spots: [
                // Anchored tightly against stump bases & retaining wall corners
                { x:  2.70, z: 31.4, yaw:  0.40, sc: 1.95, sink: 0.06, align: 0.15 },
                { x: -2.10, z: 12.9, yaw:  2.10, sc: 2.05, sink: 0.06, align: 0.15 },
                { x:  2.45, z: 22.8, yaw: -1.15, sc: 1.90, sink: 0.06, align: 0.15 },
                { x:  2.95, z: 41.8, yaw:  1.35, sc: 2.00, sink: 0.06, align: 0.15 },
            ],
        },
    ];

    const dummy = new THREE.Object3D();
    const upVec = new THREE.Vector3(0, 1, 0);
    const slopeN = new THREE.Vector3();
    const qSlope = new THREE.Quaternion();
    const qYaw = new THREE.Quaternion();
    const meshes = [];
    let totalCount = 0;

    await Promise.all(
        catalog.map(async (item) => {
            try {
                const gltf = await loader.loadAsync(`${HERO_DIR}/${item.file}?v=inst1`);
                const root = gltf.scene;
                root.updateMatrixWorld(true);
                const box = new THREE.Box3().setFromObject(root);
                const center = new THREE.Vector3();
                box.getCenter(center);
                const shiftMat = new THREE.Matrix4().makeTranslation(-center.x, -box.min.y, -center.z);

                const matrices = [];
                for (const s of item.spots) {
                    const gy = sampleValleyY(s.x, s.z);
                    if (!Number.isFinite(gy)) continue;
                    const eps = 0.35;
                    const dhdx = (sampleValleyY(s.x + eps, s.z) - sampleValleyY(s.x - eps, s.z)) / (2 * eps);
                    const dhdz = (sampleValleyY(s.x, s.z + eps) - sampleValleyY(s.x, s.z - eps)) / (2 * eps);
                    slopeN.set(-dhdx * s.align, 1.0, -dhdz * s.align).normalize();
                    qSlope.setFromUnitVectors(upVec, slopeN);
                    qYaw.setFromAxisAngle(upVec, s.yaw);
                    dummy.position.set(s.x, gy - s.sink, s.z);
                    dummy.quaternion.copy(qSlope).multiply(qYaw);
                    dummy.scale.setScalar(s.sc);
                    dummy.updateMatrix();
                    matrices.push(dummy.matrix.clone());
                }
                if (matrices.length === 0) return;

                root.traverse((obj) => {
                    if (!obj.isMesh || !obj.geometry) return;
                    const geo = obj.geometry.clone();
                    geo.applyMatrix4(obj.matrixWorld);
                    geo.applyMatrix4(shiftMat);
                    if (!geo.attributes.normal) geo.computeVertexNormals();

                    const rawMat = Array.isArray(obj.material) ? obj.material[0] : obj.material;
                    const mat = rawMat?.isMeshStandardMaterial ? rawMat.clone() : new THREE.MeshStandardMaterial({ color: 0x7a7062 });
                    if (mat.map) { mat.map.colorSpace = THREE.SRGBColorSpace; mat.map.anisotropy = maxAnisotropy; }
                    if (mat.normalMap) mat.normalMap.anisotropy = maxAnisotropy;
                    if (mat.roughnessMap) mat.roughnessMap.anisotropy = maxAnisotropy;
                    mat.metalness = 0.0;

                    if (item.matClass === 2) {
                        mat.transparent = false;
                        mat.alphaTest = 0.22;
                        mat.alphaToCoverage = false;
                        mat.side = THREE.DoubleSide;
                        mat.color.multiplyScalar(0.76);
                        mat.roughness = 0.80;
                        mat.envMapIntensity = 0.26;
                        mat.userData.roamerFoliage = {
                            windAmp: 0.026, anchorMode: 1.0, sssStrength: 0.30,
                            sssColor: new THREE.Color(0x9ea04e), cuticleGain: 0.30, bounceGain: 0.52,
                        };
                    } else {
                        mat.color.multiplyScalar(0.86);
                        mat.envMapIntensity = 0.28;
                        mat.userData.roamerGroundBlend = { mode: item.matClass === 0 ? 1.0 : 3.0 };
                        if (item.matClass === 0) {
                            mat.userData.roamerWetShore = { waterY: -0.35, darken: 0.88, sheen: 0.84, contactAO: 0.0 };
                        }
                    }
                    if (patchMaterial) patchMaterial(mat);

                    const inst = new THREE.InstancedMesh(geo, mat, matrices.length);
                    inst.name = `PolyHavenInst_${item.file}`;
                    inst.castShadow = item.castShadow;
                    inst.receiveShadow = true;
                    inst.frustumCulled = true;
                    inst.userData.skipReflection = true;
                    for (let i = 0; i < matrices.length; i++) inst.setMatrixAt(i, matrices[i]);
                    inst.instanceMatrix.needsUpdate = true;
                    parentGroup.add(inst);
                    meshes.push(inst);
                });
                totalCount += matrices.length;
            } catch (err) {
                console.warn(`[UltraProps] Poly Haven scan ${item.file} skipped:`, err);
            }
        })
    );

    return { meshes, count: totalCount };
}

// Part B: 1,350 Cycles-Baked 4-Step POM Parallax Depth-Impostor Twigs, Bark, Pine Cones & Stone Chips (1 Draw Call!)
async function buildParallaxDebrisDecals({
    parentGroup,
    sampleValleyY,
    cloudUniforms,
    valleyShadowUniforms,
    cloudShadowChunk,
    maxAnisotropy = 4,
}) {
    const texLoader = new THREE.TextureLoader();
    const loadTex = (url, isSRGB) =>
        new Promise((resolve, reject) => {
            texLoader.load(
                url,
                (t) => {
                    t.flipY = false; // 4x4 grid, Row 0 at top!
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

    const [albTex, nhaoTex, metaRes] = await Promise.all([
        loadTex(`${PROPS_BASE}/debris_decals_2k_albedo.png?v=${PROPS_VER}`, true),
        loadTex(`${PROPS_BASE}/debris_decals_2k_normal_height_ao.png?v=${PROPS_VER}`, false),
        fetch(`${PROPS_BASE}/debris_decals_meta.json?v=${PROPS_VER}`).catch(() => null),
    ]);
    const meta = metaRes?.ok ? await metaRes.json().catch(() => null) : null;
    const maxHeightM = meta?.maxHeightM ?? meta?.max_height_m ?? 0.09;

    const rand = mulberry32(99317);
    const entries = [];
    const slopeN = new THREE.Vector3();
    const tanV = new THREE.Vector3();
    const bitanV = new THREE.Vector3();
    const refDir = new THREE.Vector3();

    const pushDecal = (wx, wz, sizeMin, sizeMax, tilePool, minY = -0.05) => {
        if (wz < 24.2 && Math.abs(wx - boardwalkCenterX(wz)) < 1.38) return;
        const gy = sampleValleyY(wx, wz);
        if (!Number.isFinite(gy) || gy < minY) return;

        // Compute exact terrain surface tangent frame so decal conforms 1:1 with zero floating corners!
        const eps = 0.20;
        const dhdx = (sampleValleyY(wx + eps, wz) - sampleValleyY(wx - eps, wz)) / (2 * eps);
        const dhdz = (sampleValleyY(wx, wz + eps) - sampleValleyY(wx, wz - eps)) / (2 * eps);
        if (Math.hypot(dhdx, dhdz) > 0.72) return; // skip vertical walls/cliffs
        slopeN.set(-dhdx, 1.0, -dhdz).normalize();

        const yaw = rand() * Math.PI * 2;
        refDir.set(Math.cos(yaw), 0, Math.sin(yaw));
        tanV.copy(refDir).addScaledVector(slopeN, -refDir.dot(slopeN)).normalize();
        bitanV.crossVectors(slopeN, tanV).normalize();

        const tile = tilePool[Math.floor(rand() * tilePool.length)];
        const sz = sizeMin + rand() * (sizeMax - sizeMin);
        const lum = 0.70 + rand() * 0.36;
        const warm = (rand() - 0.48) * 0.14;
        entries.push({
            x: wx, y: gy, z: wz, sz,
            tx: tanV.x, ty: tanV.y, tz: tanV.z, tile,
            bx: bitanV.x, by: bitanV.y, bz: bitanV.z, flipX: rand() < 0.5 ? -1.0 : 1.0,
            r: lum * (1.0 + warm), g: lum * (1.0 + warm * 0.35), b: lum * (1.0 - warm * 0.75),
        });
    };

    // 1) Leafy trail & dry bank shoulders: forked branches (0..3), twig+leaf clusters (4..7), bark & pine cones (8..11)
    for (let i = 0; i < 820; i++) {
        const z = -22.0 + rand() * 76.0;
        const onTrail = z > 24.2 && rand() < 0.65;
        const x = onTrail
            ? (boardwalkCenterX(z) + (rand() - 0.36) * 5.2)
            : (rand() < 0.48
                ? (wallLineX(z) - 0.25 - rand() * 1.45)
                : (boardwalkCenterX(z) - 1.35 - rand() * 1.45));
        if (x < boardwalkCenterX(z) - 2.95) continue;
        const pool = rand() < 0.38 ? [0, 1, 2, 3] : (rand() < 0.68 ? [4, 5, 6, 7] : [8, 9, 10, 11]);
        pushDecal(x, z, 0.52, 1.12, pool, 0.72);
    }

    // 2) Gravel riverbank: cool sharp fractured granite stone-chip clusters (12..15) across the beach
    for (let i = 0; i < 620; i++) {
        const z = -24.0 + rand() * 78.0;
        const nearBank = riverCenterX(z) + riverHalfW(z);
        const x = nearBank + 0.3 + rand() * Math.max(2.0, (boardwalkCenterX(z) - 2.4) - (nearBank + 0.3));
        if (x > boardwalkCenterX(z) - 2.3) continue;
        const pool = rand() < 0.88 ? [12, 13, 14, 15] : [0, 1, 2, 3];
        pushDecal(x, z, 0.52, 1.15, pool, -0.08);
    }

    const count = entries.length;
    const posScale = new Float32Array(count * 4);
    const basisA = new Float32Array(count * 4);
    const basisB = new Float32Array(count * 4);
    const tints = new Float32Array(count * 3);

    let minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9, minZ = 1e9, maxZ = -1e9;
    for (let i = 0; i < count; i++) {
        const e = entries[i];
        posScale[i * 4] = e.x; posScale[i * 4 + 1] = e.y; posScale[i * 4 + 2] = e.z; posScale[i * 4 + 3] = e.sz;
        basisA[i * 4] = e.tx; basisA[i * 4 + 1] = e.ty; basisA[i * 4 + 2] = e.tz; basisA[i * 4 + 3] = e.tile;
        basisB[i * 4] = e.bx; basisB[i * 4 + 1] = e.by; basisB[i * 4 + 2] = e.bz; basisB[i * 4 + 3] = e.flipX;
        tints[i * 3] = e.r; tints[i * 3 + 1] = e.g; tints[i * 3 + 2] = e.b;
        if (e.x < minX) minX = e.x; if (e.x > maxX) maxX = e.x;
        if (e.y < minY) minY = e.y; if (e.y > maxY) maxY = e.y;
        if (e.z < minZ) minZ = e.z; if (e.z > maxZ) maxZ = e.z;
    }

    const basePlane = new THREE.PlaneGeometry(1, 1);
    const instGeo = new THREE.InstancedBufferGeometry();
    instGeo.index = basePlane.index;
    instGeo.attributes.position = basePlane.attributes.position;
    instGeo.setAttribute('aInstPosScale', new THREE.InstancedBufferAttribute(posScale, 4));
    instGeo.setAttribute('aInstBasisA', new THREE.InstancedBufferAttribute(basisA, 4));
    instGeo.setAttribute('aInstBasisB', new THREE.InstancedBufferAttribute(basisB, 4));
    instGeo.setAttribute('aInstTint', new THREE.InstancedBufferAttribute(tints, 3));
    instGeo.instanceCount = count;
    instGeo.boundingSphere = new THREE.Sphere(
        new THREE.Vector3(0.5 * (minX + maxX), 0.5 * (minY + maxY), 0.5 * (minZ + maxZ)),
        0.5 * Math.hypot(maxX - minX, maxY - minY, maxZ - minZ) + 1.5
    );

    const sharedSunIntensity = { value: 2.2 };
    const sharedHemiIntensity = { value: 0.45 };
    const sharedKeys = [
        'uTime', 'uSunDir', 'uWindDir', 'uWindOffset',
        'uCloudAltLow', 'uCloudScale', 'uCloudCover', 'uCloudShadowStrength',
        'uCloudNoiseTex', 'uCloudSeed', 'uCloudShape', 'uCloudDynamics',
        'uSunsetFactor', 'uNightFactor', 'uSunLin', 'uSkyZenLin', 'uSkyHorizLin',
        'uCloudPre0', 'uCloudPre1', 'uCloudPre2', 'uCloudPreM2',
    ];

    const uniforms = {
        uDecalAlbedo: { value: albTex },
        uDecalNHAO: { value: nhaoTex },
        uMaxHeightM: { value: maxHeightM },
        uSunIntensity: sharedSunIntensity,
        uHemiIntensity: sharedHemiIntensity,
        uValleyShadowTex: valleyShadowUniforms.uValleyShadowTex,
        uValleyShadowBounds: valleyShadowUniforms.uValleyShadowBounds,
        uValleyShadowEnabled: valleyShadowUniforms.uValleyShadowEnabled,
    };
    for (const k of sharedKeys) {
        if (cloudUniforms[k]) uniforms[k] = cloudUniforms[k];
    }

    const mat = new THREE.ShaderMaterial({
        glslVersion: THREE.GLSL3,
        vertexShader: DECAL_VERT,
        fragmentShader: buildDecalFrag(cloudShadowChunk),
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
    mesh.name = 'ParallaxDebrisDecals2K';
    mesh.frustumCulled = true;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.userData.skipReflection = true;
    parentGroup.add(mesh);

    return {
        mesh,
        count,
        syncLights(sunIntensity, hemiIntensity) {
            if (Number.isFinite(sunIntensity)) sharedSunIntensity.value = sunIntensity;
            if (Number.isFinite(hemiIntensity)) sharedHemiIntensity.value = hemiIntensity;
        },
        dispose() {
            basePlane.dispose();
            instGeo.dispose();
            mat.dispose();
            albTex.dispose();
            nhaoTex.dispose();
        },
    };
}

export async function createMicroPropsAndDecals({
    parentGroup,
    sampleValleyY,
    cloudUniforms,
    valleyShadowUniforms,
    cloudShadowChunk,
    patchMaterial,
    maxAnisotropy = 4,
}) {
    if (!parentGroup || typeof sampleValleyY !== 'function') return null;

    const [logsRes, decalsRes] = await Promise.all([
        buildMicroLogsAndStumps({ parentGroup, sampleValleyY, patchMaterial, maxAnisotropy }).catch((err) => {
            console.warn('[UltraProps] Micro logs/stumps skipped:', err);
            return { meshes: [], count: 0 };
        }),
        buildParallaxDebrisDecals({
            parentGroup,
            sampleValleyY,
            cloudUniforms,
            valleyShadowUniforms,
            cloudShadowChunk,
            maxAnisotropy,
        }).catch((err) => {
            console.warn('[UltraProps] Parallax debris decals skipped:', err);
            return null;
        }),
    ]);

    console.info(
        `[UltraProps] Active: ${logsRes.count} Cycles-baked ~325-tri logs & stumps + `
        + `${decalsRes?.count ?? 0} 4-step POM depth-impostor twigs/bark/stone chips (1 draw call!).`
    );

    return {
        logs: logsRes,
        decals: decalsRes,
        syncLights(s, h) {
            decalsRes?.syncLights(s, h);
        },
    };
}