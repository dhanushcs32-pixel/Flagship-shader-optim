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
function splitNear3DAndFarOcta(sourceInst, minSpacing, scaleMul = 1.0, refHeight = 13.0, kind = 'broadleaf') {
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

        // Near corridor uses 3D .glb (extra Z margin for img3 pines so close edge trees stay 3D!)
        const inNear3D = (kind === 'cedar')
            ? (pos.x > -34 && pos.x < 50 && pos.z > -52 && pos.z < 72)
            : (pos.x > -34 && pos.x < 50 && pos.z > -38 && pos.z < 60);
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
    octaSystem = null,
    sampleValleyY = null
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

    const octa = octaSystem?.octa || null;
    const irl = octaSystem?.irl || null;
    const octaMatureList = [];
    const octaSpireList = [];
    const irlBroadleafList = [];
    const irlBushList = [];

    // Generate REAL 3D instanced .glb matrices for the bare East terrace, South exit & North trail (< 45m from path)
    // Eliminates flat camera-following billboards near the player with ZERO extra draw calls!
    const extraNear3D = { cedar: [], broadleaf: [], shrub: [] };
    {
        let nSeed = 518293;
        const nRand = () => {
            nSeed = (Math.imul(nSeed, 1664525) + 1013904223) >>> 0;
            return nSeed / 4294967296;
        };
        const tmpPos = new THREE.Vector3();
        const tmpQuat = new THREE.Quaternion();
        const tmpScl = new THREE.Vector3();
        const tmpEuler = new THREE.Euler();
        const placed3D = [];

        const tryAddNear3D = (kind, wx, wz, sMin, sMax, minGap) => {
            // Keep cottages/veranda (x in [3..21], z in [-16..23]) & walkable trail clear
            if (wx > 2.5 && wx < 21.5 && wz > -16.0 && wz < 23.0) return false;
            if (wx < 4.8 && wz > -22.0 && wz < 48.0) return false;
            for (let k = 0; k < placed3D.length; k += 2) {
                if (Math.hypot(wx - placed3D[k], wz - placed3D[k + 1]) < minGap) return false;
            }
            const gy = typeof sampleValleyY === 'function'
                ? sampleValleyY(wx, wz)
                : (2.4 + Math.max(0, (wx - 6.0) * 0.095));
            if (!Number.isFinite(gy) || gy < 0.8) return false;

            placed3D.push(wx, wz);
            const sc = sMin + nRand() * (sMax - sMin);
            tmpPos.set(wx, gy - (kind === 'shrub' ? 0.25 : 0.65), wz);
            tmpEuler.set((nRand() - 0.5) * 0.08, nRand() * Math.PI * 2, (nRand() - 0.5) * 0.08);
            tmpQuat.setFromEuler(tmpEuler);
            tmpScl.set(sc * (0.88 + nRand() * 0.24), sc * (0.90 + nRand() * 0.28), sc * (0.88 + nRand() * 0.24));
            extraNear3D[kind].push(new THREE.Matrix4().compose(tmpPos, tmpQuat, tmpScl));
            return true;
        };

        // 1) Behind low stone wall & North V-sunset east terrace (z = 24..82m, x = 6.8..36m)
        for (let i = 0; i < 120; i++) {
            const wz = 24.0 + nRand() * 58.0;
            const wx = 6.8 + Math.pow(nRand(), 1.12) * 29.0;
            const roll = nRand();
            if (roll < 0.62) tryAddNear3D('cedar', wx, wz, 0.92, 1.48, 4.6);
            else if (roll < 0.84) tryAddNear3D('broadleaf', wx, wz, 0.85, 1.32, 4.4);
            else tryAddNear3D('shrub', wx, wz, 0.62, 1.05, 3.0);
        }
        // 2) South exit terrace behind retaining wall (z = -46..-16m, x = 5.8..32m)
        for (let i = 0; i < 65; i++) {
            const wz = -46.0 + nRand() * 30.0;
            const wx = 5.8 + Math.pow(nRand(), 1.15) * 26.0;
            const roll = nRand();
            if (roll < 0.64) tryAddNear3D('cedar', wx, wz, 0.92, 1.44, 4.6);
            else if (roll < 0.86) tryAddNear3D('broadleaf', wx, wz, 0.84, 1.28, 4.4);
            else tryAddNear3D('shrub', wx, wz, 0.62, 1.02, 3.0);
        }
        // 3) North trail framing pines (z = 52..82m, x = 2.0..12m)
        for (let i = 0; i < 24; i++) {
            const wz = 52.0 + nRand() * 30.0;
            const wx = 2.0 + nRand() * 10.0;
            tryAddNear3D('cedar', wx, wz, 0.95, 1.45, 4.8);
        }
    }

    await Promise.all(
        jobs.map(async (job) => {
            if (!job.source || job.source.count <= 0) return;
            const { nearMatrices, farEntries } = splitNear3DAndFarOcta(
                job.source,
                job.minSpacing,
                job.scaleMul,
                job.refHeight,
                job.kind
            );
            if (extraNear3D[job.kind]?.length) {
                nearMatrices.push(...extraNear3D[job.kind]);
            }

            // Opposite bank: ~75% img3 dark Deodar Pines + ~25% dark evergreen broadleafs & shoreline bushes!
            if ((octa || irl) && farEntries.length > 0) {
                const matureH = octa?.speciesData?.deodar_mature?.meta?.height || 14.0;
                const spireH = octa?.speciesData?.deodar_spire?.meta?.height || 15.5;
                for (let i = 0; i < farEntries.length; i++) {
                    const e = farEntries[i];
                    const pick = hash01(e.seed * 5.71 + 1.9);
                    const lum = 0.56 + hash01(e.seed * 3.17 + 0.7) * 0.26;
                    const warm = hash01(e.seed * 7.31 + 2.3);
                    const mirror = hash01(e.seed * 9.13) < 0.5 ? -1.0 : 1.0;

                    // Convert ALL cedars + 65% of broadleaf slots into img3 dark Deodar Pines!
                    const promoteToPine = octa && (job.kind === 'cedar' || (job.kind === 'broadleaf' && pick < 0.65));
                    if (promoteToPine) {
                        const isMature = hash01(e.seed * 11.3 + 4.1) < 0.80;
                        const targetH = Math.max(12.5, Math.min(22.5, e.baseHeight * (job.kind === 'cedar' ? 1.08 : 1.18)));
                        const entry = {
                            x: e.x,
                            y: e.y - 0.75,
                            z: e.z,
                            scale: targetH / (isMature ? matureH : spireH),
                            yaw: e.yaw,
                            r: lum * (0.64 + warm * 0.10),
                            g: lum * (0.78 + warm * 0.10),
                            b: lum * (0.66 + (1.0 - warm) * 0.10),
                        };
                        if (isMature) octaMatureList.push(entry);
                        else octaSpireList.push(entry);
                    } else if (irl && job.kind === 'broadleaf') {
                        const row = pick < 0.78 ? 0 : (pick < 0.90 ? 1 : 2);
                        irlBroadleafList.push({
                            x: e.x,
                            y: e.y - 0.50,
                            z: e.z,
                            height: Math.max(9.5, Math.min(18.0, e.baseHeight * 1.04)),
                            widthScale: 0.94 + warm * 0.22,
                            row,
                            yaw: e.yaw,
                            mirror,
                            r: lum * (0.88 + warm * 0.14),
                            g: lum * (0.94 + warm * 0.04),
                            b: lum * (0.86 - warm * 0.06),
                        });
                    } else if (irl) {
                        // Keep far-bank wild bushes tucked up against the tree trunks (never sunken like dark bugs on the bare ramp!)
                        const xBack = e.x < -45.0 ? (e.x - 4.5) : e.x;
                        irlBushList.push({
                            x: xBack,
                            y: e.y + 0.15,
                            z: e.z,
                            height: Math.max(3.6, Math.min(6.2, e.baseHeight * 1.25)),
                            widthScale: 1.08 + warm * 0.35,
                            row: 3,
                            yaw: e.yaw,
                            mirror,
                            r: lum * (0.86 + warm * 0.12),
                            g: lum * (0.92 + warm * 0.04),
                            b: lum * (0.84 - warm * 0.06),
                        });
                    }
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
                    if (oldM) {
                        oldM.visible = false;
                        oldM.geometry?.dispose();
                        if (Array.isArray(oldM.material)) oldM.material.forEach((m) => m?.dispose());
                        else oldM.material?.dispose();
                    }
                }
                swapped++;
            } catch (err) {
                console.warn(`[UltraGLB] Could not load ${job.url}:`, err);
            }
        })
    );

    // Distant background East woodland ONLY (beyond 35m east or 78m north/south -> never close enough to look flat!)
    if (octa || irl) {
        const matureH = octa?.speciesData?.deodar_mature?.meta?.height || 14.0;
        const spireH = octa?.speciesData?.deodar_spire?.meta?.height || 15.5;
        let eSeed = 409123;
        const eRand = () => {
            eSeed = (Math.imul(eSeed, 1664525) + 1013904223) >>> 0;
            return eSeed / 4294967296;
        };
        const pushEastWoodland = (wx, wz, yEst, isPineBias = 0.65) => {
            // Never block cottages/veranda (x in [3, 20], z in [-15, 23]) or main walking corridor
            if (wx > 2.5 && wx < 21.5 && wz > -16.0 && wz < 23.0) return;
            if (wx < 4.5 && wz > -22.0 && wz < 48.0) return;
            // Keep 2D impostors strictly outside the 3D near zone (x < 35 & z in [-46..80] uses real 3D .glb!)
            if (wx < 35.0 && wz > -46.0 && wz < 80.0) return;
            const exactY = typeof sampleValleyY === 'function' ? sampleValleyY(wx, wz) : yEst;
            if (!Number.isFinite(exactY)) return;
            const lum = 0.56 + eRand() * 0.24;
            const warm = eRand();
            if (octa && eRand() < isPineBias) {
                const isMature = eRand() < 0.80;
                const targetH = 13.0 + eRand() * 9.5;
                const entry = {
                    x: wx, y: exactY - 0.85, z: wz,
                    scale: targetH / (isMature ? matureH : spireH),
                    yaw: eRand() * Math.PI * 2,
                    r: lum * (0.64 + warm * 0.10),
                    g: lum * (0.78 + warm * 0.10),
                    b: lum * (0.66 + (1.0 - warm) * 0.10),
                };
                if (isMature) octaMatureList.push(entry);
                else octaSpireList.push(entry);
            } else if (irl) {
                const isBush = eRand() < 0.42;
                const targetList = isBush ? irlBushList : irlBroadleafList;
                targetList.push({
                    x: wx, y: exactY - (isBush ? 0.35 : 0.65), z: wz,
                    height: isBush ? (3.4 + eRand() * 2.6) : (10.5 + eRand() * 6.5),
                    widthScale: isBush ? (1.05 + eRand() * 0.40) : (0.94 + eRand() * 0.24),
                    row: isBush ? 3 : Math.floor(eRand() * 3),
                    yaw: eRand() * Math.PI * 2,
                    mirror: eRand() < 0.5 ? -1.0 : 1.0,
                    r: lum * (0.88 + warm * 0.12),
                    g: lum * (0.94 + warm * 0.04),
                    b: lum * (0.86 - warm * 0.06),
                });
            }
        };

        // 1) Distant North-East woods (z = 80..175m, x = 4..48m)
        for (let i = 0; i < 110; i++) {
            const wz = 80.0 + eRand() * 95.0;
            const wx = 4.0 + Math.pow(eRand(), 1.10) * 44.0;
            const yEst = 2.4 + Math.max(0, (wx - 7.0) * 0.095);
            pushEastWoodland(wx, wz, yEst, 0.68);
        }
        // 2) Distant East backdrop behind the 3D terrace (z = -56..85m, x = 35..64m)
        for (let i = 0; i < 85; i++) {
            const wz = -56.0 + eRand() * 140.0;
            const wx = 35.0 + eRand() * 29.0;
            const yEst = 2.5 + Math.max(0, (wx - 6.0) * 0.10);
            pushEastWoodland(wx, wz, yEst, 0.72);
        }
        // 3) Distant South-East ridge woods (z = -95..-46m, x = 6..42m)
        for (let i = 0; i < 45; i++) {
            const wz = -95.0 + eRand() * 49.0;
            const wx = 6.0 + eRand() * 36.0;
            pushEastWoodland(wx, wz, 2.5, 0.74);
        }
    }

    let total = 0;
    if (octa && octaMatureList.length > 0) {
        octa.addSpeciesBatch('deodar_mature', octaMatureList, { name: 'OctaValley_deodar_mature' });
        total += octaMatureList.length;
    }
    if (octa && octaSpireList.length > 0) {
        octa.addSpeciesBatch('deodar_spire', octaSpireList, { name: 'OctaValley_deodar_spire' });
        total += octaSpireList.length;
    }
    if (irl && (irlBroadleafList.length > 0 || irlBushList.length > 0)) {
        irl.addTreeBatch('river_broadleaf_4k', [...irlBroadleafList, ...irlBushList], {
            name: 'IRLValley_DarkBroadleafAndBushes',
        });
        total += irlBroadleafList.length + irlBushList.length;
    }
    if (total > 0) {
        console.info(`[UltraForest] Opposite bank active: ${octaMatureList.length + octaSpireList.length} dark Deodar Pines + ${irlBroadleafList.length + irlBushList.length} dark 4K broadleafs/bushes.`);
    }

    return { swapped, meshes: allMeshes };
}