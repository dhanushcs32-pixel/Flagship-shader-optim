import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const GLB_BASE = './assets/models';

function hash01(n) {
    return Math.abs(Math.sin(n * 12.9898 + 4.1414) * 43758.5453) % 1;
}

function isFoliageSubmesh(mesh, mat) {
    const tag = `${mesh.name || ''} ${mat?.name || ''}`;
    return (
        Boolean(mat?.transparent) ||
        (mat?.alphaTest ?? 0) > 0.01 ||
        mat?.side === THREE.DoubleSide ||
        /foliage|leaf|leaves|needle|crown|shrub/i.test(tag)
    );
}

// Preserves deep Blender-baked interior crown AO so cards shade as a rich 3D volume instead of looking flat/milky
function normalizeVertexColorRGB(geo, isFoliage = true) {
    const attr = geo.attributes.color;
    if (!attr) return;
    const out = new Float32Array(attr.count * 3);
    const gamma = isFoliage ? 1.45 : 1.15;
    const aoFloor = isFoliage ? 0.16 : 0.34;
    const aoSpan = isFoliage ? 0.86 : 0.66;

    for (let i = 0; i < attr.count; i++) {
        let r = attr.getX(i);
        let g = attr.getY(i);
        let b = attr.getZ(i);
        if (!attr.normalized && (r > 1.5 || g > 1.5 || b > 1.5)) {
            const div = attr.array instanceof Uint16Array ? 65535 : 255;
            r /= div; g /= div; b /= div;
        }
        const vr = aoFloor + aoSpan * Math.pow(Math.max(0, Math.min(1, r)), gamma);
        const vg = aoFloor + aoSpan * Math.pow(Math.max(0, Math.min(1, g)), gamma);
        const vb = aoFloor + aoSpan * Math.pow(Math.max(0, Math.min(1, b)), gamma);
        out[i * 3] = vr;
        out[i * 3 + 1] = vg;
        out[i * 3 + 2] = vb;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(out, 3));
}

// Grounded, photographic Kullu late-autumn palette (deep olives, dusty sage, bronze, russet, selective gold)
function evalNaturalInstanceTint(kind, idx, outCol) {
    const h1 = hash01(idx * 1.17 + 0.31);
    const h2 = hash01(idx * 3.73 + 5.19);
    const lum = (kind === 'cedar' ? 0.66 : 0.68) + h2 * 0.26;

    if (kind === 'cedar') {
        // Muted dark Himalayan deodar olive-pine (kills bright saturated grass-green look)
        outCol.setRGB(
            lum * (0.82 + h1 * 0.12),
            lum * (0.88 + h1 * 0.10),
            lum * (0.80 + (1 - h1) * 0.12)
        );
    } else if (kind === 'broadleaf') {
        const tints = [
            [0.58, 0.70, 0.46], // deep dark late-autumn olive
            [0.68, 0.76, 0.54], // dusty Himalayan sage-olive
            [0.86, 0.82, 0.50], // olive-gold transition
            [0.98, 0.80, 0.46], // warm honey ochre
            [0.84, 0.56, 0.36], // burnt autumn russet
            [0.66, 0.50, 0.36], // deep umber-bronze
            [0.80, 0.70, 0.48], // weathered straw-brown
        ];
        const t = tints[Math.floor(h1 * tints.length) % tints.length];
        outCol.setRGB(t[0] * lum, t[1] * lum, t[2] * lum);
    } else {
        // Dark riparian olive & dry ochre riverbank scrub
        outCol.setRGB(
            lum * (0.76 + h1 * 0.18),
            lum * (0.78 + h1 * 0.14),
            lum * (0.58 + (1 - h1) * 0.16)
        );
    }
}

// Deduplicates dense overlaps to recover FPS, varies aspect ratio & lean, and splits near shadow-casting trees
function collectSpacedMatrices(sourceInst, minSpacing, scaleMul = 1.0) {
    const shadowMatrices = [];
    const farMatrices = [];
    const keptPos = [];
    const minDist2 = minSpacing * minSpacing;

    const tmpMat = new THREE.Matrix4();
    const pos = new THREE.Vector3();
    const quat = new THREE.Quaternion();
    const scl = new THREE.Vector3();
    const euler = new THREE.Euler();
    const asym = new THREE.Vector3();

    for (let i = 0; i < sourceInst.count; i++) {
        sourceInst.getMatrixAt(i, tmpMat);
        tmpMat.decompose(pos, quat, scl);

        const nearCorridor = Math.abs(pos.z) < 110 && pos.x > -110 && pos.x < 55;
        const reqDist2 = nearCorridor ? minDist2 * 0.78 : minDist2;

        let tooClose = false;
        for (let k = 0; k < keptPos.length; k++) {
            const dx = pos.x - keptPos[k].x;
            const dz = pos.z - keptPos[k].z;
            if (dx * dx + dz * dz < reqDist2) {
                tooClose = true;
                break;
            }
        }
        if (tooClose) continue;

        // Asymmetric width/height & slight organic hillside lean breaks up identical-model repetition
        const hA = hash01(i * 2.13 + 1.1);
        const hB = hash01(i * 4.91 + 2.7);
        const hC = hash01(i * 6.37 + 8.4);
        const hD = hash01(i * 8.19 + 3.2);
        const hE = hash01(i * 9.71 + 6.5);
        const hF = hash01(i * 11.43 + 0.9);

        asym.set(
            scaleMul * (0.85 + hA * 0.33),
            scaleMul * (0.88 + hB * 0.26),
            scaleMul * (0.85 + hC * 0.33)
        );
        scl.multiply(asym);
        euler.set((hD - 0.5) * 0.11, hE * Math.PI * 2, (hF - 0.5) * 0.11);
        quat.setFromEuler(euler);

        const outMat = new THREE.Matrix4().compose(pos, quat, scl);
        keptPos.push(pos.clone());

        // Trees inside the 92m boardwalk/cottage directional shadow frustum cast real PCSS ground shadows
        const inShadowZone = pos.x > -42 && pos.x < 56 && pos.z > -52 && pos.z < 76;
        if (inShadowZone) shadowMatrices.push(outMat);
        else farMatrices.push(outMat);
    }

    return { shadowMatrices, farMatrices };
}

function makeInstancedBatch(geo, mat, matrices, kind, foliage, castShadow, seedOffset = 0) {
    if (!matrices || matrices.length === 0) return null;
    const inst = new THREE.InstancedMesh(geo, mat, matrices.length);
    inst.receiveShadow = true;
    inst.castShadow = castShadow;
    if (kind === 'shrub') inst.userData.skipReflection = true;

    const tmpCol = new THREE.Color();
    for (let i = 0; i < matrices.length; i++) {
        inst.setMatrixAt(i, matrices[i]);
        if (foliage) {
            evalNaturalInstanceTint(kind, i + seedOffset, tmpCol);
            inst.setColorAt(i, tmpCol);
        }
    }
    inst.instanceMatrix.needsUpdate = true;
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
    return inst;
}

async function buildInstancedFromGLB({
    loader,
    url,
    kind,
    shadowMatrices,
    farMatrices,
    patchMaterial,
    maxAnisotropy = 4,
    windAmp = 0.045,
    sssColorHex = 0xe0c462,
}) {
    const gltf = await loader.loadAsync(url);
    const root = gltf.scene;
    root.updateMatrixWorld(true);

    const created = [];

    root.traverse((obj) => {
        if (!obj.isMesh || !obj.geometry) return;
        const geo = obj.geometry.clone();
        geo.applyMatrix4(obj.matrixWorld);
        const rawMat = Array.isArray(obj.material) ? obj.material[0] : obj.material;
        const foliage = isFoliageSubmesh(obj, rawMat);
        normalizeVertexColorRGB(geo, foliage);
        if (!geo.attributes.normal) geo.computeVertexNormals();

        const mat = rawMat && rawMat.isMeshStandardMaterial
            ? rawMat.clone()
            : new THREE.MeshStandardMaterial({
                map: rawMat?.map || null,
                normalMap: rawMat?.normalMap || null,
                roughnessMap: rawMat?.roughnessMap || null,
                color: rawMat?.color ? rawMat.color.clone() : new THREE.Color(0xffffff),
                roughness: 0.86,
                metalness: 0.0,
            });

        if (mat.map) {
            mat.map.colorSpace = THREE.SRGBColorSpace;
            mat.map.anisotropy = maxAnisotropy;
        }
        if (mat.normalMap) {
            mat.normalMap.anisotropy = maxAnisotropy;
            mat.normalScale.set(foliage ? 1.35 : 1.15, foliage ? 1.35 : 1.15);
        }
        if (mat.roughnessMap) mat.roughnessMap.anisotropy = maxAnisotropy;

        mat.vertexColors = Boolean(geo.attributes.color);
        mat.metalness = 0.0;

        if (foliage) {
            mat.transparent = false;
            mat.alphaTest = kind === 'cedar' ? 0.50 : 0.44;
            mat.alphaToCoverage = true;
            mat.side = THREE.DoubleSide;
            mat.roughness = kind === 'cedar' ? 0.88 : 0.82;
            mat.envMapIntensity = 0.28;
            mat.userData.roamerFoliage = {
                windAmp,
                anchorMode: 2.0,
                sssStrength: kind === 'cedar' ? 0.18 : 0.34,
                sssColor: new THREE.Color(sssColorHex),
                cuticleGain: kind === 'cedar' ? 0.22 : 0.36,
                bounceGain: kind === 'cedar' ? 0.42 : 0.54,
            };
        } else {
            mat.color.multiplyScalar(0.76);
            mat.roughness = Math.max(mat.roughness ?? 0.90, 0.88);
            mat.envMapIntensity = 0.26;
        }
        mat.userData.roamerAerial = { startDist: 95.0, endDist: 560.0, alpenglow: 0.26 };
        if (patchMaterial) patchMaterial(mat);

        const nearBatch = makeInstancedBatch(geo, mat, shadowMatrices, kind, foliage, true, 0);
        const farBatch = makeInstancedBatch(geo, mat, farMatrices, kind, foliage, false, 1000);
        if (nearBatch) created.push(nearBatch);
        if (farBatch) created.push(farBatch);
    });

    return created;
}

export async function upgradeFarForestWithGLBs(parentGroup, forestRefs, patchMaterial, maxAnisotropy = 4) {
    if (!parentGroup || !forestRefs) return { swapped: 0, meshes: [] };
    const loader = new GLTFLoader();
    let swapped = 0;
    const allMeshes = [];

    const jobs = [
        {
            kind: 'cedar',
            url: `${GLB_BASE}/deodar_cedar_kullu.glb`,
            source: forestRefs.cdCrowns,
            hideGroup: [forestRefs.cdTrunks, forestRefs.cdCrowns],
            minSpacing: 8.6,
            scaleMul: 0.98,
            windAmp: 0.032,
            sssColorHex: 0x7a964c,
        },
        {
            kind: 'broadleaf',
            url: `${GLB_BASE}/autumn_broadleaf_kullu.glb`,
            source: forestRefs.blCrowns,
            hideGroup: [forestRefs.blTrunks, forestRefs.blCrowns],
            minSpacing: 7.6,
            scaleMul: 1.00,
            windAmp: 0.052,
            sssColorHex: 0xdca84c,
        },
        {
            kind: 'shrub',
            url: `${GLB_BASE}/riparian_shrub_kullu.glb`,
            source: forestRefs.blScrub,
            hideGroup: [forestRefs.blScrub],
            minSpacing: 6.0,
            scaleMul: 1.02,
            windAmp: 0.042,
            sssColorHex: 0xbda656,
        },
    ];

    await Promise.all(
        jobs.map(async (job) => {
            if (!job.source || job.source.count <= 0) return;
            const { shadowMatrices, farMatrices } = collectSpacedMatrices(job.source, job.minSpacing, job.scaleMul);
            if (shadowMatrices.length === 0 && farMatrices.length === 0) return;

            try {
                const meshes = await buildInstancedFromGLB({
                    loader,
                    url: job.url,
                    kind: job.kind,
                    shadowMatrices,
                    farMatrices,
                    patchMaterial,
                    maxAnisotropy,
                    windAmp: job.windAmp,
                    sssColorHex: job.sssColorHex,
                });
                if (meshes.length > 0) {
                    for (const m of meshes) {
                        parentGroup.add(m);
                        allMeshes.push(m);
                    }
                    for (const oldM of job.hideGroup) {
                        if (oldM) oldM.visible = false;
                    }
                    swapped++;
                }
            } catch (err) {
                console.warn(`[UltraGLB] Could not load ${job.url}:`, err);
            }
        })
    );

    return { swapped, meshes: allMeshes };
}