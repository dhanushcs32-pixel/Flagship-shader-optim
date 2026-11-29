import * as THREE from 'three';
import { generateCloudBase3DR8 } from '../engine/cloud_noise_baker.js';

/**
 * Generates a high-resolution 128^3 R8 3D Perlin-Worley cloud base volume (2 MB VRAM)
 * for Himachal Real-Time's temporally accumulated cinematic clouds.
 */
export function createUltraCloudBase3DTexture(size = 128) {
    const data = generateCloudBase3DR8(size);
    const tex = new THREE.Data3DTexture(data, size, size, size);
    tex.format = THREE.RedFormat;
    tex.internalFormat = 'R8';
    tex.type = THREE.UnsignedByteType;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.wrapR = THREE.RepeatWrapping;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.generateMipmaps = true;
    tex.unpackAlignment = 1;
    tex.colorSpace = THREE.NoColorSpace;
    tex.needsUpdate = true;
    return tex;
}