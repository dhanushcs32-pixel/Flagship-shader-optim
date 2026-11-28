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
        out[i * 3] = aoFloor + aoSpan * Math.pow(Math.max(0, Math.min(1, r)), gamma);
        out[i * 3 + 1] = aoFloor + aoSpan * Math.pow(Math.max(0, Math.min(1, g)), gamma);
        out[i * 3 + 2] = aoFloor + aoSpan * Math.pow(Math.max(0, Math.min(1, b)), gamma);
    }
    geo.setAttribute('color', new THREE.BufferAttribute(out, 3));
}

function evalNaturalInstanceTint(kind, idx, outCol) {
    const h1 = hash01(idx * 1.17 + 0.31);
    const h2 = hash01(idx * 3.73 + 5.19);
    const lum = (kind === 'cedar' ? 0.66 : 0.74) + h2 * 0.22;

    if (kind === 'cedar') {
        outCol.setRGB(lum * (0.68 + h1 * 0.10), lum * (0.82 + h1 * 0.08), lum * (0.70 + (1 - h1) * 0.10));
    } else if (kind === 'broadleaf') {
        const tints = [
            [0.62, 0.68, 0.54], // deep Himalayan alder olive
            [0.72, 0.74, 0.58], // dusty riverbank sage
            [0.86, 0.78, 0.56], // natural golden-ochre poplar
            [0.82, 0.68, 0.48], // warm late-autumn honey
            [0.76, 0.58, 0.44], // muted earthy russet (zero neon orange!)
            [0.70, 0.64, 0.52], // dry November bronze
        ];
        const t = tints[Math.floor(h1 * tints.length) % tints.length];
        outCol.setRGB(t[0] * lum, t[1] * lum, t[2] * lum);
    } else {
        outCol.setRGB(lum * (0.64 + h1 * 0.12), lum * (0.68 + h1 * 0.08), lum * (0.52 + (1 - h1) * 0.10));
    }
}

// Splits forest into near 3D hero .glb zone (0..45m boardwalk/cottage) and far 5-species Octahedral Impostors
function splitNear3DAndFarOcta(sourceInst, minSpacing, scaleMul = 1.0, refHeight = 13.0) {
    const nearMatrices = [];
    const farEntries = [];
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
        const reqDist2 = nearCorridor ? minDist2 * 0.74 : minDist2;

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
        keptPos.push(pos.clone());

        const hA = hash01(i * 2.13 + 1.1);
        const hB = hash01(i * 4.91 + 2.7);
        const hC = hash01(i * 6.37 + 8.4);
        const hD = hash01(i * 8.19 + 3.2);
        const hE = hash01(i * 9.71 + 6.5);
        const hF = hash01(i * 11.43 + 0.9);

        // Near corridor only for 3D .glb; 100% of far bank uses one unified 5-species octahedral forest (+10 FPS, zero clash!)
        const inNear3D = pos.x > -34 && pos.x < 50 && pos.z > -38 && pos.z < 60;
        if (inNear3D) {
            asym.set(
                scaleMul * (0.85 + hA * 0.33),
                scaleMul * (0.88 + hB * 0.26),
                scaleMul * (0.85 + hC * 0.33)
            );
            scl.multiply(asym);
            euler.set((hD - 0.5) * 0.11, hE * Math.PI * 2, (hF - 0.5) * 0.11);
            quat.setFromEuler(euler);
            nearMatrices.push(new THREE.Matrix4().compose(pos, quat, scl));
        } else {
            farEntries.push({
                x: pos.x,
                y: pos.y,
                z: pos.z,
                baseHeight: scl.y * refHeight * scaleMul * (0.86 + hB * 0.30),
                yaw: hE * Math.PI * 2,
                seed: i,
            });
        }
    }
    return { nearMatrices, farEntries };
}

async function buildNearHeroGLB({
    loader,
    url,
    kind,
    matrices,
    patchMaterial,
    maxAnisotropy = 4,
    windAmp = 0.045,
    sssColorHex = 0xe0c462,
}) {
    if (!matrices || matrices.length === 0) return [];
    const gltf = await loader.loadAsync(url);
    const root = gltf.scene;
    root.updateMatrixWorld(true);

    const created = [];
    const tmpCol = new THREE.Color();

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
            mat.alphaTest = kind === 'cedar' ? 0.24 : 0.28;
            mat.alphaToCoverage = false;
            mat.side = THREE.DoubleSide;
            mat.roughness = kind === 'cedar' ? 0.88 : 0.82;
            mat.envMapIntensity = 0.26;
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
            mat.envMapIntensity = 0.24;
        }
        mat.userData.roamerAerial = { startDist: 95.0, endDist: 1200.0, alpenglow: 0.26 };
        if (patchMaterial) patchMaterial(mat);

        const inst = new THREE.InstancedMesh(geo, mat, matrices.length);
        inst.receiveShadow = true;
        inst.castShadow = true;
        if (kind === 'shrub') inst.userData.skipReflection = true;

        for (let i = 0; i < matrices.length; i++) {
            inst.setMatrixAt(i, matrices[i]);
            if (foliage) {
                evalNaturalInstanceTint(kind, i, tmpCol);
                inst.setColorAt(i, tmpCol);
            }
        }
        inst.instanceMatrix.needsUpdate = true;
        if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
        created.push(inst);
    });

    return created;
}

export async function upgradeFarForestWithGLBs(
    parentGroup,
    forestRefs,
    patchMaterial,
    maxAnisotropy = 4,
    octaSystem = null
) {
    if (!parentGroup || !forestRefs) return { swapped: 0, meshes: [] };
    const loader = new GLTFLoader();
    let swapped = 0;
    const allMeshes = [];
    const tmpCol = new THREE.Color();

    const jobs = [
        {
            kind: 'cedar',
            url: `${GLB_BASE}/deodar_cedar_kullu.glb`,
            source: forestRefs.cdCrowns,
            hideGroup: [forestRefs.cdTrunks, forestRefs.cdCrowns],
            minSpacing: 6.0,
            scaleMul: 1.04,
            refHeight: 13.0,
            windAmp: 0.032,
            sssColorHex: 0x7a964c,
        },
        {
            kind: 'broadleaf',
            url: `${GLB_BASE}/autumn_broadleaf_kullu.glb`,
            source: forestRefs.blCrowns,
            hideGroup: [forestRefs.blTrunks, forestRefs.blCrowns],
            minSpacing: 5.2,
            scaleMul: 1.08,
            refHeight: 11.5,
            windAmp: 0.052,
            sssColorHex: 0xdca84c,
        },
        {
            kind: 'shrub',
            url: `${GLB_BASE}/riparian_shrub_kullu.glb`,
            source: forestRefs.blScrub,
            hideGroup: [forestRefs.blScrub],
            minSpacing: 4.0,
            scaleMul: 0.70,
            refHeight: 3.0,
            windAmp: 0.042,
            sssColorHex: 0xbda656,
        },
    ];

    const octaBuckets = {
        deodar_mature: [],
        deodar_spire: [],
        broadleaf_alder: [],
        broadleaf_poplar: [],
        riparian_thicket: [],
    };

    await Promise.all(
        jobs.map(async (job) => {
            if (!job.source || job.source.count <= 0) return;
            const { nearMatrices, farEntries } = splitNear3DAndFarOcta(
                job.source,
                job.minSpacing,
                job.scaleMul,
                job.refHeight
            );

            // Route far-bank & valley trees into the 5-species 8x8 Octahedral Impostor buckets
            if (octaSystem && farEntries.length > 0) {
                for (let i = 0; i < farEntries.length; i++) {
                    const e = farEntries[i];
                    const pick = hash01(e.seed * 5.71 + 1.9);
                    let spName = 'riparian_thicket';
                    if (job.kind === 'cedar') {
                        spName = pick < 0.78 ? 'deodar_mature' : 'deodar_spire';
                    } else if (job.kind === 'broadleaf') {
                        // 70% bushy low-foliage alder + 30% tall poplar keeps far-bank silhouette lush & cohesive
                        spName = pick < 0.70 ? 'broadleaf_alder' : 'broadleaf_poplar';
                    }
                    const spH = octaSystem.speciesData[spName]?.meta?.height || job.refHeight;
                    evalNaturalInstanceTint(job.kind, e.seed, tmpCol);
                    // Tuck far-bank scrub 2.5m back into the treeline off bare sand & ground all trunks firmly
                    const xShift = (job.kind === 'shrub' && e.x < -50.0) ? -2.5 : 0.0;
                    const ySink = job.kind === 'shrub' ? 0.25 : 0.35;
                    octaBuckets[spName].push({
                        x: e.x + xShift,
                        y: e.y - ySink,
                        z: e.z,
                        scale: Math.max(0.55, Math.min(1.65, e.baseHeight / spH)),
                        yaw: e.yaw,
                        r: tmpCol.r,
                        g: tmpCol.g,
                        b: tmpCol.b,
                    });
                }
            }

            try {
                const meshes = await buildNearHeroGLB({
                    loader,
                    url: job.url,
                    kind: job.kind,
                    matrices: nearMatrices,
                    patchMaterial,
                    maxAnisotropy,
                    windAmp: job.windAmp,
                    sssColorHex: job.sssColorHex,
                });
                for (const m of meshes) {
                    parentGroup.add(m);
                    allMeshes.push(m);
                }
                for (const oldM of job.hideGroup) {
                    if (oldM) oldM.visible = false;
                }
                swapped++;
            } catch (err) {
                console.warn(`[UltraGLB] Could not load ${job.url}:`, err);
            }
        })
    );

    if (octaSystem) {
        let octaTotal = 0;
        for (const [spName, list] of Object.entries(octaBuckets)) {
            if (list.length > 0) {
                octaSystem.addSpeciesBatch(spName, list, {
                    name: `OctaValley_${spName}`,
                    skipReflection: spName === 'riparian_thicket',
                });
                octaTotal += list.length;
            }
        }
        console.info(`[UltraOcta] Instanced ${octaTotal} far-bank trees across 5 octahedral species (${octaTotal * 2} tris total).`);
    }

    return { swapped, meshes: allMeshes };
}