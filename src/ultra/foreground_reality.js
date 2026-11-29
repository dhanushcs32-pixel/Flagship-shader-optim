import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const POLYHAVEN_SHRUB_URL =
    './assets/textures/himalayan_foliage_and_trees_2k/tier2_3d_models_glb/riverbank_shrub_polyhaven.glb';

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

// 1. High-Res Local Corridor Ground DEM (256x256 R16F, ~0.4m/texel) for seamless terrain-to-object blending
export function bakeCorridorGroundDEM(sampleValleyY) {
    const size = 256;
    const minX = -76.0, maxX = 36.0;
    const minZ = -38.0, maxZ = 66.0;
    const spanX = maxX - minX;
    const spanZ = maxZ - minZ;

    const halfData = new Uint16Array(size * size);
    for (let py = 0; py < size; py++) {
        const z = minZ + (py / (size - 1)) * spanZ;
        for (let px = 0; px < size; px++) {
            const x = minX + (px / (size - 1)) * spanX;
            const h = sampleValleyY(x, z);
            halfData[py * size + px] = THREE.DataUtils.toHalfFloat(Number.isFinite(h) ? h : 0.0);
        }
    }

    const tex = new THREE.DataTexture(halfData, size, size, THREE.RedFormat, THREE.HalfFloatType);
    tex.internalFormat = 'R16F';
    tex.flipY = false;
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.generateMipmaps = false;
    tex.colorSpace = THREE.NoColorSpace;
    tex.needsUpdate = true;

    return {
        tex,
        bounds: new THREE.Vector4(minX, minZ, 1.0 / spanX, 1.0 / spanZ),
    };
}

// 2. Varied Small Riverbank Gravel & Half-Buried Shore Stones (STRICTLY on gravel shore — ZERO on leaf floor!)
function buildRiverbankCobbleClusters(targetGroup, sampleValleyY, pack, patchMaterial) {
    const rand = mulberry32(88317);

    // Tier A: Small varied angular river stones sticking slightly out of gravel bars (32 tris)
    const chunkGeo = new THREE.IcosahedronGeometry(0.5, 1);
    const cPos = chunkGeo.attributes.position;
    for (let i = 0; i < cPos.count; i++) {
        const x = cPos.getX(i), y = cPos.getY(i), z = cPos.getZ(i);
        const ridge = Math.abs(Math.sin(x * 5.8 + z * 4.9)) * 0.20 - Math.cos(y * 6.5 - x * 4.5) * 0.12;
        const flatY = y < 0 ? y * 0.42 : y * (0.58 + ridge * 0.35);
        cPos.setXYZ(i, x * (1.0 + ridge), flatY, z * (1.0 - ridge * 0.65));
    }
    chunkGeo.computeVertexNormals();

    // Tier B: Small varied-shape river gravel & pebbles (20 tris)
    const pebbleGeo = new THREE.IcosahedronGeometry(0.5, 0);
    const pPos = pebbleGeo.attributes.position;
    for (let i = 0; i < pPos.count; i++) {
        const x = pPos.getX(i), y = pPos.getY(i), z = pPos.getZ(i);
        const n = Math.sin(x * 7.2 - z * 6.1) * 0.15;
        pPos.setXYZ(i, x * (1.0 + n), y * (y < 0 ? 0.34 : 0.50), z * (1.0 - n * 0.7));
    }
    pebbleGeo.computeVertexNormals();

    const mat = new THREE.MeshStandardMaterial({
        map: pack?.boulder?.map || pack?.river_gravel?.map || null,
        normalMap: pack?.boulder?.normalMap || pack?.river_gravel?.normalMap || null,
        roughnessMap: pack?.boulder?.roughnessMap || pack?.river_gravel?.roughnessMap || null,
        // Cool weathered Himalayan ash-grey granite cobbles (matches IRL Beas gravel bars!)
        color: new THREE.Color(0x9a9c9d),
        roughness: 0.84,
        metalness: 0.0,
    });
    mat.normalScale.set(1.65, 1.65);
    mat.userData.roamerWetShore = { waterY: -0.35, darken: 0.88, sheen: 0.86, contactAO: 0.0 };
    mat.userData.roamerGroundBlend = { mode: 1.0 };
    if (patchMaterial) patchMaterial(mat);

    const chunkMats = [], chunkCols = [];
    const pebMats = [], pebCols = [];
    const dummy = new THREE.Object3D();
    const col = new THREE.Color();

    const pushShoreStone = (targetM, targetC, wx, wz, rMin, rMax, sinkFrac = 0.44) => {
        // Strictly river gravel zone only: never enter the boardwalk or leaf floor!
        if (wx > boardwalkCenterX(wz) - 2.65) return;
        const gy = sampleValleyY(wx, wz);
        if (!Number.isFinite(gy) || gy > 0.92) return;
        const sx = rMin + rand() * (rMax - rMin);
        const sz = sx * (0.62 + rand() * 0.76);
        const sy = sx * (0.38 + rand() * 0.42);
        dummy.position.set(wx, gy + sy * (0.5 - sinkFrac), wz);
        dummy.rotation.set((rand() - 0.5) * 0.58, rand() * Math.PI * 2, (rand() - 0.5) * 0.58);
        dummy.scale.set(sx, sy, sz);
        dummy.updateMatrix();
        targetM.push(dummy.matrix.clone());

        const lum = 0.46 + rand() * 0.56;
        const warm = (rand() - 0.52) * 0.10;
        col.setRGB(lum * (0.98 + warm), lum * (0.99 + warm * 0.30), lum * (1.03 - warm * 0.65));
        targetC.push(col.clone());
    };

    // Natural flood-sorted cobble shoal aprons nested tightly along waterline & boulder bars (matches 160715 & 160748!)
    const anchorShoals = [
        [-5.2, -15.5], [-8.8, -11.0], [-5.4, -5.5], [-10.5, 0.5],
        [-5.8,  4.8],  [-11.2, 9.2],  [-5.0, 14.2], [-9.2, 19.5],
        [-5.6, 22.4],  [-6.2, 25.5],  [-9.8, 31.0], [-5.8, 37.5],
        [-8.6, 14.2],  [-7.9, 28.6],  [-3.8, 22.4], [-5.4,  4.2],
    ];
    for (const [ax, az] of anchorShoals) {
        for (let s = 0; s < 16; s++) {
            const ang = rand() * Math.PI * 2;
            const dist = 0.35 + Math.pow(rand(), 0.72) * 2.15;
            pushShoreStone(pebMats, pebCols, ax + Math.cos(ang) * dist, az + Math.sin(ang) * dist, 0.055, 0.185, 0.48);
        }
    }
    for (let c = 0; c < 95; c++) {
        const cz = -24.0 + rand() * 80.0;
        const nearEdge = riverCenterX(cz) + riverHalfW(cz);
        // Bias cobble beds tightly along water margin + mid-beach flood bars (leaving open pale sand flats between!)
        const bandPick = rand();
        const cx = bandPick < 0.55
            ? (nearEdge + 0.4 + Math.pow(rand(), 1.25) * 6.5)
            : (nearEdge + 5.5 + rand() * Math.max(2.0, (boardwalkCenterX(cz) - 2.9) - (nearEdge + 5.5)));
        if (cx > boardwalkCenterX(cz) - 2.8) continue;

        if (rand() < 0.65) {
            pushShoreStone(chunkMats, chunkCols, cx, cz, 0.13, 0.26, 0.50);
        }
        const pebN = 10 + Math.floor(rand() * 12);
        for (let s = 0; s < pebN; s++) {
            const ang = rand() * Math.PI * 2;
            const dist = 0.16 + Math.pow(rand(), 0.75) * 2.05;
            pushShoreStone(pebMats, pebCols, cx + Math.cos(ang) * dist, cz + Math.sin(ang) * dist, 0.045, 0.155, 0.46);
        }
    }

    const buildInst = (g, mats, cols, name, casts) => {
        const inst = new THREE.InstancedMesh(g, mat, mats.length);
        inst.name = name;
        inst.castShadow = casts;
        inst.receiveShadow = true;
        inst.userData.skipReflection = true;
        for (let i = 0; i < mats.length; i++) {
            inst.setMatrixAt(i, mats[i]);
            inst.setColorAt(i, cols[i]);
        }
        inst.instanceMatrix.needsUpdate = true;
        inst.instanceColor.needsUpdate = true;
        targetGroup.add(inst);
        return inst;
    };

    buildInst(chunkGeo, chunkMats, chunkCols, 'ForegroundGraniteChunks3D', true);
    buildInst(pebbleGeo, pebMats, pebCols, 'ForegroundRiverShingle3D', false);
    return { count: chunkMats.length + pebMats.length };
}

// 3. 2,800 Interlocked 3-Leaf V-Curled 3D Leaf-Pile Clusters (~8,400 physical curled leaves, 4 draw calls!)
function buildGroundAutumnLeaves3D(targetGroup, sampleValleyY, pack, patchMaterial) {
    const leafSet = pack?.leaf_cutout;
    if (!leafSet?.map) return null;

    const rand = mulberry32(55219);
    // Build a crisp 3-leaf piled, sharply V-curled 3D tuft with baked crevice-to-rim vertex AO (matches 160823_2.jpg!)
    const makeCurledLeaf = (w, l, offX, offY, offZ, yaw, pitch, roll, curlK) => {
        const g = new THREE.PlaneGeometry(w, l, 2, 2);
        g.rotateX(-Math.PI * 0.5);
        const p = g.attributes.position;
        const cols = new Float32Array(p.count * 3);
        for (let i = 0; i < p.count; i++) {
            const lx = p.getX(i), lz = p.getZ(i);
            const nx = lx / (w * 0.5), nz = lz / (l * 0.5);
            // Crisp V-fold along midrib + upward curled papery tip & edges
            const yCurl = (Math.abs(nx) * 0.022 + nx * nx * 0.026 + nz * nz * 0.018) * curlK;
            p.setY(i, yCurl);
            // Dark shadowed pocket at leaf base/midrib -> bright sunlit parchment rim on curled edges!
            const ao = 0.52 + 0.54 * Math.min(1.0, 0.45 * Math.abs(nx) + 0.45 * Math.abs(nz) + 0.25 * offY * 18.0);
            cols[i * 3] = ao; cols[i * 3 + 1] = ao; cols[i * 3 + 2] = ao;
        }
        g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
        g.rotateZ(roll);
        g.rotateX(pitch);
        g.rotateY(yaw);
        g.translate(offX, offY, offZ);
        g.computeVertexNormals();
        return g;
    };
    const tuftParts = [
        makeCurledLeaf(0.155, 0.180, -0.048, 0.004, -0.032,  0.35,  0.22,  0.14, 1.15),
        makeCurledLeaf(0.148, 0.172,  0.052, 0.012,  0.024,  2.42, -0.28, -0.18, 1.25),
        makeCurledLeaf(0.140, 0.165,  0.004, 0.020,  0.046, -1.65,  0.34,  0.22, 1.35),
    ];
    const geo = mergeGeometries(tuftParts, false);
    tuftParts.forEach((g) => g.dispose());

    // Crop 4 distinct single leaves from the 4x4 atlas (inset 0.018 to prevent neighbor bleed)
    const cells = [
        [1, 1],
        [2, 1],
        [1, 2],
        [2, 2],
    ];
    const cropTex = (src, cx, cy) => {
        if (!src) return null;
        const t = src.clone();
        t.wrapS = THREE.ClampToEdgeWrapping;
        t.wrapT = THREE.ClampToEdgeWrapping;
        t.repeat.set(0.214, 0.214);
        t.offset.set(cx * 0.25 + 0.018, cy * 0.25 + 0.018);
        t.needsUpdate = true;
        return t;
    };

    const buckets = cells.map(([cx, cy]) => {
        const mat = new THREE.MeshStandardMaterial({
            map: cropTex(leafSet.map, cx, cy),
            alphaMap: cropTex(leafSet.alphaMap, cx, cy),
            normalMap: cropTex(leafSet.normalMap, cx, cy),
            roughnessMap: cropTex(leafSet.roughnessMap, cx, cy),
            color: new THREE.Color(0xf0e4cf),
            vertexColors: true,
            transparent: false,
            alphaTest: 0.42,
            side: THREE.DoubleSide,
            roughness: 0.72,
            metalness: 0.0,
        });
        mat.normalScale.set(1.45, 1.45);
        if (patchMaterial) patchMaterial(mat);
        return { mat, matrices: [], colors: [] };
    });

    const dummy = new THREE.Object3D();
    const upVec = new THREE.Vector3(0, 1, 0);
    const slopeN = new THREE.Vector3();
    const qSlope = new THREE.Quaternion();
    const qSpin = new THREE.Quaternion();
    const qTilt = new THREE.Quaternion();
    const euler = new THREE.Euler();
    const col = new THREE.Color();

    const palette = [
        // Authentic crisp dry Himalayan poplar leaves (matches 160823_2.jpg pale parchment-tan & warm gold!)
        [0.92, 0.78, 0.56], // pale dry parchment-tan (dominant in reference)
        [0.86, 0.71, 0.49], // dusty biscuit-beige poplar leaf
        [0.78, 0.62, 0.42], // light toasted oak-tan
        [0.95, 0.76, 0.36], // bright fallen golden-yellow poplar accent
        [0.70, 0.54, 0.36], // weathered dry chestnut
        [0.84, 0.74, 0.54], // sun-bleached straw leaf
    ];

    const pushLeaf = (wx, wz, scMin = 0.84, scMax = 1.38) => {
        if (wz < 24.0 && Math.abs(wx - boardwalkCenterX(wz)) < 1.28) return;
        const nShift = wz > 26.0 ? Math.min(1, (wz - 26.0) / 30.0) * (3.2 * Math.sin((wz - 26.0) * 0.042) + 1.5 * Math.cos((wz - 26.0) * 0.095)) : 0.0;
        const sShift = wz < -19.0 ? Math.min(1, (-19.0 - wz) / 25.0) * (2.4 * Math.sin((wz + 19.0) * 0.055) + 1.1 * Math.cos((wz + 19.0) * 0.11)) : 0.0;
        const bundX = boardwalkCenterX(wz) + nShift + sShift - 2.25;
        const overGravel = bundX - wx;
        if (overGravel > 2.35) return;
        if (overGravel > 0.15 && rand() > Math.pow(1.0 - overGravel / 2.35, 1.85)) return;
        const gy = sampleValleyY(wx, wz);
        if (!Number.isFinite(gy) || gy < 0.48) return;

        const eps = 0.16;
        const dhdx = (sampleValleyY(wx + eps, wz) - sampleValleyY(wx - eps, wz)) / (2.0 * eps);
        const dhdz = (sampleValleyY(wx, wz + eps) - sampleValleyY(wx, wz - eps)) / (2.0 * eps);
        slopeN.set(-dhdx, 1.0, -dhdz).normalize();
        qSlope.setFromUnitVectors(upVec, slopeN);
        qSpin.setFromAxisAngle(upVec, rand() * Math.PI * 2);
        const propped = rand() < 0.45 ? 0.34 : 0.16;
        euler.set((rand() - 0.5) * propped, 0, (rand() - 0.5) * propped);
        qTilt.setFromEuler(euler);

        const pileLift = Math.max(0, Math.sin(wx * 1.15 + wz * 0.92) * Math.cos(wz * 0.68 - wx * 0.85)) * 0.014;
        dummy.position.set(wx, gy + 0.006 + pileLift + rand() * 0.016, wz);
        dummy.quaternion.copy(qSlope).multiply(qSpin).multiply(qTilt);
        const sc = scMin + rand() * (scMax - scMin);
        dummy.scale.set(sc * (0.85 + rand() * 0.30), sc, sc * (0.85 + rand() * 0.30));
        dummy.updateMatrix();

        const b = buckets[Math.floor(rand() * buckets.length)];
        b.matrices.push(dummy.matrix.clone());

        const p = palette[Math.floor(rand() * palette.length)];
        const lum = 0.72 + rand() * 0.38;
        col.setRGB(p[0] * lum, p[1] * lum, p[2] * lum);
        b.colors.push(col.clone());
    };

    // 1) North V-Sunset Leafy Trail (z = 24..68m, organically feathering out past 48m -> zero hard edge!)
    for (let i = 0; i < 1450; i++) {
        const wz = 24.2 + Math.pow(rand(), 1.18) * 44.0;
        const farFade = wz > 46.0 ? Math.max(0.0, 1.0 - (wz - 46.0) / 22.0) : 1.0;
        if (rand() > farFade) continue;
        const nShift = wz > 26.0 ? Math.min(1, (wz - 26.0) / 30.0) * (3.2 * Math.sin((wz - 26.0) * 0.042) + 1.5 * Math.cos((wz - 26.0) * 0.095)) : 0.0;
        const wx = boardwalkCenterX(wz) + nShift + (rand() - 0.42) * 6.4;
        pushLeaf(wx, wz, 0.86, 1.48);
    }
    // 2) South End Leafy Path & Retaining Wall Exit (z = -42..-17.5m — fixes bare south side in 163637.jpg!)
    for (let i = 0; i < 950; i++) {
        const wz = -17.5 - Math.pow(rand(), 1.15) * 24.5;
        const farFade = wz < -30.0 ? Math.max(0.0, 1.0 - (-30.0 - wz) / 12.0) : 1.0;
        if (rand() > farFade) continue;
        const sShift = wz < -19.0 ? Math.min(1, (-19.0 - wz) / 25.0) * (2.4 * Math.sin((wz + 19.0) * 0.055) + 1.1 * Math.cos((wz + 19.0) * 0.11)) : 0.0;
        const wx = boardwalkCenterX(wz) + sShift + (rand() - 0.36) * 7.2;
        pushLeaf(wx, wz, 0.86, 1.46);
    }
    // 3) Boardwalk Corridor Drainage Ditch & Bund Spillover (z = -22..+46m)
    for (let i = 0; i < 950; i++) {
        const wz = -22.0 + rand() * 68.0;
        const onWall = rand() < 0.52;
        const wx = onWall
            ? (wallLineX(wz) - 0.14 - Math.pow(rand(), 1.35) * 1.35)
            : (boardwalkCenterX(wz) - 1.18 - Math.pow(rand(), 1.15) * 3.15);
        pushLeaf(wx, wz, 0.84, 1.42);
    }

    let total = 0;
    for (let bi = 0; bi < buckets.length; bi++) {
        const b = buckets[bi];
        if (b.matrices.length === 0) continue;
        const inst = new THREE.InstancedMesh(geo, b.mat, b.matrices.length);
        inst.name = `GroundAutumnLeaves3D_v${bi}`;
        inst.castShadow = false;
        inst.receiveShadow = true;
        inst.userData.skipReflection = true;
        for (let i = 0; i < b.matrices.length; i++) {
            inst.setMatrixAt(i, b.matrices[i]);
            inst.setColorAt(i, b.colors[i]);
        }
        inst.instanceMatrix.needsUpdate = true;
        inst.instanceColor.needsUpdate = true;
        targetGroup.add(inst);
        total += b.matrices.length;
    }
    return { count: total };
}

// 4. 10 Hero Photogrammetry Poly Haven Shrubs right along the walkable boardwalk & trail margin
async function buildHeroPolyHavenShrubs(targetGroup, sampleValleyY, patchMaterial, maxAnisotropy = 4) {
    const spots = [
        [-2.5, -14.5, 0.82],
        [2.5, -9.0, 0.68],
        [-2.7, -2.5, 0.76],
        [2.7, 4.5, 0.72],
        [-2.4, 11.5, 0.80],
        [2.6, 18.0, 0.74],
        [-2.3, 24.5, 0.86],
        [2.9, 27.5, 0.88],
        [-2.8, 34.0, 0.92],
        [2.5, 41.0, 0.84],
    ];

    try {
        const loader = new GLTFLoader();
        const gltf = await loader.loadAsync(POLYHAVEN_SHRUB_URL);
        const root = gltf.scene;
        root.updateMatrixWorld(true);

        const box = new THREE.Box3().setFromObject(root);
        const size = new THREE.Vector3();
        const center = new THREE.Vector3();
        box.getSize(size);
        box.getCenter(center);
        const normScale = 1.35 / Math.max(size.y, 0.01);
        const normMat = new THREE.Matrix4()
            .makeScale(normScale, normScale, normScale)
            .multiply(new THREE.Matrix4().makeTranslation(-center.x, -box.min.y - 0.06, -center.z));

        const dummy = new THREE.Object3D();
        const mats = [];
        for (let i = 0; i < spots.length; i++) {
            const [x, z, sc] = spots[i];
            const gy = sampleValleyY(x, z);
            dummy.position.set(x, gy - 0.05, z);
            dummy.rotation.set(0, i * 2.17 + 0.6, 0);
            dummy.scale.set(sc, sc * (0.85 + (i % 3) * 0.1), sc);
            dummy.updateMatrix();
            mats.push(dummy.matrix.clone());
        }

        const created = [];
        root.traverse((obj) => {
            if (!obj.isMesh || !obj.geometry) return;
            const geo = obj.geometry.clone();
            geo.applyMatrix4(obj.matrixWorld);
            geo.applyMatrix4(normMat);
            if (!geo.attributes.normal) geo.computeVertexNormals();

            const rawMat = Array.isArray(obj.material) ? obj.material[0] : obj.material;
            const isLeaf = Boolean(rawMat?.transparent) || (rawMat?.alphaTest ?? 0) > 0.01 || /leaf|leaves|foliage|twig/i.test(`${obj.name} ${rawMat?.name || ''}`);
            const mat = rawMat?.isMeshStandardMaterial ? rawMat.clone() : new THREE.MeshStandardMaterial({ color: 0x5c6838 });

            if (mat.map) { mat.map.colorSpace = THREE.SRGBColorSpace; mat.map.anisotropy = maxAnisotropy; }
            if (mat.normalMap) mat.normalMap.anisotropy = maxAnisotropy;
            mat.metalness = 0.0;

            if (isLeaf) {
                mat.transparent = false;
                mat.alphaTest = 0.36;
                mat.alphaToCoverage = true;
                mat.side = THREE.DoubleSide;
                mat.color.multiplyScalar(0.84);
                mat.roughness = 0.84;
                mat.envMapIntensity = 0.28;
                mat.userData.roamerFoliage = {
                    windAmp: 0.036,
                    anchorMode: 1.0,
                    sssStrength: 0.38,
                    sssColor: new THREE.Color(0xb8a654),
                    cuticleGain: 0.38,
                    bounceGain: 0.62,
                };
            } else {
                mat.roughness = 0.90;
                mat.envMapIntensity = 0.26;
            }
            if (patchMaterial) patchMaterial(mat);

            const inst = new THREE.InstancedMesh(geo, mat, mats.length);
            inst.name = 'HeroPolyHavenShrubs';
            inst.castShadow = true;
            inst.receiveShadow = true;
            inst.userData.skipReflection = true;
            for (let i = 0; i < mats.length; i++) inst.setMatrixAt(i, mats[i]);
            inst.instanceMatrix.needsUpdate = true;
            targetGroup.add(inst);
            created.push(inst);
        });
        return created;
    } catch (err) {
        console.warn('[UltraFG] Hero Poly Haven shrubs skipped:', err);
        return [];
    }
}

// 5. Authentic Wind-Fluttering Kullu Prayer Flags (Lungta) strung near cottage/boardwalk
function buildHimalayanPrayerFlags(targetGroup, sampleValleyY, cloudUniforms) {
    const pA = new THREE.Vector3(-1.35, sampleValleyY(-1.35, 18.5) + 4.85, 18.5);
    const pB = new THREE.Vector3(3.55, sampleValleyY(3.55, 22.8) + 4.95, 22.8);

    const ropePts = [];
    for (let i = 0; i <= 16; i++) {
        const t = i / 16;
        const p = new THREE.Vector3().lerpVectors(pA, pB, t);
        p.y -= Math.sin(t * Math.PI) * 0.58;
        ropePts.push(p);
    }
    const ropeCurve = new THREE.CatmullRomCurve3(ropePts);
    const ropeGeo = new THREE.TubeGeometry(ropeCurve, 18, 0.008, 4, false);
    const ropeMat = new THREE.MeshStandardMaterial({ color: 0x3b352d, roughness: 0.95 });
    const ropeMesh = new THREE.Mesh(ropeGeo, ropeMat);
    ropeMesh.name = 'KulluPrayerRope';
    ropeMesh.userData.skipReflection = true;
    targetGroup.add(ropeMesh);

    const palette = [
        new THREE.Color(0x3a5472),
        new THREE.Color(0xd2c9b8),
        new THREE.Color(0x9b3e33),
        new THREE.Color(0x3f6443),
        new THREE.Color(0xc79238),
    ];

    const flagCount = 13;
    const flagGeos = [];
    const tangent = new THREE.Vector3();

    for (let i = 0; i < flagCount; i++) {
        const t = 0.08 + (i / (flagCount - 1)) * 0.84;
        const anchor = ropeCurve.getPointAt(t);
        ropeCurve.getTangentAt(t, tangent);
        const yaw = Math.atan2(-tangent.z, tangent.x);

        const g = new THREE.PlaneGeometry(0.26, 0.32, 2, 4);
        g.translate(0, -0.16, 0);
        g.rotateY(yaw);
        g.translate(anchor.x, anchor.y, anchor.z);

        const p = g.attributes.position;
        const uv = g.attributes.uv;
        const col = palette[i % palette.length];
        const cols = new Float32Array(p.count * 3);
        const phases = new Float32Array(p.count);
        for (let v = 0; v < p.count; v++) {
            const hemWear = 0.86 + 0.14 * uv.getY(v);
            cols[v * 3] = col.r * hemWear;
            cols[v * 3 + 1] = col.g * hemWear;
            cols[v * 3 + 2] = col.b * hemWear;
            phases[v] = i * 0.73;
        }
        g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
        g.setAttribute('aFlagPhase', new THREE.BufferAttribute(phases, 1));
        flagGeos.push(g);
    }

    const mergedFlags = mergeGeometries(flagGeos, false);
    flagGeos.forEach((g) => g.dispose());

    const flagMat = new THREE.ShaderMaterial({
        side: THREE.DoubleSide,
        uniforms: {
            uTime: cloudUniforms.uTime,
            uWindDir: cloudUniforms.uWindDir,
            uSunDir: cloudUniforms.uSunDir,
            uSunLin: cloudUniforms.uSunLin,
            uSkyHorizLin: cloudUniforms.uSkyHorizLin,
            uNightFactor: cloudUniforms.uNightFactor,
        },
        vertexShader: /* glsl */ `
      attribute float aFlagPhase;
      attribute vec3 color;
      uniform float uTime;
      uniform vec2  uWindDir;
      varying vec3  vCol;
      varying vec2  vUv;
      varying vec3  vWorldPos;
      varying vec3  vWorldNorm;

      void main() {
        vCol = color;
        vUv = uv;
        float hang = 1.0 - uv.y;
        vec2 windN = normalize(uWindDir + vec2(1e-4, 0.0));
        float spd = clamp(length(uWindDir) * 42.0, 0.8, 2.6);
        float w1 = sin(uTime * (6.2 * spd) - hang * 6.5 + aFlagPhase);
        float w2 = sin(uTime * (11.4 * spd) - hang * 11.0 + aFlagPhase * 1.9) * 0.45;
        vec3 p = position;
        float push = hang * hang * (0.14 + 0.055 * (w1 + w2));
        p.x += windN.x * push - windN.y * (w1 * 0.032 * hang);
        p.z += windN.y * push + windN.x * (w1 * 0.032 * hang);
        p.y += hang * hang * 0.045;
        vec4 wp = modelMatrix * vec4(p, 1.0);
        vWorldPos = wp.xyz;
        vWorldNorm = normalize((modelMatrix * vec4(normal, 0.0)).xyz);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
        fragmentShader: /* glsl */ `
      precision highp float;
      uniform vec3  uSunDir;
      uniform vec3  uSunLin;
      uniform vec3  uSkyHorizLin;
      uniform float uNightFactor;
      varying vec3  vCol;
      varying vec2  vUv;
      varying vec3  vWorldPos;
      varying vec3  vWorldNorm;

      void main() {
        float weave = 0.92 + 0.08 * sin(vUv.x * 90.0) * sin(vUv.y * 110.0);
        float printBand = smoothstep(0.16, 0.22, vUv.x) * (1.0 - smoothstep(0.78, 0.84, vUv.x))
                        * smoothstep(0.22, 0.28, vUv.y) * (1.0 - smoothstep(0.76, 0.82, vUv.y));
        float textLines = 0.5 + 0.5 * sin(vUv.y * 58.0);
        vec3 alb = pow(max(vCol, vec3(1e-4)), vec3(2.2)) * weave * (1.0 - printBand * textLines * 0.22);

        vec3 N = normalize(vWorldNorm);
        if (!gl_FrontFacing) N = -N;
        vec3 sun = normalize(uSunDir);
        vec3 V = normalize(cameraPosition - vWorldPos);
        float sunUp = smoothstep(-0.04, 0.14, sun.y) * (1.0 - uNightFactor * 0.92);
        float ndl = max(dot(N, sun), 0.0);
        float backTrans = (0.35 + 0.65 * pow(max(dot(V, -sun), 0.0), 2.5)) * 0.68;
        vec3 lit = alb * (uSunLin * (ndl * 0.95 + backTrans) * sunUp + uSkyHorizLin * 0.28 * (1.0 - uNightFactor * 0.86));
        gl_FragColor = vec4(max(lit, vec3(0.0)), 1.0);
      }
    `,
    });

    const flagMesh = new THREE.Mesh(mergedFlags, flagMat);
    flagMesh.name = 'KulluPrayerFlags';
    flagMesh.userData.skipReflection = true;
    targetGroup.add(flagMesh);
    return flagMesh;
}

// 5B. Stone-Wall-Grade Voronoi Height-Interlocked Steep Relief POM + Self-Shadowing for Gravel & Leaf Floor
// Zero double-blended mush: varied small stone/leaf scales interlock cleanly with crisp crevices & shadows!
function injectGroundBrickWallRelief(mat, pack, cloudUniforms) {
    if (!mat || mat.userData._gndReliefInjected) return;
    const gSet = pack?.river_gravel;
    const lSet = pack?.autumn_ground;
    if (!gSet?.map || !lSet?.map) return;
    mat.userData._gndReliefInjected = true;

    const prevCompile = mat.onBeforeCompile;
    const prevKey = mat.customProgramCacheKey;
    mat.customProgramCacheKey = () => `${prevKey ? prevKey() : ''}-gndrelief-v5`;
    mat.onBeforeCompile = (shader, renderer) => {
        if (prevCompile) prevCompile(shader, renderer);
        shader.uniforms.uGndGravelAlb = { value: gSet.map };
        shader.uniforms.uGndGravelNorm = { value: gSet.normalMap || gSet.map };
        shader.uniforms.uGndGravelH = { value: gSet.heightMap || gSet.map };
        shader.uniforms.uGndLeafAlb = { value: lSet.map };
        shader.uniforms.uGndLeafNorm = { value: lSet.normalMap || lSet.map };
        shader.uniforms.uGndLeafH = { value: lSet.heightMap || lSet.map };
        shader.uniforms.uGndSunDir = cloudUniforms?.uSunDir || { value: new THREE.Vector3(0.5, 0.7, 0.4) };

        shader.vertexShader = shader.vertexShader
            .replace(
                '#include <common>',
                `#include <common>
                 varying vec3 vGndWPos;
                 varying vec3 vGndWNorm;`
            )
            .replace(
                '#include <worldpos_vertex>',
                `#include <worldpos_vertex>
                 vGndWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
                 vGndWNorm = normalize(mat3(modelMatrix) * objectNormal);`
            );

        shader.fragmentShader = shader.fragmentShader
            .replace(
                '#include <common>',
                `#include <common>
                 varying vec3 vGndWPos;
                 varying vec3 vGndWNorm;
                 uniform sampler2D uGndGravelAlb;
                 uniform sampler2D uGndGravelNorm;
                 uniform sampler2D uGndGravelH;
                 uniform sampler2D uGndLeafAlb;
                 uniform sampler2D uGndLeafNorm;
                 uniform sampler2D uGndLeafH;
                 uniform vec3 uGndSunDir;

                 float gndRiverEdgeX(float z) {
                   float d = max(-85.0 - z, 0.0);
                   float rc = -42.5 + 0.0052 * d * d + 4.8 * sin(z * 0.015 + 0.35) + 2.4 * cos(z * 0.035 - 0.80);
                   float s = 0.0104 * d;
                   float rw = (21.5 + 3.6 * sin(z * 0.021 - 0.50) + 1.7 * cos(z * 0.053 + 1.10)) * min(1.45, sqrt(1.0 + s * s));
                   return rc + rw;
                 }
                 // Zero-trig Dave Hoskins hash (eliminates 18 sin() SFUs per ground pixel!)
                 vec2 gndHash2(vec2 p) {
                   vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
                   p3 += dot(p3, p3.yzx + 33.33);
                   return fract((p3.xx + p3.yz) * p3.zy);
                 }
                 vec2 gndRot(float a, vec2 v) {
                   float c = cos(a), s = sin(a);
                   return vec2(c * v.x - s * v.y, s * v.x + c * v.y);
                 }
                 vec2 gndUnrot(float a, vec2 v) {
                   float c = cos(a), s = sin(a);
                   return vec2(c * v.x + s * v.y, -s * v.x + c * v.y);
                 }
                 // Locate 2 nearest Voronoi patches (each gets a random rotation & scale -> varied stone/leaf sizes!)
                 void gndVoronoi2(vec2 p, out vec2 id1, out vec2 id2, out float edgeGap) {
                   vec2 n = floor(p);
                   vec2 f = p - n;
                   float d1 = 1e9, d2 = 1e9;
                   id1 = n; id2 = n;
                   for (int j = -1; j <= 1; j++) {
                     for (int i = -1; i <= 1; i++) {
                       vec2 g = vec2(float(i), float(j));
                       vec2 o = gndHash2(n + g);
                       vec2 r = g + o - f;
                       float d = dot(r, r);
                       if (d < d1) {
                         d2 = d1; id2 = id1;
                         d1 = d;  id1 = n + g;
                       } else if (d < d2) {
                         d2 = d;  id2 = n + g;
                       }
                     }
                   }
                   edgeGap = sqrt(d2) - sqrt(d1);
                 }
                 // Fast mip-0 height fetch for intermediate POM/shadow march steps (zero anisotropic stall!)
                 float gndHeightFast(sampler2D hTex, vec2 xz, float f1, float ang1, vec2 off1) {
                   return textureLod(hTex, gndRot(ang1, xz * f1) + off1, 0.0).r;
                 }`
            )
            .replace(
                '#include <lights_physical_fragment>',
                `{
                   vec2 gDx = dFdx(vGndWPos.xz);
                   vec2 gDy = dFdy(vGndWPos.xz);
                   vec3 gToCam = cameraPosition - vGndWPos;
                   float gDist = length(gToCam);
                   float gFade = (1.0 - smoothstep(11.0, 22.0, gDist)) * smoothstep(-0.32, -0.05, vGndWPos.y);
                   if (gFade > 0.01 && vGndWNorm.y > 0.45) {
                     vec3 gV = gToCam / max(gDist, 1e-4);
                     // Smooth organic domain-warped biome curve (ZERO floor() square blocks!)
                     float zCl = clamp(vGndWPos.z, -24.0, 34.0);
                     float bwCx = 0.54 * sin(zCl * 0.145) + 0.26 * cos(zCl * 0.08 - 0.45);
                     float nMeand = smoothstep(26.0, 56.0, vGndWPos.z) * (3.2 * sin((vGndWPos.z - 26.0) * 0.042) + 1.5 * cos((vGndWPos.z - 26.0) * 0.095));
                     float sMeand = smoothstep(-19.0, -44.0, vGndWPos.z) * (2.4 * sin((vGndWPos.z + 19.0) * 0.055) + 1.1 * cos((vGndWPos.z + 19.0) * 0.11));
                     float trailCx = bwCx + nMeand + sMeand;
                     float shoreWarp = sin(vGndWPos.z * 0.27 + cos(vGndWPos.x * 0.38)) * 0.62
                                     + cos(vGndWPos.z * 0.68 - vGndWPos.x * 0.54) * 0.34
                                     + sin(vGndWPos.z * 1.45 + vGndWPos.x * 1.25) * 0.16;
                     float distFromBund = (trailCx - 2.20) - (vGndWPos.x + shoreWarp);
                     float gravelBias = clamp(smoothstep(-0.65, 2.15, distFromBund) * (1.0 - smoothstep(1.10, 1.70, vGndWPos.y)), 0.0, 1.0);
                     bool inBlendBand = (gravelBias > 0.02 && gravelBias < 0.98);
                     bool useGravel = (gravelBias >= 0.5);

                     // Voronoi patches give varying small stone sizes (gravel) or varied leaf clusters (leaf floor)
                     vec2 vId1, vId2;
                     float edgeGap;
                     gndVoronoi2(vGndWPos.xz * (useGravel ? 0.52 : 0.44), vId1, vId2, edgeGap);
                     vec2 hA = gndHash2(vId1 + vec2(3.1, 7.7));
                     vec2 hB = gndHash2(vId2 + vec2(3.1, 7.7));
                     vec2 hA2 = gndHash2(vId1 + vec2(19.4, 2.3));
                     vec2 hB2 = gndHash2(vId2 + vec2(19.4, 2.3));

                     float ang1 = hA.x * 6.2831853;
                     float ang2 = hB.x * 6.2831853;
                     // Varied stone sizes (0.82x..1.42x) on gravel, varied leaf sizes (0.86x..1.28x) on leaf floor
                     float sc1  = useGravel ? mix(0.82, 1.42, hA.y) : mix(0.86, 1.28, hA.y);
                     float sc2  = useGravel ? mix(0.82, 1.42, hB.y) : mix(0.86, 1.28, hB.y);
                     // Larger realistic leaf scale (0.44) eliminates gritty tiny coffee-ground look!
                     float baseFreq = useGravel ? 0.96 : 0.44;
                     float f1 = baseFreq * sc1;
                     float tGap = clamp(edgeGap / 0.18, 0.0, 1.0);
                     float baseW1 = 0.5 + 0.5 * (tGap * tGap * (3.0 - 2.0 * tGap));
                     bool needSecond = (edgeGap < 0.18);

                     // 6-Step Fast Steep Relief POM + Secant Refinement (4x fewer height taps, identical sharpness!)
                     float hScale = (useGravel ? 0.068 : 0.086) * gFade;
                     vec2 pDir = (gV.xz / max(gV.y, 0.28)) * hScale;
                     vec2 curXZ = vGndWPos.xz;
                     vec2 stepXZ = pDir * (1.0 / 6.0);
                     float layerD = 0.0;
                     float hSample = useGravel
                       ? gndHeightFast(uGndGravelH, curXZ, f1, ang1, hA2)
                       : gndHeightFast(uGndLeafH,   curXZ, f1, ang1, hA2);
                     float prevH = hSample;
                     for (int s = 0; s < 6; s++) {
                       if ((1.0 - hSample) <= layerD) break;
                       prevH = hSample;
                       curXZ -= stepXZ;
                       layerD += (1.0 / 6.0);
                       hSample = useGravel
                         ? gndHeightFast(uGndGravelH, curXZ, f1, ang1, hA2)
                         : gndHeightFast(uGndLeafH,   curXZ, f1, ang1, hA2);
                     }
                     float afterD = (1.0 - hSample) - layerD;
                     float beforeD = (1.0 - prevH) - (layerD - 1.0 / 6.0);
                     float wt = clamp(afterD / min(afterD - beforeD, -1e-4), 0.0, 1.0);
                     vec2 hitXZ = curXZ + stepXZ * wt;
                     float h1Hit = mix(hSample, prevH, wt);
                     float w1Hit = 1.0;
                     float hitH = h1Hit;
                     if (needSecond) {
                       float f2h = baseFreq * sc2;
                       float h2Hit = useGravel
                         ? gndHeightFast(uGndGravelH, hitXZ, f2h, ang2, hB2)
                         : gndHeightFast(uGndLeafH,   hitXZ, f2h, ang2, hB2);
                       float s1 = baseW1 + h1Hit * 0.36;
                       float s2 = (1.0 - baseW1) + h2Hit * 0.36;
                       float ma = max(s1, s2) - 0.12;
                       float b1 = max(s1 - ma, 0.0);
                       float b2 = max(s2 - ma, 0.0);
                       w1Hit = b1 / max(b1 + b2, 1e-4);
                       hitH = mix(h2Hit, h1Hit, w1Hit);
                     }

                     // 3-Step Crisp Directional Sun Self-Shadowing (single dominant cell, zero sampler stall)
                     vec3 gSun = normalize(uGndSunDir);
                     float selfShad = 0.0;
                     if (gSun.y > 0.05 && gDist < 15.0) {
                       vec2 lDir = (gSun.xz / max(gSun.y, 0.26)) * hScale;
                       for (int ls = 1; ls <= 3; ls++) {
                         float dh = float(ls) * 0.28 * (1.0 - hitH);
                         float hs = useGravel
                           ? gndHeightFast(uGndGravelH, hitXZ + lDir * dh, f1, ang1, hA2)
                           : gndHeightFast(uGndLeafH,   hitXZ + lDir * dh, f1, ang1, hA2);
                         selfShad = max(selfShad, (hs - (hitH + dh)) * 4.2);
                       }
                     }
                     selfShad = clamp(selfShad, 0.0, 0.78) * gFade;

                     // Sample 100% razor-sharp parallax-shifted albedo & properly un-rotated tangent normal map
                     vec2 uv1 = gndRot(ang1, hitXZ * f1) + hA2;
                     vec2 dx1 = gndRot(ang1, gDx * f1);
                     vec2 dy1 = gndRot(ang1, gDy * f1);
                     vec3 alb1 = useGravel ? textureGrad(uGndGravelAlb, uv1, dx1, dy1).rgb : textureGrad(uGndLeafAlb, uv1, dx1, dy1).rgb;
                     vec2 n1Raw = (useGravel ? textureGrad(uGndGravelNorm, uv1, dx1, dy1).rg : textureGrad(uGndLeafNorm, uv1, dx1, dy1).rg) * 2.0 - 1.0;
                     vec2 nW1 = gndUnrot(ang1, n1Raw);

                     vec3 pomAlb = alb1;
                     vec2 nW = nW1;
                     if (needSecond && w1Hit < 0.995) {
                       float f2 = baseFreq * sc2;
                       vec2 uv2 = gndRot(ang2, hitXZ * f2) + hB2;
                       vec2 dx2 = gndRot(ang2, gDx * f2);
                       vec2 dy2 = gndRot(ang2, gDy * f2);
                       vec3 alb2 = useGravel ? textureGrad(uGndGravelAlb, uv2, dx2, dy2).rgb : textureGrad(uGndLeafAlb, uv2, dx2, dy2).rgb;
                       vec2 n2Raw = (useGravel ? textureGrad(uGndGravelNorm, uv2, dx2, dy2).rg : textureGrad(uGndLeafNorm, uv2, dx2, dy2).rg) * 2.0 - 1.0;
                       vec2 nW2 = gndUnrot(ang2, n2Raw);
                       pomAlb = mix(alb2, alb1, w1Hit);
                       nW = mix(nW2, nW1, w1Hit);
                     }

                     // Grade gravel OR height-interlock leaves organically over river gravel across the 2.8m transition band!
                     vec3 finalAlb = pomAlb;
                     vec2 finalNW  = nW;
                     float finalH  = hitH;
                     float finalGravelW = useGravel ? 1.0 : 0.0;

                     if (useGravel || inBlendBand) {
                       vec2 gUvAlt = gndRot(ang1, hitXZ * (0.96 * sc1)) + hA2;
                       vec3 rawG = useGravel ? pomAlb : textureLod(uGndGravelAlb, gUvAlt, 0.0).rgb;
                       float gH  = useGravel ? hitH   : textureLod(uGndGravelH,   gUvAlt, 0.0).r;
                       vec2 gN   = useGravel ? nW     : gndUnrot(ang1, textureLod(uGndGravelNorm, gUvAlt, 0.0).rg * 2.0 - 1.0);

                       float gLum = dot(rawG, vec3(0.2126, 0.7152, 0.0722));
                       vec3 coolShingle = mix(vec3(gLum), rawG, 0.36) * vec3(0.95, 0.97, 1.04);
                       float riverEdgeX = gndRiverEdgeX(vGndWPos.z);
                       float braidCoord = (vGndWPos.x - riverEdgeX) * 0.52 + sin(vGndWPos.z * 0.075) * 1.4;
                       float siltChannel = smoothstep(0.42, 0.84, 0.5 + 0.5 * sin(braidCoord * 1.85 + cos(vGndWPos.z * 0.14) * 1.2));
                       float sandPatch   = smoothstep(0.32, 0.76, 0.5 + 0.5 * sin(vGndWPos.x * 0.34 - vGndWPos.z * 0.11 + sin(vGndWPos.z * 0.22)));
                       vec3 paleSand = vec3(0.24, 0.235, 0.218) * (0.84 + 0.32 * gLum);
                       vec3 dampSilt = vec3(0.115, 0.112, 0.102) * (0.82 + 0.36 * gLum);
                       vec3 gradedG = mix(coolShingle, paleSand, sandPatch * 0.44 * (1.0 - gH * 0.55));
                       gradedG = mix(gradedG, dampSilt, siltChannel * 0.48 * smoothstep(0.65, 0.05, gH));
                       gN *= mix(1.0, 0.48, sandPatch * 0.55);

                       if (!inBlendBand) {
                         finalAlb = gradedG;
                         finalNW  = gN;
                         finalH   = gH;
                         finalGravelW = 1.0;
                       } else {
                         vec2 lUvAlt = gndRot(ang1, hitXZ * (0.44 * sc1)) + hA2;
                         vec3 rawL = useGravel ? textureLod(uGndLeafAlb, lUvAlt, 0.0).rgb : pomAlb;
                         float lH  = useGravel ? textureLod(uGndLeafH,   lUvAlt, 0.0).r   : hitH;
                         vec2 lN   = useGravel ? gndUnrot(ang1, textureLod(uGndLeafNorm, lUvAlt, 0.0).rg * 2.0 - 1.0) : nW;
                         // Crisp dry parchment-tan grade on leaf carpet
                         rawL *= vec3(1.12, 1.04, 0.90);
                         // Height-map interlocking: curled leaves pile over gravel pockets while tall cobbles poke through!
                         float leafScore   = (1.0 - gravelBias) + lH * 0.68;
                         float gravelScore = gravelBias + gH * 0.58;
                         float gBlendW = smoothstep(-0.10, 0.10, gravelScore - leafScore);
                         finalAlb = mix(rawL, gradedG, gBlendW);
                         finalNW  = mix(lN, gN, gBlendW);
                         finalH   = mix(lH, gH, gBlendW);
                         finalGravelW = gBlendW;
                       }
                     } else {
                       finalAlb = pomAlb * vec3(1.12, 1.04, 0.90);
                     }

                     // Always apply at full gFade (never drops to 0 at boundary -> zero blurry stripe!)
                     float applyW = gFade;
                     float cavAO = mix(0.32, 1.22, smoothstep(0.06, 0.88, finalH));
                     diffuseColor.rgb = mix(diffuseColor.rgb, finalAlb, applyW) * mix(1.0, cavAO, applyW * 0.94) * (1.0 - selfShad * 0.78 * applyW);

                     vec3 wnPert = normalize(vGndWNorm + vec3(finalNW.x, 0.0, finalNW.y) * (mix(2.05, 1.85, finalGravelW) * applyW));
                     vec3 vnPert = normalize((viewMatrix * vec4(wnPert, 0.0)).xyz);
                     normal = normalize(mix(normal, vnPert, applyW * 0.92));

                     float surfRough = mix(
                       mix(0.94, 0.60, smoothstep(0.48, 0.92, finalH)),
                       mix(0.96, 0.52, smoothstep(0.45, 0.90, finalH)),
                       finalGravelW
                     );
                     roughnessFactor = mix(roughnessFactor, surfRough, applyW * 0.85);
                   }
                 }
                 #include <lights_physical_fragment>`
            );
    };
    mat.needsUpdate = true;
}

// 6. Retro-tag foreground architecture, boulders, hero bark & cottage windows for GroundBlend + InteriorMapping
function tagForegroundMaterials(scene, duskEmissiveMaterials, repatchMaterial, pack, cloudUniforms) {
    const duskSet = new Set(duskEmissiveMaterials || []);
    const tagged = new Set();
    const box = new THREE.Box3();
    const size = new THREE.Vector3();

    scene.traverse((obj) => {
        if (!obj.isMesh || !obj.material) return;
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];

        for (const mat of mats) {
            if (!mat || !mat.isMeshStandardMaterial || tagged.has(mat)) continue;
            let dirty = false;
            const slot = mat.userData?.pbrSlot || '';

            // Hide legacy stiff vertical brown grass fence cards (replaced by real 3D Poly Haven reeds, bushes & shrubs!)
            if (slot === 'scrub_grass') {
                obj.visible = false;
                continue;
            }

            if (mat.color && !mat.map && mat.color.r > 0.55 && mat.color.r > mat.color.g * 1.25 && mat.color.b > 0.30) {
                mat.color.setHex(0x3a322c);
                mat.roughness = 0.86;
                mat.metalness = 0.06;
                dirty = true;
            }

            if (mat.userData?.roamerHeroBark) {
                mat.userData.roamerGroundBlend = { mode: 3.0 };
                dirty = true;
            } else if (slot === 'boulder' || slot === 'river_boulder') {
                mat.userData.roamerGroundBlend = { mode: 1.0 };
                dirty = true;
            } else if (slot === 'stone_wall' || slot === 'stucco' || slot === 'dark_wood' || slot === 'plank' || slot === 'lime_stucco' || slot === 'dark_timber' || slot === 'weathered_planks') {
                mat.userData.roamerGroundBlend = { mode: 2.0, rainStreaks: (slot === 'stucco' || slot === 'lime_stucco' || slot === 'stone_wall') ? 1.0 : 0.0 };
                if (slot === 'stone_wall' || slot === 'plank' || slot === 'weathered_planks') {
                    mat.userData.roamerRelief = { scale: slot === 'stone_wall' ? 0.058 : 0.024 };
                }
                dirty = true;
            } else if (duskSet.has(mat)) {
                if (!obj.geometry.boundingBox) obj.geometry.computeBoundingBox();
                if (obj.geometry.boundingBox) {
                    box.copy(obj.geometry.boundingBox).applyMatrix4(obj.matrixWorld);
                    box.getSize(size);
                    const maxDim = Math.max(size.x, size.y, size.z);
                    if (maxDim >= 0.45) {
                        mat.userData.roamerInterior = { enabled: true };
                        mat.roughness = 0.14;
                        mat.metalness = 0.06;
                        dirty = true;
                    }
                }
            }

            if (dirty) {
                tagged.add(mat);
                if (repatchMaterial) repatchMaterial(mat);
            }

            // Inject Brick-Wall-Grade Steep Relief POM + Self-Shadowing onto terrain gravel & autumn leaf floor
            if (slot === 'autumn_ground' || slot === 'river_gravel') {
                injectGroundBrickWallRelief(mat, pack, cloudUniforms);
            }
        }
    });
    return tagged.size;
}

export async function buildForegroundReality({
    scene,
    valleyGroup,
    sampleValleyY,
    pack,
    duskEmissiveMaterials = [],
    cloudUniforms,
    corridorDemUniforms,
    patchMaterial,
    repatchMaterial,
    maxAnisotropy = 4,
}) {
    if (!scene || !valleyGroup || typeof sampleValleyY !== 'function') return null;

    // 1. Bake local 256x256 R16F ground DEM & push live to shared shader uniforms
    const dem = bakeCorridorGroundDEM(sampleValleyY);
    corridorDemUniforms.uCorridorDemTex.value = dem.tex;
    corridorDemUniforms.uCorridorDemBounds.value.copy(dem.bounds);
    corridorDemUniforms.uCorridorDemEnabled.value = 1.0;

    // 2. Retro-tag existing hero bark, boulders, stone wall, stucco & cottage windows
    const taggedCount = tagForegroundMaterials(scene, duskEmissiveMaterials, repatchMaterial, pack, cloudUniforms);

    // 3. Build 3D foreground geometry anchored to exact terrain heightfield
    const roots = null;
    const cobbles = buildRiverbankCobbleClusters(valleyGroup, sampleValleyY, pack, patchMaterial);
    const leaves3D = buildGroundAutumnLeaves3D(valleyGroup, sampleValleyY, pack, patchMaterial);
    const driftwood = null;
    const ferns = null;
    const flags = buildHimalayanPrayerFlags(valleyGroup, sampleValleyY, cloudUniforms);
    const shrubs = await buildHeroPolyHavenShrubs(valleyGroup, sampleValleyY, patchMaterial, maxAnisotropy);

    console.info(
        `[UltraFG] Foundation active: 256^2 Corridor DEM + ${taggedCount} ground-blended/interior materials + `
        + `${cobbles?.count ?? 0} 3D cobbles + ${leaves3D?.count ?? 0} 3D curled autumn leaves + `
        + `${shrubs.length > 0 ? '10 hero Poly Haven shrubs + ' : ''}Kullu prayer flags.`
    );

    return { dem, roots, cobbles, leaves3D, driftwood, ferns, flags, shrubs };
}