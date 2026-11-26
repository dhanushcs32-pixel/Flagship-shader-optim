import * as THREE from 'three';
import {
  createCloudNoiseTexture,
  createCloudBase3DTexture,
  createCloudDetail3DTexture,
} from './cloud_noise_baker.js';

const dummyCityMapData = new Uint8Array([0, 0, 0, 128]);
const dummyCityMapTex = new THREE.DataTexture(dummyCityMapData, 1, 1, THREE.RGBAFormat);
dummyCityMapTex.flipY = false;
dummyCityMapTex.colorSpace = THREE.NoColorSpace;
dummyCityMapTex.needsUpdate = true;

const sharedCloudNoiseTex = createCloudNoiseTexture(THREE, 256);
const sharedCloudBase3D = createCloudBase3DTexture(THREE, 64);
const sharedCloudDetail3D = createCloudDetail3DTexture(THREE, 64);

// Single shared uniform table referenced by the fishbowl dome, terrain,
// roofs, and building materials so clouds and slanted shadows stay 1:1 locked.
// Dynamic sunset spectrum colors will drive the palette uniforms in a later phase.
export function createCloudFieldUniforms() {
  return {
    uTime:         { value: 0 },
    uCamPos:       { value: new THREE.Vector3() },
    uSunDir:       { value: new THREE.Vector3(0.55, 0.62, 0.56).normalize() },
    uWindDir:      { value: new THREE.Vector2(0.028, 0.011) },
    uWindOffset:   { value: new THREE.Vector2(0.0, 0.0) },
    uCloudAltLow:  { value: 1350.0 },
    uCloudAltHigh: { value: 2600.0 },
    uCloudScale:   { value: 0.00055 },
    uCloudCover:   { value: 0.54 },
    uCloudShadowStrength: { value: 0.48 },
    uFishbowlShadowStrength: { value: 0.62 },
    uCloudMorphSpeed: { value: 0.0035 },
    uCloudNoiseTex:   { value: sharedCloudNoiseTex },
    uCloudBase3D:     { value: sharedCloudBase3D },
    uCloudDetail3D:   { value: sharedCloudDetail3D },
    // Per-session random offsets for Layer 1 (xy) and golden-ratio Layer 2 (zw)
    uCloudSeed:       { value: new THREE.Vector4(0.17, 0.43, 0.61, 0.29) },
    // Live mix of 4 real cloud genera: x=Cumulus, y=Stratocumulus, z=Altocumulus, w=Cirrus
    uCloudShape:      { value: new THREE.Vector4(0.82, 0.25, 0.42, 0.35) },
    // x=sizeScale, y=lifeSpeed, z=shearStrength, w=frontCurve
    uCloudDynamics:   { value: new THREE.Vector4(1.0, 0.0006, 0.28, 0.075) },
    uRayStrength:     { value: 0.72 },
    uHazeDensity:     { value: 0.55 },
    uNearRadius:   { value: 2000.0 },
    uFarRadius:    { value: 28000.0 },
    uBaseElevation:{ value: 0.0 },
    uRimBlend:     { value: 1.0 },
    uFogDisabled:  { value: 0.0 },
    uCityMapTex:   { value: dummyCityMapTex },
    uCityMapBounds:{ value: new THREE.Vector4(0, 0, 0, 0) },
    uSteps:        { value: 8 },
    uOctaves:      { value: 4 },
    // Dynamic sky/sunset palette in sRGB [0..1] (fishbowl_dome outputs sRGB directly).
    uSkyZenith:      { value: new THREE.Vector3(0.18, 0.44, 0.78) },
    uSkyMid:         { value: new THREE.Vector3(0.40, 0.64, 0.86) },
    uSkyHorizon:     { value: new THREE.Vector3(0x87 / 255, 0xCE / 255, 0xEB / 255) },
    uSkyHorizonWarm: { value: new THREE.Vector3(0.72, 0.86, 0.94) },
    uSunColor:       { value: new THREE.Vector3(1.0, 0.96, 0.87) },
    uCloudLit:       { value: new THREE.Vector3(1.0, 0.99, 0.96) },
    uCloudUnderlit:  { value: new THREE.Vector3(0.96, 0.95, 0.93) },
    uCloudShadow:    { value: new THREE.Vector3(0.45, 0.53, 0.64) },
    uCloudRimColor:  { value: new THREE.Vector3(1.0, 0.97, 0.90) },
    uGroundBounce:   { value: new THREE.Vector3(0.56, 0.49, 0.41) },
    uSunsetFactor:   { value: 0.0 },
    uNightFactor:    { value: 0.0 },
    uMoonDir:        { value: new THREE.Vector3(-0.42, 0.36, -0.83).normalize() },
    // Linear-space lighting tint & shadow color for terrain, roofs, facades, and trees
    uWorldLightTint:  { value: new THREE.Vector3(1.0, 1.0, 1.0) },
    uCloudShadowTint: { value: new THREE.Vector3(0.32, 0.38, 0.50) },
  };
}

export function updateCloudFieldUniforms(uniforms, elapsedSec, camera, sunDir = null) {
  const prevTime = uniforms.uTime.value || 0;
  const dt = Math.max(0, Math.min(0.1, elapsedSec - prevTime));
  uniforms.uTime.value = elapsedSec;
  // Integrate wind offset incrementally so live wind veering never teleports clouds
  uniforms.uWindOffset.value.x += uniforms.uWindDir.value.x * dt;
  uniforms.uWindOffset.value.y += uniforms.uWindDir.value.y * dt;
  if (camera) uniforms.uCamPos.value.copy(camera.position);
  if (sunDir) uniforms.uSunDir.value.copy(sunDir).normalize();
}

export const cloudFieldUniforms = createCloudFieldUniforms();
