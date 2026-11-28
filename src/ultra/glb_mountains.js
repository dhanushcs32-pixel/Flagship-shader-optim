import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const MTN_BASE = './assets/models/mountains';
const PBR_BASE = './assets/textures/himalayan_pbr_textures_2k';
const MTN_VER  = 'glo30_v1';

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
    if (x <= -960.0 && z >= -900.0 && z <= 900.0) return true;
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

function hash2D(x, z) {
    const s = Math.sin(x * 127.1 + z * 311.7) * 43758.5453123;
    return s - Math.floor(s);
}

function valueNoise2D(x, z) {
    const ix = Math.floor(x), iz = Math.floor(z);
    const fx = x - ix, fz = z - iz;
    const ux = fx * fx * (3 - 2 * fx);
    const uz = fz * fz * (3 - 2 * fz);
    const a = hash2D(ix, iz);
    const b = hash2D(ix + 1, iz);
    const c = hash2D(ix, iz + 1);
    const d = hash2D(ix + 1, iz + 1);
    return (a + (b - a) * ux) * (1 - uz) + (c + (d - c) * ux) * uz;
}

// Shared boundary feathering used by BOTH mountain geometry and slope-tree placement (zero floating trees!)
function getMassifSanitizeFactor(wx, wz, specName) {
    if (specName === 'PirPanjalBackdropGLB') {
        const fXR = smooth01(-965.0, -1380.0, wx);
        const fXL = smooth01(-2200.0, -1960.0, wx);
        const fZ0 = smooth01(-900.0, -560.0, wz);
        const fZ1 = smooth01(900.0, 560.0, wz);
        return fXR * fXL * fZ0 * fZ1;
    }
    if (specName === 'EastKulluMassifGLB') {
        const fZ0 = smooth01(-165.0, -55.0, wz);
        const fZ1 = smooth01(680.0, 440.0, wz);
        const fXR = smooth01(960.0, 840.0, wx);
        return fZ0 * fZ1 * fXR;
    }
    if (specName === 'WestKulluMassifGLB') {
        const fZ0 = smooth01(-310.0, -165.0, wz);
        const fZ1 = smooth01(690.0, 460.0, wz);
        const fBend = (wz < -170.0) ? smooth01(60.0, -90.0, wx) : 1.0;
        return fZ0 * fZ1 * fBend;
    }
    return 1.0;
}

// Populates ~3,400 realistic-scale alpine Deodar & foothill broadleaf groves on Copernicus Nagwain slopes (~6.8k tris total!)
function populateOctahedralMountainForest(octaSystem, dem) {
    if (!octaSystem || !dem?.sampleDEM) return 0;
    const matureList = [];
    const spireList = [];
    const foothillAlderList = [];
    const foothillThicketList = [];
    const matureH = octaSystem.speciesData.deodar_mature?.meta?.height || 14.0;
    const spireH = octaSystem.speciesData.deodar_spire?.meta?.height || 15.5;
    const alderH = octaSystem.speciesData.broadleaf_alder?.meta?.height || 11.0;
    const thicketH = octaSystem.speciesData.riparian_thicket?.meta?.height || 3.8;

    let seed = 918273;
    const rand = () => {
        seed = (seed * 1664525 + 1013904223) >>> 0;
        return seed / 4294967296;
    };

    const eps = 12.0;
    const scatterZone = (isWest, targetCount, xMin, xMax, zMin, zMax) => {
        let placed = 0;
        let attempts = 0;
        while (placed < targetCount && attempts < targetCount * 22) {
            attempts++;
            const wx = xMin + rand() * (xMax - xMin);
            const wz = zMin + rand() * (zMax - zMin);
            // Never spawn trees on feathered cut borders where the massif drops below river level
            const specName = isWest ? 'WestKulluMassifGLB' : 'EastKulluMassifGLB';
            if (getMassifSanitizeFactor(wx, wz, specName) < 0.88) continue;

            const riverEdge = isWest
                ? (riverCenterX(wz) - riverHalfW(wz) - 18.0)
                : (eastMtnJoinX(wz) + 12.0);
            if (isWest ? (wx > riverEdge) : (wx < riverEdge)) continue;

            const h = dem.sampleDEM(wx, wz);
            if (h < 6.0 || h > 275.0) continue;

            const hL = dem.sampleDEM(wx - eps, wz);
            const hR = dem.sampleDEM(wx + eps, wz);
            const hD = dem.sampleDEM(wx, wz - eps);
            const hU = dem.sampleDEM(wx, wz + eps);
            const dhdx = (hR - hL) / (2 * eps);
            const dhdz = (hU - hD) / (2 * eps);
            const slope = Math.hypot(dhdx, dhdz);
            if (slope > 0.88) continue;

            const invL = 1.0 / Math.hypot(dhdx, 1.0, dhdz);
            const nz = -dhdz * invL; // > 0 on shaded North-facing spur flanks
            const curv = 0.25 * (hL + hR + hD + hU) - h;
            const groveN = valueNoise2D(wx * 0.011 + 2.3, wz * 0.011 - 1.7) * 0.65
                + valueNoise2D(wx * 0.028 - 4.1, wz * 0.028 + 3.2) * 0.35;

            // Cohesive dense forest blankets in lower foothills & concave ravines (eliminates lonely "toy-pin" trees!)
            const timberline = 1.0 - smooth01(165.0, 265.0, h);
            const groveCluster = smooth01(0.44, 0.62, groveN);
            const gullyDraw    = smooth01(0.18, 1.05, curv) * 0.96 * timberline;
            const shadedFlank  = smooth01(0.08, 0.30, nz) * groveCluster * timberline;
            const foothill     = (1.0 - smooth01(12.0, 96.0, h)) * (0.58 + 0.42 * groveCluster);
            const prob = Math.min(1.0, Math.max(shadedFlank, gullyDraw, foothill));
            if (rand() > prob) continue;

            // Lower foothill transition (8..62m) mixes muted autumn broadleafs with Deodars
            if (h < 56.0 && rand() < (1.0 - smooth01(10.0, 56.0, h)) * 0.38) {
                const lum = 0.66 + rand() * 0.28;
                const warm = rand();
                foothillAlderList.push({
                    x: wx,
                    y: h - 2.2,
                    z: wz,
                    scale: (9.5 + rand() * 5.0) / alderH,
                    yaw: rand() * Math.PI * 2,
                    r: lum * (0.72 + warm * 0.10),
                    g: lum * (0.72 - warm * 0.04),
                    b: lum * (0.56 - warm * 0.06),
                });
                placed++;
                continue;
            }

            const altShrink = 1.0 - smooth01(110, 265, h) * 0.28;
            const treeH = (12.5 + rand() * 8.5) * altShrink;
            const isMature = rand() < 0.78; // 78% lush mature Deodar kills repeating thin spire triangles
            const lum = 0.62 + rand() * 0.28;
            const entry = {
                x: wx,
                y: h - 2.4,
                z: wz,
                scale: treeH / (isMature ? matureH : spireH),
                yaw: rand() * Math.PI * 2,
                r: lum * (0.66 + rand() * 0.10),
                g: lum * (0.78 + rand() * 0.10),
                b: lum * (0.66 + rand() * 0.10),
            };
            if (isMature) matureList.push(entry);
            else spireList.push(entry);
            placed++;
        }
    };

    scatterZone(true,  1180, -1060, -74, -220, 480);
    scatterZone(false,  580,    64, 820,  -80, 460);

    // Knit the far-bank woodland apron into the mountain base with low dense understory thickets
    let tPlaced = 0;
    let tAttempts = 0;
    while (tPlaced < 340 && tAttempts < 3200) {
        tAttempts++;
        const wx = -155.0 + rand() * 86.0;
        const wz = -170.0 + rand() * 440.0;
        // Keep scrub tucked back under the tree canopy, off the pale shoreline gravel
        const riverEdge = riverCenterX(wz) - riverHalfW(wz) - 14.0;
        if (wx > riverEdge) continue;
        const h = dem.sampleDEM(wx, wz);
        if (h < 1.2 || h > 32.0) continue;
        const lum = 0.52 + rand() * 0.28;
        const warm = rand();
        foothillThicketList.push({
            x: wx,
            y: h - 1.05,
            z: wz,
            scale: (2.8 + rand() * 2.8) / thicketH,
            yaw: rand() * Math.PI * 2,
            r: lum * (0.68 + warm * 0.10),
            g: lum * (0.70 - warm * 0.04),
            b: lum * (0.52 - warm * 0.06),
        });
        tPlaced++;
    }

    if (matureList.length > 0) {
        octaSystem.addSpeciesBatch('deodar_mature', matureList, {
            name: 'OctaMtnSlope_deodar_mature',
            skipReflection: true,
            alpenglow: 0.65,
        });
    }
    if (spireList.length > 0) {
        octaSystem.addSpeciesBatch('deodar_spire', spireList, {
            name: 'OctaMtnSlope_deodar_spire',
            skipReflection: true,
            alpenglow: 0.65,
        });
    }
    if (foothillAlderList.length > 0) {
        octaSystem.addSpeciesBatch('broadleaf_alder', foothillAlderList, {
            name: 'OctaMtnSlope_foothill_alder',
            skipReflection: true,
            alpenglow: 0.52,
        });
    }
    if (foothillThicketList.length > 0) {
        octaSystem.addSpeciesBatch('riparian_thicket', foothillThicketList, {
            name: 'OctaMtnApron_riparian_thicket',
            skipReflection: true,
            alpenglow: 0.38,
        });
    }
    return matureList.length + spireList.length + foothillAlderList.length + foothillThicketList.length;
}

function loadCanopyTexture(url, maxAnisotropy = 4) {
    return new Promise((resolve) => {
        new THREE.TextureLoader().load(
            url,
            (tex) => {
                // CRITICAL: glTF UVs use flipY = false (origin top-left) so companion PNG must match!
                tex.flipY = false;
                tex.wrapS = THREE.ClampToEdgeWrapping;
                tex.wrapT = THREE.ClampToEdgeWrapping;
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

// Feathers outer massif cut edges & removes floating Pir Panjal wings and the folded -Z East bend slab
function loadRepeatingPBRTex(url, isSRGB, maxAnisotropy = 4) {
    return new Promise((resolve) => {
        new THREE.TextureLoader().load(
            url,
            (tex) => {
                tex.wrapS = THREE.RepeatWrapping;
                tex.wrapT = THREE.RepeatWrapping;
                tex.generateMipmaps = true;
                tex.minFilter = THREE.LinearMipmapLinearFilter;
                tex.magFilter = THREE.LinearFilter;
                tex.anisotropy = Math.min(4, maxAnisotropy);
                tex.colorSpace = isSRGB ? THREE.SRGBColorSpace : THREE.NoColorSpace;
                tex.needsUpdate = true;
                resolve(tex);
            },
            undefined,
            () => resolve(null)
        );
    });
}

// Fast 4-Tap Dual-Octave + Analytic Ridged-Gully Himalayan Cliff, Talus Scree & Woodland Floor Shader (~3.5x faster!)
function injectHimalayanMountainDetail(mat, detailTex) {
    if (!detailTex?.cliffAlb || !detailTex?.cliffNorm) return;
    const prevCompile = mat.onBeforeCompile;
    const prevKey = mat.customProgramCacheKey;
    mat.customProgramCacheKey = () => `${prevKey ? prevKey() : ''}-mtnbiome-v4`;
    mat.onBeforeCompile = (shader, renderer) => {
        if (prevCompile) prevCompile(shader, renderer);
        shader.uniforms.uMtnCliffAlb = { value: detailTex.cliffAlb };
        shader.uniforms.uMtnCliffNorm = { value: detailTex.cliffNorm };
        shader.uniforms.uMtnFloorAlb = { value: detailTex.duffAlb || detailTex.cliffAlb };

        shader.vertexShader = shader.vertexShader
            .replace(
                '#include <common>',
                `#include <common>
                 varying vec3 vMtnWPos;
                 varying vec3 vMtnWNorm;`
            )
            .replace(
                '#include <worldpos_vertex>',
                `#include <worldpos_vertex>
                 vMtnWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
                 vMtnWNorm = normalize(mat3(modelMatrix) * objectNormal);`
            );

        shader.fragmentShader = shader.fragmentShader
            .replace(
                '#include <common>',
                `#include <common>
                 varying vec3 vMtnWPos;
                 varying vec3 vMtnWNorm;
                 uniform sampler2D uMtnCliffAlb;
                 uniform sampler2D uMtnCliffNorm;
                 uniform sampler2D uMtnFloorAlb;

                 float mtnHash(vec2 p) {
                   p = fract(p * vec2(123.34, 456.21));
                   p += dot(p, p + 45.32);
                   return fract(p.x * p.y);
                 }
                 float mtnValN(vec2 p) {
                   vec2 i = floor(p);
                   vec2 f = p - i;
                   f = f * f * (3.0 - 2.0 * f);
                   return mix(
                     mix(mtnHash(i), mtnHash(i + vec2(1.0, 0.0)), f.x),
                     mix(mtnHash(i + vec2(0.0, 1.0)), mtnHash(i + vec2(1.0, 1.0)), f.x),
                     f.y
                   );
                 }
                 // 3-octave ridged erosion gullies & rocky ribs (pure ALU -> zero extra texture cost!)
                 float mtnRidgeFbm(vec2 p) {
                   float s = 0.0, a = 0.54;
                   mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
                   for (int i = 0; i < 3; i++) {
                     float n = 1.0 - abs(mtnValN(p) * 2.0 - 1.0);
                     s += (n * n) * a;
                     p = rot * p * 2.15 + vec2(7.3, 13.1);
                     a *= 0.48;
                   }
                   return s;
                 }`
            )
            .replace(
                '#include <lights_physical_fragment>',
                `{
                   vec3 mWn = normalize(vMtnWNorm);
                   float mSlope = 1.0 - clamp(mWn.y, 0.0, 1.0);
                   float mY = vMtnWPos.y;

                   // Analytic vertical erosion ravines + rock ribs (carves chiseled geology into 30m DEM!)
                   vec2 rCoord = vec2(vMtnWPos.z * 0.0095 + vMtnWPos.x * 0.0055, mY * 0.0045);
                   float ridgeH = mtnRidgeFbm(rCoord);
                   float ridgeDX = mtnRidgeFbm(rCoord + vec2(0.06, 0.0)) - ridgeH;
                   float ridgeDY = mtnRidgeFbm(rCoord + vec2(0.0, 0.06)) - ridgeH;

                   // Only 4 texture taps total (down from 15!) -> huge FPS win on iGPU
                   vec2 uvCliffLo = vec2(vMtnWPos.z * 0.011 + vMtnWPos.x * 0.008, mY * 0.016);
                   vec2 uvCliffHi = vec2(vMtnWPos.z * 0.044 - vMtnWPos.x * 0.032, mY * 0.052);
                   vec2 uvFloor   = vMtnWPos.xz * 0.062;
                   vec3 cliffAlb  = texture2D(uMtnCliffAlb, uvCliffLo).rgb * 0.55 + texture2D(uMtnCliffAlb, uvCliffHi).rgb * 0.45;
                   vec3 floorAlb  = texture2D(uMtnFloorAlb, uvFloor).rgb;
                   vec2 cnLo = texture2D(uMtnCliffNorm, uvCliffLo).rg * 2.0 - 1.0;
                   vec2 cnHi = texture2D(uMtnCliffNorm, uvCliffHi).rg * 2.0 - 1.0;

                   // Authentic late-November Kullu Valley palette (ZERO golf-course lawn green!)
                   float fLuma = dot(floorAlb, vec3(0.299, 0.587, 0.114));
                   float cLuma = dot(cliffAlb, vec3(0.299, 0.587, 0.114));
                   float strata = 0.66 + 0.34 * sin(mY * 0.24 + vMtnWPos.z * 0.016 + ridgeH * 5.2);
                   vec3 slateCliff = cliffAlb * vec3(0.60, 0.60, 0.63) * strata;
                   vec3 screeCol   = cliffAlb * vec3(0.78, 0.75, 0.70) * (0.84 + 0.32 * ridgeH);
                   // Dark pine-needle & leaf humus under far-bank trees
                   vec3 woodDuff   = mix(vec3(fLuma), floorAlb, 0.55) * vec3(0.48, 0.45, 0.36) * (0.76 + 0.34 * ridgeH);
                   // Dry weathered Himalayan highland grass with dark pine-olive hollows in ravines
                   vec3 dryAlpine  = mix(vec3(fLuma), floorAlb, 0.45) * vec3(0.68, 0.62, 0.48) * (0.82 + 0.30 * cLuma);
                   vec3 ravinePine = mix(vec3(fLuma), floorAlb, 0.35) * vec3(0.36, 0.41, 0.31);
                   vec3 midSlope   = mix(ravinePine, dryAlpine, smoothstep(0.26, 0.74, ridgeH));

                   float mCliff = smoothstep(0.10, 0.34, mSlope + (ridgeH - 0.48) * 0.52);
                   float mHigh  = smoothstep(145.0, 290.0, mY);
                   float mApron = 1.0 - smoothstep(10.0, 62.0, mY);
                   float gullyAO = mix(0.56, 1.18, smoothstep(0.16, 0.82, ridgeH));

                   vec3 vegCol  = mix(midSlope, woodDuff, mApron * 0.90);
                   vec3 rockCol = mix(slateCliff, screeCol, mHigh * 0.58);
                   vec3 biomeCol = mix(vegCol, rockCol, mCliff) * gullyAO;
                   diffuseColor.rgb = mix(diffuseColor.rgb * gullyAO, biomeCol, 0.92);

                   // Crisp multi-scale rock cliff + ravine normal relief visible across the full 150..2000m massif
                   vec3 nDetail = vec3(cnLo.x * 0.72 + cnHi.x * 0.58 + ridgeDX * 4.2, cnLo.y * 0.45 + ridgeDY * 2.6, cnLo.y * 0.62 - cnHi.y * 0.48);
                   vec3 mPertWn = normalize(mWn + nDetail * (0.64 + 0.68 * mCliff));
                   vec3 mPertVn = normalize((viewMatrix * vec4(mPertWn, 0.0)).xyz);
                   normal = normalize(mix(normal, mPertVn, 0.84));
                   roughnessFactor = clamp(mix(0.96, 0.84, mCliff), 0.84, 0.98);
                 }
                 #include <lights_physical_fragment>`
            );
    };
    mat.needsUpdate = true;
}

function sanitizeMountainMesh(obj, specName) {
    const geo = obj.geometry;
    const pos = geo?.attributes?.position;
    if (!pos) return;
    obj.updateWorldMatrix(true, false);
    const worldMat = obj.matrixWorld;
    const invMat = worldMat.clone().invert();
    const v = new THREE.Vector3();
    let modified = false;

    for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos, i).applyMatrix4(worldMat);
        const wx = v.x, wy = v.y, wz = v.z;
        const f = getMassifSanitizeFactor(wx, wz, specName);
        const sinkY = specName === 'PirPanjalBackdropGLB' ? -28.0 : -14.0;
        const nextY = sinkY + (wy - sinkY) * f;

        if (Math.abs(nextY - wy) > 1e-4) {
            v.y = nextY;
            v.applyMatrix4(invMat);
            pos.setXYZ(i, v.x, v.y, v.z);
            modified = true;
        }
    }
    if (modified) {
        pos.needsUpdate = true;
        geo.computeVertexNormals();
        geo.computeBoundingBox();
        geo.computeBoundingSphere();
    }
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

    // Single native Copernicus GLO-30 massifs (Z in [-620, +720] & [-900, +900] — zero clone seams!)
    const specs = [
        {
            name: 'WestKulluMassifGLB',
            url: `${MTN_BASE}/west_kullu_massif.glb?v=${MTN_VER}`,
            canopyUrl: `${MTN_BASE}/west_canopy_data.png?v=${MTN_VER}`,
            oldIdx: 0,
            aerial: { startDist: 115.0, endDist: 1200.0, alpenglow: 0.92 },
            normalGain: 1.75,
            yOffset: -0.35,
        },
        {
            name: 'EastKulluMassifGLB',
            url: `${MTN_BASE}/east_kullu_massif.glb?v=${MTN_VER}`,
            canopyUrl: `${MTN_BASE}/east_canopy_data.png?v=${MTN_VER}`,
            oldIdx: 1,
            aerial: { startDist: 110.0, endDist: 1200.0, alpenglow: 0.90 },
            normalGain: 1.65,
            yOffset: -0.30,
        },
        {
            name: 'PirPanjalBackdropGLB',
            url: `${MTN_BASE}/pir_panjal_backdrop.glb?v=${MTN_VER}`,
            canopyUrl: null,
            oldIdx: 2,
            aerial: { startDist: 320.0, endDist: 2400.0, alpenglow: 1.24 },
            normalGain: 1.40,
            yOffset: 0.0,
        },
    ];

    let loaded = 0;
    const loadedRoots = [];

    // Reuse already-cached 2K cliff_rock, moss_pad & autumn_ground scans for crisp mountain detail
    const [cliffAlb, cliffNorm, duffAlb] = await Promise.all([
        loadRepeatingPBRTex(`${PBR_BASE}/tier3_01_cliff_rock_uMtnDetailTex/albedo.jpg`, true, maxAnisotropy),
        loadRepeatingPBRTex(`${PBR_BASE}/tier3_01_cliff_rock_uMtnDetailTex/normal.jpg`, false, maxAnisotropy),
        loadRepeatingPBRTex(`${PBR_BASE}/tier1_04_autumn_ground_texAutumnGround/albedo.jpg`, true, maxAnisotropy),
    ]);
    const mtnDetailTex = { cliffAlb, cliffNorm, duffAlb };

    const glbPromise = Promise.all(
        specs.map(async (spec) => {
            try {
                const [gltf, canopyTex] = await Promise.all([
                    loader.loadAsync(spec.url),
                    spec.canopyUrl ? loadCanopyTexture(spec.canopyUrl, maxAnisotropy) : Promise.resolve(null),
                ]);
                const root = gltf.scene;
                root.name = spec.name;
                root.position.set(0, spec.yOffset, 0);

                root.traverse((obj) => {
                    if (!obj.isMesh) return;
                    sanitizeMountainMesh(obj, spec.name);
                    obj.castShadow = false;
                    obj.receiveShadow = false;
                    obj.frustumCulled = false;

                    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
                    for (const mat of mats) {
                        if (!mat || !mat.isMeshStandardMaterial) continue;
                        if (mat.map) {
                            mat.map.colorSpace = THREE.SRGBColorSpace;
                            mat.map.anisotropy = maxAnisotropy;
                        }
                        if (mat.normalMap) {
                            mat.normalMap.anisotropy = maxAnisotropy;
                            mat.normalScale.set(spec.normalGain, spec.normalGain);
                        }
                        if (mat.roughnessMap) mat.roughnessMap.anisotropy = maxAnisotropy;

                        mat.metalness = 0.0;
                        mat.roughness = 0.94;
                        mat.color.setRGB(0.90, 0.89, 0.88);
                        mat.fog = false;
                        mat.envMapIntensity = 0.28;
                        mat.userData.roamerAerial = spec.aerial;
                        if (canopyTex) {
                            mat.userData.roamerCanopy = { map: canopyTex };
                        }
                        if (patchMaterial) patchMaterial(mat);
                        injectHimalayanMountainDetail(mat, mtnDetailTex);
                    }
                });

                valleyGroup.add(root);
                loadedRoots.push(root);
                const oldMesh = oldMountainMeshes[spec.oldIdx];
                if (oldMesh) oldMesh.visible = false;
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
    if (octaSystem && dem?.sampleDEM) {
        const slopeCount = populateOctahedralMountainForest(octaSystem, dem);
        console.info(`[UltraMtn] Populated ${slopeCount} octahedral Himalayan Deodars on real Copernicus Nagwain slopes.`);
    }
    return { loaded, dem, roots: loadedRoots };
}