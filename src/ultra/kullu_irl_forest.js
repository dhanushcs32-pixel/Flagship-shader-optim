import * as THREE from 'three';

const IMPOSTOR_BASE = './assets/impostors';
const ATLAS_VER = 'irl_v4';

const FALLBACK_META = {
    chir_pine_4k: {
        baseFrac: 0.03,
        rows: [
            { orthoW: 11.5, orthoH: 21.0 },
            { orthoW: 13.5, orthoH: 20.0 },
            { orthoW: 9.5, orthoH: 17.5 },
            { orthoW: 12.5, orthoH: 20.5 },
        ],
    },
    river_broadleaf_4k: {
        baseFrac: 0.03,
        rows: [
            { orthoW: 11.5, orthoH: 15.5 },
            { orthoW: 13.0, orthoH: 12.5 },
            { orthoW: 11.5, orthoH: 13.5 },
            { orthoW: 6.8, orthoH: 4.4 },
        ],
    },
};

function buildIRLTreeVert(cloudShadowChunk) {
    return /* glsl */ `
precision highp float;
#undef texture2D
#define texture2D(s, uv) textureLod(s, uv, 0.0)

in vec4 aInstPosScale; // xyz = ground base pos, w = world height H (m)
in vec4 aInstParams;   // x = yaw (rad), y = row index (0..3), z = world width W (m), w = mirror sign (+1 or -1)
in vec3 aInstTint;     // linear RGB tint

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
uniform float uWindAmp;
uniform float uBaseFrac;

out vec2  vAtlasUv;
out vec2  vQuadUv;
flat out vec3  vBbRight;
flat out vec3  vBbFwd;
flat out vec3  vTint;
flat out float vFlipX;
flat out vec3  vViewDirW;
flat out vec2  vShadVis;
flat out vec3  vAlpen;
flat out vec4  vHaze;

${cloudShadowChunk}

void main() {
  vec3 basePos = aInstPosScale.xyz;
  float worldH = aInstPosScale.w;
  float worldW = aInstParams.z;
  vec3 treeCenter = basePos + vec3(0.0, worldH * 0.5, 0.0);

  vec2 toCamXZ = cameraPosition.xz - basePos.xz;
  float horizDist = max(length(toCamXZ), 1e-4);
  vec3 bbFwd   = vec3(toCamXZ.x / horizDist, 0.0, toCamXZ.y / horizDist);
  vec3 bbRight = vec3(bbFwd.z, 0.0, -bbFwd.x);

  float swayMask = position.y * position.y;
  vec2 windN = normalize(uWindDir + vec2(1e-4, 0.0));
  float ph = dot(basePos.xz, windN) * 0.14 - uTime * 1.35;
  float sway = (sin(ph) * 0.65 + sin(ph * 2.1 + basePos.y * 0.30) * 0.35) * uWindAmp * (worldH * 0.065) * swayMask;

  float yLocal = (position.y - uBaseFrac) * worldH;
  vec3 wp = basePos + bbRight * (position.x * worldW) + vec3(0.0, yLocal, 0.0) + vec3(windN.x * sway, 0.0, windN.y * sway);

  float camAz = atan(bbFwd.x, bbFwd.z);
  float relAz = camAz - aInstParams.x;
  float colIdx = mod(floor(relAz * 0.63661977 + 0.5), 4.0);
  if (colIdx < 0.0) colIdx += 4.0;

  float flipX = aInstParams.w;
  float uLocal = (flipX < 0.0) ? (0.5 - position.x) : (position.x + 0.5);
  float vLocal = 1.0 - position.y;

  vAtlasUv = vec2(
    (colIdx + clamp(uLocal, 0.004, 0.996)) * 0.25,
    (aInstParams.y + clamp(vLocal, 0.004, 0.996)) * 0.25
  );
  vQuadUv = vec2(position.x + 0.5, position.y);
  vBbRight = bbRight;
  vBbFwd = bbFwd;
  vTint = aInstTint;
  vFlipX = flipX;

  vec3 toCam = cameraPosition - treeCenter;
  float camDist = max(length(toCam), 1e-4);
  vViewDirW = toCam / camDist;

  // Hoist valley shadow, cloud shadow, alpenglow & Rayleigh haze once per tree!
  vec3 sun = normalize(uSunDir);
  float mtnSunVis = 1.0;
  float canyonAO = 1.0;
  if (uValleyShadowEnabled > 0.5) {
    vec2 vShadUv = (treeCenter.xz - uValleyShadowBounds.xy) * uValleyShadowBounds.zw;
    if (vShadUv.x >= 0.0 && vShadUv.x <= 1.0 && vShadUv.y >= 0.0 && vShadUv.y <= 1.0) {
      vec2 vs = textureLod(uValleyShadowTex, vShadUv, 0.0).rg;
      mtnSunVis = mix(0.08, 1.0, vs.r);
      canyonAO  = vs.g;
    }
  }
  float shadVis = clamp(uCloudShadowStrength * 1.15, 0.0, 0.95);
  float cShad = (sun.y > 0.02 && mtnSunVis > 0.09 && shadVis > 0.005)
    ? roamerCloudShadow(treeCenter, sun, uCloudAltLow, uTime, uWindDir, uCloudScale, uCloudCover)
    : 0.0;
  vShadVis = vec2(mtnSunVis * (1.0 - cShad * shadVis), canyonAO);

  vAlpen = vec3(0.0);
  if (uSunsetFactor > 0.005 && treeCenter.y > 40.0) {
    float ridgeH = smoothstep(40.0, 300.0, treeCenter.y);
    vAlpen = mix(uSunColor, uSkyHorizonWarm, 0.55) * ridgeH * uSunsetFactor
      * (1.0 - uNightFactor * 0.92) * mtnSunVis * (1.0 - cShad * 0.7) * uAlpenglowAmp * 0.28;
  }

  float airD = max(camDist - 95.0, 0.0);
  float altThin = mix(1.0, 0.74, smoothstep(60.0, 460.0, treeCenter.y));
  float rayK = mix(0.00088, 0.00130, uSunsetFactor);
  float hazeT = clamp((1.0 - exp(-airD * rayK)) * altThin * smoothstep(95.0, 185.0, camDist), 0.0, 0.76);
  vec3 hazeLin = vec3(0.0);
  float hazeMix = 0.0;
  if (hazeT > 0.001) {
    vec2 dirH = normalize((-toCam).xz + vec2(1e-4));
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

  gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
}
`;
}

function buildIRLTreeFrag(cloudShadowChunk) {
    return /* glsl */ `
precision highp float;
#define texture2D texture

uniform sampler2D uAlbedoAtlas;
uniform sampler2D uNormalAoAtlas;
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
uniform vec3  uLeafDarken;
uniform float uLeafSat;
uniform float uBarkDarken;
uniform float uAlpenglowAmp;
uniform float uDebugMode;
uniform sampler2D uValleyShadowTex;
uniform vec4  uValleyShadowBounds;
uniform float uValleyShadowEnabled;

in vec2  vAtlasUv;
in vec2  vQuadUv;
flat in vec3  vBbRight;
flat in vec3  vBbFwd;
flat in vec3  vTint;
flat in float vFlipX;
flat in vec3  vViewDirW;
flat in vec2  vShadVis;
flat in vec3  vAlpen;
flat in vec4  vHaze;

out vec4 fragColor;

void main() {
  if (uDebugMode > 0.5) {
    float edgeX = step(0.97, abs(vQuadUv.x * 2.0 - 1.0));
    float edgeY = step(0.97, abs(vQuadUv.y * 2.0 - 1.0));
    float diag  = 1.0 - smoothstep(0.008, 0.022, abs(vQuadUv.x - vQuadUv.y));
    float wire  = max(max(edgeX, edgeY), diag * 0.55);
    if (wire > 0.25) {
      fragColor = vec4(vec3(0.22, 2.4, 1.8) * wire, 1.0);
      return;
    }
  }

  // Slight negative mip bias (-0.55) preserves crisp slender pine trunks & needle tips 400m up the mountain!
  vec4 albSample = texture(uAlbedoAtlas, vAtlasUv, -0.55);
  if (albSample.a < 0.26) discard;

  // Separate green/olive needles & leaves from reddish-brown/grey trunks so darkening leaves never crushes bark!
  float leafMask = clamp(
    smoothstep(-0.02, 0.08, albSample.g - albSample.r * 0.90) *
    smoothstep(0.005, 0.06, albSample.g - albSample.b),
    0.0, 1.0
  );
  // Desaturate bright grass-green & darken leaf reflectance to match deep Himalayan pine evergreen
  float leafLuma = dot(albSample.rgb, vec3(0.2126, 0.7152, 0.0722));
  vec3 desatLeaf = mix(vec3(leafLuma), albSample.rgb, uLeafSat);
  vec3 darkLeaf = desatLeaf * uLeafDarken;
  vec3 darkBark = albSample.rgb * uBarkDarken;
  vec3 albLin   = mix(darkBark, darkLeaf, leafMask) * vTint;

  vec4 nAo = texture(uNormalAoAtlas, vAtlasUv, -0.55);
  vec3 nCam = nAo.rgb * 2.0 - 1.0;
  nCam.x *= vFlipX;
  vec3 nDetail = normalize(vBbRight * nCam.x + vec3(0.0, nCam.y, 0.0) + vBbFwd * max(nCam.z, 0.14));
  // Macro 3D spherical crown normal gives crisp sunlit-side vs shaded-side volume across every tree
  vec2 cLocal = vec2((vQuadUv.x - 0.5) * 2.0, clamp((vQuadUv.y - 0.58) * 2.2, -1.0, 1.0));
  float cZ = sqrt(max(1.0 - min(dot(cLocal, cLocal), 0.92), 0.08));
  vec3 macroN = normalize(vBbRight * cLocal.x + vec3(0.0, cLocal.y * 0.82 + 0.22, 0.0) + vBbFwd * cZ);
  vec3 N = normalize(mix(nDetail, macroN, 0.38 * leafMask));
  float bakedAO = clamp(nAo.a, 0.22, 1.0);
  float aoDeep  = pow(bakedAO, 1.35);

  vec3 sun = normalize(uSunDir);
  vec3 V = vViewDirW;
  float sunUp = smoothstep(-0.04, 0.14, sun.y) * (1.0 - uNightFactor * 0.92);
  float directVis = vShadVis.x;
  float canyonAO = vShadVis.y;

  float crownAO = mix(0.68, 1.08, smoothstep(0.06, 0.86, vQuadUv.y))
                * mix(0.74, 1.0, smoothstep(0.0, 0.14, vQuadUv.y));

  float ndl = max(dot(N, sun), 0.0);
  float wrap = clamp((dot(N, sun) + 0.26) / 1.26, 0.0, 1.0);
  float directAO = (0.44 + 0.60 * aoDeep) * crownAO;
  vec3 direct = (albLin * (1.0 / 3.14159265)) * uSunLin * uSunIntensity * (ndl * 0.84 + wrap * 0.10) * sunUp * directVis * directAO;

  float bt = clamp(dot(V, -sun), 0.0, 1.0);
  float bt2 = bt * bt;
  float outerLeaf = leafMask * smoothstep(0.35, 0.92, bakedAO);
  vec3 sss = albLin * uSssColor * uSunLin * (0.03 + 0.48 * bt2 * bt2) * uSssStrength * outerLeaf * sunUp * directVis;

  float upF = clamp(N.y * 0.5 + 0.5, 0.0, 1.0);
  vec3 skyDome = (uSkyZenLin * 0.56 + uSkyHorizLin * 0.34) * (0.58 + uHemiIntensity * 0.62);
  vec3 groundLin = mix(vec3(0.16, 0.135, 0.092), vec3(0.22, 0.125, 0.058), uSunsetFactor);
  vec3 skyAmb = mix(groundLin, skyDome, upF) * (1.0 - uNightFactor * 0.86);
  vec3 ambient = max(albLin, vec3(0.006)) * skyAmb * mix(1.0, canyonAO, 0.72) * (0.45 + 0.55 * aoDeep) * crownAO;

  vec3 col = direct + sss + ambient + albLin * vAlpen;
  if (vHaze.a > 0.001) {
    col = mix(col, vHaze.rgb, vHaze.a);
  }

  fragColor = vec4(max(col, vec3(0.0)), 1.0);
}
`;
}

function parseAtlasMeta(rawJson, key) {
    const def = FALLBACK_META[key];
    const src = rawJson?.atlases?.[key] || rawJson?.[key] || null;
    if (!src) return def;
    const baseFrac = src.baseFrac ?? src.base_frac ?? def.baseFrac;
    const rawRows = src.rows || src.variants || src.species || null;
    if (!Array.isArray(rawRows) || rawRows.length < 4) return { baseFrac, rows: def.rows };
    const rows = rawRows.slice(0, 4).map((r, i) => ({
        orthoW: r.orthoW ?? r.ortho_w ?? r.width ?? r.w ?? def.rows[i].orthoW,
        orthoH: r.orthoH ?? r.ortho_h ?? r.height ?? r.h ?? def.rows[i].orthoH,
    }));
    return { baseFrac, rows };
}

export async function createKulluIRLForestSystem({
    parentGroup,
    cloudUniforms,
    valleyShadowUniforms,
    cloudShadowChunk,
    maxAnisotropy = 4,
}) {
    let metaRaw = null;
    try {
        const res = await fetch(`${IMPOSTOR_BASE}/kullu_irl_atlases_meta.json?v=${ATLAS_VER}`);
        if (res.ok) metaRaw = await res.json();
    } catch (err) {
        console.warn('[UltraIRL] Using fallback 4K atlas dimensions:', err);
    }

    const texLoader = new THREE.TextureLoader();
    const loadAtlasTex = (url, isSRGB) =>
        new Promise((resolve, reject) => {
            texLoader.load(
                url,
                (t) => {
                    t.flipY = false; // Row 0 = top [0..0.25] directly!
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

    // Load only 4K river broadleafs & wild bushes (pines now use img3 deodar_mature/spire -> saves ~32 MB VRAM!)
    const [blAlb, blNormAo] = await Promise.all([
        loadAtlasTex(`${IMPOSTOR_BASE}/river_broadleaf_4k_albedo.png?v=${ATLAS_VER}`, true),
        loadAtlasTex(`${IMPOSTOR_BASE}/river_broadleaf_4k_normal_ao.png?v=${ATLAS_VER}`, false),
    ]);

    const atlases = {
        river_broadleaf_4k: {
            albedoTex: blAlb,
            normalAoTex: blNormAo,
            meta: parseAtlasMeta(metaRaw, 'river_broadleaf_4k'),
            isConifer: false,
        },
    };

    // Base quad: X in [-0.5..+0.5], Y in [0..1] (anchored at ground base)
    const basePlane = new THREE.PlaneGeometry(1, 1);
    basePlane.translate(0, 0.5, 0);

    const sharedSunIntensity = { value: 2.2 };
    const sharedHemiIntensity = { value: 0.45 };
    const sharedDebugMode = { value: 0.0 };
    const vertSrc = buildIRLTreeVert(cloudShadowChunk);
    const fragSrc = buildIRLTreeFrag(cloudShadowChunk);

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

    // entries: [{ x, y, z, height, row (0..3), yaw, mirror (+1/-1), r, g, b, widthScale? }]
    function addTreeBatch(atlasKey, entries, options = {}) {
        const at = atlases[atlasKey];
        if (!at || !entries || entries.length === 0) return null;

        const count = entries.length;
        const posScale = new Float32Array(count * 4);
        const params = new Float32Array(count * 4);
        const tints = new Float32Array(count * 3);

        let minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9, minZ = 1e9, maxZ = -1e9;
        let maxSpan = 1.0;

        for (let i = 0; i < count; i++) {
            const e = entries[i];
            const rowIdx = Math.max(0, Math.min(3, Math.floor(e.row ?? 0)));
            const rMeta = at.meta.rows[rowIdx] || at.meta.rows[0];
            const h = e.height ?? rMeta.orthoH;
            const aspect = rMeta.orthoW / Math.max(rMeta.orthoH, 0.1);
            const w = h * aspect * (e.widthScale ?? 1.0);

            posScale[i * 4] = e.x;
            posScale[i * 4 + 1] = e.y;
            posScale[i * 4 + 2] = e.z;
            posScale[i * 4 + 3] = h;

            params[i * 4] = e.yaw ?? 0.0;
            params[i * 4 + 1] = rowIdx;
            params[i * 4 + 2] = w;
            params[i * 4 + 3] = e.mirror ?? 1.0;

            tints[i * 3] = e.r ?? 1.0;
            tints[i * 3 + 1] = e.g ?? 1.0;
            tints[i * 3 + 2] = e.b ?? 1.0;

            const cy = e.y + h * 0.5;
            if (e.x < minX) minX = e.x; if (e.x > maxX) maxX = e.x;
            if (cy < minY) minY = cy; if (cy > maxY) maxY = cy;
            if (e.z < minZ) minZ = e.z; if (e.z > maxZ) maxZ = e.z;
            const rad = Math.hypot(w * 0.5, h * 0.55);
            if (rad > maxSpan) maxSpan = rad;
        }

        const instGeo = new THREE.InstancedBufferGeometry();
        instGeo.index = basePlane.index;
        instGeo.attributes.position = basePlane.attributes.position;
        instGeo.setAttribute('aInstPosScale', new THREE.InstancedBufferAttribute(posScale, 4));
        instGeo.setAttribute('aInstParams', new THREE.InstancedBufferAttribute(params, 4));
        instGeo.setAttribute('aInstTint', new THREE.InstancedBufferAttribute(tints, 3));
        instGeo.instanceCount = count;
        instGeo.boundingSphere = new THREE.Sphere(
            new THREE.Vector3(0.5 * (minX + maxX), 0.5 * (minY + maxY), 0.5 * (minZ + maxZ)),
            0.5 * Math.hypot(maxX - minX, maxY - minY, maxZ - minZ) + maxSpan
        );

        const uniforms = {
            uAlbedoAtlas: { value: at.albedoTex },
            uNormalAoAtlas: { value: at.normalAoTex },
            uBaseFrac: { value: at.meta.baseFrac },
            uWindAmp: { value: options.windAmp ?? (at.isConifer ? 0.06 : 0.09) },
            uSunIntensity: sharedSunIntensity,
            uHemiIntensity: sharedHemiIntensity,
            uSssStrength: { value: options.sssStrength ?? 0.16 },
            uSssColor: { value: new THREE.Color(0x526336) },
            uLeafDarken: { value: new THREE.Vector3(0.20, 0.21, 0.22) },
            uLeafSat: { value: 0.56 },
            uBarkDarken: { value: 0.82 },
            uAlpenglowAmp: { value: options.alpenglow ?? 0.45 },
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
        mesh.name = options.name || `IRLForest_${atlasKey}`;
        mesh.frustumCulled = true;
        mesh.castShadow = false;
        mesh.receiveShadow = false;
        if (options.skipReflection) mesh.userData.skipReflection = true;
        parentGroup.add(mesh);
        createdMeshes.push(mesh);
        return mesh;
    }

    return {
        isIRL4K: true,
        atlases,
        addTreeBatch,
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
                if (mesh.name.includes('Mtn')) continue;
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
            for (const a of Object.values(atlases)) {
                a.albedoTex.dispose();
                a.normalAoTex.dispose();
            }
        },
    };
}