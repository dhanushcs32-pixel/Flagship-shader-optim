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
const sharedCloudDetail3D = createCloudDetail3DTexture(THREE, 64);
const dummyCloudBase3D = new THREE.Data3DTexture(new Uint8Array([128]), 1, 1, 1);
dummyCloudBase3D.format = THREE.RedFormat;
dummyCloudBase3D.internalFormat = 'R8';
dummyCloudBase3D.type = THREE.UnsignedByteType;
dummyCloudBase3D.colorSpace = THREE.NoColorSpace;
dummyCloudBase3D.needsUpdate = true;
let sharedCloudBase3D64 = null;
export function ensureCloudBase3D64(U = cloudFieldUniforms) {
  if (!sharedCloudBase3D64) sharedCloudBase3D64 = createCloudBase3DTexture(THREE, 64);
  if (U?.uCloudBase3D) U.uCloudBase3D.value = sharedCloudBase3D64;
  return sharedCloudBase3D64;
}

const _smooth01 = (e0, e1, x) => {
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};
const _pow22 = (v) => Math.pow(Math.max(v, 1e-4), 2.2);

// Single shared uniform table referenced by the fishbowl dome, terrain,
// roofs, and building materials so clouds and slanted shadows stay 1:1 locked.
export function createCloudFieldUniforms() {
  const u = {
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
    uCloudBase3D:     { value: dummyCloudBase3D },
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
    uLinearHDR:       { value: 0.0 },
    uFrameIndex:      { value: 0.0 },
    uFrameJitter:     { value: 0.0 },
    // CPU-precomputed per-frame cloud weather & linearized palette constants (exact, zero GPU uniform ALU)
    uCloudPre0:       { value: new THREE.Vector4() }, // (uvScale, windOff.x, windOff.y, lowPresFade)
    uCloudPre1:       { value: new THREE.Vector4() }, // (drift2.x, drift2.y, loBase, cumLowFlag)
    uCloudPre2:       { value: new THREE.Vector4() }, // (strEdge0, strRamp, cumShift, lowPresActive)
    uCloudPreM2:      { value: new THREE.Vector4() }, // column-major M2 = ROT37 * diag(0.50,0.78) * W
    uSunLin:          { value: new THREE.Vector3(1, 1, 1) },
    uSkyZenLin:       { value: new THREE.Vector3(0.2, 0.3, 0.6) },
    uSkyHorizLin:     { value: new THREE.Vector3(0.5, 0.6, 0.8) },
    uSkyMtnZenLin:    { value: new THREE.Vector3(0.2, 0.3, 0.6) },
    uSkyRiverAmbLin:  { value: new THREE.Vector3(0.4, 0.5, 0.7) },
    uSkyHorizWarmLin: { value: new THREE.Vector3(0.6, 0.7, 0.8) },
    uRiverGlintLin:   { value: new THREE.Vector3(1, 1, 1) },
    uRiverFoamLitLin: { value: new THREE.Vector3(0.9, 0.9, 0.9) },
    uFroxelSunLin:    { value: new THREE.Vector3(1.6, 1.5, 1.3) },
    uFroxelSkyAmbLin: { value: new THREE.Vector3(0.3, 0.4, 0.6) },
    uCloudPunchLin:   { value: new THREE.Vector3(1, 0.95, 0.9) },
  };
  syncCloudPrecompute(u);
  return u;
}

export function syncCloudPrecompute(U) {
  if (!U?.uCloudPre0) return;
  if (U.uFrameJitter) U.uFrameJitter.value = 0.61803398875 * ((U.uFrameIndex?.value || 0) % 64);
  const dyn = U.uCloudDynamics.value;
  const sizeScale = dyn.x > 0.01 ? dyn.x : 1.0;
  const lifeSpeed = dyn.y > 0.00001 ? dyn.y : 0.0006;
  const t = U.uTime.value || 0;
  const wd = U.uWindDir.value;
  const wo = U.uWindOffset.value;
  const hasWo = (wo.x * wo.x + wo.y * wo.y) > 1e-8;
  const wOffX = (hasWo ? wo.x : wd.x * t) * 0.18;
  const wOffY = (hasWo ? wo.y : wd.y * t) * 0.18;
  const uvScale = (U.uCloudScale.value * 0.11) / sizeScale;

  const wxRaw = wd.x + 1e-5, wyRaw = wd.y + 1e-5;
  const wLen = Math.hypot(wxRaw, wyRaw) || 1.0;
  const wx = wxRaw / wLen, wy = wyRaw / wLen;
  const rc = 0.7986355, rs = 0.6018150;
  const m00 =  rc * (0.50 * wx) + rs * (-0.78 * wy);
  const m10 = -rs * (0.50 * wx) + rc * (-0.78 * wy);
  const m01 =  rc * (0.50 * wy) + rs * ( 0.78 * wx);
  const m11 = -rs * (0.50 * wy) + rc * ( 0.78 * wx);

  const drift2X = wOffX * 0.05 - wOffY * 0.03 + lifeSpeed * t;
  const drift2Y = wOffY * 0.05 + wOffX * 0.03 - lifeSpeed * t * 0.63;

  const sh = U.uCloudShape.value;
  const shapeLen = sh.x * sh.x + sh.y * sh.y + sh.z * sh.z + sh.w * sh.w;
  const cumW = shapeLen > 0.001 ? sh.x : 0.82;
  const strW = shapeLen > 0.001 ? sh.y : 0.35;
  const lowPres = Math.max(0, Math.min(1, Math.max(cumW, strW)));
  const lowPresFade = _smooth01(0.02, 0.25, lowPres);
  const coverScale = Math.max(0, Math.min(1, U.uCloudCover.value * (0.45 + 0.55 * lowPres)));
  const loBase = 0.62 + (0.15 - 0.62) * coverScale;
  const strRatio = Math.max(0, Math.min(1, strW / Math.max(cumW + strW, 0.001)));
  const strEdge0 = 0.56 * (1.0 - strRatio);
  const strRamp = _smooth01(0.02, 0.18, strRatio);
  const cumShift = (cumW - 0.58) * 0.35;
  const cumLowFlag = cumW < 0.03 ? 1.0 : 0.0;

  U.uCloudPre0.value.set(uvScale, wOffX, wOffY, lowPresFade);
  U.uCloudPre1.value.set(drift2X, drift2Y, loBase, cumLowFlag);
  U.uCloudPre2.value.set(strEdge0, strRamp, cumShift, lowPres > 0.02 ? 1.0 : 0.0);
  U.uCloudPreM2.value.set(m00, m10, m01, m11);

  const sun = U.uSunColor.value;
  const mid = U.uSkyMid.value;
  const zen = U.uSkyZenith.value;
  const hor = U.uSkyHorizon.value;
  const hw  = U.uSkyHorizonWarm.value;
  const sf  = U.uSunsetFactor.value;
  const cl  = U.uCloudLit.value;
  const cu  = U.uCloudUnderlit.value;
  const cr  = U.uCloudRimColor.value;
  const setLinMix = (out, a, b, f) => out.set(
    _pow22(a.x + (b.x - a.x) * f),
    _pow22(a.y + (b.y - a.y) * f),
    _pow22(a.z + (b.z - a.z) * f)
  );
  U.uSunLin.value.set(_pow22(sun.x), _pow22(sun.y), _pow22(sun.z));
  setLinMix(U.uSkyZenLin.value, mid, zen, 0.52);
  setLinMix(U.uSkyHorizLin.value, hor, hw, sf * 0.65);
  setLinMix(U.uSkyMtnZenLin.value, mid, zen, 0.55);
  setLinMix(U.uSkyRiverAmbLin.value, hor, mid, 0.45);
  U.uSkyHorizWarmLin.value.set(_pow22(hw.x), _pow22(hw.y), _pow22(hw.z));

  // Precompute river glint/foam, froxel scattering & cloud sun-punch in linear HDR
  setLinMix(U.uRiverGlintLin.value, sun, cr, sf * 0.55);
  const fDayX = 0.88 + (cl.x - 0.88) * 0.52, fDayY = 0.91 + (cl.y - 0.91) * 0.52, fDayZ = 0.94 + (cl.z - 0.94) * 0.52;
  const fSunX = cu.x + (cr.x - cu.x) * 0.45, fSunY = cu.y + (cr.y - cu.y) * 0.45, fSunZ = cu.z + (cr.z - cu.z) * 0.45;
  const fMix = sf * 0.72;
  U.uRiverFoamLitLin.value.set(
    _pow22(fDayX + (fSunX - fDayX) * fMix),
    _pow22(fDayY + (fSunY - fDayY) * fMix),
    _pow22(fDayZ + (fSunZ - fDayZ) * fMix)
  );
  const froxSunGain = 1.65 + (3.20 - 1.65) * sf;
  setLinMix(U.uFroxelSunLin.value, sun, hw, sf * 0.48);
  U.uFroxelSunLin.value.multiplyScalar(froxSunGain);
  const froxAmbGain = 0.72 + (0.68 - 0.72) * sf;
  setLinMix(U.uFroxelSkyAmbLin.value, hor, mid, 0.42);
  U.uFroxelSkyAmbLin.value.multiplyScalar(froxAmbGain);
  const hasRim = (cr.x * cr.x + cr.y * cr.y + cr.z * cr.z) > 1e-6;
  const rimX = hasRim ? cr.x : sun.x, rimY = hasRim ? cr.y : sun.y, rimZ = hasRim ? cr.z : sun.z;
  U.uCloudPunchLin.value.set(
    _pow22(1.00 + (rimX - 1.00) * sf),
    _pow22(0.98 + (rimY - 0.98) * sf),
    _pow22(0.94 + (rimZ - 0.94) * sf)
  );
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
  syncCloudPrecompute(uniforms);
}

export const cloudFieldUniforms = createCloudFieldUniforms();
