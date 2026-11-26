import * as THREE from 'three';
import { cloudFieldUniforms, updateCloudFieldUniforms } from './src/engine/cloud_field_uniforms.js';
import { SkySpectrumController } from './src/engine/sky_spectrum.js';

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
    return -38.5 + 0.0052 * d * d;
}

function riverHalfW(z) {
    const d = Math.max(0.0, -85.0 - z);
    const slope = 0.0104 * d;
    return 28.0 * Math.min(1.45, Math.hypot(1.0, slope));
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
} = {}) {
    const [fragRes, shadowRes] = await Promise.all([
        fetch('./src/shaders/fishbowl_dome.frag.glsl'),
        fetch('./src/shaders/cloud_shadow_chunk.glsl'),
    ]);
    if (!fragRes.ok) throw new Error(`Could not load fishbowl_dome.frag.glsl (${fragRes.status})`);
    if (!shadowRes.ok) throw new Error(`Could not load cloud_shadow_chunk.glsl (${shadowRes.status})`);

    const [fragSrc, cloudShadowChunk] = await Promise.all([fragRes.text(), shadowRes.text()]);

    // 1. Inverted cube volumetric cloud & atmosphere dome (early-Z rejects behind 3D scene)
    const domeGeo = new THREE.BoxGeometry(100, 100, 100);
    const domeMat = new THREE.ShaderMaterial({
        glslVersion: THREE.GLSL3,
        vertexShader: VERT_SRC,
        fragmentShader: fragSrc,
        uniforms: cloudFieldUniforms,
        side: THREE.BackSide,
        depthWrite: false,
        depthTest: true,
        depthFunc: THREE.LessEqualDepth,
        transparent: false,
    });
    const domeMesh = new THREE.Mesh(domeGeo, domeMat);
    domeMesh.frustumCulled = false;
    domeMesh.renderOrder = 1000;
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

    // 3. Inject 1:1 slanted cloud shadows + foliage wind/SSS + wet shoreline/AO + hyper-realistic triplanar mountains
    const mtnDetailTex = createMountainDetailTexture();
    const patched = new Set();
    function patchMaterial(mat) {
        if (!mat || patched.has(mat) || !mat.isMeshStandardMaterial) return;
        patched.add(mat);
        const foliage = mat.userData?.roamerFoliage || null;
        const aerial = mat.userData?.roamerAerial || null;
        const wetShore = mat.userData?.roamerWetShore || null;
        const mountain = mat.userData?.roamerMountain || null;
        mat.customProgramCacheKey = () => (
            `roamer-cs-v10-${foliage ? 'f' : ''}${aerial ? 'a' : ''}${wetShore ? 'w' : ''}${mountain ? 'm' : ''}`
        );
        mat.onBeforeCompile = (shader) => {
            Object.assign(shader.uniforms, cloudFieldUniforms);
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
                shader.uniforms.uAerialStart = { value: aerial.startDist ?? 110.0 };
                shader.uniforms.uAerialEnd = { value: aerial.endDist ?? 520.0 };
                shader.uniforms.uAlpenglowAmp = { value: aerial.alpenglow ?? 0.70 };
            }
            if (wetShore) {
                shader.uniforms.uWetWaterY = { value: wetShore.waterY ?? -0.35 };
                shader.uniforms.uWetDarken = { value: wetShore.darken ?? 0.90 };
                shader.uniforms.uWetSheen = { value: wetShore.sheen ?? 0.85 };
                shader.uniforms.uContactAO = { value: wetShore.contactAO ?? 0.0 };
            }
            if (mountain) {
                shader.uniforms.uMtnDetailTex = { value: mtnDetailTex };
                shader.uniforms.uMtnSnowAlt = { value: mountain.snowAlt ?? 205.0 };
                shader.uniforms.uMtnDetailGain = { value: mountain.detailGain ?? 1.0 };
            }

            const needsWorldNorm = Boolean(wetShore || mountain || foliage);
            const worldNormVarying = needsWorldNorm ? '\nvarying vec3 vRoamerWorldNormal;' : '';
            const mtnVertHeader = mountain ? '\nattribute vec3 aMtnData;\nvarying vec3 vMtnData;' : '';
            const vertHeader = foliage
                ? `#include <common>
           uniform float uTime;
           uniform vec2  uWindDir;
           uniform float uFoliageWindAmp;
           uniform float uFoliageAnchorMode;
           varying vec3  vRoamerWorldPos;${worldNormVarying}${mtnVertHeader}
           varying float vRoamerCanopyOpen;`
                : `#include <common>
           varying vec3 vRoamerWorldPos;${worldNormVarying}${mtnVertHeader}`;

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

            const needsSkyUniforms = Boolean(foliage || aerial || wetShore || mountain);
            const fragSharedSkyUniforms = needsSkyUniforms
                ? `uniform vec3  uSkyHorizon;
           uniform vec3  uSkyHorizonWarm;
           uniform vec3  uSkyMid;
           uniform vec3  uSkyZenith;
           uniform vec3  uSunColor;
           uniform float uSunsetFactor;
           uniform float uNightFactor;`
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
            const fragWetUniforms = wetShore
                ? `uniform float uWetWaterY;
           uniform float uWetDarken;
           uniform float uWetSheen;
           uniform float uContactAO;`
                : '';

            const fragMtnUniforms = mountain
                ? `varying vec3  vMtnData;
           uniform sampler2D uMtnDetailTex;
           uniform float uMtnSnowAlt;
           uniform float uMtnDetailGain;`
                : '';

            const fragFoliageSss = foliage
                ? `vec3 roamerV = normalize(cameraPosition - vRoamerWorldPos);
           vec3 roamerWn = normalize(vRoamerWorldNormal);
           vec3 roamerSunN = normalize(uSunDir);
           float roamerSunUp = smoothstep(-0.04, 0.16, uSunDir.y) * (1.0 - uNightFactor * 0.92);
           float roamerDirectVis = 1.0 - roamerCS * 0.80;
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

           // Linearized live sky, sun & autumn valley-floor bounce radiance
           vec3 roamerSunLin    = pow(max(uSunColor, vec3(1e-4)), vec3(2.2));
           vec3 roamerZenithLin = pow(max(mix(uSkyMid, uSkyZenith, 0.52), vec3(1e-4)), vec3(2.2));
           vec3 roamerHorizLin  = pow(max(mix(uSkyHorizon, uSkyHorizonWarm, uSunsetFactor * 0.65), vec3(1e-4)), vec3(2.2));
           vec3 roamerGroundLin = mix(vec3(0.26, 0.17, 0.07), vec3(0.42, 0.19, 0.07), uSunsetFactor) * (1.0 - uNightFactor * 0.90);

           // 1) RAGE-style 3-direction multi-bounce canopy GI (linear-calibrated to 2.35 sun; chroma lift without crushing dark leaves)
           float roamerUpF   = clamp(roamerWn.y * 0.5 + 0.5, 0.0, 1.0);
           float roamerDownF = clamp(-roamerWn.y * 0.65 + 0.35, 0.0, 1.0);
           float roamerWrap  = clamp((dot(roamerWn, roamerSunN) + 0.65) / 1.65, 0.0, 1.0);
           vec3 roamerRichAlb = max(diffuseColor.rgb + (diffuseColor.rgb - vec3(roamerLumaLin)) * 0.62, vec3(0.0));
           vec3 roamerGI = diffuseColor.rgb * (
             roamerZenithLin * (0.06 + 0.13 * roamerUpF) * roamerOpen * (1.0 - uNightFactor * 0.86)
             + roamerGroundLin * (0.20 + 0.36 * roamerDownF) * (0.55 + 0.45 * roamerDirectVis)
           ) + roamerRichAlb * roamerSunLin * (0.30 * roamerWrap * (0.35 + 0.65 * roamerOpen)) * roamerSunUp * roamerDirectVis;
           outgoingLight += roamerGI * uFoliageBounce;

           // 2) All-angle thin-leaf mesophyll transmittance (side-lit internal glow + stained-glass backlit lobe)
           vec3 roamerSssH = normalize(roamerSunN + roamerWn * 0.35);
           float roamerBackTight = pow(clamp(dot(roamerV, -roamerSssH), 0.0, 1.0), 4.0);
           float roamerBackBroad = 0.20 + 0.46 * pow(clamp(dot(roamerV, -roamerSunN), 0.0, 1.0), 1.55)
                                 + 0.28 * clamp(dot(-roamerWn, roamerSunN), 0.0, 1.0);
           float roamerOptThin = roamerLeafThin * mix(0.35, 1.18, roamerOpen);
           vec3 roamerTransCol = mix(diffuseColor.rgb, roamerRichAlb, 0.70) * uFoliageSssColor;
           outgoingLight += roamerTransCol * roamerSunLin
             * (roamerBackBroad * 0.58 + roamerBackTight * 1.95)
             * uFoliageSssStrength * roamerOptThin * roamerSunUp * roamerDirectVis;

           // 3) Waxy adaxial (top-surface) cuticle Fresnel reflection & sun-glint leaf shimmer
           float roamerAdaxial = smoothstep(-0.20, 0.55, roamerWn.y);
           float roamerFres = pow(max(1.0 - abs(dot(normalize(normal), normalize(vViewPosition))), 1e-4), 4.0);
           vec3 roamerHalf = normalize(roamerSunN + roamerV);
           float roamerShimmer = 0.72 + 0.28 * sin(dot(vRoamerWorldPos.xz, vec2(8.7, 11.3)) + vRoamerWorldPos.y * 5.2);
           float roamerLeafSpec = pow(max(dot(roamerWn, roamerHalf), 1e-4), 24.0) * roamerShimmer * 0.48 * roamerSunUp * roamerDirectVis;
           outgoingLight += (roamerHorizLin * (0.015 + 0.075 * roamerFres) * (1.0 - uNightFactor * 0.85)
             + roamerSunLin * roamerLeafSpec) * roamerAdaxial * roamerLeafThin * roamerOpen * uFoliageCuticle;`
                : '';

            const fragWetShoreCode = wetShore
                ? `float wBendD = max(-85.0 - vRoamerWorldPos.z, 0.0);
           float wRc = -38.5 + 0.0052 * wBendD * wBendD;
           float wSlope = 0.0104 * wBendD;
           float wRw = 28.0 * min(1.45, sqrt(1.0 + wSlope * wSlope));
           float wNearRiver = 1.0 - smoothstep(wRw + 0.8, wRw + 9.5, abs(vRoamerWorldPos.x - wRc));
           float wNoise = roamerSimplex2D(vRoamerWorldPos.xz * 0.65) * 0.26 + roamerSimplex2D(vRoamerWorldPos.xz * 2.2) * 0.11;
           float wHeight = (vRoamerWorldPos.y - uWetWaterY) - wNoise;
           // 2-stage RAGE shoreline hydration: higher porous damp collar + lower glossy water film
           float wPorous = (1.0 - smoothstep(-0.04, 0.62, wHeight)) * wNearRiver;
           float wFilm   = (1.0 - smoothstep(-0.08, 0.34, wHeight)) * wNearRiver;
           if (wPorous > 0.004) {
             outgoingLight *= mix(1.0, 0.54, wPorous * uWetDarken);
           }
           if (wFilm > 0.004) {
             vec3 wN = normalize(vRoamerWorldNormal);
             vec3 wV = normalize(cameraPosition - vRoamerWorldPos);
             vec3 wSun = normalize(uSunDir);
             float wFres = pow(max(1.0 - max(dot(wN, wV), 0.0), 1e-4), 3.6);
             vec3 wH = normalize(wSun + wV);
             float wSunVis = smoothstep(-0.02, 0.10, wSun.y) * (1.0 - uNightFactor * 0.92) * (1.0 - roamerCS * 0.80);
             float wSpec = pow(max(dot(wN, wH), 1e-4), 72.0) * 0.84 * wSunVis;
             vec3 wSkyLin = pow(max(mix(uSkyHorizon, uSkyMid, 0.35), vec3(1e-4)), vec3(2.2));
             outgoingLight += (wSkyLin * (0.10 + 0.36 * wFres) + uSunColor * wSpec) * wFilm * uWetSheen;
           }
           if (uContactAO > 0.01) {
             // World-space anti-tiling macro breakup + dry papery leaf-carpet raking sheen
             float gDrift = roamerSimplex2D(vRoamerWorldPos.xz * 0.14) * 0.65 + roamerSimplex2D(vRoamerWorldPos.xz * 0.46) * 0.35;
             vec3 gMacroTint = mix(vec3(0.84, 0.82, 0.79), vec3(1.14, 1.11, 1.04), gDrift);
             outgoingLight *= mix(vec3(1.0), gMacroTint, 0.65);
             // Convert far riverbank strip into authentic pale Himalayan grey-beige river cobble shingle (matches 192247 & 192312)
             float farBankD = (wRc - wRw) - vRoamerWorldPos.x;
             float farShingle = smoothstep(-0.8, 1.4, farBankD) * (1.0 - smoothstep(8.5, 13.5, farBankD));
             if (farShingle > 0.01) {
               float shLuma = dot(outgoingLight, vec3(0.30, 0.56, 0.14));
               float shPeb = 0.84 + 0.32 * roamerSimplex2D(vRoamerWorldPos.xz * 1.85);
               vec3 shCol = vec3(shLuma * 1.52, shLuma * 1.48, shLuma * 1.42) * shPeb;
               outgoingLight = mix(outgoingLight, shCol, farShingle * 0.84);
             }
             float gDryMask = (1.0 - wPorous) * (1.0 - smoothstep(4.5, 11.0, vRoamerWorldPos.y));
             if (gDryMask > 0.02) {
               vec3 gN = normalize(vRoamerWorldNormal);
               vec3 gV = normalize(cameraPosition - vRoamerWorldPos);
               float gGraze = pow(max(1.0 - max(dot(gN, gV), 0.0), 1e-4), 3.4);
               float gSpark = 0.65 + 0.35 * roamerSimplex2D(vRoamerWorldPos.xz * 7.5);
               float gSunUp = smoothstep(-0.02, 0.14, uSunDir.y) * (1.0 - uNightFactor * 0.90) * (1.0 - roamerCS * 0.75);
               vec3 gSunLin = pow(max(uSunColor, vec3(1e-4)), vec3(2.2));
               outgoingLight += diffuseColor.rgb * gSunLin * (0.08 + 0.24 * gGraze) * gSpark * gDryMask * gSunUp;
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
           }`
                : '';

            const fragMtnLift = mountain
                ? `// Cool Himalayan sky-dome shadow fill + subtle warm valley bounce + crisp snow shadow radiance
           vec3 mtnZenLin = pow(max(mix(uSkyMid, uSkyZenith, 0.55), vec3(1e-4)), vec3(2.2));
           vec3 mtnSunLin = pow(max(uSunColor, vec3(1e-4)), vec3(2.2));
           float mtnSkyUp = clamp(mtnWn.y * 0.5 + 0.5, 0.0, 1.0);
           float mtnSunFace = clamp(dot(mtnWn, normalize(uSunDir)), 0.0, 1.0);
           float mtnDayVis = 1.0 - uNightFactor * 0.88;
           outgoingLight += diffuseColor.rgb * (
             mtnZenLin * (0.055 + 0.095 * mtnSkyUp) * mtnDayVis
             + vec3(0.10, 0.08, 0.045) * (1.0 - smoothstep(10.0, 115.0, mtnAlt)) * (1.0 - mtnSkyUp) * mtnDayVis
           );
           // Luminous snow scattering (cerulean-blue ambient in shaded couloirs + bright crisp sunlit snow crests)
           if (mtnSnowMask > 0.02) {
             vec3 snowShad = mtnZenLin * vec3(0.28, 0.34, 0.44) * mtnDayVis;
             vec3 snowLit  = mtnSunLin * 0.42 * mtnSunFace * (1.0 - roamerCS * 0.78) * smoothstep(-0.02, 0.14, uSunDir.y) * mtnDayVis;
             outgoingLight += (snowShad + snowLit) * mtnSnowMask;
           }`
                : '';

            const fragAerialMix = aerial
                ? `vec3 roamerToCam = vRoamerWorldPos - cameraPosition;
           float roamerDist = length(roamerToCam);
           // Altitude-aware Rayleigh valley mist (thicker in river gorge, crisper on towering Himalayan ridges)
           float roamerAltThin = mix(1.0, 0.56, smoothstep(32.0, 260.0, vRoamerWorldPos.y));
           float roamerHazeT = smoothstep(uAerialStart, uAerialEnd, roamerDist) * roamerAltThin;
           vec2 roamerDirH = normalize(roamerToCam.xz + vec2(1e-4));
           vec2 roamerSunH = normalize(uSunDir.xz + vec2(1e-4));
           float roamerSunAlign = max(dot(roamerDirH, roamerSunH), 0.0);
           float roamerRidgeH = smoothstep(28.0, 165.0, vRoamerWorldPos.y);
           vec3 roamerAlpen = mix(uSunColor, uSkyHorizonWarm, 0.55) * roamerRidgeH * uSunsetFactor
             * (1.0 - uNightFactor * 0.92) * (1.0 - roamerCS * 0.7) * uAlpenglowAmp * 0.34;
           outgoingLight += diffuseColor.rgb * roamerAlpen;
           vec3 roamerHazeSrgb = mix(
             mix(uSkyHorizon, uSkyMid, 0.24),
             uSkyHorizonWarm,
             clamp(pow(max(roamerSunAlign, 1e-4), 1.8) * (0.35 + 0.55 * uSunsetFactor) + uSunsetFactor * 0.20, 0.0, 1.0)
           );
           vec3 roamerHazeLin = pow(max(roamerHazeSrgb, vec3(1e-4)), vec3(2.2));
           outgoingLight = mix(outgoingLight, roamerHazeLin, clamp(roamerHazeT * mix(0.62, 0.82, uSunsetFactor), 0.0, 0.86));`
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
           ${fragSharedSkyUniforms}
           ${fragWorldNormDecl}
           ${fragFoliageUniforms}
           ${fragAerialUniforms}
           ${fragWetUniforms}
           ${fragMtnUniforms}
           ${cloudShadowChunk}`
                )
                .replace(
                    '#include <opaque_fragment>',
                    `float roamerCS = roamerCloudShadow(
             vRoamerWorldPos, uSunDir, uCloudAltLow, uTime, uWindDir, uCloudScale, uCloudCover
           );
           float roamerShadVis = clamp(uCloudShadowStrength * 1.15, 0.0, 0.95);
           outgoingLight *= mix(vec3(1.0), uCloudShadowTint, roamerCS * roamerShadVis);
           ${fragFoliageSss}
           ${fragWetShoreCode}
           ${fragMtnLift}
           ${fragAerialMix}
           #include <opaque_fragment>`
                );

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
           vec3 mtnTw = pow(abs(mtnWn), vec3(4.0));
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
           vec3 mtnCliffSlate = vec3(0.145, 0.148, 0.152);
           vec3 mtnCliffGran  = vec3(0.285, 0.268, 0.242);
           vec3 mtnCliffOchre = vec3(0.395, 0.312, 0.215);
           float mtnStrataBand = smoothstep(0.24, 0.78, mtnMacro.b * 0.58 + mtnMeso.b * 0.42);
           vec3 mtnCliff = mix(mtnCliffSlate, mtnCliffGran, mtnStrataBand);
           mtnCliff = mix(mtnCliff, mtnCliffOchre, smoothstep(0.50, 0.86, mtnMeso.b * 0.6 + mtnFine.b * 0.4) * 0.62);

           // 2) Authentic Kullu autumn sun-baked ochre & straw-gold alpine grass slopes
           vec3 mtnGrassWarm = vec3(0.365, 0.278, 0.165);
           vec3 mtnGrassGold = vec3(0.495, 0.390, 0.238);
           vec3 mtnGrassDry  = vec3(0.275, 0.228, 0.150);
           vec3 mtnGrass = mix(mtnGrassDry, mtnGrassWarm, smoothstep(0.18, 0.72, mtnMacro.a));
           mtnGrass = mix(mtnGrass, mtnGrassGold, smoothstep(0.42, 0.84, mtnMeso.a * 0.62 + mtnFine.a * 0.38) * 0.75);

           // 3) Deep Himalayan deodar-olive & autumn shrub patches clinging to moist ravines & foothills
           vec3 mtnScrubDeep = vec3(0.062, 0.092, 0.052);
           vec3 mtnScrubAut  = vec3(0.195, 0.158, 0.078);
           vec3 mtnScrub = mix(mtnScrubDeep, mtnScrubAut, smoothstep(0.44, 0.84, mtnMeso.a));

           // 4) Pale dusty talus / scree chutes & alluvial fans collecting below cliffs
           vec3 mtnScreeCol = vec3(0.335, 0.305, 0.260) * (0.78 + 0.42 * mtnFine.b);

           float mtnRockMask  = smoothstep(0.26, 0.56, mtnSlope + (mtnMacro.b - 0.5) * 0.22 + (mtnMeso.b - 0.5) * 0.16 - mtnScree * 0.18);
           float mtnGullyWood = smoothstep(0.16, 0.62, mtnGully) * (1.0 - smoothstep(62.0, 142.0, mtnAlt));
           float mtnFootScrub = (1.0 - smoothstep(10.0, 96.0, mtnAlt))
             * smoothstep(0.38, 0.74, mtnMacro.a * 0.54 + mtnMeso.a * 0.46)
             * (1.0 - smoothstep(0.34, 0.60, mtnSlope));
           float mtnScrubMask = clamp(max(mtnGullyWood * 0.82, mtnFootScrub * 0.85), 0.0, 0.88);
           float mtnScreeMask = smoothstep(0.14, 0.58, mtnScree) * (1.0 - smoothstep(0.40, 0.68, mtnSlope));

           vec3 mtnCol = mix(mtnGrass, mtnScreeCol, mtnScreeMask * 0.78);
           mtnCol = mix(mtnCol, mtnScrub, mtnScrubMask);
           mtnCol = mix(mtnCol, mtnCliff, mtnRockMask);

           // Crisp glacial snow-filled couloirs & wind-scoured exposed dark rock ribs on high Himalayan peaks
           float mtnSnowLine = uMtnSnowAlt + (mtnMacro.b - 0.5) * 34.0 - mtnGully * 42.0;
           float mtnSnowAltF = smoothstep(mtnSnowLine, mtnSnowLine + 58.0, mtnAlt);
           float mtnSnowHold = (1.0 - smoothstep(0.36, 0.66, mtnSlope - mtnGully * 0.18)) * smoothstep(0.24, 0.62, mtnMeso.b + mtnGully * 0.35);
           float mtnSnowMask = clamp(mtnSnowAltF * mtnSnowHold, 0.0, 1.0);
           mtnCol = mix(mtnCol, vec3(0.84, 0.88, 0.94), mtnSnowMask * 0.92);

           // Sculptural ravine cavity AO + crisp rock fissure micro-contrast (never crushes slopes to black)
           mtnCol *= mix(0.62, 1.08, mtnCavAO) * (0.82 + 0.34 * mtnFine.b);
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
           vec3 mtnPert = (pX * mtnTw.x + pY * mtnTw.y + pZ * mtnTw.z) * mix(0.34, 0.92, mtnRockMask) * mix(1.0, 0.38, mtnSnowMask) * uMtnDetailGain;
           mtnPert -= mtnWn * dot(mtnPert, mtnWn);
           vec3 mtnFinalWn = normalize(mtnWn + mtnPert);
           normal = normalize((viewMatrix * vec4(mtnFinalWn, 0.0)).xyz);`
                    );
            }
        };
        mat.needsUpdate = true;
    }

    // 4. Single-Pass iGPU Ultra-Realistic Beas River Shader (Mipmapped Dual-Phase Flow Normals, Analytical Valley Reflection, Depth Refraction & Caustics)
    function upgradeRiverMaterial(riverObj, boulderList = [], fogDensity = 0.00175) {
        if (!riverObj?.mesh) return null;
        const { tex: riverDataTex, zBounds: riverZBounds } = bakeRiverDataTexture(boulderList);
        const waterNormTex = createWaterNormalTexture();

        const sharedKeys = [
            'uTime', 'uSunDir', 'uWindDir', 'uWindOffset',
            'uCloudAltLow', 'uCloudScale', 'uCloudCover', 'uCloudShadowStrength',
            'uCloudNoiseTex', 'uCloudSeed', 'uCloudShape', 'uCloudDynamics',
            'uSkyZenith', 'uSkyMid', 'uSkyHorizon', 'uSkyHorizonWarm',
            'uSunColor', 'uCloudLit', 'uCloudUnderlit', 'uCloudShadow', 'uCloudRimColor',
            'uSunsetFactor', 'uNightFactor', 'uMoonDir',
        ];
        const riverUniforms = {
            uRiverDataTex: { value: riverDataTex },
            uWaterNormTex: { value: waterNormTex },
            uRiverZBounds: { value: riverZBounds },
            uFogDensity: { value: fogDensity },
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
                    return -38.5 + 0.0052 * d * d;
                }
                float riverHalfW(float z) {
                    float d = max(-85.0 - z, 0.0);
                    float s = 0.0104 * d;
                    return 28.0 * min(1.45, sqrt(1.0 + s * s));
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
                uniform float uFogDensity;
                uniform sampler2D uRiverDataTex;
                uniform sampler2D uWaterNormTex;
                uniform vec2  uRiverZBounds;
                varying vec3  vWorldPos;

                ${cloudShadowChunk}

                float riverCenterX(float z) {
                    float d = max(-85.0 - z, 0.0);
                    return -38.5 + 0.0052 * d * d;
                }

                float riverHalfW(float z) {
                    float d = max(-85.0 - z, 0.0);
                    float s = 0.0104 * d;
                    return 28.0 * min(1.45, sqrt(1.0 + s * s));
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
                    float directVis = 1.0 - cShadow * shadAmp;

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
    function createRiverMist(targetScene, fogDensity = 0.00175) {
        const sharedKeys = [
            'uTime', 'uSunDir', 'uWindDir', 'uSkyHorizon', 'uSkyHorizonWarm',
            'uSunColor', 'uSunsetFactor', 'uNightFactor',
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
                varying vec2  vUv;
                varying vec3  vWorldPos;
                varying float vSeed;
                varying float vLife;

                ${cloudShadowChunk}

                void main() {
                    vec2 q = vUv * 2.0 - 1.0;
                    float r2 = dot(q, q);
                    if (r2 >= 1.0) discard;
                    float softDisc = (1.0 - r2) * (1.0 - r2);
                    float wisp = roamerSimplex2D(vUv * 2.5 + vec2(vSeed * 9.7, -uTime * 0.14)) * 0.65
                               + roamerSimplex2D(vUv * 5.2 + vec2(-vSeed * 4.1, uTime * 0.22)) * 0.35;
                    float mask = softDisc * smoothstep(0.24, 0.84, wisp) * vLife;

                    vec3 V = normalize(cameraPosition - vWorldPos);
                    vec3 sun = normalize(uSunDir);
                    float fwdScat = pow(max(dot(V, -sun), 1e-4), 3.6) * smoothstep(-0.04, 0.14, sun.y) * (1.0 - uNightFactor * 0.92);
                    vec3 baseCol = mix(mix(uSkyHorizon, vec3(0.86, 0.91, 0.95), 0.45), uSkyHorizonWarm, uSunsetFactor * 0.72);
                    baseCol += uSunColor * fwdScat * (0.28 + 0.55 * uSunsetFactor);
                    baseCol = mix(baseCol, vec3(0.14, 0.19, 0.29), uNightFactor * 0.85);

                    float dist = length(cameraPosition - vWorldPos);
                    float nearFade = smoothstep(6.0, 22.0, dist);
                    float fd = dist * uFogDensity;
                    float farFade = exp(-(fd * fd) * 0.55);
                    float alpha = clamp(mask * nearFade * farFade * mix(0.17, 0.24, uSunsetFactor), 0.0, 0.26);
                    if (alpha < 0.004) discard;
                    gl_FragColor = vec4(baseCol, alpha);
                }
            `,
        });
        for (const k of sharedKeys) {
            if (cloudFieldUniforms[k]) mistMat.uniforms[k] = cloudFieldUniforms[k];
        }

        const count = 96;
        const mistGeo = new THREE.PlaneGeometry(1, 1);
        const inst = new THREE.InstancedMesh(mistGeo, mistMat, count);
        inst.frustumCulled = false;
        inst.renderOrder = 5;
        inst.userData.skipClay = true;

        const dummy = new THREE.Object3D();
        let seed = 55103;
        const rand = () => {
            seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
            return seed / 4294967296;
        };
        for (let i = 0; i < count; i++) {
            const isGorgeHaze = i >= 74;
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
        return inst;
    }

    if (patchShadows) {
        scene.traverse((obj) => {
            if (!obj.isMesh || obj === domeMesh) return;
            const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
            mats.forEach(patchMaterial);
        });
    }

    return {
        domeMesh,
        uniforms: cloudFieldUniforms,
        skyController,
        patchMaterial,
        upgradeRiverMaterial,
        createRiverMist,
        toggleAutoCycle() {
            skyController.autoCycle = !skyController.autoCycle;
            skyController.cycleSpeed = 0.014;
            skyController._syncUI?.();
            return skyController.autoCycle;
        },
        update(elapsedSec, deltaSec) {
            domeMesh.position.copy(camera.position);
            cloudFieldUniforms.uCloudAltLow.value = Math.max(1200.0, camera.position.y + 340.0);
            cloudFieldUniforms.uCloudAltHigh.value = cloudFieldUniforms.uCloudAltLow.value + 2400.0;
            skyController.update(deltaSec);
            updateCloudFieldUniforms(cloudFieldUniforms, elapsedSec, camera);

            const sf = cloudFieldUniforms.uSunsetFactor.value;
            const nf = cloudFieldUniforms.uNightFactor.value;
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
                bounceLight.intensity = (0.36 + sf * 0.34) * (1 - nf * 0.78);
            }
            if (renderer) {
                renderer.toneMappingExposure = 1.04 + sf * 0.08 - nf * 0.10;
            }
        },
    };
}
