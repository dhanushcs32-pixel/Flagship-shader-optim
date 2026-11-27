import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const MTN_BASE = './assets/models/mountains';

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
    if (x < farEdge && z >= -360.0 && z <= 520.0) return true;
    if (x <= -900.0 && z >= -780.0 && z <= 720.0) return true;
    if (x > eastMtnJoinX(z) && z >= -420.0 && z <= 520.0) return true;
    return false;
}

export async function loadMountainDEM() {
    const [metaRes, binRes] = await Promise.all([
        fetch(`${MTN_BASE}/mountains_dem_meta.json`),
        fetch(`${MTN_BASE}/mountains_dem_256.bin`),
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
    const minX = b.minX ?? b.min_x ?? -1960.0;
    const maxX = b.maxX ?? b.max_x ?? 920.0;
    const minZ = b.minZ ?? b.min_z ?? -760.0;
    const maxZ = b.maxZ ?? b.max_z ?? 720.0;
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

/**
 * Re-seats foothill InstancedMesh trees onto the new Blender mountain DEM so no tree
 * floats or sinks after swapping from the old procedural heightfield.
 */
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

export async function upgradeMountainsWithGLBs({
    valleyGroup,
    oldMountainMeshes = [],
    patchMaterial,
    maxAnisotropy = 4,
}) {
    if (!valleyGroup) return { loaded: 0, dem: null };
    const loader = new GLTFLoader();

    const specs = [
        {
            name: 'WestKulluMassifGLB',
            url: `${MTN_BASE}/west_kullu_massif.glb`,
            oldIdx: 0,
            aerial: { startDist: 165.0, endDist: 1480.0, alpenglow: 0.92 },
            normalGain: 1.15,
        },
        {
            name: 'EastKulluMassifGLB',
            url: `${MTN_BASE}/east_kullu_massif.glb`,
            oldIdx: 1,
            aerial: { startDist: 145.0, endDist: 1420.0, alpenglow: 0.90 },
            normalGain: 1.12,
        },
        {
            name: 'PirPanjalBackdropGLB',
            url: `${MTN_BASE}/pir_panjal_backdrop.glb`,
            oldIdx: 2,
            aerial: { startDist: 380.0, endDist: 2500.0, alpenglow: 1.24 },
            normalGain: 1.05,
        },
    ];

    let loaded = 0;
    const loadedRoots = [];

    const glbPromise = Promise.all(
        specs.map(async (spec) => {
            try {
                const gltf = await loader.loadAsync(spec.url);
                const root = gltf.scene;
                root.name = spec.name;

                root.traverse((obj) => {
                    if (!obj.isMesh) return;
                    obj.castShadow = false;
                    obj.receiveShadow = false; // Outside 92m boardwalk frustum; shaded by 512^2 Alpine Valley Shadow Map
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
                        mat.fog = false; // Handled by altitude-aware roamerAerial + Froxel V-Notch volume
                        mat.envMapIntensity = 0.44;
                        mat.userData.roamerAerial = spec.aerial;
                        if (patchMaterial) patchMaterial(mat);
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
    return { loaded, dem, roots: loadedRoots };
}