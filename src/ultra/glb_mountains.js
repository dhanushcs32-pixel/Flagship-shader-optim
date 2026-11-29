import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const MTN_BASE = './assets/models/mountains';
const PBR_BASE = './assets/textures/himalayan_pbr_textures_2k';
const MTN_VER = 'irl_v4';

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

function smooth01(e0, e1, x) {
    const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
    return t * t * (3 - 2 * t);
}

function eastMtnJoinX(z) {
    const nearBankX = riverCenterX(z) + riverHalfW(z);
    const bluffT = smooth01(-38.0, -96.0, z);
    return 56.0 + (Math.max(10.0, nearBankX + 8.0) - 56.0) * bluffT;
}

export function isOnMountainZone(x, z) {
    const farEdge = riverCenterX(z) - riverHalfW(z) - 8.5;
    if (x < farEdge && z >= -620.0 && z <= 720.0) return true;
    if (x <= -920.0 && z >= -900.0 && z <= 900.0) return true;
    if (x > eastMtnJoinX(z) && z >= -620.0 && z <= 720.0) return true;
    return false;
}

export async function loadMountainDEM() {
    const [metaRes, binRes] = await Promise.all([
        fetch(`${MTN_BASE}/mountains_dem_meta.json?v=${MTN_VER}`),
        fetch(`${MTN_BASE}/mountains_dem_256.bin?v=${MTN_VER}`),
    ]);
    if (!metaRes.ok || !binRes.ok) {
        throw new Error(`DEM fetch failed (meta=${metaRes.status}, bin=${binRes.status})`);
    }
    const meta = await metaRes.json();
    const buf = await binRes.arrayBuffer();
    const heights = new Float32Array(buf);

    const b = meta.bounds || meta;
    const cols = meta.width ?? meta.cols ?? meta.nx ?? meta.size ?? Math.round(Math.sqrt(heights.length));
    const rows = meta.height ?? meta.rows ?? meta.nz ?? meta.size ?? cols;
    const minX = b.minX ?? b.min_x ?? -2200.0;
    const maxX = b.maxX ?? b.max_x ?? 960.0;
    const minZ = b.minZ ?? b.min_z ?? -900.0;
    const maxZ = b.maxZ ?? b.max_z ?? 900.0;
    const invSpanX = 1.0 / Math.max(maxX - minX, 1e-4);
    const invSpanZ = 1.0 / Math.max(maxZ - minZ, 1e-4);

    function sampleDEM(x, z) {
        const u = Math.max(0, Math.min(1, (x - minX) * invSpanX));
        const v = Math.max(0, Math.min(1, (z - minZ) * invSpanZ));
        const fx = u * (cols - 1);
        const fz = v * (rows - 1);
        const ix = Math.min(cols - 2, Math.floor(fx));
        const iz = Math.min(rows - 2, Math.floor(fz));
        const tx = fx - ix;
        const tz = fz - iz;
        const i00 = iz * cols + ix;
        const h0 = heights[i00] * (1 - tx) + heights[i00 + 1] * tx;
        const h1 = heights[i00 + cols] * (1 - tx) + heights[i00 + cols + 1] * tx;
        return h0 * (1 - tz) + h1 * tz;
    }

    return { meta, cols, rows, sampleDEM };
}

export function reseatForestMeshesOnDEM(instMeshes, sampleDEM) {
    if (!instMeshes || !sampleDEM) return 0;
    const tmpMat = new THREE.Matrix4();
    let moved = 0;

    for (const inst of instMeshes) {
        if (!inst || !inst.isInstancedMesh || inst.count <= 0) continue;
        let touched = false;
        for (let i = 0; i < inst.count; i++) {
            inst.getMatrixAt(i, tmpMat);
            const x = tmpMat.elements[12];
            const z = tmpMat.elements[14];
            if (!isOnMountainZone(x, z)) continue;
            const demY = sampleDEM(x, z);
            if (Number.isFinite(demY) && demY > 0.5) {
                tmpMat.elements[13] = demY - 0.55;
                inst.setMatrixAt(i, tmpMat);
                touched = true;
                moved++;
            }
        }
        if (touched) inst.instanceMatrix.needsUpdate = true;
    }
    return moved;
}

// Fast CPU sampler of a loaded 2K splatmap (downsampled once to 256x256 in < 2ms) so pines lock 1:1 to baked belts!
function makeSplatSampler(tex, xMin, xMax, zMin, zMax) {
    if (!tex?.image || typeof document === 'undefined') return null;
    const S = 256;
    const canvas = document.createElement('canvas');
    canvas.width = S;
    canvas.height = S;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(tex.image, 0, 0, S, S);
    const data = ctx.getImageData(0, 0, S, S).data;
    const invX = 1.0 / (xMax - xMin);
    const invZ = 1.0 / (zMax - zMin);
    return (wx, wz) => {
        const u = Math.max(0, Math.min(0.999, (wx - xMin) * invX));
        const v = Math.max(0, Math.min(0.999, (wz - zMin) * invZ));
        const px = Math.floor(u * S);
        const py = Math.floor(v * S);
        const o = (py * S + px) * 4;
        return {
            tanEarth: data[o] / 255,
            pineMask: data[o + 1] / 255,
            ao: data[o + 2] / 255,
            scree: data[o + 3] / 255,
        };
    };
}

// Scatters ~3,800 img3 Himalayan Deodar Pines across the broad Nagwain slopes & skyline + dark lower-bank bushes
function populateIRLNagwainHillsideForest(forestSys, dem, splatSamplers) {
    const octa = forestSys?.octa || null;
    const irl = forestSys?.irl || null;
    if (!octa || !dem?.sampleDEM) return 0;

    const matureH = octa.speciesData.deodar_mature?.meta?.height || 14.0;
    const spireH = octa.speciesData.deodar_spire?.meta?.height || 15.5;
    const westMature = [], westSpire = [];
    const eastMature = [], eastSpire = [];
    const westLowerBroadleafs = [];

    let seed = 884213;
    const rand = () => {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        return seed / 4294967296;
    };

    const eps = 10.0;
    const scatterSide = (isWest, pineTarget, outMature, outSpire, outBroadleafs, xMin, xMax, zMin, zMax, sampler) => {
        let placed = 0;
        let attempts = 0;
        while (placed < pineTarget && attempts < pineTarget * 14) {
            attempts++;
            const wx = xMin + rand() * (xMax - xMin);
            const wz = zMin + rand() * (zMax - zMin);

            const riverEdge = isWest
                ? (riverCenterX(wz) - riverHalfW(wz) - 10.0)
                : (eastMtnJoinX(wz) + 10.0);
            if (isWest ? (wx > riverEdge) : (wx < riverEdge)) continue;

            const h = dem.sampleDEM(wx, wz);
            if (h < 10.0 || h > 390.0) continue;

            const hL = dem.sampleDEM(wx - eps, wz);
            const hR = dem.sampleDEM(wx + eps, wz);
            const hD = dem.sampleDEM(wx, wz - eps);
            const hU = dem.sampleDEM(wx, wz + eps);
            const slope = Math.hypot((hR - hL) / (2 * eps), (hU - hD) / (2 * eps));
            if (slope > 1.05) continue;

            const sp = sampler ? sampler(wx, wz) : { pineMask: 0.75, scree: 0.0, tanEarth: 0.7 };
            // Keep grey scree slides cleanly open just like IRL Nagwain!
            if (sp.scree > 0.42) continue;

            const curv = 0.25 * (hL + hR + hD + hU) - h; // negative on convex skyline ridges
            const isSkyline = h > 210.0 && curv < -0.18;
            const beltProb = isSkyline
                ? Math.max(0.32, sp.pineMask)
                : Math.min(1.0, sp.pineMask * 1.15 + (h < 190.0 ? 0.14 : 0.0));
            if (rand() > beltProb) continue;

            const altT = smooth01(40.0, 340.0, h);
            const treeH = (15.5 + rand() * 8.5) * (1.0 - altT * 0.26);
            const isMature = rand() < 0.82; // 82% full dark img3 Deodar pine + 18% tall spire
            const lum = 0.56 + rand() * 0.26;
            const entry = {
                x: wx,
                y: h - 1.85,
                z: wz,
                scale: treeH / (isMature ? matureH : spireH),
                yaw: rand() * Math.PI * 2,
                r: lum * (0.64 + rand() * 0.10),
                g: lum * (0.78 + rand() * 0.10),
                b: lum * (0.66 + rand() * 0.10),
            };
            if (isMature) outMature.push(entry);
            else outSpire.push(entry);
            placed++;
        }

        // Minority dark evergreen broadleafs & wild bushes tucked along the lower rocky river edge (h = 1..28m)
        if (outBroadleafs && irl) {
            let bPlaced = 0;
            let bAttempts = 0;
            while (bPlaced < 180 && bAttempts < 2800) {
                bAttempts++;
                const wz = -220.0 + rand() * 520.0;
                const bankEdge = riverCenterX(wz) - riverHalfW(wz) - 6.0;
                const wx = bankEdge - 8.5 - Math.pow(rand(), 1.35) * 62.0;
                const h = dem.sampleDEM(wx, wz);
                if (h < 2.2 || h > 28.0) continue;
                const isBush = rand() < 0.62 || h < 7.0;
                const row = isBush ? 3 : Math.floor(rand() * 3);
                const lum = 0.62 + rand() * 0.24;
                const warm = rand();
                outBroadleafs.push({
                    x: wx,
                    y: h - (isBush ? 0.10 : 0.75),
                    z: wz,
                    height: isBush ? (4.0 + rand() * 2.8) : (10.5 + rand() * 6.5),
                    widthScale: isBush ? (1.05 + rand() * 0.45) : (0.92 + rand() * 0.28),
                    row,
                    yaw: rand() * Math.PI * 2,
                    mirror: rand() < 0.5 ? -1.0 : 1.0,
                    r: lum * (0.92 + warm * 0.14),
                    g: lum * (0.98 + warm * 0.04),
                    b: lum * (0.88 - warm * 0.08),
                });
                bPlaced++;
            }
        }
    };

    scatterSide(true,  2650, westMature, westSpire, westLowerBroadleafs, -1040, -64, -340, 500, splatSamplers.west);
    scatterSide(false, 1150, eastMature, eastSpire, null,                   60, 820, -140, 480, splatSamplers.east);

    if (westMature.length > 0) {
        octa.addSpeciesBatch('deodar_mature', westMature, {
            name: 'OctaMtn_West_deodar_mature',
            skipReflection: true,
            alpenglow: 0.56,
        });
    }
    if (westSpire.length > 0) {
        octa.addSpeciesBatch('deodar_spire', westSpire, {
            name: 'OctaMtn_West_deodar_spire',
            skipReflection: true,
            alpenglow: 0.56,
        });
    }
    if (eastMature.length > 0) {
        octa.addSpeciesBatch('deodar_mature', eastMature, {
            name: 'OctaMtn_East_deodar_mature',
            skipReflection: true,
            alpenglow: 0.52,
        });
    }
    if (eastSpire.length > 0) {
        octa.addSpeciesBatch('deodar_spire', eastSpire, {
            name: 'OctaMtn_East_deodar_spire',
            skipReflection: true,
            alpenglow: 0.52,
        });
    }
    if (irl && westLowerBroadleafs.length > 0) {
        irl.addTreeBatch('river_broadleaf_4k', westLowerBroadleafs, {
            name: 'MtnIRLFoothill_Broadleaf',
            skipReflection: false,
            alpenglow: 0.42,
        });
    }
    return westMature.length + westSpire.length + eastMature.length + eastSpire.length + westLowerBroadleafs.length;
}

function loadLinearMap(url, maxAnisotropy = 4, repeat = false) {
    return new Promise((resolve) => {
        new THREE.TextureLoader().load(
            url,
            (tex) => {
                tex.flipY = repeat ? true : false;
                tex.wrapS = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
                tex.wrapT = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
                tex.generateMipmaps = true;
                tex.minFilter = THREE.LinearMipmapLinearFilter;
                tex.magFilter = THREE.LinearFilter;
                tex.anisotropy = Math.min(4, maxAnisotropy);
                tex.colorSpace = THREE.NoColorSpace;
                tex.needsUpdate = true;
                resolve(tex);
            },
            undefined,
            () => resolve(null)
        );
    });
}

function loadSRGBRepeatMap(url, maxAnisotropy = 4) {
    return new Promise((resolve) => {
        new THREE.TextureLoader().load(
            url,
            (tex) => {
                tex.flipY = true;
                tex.wrapS = THREE.RepeatWrapping;
                tex.wrapT = THREE.RepeatWrapping;
                tex.generateMipmaps = true;
                tex.minFilter = THREE.LinearMipmapLinearFilter;
                tex.magFilter = THREE.LinearFilter;
                tex.anisotropy = Math.min(4, maxAnisotropy);
                tex.colorSpace = THREE.SRGBColorSpace;
                tex.needsUpdate = true;
                resolve(tex);
            },
            undefined,
            () => resolve(null)
        );
    });
}

// Authentic IRL Nagwain Hillside Shader: warm dry tan pine-needle earth + muted olive-khaki summit + pale grey scree
function injectNagwainIRLShader(mat, { geoNormTex, splatTex, detailTex, isBackdrop = false }) {
    if (!geoNormTex || !splatTex || !detailTex?.cliffAlb) return;
    const prevCompile = mat.onBeforeCompile;
    const prevKey = mat.customProgramCacheKey;
    mat.customProgramCacheKey = () => `${prevKey ? prevKey() : ''}-nagwain-irl-v4-${isBackdrop ? 'bg' : 'fg'}`;
    mat.onBeforeCompile = (shader, renderer) => {
        if (prevCompile) prevCompile(shader, renderer);
        shader.uniforms.uEroGeoNorm = { value: geoNormTex };
        shader.uniforms.uEroSplat = { value: splatTex };
        shader.uniforms.uEroCliffAlb = { value: detailTex.cliffAlb };
        shader.uniforms.uEroCliffNorm = { value: detailTex.cliffNorm || detailTex.cliffAlb };
        shader.uniforms.uEroDuffAlb = { value: detailTex.duffAlb || detailTex.cliffAlb };
        shader.uniforms.uEroIsBackdrop = { value: isBackdrop ? 1.0 : 0.0 };

        shader.vertexShader = shader.vertexShader
            .replace(
                '#include <common>',
                `#include <common>
                 varying vec3 vEroWPos;
                 varying vec2 vEroUv;`
            )
            .replace(
                '#include <begin_vertex>',
                `#include <begin_vertex>
                 ${isBackdrop ? '' : 'transformed.y -= (1.0 - smoothstep(0.05, 1.80, transformed.y)) * 4.5;'}`
            )
            .replace(
                '#include <worldpos_vertex>',
                `#include <worldpos_vertex>
                 vEroWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
                 vEroUv = uv;`
            );

        shader.fragmentShader = shader.fragmentShader
            .replace(
                '#include <common>',
                `#include <common>
                 varying vec3 vEroWPos;
                 varying vec2 vEroUv;
                 uniform sampler2D uEroGeoNorm;
                 uniform sampler2D uEroSplat;
                 uniform sampler2D uEroCliffAlb;
                 uniform sampler2D uEroCliffNorm;
                 uniform sampler2D uEroDuffAlb;
                 uniform float uEroIsBackdrop;`
            )
            .replace(
                '#include <lights_physical_fragment>',
                `{
                   vec3 geoN  = normalize(texture2D(uEroGeoNorm, vEroUv).rgb * 2.0 - 1.0);
                   vec4 splat = texture2D(uEroSplat, vEroUv);
                   float tanEarthM = splat.r; // warm dry tan pine-needle soil & sandy cuts
                   float pineZoneM = splat.g; // sweeping mid-slope Chir Pine belt
                   float cavAO     = splat.b; // soft geological fold AO
                   float screeM    = splat.a; // pale grey scree slides & exposed rock

                   float mY = vEroWPos.y;
                   float slope = 1.0 - clamp(geoN.y, 0.0, 1.0);

                   // Skip 4 sub-pixel detail fetches on distant Pir Panjal backdrop (900m-2.2km away)
                   vec2 uvRockLo = vec2(vEroWPos.z * 0.012 + vEroWPos.x * 0.008, mY * 0.016);
                   ${isBackdrop ? `
                   vec3 rockAlb  = texture2D(uEroCliffAlb, uvRockLo).rgb;
                   vec3 duffAlb  = rockAlb;
                   vec2 rnLo     = vec2(0.0);
                   vec2 rnHi     = vec2(0.0);` : `
                   vec2 uvRockHi = vec2(vEroWPos.z * 0.048 - vEroWPos.x * 0.036, mY * 0.056);
                   vec2 uvFloor  = vEroWPos.xz * 0.055;
                   vec3 rockAlb  = texture2D(uEroCliffAlb, uvRockLo).rgb * 0.56 + texture2D(uEroCliffAlb, uvRockHi).rgb * 0.44;
                   vec3 duffAlb  = texture2D(uEroDuffAlb, uvFloor).rgb;
                   vec2 rnLo     = texture2D(uEroCliffNorm, uvRockLo).rg * 2.0 - 1.0;
                   vec2 rnHi     = texture2D(uEroCliffNorm, uvRockHi).rg * 2.0 - 1.0;` }

                   float rLuma = dot(rockAlb, vec3(0.299, 0.587, 0.114));
                   float dLuma = dot(duffAlb, vec3(0.299, 0.587, 0.114));

                   // IRL Nagwain palette (matched directly to your 121709 & 121732 photos!)
                   // 1) Upper hillside: muted olive-khaki mountain grass speckled with dark alpine scrub pockets
                   float scrubSpeck = smoothstep(0.08, 0.22, rLuma);
                   vec3 upperOlive  = mix(vec3(0.095, 0.115, 0.062), vec3(0.185, 0.185, 0.105), scrubSpeck) * (0.85 + 0.30 * dLuma);

                   // 2) Warm dry tan/ochre pine-needle earth & pale sandy soil peeking clearly under Chir Pine trunks!
                   vec3 tanPineFloor = mix(vec3(dLuma), duffAlb, 0.52) * vec3(0.66, 0.54, 0.36) * (0.82 + 0.34 * rLuma);

                   // 3) Lush mixed grassy-earth lower bank right above the Beas River
                   vec3 lowerBank    = mix(vec3(0.14, 0.17, 0.085), tanPineFloor * 0.92, smoothstep(0.07, 0.18, rLuma));

                   // 4) Pale weathered grey Himalayan rock & scree chutes
                   vec3 greyScree    = rockAlb * vec3(0.76, 0.75, 0.73) * (0.86 + 0.28 * rLuma);

                   float lowerBand = 1.0 - smoothstep(10.0, 52.0, mY);
                   float tanMix    = clamp(tanEarthM * 0.85 + pineZoneM * 0.38, 0.0, 1.0);
                   float rockMix   = clamp(max(screeM * 0.92, smoothstep(0.26, 0.46, slope) * 0.78), 0.0, 1.0);

                   vec3 surfCol = mix(upperOlive, tanPineFloor, tanMix * (1.0 - uEroIsBackdrop * 0.70));
                   surfCol = mix(surfCol, lowerBank, lowerBand * 0.72);
                   surfCol = mix(surfCol, greyScree, rockMix * 0.86);

                   // Grounded canopy shadow under dense Chir Pine belts so darker crowns anchor naturally to tan earth
                   surfCol *= mix(1.0, 0.62, pineZoneM * 0.72);

                   float aoShade = mix(0.56, 1.12, clamp(cavAO, 0.0, 1.0));
                   diffuseColor.rgb = surfCol * aoShade;

                   float microAmp = 0.26 + 0.44 * rockMix;
                   vec3 nPert = vec3(rnLo.x * 0.60 + rnHi.x * 0.45, 0.0, rnLo.y * 0.60 - rnHi.y * 0.45) * microAmp;
                   vec3 finalWN = normalize(geoN + nPert);
                   normal = normalize((viewMatrix * vec4(finalWN, 0.0)).xyz);
                   roughnessFactor = clamp(mix(0.95, 0.86, rockMix), 0.85, 0.98);
                 }
                 #include <lights_physical_fragment>`
            );
    };
    mat.needsUpdate = true;
}

export async function upgradeMountainsWithGLBs({
    valleyGroup,
    oldMountainMeshes = [],
    patchMaterial,
    maxAnisotropy = 4,
    octaSystem = null,
}) {
    if (!valleyGroup) return { loaded: 0, dem: null };
    const loader = new GLTFLoader();

    const specs = [
        {
            key: 'west',
            name: 'WestKulluMassifGLB',
            url: `${MTN_BASE}/west_kullu_massif.glb?v=${MTN_VER}`,
            geoNormUrl: `${MTN_BASE}/west_normal_2k.png?v=${MTN_VER}`,
            splatUrl: `${MTN_BASE}/west_splatmap_2k.png?v=${MTN_VER}`,
            bounds: [-1120, -48, -620, 720],
            oldIdx: 0,
            aerial: { startDist: 115.0, endDist: 1450.0, alpenglow: 0.92 },
            yOffset: -0.35,
            isBackdrop: false,
        },
        {
            key: 'east',
            name: 'EastKulluMassifGLB',
            url: `${MTN_BASE}/east_kullu_massif.glb?v=${MTN_VER}`,
            geoNormUrl: `${MTN_BASE}/east_normal_2k.png?v=${MTN_VER}`,
            splatUrl: `${MTN_BASE}/east_splatmap_2k.png?v=${MTN_VER}`,
            bounds: [8, 960, -620, 720],
            oldIdx: 1,
            aerial: { startDist: 110.0, endDist: 1450.0, alpenglow: 0.88 },
            yOffset: -0.30,
            isBackdrop: false,
        },
        {
            key: 'backdrop',
            name: 'PirPanjalBackdropGLB',
            url: `${MTN_BASE}/pir_panjal_backdrop.glb?v=${MTN_VER}`,
            geoNormUrl: `${MTN_BASE}/pir_panjal_normal_2k.png?v=${MTN_VER}`,
            splatUrl: `${MTN_BASE}/pir_panjal_splatmap_2k.png?v=${MTN_VER}`,
            bounds: [-2200, -920, -900, 900],
            oldIdx: 2,
            aerial: { startDist: 320.0, endDist: 2600.0, alpenglow: 1.18 },
            yOffset: 0.0,
            isBackdrop: true,
        },
    ];

    const [cliffAlb, cliffNorm, duffAlb] = await Promise.all([
        loadSRGBRepeatMap(`${PBR_BASE}/tier3_01_cliff_rock_uMtnDetailTex/albedo.jpg`, maxAnisotropy),
        loadLinearMap(`${PBR_BASE}/tier3_01_cliff_rock_uMtnDetailTex/normal.jpg`, maxAnisotropy, true),
        loadSRGBRepeatMap(`${PBR_BASE}/tier1_04_autumn_ground_texAutumnGround/albedo.jpg`, maxAnisotropy),
    ]);
    const detailTex = { cliffAlb, cliffNorm, duffAlb };

    let loaded = 0;
    const loadedRoots = [];
    const splatSamplers = {};

    const glbPromise = Promise.all(
        specs.map(async (spec) => {
            try {
                const [gltf, geoNormTex, splatTex] = await Promise.all([
                    loader.loadAsync(spec.url),
                    loadLinearMap(spec.geoNormUrl, maxAnisotropy, false),
                    loadLinearMap(spec.splatUrl, maxAnisotropy, false),
                ]);
                if (splatTex && (spec.key === 'west' || spec.key === 'east')) {
                    const [x0, x1, z0, z1] = spec.bounds;
                    splatSamplers[spec.key] = makeSplatSampler(splatTex, x0, x1, z0, z1);
                }

                const root = gltf.scene;
                root.name = spec.name;
                root.position.set(0, spec.yOffset, 0);

                root.traverse((obj) => {
                    if (!obj.isMesh) return;
                    obj.castShadow = false;
                    obj.receiveShadow = false;
                    if (obj.geometry && !obj.geometry.boundingSphere) obj.geometry.computeBoundingSphere();
                    obj.frustumCulled = true;

                    const mat = new THREE.MeshStandardMaterial({
                        color: new THREE.Color(0xffffff),
                        roughness: 0.92,
                        metalness: 0.0,
                        fog: false,
                    });
                    mat.envMapIntensity = 0.28;
                    mat.userData.roamerAerial = spec.aerial;
                    if (patchMaterial) patchMaterial(mat);
                    injectNagwainIRLShader(mat, {
                        geoNormTex,
                        splatTex,
                        detailTex,
                        isBackdrop: spec.isBackdrop,
                    });
                    obj.material = mat;
                });

                valleyGroup.add(root);
                loadedRoots.push(root);

                const oldMesh = oldMountainMeshes[spec.oldIdx];
                if (oldMesh) {
                    oldMesh.visible = false;
                    oldMesh.geometry?.dispose();
                    if (Array.isArray(oldMesh.material)) oldMesh.material.forEach((m) => m?.dispose());
                    else oldMesh.material?.dispose();
                }
                loaded++;
            } catch (err) {
                console.warn(`[UltraMtn] Could not load ${spec.url}:`, err);
            }
        })
    );

    const demPromise = loadMountainDEM().catch((err) => {
        console.warn('[UltraMtn] DEM unavailable, keeping procedural valley shadow DEM:', err);
        return null;
    });

    const [, dem] = await Promise.all([glbPromise, demPromise]);
    if (octaSystem?.octa && dem?.sampleDEM) {
        const treeCount = populateIRLNagwainHillsideForest(octaSystem, dem, splatSamplers);
        console.info(
            `[UltraMtn] Nagwain Pine Forest active: ${loaded}/3 broad massifs + ${treeCount} dark Deodar Pines & dark riverbank bushes (${treeCount * 2} tris!).`
        );
    }
    return { loaded, dem, roots: loadedRoots };
}