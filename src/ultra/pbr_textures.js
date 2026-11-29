import * as THREE from 'three';

const BASE_PATH = './assets/textures/himalayan_pbr_textures_2k';
const FOLIAGE_PATH = './assets/textures/himalayan_foliage_and_trees_2k';

const PACK_MANIFEST = {
    bark: {
        dir: 'tier1_01_poplar_bark_texBark',
        albedo: 'albedo.jpg', normal: 'normal.jpg', roughness: 'roughness.jpg', height: 'height.png',
    },
    stone_wall: {
        dir: 'tier1_02_stone_wall_texStoneWall',
        albedo: 'albedo.jpg', normal: 'normal.jpg', roughness: 'roughness.jpg', height: 'height.png',
    },
    river_gravel: {
        dir: 'tier1_03_river_gravel_riverGravelTex',
        albedo: 'albedo.jpg', normal: 'normal.jpg', roughness: 'roughness.jpg', height: 'height.png',
    },
    autumn_ground: {
        dir: 'tier1_04_autumn_ground_texAutumnGround',
        albedo: 'albedo.jpg', normal: 'normal.jpg', roughness: 'roughness.jpg', height: 'height.png',
    },
    plank: {
        dir: 'tier1_05_weathered_planks_texPlank',
        albedo: 'albedo.jpg', normal: 'normal.jpg', roughness: 'roughness.jpg',
    },
    dark_wood: {
        dir: 'tier2_01_dark_timber_texDarkWood',
        albedo: 'albedo.jpg', normal: 'normal.jpg', roughness: 'roughness.jpg',
    },
    boulder: {
        dir: 'tier2_02_river_boulder_texRiverBoulder',
        albedo: 'albedo.jpg', normal: 'normal.jpg', roughness: 'roughness.jpg',
    },
    stucco: {
        dir: 'tier2_03_lime_stucco_texStucco',
        albedo: 'albedo.jpg', normal: 'normal.jpg', roughness: 'roughness.jpg',
    },
    roof: {
        dir: 'tier2_04_corrugated_roof_texRoof',
        albedo: 'albedo.jpg', normal: 'normal.jpg', roughness: 'roughness.jpg', metalness: 'metalness.jpg',
    },
    cliff_rock: {
        dir: 'tier3_01_cliff_rock_uMtnDetailTex',
        albedo: 'albedo.jpg', normal: 'normal.jpg', roughness: 'roughness.jpg',
    },
    moss_pad: {
        dir: 'tier3_02_moss_pad',
        albedo: 'albedo.jpg', normal: 'normal.jpg', roughness: 'roughness.jpg',
    },
    scrub_grass: {
        base: FOLIAGE_PATH, dir: 'tier1_04_riverbank_grass_texScrubGrass',
        albedo: 'albedo.jpg', alpha: 'opacity.png', normal: 'normal.jpg', roughness: 'roughness.jpg',
        clamp: true,
    },
    leaf_cutout: {
        dir: 'tier3_03a_autumn_leaf_cutout',
        albedo: 'albedo.jpg', normal: 'normal.jpg', roughness: 'roughness.jpg', alpha: 'opacity.jpg',
        clamp: true,
    },
};

function cloneWithRepeat(tex, repX, repY, clamp = false) {
    const t = tex.clone();
    t.wrapS = clamp ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
    t.wrapT = clamp ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
    t.repeat.set(repX, repY);
    t.anisotropy = 4;
    t.needsUpdate = true;
    return t;
}

export async function loadHimalayanPBRPack(maxAnisotropy = 4) {
    const loader = new THREE.TextureLoader();
    const loadOne = (url, isSRGB, clamp = false) =>
        new Promise((resolve) => {
            loader.load(
                url,
                (tex) => {
                    tex.wrapS = clamp ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
                    tex.wrapT = clamp ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
                    tex.colorSpace = isSRGB ? THREE.SRGBColorSpace : THREE.NoColorSpace;
                    tex.anisotropy = maxAnisotropy;
                    tex.needsUpdate = true;
                    resolve(tex);
                },
                undefined,
                () => resolve(null)
            );
        });

    const result = {};
    const entries = Object.entries(PACK_MANIFEST);
    await Promise.all(
        entries.map(async ([key, spec]) => {
            const prefix = `${spec.base || BASE_PATH}/${spec.dir}`;
            const clamp = Boolean(spec.clamp);
            const [map, normalMap, roughnessMap, heightMap, metalnessMap, alphaMap] = await Promise.all([
                spec.albedo ? loadOne(`${prefix}/${spec.albedo}`, true, clamp) : Promise.resolve(null),
                spec.normal ? loadOne(`${prefix}/${spec.normal}`, false, clamp) : Promise.resolve(null),
                spec.roughness ? loadOne(`${prefix}/${spec.roughness}`, false, clamp) : Promise.resolve(null),
                spec.height ? loadOne(`${prefix}/${spec.height}`, false, clamp) : Promise.resolve(null),
                spec.metalness ? loadOne(`${prefix}/${spec.metalness}`, false, clamp) : Promise.resolve(null),
                spec.alpha ? loadOne(`${prefix}/${spec.alpha}`, false, clamp) : Promise.resolve(null),
            ]);
            result[key] = { map, normalMap, roughnessMap, heightMap, metalnessMap, alphaMap, clamp };
        })
    );
    return result;
}

/**
 * Applies loaded 2K PBR sets to every tagged MeshStandardMaterial in the scene,
 * preserving each material's existing UV repeat & color tinting.
 */
export function applyHimalayanPBRPack(scene, pack) {
    if (!scene || !pack) return 0;
    const visited = new Set();
    let applied = 0;

    scene.traverse((obj) => {
        if (!obj.isMesh) return;
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const mat of mats) {
            if (!mat || visited.has(mat) || !mat.isMeshStandardMaterial) continue;
            visited.add(mat);

            const slot = mat.userData?.pbrSlot;
            if (!slot) continue;

            const isRoofDark = slot === 'roof_dark';
            const isRoofPink = slot === 'roof_pink';
            const set = (isRoofDark || isRoofPink) ? pack.roof : pack[slot];
            if (!set || !set.map) continue;

            const repX = mat.map?.repeat?.x ?? 1;
            const repY = mat.map?.repeat?.y ?? 1;
            const clamp = Boolean(set.clamp);

            const oldMap = mat.map, oldNorm = mat.normalMap, oldRough = mat.roughnessMap;
            mat.map = cloneWithRepeat(set.map, repX, repY, clamp);
            if (set.normalMap) mat.normalMap = cloneWithRepeat(set.normalMap, repX, repY, clamp);
            if (set.roughnessMap) mat.roughnessMap = cloneWithRepeat(set.roughnessMap, repX, repY, clamp);
            if (oldMap && oldMap !== mat.map) oldMap.dispose();
            if (oldNorm && oldNorm !== mat.normalMap) oldNorm.dispose();
            if (oldRough && oldRough !== mat.roughnessMap) oldRough.dispose();
            if (set.metalnessMap && (isRoofDark || isRoofPink)) {
                mat.metalnessMap = cloneWithRepeat(set.metalnessMap, repX, repY, clamp);
                mat.metalness = 0.55;
            }
            if (set.alphaMap) {
                mat.alphaMap = cloneWithRepeat(set.alphaMap, repX, repY, clamp);
            }

            if (isRoofDark) mat.color.setHex(0x4c4440);
            if (isRoofPink) mat.color.setHex(0xe59db2);

            if (slot === 'leaf_cutout') {
                // tier3_03a_autumn_leaf_cutout is a 4x4 sprite atlas of 16 leaves — crop to 1 single leaf!
                const cropCell = (t) => {
                    if (!t) return;
                    t.wrapS = THREE.ClampToEdgeWrapping;
                    t.wrapT = THREE.ClampToEdgeWrapping;
                    t.repeat.set(0.214, 0.214);
                    t.offset.set(0.268, 0.268);
                    t.needsUpdate = true;
                };
                cropCell(mat.map);
                cropCell(mat.alphaMap);
                cropCell(mat.normalMap);
                cropCell(mat.roughnessMap);
                mat.transparent = false;
                mat.alphaTest = 0.44;
                mat.depthWrite = true;
                mat.roughness = 0.78;
            }

            if (slot === 'autumn_ground') {
                mat.normalScale.set(1.65, 1.65);
                mat.roughness = 0.88;
            } else if (slot === 'river_gravel') {
                mat.normalScale.set(1.55, 1.55);
                mat.roughness = 0.90;
            } else if (slot === 'boulder') {
                mat.normalScale.set(1.50, 1.50);
                mat.roughness = 0.92;
            }

            // Update Steep POM height map on foreground hero poplar bark
            if (slot === 'bark' && set.heightMap && mat.userData.roamerHeroBark) {
                const hTex = cloneWithRepeat(set.heightMap, repX, repY, false);
                mat.userData.roamerHeroBark.heightTex = hTex;
                if (mat.userData._pomUniform) mat.userData._pomUniform.value = hTex;
            }

            mat.needsUpdate = true;
            applied++;
        }
    });
    return applied;
}