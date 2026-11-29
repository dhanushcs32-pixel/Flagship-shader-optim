import * as THREE from 'three';
import { cloudFieldUniforms, updateCloudFieldUniforms, syncCloudPrecompute, ensureCloudBase3D64 } from './src/engine/cloud_field_uniforms.js';
import { SkySpectrumController } from './src/engine/sky_spectrum.js';
import { createValleyShadowSystem } from './src/ultra/valley_shadows.js';
import { createValleyIBL } from './src/ultra/valley_ibl.js';
import { createHDRComposer } from './src/ultra/hdr_composer.js?v=fs3';
import { createOpticalBeasRiver } from './src/ultra/beas_river_optical.js?v=opt8';
import { createValleyFroxelSystem } from './src/ultra/valley_froxels.js';
import { createUltraCloudBase3DTexture } from './src/ultra/clouds_ultra.js';
import { createGTAOSSGISystem } from './src/ultra/gtao_ssgi.js?v=opt2';
import { createValleyLife } from './src/ultra/valley_life.js';
import { loadHimalayanPBRPack, applyHimalayanPBRPack } from './src/ultra/pbr_textures.js?v=opt1';
import { upgradeFarForestWithGLBs } from './src/ultra/glb_forest.js?v=flag2';
import { upgradeMountainsWithGLBs, reseatForestMeshesOnDEM, isOnMountainZone } from './src/ultra/glb_mountains.js?v=flag1';
import { createOctahedralForestSystem } from './src/ultra/octahedral_forest.js?v=flag2';
import { createKulluIRLForestSystem } from './src/ultra/kullu_irl_forest.js?v=irl6';
import { buildForegroundReality } from './src/ultra/foreground_reality.js?v=flag1';
import { createStochasticGaussianSplatSystem } from './src/ultra/gaussian_splats.js?v=sdf1';
import { createSDFBoulderSystem } from './src/ultra/sdf_boulders.js?v=opt8';
import { createMicroPropsAndDecals } from './src/ultra/micro_props_decals.js?v=flag1';
import { createFlagshipShowcase } from './src/ultra/flagship_showcase.js?v=flag2';
import { initFlagsmithExperiments } from './src/ultra/flagsmith_experiments.js?v=fs3';

const VERT_SRC = `
out vec3 vRayDir;
void main() {
  vRayDir = position;
  vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
  vec4 clip = projectionMatrix * mvPos;
  gl_Position = vec4(clip.xy, clip.w * 0.99999, clip.w);
}
`;

function clamp01(v) { return Math.max(0, Math.min(1, v)); }
function smooth01(e0, e1, x) {
    const t = clamp01((x - e0) / (e1 - e0));
    return t * t * (3 - 2 * t);
}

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

/**
 * Pre-bakes all river boulder bow-waves, downstream V-wakes, and bank shallows
 * in curved river-local (u, z) space into a 128x512 RGBA DataTexture.
 * R = upstream bow pillow, G = downstream frothy V-wake, B = shore shallows, A = turbulence
 */
function bakeRiverDataTexture(boulderList = []) {
    const w = 128, h = 512;
    const minZ = -290.0, maxZ = 480.0;
    const spanZ = maxZ - minZ;

    const rBuf = new Float32Array(w * h);
    const gBuf = new Float32Array(w * h);
    const bBuf = new Float32Array(w * h);
    const aBuf = new Float32Array(w * h);

    // 1. Bank shallows & shoreline surf mask following curved channel width
    for (let py = 0; py < h; py++) {
        const wz = minZ + (py / (h - 1)) * spanZ;
        const rw = riverHalfW(wz);
        for (let px = 0; px < w; px++) {
            const u = px / (w - 1);
            const edgeDist = Math.min(u, 1.0 - u) * (2.0 * rw);
            const idx = py * w + px;
            bBuf[idx] = 1.0 - smooth01(0.0, 9.5, edgeDist);
            // Subtle mid-channel rapid bands matching Beas River shoals
            const localX = (u - 0.5) * 56.0;
            const rapidBand = Math.max(0, Math.sin(wz * 0.055 + localX * 0.07) * 0.5 + 0.5);
            aBuf[idx] = 0.22 + rapidBand * 0.25 + bBuf[idx] * 0.35;
        }
    }

    // 2. Stamp every river boulder's upstream bow wave & downstream Kelvin V-wake
    for (let i = 0; i < boulderList.length; i++) {
        const [bx, bz, sc] = boulderList[i];
        const r = Math.max(0.42, sc * 0.68);
        const bRc = riverCenterX(bz);
        const bRw = riverHalfW(bz);
        const uMin = (bx - 5.5 - (bRc - bRw)) / (2.0 * bRw);
        const uMax = (bx + 5.5 - (bRc - bRw)) / (2.0 * bRw);
        const px0 = Math.max(0, Math.floor(uMin * (w - 1)));
        const px1 = Math.min(w - 1, Math.ceil(uMax * (w - 1)));
        const py0 = Math.max(0, Math.floor(((bz - 13.0 - minZ) / spanZ) * (h - 1)));
        const py1 = Math.min(h - 1, Math.ceil(((bz + 3.5 - minZ) / spanZ) * (h - 1)));

        for (let py = py0; py <= py1; py++) {
            const wz = minZ + (py / (h - 1)) * spanZ;
            const rc = riverCenterX(wz);
            const rw = riverHalfW(wz);
            const dz = wz - bz; // +Z upstream, -Z downstream
            const ds = Math.max(-dz, 0.0);
            for (let px = px0; px <= px1; px++) {
                const wx = (rc - rw) + (px / (w - 1)) * (2.0 * rw);
                const dx = wx - bx;
                const dist2D = Math.hypot(dx, dz);

                const bowArg = (dist2D - r * 1.06) / (0.36 * r + 0.20);
                const bow = Math.exp(-(bowArg * bowArg)) * smooth01(-0.35 * r, 0.55 * r, dz);

                const plumeW = r * (0.88 + 0.26 * ds);
                const pArg = dx / Math.max(plumeW, 0.26);
                const dsMask1 = 1.0 - smooth01(-0.25 * r, 0.22 * r, dz);
                const plume = Math.exp(-(pArg * pArg)) * Math.exp(-ds / (4.6 * r + 1.3)) * dsMask1;

                const vArg = (Math.abs(dx) - (r * 0.80 + ds * 0.25)) / (0.32 * r + 0.24);
                const dsMask2 = 1.0 - smooth01(-0.40 * r, 0.14 * r, dz);
                const vArm = Math.exp(-(vArg * vArg)) * Math.exp(-ds / (5.4 * r + 1.5)) * dsMask2;

                const idx = py * w + px;
                if (bow > rBuf[idx]) rBuf[idx] = bow;
                const wake = clamp01(plume * 0.90 + vArm * 0.72);
                if (wake > gBuf[idx]) gBuf[idx] = wake;
                aBuf[idx] = Math.min(1.0, aBuf[idx] + (bow + wake) * 0.45);
            }
        }
    }

    const data = new Uint8Array(w * h * 4);
    for (let i = 0; i < w * h; i++) {
        data[i * 4] = Math.round(clamp01(rBuf[i]) * 255);
        data[i * 4 + 1] = Math.round(clamp01(gBuf[i]) * 255);
        data[i * 4 + 2] = Math.round(clamp01(bBuf[i]) * 255);
        data[i * 4 + 3] = Math.round(clamp01(aBuf[i]) * 255);
    }

    const tex = new THREE.DataTexture(data, w, h, THREE.RGBAFormat);
    tex.flipY = false;
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.colorSpace = THREE.NoColorSpace;
    tex.needsUpdate = true;
    return { tex, zBounds: new THREE.Vector2(minZ, maxZ) };
}

/**
 * Pre-bakes a seamless 512x512 tileable River Wave Normal (RG) + Lacy Foam Webbing (B) + Height (A) texture.
 * 24 multi-directional trochoidal waves + cellular foam web replace per-pixel noise loops at ~0.1ms on iGPU.
 */
function createWaterNormalTexture() {
    const N = 512;
    const hBuf = new Float32Array(N * N);
    const fBuf = new Float32Array(N * N);
    const waves = [
        [2, 1, 0.17, 0.4],   [-3, 2, 0.15, 1.9],  [1, 3, 0.14, 3.1],   [4, -3, 0.12, 0.8],
        [-5, 3, 0.11, 2.5],  [6, 4, 0.095, 4.2],  [-4, -6, 0.088, 1.3],[7, -5, 0.078, 5.1],
        [-8, 5, 0.068, 2.1], [9, 7, 0.060, 0.6],  [-11, -6, 0.052, 3.8],[12, -8, 0.046, 1.7],
        [-13, 9, 0.040, 4.9],[15, 11, 0.035, 2.7],[-16, -12, 0.030, 0.3],[19, -11, 0.026, 5.5],
        [-21, 14, 0.022, 1.2],[24, 17, 0.019, 3.4],[-27, -19, 0.016, 2.2],[31, -22, 0.013, 4.6],
        [-35, 25, 0.011, 0.9],[41, 29, 0.009, 5.8],[-47, -33, 0.007, 2.9],[53, -37, 0.006, 1.5],
    ];
    const TAU = Math.PI * 2;
    // Precomputed tileable hash grid for fast webbed foam lace generation
    const H = 64;
    const rnd = new Float32Array(H * H);
    for (let i = 0; i < H * H; i++) {
        const s = Math.sin(i * 127.1 + 311.7) * 43758.5453123;
        rnd[i] = s - Math.floor(s);
    }
    const tNoise = (u, v, freq, ox, oy) => {
        const fx = u * freq, fy = v * freq;
        const ix = Math.floor(fx), iy = Math.floor(fy);
        const tx = fx - ix, ty = fy - iy;
        const ux = tx * tx * (3 - 2 * tx), uy = ty * ty * (3 - 2 * ty);
        const x0 = (((ix % freq) + freq) % freq + ox) & (H - 1);
        const x1 = ((((ix + 1) % freq) + freq) % freq + ox) & (H - 1);
        const y0 = (((iy % freq) + freq) % freq + oy) & (H - 1);
        const y1 = ((((iy + 1) % freq) + freq) % freq + oy) & (H - 1);
        const a = rnd[y0 * H + x0], b = rnd[y0 * H + x1];
        const c = rnd[y1 * H + x0], d = rnd[y1 * H + x1];
        return (a + (b - a) * ux) * (1 - uy) + (c + (d - c) * ux) * uy;
    };

    let hMin = 1e9, hMax = -1e9;
    for (let y = 0; y < N; y++) {
        const v = y / N;
        for (let x = 0; x < N; x++) {
            const u = x / N;
            let h = 0.0;
            for (let k = 0; k < waves.length; k++) {
                const wv = waves[k];
                const ph = TAU * (wv[0] * u + wv[1] * v) + wv[3];
                const s = Math.sin(ph);
                // Trochoidal crest sharpening creates crisp sunlit glacial chop & sparkling facets
                h += wv[2] * (s + 0.24 * (s * s - 0.5));
            }
            const idx = y * N + x;
            hBuf[idx] = h;
            if (h < hMin) hMin = h;
            if (h > hMax) hMax = h;

            // Webbed lacy aerated bubble foam mask (sharp filaments + fine frothy stipple)
            const wu = u + (tNoise(u, v, 8, 3, 11) - 0.5) * 0.09;
            const wv2 = v + (tNoise(u, v, 8, 29, 7) - 0.5) * 0.09;
            const web1 = 1.0 - Math.abs(tNoise(wu, wv2, 16, 17, 5) * 2.0 - 1.0);
            const web2 = 1.0 - Math.abs(tNoise(wu, wv2, 32, 41, 23) * 2.0 - 1.0);
            const micro = tNoise(u, v, 64, 13, 37);
            fBuf[idx] = clamp01(Math.pow(web1, 2.2) * 0.52 + Math.pow(web2, 2.0) * 0.34 + micro * 0.22);
        }
    }
    const invSpan = 1.0 / Math.max(hMax - hMin, 1e-5);
    const data = new Uint8Array(N * N * 4);
    const slopeGain = 4.2;
    for (let y = 0; y < N; y++) {
        const ym = (y - 1 + N) & (N - 1);
        const yp = (y + 1) & (N - 1);
        for (let x = 0; x < N; x++) {
            const xm = (x - 1 + N) & (N - 1);
            const xp = (x + 1) & (N - 1);
            const dhx = (hBuf[y * N + xp] - hBuf[y * N + xm]) * invSpan * slopeGain;
            const dhy = (hBuf[yp * N + x] - hBuf[ym * N + x]) * invSpan * slopeGain;
            const invLen = 1.0 / Math.hypot(dhx, dhy, 1.0);
            const i4 = (y * N + x) * 4;
            data[i4]     = Math.round(clamp01(-dhx * invLen * 0.5 + 0.5) * 255);
            data[i4 + 1] = Math.round(clamp01(-dhy * invLen * 0.5 + 0.5) * 255);
            data[i4 + 2] = Math.round(fBuf[y * N + x] * 255);
            data[i4 + 3] = Math.round(clamp01((hBuf[y * N + x] - hMin) * invSpan) * 255);
        }
    }
    const tex = new THREE.DataTexture(data, N, N, THREE.RGBAFormat);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.generateMipmaps = true;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.anisotropy = 4;
    tex.colorSpace = THREE.NoColorSpace;
    tex.needsUpdate = true;
    return tex;
}

/**
 * Pre-bakes a seamless 512x512 tileable Himalayan Fractured Gneiss, Tilted Strata & Alpine Scrub Detail texture.
 * RG = crisp rock/strata slope, B = faceted crag & bedding ledge height, A = organic scrub/grass clumping.
 */
function createMountainDetailTexture() {
    const N = 512;
    const rockH = new Float32Array(N * N);
    const scrub = new Float32Array(N * N);

    const H = 128;
    const rnd = new Float32Array(H * H);
    for (let i = 0; i < H * H; i++) {
        const s = Math.sin(i * 127.1 + 311.7) * 43758.5453123;
        rnd[i] = s - Math.floor(s);
    }
    const tileNoise = (u, v, freqX, freqY, ox, oy) => {
        const fx = u * freqX, fy = v * freqY;
        const ix = Math.floor(fx), iy = Math.floor(fy);
        const tx = fx - ix, ty = fy - iy;
        const ux = tx * tx * (3 - 2 * tx), uy = ty * ty * (3 - 2 * ty);
        const x0 = (((ix % freqX) + freqX) % freqX + ox) & (H - 1);
        const x1 = ((((ix + 1) % freqX) + freqX) % freqX + ox) & (H - 1);
        const y0 = (((iy % freqY) + freqY) % freqY + oy) & (H - 1);
        const y1 = ((((iy + 1) % freqY) + freqY) % freqY + oy) & (H - 1);
        const a = rnd[y0 * H + x0], b = rnd[y0 * H + x1];
        const c = rnd[y1 * H + x0], d = rnd[y1 * H + x1];
        return (a + (b - a) * ux) * (1 - uy) + (c + (d - c) * ux) * uy;
    };

    const TAU = Math.PI * 2.0;
    let rMin = 1e9, rMax = -1e9;
    for (let y = 0; y < N; y++) {
        const v = y / N;
        for (let x = 0; x < N; x++) {
            const u = x / N;
            // Domain-warped fractured Himalayan gneiss/schist + crisp diagonal rock cleavage joints
            const wU = u + (tileNoise(u, v, 4, 4, 5, 13) - 0.5) * 0.12 + (tileNoise(u, v, 12, 12, 31, 7) - 0.5) * 0.03;
            const wV = v + (tileNoise(u, v, 4, 4, 47, 19) - 0.5) * 0.11 + (tileNoise(u, v, 12, 12, 61, 29) - 0.5) * 0.03;

            // Multi-scale angular crag facets + narrow recessed rock cracks
            const n1 = Math.abs(tileNoise(wU, wV, 6, 6, 3, 17) * 2.0 - 1.0);
            const n2 = Math.abs(tileNoise(wU, wV, 14, 14, 23, 41) * 2.0 - 1.0);
            const n3 = Math.abs(tileNoise(wU, wV, 32, 32, 53, 71) * 2.0 - 1.0);
            const n4 = Math.abs(tileNoise(u, v, 64, 64, 83, 11) * 2.0 - 1.0);
            const facet = (1.0 - n1) * 0.40 + (1.0 - n2) * 0.28 + (1.0 - n3) * 0.18 + (1.0 - n4) * 0.10;
            // Sharp recessed fracture seams along rock cleavage planes
            const crackA = smooth01(0.0, 0.14, Math.abs(tileNoise(wU, wV, 10, 4, 97, 37) * 2.0 - 1.0));
            const crackB = smooth01(0.0, 0.12, Math.abs(tileNoise(wU, wV, 18, 8, 19, 89) * 2.0 - 1.0));
            // Stepped metamorphic bedding ledges (tilted 1:6 across rock face)
            const stPhase = (wV * 6.0 + wU * 1.0) * TAU + tileNoise(u, v, 8, 8, 73, 59) * 2.2;
            const strata = (Math.sin(stPhase) + 0.38 * Math.sin(stPhase * 2.0 + 0.7)) * 0.11;

            const val = (facet * 0.86 + strata) * (0.72 + 0.28 * crackA * crackB);
            rockH[y * N + x] = val;
            if (val < rMin) rMin = val;
            if (val > rMax) rMax = val;

            // Organic patchy alpine bush, dry tussock grass & scree clumping mask
            const s1 = tileNoise(u, v, 6, 6, 11, 67);
            const s2 = tileNoise(u, v, 18, 18, 43, 101);
            const s3 = tileNoise(u, v, 48, 48, 79, 23);
            scrub[y * N + x] = clamp01(s1 * 0.44 + s2 * 0.34 + s3 * 0.22);
        }
    }

    const invSpan = 1.0 / Math.max(rMax - rMin, 1e-5);
    const data = new Uint8Array(N * N * 4);
    const slopeGain = 5.4;
    for (let y = 0; y < N; y++) {
        const ym = (y - 1 + N) & (N - 1), yp = (y + 1) & (N - 1);
        for (let x = 0; x < N; x++) {
            const xm = (x - 1 + N) & (N - 1), xp = (x + 1) & (N - 1);
            const dx = (rockH[y * N + xp] - rockH[y * N + xm]) * invSpan * slopeGain;
            const dy = (rockH[yp * N + x] - rockH[ym * N + x]) * invSpan * slopeGain;
            const invL = 1.0 / Math.hypot(dx, dy, 1.0);
            const i4 = (y * N + x) * 4;
            data[i4]     = Math.round(clamp01(-dx * invL * 0.5 + 0.5) * 255);
            data[i4 + 1] = Math.round(clamp01(-dy * invL * 0.5 + 0.5) * 255);
            data[i4 + 2] = Math.round(clamp01((rockH[y * N + x] - rMin) * invSpan) * 255);
            data[i4 + 3] = Math.round(scrub[y * N + x] * 255);
        }
    }
    const tex = new THREE.DataTexture(data, N, N, THREE.RGBAFormat);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.generateMipmaps = true;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.anisotropy = 4;
    tex.colorSpace = THREE.NoColorSpace;
    tex.needsUpdate = true;
    return tex;
}

/**
 * Pre-bakes seamless 512x512 Himalayan Rounded River Cobble & Coarse Gravel Shingle PBR Maps
 * for near/far gravel bars and the transparent submerged Beas riverbed (matched to image_8aa3f6 & 161610).
 */
function createRiverGravelTextures() {
    const N = 256; // Fast startup fallback (immediately replaced & disposed when 2K photogrammetry pack loads)
    const alb = new Uint8Array(N * N * 4);
    const hBuf = new Float32Array(N * N);
    const nrm = new Uint8Array(N * N * 4);

    const hash = (ix, iy, s) => {
        let h = Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(s, 1442695041);
        h = Math.imul(h ^ (h >>> 13), 1274126177);
        return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
    };

    // Two layered periodic Voronoi stone grids: medium river cobbles (14x14) + dense pebbles (32x32)
    const makeCells = (G, seed) => {
        const pts = new Float32Array(G * G * 6); // ox, oy, rx, ry, tone, warm
        let k = 0;
        for (let y = 0; y < G; y++) {
            for (let x = 0; x < G; x++) {
                pts[k++] = 0.14 + hash(x, y, seed) * 0.72;
                pts[k++] = 0.14 + hash(x, y, seed + 17) * 0.72;
                pts[k++] = 0.78 + hash(x, y, seed + 31) * 0.44;
                pts[k++] = 0.78 + hash(x, y, seed + 53) * 0.44;
                pts[k++] = hash(x, y, seed + 71);
                pts[k++] = hash(x, y, seed + 97);
            }
        }
        return pts;
    };
    const c14 = makeCells(14, 109);
    const c32 = makeCells(32, 317);

    const evalGrid = (u, v, G, pts) => {
        const gx = u * G, gy = v * G;
        const ix = Math.floor(gx), iy = Math.floor(gy);
        const fx = gx - ix, fy = gy - iy;
        let d1 = 9.0, d2 = 9.0, tone = 0.5, warm = 0.5;
        for (let dy = -1; dy <= 1; dy++) {
            const cy = ((iy + dy) % G + G) % G;
            for (let dx = -1; dx <= 1; dx++) {
                const cx = ((ix + dx) % G + G) % G;
                const o = (cy * G + cx) * 6;
                const px = (dx + pts[o] - fx) * pts[o + 2];
                const py = (dy + pts[o + 1] - fy) * pts[o + 3];
                const d = Math.hypot(px, py);
                if (d < d1) { d2 = d1; d1 = d; tone = pts[o + 4]; warm = pts[o + 5]; }
                else if (d < d2) { d2 = d; }
            }
        }
        const edge = smooth01(0.02, 0.22, d2 - d1);
        const dome = Math.pow(clamp01(1.0 - d1 * 1.15), 0.55) * edge;
        return [dome, edge, tone, warm];
    };

    for (let y = 0; y < N; y++) {
        const v = y / N;
        for (let x = 0; x < N; x++) {
            const u = x / N;
            const [dA, eA, tA, wA] = evalGrid(u, v, 14, c14);
            const [dB, eB, tB, wB] = evalGrid(u, v, 32, c32);
            const useA = dA >= dB * 0.82;
            const dome = Math.max(dA, dB * 0.85);
            const edge = useA ? eA : eB;
            const tone = useA ? tA : tB;
            const warm = useA ? wA : wB;
            const grit = hash(x & 255, y & 255, 503);

            const hVal = clamp01(dome * 0.86 + grit * 0.14);
            hBuf[y * N + x] = hVal;

            // Authentic Kullu river cobble palette: pale granite, river slate, dusty grey-buff, occasional white quartz
            const baseL = (72 + tone * 116) * (0.46 + 0.58 * edge) + (grit - 0.5) * 18;
            const r = baseL * (0.96 + warm * 0.12);
            const g = baseL * (0.97 + warm * 0.06);
            const b = baseL * (1.03 - warm * 0.10);
            const i4 = (y * N + x) * 4;
            alb[i4]     = Math.max(24, Math.min(232, Math.round(r)));
            alb[i4 + 1] = Math.max(24, Math.min(228, Math.round(g)));
            alb[i4 + 2] = Math.max(26, Math.min(224, Math.round(b)));
            alb[i4 + 3] = Math.round(clamp01(0.76 + (1.0 - edge) * 0.22) * 255);
        }
    }

    for (let y = 0; y < N; y++) {
        const ym = (y - 1 + N) & (N - 1), yp = (y + 1) & (N - 1);
        for (let x = 0; x < N; x++) {
            const xm = (x - 1 + N) & (N - 1), xp = (x + 1) & (N - 1);
            const dx = (hBuf[y * N + xp] - hBuf[y * N + xm]) * 3.8;
            const dy = (hBuf[yp * N + x] - hBuf[ym * N + x]) * 3.8;
            const invL = 1.0 / Math.hypot(dx, dy, 1.0);
            const i4 = (y * N + x) * 4;
            nrm[i4]     = Math.round(clamp01(-dx * invL * 0.5 + 0.5) * 255);
            nrm[i4 + 1] = Math.round(clamp01(-dy * invL * 0.5 + 0.5) * 255);
            nrm[i4 + 2] = Math.round(clamp01(hBuf[y * N + x]) * 255);
            nrm[i4 + 3] = 255;
        }
    }

    const makeTex = (buf, isSRGB) => {
        const t = new THREE.DataTexture(buf, N, N, THREE.RGBAFormat);
        t.wrapS = THREE.RepeatWrapping; t.wrapT = THREE.RepeatWrapping;
        t.generateMipmaps = true;
        t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter;
        t.anisotropy = 4;
        t.colorSpace = isSRGB ? THREE.SRGBColorSpace : THREE.NoColorSpace;
        t.needsUpdate = true;
        return t;
    };
    return { map: makeTex(alb, true), normalMap: makeTex(nrm, false) };
}

export async function initRoamerSky({
    scene,
    camera,
    disableDomeMountains = true,
    patchShadows = true,
    initialTime = 0.10,
    initialMood = 0.25,
    sunAzimuth = 1.45, // Sunset drops dead-center into the open +Z V-cut Beas River pass
    renderer = null,
    bounceLight = null,
    twilightLight = null,
    duskEmissiveMaterials = [],
    ultraHDR = false,
    sampleValleyY = null,
    valleyGroup = null,
    forestRefs = null,
    mountainMeshes = null,
    shoalBoulders = [],
} = {}) {
    const domeFragUrl = ultraHDR ? './src/ultra/clouds_cinematic.frag.glsl?v=opt5' : './src/shaders/fishbowl_dome.frag.glsl';
    const [fragRes, shadowRes] = await Promise.all([
        fetch(domeFragUrl),
        fetch('./src/shaders/cloud_shadow_chunk.glsl'),
    ]);
    if (!fragRes.ok) throw new Error(`Could not load fishbowl_dome.frag.glsl (${fragRes.status})`);
    if (!shadowRes.ok) throw new Error(`Could not load cloud_shadow_chunk.glsl (${shadowRes.status})`);

    const [fragSrc, cloudShadowChunk] = await Promise.all([fragRes.text(), shadowRes.text()]);
    if (cloudFieldUniforms.uLinearHDR) {
        cloudFieldUniforms.uLinearHDR.value = ultraHDR ? 1.0 : 0.0;
    }
    if (!cloudFieldUniforms.uFrameIndex) {
        cloudFieldUniforms.uFrameIndex = { value: 0.0 };
    }
    if (!cloudFieldUniforms.uFrameJitter) {
        cloudFieldUniforms.uFrameJitter = { value: 0.0 };
    }

    // 1. Inverted cube volumetric cloud & atmosphere dome (early-Z rejects behind 3D scene)
    if (!ultraHDR) ensureCloudBase3D64(cloudFieldUniforms);
    const domeUniforms = ultraHDR
        ? {
            ...cloudFieldUniforms,
            uCloudBase3D: { value: createUltraCloudBase3DTexture(128) },
            uCloudQuality: { value: 1.0 },
            uSkyDepthCull: { value: 0.0 },
            uSkySceneDepth: { value: cloudFieldUniforms.uCloudNoiseTex.value },
            uSkyFullRes: { value: new THREE.Vector2(window.innerWidth, window.innerHeight) },
        }
        : cloudFieldUniforms;
    const domeGeo = new THREE.BoxGeometry(100, 100, 100);
    const domeMat = new THREE.ShaderMaterial({
        glslVersion: THREE.GLSL3,
        vertexShader: VERT_SRC,
        fragmentShader: fragSrc,
        uniforms: domeUniforms,
        side: THREE.BackSide,
        depthWrite: false,
        depthTest: true,
        depthFunc: THREE.LessEqualDepth,
        transparent: false,
    });
    const domeMesh = new THREE.Mesh(domeGeo, domeMat);
    domeMesh.frustumCulled = false;
    domeMesh.renderOrder = 1000;
    domeMesh.layers.enable(2); // Layer 0 for planar reflection, Layer 2 for 0.5x depth-culled main sky!
    domeMesh.name = 'RoamerFishbowlCloudCap';
    domeMesh.userData.skipClay = true;
    scene.add(domeMesh);

    if (disableDomeMountains) {
        cloudFieldUniforms.uBaseElevation.value = -2000.0;
        cloudFieldUniforms.uNearRadius.value = 90000.0;
        cloudFieldUniforms.uFarRadius.value = 90000.0;
    }

    // 2. Live Sky Spectrum controller (press K to open time/mood/cloud/ray controls)
    const skyController = new SkySpectrumController({
        scene,
        uniforms: cloudFieldUniforms,
        initialTime,
        initialMood,
    });
    skyController.sunAzimuth = sunAzimuth;
    skyController.apply();
    syncCloudPrecompute(cloudFieldUniforms);

    // Fix clipped sunLight shadow frustum (sun sits ~300m away while old far plane was 220m!)
    // + throttle 2048^2 shadow re-renders (~13 Hz for swaying foliage; instant whenever sun moves)
    const sunDirLight = skyController._dirLight;
    const lastShadowSun = new THREE.Vector3(99, 99, 99);
    let shadowRefreshAccum = 0;
    let pendingShadowRefresh = true;
    function syncSunShadowFrustum() {
        if (!sunDirLight?.shadow?.camera) return;
        const d = sunDirLight.position.distanceTo(sunDirLight.target.position);
        const sc = sunDirLight.shadow.camera;
        const nextNear = Math.max(1.0, d - 95.0);
        const nextFar  = d + 95.0;
        if (Math.abs(sc.near - nextNear) > 0.5 || Math.abs(sc.far - nextFar) > 0.5) {
            sc.near = nextNear;
            sc.far = nextFar;
            sc.updateProjectionMatrix();
        }
    }
    if (ultraHDR && renderer && sunDirLight) {
        renderer.shadowMap.autoUpdate = false;
        sunDirLight.shadow.bias = -0.0004;
        sunDirLight.shadow.normalBias = 0.035;
        syncSunShadowFrustum();
    }

    // 2B. Slice 1 Ultra-HDR Systems: Alpine Mountain Shadows + Dynamic Valley PMREM IBL + Linear-HDR AgX Composer
    const dummyValleyData = new Uint8Array([255, 255, 0, 255]);
    const dummyValleyTex = new THREE.DataTexture(dummyValleyData, 1, 1, THREE.RGBAFormat);
    dummyValleyTex.colorSpace = THREE.NoColorSpace;
    dummyValleyTex.needsUpdate = true;
    const valleyShadowUniforms = {
        uValleyShadowTex: { value: dummyValleyTex },
        uValleyShadowBounds: { value: new THREE.Vector4(-1960, -760, 1 / 2880, 1 / 1480) },
        uValleyShadowEnabled: { value: 0.0 },
    };

    let valleyShadows = null;
    if (ultraHDR && renderer && typeof sampleValleyY === 'function') {
        valleyShadows = createValleyShadowSystem(renderer, sampleValleyY);
        valleyShadows.update(cloudFieldUniforms.uSunDir.value, true);
        Object.assign(valleyShadowUniforms, valleyShadows.uniforms);
    }

    let valleyIBL = null;
    if (ultraHDR && renderer) {
        valleyIBL = createValleyIBL(renderer, scene, cloudFieldUniforms);
        valleyIBL.update(1.0, true);
        // True ~7:1 Himalayan daylight sun-to-sky contrast ratio (kills washed-out flat midtones)
        if (skyController._baseHemiIntensity) skyController._baseHemiIntensity *= 0.36;
        if (skyController._baseDirIntensity) skyController._baseDirIntensity *= 2.15;
        skyController.apply();
        syncCloudPrecompute(cloudFieldUniforms);
    }

    const hdrComposer = (ultraHDR && renderer)
        ? createHDRComposer(renderer, window.innerWidth, window.innerHeight, renderer.getPixelRatio())
        : null;
    const valleyFroxels = (ultraHDR && renderer)
        ? createValleyFroxelSystem(renderer, cloudFieldUniforms, valleyShadowUniforms, cloudShadowChunk)
        : null;
    const gtaoSSGI = (ultraHDR && renderer)
        ? createGTAOSSGISystem(renderer, window.innerWidth, window.innerHeight, renderer.getPixelRatio())
        : null;
    const valleyLife = (ultraHDR && renderer)
        ? createValleyLife(scene, cloudFieldUniforms, valleyShadowUniforms)
        : null;
    let opticalRiver = null;
    if (valleyFroxels && scene.fog) {
        // Froxel volume handles valley air; disable redundant exponential scene fog to prevent musty washout
        scene.fog.density = 0.00004;
    }

    // 3. Inject 1:1 slanted cloud shadows + foliage wind/SSS + gravel shingle/wetness + hero bark POM + mountains
    const mtnDetailTex = createMountainDetailTexture();
    const riverGravelTex = createRiverGravelTextures();
    const sharedRiverGravelMap = { value: riverGravelTex.map };
    const sharedRiverGravelNorm = { value: riverGravelTex.normalMap };
    const sharedMtnCliffMap = { value: mtnDetailTex };
    const sharedMtnCliffNorm = { value: mtnDetailTex };
    const sharedMtnMossMap = { value: mtnDetailTex };
    const sharedMtnPbrEnabled = { value: 0.0 };
    const dummyCorridorData = new Uint8Array([0, 0, 0, 255]);
    const dummyCorridorTex = new THREE.DataTexture(dummyCorridorData, 1, 1, THREE.RGBAFormat);
    dummyCorridorTex.colorSpace = THREE.NoColorSpace;
    dummyCorridorTex.needsUpdate = true;
    const corridorDemUniforms = {
        uCorridorDemTex: { value: dummyCorridorTex },
        uCorridorDemBounds: { value: new THREE.Vector4(-76, -38, 1 / 112, 1 / 104) },
        uCorridorDemEnabled: { value: 0.0 },
    };
    const patched = new Set();
    function patchMaterial(mat) {
        if (!mat || patched.has(mat) || !mat.isMeshStandardMaterial) return;
        patched.add(mat);
        const foliage = mat.userData?.roamerFoliage || null;
        const aerial = mat.userData?.roamerAerial || null;
        const wetShore = mat.userData?.roamerWetShore || null;
        const mountain = mat.userData?.roamerMountain || null;
        const heroBark = mat.userData?.roamerHeroBark || null;
        const canopy = mat.userData?.roamerCanopy || null;
        const groundBlend = mat.userData?.roamerGroundBlend || null;
        const interior = mat.userData?.roamerInterior || null;
        const relief = mat.userData?.roamerRelief || null;
        const fallingLeaf = Boolean(mat.userData?.roamerFallingLeaf);
        // Keep matte bark/terrain/mountains from catching excessive metallic PMREM highlights
        if (ultraHDR && mat.roughness >= 0.85 && !wetShore) {
            mat.envMapIntensity = mountain ? 0.42 : 0.34;
        } else if (ultraHDR && wetShore) {
            mat.envMapIntensity = 0.55;
        }
        mat.customProgramCacheKey = () => (
            `roamer-cs-v33-${ultraHDR ? 'hdr' : 'ldr'}-${foliage ? 'f' : ''}${aerial ? 'a' : ''}${wetShore ? 'w' : ''}${mountain ? 'm' : ''}${heroBark ? 'b' : ''}${canopy ? 'c' : ''}${groundBlend ? 'g' : ''}${interior ? 'i' : ''}${relief ? 'r' : ''}${fallingLeaf ? 'l' : ''}`
        );
        mat.onBeforeCompile = (shader) => {
            Object.assign(shader.uniforms, cloudFieldUniforms);
            Object.assign(shader.uniforms, valleyShadowUniforms);
            Object.assign(shader.uniforms, corridorDemUniforms);
            if (foliage) {
                shader.uniforms.uFoliageWindAmp = { value: foliage.windAmp ?? 0.10 };
                shader.uniforms.uFoliageAnchorMode = { value: foliage.anchorMode ?? 0.0 };
                shader.uniforms.uFoliageSssStrength = { value: foliage.sssStrength ?? 0.65 };
                shader.uniforms.uFoliageSssColor = {
                    value: (foliage.sssColor || new THREE.Color(0xffcf5c)).clone(),
                };
                shader.uniforms.uFoliageCuticle = { value: foliage.cuticleGain ?? 0.65 };
                shader.uniforms.uFoliageBounce = { value: foliage.bounceGain ?? 1.0 };
            }
            if (aerial) {
                shader.uniforms.uAerialStart = { value: Math.max(aerial.startDist ?? 95.0, 95.0) };
                shader.uniforms.uAerialEnd = { value: aerial.endDist ?? 1200.0 };
                shader.uniforms.uAlpenglowAmp = { value: aerial.alpenglow ?? 0.70 };
            }
            if (wetShore) {
                shader.uniforms.uWetWaterY = { value: wetShore.waterY ?? -0.35 };
                shader.uniforms.uWetDarken = { value: wetShore.darken ?? 0.90 };
                shader.uniforms.uWetSheen = { value: wetShore.sheen ?? 0.85 };
                shader.uniforms.uContactAO = { value: wetShore.contactAO ?? 0.0 };
                shader.uniforms.uRiverGravelMap = sharedRiverGravelMap;
                shader.uniforms.uRiverGravelNorm = sharedRiverGravelNorm;
            }
            if (mountain) {
                shader.uniforms.uMtnDetailTex = { value: mtnDetailTex };
                shader.uniforms.uMtnCliffMap = sharedMtnCliffMap;
                shader.uniforms.uMtnCliffNorm = sharedMtnCliffNorm;
                shader.uniforms.uMtnMossMap = sharedMtnMossMap;
                shader.uniforms.uMtnPbrEnabled = sharedMtnPbrEnabled;
                shader.uniforms.uMtnSnowAlt = { value: mountain.snowAlt ?? 205.0 };
                shader.uniforms.uMtnDetailGain = { value: mountain.detailGain ?? 1.0 };
            }
            if (heroBark) {
                const pomUni = { value: heroBark.heightTex };
                mat.userData._pomUniform = pomUni;
                shader.uniforms.uBarkHeightMap = pomUni;
                shader.uniforms.uBarkPomScale = { value: heroBark.scale ?? 0.042 };
            }
            if (canopy) {
                shader.uniforms.uCanopyDataMap = { value: canopy.map };
                shader.uniforms.uCanopyRockMap = sharedMtnCliffMap;
                shader.uniforms.uCanopyRockNorm = sharedMtnCliffNorm;
                shader.uniforms.uCanopyPbrOn = sharedMtnPbrEnabled;
            }
            if (groundBlend) {
                shader.uniforms.uGroundBlendMode = { value: groundBlend.mode ?? 1.0 };
                shader.uniforms.uGroundRainStreaks = { value: groundBlend.rainStreaks ?? 0.0 };
                shader.uniforms.uRiverGravelMap = sharedRiverGravelMap;
            }
            if (relief) {
                shader.uniforms.uReliefScale = { value: relief.scale ?? 0.045 };
                shader.uniforms.uReliefHeightMap = { value: relief.heightTex || cloudFieldUniforms.uCloudNoiseTex.value };
                shader.uniforms.uHasReliefHeight = { value: relief.heightTex ? 1.0 : 0.0 };
            }

            const needsWorldNorm = Boolean(wetShore || mountain || foliage || heroBark || canopy || groundBlend || interior || relief);
            const worldNormVarying = needsWorldNorm ? '\nvarying vec3 vRoamerWorldNormal;' : '';
            const mtnVertHeader = mountain ? '\nattribute vec3 aMtnData;\nvarying vec3 vMtnData;' : '';
            const fallingVertHeader = fallingLeaf ? '\nuniform float uTime;\nuniform vec2 uWindDir;\nattribute vec4 aLeafSeed;\nattribute vec3 aLeafParam;' : '';
            const vertHeader = foliage
                ? `#include <common>
           uniform float uTime;
           uniform vec2  uWindDir;
           uniform float uFoliageWindAmp;
           uniform float uFoliageAnchorMode;
           varying vec3  vRoamerWorldPos;${worldNormVarying}${mtnVertHeader}
           varying float vRoamerCanopyOpen;`
                : `#include <common>
           varying vec3 vRoamerWorldPos;${worldNormVarying}${mtnVertHeader}${fallingVertHeader}`;

            shader.vertexShader = shader.vertexShader.replace('#include <common>', vertHeader);

            if (foliage) {
                shader.vertexShader = shader.vertexShader.replace(
                    '#include <begin_vertex>',
                    `#include <begin_vertex>
           vec4 roamerAnchor = vec4(0.0, 0.0, 0.0, 1.0);
           #ifdef USE_INSTANCING
             roamerAnchor = instanceMatrix * roamerAnchor;
           #endif
           vec3 roamerAnchorW = (modelMatrix * roamerAnchor).xyz;
           vec2 roamerWindN = normalize(uWindDir + vec2(1e-4, 0.0));
           float roamerWindSpd = clamp(length(uWindDir) * 32.0, 0.65, 2.2);
           float roamerTreeH = smoothstep(0.12, 1.0, clamp(position.y * 0.095, 0.0, 1.0));
           float roamerBaseBend = mix(clamp(length(position) * 0.72, 0.0, 1.0), uv.y * uv.y, clamp(uFoliageAnchorMode, 0.0, 1.0));
           float roamerBend = mix(roamerBaseBend, roamerTreeH * roamerTreeH, step(1.5, uFoliageAnchorMode));
           float roamerPhase = dot(roamerAnchorW.xz, roamerWindN) * 0.32 - uTime * (1.75 * roamerWindSpd);
           float roamerGust = sin(roamerPhase) * 0.65 + sin(roamerPhase * 2.13 + roamerAnchorW.y * 0.7) * 0.35;
           float roamerFlutter = sin(uTime * 4.2 + roamerAnchorW.x * 2.7 + roamerAnchorW.z * 2.1 + position.x * 6.0) * 0.24;
           float roamerDisp = (roamerGust + roamerFlutter) * uFoliageWindAmp * roamerBend;
           transformed.x += roamerWindN.x * roamerDisp - roamerWindN.y * roamerFlutter * uFoliageWindAmp * 0.45 * roamerBend;
           transformed.z += roamerWindN.y * roamerDisp + roamerWindN.x * roamerFlutter * uFoliageWindAmp * 0.45 * roamerBend;
           transformed.y -= abs(roamerDisp) * 0.16 * roamerBend;`
                );
            } else if (heroBark) {
                // Organic corky bark flute & root-collar vertex displacement breaks ruler-straight cylinder silhouettes
                shader.vertexShader = shader.vertexShader.replace(
                    '#include <begin_vertex>',
                    `#include <begin_vertex>
           float hbMask = (1.0 - smoothstep(6.5, 13.5, position.y)) * smoothstep(0.15, 0.75, length(objectNormal.xz));
           float hbFlute = sin(position.x * 23.0 + position.z * 21.0 + sin(position.y * 1.45) * 1.35) * 0.56
                         + sin(position.x * 46.0 - position.z * 38.0 + position.y * 2.15) * 0.44;
           float hbKnot  = sin(position.y * 2.9 + position.x * 5.1) * cos(position.z * 4.7 - position.y * 1.8);
           float hbRoot  = (1.0 - smoothstep(0.2, 2.2, position.y)) * (0.5 + 0.5 * sin(position.x * 9.0 - position.z * 8.5));
           transformed += objectNormal * ((hbFlute * 0.015 + hbKnot * 0.008 + hbRoot * 0.032) * hbMask);`
                );
            } else if (fallingLeaf) {
                // 100% GPU-animated drifting & tumbling autumn poplar leaves (zero per-frame CPU matrix uploads!)
                shader.vertexShader = shader.vertexShader
                    .replace(
                        '#include <beginnormal_vertex>',
                        `#include <beginnormal_vertex>
           float flAge = (15.5 - aLeafSeed.y) + uTime * aLeafParam.x;
           float flY = 15.5 - mod(flAge, 14.2);
           float flX = aLeafSeed.x + uWindDir.x * 8.0 * sin(uTime * 0.18 + aLeafSeed.w) + sin(uTime * 1.4 + aLeafSeed.w) * 0.65;
           float flZ = aLeafSeed.z + uWindDir.y * 8.0 * cos(uTime * 0.16 + aLeafSeed.w) + cos(uTime * 1.15 + aLeafSeed.w) * 0.55;
           float flRx = sin(uTime * 1.9 + aLeafSeed.w) * 0.9;
           float flRy = uTime * aLeafParam.y + aLeafSeed.w;
           float flRz = cos(uTime * 1.6 + aLeafSeed.w) * 0.85;
           float flCx = cos(flRx), flSx = sin(flRx);
           float flCy = cos(flRy), flSy = sin(flRy);
           float flCz = cos(flRz), flSz = sin(flRz);
           mat3 flRot = mat3(
             flCy * flCz, flCy * flSz, -flSy,
             flSx * flSy * flCz - flCx * flSz, flSx * flSy * flSz + flCx * flCz, flSx * flCy,
             flCx * flSy * flCz + flSx * flSz, flCx * flSy * flSz - flSx * flCz, flCx * flCy
           );
           objectNormal = flRot * objectNormal;`
                    )
                    .replace(
                        '#include <begin_vertex>',
                        `#include <begin_vertex>
           transformed = (flRot * (transformed * aLeafParam.z)) + vec3(flX, flY, flZ);`
                    );
            }

            const worldNormAssign = needsWorldNorm
                ? `
           vec4 roamerN4 = vec4(objectNormal, 0.0);
           #ifdef USE_INSTANCING
             roamerN4 = instanceMatrix * roamerN4;
           #endif
           vRoamerWorldNormal = normalize((modelMatrix * roamerN4).xyz);`
                : '';
            const mtnVertAssign = mountain ? '\n           vMtnData = aMtnData;' : '';
            const foliageOpenAssign = foliage
                ? `
           #ifdef USE_COLOR
             vRoamerCanopyOpen = clamp(color.r, 0.25, 1.05);
           #else
             vRoamerCanopyOpen = mix(clamp(length(position) * 0.58, 0.35, 1.0), clamp(uv.y, 0.16, 1.0), clamp(uFoliageAnchorMode, 0.0, 1.0));
           #endif`
                : '';

            shader.vertexShader = shader.vertexShader.replace(
                '#include <worldpos_vertex>',
                `#include <worldpos_vertex>
           vec4 roamerWp = vec4(transformed, 1.0);
           #ifdef USE_INSTANCING
             roamerWp = instanceMatrix * roamerWp;
           #endif
           vRoamerWorldPos = (modelMatrix * roamerWp).xyz;${worldNormAssign}${mtnVertAssign}${foliageOpenAssign}`
            );

            const needsSkyUniforms = Boolean(foliage || aerial || wetShore || mountain || interior || groundBlend || heroBark);
            const fragSharedSkyUniforms = needsSkyUniforms
                ? `uniform vec3  uSkyHorizon;
           uniform vec3  uSkyHorizonWarm;
           uniform vec3  uSkyMid;
           uniform vec3  uSkyZenith;
           uniform vec3  uSunColor;
           uniform float uSunsetFactor;
           uniform vec3  uSunLin;
           uniform vec3  uSkyZenLin;
           uniform vec3  uSkyHorizLin;
           uniform vec3  uSkyMtnZenLin;`
                : '';

            const fragFoliageUniforms = foliage
                ? `varying float vRoamerCanopyOpen;
           uniform float uFoliageSssStrength;
           uniform vec3  uFoliageSssColor;
           uniform float uFoliageCuticle;
           uniform float uFoliageBounce;`
                : '';

            const fragAerialUniforms = aerial
                ? `uniform float uAerialStart;
           uniform float uAerialEnd;
           uniform float uAlpenglowAmp;`
                : '';

            const fragWorldNormDecl = needsWorldNorm ? 'varying vec3 vRoamerWorldNormal;' : '';
            const needsGravelMap = Boolean(wetShore || groundBlend);
            const fragGravelMapDecl = needsGravelMap ? 'uniform sampler2D uRiverGravelMap;' : '';
            const fragWetUniforms = wetShore
                ? `uniform float uWetWaterY;
           uniform float uWetDarken;
           uniform float uWetSheen;
           uniform float uContactAO;
           uniform sampler2D uRiverGravelNorm;`
                : '';

            const fragHeroBarkUniforms = heroBark
                ? `uniform sampler2D uBarkHeightMap;
           uniform float uBarkPomScale;`
                : '';

            const fragCanopyUniforms = canopy
                ? `uniform sampler2D uCanopyDataMap;
           uniform sampler2D uCanopyRockMap;
           uniform sampler2D uCanopyRockNorm;
           uniform float uCanopyPbrOn;`
                : '';

            const fragGroundBlendUniforms = groundBlend
                ? `uniform sampler2D uCorridorDemTex;
           uniform vec4  uCorridorDemBounds;
           uniform float uCorridorDemEnabled;
           uniform float uGroundBlendMode;
           uniform float uGroundRainStreaks;`
                : '';

            const fragReliefUniforms = relief
                ? `uniform float uReliefScale;
           uniform sampler2D uReliefHeightMap;
           uniform float uHasReliefHeight;`
                : '';

            const fragMtnUniforms = mountain
                ? `varying vec3  vMtnData;
           uniform sampler2D uMtnDetailTex;
           uniform sampler2D uMtnCliffMap;
           uniform sampler2D uMtnCliffNorm;
           uniform sampler2D uMtnMossMap;
           uniform float uMtnPbrEnabled;
           uniform float uMtnSnowAlt;
           uniform float uMtnDetailGain;`
                : '';

            const fragFoliageSss = foliage
                ? `vec3 roamerV = normalize(cameraPosition - vRoamerWorldPos);
           vec3 roamerWn = normalize(vRoamerWorldNormal);
           vec3 roamerSunN = normalize(uSunDir);
           float roamerSunUp = smoothstep(-0.04, 0.16, uSunDir.y) * (1.0 - uNightFactor * 0.92);
           float roamerDirectVis = roamerMtnSunVis * (1.0 - roamerCS * 0.80);
           float roamerOpen = clamp(vRoamerCanopyOpen, 0.25, 1.05);

           // Linear-space leaf/grass vs. neutral woody-twig separation (fixes sRGB threshold bug)
           float roamerLumaLin = dot(diffuseColor.rgb, vec3(0.28, 0.60, 0.12));
           float roamerMaxRG   = max(diffuseColor.r, diffuseColor.g);
           float roamerRelSat  = (roamerMaxRG - diffuseColor.b) / max(roamerMaxRG, 1e-4);
           float roamerLumaP   = pow(max(roamerLumaLin, 1e-5), 0.4545);
           float roamerLeafThin = clamp(
             smoothstep(0.36, 0.62, roamerRelSat) * smoothstep(0.10, 0.28, roamerLumaP),
             0.0, 1.0
           );

           // CPU-linearized live sky, sun & autumn valley-floor bounce radiance (zero fragment pows!)
           vec3 roamerSunLin    = uSunLin;
           vec3 roamerZenithLin = uSkyZenLin;
           vec3 roamerHorizLin  = uSkyHorizLin;
           vec3 roamerGroundLin = mix(vec3(0.26, 0.17, 0.07), vec3(0.42, 0.19, 0.07), uSunsetFactor) * (1.0 - uNightFactor * 0.90);

           // 1) RAGE-style 3-direction multi-bounce canopy GI (linear-calibrated to 2.35 sun; chroma lift without crushing dark leaves)
           float roamerUpF   = clamp(roamerWn.y * 0.5 + 0.5, 0.0, 1.0);
           float roamerDownF = clamp(-roamerWn.y * 0.65 + 0.35, 0.0, 1.0);
           float roamerWrap  = clamp((dot(roamerWn, roamerSunN) + 0.65) / 1.65, 0.0, 1.0);
           vec3 roamerRichAlb = max(diffuseColor.rgb + (diffuseColor.rgb - vec3(roamerLumaLin)) * 0.62, vec3(0.0));
           vec3 roamerGI = diffuseColor.rgb * (
             roamerZenithLin * (0.04 + 0.085 * roamerUpF) * roamerOpen * (1.0 - uNightFactor * 0.86)
             + roamerGroundLin * (0.06 + 0.11 * roamerDownF) * (0.55 + 0.45 * roamerDirectVis)
           ) + roamerRichAlb * roamerSunLin * (0.11 * roamerWrap * (0.35 + 0.65 * roamerOpen)) * roamerSunUp * roamerDirectVis;
           outgoingLight += roamerGI * uFoliageBounce;

           // 2) All-angle thin-leaf mesophyll transmittance (side-lit internal glow + stained-glass backlit lobe)
           vec3 roamerSssH = normalize(roamerSunN + roamerWn * 0.35);
           float roamerBt = clamp(dot(roamerV, -roamerSssH), 0.0, 1.0);
           float roamerBt2 = roamerBt * roamerBt;
           float roamerBackTight = roamerBt2 * roamerBt2;
           float roamerBackBroad = 0.20 + 0.46 * pow(clamp(dot(roamerV, -roamerSunN), 0.0, 1.0), 1.55)
                                 + 0.28 * clamp(dot(-roamerWn, roamerSunN), 0.0, 1.0);
           float roamerOptThin = roamerLeafThin * mix(0.35, 1.18, roamerOpen);
           vec3 roamerTransCol = mix(diffuseColor.rgb, roamerRichAlb, 0.70) * uFoliageSssColor;
           outgoingLight += roamerTransCol * roamerSunLin
             * (roamerBackBroad * 0.26 + roamerBackTight * 1.45)
             * uFoliageSssStrength * roamerOptThin * roamerSunUp * roamerDirectVis;

           // 3) Waxy adaxial (top-surface) cuticle Fresnel reflection & sun-glint leaf shimmer
           float roamerAdaxial = smoothstep(-0.20, 0.55, roamerWn.y);
           float roamerFr1 = max(1.0 - abs(dot(normalize(normal), normalize(vViewPosition))), 0.0);
           float roamerFr2 = roamerFr1 * roamerFr1;
           float roamerFres = roamerFr2 * roamerFr2;
           vec3 roamerHalf = normalize(roamerSunN + roamerV);
           float roamerShimmer = 0.72 + 0.28 * sin(dot(vRoamerWorldPos.xz, vec2(8.7, 11.3)) + vRoamerWorldPos.y * 5.2);
           float rLs1 = max(dot(roamerWn, roamerHalf), 0.0);
           float rLs2 = rLs1 * rLs1;
           float rLs4 = rLs2 * rLs2;
           float rLs8 = rLs4 * rLs4;
           float roamerLeafSpec = (rLs8 * rLs8 * rLs8) * roamerShimmer * 0.48 * roamerSunUp * roamerDirectVis;
           outgoingLight += (roamerHorizLin * (0.015 + 0.075 * roamerFres) * (1.0 - uNightFactor * 0.85)
             + roamerSunLin * roamerLeafSpec) * roamerAdaxial * roamerLeafThin * roamerOpen * uFoliageCuticle;`
                : '';

            // Dynamic meandering gravel-bar cobble shingle + physical PBR shoreline hydration
            const fragWetPbrPrep = wetShore
                ? `float wBendD = max(-85.0 - vRoamerWorldPos.z, 0.0);
           float wMeander = 4.8 * sin(vRoamerWorldPos.z * 0.015 + 0.35)
                          + 2.4 * cos(vRoamerWorldPos.z * 0.035 - 0.80)
                          + 1.1 * sin(vRoamerWorldPos.z * 0.072 + 1.70);
           float wRc = -42.5 + 0.0052 * wBendD * wBendD + wMeander;
           float wSlope = 0.0104 * wBendD;
           float wVarW = 21.5 + 3.6 * sin(vRoamerWorldPos.z * 0.021 - 0.50) + 1.7 * cos(vRoamerWorldPos.z * 0.053 + 1.10);
           float wRw = wVarW * min(1.45, sqrt(1.0 + wSlope * wSlope));
           float wNearRiver = 1.0 - smoothstep(wRw + 0.8, wRw + 9.5, abs(vRoamerWorldPos.x - wRc));
           float wPorous = 0.0;
           float wFilm   = 0.0;
           if (wNearRiver > 0.002 && vRoamerWorldPos.y < uWetWaterY + 1.05) {
             vec2 wN = texture2D(uCloudNoiseTex, vRoamerWorldPos.xz * 0.085).rg;
             float wNoise = wN.r * 0.26 + wN.g * 0.11;
             float wHeight = (vRoamerWorldPos.y - uWetWaterY) - wNoise;
             wPorous = (1.0 - smoothstep(-0.04, 0.58, wHeight)) * wNearRiver;
             wFilm   = (1.0 - smoothstep(-0.08, 0.30, wHeight)) * wNearRiver;
           }
           float wGravelMask = 0.0;
           float wPuddle = 0.0;
           float wPuddleRing = 0.0;
           vec2 wGravelNormXY = vec2(0.0);
           if (uContactAO > 0.01) {
             // Authentic gravelly Himalayan cobble shingle on near beach, far shingle bar & submerged riverbed!
             float zClG = clamp(vRoamerWorldPos.z, -24.0, 34.0);
             float bwCxG = 0.54 * sin(zClG * 0.145) + 0.26 * cos(zClG * 0.08 - 0.45);
             float nMeandG = smoothstep(26.0, 56.0, vRoamerWorldPos.z) * (3.2 * sin((vRoamerWorldPos.z - 26.0) * 0.042) + 1.5 * cos((vRoamerWorldPos.z - 26.0) * 0.095));
             float sMeandG = smoothstep(-19.0, -44.0, vRoamerWorldPos.z) * (2.4 * sin((vRoamerWorldPos.z + 19.0) * 0.055) + 1.1 * cos((vRoamerWorldPos.z + 19.0) * 0.11));
             float trailEdgeG = bwCxG + nMeandG + sMeandG;
             vec4 gMacroN = texture2D(uCloudNoiseTex, vRoamerWorldPos.xz * 0.014 + vec2(0.17, 0.43));
             float gNoise = gMacroN.a * 1.4;
             // Extend cool rocky gravel cleanly from meandering near trail edge -> under river -> across entire far bank!
             float nearShingle = 1.0 - smoothstep(trailEdgeG - 4.4, trailEdgeG - 1.2, vRoamerWorldPos.x + (gNoise - 0.7) * 1.5);
             // Valid ascending GLSL smoothstep(e0 < e1) prevents ANGLE undefined behavior across the far bank!
             float farShingleBar = smoothstep(wRc - wRw - 32.0, wRc - wRw - 22.0, vRoamerWorldPos.x - gNoise);
             wGravelMask = clamp(nearShingle * farShingleBar, 0.0, 1.0);
             if (wGravelMask > 0.01) {
               // Domain-warped non-periodic shingle sampling using cached noise texture (replaces 6x Simplex2D!)
               vec2 gWarp = (gMacroN.rg - 0.5) * 0.96;
               vec2 gUv1 = vRoamerWorldPos.xz * 0.21 + gWarp;
               vec2 gUv2 = mat2(0.766, -0.643, 0.643, 0.766) * vRoamerWorldPos.xz * 0.47 - gWarp * 0.75 + vec2(0.37, 0.71);
               vec2 gUv3 = mat2(0.342, 0.940, -0.940, 0.342) * vRoamerWorldPos.xz * 0.11 + gWarp * 0.35;
               vec3 gCol1 = texture2D(uRiverGravelMap, gUv1).rgb;
               vec3 gCol2 = texture2D(uRiverGravelMap, gUv2).rgb;
               float gPatch = smoothstep(0.28, 0.74, gMacroN.b);
               vec3 gravelCol = mix(gCol1, gCol2, 0.36 + 0.34 * gPatch);
               // Desaturate warm ochre gravel into authentic cool ash-grey Beas river granite + pale sand & braided damp silt
               float gLum = dot(gravelCol, vec3(0.2126, 0.7152, 0.0722));
               gravelCol = mix(vec3(gLum), gravelCol, 0.36) * vec3(0.95, 0.97, 1.04);
               float barWave = texture2D(uCloudNoiseTex, vec2((vRoamerWorldPos.x - wRc) * 0.025, vRoamerWorldPos.z * 0.0045)).r;
               // Keep pale dry sand ribbons strictly above water (y > 0.05) so underwater bed stays dark wet rock!
               float siltRibbon = smoothstep(0.62, 0.86, barWave) * smoothstep(0.05, 0.45, vRoamerWorldPos.y);
               float dampBraid  = smoothstep(0.32, 0.62, 1.0 - barWave) * smoothstep(-0.20, 0.55, vRoamerWorldPos.y);
               gravelCol = mix(gravelCol, vec3(0.28, 0.275, 0.255) * (0.86 + 0.28 * gCol2.r), siltRibbon * 0.62);
               gravelCol = mix(gravelCol, vec3(0.115, 0.112, 0.104) * (0.84 + 0.32 * gCol1.r), dampBraid * 0.45);
               gravelCol *= (0.76 + 0.40 * gMacroN.a);
               // Realistic dark wet charcoal-slate cobbles under the Beas River (kills bright tan underwater sand bug!)
               float submergeT = 1.0 - smoothstep(-0.45, 0.15, vRoamerWorldPos.y);
               float submergeDark = mix(1.0, 0.34, submergeT);
               vec3 unlitGravel = gravelCol * submergeDark * mix(vec3(1.0), vec3(0.82, 0.92, 0.96), submergeT);
               diffuseColor.rgb = mix(diffuseColor.rgb, unlitGravel, wGravelMask * 0.94);
               vec2 gnA = texture2D(uRiverGravelNorm, gUv1).rg * 2.0 - 1.0;
               vec2 gnB = texture2D(uRiverGravelNorm, gUv2).rg * 2.0 - 1.0;
               vec2 gnC = texture2D(uRiverGravelNorm, gUv3).rg * 2.0 - 1.0;
               wGravelNormXY = (gnA * 0.50 + gnB * 0.34 + gnC * 0.16) * (1.0 - siltRibbon * 0.45) * wGravelMask;

               // Braided wet-gravel mirror puddles nestled in low shoreline depressions (kills sterile sand look)
               float pudAltMask = smoothstep(-0.22, 0.04, vRoamerWorldPos.y) * (1.0 - smoothstep(0.68, 1.18, vRoamerWorldPos.y));
               if (pudAltMask > 0.01) {
                 vec2 pudUv = vec2((vRoamerWorldPos.x - wRc) * 0.036, vRoamerWorldPos.z * 0.010);
                 float p1 = texture2D(uCloudNoiseTex, pudUv + vec2(0.11, 0.37)).r;
                 float p2 = texture2D(uCloudNoiseTex, pudUv * 2.4 + vec2(0.63, 0.19)).g;
                 float pudField = p1 * 0.64 + p2 * 0.36;
                 wPuddleRing = smoothstep(0.55, 0.64, pudField) * pudAltMask * wGravelMask;
                 wPuddle     = smoothstep(0.63, 0.69, pudField) * pudAltMask * wGravelMask;
                 if (wPuddleRing > 0.005) {
                   diffuseColor.rgb *= mix(1.0, 0.48, wPuddleRing * 0.82);
                 }
               }
             }
           }
           if (wPorous > 0.004) {
             vec3 wetAlb = pow(max(diffuseColor.rgb, vec3(1e-4)), vec3(1.48)) * 0.56;
             diffuseColor.rgb = mix(diffuseColor.rgb, wetAlb, wPorous * clamp(uWetDarken, 0.0, 1.0));
           }`
                : '';

            const fragWetRough = wetShore
                ? `if (wFilm > 0.004) {
             roughnessFactor = mix(roughnessFactor, 0.11, wFilm * clamp(uWetSheen * 0.85, 0.0, 0.92));
           }
           if (wPuddleRing > 0.004) {
             roughnessFactor = mix(roughnessFactor, 0.24, wPuddleRing * 0.65);
             roughnessFactor = mix(roughnessFactor, 0.035, wPuddle);
           }`
                : '';

            const fragWetGravelNorm = wetShore
                ? `if (wGravelMask > 0.01) {
             vec3 gWn = normalize(vRoamerWorldNormal + vec3(wGravelNormXY.x * 0.95, 0.0, wGravelNormXY.y * 0.95));
             gWn = normalize(mix(gWn, vec3(0.0, 1.0, 0.0), wPuddle * 0.96));
             normal = normalize((viewMatrix * vec4(gWn, 0.0)).xyz);
           }`
                : '';

            const fragWetShoreCode = wetShore
                ? `
           if (uContactAO > 0.01) {
             // World-space anti-tiling macro breakup + dry papery leaf-carpet raking sheen
             vec2 gDriftN = texture2D(uCloudNoiseTex, vRoamerWorldPos.xz * 0.024).rg;
             float gDrift = gDriftN.r * 0.65 + gDriftN.g * 0.35;
             vec3 gMacroTint = mix(vec3(0.84, 0.82, 0.79), vec3(1.14, 1.11, 1.04), gDrift);
             outgoingLight *= mix(vec3(1.0), gMacroTint, 0.65);
             float gDryMask = (1.0 - wPorous) * (1.0 - wGravelMask) * (1.0 - smoothstep(4.5, 11.0, vRoamerWorldPos.y));
             if (gDryMask > 0.02) {
               vec3 gN = normalize(vRoamerWorldNormal);
               vec3 gV = normalize(cameraPosition - vRoamerWorldPos);
               float gGraze = pow(max(1.0 - max(dot(gN, gV), 0.0), 1e-4), 3.4);
               float gSpark = 0.65 + 0.35 * texture2D(uCloudNoiseTex, vRoamerWorldPos.xz * 0.95).b;
               float gSunUp = smoothstep(-0.02, 0.14, uSunDir.y) * (1.0 - uNightFactor * 0.90) * roamerMtnSunVis * (1.0 - roamerCS * 0.75);
               outgoingLight += diffuseColor.rgb * uSunLin * (0.08 + 0.24 * gGraze) * gSpark * gDryMask * gSunUp;
             }
             float zCl = clamp(vRoamerWorldPos.z, -24.0, 34.0);
             float bwCx = 0.54 * sin(zCl * 0.145) + 0.26 * cos(zCl * 0.08 - 0.45);
             float inBwZ = smoothstep(-19.5, -17.5, vRoamerWorldPos.z) * (1.0 - smoothstep(23.5, 25.5, vRoamerWorldPos.z));
             float underDeck = (1.0 - smoothstep(0.65, 1.38, abs(vRoamerWorldPos.x - bwCx))) * inBwZ;
             float wallX = 3.32 + 0.12 * sin(vRoamerWorldPos.z * 0.17 + 0.4);
             float wallCrease = (1.0 - smoothstep(0.0, 1.15, abs(vRoamerWorldPos.x - wallX)))
               * smoothstep(-22.5, -20.5, vRoamerWorldPos.z) * (1.0 - smoothstep(23.0, 25.0, vRoamerWorldPos.z))
               * (1.0 - smoothstep(0.95, 1.85, vRoamerWorldPos.y));
             outgoingLight *= mix(1.0, 0.56, clamp(max(underDeck * 0.80, wallCrease * 0.68), 0.0, 1.0) * uContactAO);
             // Mirror-flat dielectric Fresnel sky & sun reflections inside braided gravel puddles
             if (wPuddle > 0.01) {
               vec3 pV = normalize(cameraPosition - vRoamerWorldPos);
               vec3 pR = reflect(-pV, vec3(0.0, 1.0, 0.0));
               float pF1 = max(1.0 - max(pV.y, 0.0), 0.0);
               float pF2 = pF1 * pF1;
               float pFres = clamp(0.03 + 0.92 * (pF2 * pF2 * pF1), 0.03, 0.94);
               vec3 pSkyRefl = mix(uSkyHorizLin, uSkyZenLin, clamp(pR.y * 0.85, 0.0, 1.0)) * (1.0 - uNightFactor * 0.88);
               float pSunG = pow(max(dot(pR, normalize(uSunDir)), 0.0), 96.0) * smoothstep(-0.02, 0.14, uSunDir.y) * roamerMtnSunVis * (1.0 - roamerCS * 0.8);
               outgoingLight = mix(outgoingLight, pSkyRefl + uSunLin * pSunG * 2.4, pFres * wPuddle * 0.88);
             }
           }`
                : '';

            const fragMtnLift = mountain
                ? `// Cool Himalayan sky-dome shadow fill + subtle warm valley bounce + crisp snow shadow radiance
           vec3 mtnZenLin = uSkyMtnZenLin;
           vec3 mtnSunLin = uSunLin;
           float mtnSkyUp = clamp(mtnWn.y * 0.5 + 0.5, 0.0, 1.0);
           float mtnSunFace = clamp(dot(mtnWn, normalize(uSunDir)), 0.0, 1.0);
           float mtnDayVis = 1.0 - uNightFactor * 0.88;
           outgoingLight += diffuseColor.rgb * (
             mtnZenLin * (0.055 + 0.095 * mtnSkyUp) * roamerCanyonAO * mtnDayVis
             + vec3(0.10, 0.08, 0.045) * (1.0 - smoothstep(10.0, 115.0, mtnAlt)) * (1.0 - mtnSkyUp) * mtnDayVis
           );
           // Luminous snow scattering (cerulean-blue ambient in shaded couloirs + bright crisp sunlit snow crests)
           if (mtnSnowMask > 0.02) {
             vec3 snowShad = mtnZenLin * vec3(0.28, 0.34, 0.44) * roamerCanyonAO * mtnDayVis;
             vec3 snowLit  = mtnSunLin * 0.48 * mtnSunFace * roamerMtnSunVis * (1.0 - roamerCS * 0.78) * smoothstep(-0.02, 0.14, uSunDir.y) * mtnDayVis;
             outgoingLight += (snowShad + snowLit) * mtnSnowMask;
           }`
                : '';

            const fragAerialMix = aerial
                ? `vec3 roamerToCam = vRoamerWorldPos - cameraPosition;
           float roamerDist = length(roamerToCam);
           // Distance-only Himalayan Rayleigh scatter & black-level lift (0..95m stays 100% clear; distant ridges recede naturally)
           float roamerAirD = max(roamerDist - uAerialStart, 0.0);
           float roamerAltThin = mix(1.0, 0.74, smoothstep(60.0, 460.0, vRoamerWorldPos.y));
           float roamerRayK = mix(0.00095, 0.00135, uSunsetFactor);
           float roamerExpHaze = (1.0 - exp(-roamerAirD * roamerRayK)) * roamerAltThin;
           float roamerHazeT = clamp(roamerExpHaze * smoothstep(uAerialStart, uAerialStart + 90.0, roamerDist), 0.0, 0.78);
           if (uSunsetFactor > 0.005 && vRoamerWorldPos.y > 45.0) {
             float roamerRidgeH = smoothstep(45.0, 310.0, vRoamerWorldPos.y);
             vec3 roamerAlpen = mix(uSunColor, uSkyHorizonWarm, 0.55) * roamerRidgeH * uSunsetFactor
               * (1.0 - uNightFactor * 0.92) * roamerMtnSunVis * (1.0 - roamerCS * 0.7) * uAlpenglowAmp * 0.42;
             outgoingLight += diffuseColor.rgb * roamerAlpen;
           }
           if (roamerHazeT > 0.001) {
             vec2 roamerDirH = normalize(roamerToCam.xz + vec2(1e-4));
             vec2 roamerSunH = normalize(uSunDir.xz + vec2(1e-4));
             float roamerSunAlign = max(dot(roamerDirH, roamerSunH), 0.0);
             // Cool alpine blue-lavender Rayleigh in-scatter (lifts distant mountain blacks above foreground darks!)
             vec3 roamerCoolAir = mix(uSkyHorizon, uSkyMid, 0.34) * vec3(0.96, 0.99, 1.05);
             vec3 roamerHazeSrgb = mix(
               roamerCoolAir,
               uSkyHorizonWarm,
               clamp(pow(max(roamerSunAlign, 1e-4), 1.8) * (0.35 + 0.55 * uSunsetFactor) + uSunsetFactor * 0.20, 0.0, 1.0)
             );
             roamerHazeSrgb = mix(roamerHazeSrgb, vec3(0.05, 0.07, 0.12), uNightFactor * 0.90);
             vec3 roamerHazeLin = pow(max(roamerHazeSrgb, vec3(1e-4)), vec3(2.2)) * mix(1.0, 1.24, step(0.5, uLinearHDR));
             float roamerLift = clamp(roamerHazeT * mix(0.68, 0.82, uSunsetFactor), 0.0, 0.76);
             outgoingLight = mix(outgoingLight, roamerHazeLin, roamerLift);
           }`
                : '';

            // True 3D Ray-Box Parallax Interior Mapping for Himalayan cottage windows (shifts in perspective as you walk!)
            const fragInteriorCode = interior
                ? `
           vec3 iN = normalize(vRoamerWorldNormal);
           vec3 iV = normalize(cameraPosition - vRoamerWorldPos);
           vec3 iRay = -iV;
           vec3 roomSz = vec3(3.2, 2.75, 3.2);
           vec3 localP = fract(vRoamerWorldPos / roomSz);
           vec3 stepDir = step(vec3(0.0), iRay);
           vec3 invRay = vec3(
             1.0 / (abs(iRay.x) > 1e-4 ? iRay.x : 1e-4),
             1.0 / (abs(iRay.y) > 1e-4 ? iRay.y : 1e-4),
             1.0 / (abs(iRay.z) > 1e-4 ? iRay.z : 1e-4)
           );
           vec3 tWall = (stepDir - localP) * invRay;
           float tHit = min(tWall.x, min(tWall.y, tWall.z));
           vec3 hitP = clamp(localP + iRay * tHit, 0.0, 1.0);
           float hitFloor = step(tWall.y, min(tWall.x, tWall.z) + 1e-4) * step(iRay.y, 0.0);
           float hitCeil  = step(tWall.y, min(tWall.x, tWall.z) + 1e-4) * step(0.0, iRay.y);
           // Warm Kullu cedar-paneled cottage interior + wooden rafters + dusk lamp radiance
           float timberPlanks = 0.84 + 0.16 * sin((hitP.x + hitP.z) * 28.0);
           vec3 wallCol  = vec3(0.24, 0.16, 0.095) * (0.72 + 0.28 * hitP.y);
           vec3 floorCol = vec3(0.11, 0.07, 0.04) * timberPlanks;
           vec3 ceilCol  = vec3(0.18, 0.12, 0.07) * (0.78 + 0.22 * sin(hitP.x * 18.0));
           vec3 roomCol  = mix(wallCol, floorCol, hitFloor);
           roomCol = mix(roomCol, ceilCol, hitCeil);
           float roomAO = smoothstep(0.0, 0.18, min(hitP.y, 1.0 - hitP.y)) * (0.55 + 0.45 * exp(-tHit * 0.75));
           float duskLamp = clamp((uSunsetFactor * 0.65 + uNightFactor * 1.25 - 0.18) / 0.55, 0.0, 1.0);
           float lampPool = exp(-dot(hitP.xz - vec2(0.5), hitP.xz - vec2(0.5)) * 4.5);
           vec3 interiorLin = roomCol * roomAO * (0.28 * (1.0 - uNightFactor * 0.85) + (0.65 + 2.6 * lampPool) * vec3(1.15, 0.72, 0.34) * duskLamp);
           // Crisp dielectric glass Fresnel reflecting live Himalayan sky & warm sun glints
           vec3 iRefl = reflect(-iV, iN);
           vec3 glassRefl = mix(uSkyHorizLin, uSkyZenLin, clamp(iRefl.y * 0.7 + 0.2, 0.0, 1.0)) * (1.0 - uNightFactor * 0.86);
           float iSunG = pow(max(dot(iRefl, normalize(uSunDir)), 0.0), 64.0) * smoothstep(-0.02, 0.12, uSunDir.y) * (1.0 - uNightFactor * 0.92);
           glassRefl += uSunLin * iSunG * 1.6;
           float iF1 = max(1.0 - max(dot(iN, iV), 0.0), 0.0);
           float iF2 = iF1 * iF1;
           float glassF = clamp(0.06 + 0.76 * (iF2 * iF2 * iF1), 0.06, 0.82);
           outgoingLight = mix(interiorLin, glassRefl, glassF);`
                : '';

            // Grazing micro-fuzz (Charlie wood-fiber / dry moss / bark dust rim sheen)
            const fragMicroFuzz = (groundBlend || heroBark)
                ? `
           vec3 mfN = normalize(vRoamerWorldNormal);
           vec3 mfV = normalize(cameraPosition - vRoamerWorldPos);
           float mfG1 = max(1.0 - max(dot(mfN, mfV), 0.0), 0.0);
           float mfG2 = mfG1 * mfG1;
           float mfGrazing = mfG2 * mfG2 * 0.14;
           float mfSunUp = smoothstep(-0.02, 0.14, uSunDir.y) * (1.0 - uNightFactor * 0.90);
           vec3 mfRim = mix(uSkyHorizLin * 0.45, uSunLin * 0.85, clamp(dot(mfN, normalize(uSunDir)) * 0.5 + 0.5, 0.0, 1.0) * roamerDirectMul * mfSunUp);
           outgoingLight += (diffuseColor.rgb * 0.55 + vec3(0.035)) * mfRim * mfGrazing;`
                : '';

            shader.fragmentShader = shader.fragmentShader
                .replace(
                    '#include <common>',
                    `#include <common>
           varying vec3 vRoamerWorldPos;
           uniform float uTime;
           uniform vec3  uSunDir;
           uniform vec2  uWindDir;
           uniform float uCloudAltLow;
           uniform float uCloudScale;
           uniform float uCloudCover;
           uniform float uCloudShadowStrength;
           uniform vec3  uCloudShadowTint;
           uniform float uNightFactor;
           uniform float uLinearHDR;
           uniform float uFrameIndex;
           uniform float uFrameJitter;
           uniform sampler2D uValleyShadowTex;
           uniform vec4  uValleyShadowBounds;
           uniform float uValleyShadowEnabled;
           ${fragSharedSkyUniforms}
           ${fragWorldNormDecl}
           ${fragFoliageUniforms}
           ${fragAerialUniforms}
           ${fragGravelMapDecl}
           ${fragWetUniforms}
           ${fragHeroBarkUniforms}
           ${fragCanopyUniforms}
           ${fragGroundBlendUniforms}
           ${fragReliefUniforms}
           ${fragMtnUniforms}
           ${cloudShadowChunk}`
                )
                .replace(
                    '#include <lights_fragment_end>',
                    `#include <lights_fragment_end>
           float roamerMtnSunVis = 1.0;
           float roamerCanyonAO = 1.0;
           if (uValleyShadowEnabled > 0.5) {
             vec2 vShadUv = (vRoamerWorldPos.xz - uValleyShadowBounds.xy) * uValleyShadowBounds.zw;
             if (vShadUv.x >= 0.0 && vShadUv.x <= 1.0 && vShadUv.y >= 0.0 && vShadUv.y <= 1.0) {
               vec2 vShad = texture2D(uValleyShadowTex, vShadUv).rg;
               roamerMtnSunVis = mix(0.08, 1.0, vShad.r);
               roamerCanyonAO  = vShad.g;
             }
           }
           float roamerShadVis = clamp(uCloudShadowStrength * 1.15, 0.0, 0.95);
           float roamerCS = (uSunDir.y > 0.02 && roamerMtnSunVis > 0.09 && roamerShadVis > 0.005)
             ? roamerCloudShadow(vRoamerWorldPos, uSunDir, uCloudAltLow, uTime, uWindDir, uCloudScale, uCloudCover)
             : 0.0;
           float roamerDirectMul = roamerMtnSunVis * (1.0 - roamerCS * roamerShadVis);
           // World-space dappled overhead poplar canopy light cookie across boardwalk, leaf trail & stone wall
           if (roamerDirectMul > 0.02 && uSunDir.y > 0.05 && vRoamerWorldPos.y < 13.5 && vRoamerWorldPos.x > -7.5 && vRoamerWorldPos.x < 17.5 && vRoamerWorldPos.z > -32.0 && vRoamerWorldPos.z < 56.0) {
             float goboX = smoothstep(-7.5, -1.5, vRoamerWorldPos.x) * (1.0 - smoothstep(9.5, 17.5, vRoamerWorldPos.x));
             float goboZ = smoothstep(-32.0, -20.0, vRoamerWorldPos.z) * (1.0 - smoothstep(42.0, 56.0, vRoamerWorldPos.z));
             float goboY = 1.0 - smoothstep(6.2, 13.5, vRoamerWorldPos.y);
             float goboW = goboX * goboZ * goboY * smoothstep(0.05, 0.20, uSunDir.y) * (1.0 - uNightFactor * 0.92);
             if (goboW > 0.005) {
               vec2 goboXZ = vRoamerWorldPos.xz + uSunDir.xz * ((11.5 - vRoamerWorldPos.y) / max(uSunDir.y, 0.22));
               vec2 gDrift = uWindDir * (uTime * 0.65);
               float g1 = texture2D(uCloudNoiseTex, goboXZ * 0.052 + gDrift * 0.14).g;
               float g2 = texture2D(uCloudNoiseTex, goboXZ * 0.135 - gDrift * 0.24 + vec2(0.31, 0.67)).b;
               float dapple = smoothstep(0.28, 0.72, g1 * 0.56 + g2 * 0.44);
               roamerDirectMul *= mix(1.0, 0.32 + 0.68 * dapple, goboW * 0.76);
             }
           }
           reflectedLight.directDiffuse *= roamerDirectMul;
           reflectedLight.directSpecular *= roamerDirectMul;
           ${heroBark ? 'reflectedLight.directDiffuse *= barkPomShad; reflectedLight.directSpecular *= barkPomShad;' : ''}
           ${(relief && !heroBark) ? 'reflectedLight.directDiffuse *= relPomShad; reflectedLight.directSpecular *= relPomShad;' : ''}
           reflectedLight.indirectDiffuse *= mix(1.0, roamerCanyonAO, 0.72);
           reflectedLight.indirectSpecular *= mix(0.55, 1.0, roamerCanyonAO);`
                )
                .replace(
                    '#include <opaque_fragment>',
                    `
           ${fragFoliageSss}
           ${fragWetShoreCode}
           ${fragMicroFuzz}
           ${fragMtnLift}
           ${fragInteriorCode}
           ${fragAerialMix}
           #include <opaque_fragment>`
                );

            // Slice 5: Upgrade PCFSoftShadowMap to 12-Tap Spatiotemporal Vogel-Disk PCSS (contact-hardening soft shadows!)
            if (ultraHDR && shader.fragmentShader.includes('#include <shadowmap_pars_fragment>')) {
                const baseShadowChunk = THREE.ShaderChunk.shadowmap_pars_fragment;
                const pcfTag = '#elif defined( SHADOWMAP_TYPE_PCF_SOFT )';
                const vsmTag = '#elif defined( SHADOWMAP_TYPE_VSM )';
                const iStart = baseShadowChunk.indexOf(pcfTag);
                const iEnd = iStart >= 0 ? baseShadowChunk.indexOf(vsmTag, iStart) : -1;
                if (iStart >= 0 && iEnd > iStart) {
                    const pcssBlock = `${pcfTag}
          vec2 texelSize = vec2( 1.0 ) / shadowMapSize;
          const vec2 pcssBlocker4[4] = vec2[4](
            vec2(+0.35355, +0.00000), vec2(-0.45154, +0.41365),
            vec2(+0.06912, -0.78754), vec2(+0.56914, +0.74235)
          );
          const vec2 pcssVogel8[8] = vec2[8](
            vec2(+0.25000, +0.00000), vec2(-0.31929, +0.29249), vec2(+0.04887, -0.55688), vec2(+0.40244, +0.52492),
            vec2(-0.73853, -0.13063), vec2(+0.69961, -0.44504), vec2(-0.23400, +0.87049), vec2(-0.44627, -0.85927)
          );
          float pcssAng = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))) + uFrameJitter) * 6.2831853;
          float pcssSin = sin(pcssAng), pcssCos = cos(pcssAng);
          mat2 pcssRot = mat2(pcssCos, -pcssSin, pcssSin, pcssCos);
          vec2 pcssBaseRad = texelSize * max(shadowRadius, 1.0) * 1.45;
          vec2 pcssBlockRad = pcssBaseRad * 2.5;
          float bSum = 0.0;
          float bCnt = 0.0;
          for (int bi = 0; bi < 4; bi++) {
            vec2 bOff = (pcssRot * pcssBlocker4[bi]) * pcssBlockRad;
            float bd = unpackRGBAToDepth(texture2D(shadowMap, shadowCoord.xy + bOff));
            if (bd < shadowCoord.z - 0.0004) {
              bSum += bd;
              bCnt += 1.0;
            }
          }
          // Dual early-out: skips all 8 PCF taps on open sunlit pixels AND deep solid-shadow pixels!
          float centerVis = texture2DCompare(shadowMap, shadowCoord.xy, shadowCoord.z);
          if (bCnt < 0.5 && centerVis > 0.5) {
            shadow = 1.0;
          } else if (bCnt > 3.5 && centerVis < 0.5) {
            shadow = 0.0;
          } else {
            float penumbra = (bCnt > 0.5) ? clamp((shadowCoord.z - (bSum / bCnt)) * 38.0, 0.36, 2.75) : 0.55;
            vec2 pRad = pcssBaseRad * penumbra;
            float sSum = 0.0;
            for (int si = 0; si < 8; si++) {
              vec2 sOff = (pcssRot * pcssVogel8[si]) * pRad;
              sSum += texture2DCompare(shadowMap, shadowCoord.xy + sOff, shadowCoord.z);
            }
            shadow = sSum * 0.125;
          }
`;
                    const patchedShadowChunk = baseShadowChunk.slice(0, iStart) + pcssBlock + baseShadowChunk.slice(iEnd);
                    shader.fragmentShader = shader.fragmentShader.replace('#include <shadowmap_pars_fragment>', patchedShadowChunk);
                }
                // Back-face PCSS early-out on opaque materials (skips all 12 shadow taps whenever N·L <= 0)
                if (!foliage && shader.fragmentShader.includes('#include <lights_fragment_begin>')) {
                    const baseLightsBegin = THREE.ShaderChunk.lights_fragment_begin;
                    const shadowCond = 'directLight.visible && receiveShadow';
                    if (baseLightsBegin && baseLightsBegin.includes(shadowCond)) {
                        shader.fragmentShader = shader.fragmentShader.replace(
                            '#include <lights_fragment_begin>',
                            baseLightsBegin.replaceAll(
                                shadowCond,
                                'directLight.visible && receiveShadow && dot( geometryNormal, directLight.direction ) > 0.001'
                            )
                        );
                    }
                }
            }
            if (wetShore) {
                shader.fragmentShader = shader.fragmentShader
                    .replace('#include <map_fragment>', `#include <map_fragment>\n           ${fragWetPbrPrep}`)
                    .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>\n           ${fragWetRough}`)
                    .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>\n           ${fragWetGravelNorm}`);
            }

            if (relief && !heroBark) {
                // 8-Step Binary-Refined Relief Parallax + 4-Step Sun Self-Shadowing (stone wall & boardwalk planks)
                const relBlock = `
           vec2 relUv = vMapUv;
           float relPomShad = 1.0;
           #ifdef USE_MAP
           float relDist = length(cameraPosition - vRoamerWorldPos);
           if (relDist < 18.0) {
             vec3 rN = normalize(vRoamerWorldNormal);
             vec3 rV = normalize(cameraPosition - vRoamerWorldPos);
             vec3 dp1 = dFdx(vRoamerWorldPos);
             vec3 dp2 = dFdy(vRoamerWorldPos);
             vec2 duv1 = dFdx(vMapUv);
             vec2 duv2 = dFdy(vMapUv);
             vec3 dp2perp = cross(dp2, rN);
             vec3 dp1perp = cross(rN, dp1);
             vec3 rT = dp2perp * duv1.x + dp1perp * duv2.x;
             vec3 rB = dp2perp * duv1.y + dp1perp * duv2.y;
             float rInvMax = inversesqrt(max(dot(rT, rT), dot(rB, rB)) + 1e-8);
             mat3 rTbn = mat3(rT * rInvMax, rB * rInvMax, rN);
             vec3 rVTan = normalize(vec3(dot(rV, rTbn[0]), dot(rV, rTbn[1]), max(dot(rV, rTbn[2]), 0.28)));
             float rFade = 1.0 - smoothstep(11.0, 18.0, relDist);
             vec2 rDelta = (rVTan.xy / rVTan.z) * (uReliefScale * rFade) * 0.125;
             float rLayer = 1.0;
             vec2 rCur = vMapUv;
             float rH = (uHasReliefHeight > 0.5)
               ? textureLod(uReliefHeightMap, rCur, 0.0).r
               : clamp(dot(textureLod(map, rCur, 0.0).rgb, vec3(0.30, 0.59, 0.11)) * 1.45, 0.0, 1.0);
             for (int ri = 0; ri < 8; ri++) {
               if (rLayer <= rH) break;
               rCur -= rDelta;
               rH = (uHasReliefHeight > 0.5)
                 ? textureLod(uReliefHeightMap, rCur, 0.0).r
                 : clamp(dot(textureLod(map, rCur, 0.0).rgb, vec3(0.30, 0.59, 0.11)) * 1.45, 0.0, 1.0);
               rLayer -= 0.125;
             }
             // 3-step binary refinement for crisp stone & plank-crack silhouettes
             vec2 rHalf = rDelta * 0.5;
             float rHalfL = 0.0625;
             for (int bi = 0; bi < 3; bi++) {
               if (rLayer > rH) { rCur -= rHalf; rLayer -= rHalfL; }
               else             { rCur += rHalf; rLayer += rHalfL; }
               rH = (uHasReliefHeight > 0.5)
                 ? textureLod(uReliefHeightMap, rCur, 0.0).r
                 : clamp(dot(textureLod(map, rCur, 0.0).rgb, vec3(0.30, 0.59, 0.11)) * 1.45, 0.0, 1.0);
               rHalf *= 0.5; rHalfL *= 0.5;
             }
             relUv = rCur;
             // 4-step micro self-shadowing along uSunDir across protruding stones & plank edges
             vec3 rSunW = normalize(uSunDir);
             vec3 rLTan = vec3(dot(rSunW, rTbn[0]), dot(rSunW, rTbn[1]), max(dot(rSunW, rTbn[2]), 0.20));
             vec2 rSStep = (rLTan.xy / rLTan.z) * (uReliefScale * 0.85 * rFade) * 0.25;
             float rOcc = 0.0;
             for (int si = 1; si <= 4; si++) {
               vec2 sUv = relUv + rSStep * float(si);
               float sh = (uHasReliefHeight > 0.5)
                 ? textureLod(uReliefHeightMap, sUv, 0.0).r
                 : clamp(dot(textureLod(map, sUv, 0.0).rgb, vec3(0.30, 0.59, 0.11)) * 1.45, 0.0, 1.0);
               rOcc = max(rOcc, (sh - rH - float(si) * 0.14) * 2.4);
             }
             relPomShad = clamp(1.0 - rOcc * rFade * 0.72, 0.30, 1.0);
           }
           #endif`;
                const relMapChunk   = THREE.ShaderChunk.map_fragment.replace(/vMapUv/g, 'relUv');
                const relRoughChunk = THREE.ShaderChunk.roughnessmap_fragment.replace(/vRoughnessMapUv/g, 'relUv');
                const relNormChunk  = THREE.ShaderChunk.normal_fragment_maps.replace(/vNormalMapUv/g, 'relUv');
                shader.fragmentShader = shader.fragmentShader
                    .replace('#include <map_fragment>', `${relBlock}\n${relMapChunk}`)
                    .replace('#include <roughnessmap_fragment>', relRoughChunk)
                    .replace('#include <normal_fragment_maps>', relNormChunk);
            }

            if (groundBlend) {
                // World-Space Terrain-to-Object Seamless Blending + Moss Cap + Architectural Rain Weathering
                shader.fragmentShader = shader.fragmentShader.replace(
                    '#include <map_fragment>',
                    `#include <map_fragment>
           if (uCorridorDemEnabled > 0.5) {
             vec2 gbUv = (vRoamerWorldPos.xz - uCorridorDemBounds.xy) * uCorridorDemBounds.zw;
             if (gbUv.x >= 0.004 && gbUv.x <= 0.996 && gbUv.y >= 0.004 && gbUv.y <= 0.996) {
               float gbGroundY = texture2D(uCorridorDemTex, gbUv).r;
               float gbH = vRoamerWorldPos.y - gbGroundY;
               vec3 gbWn = normalize(vRoamerWorldNormal);
               vec2 gbN = texture2D(uCloudNoiseTex, vRoamerWorldPos.xz * 0.14 + vec2(vRoamerWorldPos.y * 0.07, 0.21)).rg;
               float gbBreak = (gbN.r - 0.5) * 0.22;
               if (uGroundBlendMode < 1.5) {
                 // Mode 1: River boulders & 3D cobbles fuse into damp 2K shingle + mossy top caps
                 float skirt = 1.0 - smoothstep(-0.04, 0.24, gbH + gbBreak * 0.7);
                 vec3 shCol = texture2D(uRiverGravelMap, vRoamerWorldPos.xz * 0.25).rgb * 0.84;
                 diffuseColor.rgb = mix(diffuseColor.rgb, shCol, skirt * 0.68);
                 diffuseColor.rgb *= mix(0.64, 1.0, smoothstep(-0.02, 0.20, gbH));
                 float topMoss = smoothstep(0.60, 0.88, gbWn.y) * smoothstep(0.22, 0.58, gbH) * smoothstep(0.42, 0.76, gbN.g);
                 diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.068, 0.095, 0.042), topMoss * 0.62);
               } else if (uGroundBlendMode < 2.5) {
                 // Mode 2: Stone walls, stucco & boardwalk posts get capillary splash, moss creep & rain-drip weathering
                 float splash = 1.0 - smoothstep(-0.05, 0.46, gbH + gbBreak);
                 diffuseColor.rgb *= mix(1.0, 0.58, splash * 0.78);
                 float wallMoss = (1.0 - smoothstep(0.02, 0.55, gbH + gbBreak * 1.2)) * smoothstep(0.36, 0.74, gbN.g);
                 diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.062, 0.088, 0.040), wallMoss * 0.58);
                 if (uGroundRainStreaks > 0.5 && abs(gbWn.y) < 0.45) {
                   float streak = texture2D(uCloudNoiseTex, vec2((vRoamerWorldPos.x + vRoamerWorldPos.z) * 0.26, vRoamerWorldPos.y * 0.032)).b;
                   float grime = smoothstep(0.48, 0.84, streak) * 0.22;
                   diffuseColor.rgb *= (1.0 - grime);
                 }
               } else {
                 // Mode 3: Hero poplar trunks, roots & driftwood blend into mossy leaf-mulch collar
                 float collar = 1.0 - smoothstep(-0.06, 0.58, gbH + gbBreak * 1.1);
                 vec3 mulch = mix(vec3(0.085, 0.068, 0.042), vec3(0.058, 0.082, 0.038), gbN.g);
                 diffuseColor.rgb = mix(diffuseColor.rgb, mulch, collar * 0.62);
                 diffuseColor.rgb *= mix(0.62, 1.0, smoothstep(-0.04, 0.34, gbH));
               }
             }
           }`
                );
            }

            if (heroBark) {
                // Foreground Poplar Steep POM (6 linear steps + 3-step micro self-shadowing within 16m!)
                const pomBlock = `
           vec2 pomUv = vMapUv;
           float barkPomShad = 1.0;
           float pomDist = length(cameraPosition - vRoamerWorldPos);
           if (pomDist < 16.0) {
             vec3 pN = normalize(vRoamerWorldNormal);
             vec3 pV = normalize(cameraPosition - vRoamerWorldPos);
             vec3 dp1 = dFdx(vRoamerWorldPos);
             vec3 dp2 = dFdy(vRoamerWorldPos);
             vec2 duv1 = dFdx(vMapUv);
             vec2 duv2 = dFdy(vMapUv);
             vec3 dp2perp = cross(dp2, pN);
             vec3 dp1perp = cross(pN, dp1);
             vec3 pT = dp2perp * duv1.x + dp1perp * duv2.x;
             vec3 pB = dp2perp * duv1.y + dp1perp * duv2.y;
             float invMax = inversesqrt(max(dot(pT, pT), dot(pB, pB)) + 1e-8);
             mat3 tbn = mat3(pT * invMax, pB * invMax, pN);
             vec3 vTan = normalize(vec3(dot(pV, tbn[0]), dot(pV, tbn[1]), max(dot(pV, tbn[2]), 0.25)));
             float pomFade = 1.0 - smoothstep(9.0, 16.0, pomDist);
             vec2 deltaUv = (vTan.xy / vTan.z) * (uBarkPomScale * pomFade) * (1.0 / 6.0);
             float layerH = 1.0;
             vec2 curUv = vMapUv;
             float curH = textureLod(uBarkHeightMap, curUv, 0.0).r;
             for (int pi = 0; pi < 6; pi++) {
               if (layerH <= curH) break;
               curUv -= deltaUv;
               curH = textureLod(uBarkHeightMap, curUv, 0.0).r;
               layerH -= (1.0 / 6.0);
             }
             pomUv = curUv;
             // 3-step self-shadowing across deep corky poplar bark ridges
             vec3 lDirW = normalize(uSunDir);
             vec3 lTan = vec3(dot(lDirW, tbn[0]), dot(lDirW, tbn[1]), max(dot(lDirW, tbn[2]), 0.18));
             vec2 sStep = (lTan.xy / lTan.z) * (uBarkPomScale * 0.72 * pomFade) * 0.333;
             float occ = 0.0;
             for (int si = 1; si <= 3; si++) {
               float sh = textureLod(uBarkHeightMap, pomUv + sStep * float(si), 0.0).r;
               occ = max(occ, (sh - curH - float(si) * 0.16) * 2.2);
             }
             barkPomShad = clamp(1.0 - occ * pomFade * 0.65, 0.38, 1.0);
           }`;
                const pomMapChunk   = THREE.ShaderChunk.map_fragment.replace(/vMapUv/g, 'pomUv');
                const pomRoughChunk = THREE.ShaderChunk.roughnessmap_fragment.replace(/vRoughnessMapUv/g, 'pomUv');
                const pomNormChunk  = THREE.ShaderChunk.normal_fragment_maps.replace(/vNormalMapUv/g, 'pomUv');
                shader.fragmentShader = shader.fragmentShader
                    .replace('#include <map_fragment>', `${pomBlock}\n${pomMapChunk}`)
                    .replace('#include <roughnessmap_fragment>', pomRoughChunk)
                    .replace('#include <normal_fragment_maps>', pomNormChunk);
            }

            if (canopy) {
                // Copernicus Nagwain 2K Triplanar Rock Detail + 3D Parallax Conifer Canopy + Nagwain Terracotta
                shader.fragmentShader = shader.fragmentShader
                    .replace(
                        '#include <map_fragment>',
                        `#include <map_fragment>
           vec4 cData = texture2D(uCanopyDataMap, vMapUv);
           float cHeight = cData.r;
           float cCavAO  = cData.g;
           float cRock   = cData.b;
           vec3 cWn = normalize(vRoamerWorldNormal);
           vec3 cTw = abs(cWn);
           cTw = cTw * cTw * cTw;
           cTw /= max(cTw.x + cTw.y + cTw.z, 1e-4);
           vec3 cRockNormPert = vec3(0.0);
           float cStrataShad = 1.0;
           if (uCanopyPbrOn > 0.5) {
             // Virtual 3D Cliff-Strata Raymarching (6 view steps + 3 sun shadow steps -> infinite-res gneiss ledges!)
             vec3 cView = normalize(cameraPosition - vRoamerWorldPos);
             vec3 cP = vRoamerWorldPos;
             float cCliffMask = clamp((1.0 - cHeight * 1.15) * (0.28 + 0.72 * cRock), 0.0, 1.0);
             if (cCliffMask > 0.05) {
               vec3 cStep = -cView * 1.65;
               float cCurH = 1.0;
               float cF = 0.0;
               for (int ci = 0; ci < 6; ci++) {
                 float stWave = 0.5 + 0.5 * sin((cP.y * 0.24 + cP.z * 0.042 - cP.x * 0.036) + texture2D(uCloudNoiseTex, cP.xz * 0.0042).r * 3.8);
                 float crag = texture2D(uCloudNoiseTex, vec2(cP.z * 0.011, cP.y * 0.014)).g;
                 cF = clamp(stWave * 0.58 + crag * 0.42, 0.0, 1.0);
                 if (cCurH <= cF) break;
                 cP += cStep;
                 cCurH -= 0.1667;
               }
               // 3-step analytical self-shadow march along uSunDir across virtual cliff ledges
               vec3 cSunStep = normalize(uSunDir) * 2.8;
               float cOcc = 0.0;
               for (int cs = 1; cs <= 3; cs++) {
                 vec3 sp = cP + cSunStep * float(cs);
                 float sWave = 0.5 + 0.5 * sin((sp.y * 0.24 + sp.z * 0.042 - sp.x * 0.036) + texture2D(uCloudNoiseTex, sp.xz * 0.0042).r * 3.8);
                 float sCrag = texture2D(uCloudNoiseTex, vec2(sp.z * 0.011, sp.y * 0.014)).g;
                 float sF = clamp(sWave * 0.58 + sCrag * 0.42, 0.0, 1.0);
                 cOcc = max(cOcc, (sF - cF - float(cs) * 0.12) * 2.1);
               }
               cStrataShad = mix(1.0, clamp(1.0 - cOcc * 0.62, 0.42, 1.0), cCliffMask);
             }
             vec3 rX = texture2D(uCanopyRockMap, vec2(cP.z * 0.016, cP.y * 0.020)).rgb;
             vec3 rZ = texture2D(uCanopyRockMap, vec2(cP.x * 0.016, cP.y * 0.020)).rgb;
             vec3 rY = texture2D(uCanopyRockMap, cP.xz * 0.015).rgb;
             vec3 rockScan = rX * cTw.x + rY * cTw.y + rZ * cTw.z;
             float rockLuma = dot(rockScan, vec3(0.30, 0.58, 0.12));
             // Inject crisp fractured gneiss micro-contrast onto the 30m satellite mesh
             diffuseColor.rgb *= mix(0.58, 1.34, clamp(rockLuma * 2.35, 0.0, 1.0));
             diffuseColor.rgb = mix(diffuseColor.rgb, rockScan * vec3(0.86, 0.77, 0.70), cRock * 0.52);
             diffuseColor.rgb *= cStrataShad;
             vec2 rnX = texture2D(uCanopyRockNorm, vec2(cP.z * 0.016, cP.y * 0.020)).rg * 2.0 - 1.0;
             vec2 rnZ = texture2D(uCanopyRockNorm, vec2(cP.x * 0.016, cP.y * 0.020)).rg * 2.0 - 1.0;
             cRockNormPert = (vec3(0.0, rnX.y, rnX.x) * cTw.x + vec3(rnZ.x, rnZ.y, 0.0) * cTw.z) * (0.55 + 0.85 * cRock);
           }
           // Authentic warm Nagwain dusty terracotta-ochre ribs + cool slate crevices
           float cWarmMask = clamp(1.0 - cHeight * 1.10, 0.0, 1.0);
           vec3 nagwainTerr = vec3(0.26, 0.155, 0.105) * (0.78 + 0.44 * cCavAO);
           diffuseColor.rgb = mix(diffuseColor.rgb, mix(diffuseColor.rgb * vec3(1.24, 0.94, 0.78), nagwainTerr, 0.34), cWarmMask * (1.0 - cRock * 0.48));
           diffuseColor.rgb *= mix(0.58, 1.06, cCavAO);
           float cCrownLit = 1.0;
           if (cHeight > 0.04) {
             vec3 cV = normalize(cameraPosition - vRoamerWorldPos);
             vec2 cParOff = -cV.xz * (cHeight * 0.012);
             vec2 cUvBase = vRoamerWorldPos.xz * 0.018 + cParOff;
             float cN1 = texture2D(uCloudNoiseTex, cUvBase).g;
             float cN2 = texture2D(uCloudNoiseTex, vRoamerWorldPos.xz * 0.052 + cParOff * 2.0 + vec2(0.23, 0.61)).b;
             float cCrown = cN1 * 0.55 + cN2 * 0.45;
             float cSunTap = texture2D(uCloudNoiseTex, cUvBase + normalize(uSunDir.xz + vec2(1e-4)) * 0.016).g;
             cCrownLit = clamp(0.64 + (cN1 - cSunTap) * 1.55, 0.34, 1.28);
             vec3 cForest = mix(vec3(0.032, 0.052, 0.026), vec3(0.088, 0.115, 0.056), smoothstep(0.22, 0.80, cCrown));
             float cDense = smoothstep(0.06, 0.62, cHeight * (0.65 + 0.65 * cCrown));
             diffuseColor.rgb = mix(diffuseColor.rgb, cForest * cCrownLit, cDense * 0.88);
           }`
                    )
                    .replace(
                        '#include <normal_fragment_maps>',
                        `#include <normal_fragment_maps>
           if (uCanopyPbrOn > 0.5) {
             vec3 cPert = cRockNormPert * 0.82 * (1.0 - cHeight * 0.62);
             cPert -= cWn * dot(cPert, cWn);
             vec3 cFinalWn = normalize(cWn + cPert);
             normal = normalize(mix(normal, normalize((viewMatrix * vec4(cFinalWn, 0.0)).xyz), 0.68));
           }`
                    );
            }

            if (foliage) {
                // Preserve outward spherical bent normals on DoubleSide foliage cards (fixes pitch-black backface split)
                shader.fragmentShader = shader.fragmentShader.replace(
                    '#include <normal_fragment_begin>',
                    `#include <normal_fragment_begin>
           #ifdef DOUBLE_SIDED
             normal = normalize(vNormal);
             nonPerturbedNormal = normal;
           #endif`
                );
                // Screen-space derivative alpha sharpening keeps distant twigs & leaves crisp under alphaToCoverage
                shader.fragmentShader = shader.fragmentShader.replace(
                    '#include <alphatest_fragment>',
                    `diffuseColor.a = clamp((diffuseColor.a - alphaTest) / max(fwidth(diffuseColor.a), 0.055) + 0.5, 0.0, 1.0);
           #include <alphatest_fragment>`
                );
            }

            if (mountain) {
                shader.fragmentShader = shader.fragmentShader
                    .replace(
                        '#include <map_fragment>',
                        `#include <map_fragment>
           vec3 mtnWn = normalize(vRoamerWorldNormal);
           float mtnSlope = 1.0 - clamp(mtnWn.y, 0.0, 1.0);
           float mtnAlt = vRoamerWorldPos.y;
           float mtnGully = vMtnData.x;
           float mtnScree = vMtnData.y;
           float mtnCavAO = vMtnData.z;
           float mtnCamDist = length(cameraPosition - vRoamerWorldPos);
           float mtnDistFade = 1.0 - smoothstep(180.0, 1280.0, mtnCamDist);

           // 3-scale true world-space triplanar fractured Himalayan gneiss, tilted strata & micro-scree
           vec3 mtnAbsN = abs(mtnWn);
           vec3 mtnAbsN2 = mtnAbsN * mtnAbsN;
           vec3 mtnTw = mtnAbsN2 * mtnAbsN2;
           mtnTw /= max(mtnTw.x + mtnTw.y + mtnTw.z, 1e-4);

           // Macro scale (~105m tectonic strata & broad scrub belts)
           vec4 mtnSX = texture2D(uMtnDetailTex, vec2(vRoamerWorldPos.z * 0.0095, (vRoamerWorldPos.y + vRoamerWorldPos.z * 0.15) * 0.0135));
           vec4 mtnSZ = texture2D(uMtnDetailTex, vec2(vRoamerWorldPos.x * 0.0095, (vRoamerWorldPos.y - vRoamerWorldPos.x * 0.13) * 0.0135));
           vec4 mtnSY = texture2D(uMtnDetailTex, vRoamerWorldPos.xz * 0.0085);
           vec4 mtnMacro = mtnSX * mtnTw.x + mtnSY * mtnTw.y + mtnSZ * mtnTw.z;

           // Meso scale (~26m angular cliff crags & boulders)
           vec4 mtnMX = texture2D(uMtnDetailTex, vec2(vRoamerWorldPos.z * 0.038, (vRoamerWorldPos.y + vRoamerWorldPos.z * 0.10) * 0.044));
           vec4 mtnMZ = texture2D(uMtnDetailTex, vec2(vRoamerWorldPos.x * 0.038, (vRoamerWorldPos.y - vRoamerWorldPos.x * 0.09) * 0.044));
           vec4 mtnMY = texture2D(uMtnDetailTex, vRoamerWorldPos.xz * 0.034);
           vec4 mtnMeso = mtnMX * mtnTw.x + mtnMY * mtnTw.y + mtnMZ * mtnTw.z;

           // Micro scale (~7.5m crisp rock grain & tussock stipple)
           vec4 mtnFine = mix(
             texture2D(uMtnDetailTex, vRoamerWorldPos.xz * 0.13),
             texture2D(uMtnDetailTex, vec2(vRoamerWorldPos.z * 0.13, vRoamerWorldPos.y * 0.14)),
             smoothstep(0.18, 0.58, mtnSlope)
           );

           // 1) Fractured Himalayan granite, weathered slate & warm sunlit quartzite strata
           vec3 mtnCliffSlate = vec3(0.155, 0.160, 0.166);
           vec3 mtnCliffGran  = vec3(0.295, 0.278, 0.254);
           vec3 mtnCliffOchre = vec3(0.375, 0.305, 0.222);
           float mtnStrataBand = smoothstep(0.24, 0.78, mtnMacro.b * 0.58 + mtnMeso.b * 0.42);
           vec3 mtnCliff = mix(mtnCliffSlate, mtnCliffGran, mtnStrataBand);
           mtnCliff = mix(mtnCliff, mtnCliffOchre, smoothstep(0.50, 0.86, mtnMeso.b * 0.6 + mtnFine.b * 0.4) * 0.56);

           // Dual-scale 2K photogrammetry cliff rock & alpine moss scans via triplanar projection
           vec3 mtnCliffNormPert = vec3(0.0);
           if (uMtnPbrEnabled > 0.5) {
             vec3 cX1 = texture2D(uMtnCliffMap, vec2(vRoamerWorldPos.z * 0.014, vRoamerWorldPos.y * 0.018)).rgb;
             vec3 cZ1 = texture2D(uMtnCliffMap, vec2(vRoamerWorldPos.x * 0.014, vRoamerWorldPos.y * 0.018)).rgb;
             vec3 cY1 = texture2D(uMtnCliffMap, vRoamerWorldPos.xz * 0.013).rgb;
             vec3 cX2 = texture2D(uMtnCliffMap, vec2(vRoamerWorldPos.z * 0.044 + 0.31, vRoamerWorldPos.y * 0.052)).rgb;
             vec3 cZ2 = texture2D(uMtnCliffMap, vec2(vRoamerWorldPos.x * 0.044 + 0.31, vRoamerWorldPos.y * 0.052)).rgb;
             vec3 cliffMacro = cX1 * mtnTw.x + cY1 * mtnTw.y + cZ1 * mtnTw.z;
             vec3 cliffMeso  = cX2 * mtnTw.x + cY1 * mtnTw.y + cZ2 * mtnTw.z;
             vec3 cliffScan  = mix(cliffMacro, cliffMeso, 0.42) * 0.78;
             mtnCliff = mix(mtnCliff, cliffScan, 0.82);

             vec2 cnX = (texture2D(uMtnCliffNorm, vec2(vRoamerWorldPos.z * 0.014, vRoamerWorldPos.y * 0.018)).rg * 2.0 - 1.0) * 0.65
                      + (texture2D(uMtnCliffNorm, vec2(vRoamerWorldPos.z * 0.044 + 0.31, vRoamerWorldPos.y * 0.052)).rg * 2.0 - 1.0) * 0.55;
             vec2 cnZ = (texture2D(uMtnCliffNorm, vec2(vRoamerWorldPos.x * 0.014, vRoamerWorldPos.y * 0.018)).rg * 2.0 - 1.0) * 0.65
                      + (texture2D(uMtnCliffNorm, vec2(vRoamerWorldPos.x * 0.044 + 0.31, vRoamerWorldPos.y * 0.052)).rg * 2.0 - 1.0) * 0.55;
             mtnCliffNormPert = vec3(0.0, cnX.y, cnX.x) * mtnTw.x + vec3(cnZ.x, cnZ.y, 0.0) * mtnTw.z;
           }

           // 2) Kullu mountain dry ochre-olive grass & dusty alpine soil (matches image_35a5bc)
           vec3 mtnGrassWarm = vec3(0.315, 0.260, 0.175);
           vec3 mtnGrassGold = vec3(0.415, 0.345, 0.225);
           vec3 mtnGrassDry  = vec3(0.235, 0.218, 0.162);
           vec3 mtnGrass = mix(mtnGrassDry, mtnGrassWarm, smoothstep(0.18, 0.72, mtnMacro.a));
           mtnGrass = mix(mtnGrass, mtnGrassGold, smoothstep(0.42, 0.84, mtnMeso.a * 0.62 + mtnFine.a * 0.38) * 0.75);
           if (uMtnPbrEnabled > 0.5) {
             vec3 mossScan = texture2D(uMtnMossMap, vRoamerWorldPos.xz * 0.022).rgb;
             mtnGrass = mix(mtnGrass, mossScan * vec3(0.68, 0.66, 0.44), 0.56);
           }

           // 3) Multi-scale scattered Himalayan pine/deodar canopy stipple across folded slopes & gullies (image_35a5bc)
           vec2 mtnCanopyUv = vRoamerWorldPos.xz * 0.048 + vec2(vRoamerWorldPos.y * 0.012, -vRoamerWorldPos.y * 0.009);
           float mtnGroveN  = texture2D(uMtnDetailTex, vRoamerWorldPos.xz * 0.012 + vec2(0.17, 0.43)).a;
           float mtnCrownN  = texture2D(uMtnDetailTex, mtnCanopyUv).a;
           float mtnSpeckN  = texture2D(uMtnDetailTex, vRoamerWorldPos.xz * 0.155).a;
           // Directional micro-shadow offset behind tree-crown clumps adds rich peppered forest relief
           float mtnCrownSh = texture2D(uMtnDetailTex, mtnCanopyUv - normalize(uSunDir.xz + vec2(1e-4)) * 0.14).a;
           float mtnPineLit = clamp(0.68 + (mtnCrownN - mtnCrownSh) * 1.45, 0.34, 1.24);
           vec3 mtnPineDeep = vec3(0.044, 0.076, 0.042);
           vec3 mtnPineSage = vec3(0.108, 0.148, 0.078);
           vec3 mtnPineAut  = vec3(0.185, 0.152, 0.078);
           vec3 mtnScrub = mix(mtnPineDeep, mtnPineSage, smoothstep(0.30, 0.78, mtnSpeckN));
           mtnScrub = mix(mtnScrub, mtnPineAut, smoothstep(0.66, 0.90, mtnMeso.a) * (1.0 - smoothstep(45.0, 190.0, mtnAlt)) * 0.55);
           mtnScrub *= mtnPineLit;

           // 4) Pale dusty talus / scree chutes & alluvial fans collecting below cliffs
           vec3 mtnScreeCol = vec3(0.320, 0.295, 0.258) * (0.78 + 0.42 * mtnFine.b);

           float mtnRockMask  = smoothstep(0.20, 0.50, mtnSlope + (mtnMacro.b - 0.5) * 0.26 + (mtnMeso.b - 0.5) * 0.18 - mtnScree * 0.16);
           float mtnTreeLine  = 1.0 - smoothstep(260.0, 410.0, mtnAlt);
           float mtnGullyWood = smoothstep(0.14, 0.54, mtnGully) * mtnTreeLine * smoothstep(0.24, 0.68, mtnCrownN * 0.65 + mtnSpeckN * 0.35);
           float mtnSlopePine = mtnTreeLine * (1.0 - smoothstep(0.30, 0.56, mtnSlope))
             * smoothstep(0.32, 0.72, mtnGroveN * 0.44 + mtnCrownN * 0.34 + mtnSpeckN * 0.22);
           float mtnScrubMask = clamp(max(mtnGullyWood * 0.90, mtnSlopePine * 0.86), 0.0, 0.92);
           float mtnScreeMask = smoothstep(0.16, 0.58, mtnScree) * (1.0 - smoothstep(0.42, 0.70, mtnSlope));

           vec3 mtnCol = mix(mtnGrass, mtnScreeCol, mtnScreeMask * 0.78);
           mtnCol = mix(mtnCol, mtnCliff, mtnRockMask * 0.88);
           mtnCol = mix(mtnCol, mtnScrub, mtnScrubMask * (1.0 - mtnRockMask * 0.55));

           // Crisp glacial snow-filled couloirs & wind-scoured exposed dark rock ribs on high Himalayan peaks
           float mtnSnowLine = uMtnSnowAlt + (mtnMacro.b - 0.5) * 44.0 - mtnGully * 52.0;
           float mtnSnowAltF = smoothstep(mtnSnowLine, mtnSnowLine + 76.0, mtnAlt);
           float mtnSnowHold = (1.0 - smoothstep(0.36, 0.66, mtnSlope - mtnGully * 0.18)) * smoothstep(0.24, 0.62, mtnMeso.b + mtnGully * 0.35);
           float mtnSnowMask = clamp(mtnSnowAltF * mtnSnowHold, 0.0, 1.0);
           mtnCol = mix(mtnCol, vec3(0.84, 0.88, 0.94), mtnSnowMask * 0.92);

           // Sculptural ravine cavity AO + crisp rock fissure micro-contrast (never crushes slopes to black)
           mtnCol *= mix(0.46, 1.08, mtnCavAO) * (0.80 + 0.34 * mtnFine.b);
           diffuseColor.rgb = mtnCol;`
                    )
                    .replace(
                        '#include <roughnessmap_fragment>',
                        `#include <roughnessmap_fragment>
           roughnessFactor = mix(0.95, 0.78, mtnRockMask);
           roughnessFactor = mix(roughnessFactor, 0.64, mtnSnowMask);`
                    )
                    .replace(
                        '#include <normal_fragment_maps>',
                        `#include <normal_fragment_maps>
           // True 3-plane world-space triplanar normal perturbation (crisp 3D sunlit strata ledges on every cliff face!)
           vec2 sX = (mtnSX.rg * 2.0 - 1.0) * 0.56 + (mtnMX.rg * 2.0 - 1.0) * (0.42 + 0.30 * mtnDistFade);
           vec2 sZ = (mtnSZ.rg * 2.0 - 1.0) * 0.56 + (mtnMZ.rg * 2.0 - 1.0) * (0.42 + 0.30 * mtnDistFade);
           vec2 sY = (mtnSY.rg * 2.0 - 1.0) * 0.50 + (mtnMY.rg * 2.0 - 1.0) * (0.38 + 0.25 * mtnDistFade);
           vec3 pX = vec3(0.0, sX.y, sX.x);
           vec3 pZ = vec3(sZ.x, sZ.y, 0.0);
           vec3 pY = vec3(sY.x, 0.0, sY.y);
           vec3 mtnPert = (pX * mtnTw.x + pY * mtnTw.y + pZ * mtnTw.z) * mix(0.34, 0.92, mtnRockMask);
           mtnPert += mtnCliffNormPert * (0.78 * (0.25 + 0.75 * mtnRockMask) * uMtnPbrEnabled);
           mtnPert *= mix(1.0, 0.38, mtnSnowMask) * uMtnDetailGain;
           mtnPert -= mtnWn * dot(mtnPert, mtnWn);
           vec3 mtnFinalWn = normalize(mtnWn + mtnPert);
           normal = normalize((viewMatrix * vec4(mtnFinalWn, 0.0)).xyz);`
                    );
            }
        };
        mat.needsUpdate = true;
    }

    function repatchMaterial(mat) {
        if (!mat || !mat.isMeshStandardMaterial) return;
        patched.delete(mat);
        patchMaterial(mat);
    }

    // 4. Single-Pass iGPU Ultra-Realistic Beas River Shader (Mipmapped Dual-Phase Flow Normals, Analytical Valley Reflection, Depth Refraction & Caustics)
    function upgradeRiverMaterial(riverObj, boulderList = [], fogDensity = 0.00175) {
        if (!riverObj?.mesh) return null;
        const waterNormTex = createWaterNormalTexture();

        // Slice 2: True Oblique-Clipped Planar Reflection + DepthTexture Beer-Lambert Refraction
        if (ultraHDR && hdrComposer && renderer) {
            opticalRiver = createOpticalBeasRiver({
                renderer,
                scene,
                riverObj,
                waterNormTex,
                boulderList,
                cloudUniforms: cloudFieldUniforms,
                valleyShadowUniforms,
                cloudShadowChunk,
                waterY: -0.35,
                width: window.innerWidth,
                height: window.innerHeight,
                pixelRatio: renderer.getPixelRatio(),
            });
            riverObj.mesh.layers.set(1); // Rendered in Pass 4 after opaqueRT Color+Depth copy
            return opticalRiver.material;
        }
        const { tex: riverDataTex, zBounds: riverZBounds } = bakeRiverDataTexture(boulderList);

        const sharedKeys = [
            'uTime', 'uSunDir', 'uWindDir', 'uWindOffset',
            'uCloudAltLow', 'uCloudScale', 'uCloudCover', 'uCloudShadowStrength',
            'uCloudNoiseTex', 'uCloudSeed', 'uCloudShape', 'uCloudDynamics',
            'uSkyZenith', 'uSkyMid', 'uSkyHorizon', 'uSkyHorizonWarm',
            'uSunColor', 'uCloudLit', 'uCloudUnderlit', 'uCloudShadow', 'uCloudRimColor',
            'uSunsetFactor', 'uNightFactor', 'uMoonDir', 'uLinearHDR',
            'uCloudPre0', 'uCloudPre1', 'uCloudPre2', 'uCloudPreM2',
        ];
        const riverUniforms = {
            uRiverDataTex: { value: riverDataTex },
            uWaterNormTex: { value: waterNormTex },
            uRiverZBounds: { value: riverZBounds },
            uFogDensity: { value: fogDensity },
            uValleyShadowTex: valleyShadowUniforms.uValleyShadowTex,
            uValleyShadowBounds: valleyShadowUniforms.uValleyShadowBounds,
            uValleyShadowEnabled: valleyShadowUniforms.uValleyShadowEnabled,
        };
        for (const k of sharedKeys) {
            if (cloudFieldUniforms[k]) riverUniforms[k] = cloudFieldUniforms[k];
        }

        const riverMat = new THREE.ShaderMaterial({
            transparent: false,
            depthWrite: true,
            depthTest: true,
            side: THREE.DoubleSide,
            uniforms: riverUniforms,
            vertexShader: /* glsl */ `
                uniform float uTime;
                varying vec3 vWorldPos;
                float riverCenterX(float z) {
                    float d = max(-85.0 - z, 0.0);
                    float meander = 4.8 * sin(z * 0.015 + 0.35)
                                  + 2.4 * cos(z * 0.035 - 0.80)
                                  + 1.1 * sin(z * 0.072 + 1.70);
                    return -42.5 + 0.0052 * d * d + meander;
                }
                float riverHalfW(float z) {
                    float d = max(-85.0 - z, 0.0);
                    float s = 0.0104 * d;
                    float varW = 21.5 + 3.6 * sin(z * 0.021 - 0.50) + 1.7 * cos(z * 0.053 + 1.10);
                    return varW * min(1.45, sqrt(1.0 + s * s));
                }
                void main() {
                    vec4 wp = modelMatrix * vec4(position, 1.0);
                    float rc = riverCenterX(wp.z);
                    float rw = riverHalfW(wp.z);
                    float edgeDist = max(rw - abs(wp.x - rc), 0.0);
                    float channelMask = smoothstep(0.0, 5.0, edgeDist);
                    float swell = sin(wp.z * 0.38 + uTime * 3.2) * cos(wp.x * 0.25 + uTime * 1.5);
                    float chop  = sin(wp.z * 1.15 + wp.x * 0.62 + uTime * 5.4);
                    wp.y += (swell * 0.032 + chop * 0.012) * channelMask;
                    vWorldPos = wp.xyz;
                    gl_Position = projectionMatrix * viewMatrix * wp;
                }
            `,
            fragmentShader: /* glsl */ `
                uniform float uTime;
                uniform vec3  uSunDir;
                uniform vec2  uWindDir;
                uniform float uCloudAltLow;
                uniform float uCloudScale;
                uniform float uCloudCover;
                uniform float uCloudShadowStrength;
                uniform vec3  uSkyZenith;
                uniform vec3  uSkyMid;
                uniform vec3  uSkyHorizon;
                uniform vec3  uSkyHorizonWarm;
                uniform vec3  uSunColor;
                uniform vec3  uCloudLit;
                uniform vec3  uCloudUnderlit;
                uniform vec3  uCloudShadow;
                uniform vec3  uCloudRimColor;
                uniform float uSunsetFactor;
                uniform float uNightFactor;
                uniform vec3  uMoonDir;
                uniform float uLinearHDR;
                uniform float uFogDensity;
                uniform sampler2D uRiverDataTex;
                uniform sampler2D uWaterNormTex;
                uniform vec2  uRiverZBounds;
                uniform sampler2D uValleyShadowTex;
                uniform vec4  uValleyShadowBounds;
                uniform float uValleyShadowEnabled;
                varying vec3  vWorldPos;

                ${cloudShadowChunk}

                float riverCenterX(float z) {
                    float d = max(-85.0 - z, 0.0);
                    float meander = 4.8 * sin(z * 0.015 + 0.35)
                                  + 2.4 * cos(z * 0.035 - 0.80)
                                  + 1.1 * sin(z * 0.072 + 1.70);
                    return -42.5 + 0.0052 * d * d + meander;
                }

                float riverHalfW(float z) {
                    float d = max(-85.0 - z, 0.0);
                    float s = 0.0104 * d;
                    float varW = 21.5 + 3.6 * sin(z * 0.021 - 0.50) + 1.7 * cos(z * 0.053 + 1.10);
                    return varW * min(1.45, sqrt(1.0 + s * s));
                }

                void main() {
                    float rc = riverCenterX(vWorldPos.z);
                    float rw = riverHalfW(vWorldPos.z);
                    vec2 rUv = vec2(
                        clamp((vWorldPos.x - (rc - rw)) / (2.0 * rw), 0.0, 1.0),
                        clamp((vWorldPos.z - uRiverZBounds.x) / max(uRiverZBounds.y - uRiverZBounds.x, 1.0), 0.0, 1.0)
                    );
                    vec4 rData = texture2D(uRiverDataTex, rUv);
                    float bowWave  = rData.r;
                    float wakeMask = rData.g;
                    float shallow  = rData.b;
                    float turb     = rData.a;
                    float flowSpeed = mix(1.42, 0.78, shallow);
                    float dist = length(cameraPosition - vWorldPos);
                    float distAA = smoothstep(22.0, 210.0, dist);

                    // 3-scale multi-directional glacial river chop (dual-phase Valve flow + diagonal rapid chop + capillary sparkle)
                    vec2 flowCoord = vec2((vWorldPos.x - rc) * (28.0 / rw), vWorldPos.z);
                    float phNoise = texture2D(uWaterNormTex, flowCoord * 0.028).a;
                    float t0 = fract(uTime * 0.28 + phNoise);
                    float t1 = fract(t0 + 0.5);
                    float phBlend = abs(2.0 * t0 - 1.0);
                    vec2 steer = vec2(sin(flowCoord.x * 0.38 + flowCoord.y * 0.14) * (0.18 + 0.46 * turb), 1.0) * flowSpeed;
                    vec4 w0 = texture2D(uWaterNormTex, flowCoord * vec2(0.115, 0.088) + steer * (t0 * 1.85));
                    vec4 w1 = texture2D(uWaterNormTex, flowCoord * vec2(0.115, 0.088) + steer * (t1 * 1.85));
                    vec4 wMain = mix(w0, w1, phBlend);

                    // Diagonal cross-chop breaks up flat horizontal streaks into lively churning rapids
                    vec2 diagCoord = mat2(0.866, 0.50, -0.50, 0.866) * flowCoord;
                    vec4 wChop = texture2D(uWaterNormTex, diagCoord * 0.21 + vec2(0.26, 0.88) * (uTime * 0.52 * flowSpeed));
                    vec4 wCap  = texture2D(uWaterNormTex, vWorldPos.xz * 0.48 + vec2(0.0, uTime * 0.74 * flowSpeed) - uWindDir * (uTime * 3.0));

                    vec2 nMain = wMain.xy * 2.0 - 1.0;
                    vec2 nChopRaw = wChop.xy * 2.0 - 1.0;
                    vec2 nChop = mat2(0.866, -0.50, 0.50, 0.866) * nChopRaw;
                    vec2 nCap  = wCap.xy * 2.0 - 1.0;
                    vec2 nSlope = nMain * 0.44 + nChop * 0.36 + nCap * (0.24 * (1.0 - distAA * 0.65));
                    float chopGain = mix(0.88 + shallow * 0.22 + turb * 0.58 + bowWave * 0.65, 0.36, distAA);
                    vec3 N = normalize(vec3(nSlope.x * chopGain, 1.0, nSlope.y * chopGain));
                    float hC = wMain.a * 0.46 + wChop.a * 0.34 + wCap.a * 0.20;

                    vec3 V = normalize(cameraPosition - vWorldPos);
                    vec3 sun = normalize(uSunDir);
                    vec3 moon = dot(uMoonDir, uMoonDir) > 1e-4 ? normalize(uMoonDir) : vec3(-0.415, 0.356, -0.837);
                    vec3 R = reflect(-V, N);
                    float rElev = clamp(R.y, 0.0, 1.0);
                    float sunUp = smoothstep(-0.04, 0.06, sun.y) * (1.0 - uNightFactor * 0.94);

                    // 1:1 slanted overhead cloud shadows sweeping across the river
                    float cShadow = roamerCloudShadow(vWorldPos, sun, uCloudAltLow, uTime, uWindDir, uCloudScale, uCloudCover);
                    float shadAmp = clamp(uCloudShadowStrength * 1.15, 0.0, 0.85) * (1.0 - uNightFactor * 0.85);
                    float mtnSunVis = 1.0;
                    if (uValleyShadowEnabled > 0.5) {
                        vec2 vShadUv = (vWorldPos.xz - uValleyShadowBounds.xy) * uValleyShadowBounds.zw;
                        if (vShadUv.x >= 0.0 && vShadUv.x <= 1.0 && vShadUv.y >= 0.0 && vShadUv.y <= 1.0) {
                            mtnSunVis = texture2D(uValleyShadowTex, vShadUv).r;
                        }
                    }
                    float directVis = mtnSunVis * (1.0 - cShadow * shadAmp);

                    // Live SkySpectrum + overhead volumetric cloud reflection
                    vec2 rH = normalize(R.xz + vec2(1e-5));
                    vec2 sH = normalize(sun.xz + vec2(1e-5));
                    float sunAlign = max(dot(rH, sH), 0.0);
                    float warmBand = pow(max(sunAlign, 1e-4), mix(2.2, 1.35, uSunsetFactor)) * exp(-rElev * mix(4.8, 2.5, uSunsetFactor));
                    vec3 horizCol = mix(uSkyHorizon, uSkyHorizonWarm, clamp(warmBand * (0.45 + 0.55 * uSunsetFactor) + uSunsetFactor * 0.22, 0.0, 1.0));
                    vec3 skyRefl = mix(horizCol, uSkyMid, smoothstep(0.0, 0.34, rElev));
                    skyRefl = mix(skyRefl, uSkyZenith, smoothstep(0.24, 0.85, rElev));

                    float tCloud = min(max(uCloudAltLow - vWorldPos.y, 300.0) / max(R.y, 0.08), 32000.0);
                    float cReflDens = roamerCloudDensityAt(vWorldPos.xz + R.xz * tCloud, uTime, uWindDir, uCloudScale, uCloudCover);
                    vec3 cReflLit = mix(uCloudLit, uCloudUnderlit, uSunsetFactor * (0.55 + 0.45 * sunAlign));
                    vec3 cReflCol = mix(uCloudShadow, cReflLit, 0.42 + 0.52 * sunAlign);
                    cReflCol = mix(cReflCol, vec3(0.08, 0.11, 0.19), uNightFactor * 0.86);
                    skyRefl = mix(skyRefl, cReflCol, smoothstep(0.08, 0.72, cReflDens) * 0.58 * (1.0 - smoothstep(14000.0, 32000.0, tCloud)));

                    // Zero-pass analytical reflection of sunlit Kullu massif, snow-capped backdrop & far autumn woodland
                    vec3 envRefl = skyRefl;
                    float westMask = smoothstep(-0.04, -0.34, R.x);
                    if (westMask > 0.005) {
                        float rayZ = vWorldPos.z + (R.z / min(R.x, -0.10)) * (-165.0 - vWorldPos.x);
                        float bell = 0.72 + 0.44 * exp(-pow((rayZ - 18.0) / 145.0, 2.0));
                        float vCut = mix(1.0, 0.40, smoothstep(120.0, 420.0, rayZ));
                        float ridgeY = 0.30 * bell * vCut * (0.90 + 0.12 * sin(rayZ * 0.032));
                        float mtnCov = (1.0 - smoothstep(ridgeY - 0.05, ridgeY + 0.03, rElev)) * westMask;
                        vec3 mtnCol = mix(vec3(0.34, 0.32, 0.27), vec3(0.58, 0.50, 0.40), clamp(rElev / max(ridgeY, 0.08), 0.0, 1.0));
                        mtnCol = mix(mtnCol, mtnCol * mix(vec3(1.0), uSkyHorizonWarm * 1.15, 0.55), uSunsetFactor);
                        mtnCol = mix(mtnCol, vec3(0.05, 0.07, 0.12), uNightFactor * 0.90);
                        mtnCol = mix(mtnCol, horizCol, 0.34);
                        envRefl = mix(envRefl, mtnCol, mtnCov * 0.62);
                        float bankDist = max(vWorldPos.x - (rc - rw - 6.0), 8.0);
                        float treeAng = clamp(9.5 / bankDist, 0.035, 0.19);
                        float treeCov = (1.0 - smoothstep(treeAng * 0.65, treeAng * 1.15, rElev)) * westMask;
                        vec3 treeCol = mix(vec3(0.24, 0.27, 0.18), vec3(0.46, 0.39, 0.24), wMain.a);
                        treeCol = mix(treeCol, treeCol * uSkyHorizonWarm, uSunsetFactor * 0.48);
                        treeCol = mix(treeCol, vec3(0.04, 0.05, 0.08), uNightFactor * 0.92);
                        envRefl = mix(envRefl, treeCol, treeCov * 0.64);
                    }
                    float eastMask = smoothstep(0.08, 0.42, R.x);
                    if (eastMask > 0.005) {
                        float eastCov = (1.0 - smoothstep(0.06, 0.22, rElev)) * eastMask;
                        vec3 eastCol = mix(vec3(0.26, 0.25, 0.17), vec3(0.42, 0.35, 0.22), wChop.a);
                        eastCol = mix(eastCol, vec3(0.04, 0.05, 0.08), uNightFactor * 0.90);
                        envRefl = mix(envRefl, eastCol, eastCov * 0.56);
                    }

                    // Crystal-clear shallow cobble refraction, dancing sunlit caustics & glacial Beer-Lambert absorption
                    float waterDepth = mix(2.15, 0.06, shallow);
                    float rayThick = waterDepth / max(V.y, 0.20);
                    vec2 refrCoord = flowCoord + N.xz * min(waterDepth * 0.48, 0.62);
                    float cobbleA = texture2D(uWaterNormTex, refrCoord * 0.52).a;
                    float cobbleB = texture2D(uWaterNormTex, refrCoord * 1.24 + vec2(0.37, 0.61)).a;
                    float cobbleMask = smoothstep(0.24, 0.78, cobbleA * 0.58 + cobbleB * 0.42);
                    vec3 bedCol = mix(vec3(0.13, 0.16, 0.17), vec3(0.39, 0.37, 0.32), cobbleMask);
                    float cDiff = abs(wMain.a - wChop.a);
                    float caustic = pow(max(1.0 - cDiff * 2.35, 0.0), 4.2) * (1.0 - smoothstep(0.15, 1.85, waterDepth));
                    bedCol += uSunColor * caustic * 0.74 * sunUp * directVis * (1.0 - distAA * 0.72);
                    vec3 absorb = exp(-rayThick * vec3(1.05, 0.44, 0.37));
                    // Iconic icy Himalayan glacier teal-slate water body (matches 192312)
                    vec3 deepScatter = vec3(0.09, 0.23, 0.28) * mix(vec3(1.0), mix(uSkyHorizonWarm, vec3(0.78, 0.64, 0.60), 0.45), uSunsetFactor * 0.38);
                    // Subsurface turquoise crest glow on choppy sunlit rapid peaks
                    float crestGlow = smoothstep(0.58, 0.90, hC) * (0.25 + 0.75 * turb) * sunUp * directVis;
                    vec3 bodyCol = mix(deepScatter, bedCol * mix(0.64, 1.0, directVis), absorb) + vec3(0.07, 0.19, 0.20) * crestGlow * 0.55;
                    bodyCol *= mix(1.0, 0.18, uNightFactor);

                    // Physical Schlick Fresnel (F0=0.02 preserves glacial teal clarity at steep view angles)
                    float ndv = max(dot(N, V), 0.0);
                    float fresnel = 0.02 + 0.98 * pow(max(1.0 - ndv, 1e-4), 4.5);
                    vec3 waterCol = mix(bodyCol, envRefl * mix(0.78, 1.0, directVis), clamp(fresnel * 0.88 + 0.04, 0.04, 0.88));

                    // Distance-AA sparkling V-notch sun glitter trail + night moon shimmer
                    vec3 Hsun = normalize(sun + V);
                    float ndh = max(dot(N, Hsun), 0.0);
                    float specPow = mix(260.0, 52.0, distAA);
                    float tightGlint = pow(max(ndh, 1e-4), specPow) * mix(2.25, 0.78, distAA);
                    float broadPath  = pow(max(ndh, 1e-4), mix(32.0, 14.0, uSunsetFactor)) * (0.22 + 0.88 * uSunsetFactor);
                    vec3 glintCol = mix(uSunColor, uCloudRimColor, uSunsetFactor * 0.55);
                    waterCol += glintCol * (tightGlint + broadPath) * sunUp * directVis;

                    float moonUp = smoothstep(0.02, 0.16, moon.y) * smoothstep(0.28, 0.82, uNightFactor);
                    if (moonUp > 0.01) {
                        vec3 Hmoon = normalize(moon + V);
                        float mDotH = max(dot(N, Hmoon), 1e-4);
                        float mSpec = pow(mDotH, 140.0) * 0.95 + pow(mDotH, 22.0) * 0.16;
                        waterCol += vec3(0.76, 0.84, 0.98) * mSpec * moonUp;
                    }

                    // Crisp webbed lacy Beas River whitewater rapids, sharp boulder splash & delicate shoreline meniscus
                    float foamWeb = wMain.b * 0.48 + wChop.b * 0.34 + wCap.b * 0.18;
                    float bowSplash = smoothstep(0.22, 0.68, bowWave * 1.25 + foamWeb * 0.38) * smoothstep(0.12, 0.48, bowWave);
                    float wakeLace  = smoothstep(0.36, 0.76, wakeMask * 0.92 + foamWeb * 0.62) * smoothstep(0.08, 0.35, wakeMask);
                    float rapidCrest = smoothstep(0.58, 0.80, hC * 0.54 + foamWeb * 0.46) * (0.34 + 0.66 * turb) * (1.0 - smoothstep(0.75, 0.96, shallow));
                    float shoreMeniscus = smoothstep(0.84, 0.99, shallow) * smoothstep(0.42, 0.76, foamWeb);
                    float foam = clamp(max(max(bowSplash, wakeLace * 0.88), max(rapidCrest * 0.82, shoreMeniscus * 0.68)), 0.0, 0.96);

                    vec3 foamDay = mix(vec3(0.88, 0.91, 0.93), uCloudLit, 0.52);
                    vec3 foamCol = mix(foamDay, mix(uCloudUnderlit, uCloudRimColor, 0.45), uSunsetFactor * 0.72);
                    foamCol = mix(foamCol, vec3(0.14, 0.18, 0.28), uNightFactor * 0.88) * mix(0.65, 1.0, directVis);
                    waterCol = mix(waterCol, foamCol, foam * 0.90);

                    // Match SkySpectrumController horizon fog 1:1 into the V-cut mist
                    vec3 fogCol = mix(uSkyHorizon, uSkyHorizonWarm, 0.30);
                    float fd = dist * uFogDensity;
                    float fogF = 1.0 - exp(-(fd * fd));
                    waterCol = mix(waterCol, fogCol, clamp(fogF, 0.0, 1.0));

                    if (uLinearHDR > 0.5) {
                        waterCol = pow(max(waterCol, vec3(0.0)), vec3(2.2)) * mix(1.32, 1.15, uSunsetFactor);
                        // Physical HDR specular river sparkles bloom naturally under AgX
                        vec3 glintLin = pow(max(glintCol, vec3(0.0)), vec3(2.2));
                        waterCol += glintLin * (tightGlint * 1.85 + broadPath * 0.45) * sunUp * directVis * (1.0 - clamp(fogF, 0.0, 1.0));
                    }

                    gl_FragColor = vec4(waterCol, 1.0);
                }
            `,
        });

        // Re-link live cloudFieldUniforms wrappers so uTime/sky/clouds update every frame
        for (const k of sharedKeys) {
            if (cloudFieldUniforms[k]) riverMat.uniforms[k] = cloudFieldUniforms[k];
        }

        if (riverObj.material) riverObj.material.dispose();
        riverObj.mesh.frustumCulled = false;
        riverObj.mesh.renderOrder = 0;
        riverObj.mesh.material = riverMat;
        riverObj.material = riverMat;
        return riverMat;
    }

    // 5. Phase 5 Drifting Glacial River Mist & Rapid Spray Wisps (1 Instanced Draw Call, GPU-Animated)
    let riverMistMesh = null;
    function createRiverMist(targetScene, fogDensity = 0.00175) {
        const sharedKeys = [
            'uTime', 'uSunDir', 'uWindDir', 'uSkyHorizon', 'uSkyHorizonWarm',
            'uSunColor', 'uSunsetFactor', 'uNightFactor', 'uLinearHDR', 'uCloudNoiseTex',
        ];
        const mistUniforms = { uFogDensity: { value: fogDensity } };
        for (const k of sharedKeys) {
            if (cloudFieldUniforms[k]) mistUniforms[k] = cloudFieldUniforms[k];
        }

        const mistMat = new THREE.ShaderMaterial({
            transparent: true,
            depthWrite: false,
            depthTest: true,
            side: THREE.DoubleSide,
            uniforms: mistUniforms,
            vertexShader: /* glsl */ `
                uniform float uTime;
                varying vec2 vUv;
                varying vec3 vWorldPos;
                varying float vSeed;
                varying float vLife;
                void main() {
                    vUv = uv;
                    vec3 center = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
                    float sx = length(vec3(instanceMatrix[0][0], instanceMatrix[0][1], instanceMatrix[0][2]));
                    float sy = length(vec3(instanceMatrix[1][0], instanceMatrix[1][1], instanceMatrix[1][2]));
                    float seed = fract(sin(dot(center.xz, vec2(12.9898, 78.233))) * 43758.5453);
                    float cyc = fract(seed + uTime * (0.020 + seed * 0.012));
                    vec3 wCenter = center;
                    wCenter.z -= (cyc - 0.5) * 18.0;
                    wCenter.x += sin(uTime * 0.42 + seed * 6.2831) * 1.4;
                    wCenter.y += cyc * 1.25;
                    vec3 camRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
                    vec3 camUp    = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
                    vec3 wp = wCenter + camRight * (position.x * sx) + camUp * (position.y * sy);
                    vWorldPos = wp;
                    vSeed = seed;
                    vLife = sin(cyc * 3.14159265);
                    gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
                }
            `,
            fragmentShader: /* glsl */ `
                uniform float uTime;
                uniform vec3  uSunDir;
                uniform vec3  uSkyHorizon;
                uniform vec3  uSkyHorizonWarm;
                uniform vec3  uSunColor;
                uniform float uSunsetFactor;
                uniform float uNightFactor;
                uniform float uFogDensity;
                uniform float uLinearHDR;
                varying vec2  vUv;
                varying vec3  vWorldPos;
                varying float vSeed;
                varying float vLife;

                uniform sampler2D uCloudNoiseTex;

                void main() {
                    vec2 q = vUv * 2.0 - 1.0;
                    float r2 = dot(q, q);
                    if (r2 >= 1.0) discard;
                    float softDisc = (1.0 - r2) * (1.0 - r2);
                    vec2 wN = texture2D(uCloudNoiseTex, vUv * 0.42 + vec2(vSeed * 1.7, -uTime * 0.025)).rg;
                    float wisp = wN.r * 0.65 + wN.g * 0.35;
                    float mask = softDisc * smoothstep(0.24, 0.84, wisp) * vLife;

                    vec3 V = normalize(cameraPosition - vWorldPos);
                    vec3 sun = normalize(uSunDir);
                    float fwdScat = pow(max(dot(V, -sun), 1e-4), 3.6) * smoothstep(-0.04, 0.14, sun.y) * (1.0 - uNightFactor * 0.92);
                    vec3 baseCol = mix(mix(uSkyHorizon, vec3(0.86, 0.91, 0.95), 0.45), uSkyHorizonWarm, uSunsetFactor * 0.72);
                    baseCol += uSunColor * fwdScat * (0.28 + 0.55 * uSunsetFactor);
                    baseCol = mix(baseCol, vec3(0.14, 0.19, 0.29), uNightFactor * 0.85);

                    if (uLinearHDR > 0.5) {
                        baseCol = pow(max(baseCol, vec3(0.0)), vec3(2.2)) * mix(1.38, 1.25, uSunsetFactor);
                    }
                    float dist = length(cameraPosition - vWorldPos);
                    float nearFade = smoothstep(6.0, 22.0, dist);
                    float fd = dist * uFogDensity;
                    float farFade = exp(-(fd * fd) * 0.55);
                    float alpha = clamp(mask * nearFade * farFade * mix(0.055, 0.15, uSunsetFactor), 0.0, 0.16);
                    if (alpha < 0.004) discard;
                    gl_FragColor = vec4(baseCol, alpha);
                }
            `,
        });
        for (const k of sharedKeys) {
            if (cloudFieldUniforms[k]) mistMat.uniforms[k] = cloudFieldUniforms[k];
        }

        const count = 36;
        const mistGeo = new THREE.PlaneGeometry(1, 1);
        const inst = new THREE.InstancedMesh(mistGeo, mistMat, count);
        inst.frustumCulled = false;
        inst.renderOrder = 5;
        if (ultraHDR) inst.layers.set(1); // Rendered cleanly over Optical Beas River
        inst.userData.skipClay = true;

        const dummy = new THREE.Object3D();
        let seed = 55103;
        const rand = () => {
            seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
            return seed / 4294967296;
        };
        for (let i = 0; i < count; i++) {
            const isGorgeHaze = i >= 26;
            const z = isGorgeHaze ? (95.0 + rand() * 215.0) : (-145.0 + rand() * 340.0);
            const rc = riverCenterX(z);
            const rw = riverHalfW(z);
            const x = rc + (rand() * 2.0 - 1.0) * (isGorgeHaze ? rw * 1.15 : rw * 0.82);
            const y = isGorgeHaze ? (2.2 + rand() * 8.5) : (0.15 + rand() * 2.3);
            const sx = isGorgeHaze ? (24.0 + rand() * 28.0) : (9.5 + rand() * 14.0);
            const sy = isGorgeHaze ? (6.5 + rand() * 8.0) : (2.4 + rand() * 3.2);
            dummy.position.set(x, y, z);
            dummy.rotation.set(0, 0, 0);
            dummy.scale.set(sx, sy, 1.0);
            dummy.updateMatrix();
            inst.setMatrixAt(i, dummy.matrix);
        }
        inst.instanceMatrix.needsUpdate = true;
        targetScene.add(inst);
        riverMistMesh = inst;
        return inst;
    }

    if (patchShadows) {
        scene.traverse((obj) => {
            if (!obj.isMesh || obj === domeMesh) return;
            const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
            mats.forEach(patchMaterial);
        });
    }

    // Load real 2K photogrammetry PBR scans asynchronously & hot-swap onto tagged scene materials
    let octaForestSystem = null;
    let gaussianSplatSystem = null;
    let sdfBoulderSystem = null;
    let microPropsSystem = null;
    let loadedPbrPack = null;
    if (ultraHDR && renderer && valleyGroup && typeof sampleValleyY === 'function') {
        gaussianSplatSystem = createStochasticGaussianSplatSystem({
            scene,
            parentGroup: valleyGroup,
            camera,
            sampleValleyY,
            cloudUniforms: cloudFieldUniforms,
            valleyShadowUniforms,
            cloudShadowChunk,
            patchMaterial,
            detailTextures: {
                map: sharedMtnCliffMap,
                normalMap: sharedMtnCliffNorm,
                enabled: sharedMtnPbrEnabled,
            },
            width: window.innerWidth,
            height: window.innerHeight,
            pixelRatio: renderer.getPixelRatio(),
        });
        if (sunDirLight) {
            gaussianSplatSystem.syncLights(sunDirLight.intensity, skyController._hemiLight?.intensity ?? 0.45);
        }

        const maxAnisoInit = Math.min(8, renderer.capabilities.getMaxAnisotropy());
        createSDFBoulderSystem({
            parentGroup: valleyGroup,
            sampleValleyY,
            shoalBoulders,
            cloudUniforms: cloudFieldUniforms,
            valleyShadowUniforms,
            corridorDemUniforms,
            cloudShadowChunk,
            sharedRiverGravelMap,
        }).then((sys) => {
            sdfBoulderSystem = sys;
            if (sys && sunDirLight) sys.syncLights(sunDirLight.intensity, skyController._hemiLight?.intensity ?? 0.45);
            if (sys && loadedPbrPack) sys.setPBRPack(loadedPbrPack);
            pendingShadowRefresh = true;
        }).catch((err) => console.warn('[UltraSDF] SDF boulders skipped:', err));

        createMicroPropsAndDecals({
            parentGroup: valleyGroup,
            sampleValleyY,
            cloudUniforms: cloudFieldUniforms,
            valleyShadowUniforms,
            cloudShadowChunk,
            patchMaterial,
            maxAnisotropy: maxAnisoInit,
        }).then((sys) => {
            microPropsSystem = sys;
            if (sys && sunDirLight) sys.syncLights(sunDirLight.intensity, skyController._hemiLight?.intensity ?? 0.45);
            pendingShadowRefresh = true;
        }).catch((err) => console.warn('[UltraProps] Micro props skipped:', err));
    }
    if (ultraHDR && renderer) {
        const maxAniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
        loadHimalayanPBRPack(maxAniso).then((pack) => {
            loadedPbrPack = pack;
            const count = applyHimalayanPBRPack(scene, pack);
            if (pack.river_gravel?.map) {
                sharedRiverGravelMap.value = pack.river_gravel.map;
                riverGravelTex.map.dispose();
            }
            if (pack.river_gravel?.normalMap) {
                sharedRiverGravelNorm.value = pack.river_gravel.normalMap;
                riverGravelTex.normalMap.dispose();
            }
            if (pack.cliff_rock?.map && pack.cliff_rock?.normalMap) {
                sharedMtnCliffMap.value = pack.cliff_rock.map;
                sharedMtnCliffNorm.value = pack.cliff_rock.normalMap;
                if (pack.moss_pad?.map) sharedMtnMossMap.value = pack.moss_pad.map;
                sharedMtnPbrEnabled.value = 1.0;
            }
            if (gaussianSplatSystem) gaussianSplatSystem.setDetailPack(pack);
            if (sdfBoulderSystem) sdfBoulderSystem.setPBRPack(pack);
            console.info(`[UltraPBR] Applied 2K scanned PBR textures to ${count} materials + Beas gravel + Kullu mountains.`);

            if (valleyGroup && typeof sampleValleyY === 'function') {
                buildForegroundReality({
                    scene,
                    valleyGroup,
                    sampleValleyY,
                    pack,
                    duskEmissiveMaterials,
                    cloudUniforms: cloudFieldUniforms,
                    corridorDemUniforms,
                    patchMaterial,
                    repatchMaterial,
                    maxAnisotropy: maxAniso,
                });
            }
        }).catch((err) => console.warn('[UltraPBR] Fallback to procedural textures:', err));

        let loadedDemSampler = null;
        let loadedGlbForestMeshes = null;

        const octaPromise = valleyGroup
            ? Promise.all([
                  createOctahedralForestSystem({
                      parentGroup: valleyGroup,
                      cloudUniforms: cloudFieldUniforms,
                      valleyShadowUniforms,
                      cloudShadowChunk,
                      maxAnisotropy: maxAniso,
                  }).catch((err) => {
                      console.warn('[UltraOcta] Fallback without octahedral pines:', err);
                      return null;
                  }),
                  createKulluIRLForestSystem({
                      parentGroup: valleyGroup,
                      cloudUniforms: cloudFieldUniforms,
                      valleyShadowUniforms,
                      cloudShadowChunk,
                      maxAnisotropy: maxAniso,
                  }).catch((err) => {
                      console.warn('[UltraIRL] Fallback without 4K broadleafs:', err);
                      return null;
                  }),
              ]).then(([octa, irl]) => ({
                  octa,
                  irl,
                  syncLights(s, h) { octa?.syncLights(s, h); irl?.syncLights(s, h); },
                  setDebugMode(m) { octa?.setDebugMode(m); irl?.setDebugMode(m); },
                  reseatOnDEM(demS, zFn) { octa?.reseatOnDEM(demS, zFn); irl?.reseatOnDEM(demS, zFn); },
              }))
            : Promise.resolve(null);

        octaPromise.then((octaSys) => {
            octaForestSystem = octaSys;
            if (octaForestSystem && sunDirLight) {
                octaForestSystem.syncLights(sunDirLight.intensity, skyController._hemiLight?.intensity ?? 0.45);
            }
            if (valleyGroup && forestRefs) {
                upgradeFarForestWithGLBs(valleyGroup, forestRefs, patchMaterial, maxAniso, octaForestSystem, sampleValleyY).then(({ swapped, meshes }) => {
                    loadedGlbForestMeshes = meshes;
                    if (loadedDemSampler) {
                        reseatForestMeshesOnDEM(loadedGlbForestMeshes, loadedDemSampler);
                        octaForestSystem?.reseatOnDEM(loadedDemSampler, isOnMountainZone);
                    }
                    console.info(`[UltraGLB] Hybrid forest active: ${swapped}/3 near 3D hero species + 5-species Octahedral Impostors.`);
                });
            }
            if (valleyGroup && mountainMeshes) {
                upgradeMountainsWithGLBs({
                    valleyGroup,
                    oldMountainMeshes: mountainMeshes,
                    patchMaterial,
                    maxAnisotropy: maxAniso,
                    octaSystem: octaForestSystem,
                }).then(({ loaded, dem }) => {
                    if (dem?.sampleDEM) {
                        loadedDemSampler = dem.sampleDEM;
                        if (valleyShadows && typeof sampleValleyY === 'function') {
                            const hybridSampler = (x, z) => (isOnMountainZone(x, z) ? dem.sampleDEM(x, z) : sampleValleyY(x, z));
                            valleyShadows.rebuildDEM(hybridSampler, cloudFieldUniforms.uSunDir.value);
                        }
                        if (loadedGlbForestMeshes) reseatForestMeshesOnDEM(loadedGlbForestMeshes, dem.sampleDEM);
                        octaForestSystem?.reseatOnDEM(dem.sampleDEM, isOnMountainZone);
                    }
                    console.info(`[UltraMtn] Loaded ${loaded}/3 Copernicus GLO-30 Nagwain massifs${dem ? ' + re-baked Alpine shadow DEM' : ''}.`);
                });
            }
        });
    }

    // Flagship Live Pipeline Inspector (Press 'V' to cycle render-pass breakdowns live for judges)
    const INSPECTOR_MODES = [
        { title: 'FINAL ULTRA-HDR', sub: 'AgX + 28mm Lens Optics + LoCA + 3-Cascade RC GI' },
        { title: 'SPLIT: RADIANCE CASCADES GI | FINAL', sub: 'Left: 3-Cascade Multi-Bounce GI + AO • Right: Final HDR' },
        { title: 'RADIANCE CASCADES GI (3-CASCADE)', sub: '1/8 → 1/4 → 1/2 Hierarchical Screen-Space Radiance Merge' },
        { title: '24-BIT DEPTH + CONTACT OCCLUSION', sub: 'Log Hardware Depth + Crevice AO + Relief/SSCS Geometry' },
        { title: 'OCTAHEDRAL IMPOSTOR QUAD X-RAY', sub: '2-Tri Quads + Live 3-Angle Barycentric Blend (4.52M → 300k Tris)' },
        { title: '3D SDF-BRICK RAYMARCH STEP HEATMAP', sub: 'Zero-Polygon 64³ Local-Space Lipschitz Boulders · Cyan = Fast Trace · Amber = Grazing Rim' },
    ];
    let inspectorMode = 0;
    let inspectorBadge = null;
    let inspectorHideTimer = null;
    if (ultraHDR && hdrComposer && typeof document !== 'undefined') {
        inspectorBadge = document.createElement('div');
        inspectorBadge.style.cssText = [
            'position:fixed;top:14px;left:50%;transform:translateX(-50%);z-index:9999;',
            'padding:7px 14px;border-radius:999px;pointer-events:none;font-family:system-ui,sans-serif;',
            'background:rgba(12,16,24,0.90);border:1px solid rgba(110,220,255,0.38);',
            'color:#e8f6ff;font-size:12px;letter-spacing:0.04em;text-align:center;transition:opacity 0.25s;',
            'box-shadow:0 4px 18px rgba(0,0,0,0.45);opacity:0;',
        ].join('');
        document.body.appendChild(inspectorBadge);

        const applyInspectorMode = (next) => {
            inspectorMode = ((next % INSPECTOR_MODES.length) + INSPECTOR_MODES.length) % INSPECTOR_MODES.length;
            hdrComposer.setDebugMode(inspectorMode);
            octaForestSystem?.setDebugMode(inspectorMode === 4 ? 1.0 : 0.0);
            gaussianSplatSystem?.setDebugMode(inspectorMode === 5 ? 1.0 : 0.0);
            sdfBoulderSystem?.setDebugMode(inspectorMode === 5 ? 1.0 : 0.0);
            const info = INSPECTOR_MODES[inspectorMode];
            inspectorBadge.innerHTML = `<strong style="color:#6ee7ff;">[V] FLAGSHIP INSPECTOR: ${info.title}</strong>`
                + `<div style="font-size:10.5px;color:#b8c7d8;margin-top:2px;">${info.sub}</div>`;
            inspectorBadge.style.opacity = '1';
            if (inspectorHideTimer) clearTimeout(inspectorHideTimer);
            if (inspectorMode === 0) {
                inspectorHideTimer = setTimeout(() => { inspectorBadge.style.opacity = '0'; }, 2400);
            } else {
                flagsmithSys?.trackMetric('inspector_or_tour_used', undefined, true);
                flagsmithSys?.trackMetric('showcase_engaged', undefined, true);
            }
        };

        window.addEventListener('keydown', (ev) => {
            if (ev.repeat || ev.ctrlKey || ev.altKey || ev.metaKey) return;
            const tag = ev.target?.tagName;
            if (tag === 'INPUT' || tag === 'TEXTAREA') return;
            if (ev.key === 'v' || ev.key === 'V') applyInspectorMode(inspectorMode + 1);
        });
    }

    let flagsmithSys = null;
    let flagEnableGI = true;
    let flagEnableHalfSky = true;
    let flagEnableSdf = true;
    let smoothedFps = 45;

    const showcase = createFlagshipShowcase({
        camera,
        skyController,
        onSyncTourButton: (on) => {
            document.getElementById('btn-tour')?.classList.toggle('active', on);
            if (on) {
                flagsmithSys?.trackMetric('inspector_or_tour_used', undefined, true);
                flagsmithSys?.trackMetric('showcase_engaged', undefined, true);
            }
        },
        onSyncCinemaButton: (on) => {
            document.getElementById('btn-cinema')?.classList.toggle('active', on);
            flagsmithSys?.setHudVisible(!on);
        },
    });

    if (ultraHDR) {
        initFlagsmithExperiments({
            getCurrentFps: () => smoothedFps,
            onFlagsChanged: (st) => {
                flagEnableSdf = st.enableSdfBoulders;
                flagEnableGI = st.enableRadianceCascades;
                flagEnableHalfSky = st.enableHalfResClouds;
                if (sdfBoulderSystem?.mesh) sdfBoulderSystem.mesh.visible = flagEnableSdf;
                if (!showcase.isTourActive()) {
                    skyController.time = st.variant === 'golden_sdf_ultra' ? 0.48 : 0.10;
                    skyController.apply();
                    skyController._syncUI?.();
                }
            },
        }).then((sys) => {
            flagsmithSys = sys;
            if (sdfBoulderSystem?.mesh) sdfBoulderSystem.mesh.visible = flagEnableSdf;
        });
    }

    return {
        domeMesh,
        uniforms: cloudFieldUniforms,
        skyController,
        hdrComposer,
        valleyShadows,
        valleyFroxels,
        patchMaterial,
        upgradeRiverMaterial,
        createRiverMist,
        isTourActive: () => showcase.isTourActive(),
        toggleTour: () => showcase.toggleTour(),
        toggleCinema: () => showcase.toggleCinema(),
        toggleAutoCycle() {
            skyController.autoCycle = !skyController.autoCycle;
            skyController.cycleSpeed = 0.014;
            skyController._syncUI?.();
            return skyController.autoCycle;
        },
        update(elapsedSec, deltaSec) {
            if (deltaSec > 0.001 && deltaSec < 0.25) {
                smoothedFps = smoothedFps * 0.94 + (1.0 / deltaSec) * 0.06;
            }
            if (sdfBoulderSystem?.mesh) sdfBoulderSystem.mesh.visible = flagEnableSdf;
            showcase.update(deltaSec);
            domeMesh.position.copy(camera.position);
            cloudFieldUniforms.uCloudAltLow.value = Math.max(1200.0, camera.position.y + 340.0);
            cloudFieldUniforms.uCloudAltHigh.value = cloudFieldUniforms.uCloudAltLow.value + 2400.0;
            skyController.update(deltaSec);
            if (valleyLife) valleyLife.applyGust(elapsedSec, cloudFieldUniforms.uWindDir.value, skyController.windAngleRad, skyController.windSpeed);
            updateCloudFieldUniforms(cloudFieldUniforms, elapsedSec, camera);
            if (ultraHDR && sunDirLight) {
                syncSunShadowFrustum();
                shadowRefreshAccum += deltaSec;
                if (lastShadowSun.dot(cloudFieldUniforms.uSunDir.value) < 0.99999 || shadowRefreshAccum >= 0.22) {
                    pendingShadowRefresh = true;
                    shadowRefreshAccum = 0;
                    lastShadowSun.copy(cloudFieldUniforms.uSunDir.value);
                }
            }
            if (valleyShadows) valleyShadows.update(cloudFieldUniforms.uSunDir.value);
            if (valleyIBL) valleyIBL.update(deltaSec);
            if (octaForestSystem && sunDirLight) {
                octaForestSystem.syncLights(sunDirLight.intensity, skyController._hemiLight?.intensity ?? 0.45);
            }
            if (gaussianSplatSystem && sunDirLight) {
                gaussianSplatSystem.syncLights(sunDirLight.intensity, skyController._hemiLight?.intensity ?? 0.45);
            }
            if (sdfBoulderSystem && sunDirLight) {
                sdfBoulderSystem.syncLights(sunDirLight.intensity, skyController._hemiLight?.intensity ?? 0.45);
            }
            if (microPropsSystem && sunDirLight) {
                microPropsSystem.syncLights(sunDirLight.intensity, skyController._hemiLight?.intensity ?? 0.45);
            }

            const sf = cloudFieldUniforms.uSunsetFactor.value;
            const nf = cloudFieldUniforms.uNightFactor.value;
            if (riverMistMesh && valleyFroxels) riverMistMesh.visible = (sf > 0.10 || nf > 0.10);
            const duskGlow = clamp01((sf * 0.55 + nf * 1.15 - 0.35) / 0.50);
            for (let i = 0; i < duskEmissiveMaterials.length; i++) {
                const m = duskEmissiveMaterials[i];
                if (m) m.emissiveIntensity = duskGlow * (m.userData?.maxEmissive ?? 1.65);
            }
            if (twilightLight) {
                twilightLight.intensity = duskGlow * 4.5;
            }
            if (bounceLight) {
                const hw = cloudFieldUniforms.uSkyHorizonWarm.value;
                bounceLight.color
                    .setRGB(
                        0.85 * (1 - sf) + hw.x * sf,
                        0.72 * (1 - sf) + hw.y * sf,
                        0.57 * (1 - sf) + hw.z * sf
                    )
                    .convertSRGBToLinear();
                bounceLight.intensity = (0.14 + sf * 0.22) * (1 - nf * 0.84);
            }
            if (hdrComposer) {
                hdrComposer.setExposureBias(1.0 + sf * 0.08 - nf * 0.06);
            } else if (renderer) {
                renderer.toneMappingExposure = 1.04 + sf * 0.08 - nf * 0.10;
            }
        },
        resize(width, height) {
            if (!renderer) return;
            const pr = renderer.getPixelRatio();
            if (hdrComposer) hdrComposer.resize(width, height, pr);
            if (opticalRiver) opticalRiver.resize(width, height, pr);
            if (gtaoSSGI) gtaoSSGI.resize(width, height, pr);
            if (gaussianSplatSystem) gaussianSplatSystem.resize(width, height, pr);
        },
        resetTemporal() {
            if (hdrComposer) hdrComposer.resetHistory();
        },
        toggleDof() {
            if (!hdrComposer) return false;
            const next = !hdrComposer.getDofEnabled();
            hdrComposer.setDofEnabled(next);
            return next;
        },
        render(dt) {
            if (!hdrComposer || !renderer) return false;
            if (cloudFieldUniforms.uFrameJitter) {
                cloudFieldUniforms.uFrameJitter.value = 0.61803398875 * ((cloudFieldUniforms.uFrameIndex?.value || 0) % 64);
            }
            const doShadows = pendingShadowRefresh;
            pendingShadowRefresh = false;
            hdrComposer.render(
                scene,
                camera,
                dt,
                cloudFieldUniforms.uSunsetFactor.value,
                cloudFieldUniforms.uNightFactor.value,
                {
                    opticalRiver,
                    froxels: valleyFroxels,
                    gtaoSSGI: flagEnableGI ? gtaoSSGI : null,
                    domeMesh,
                    domeUniforms,
                    useHalfResSky: flagEnableHalfSky,
                    sunDir: cloudFieldUniforms.uSunDir.value,
                    refreshShadows: doShadows,
                }
            );
            return true;
        },
    };
}
