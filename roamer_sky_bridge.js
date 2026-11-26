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

export async function initRoamerSky({
    scene,
    camera,
    disableDomeMountains = true,
    patchShadows = true,
    initialTime = 0.08,
    initialMood = 0.25,
    sunAzimuth = 1.53, // Aligns sunset dead-center down the open +Z Beas River corridor; -Z sunrise enclosed in hills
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

    // Skip Section 3 Western Ghats hills so Snower Valley's Himalayan ridges aren't overwritten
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

    // 3. Inject 1:1 slanted cloud shadows (roamerCloudShadow) into Three.js MeshStandardMaterials
    const patched = new Set();
    function patchMaterial(mat) {
        if (!mat || patched.has(mat) || !mat.isMeshStandardMaterial) return;
        patched.add(mat);
        const foliage = mat.userData?.roamerFoliage || null;
        const aerial = mat.userData?.roamerAerial || null;
        mat.customProgramCacheKey = () => (
            foliage ? 'roamer-foliage-shadow-v2' : (aerial ? 'roamer-aerial-shadow-v4' : 'roamer-cloud-shadow-v1')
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
            }
            if (aerial) {
                shader.uniforms.uAerialStart = { value: aerial.startDist ?? 95.0 };
                shader.uniforms.uAerialEnd = { value: aerial.endDist ?? 510.0 };
                shader.uniforms.uAlpenglowAmp = { value: aerial.alpenglow ?? 0.75 };
            }

            const vertHeader = foliage
                ? `#include <common>
           uniform float uTime;
           uniform vec2  uWindDir;
           uniform float uFoliageWindAmp;
           uniform float uFoliageAnchorMode;
           varying vec3  vRoamerWorldPos;`
                : `#include <common>
           varying vec3 vRoamerWorldPos;`;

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
           float roamerBend = mix(clamp(length(position) * 0.72, 0.0, 1.0), uv.y * uv.y, uFoliageAnchorMode);
           float roamerPhase = dot(roamerAnchorW.xz, roamerWindN) * 0.32 - uTime * (1.75 * roamerWindSpd);
           float roamerGust = sin(roamerPhase) * 0.65 + sin(roamerPhase * 2.13 + roamerAnchorW.y * 0.7) * 0.35;
           float roamerFlutter = sin(uTime * 4.2 + roamerAnchorW.x * 2.7 + roamerAnchorW.z * 2.1 + position.x * 6.0) * 0.24;
           float roamerDisp = (roamerGust + roamerFlutter) * uFoliageWindAmp * roamerBend;
           transformed.x += roamerWindN.x * roamerDisp - roamerWindN.y * roamerFlutter * uFoliageWindAmp * 0.45 * roamerBend;
           transformed.z += roamerWindN.y * roamerDisp + roamerWindN.x * roamerFlutter * uFoliageWindAmp * 0.45 * roamerBend;
           transformed.y -= abs(roamerDisp) * 0.16 * roamerBend;`
                );
            }

            shader.vertexShader = shader.vertexShader.replace(
                '#include <worldpos_vertex>',
                `#include <worldpos_vertex>
           vec4 roamerWp = vec4(transformed, 1.0);
           #ifdef USE_INSTANCING
             roamerWp = instanceMatrix * roamerWp;
           #endif
           vRoamerWorldPos = (modelMatrix * roamerWp).xyz;`
            );

            const fragFoliageUniforms = foliage
                ? `uniform vec3  uSunColor;
           uniform float uNightFactor;
           uniform float uFoliageSssStrength;
           uniform vec3  uFoliageSssColor;`
                : '';

            const fragAerialUniforms = aerial
                ? `uniform vec3  uSkyHorizon;
           uniform vec3  uSkyHorizonWarm;
           uniform vec3  uSkyMid;
           uniform vec3  uSunColor;
           uniform float uSunsetFactor;
           uniform float uNightFactor;
           uniform float uAerialStart;
           uniform float uAerialEnd;
           uniform float uAlpenglowAmp;`
                : '';

            const fragFoliageSss = foliage
                ? `vec3 roamerV = normalize(cameraPosition - vRoamerWorldPos);
           float roamerBack = pow(clamp(dot(roamerV, -normalize(uSunDir)), 0.0, 1.0), 2.8);
           float roamerSunUp = smoothstep(-0.04, 0.18, uSunDir.y) * (1.0 - uNightFactor * 0.92);
           outgoingLight += diffuseColor.rgb * uFoliageSssColor * uSunColor
             * (0.18 + 0.82 * roamerBack) * uFoliageSssStrength * roamerSunUp * (1.0 - roamerCS * 0.78);`
                : '';

            const fragAerialMix = aerial
                ? `vec3 roamerToCam = vRoamerWorldPos - cameraPosition;
           float roamerDist = length(roamerToCam);
           float roamerHazeT = smoothstep(uAerialStart, uAerialEnd, roamerDist);
           vec2 roamerDirH = normalize(roamerToCam.xz + vec2(1e-4));
           vec2 roamerSunH = normalize(uSunDir.xz + vec2(1e-4));
           float roamerSunAlign = max(dot(roamerDirH, roamerSunH), 0.0);
           float roamerRidgeH = smoothstep(26.0, 145.0, vRoamerWorldPos.y);
           vec3 roamerAlpen = mix(uSunColor, uSkyHorizonWarm, 0.55) * roamerRidgeH * uSunsetFactor
             * (1.0 - uNightFactor * 0.92) * (1.0 - roamerCS * 0.7) * uAlpenglowAmp * 0.36;
           outgoingLight += diffuseColor.rgb * roamerAlpen;
           vec3 roamerHazeSrgb = mix(
             mix(uSkyHorizon, uSkyMid, 0.22),
             uSkyHorizonWarm,
             clamp(pow(max(roamerSunAlign, 1e-4), 1.8) * (0.35 + 0.55 * uSunsetFactor) + uSunsetFactor * 0.20, 0.0, 1.0)
           );
           vec3 roamerHazeLin = roamerHazeSrgb * roamerHazeSrgb;
           outgoingLight = mix(outgoingLight, roamerHazeLin, clamp(roamerHazeT * mix(0.68, 0.84, uSunsetFactor), 0.0, 0.88));`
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
           ${fragFoliageUniforms}
           ${fragAerialUniforms}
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
           ${fragAerialMix}
           #include <opaque_fragment>`
                );
        };
        mat.needsUpdate = true;
    }

    // 4. Rushing Beas River Shader (GLSL ES 3.00, opaque depth-buffered, branchless boulder wakes & live sky/cloud reflections)
    function upgradeRiverMaterial(riverObj, boulderList = [], fogDensity = 0.00175) {
        if (!riverObj?.mesh) return null;
        const MAX_BOULDERS = 16;
        const sorted = [...boulderList]
            .sort((a, b) => (Math.abs(a[1] - 10.0) * 0.45 - a[2] * 7.5) - (Math.abs(b[1] - 10.0) * 0.45 - b[2] * 7.5))
            .slice(0, MAX_BOULDERS);
        const boulderUniforms = [];
        for (let i = 0; i < MAX_BOULDERS; i++) {
            if (i < sorted.length) {
                const [bx, bz, sc] = sorted[i];
                boulderUniforms.push(new THREE.Vector3(bx, bz, Math.max(0.45, sc * 0.66)));
            } else {
                boulderUniforms.push(new THREE.Vector3(9999.0, 9999.0, 0.0));
            }
        }

        const sharedKeys = [
            'uTime', 'uSunDir', 'uWindDir', 'uWindOffset',
            'uCloudAltLow', 'uCloudScale', 'uCloudCover', 'uCloudShadowStrength',
            'uCloudNoiseTex', 'uCloudSeed', 'uCloudShape', 'uCloudDynamics',
            'uSkyZenith', 'uSkyMid', 'uSkyHorizon', 'uSkyHorizonWarm',
            'uSunColor', 'uCloudLit', 'uCloudUnderlit', 'uCloudShadow', 'uCloudRimColor',
            'uSunsetFactor', 'uNightFactor', 'uMoonDir',
        ];
        const riverUniforms = {
            uFogDensity: { value: fogDensity },
            uBoulders: { value: boulderUniforms },
        };
        for (const k of sharedKeys) {
            if (cloudFieldUniforms[k]) riverUniforms[k] = cloudFieldUniforms[k];
        }

        const riverMat = new THREE.ShaderMaterial({
            glslVersion: THREE.GLSL3,
            transparent: false,
            depthWrite: true,
            depthTest: true,
            side: THREE.DoubleSide,
            uniforms: riverUniforms,
            vertexShader: /* glsl */ `
                uniform float uTime;
                out vec3 vWorldPos;
                void main() {
                    vec4 wp = modelMatrix * vec4(position, 1.0);
                    float dNear = max(-10.5 - wp.x, 0.0);
                    float dFar  = max(wp.x - (-66.5), 0.0);
                    float channelMask = smoothstep(0.0, 5.5, min(dNear, dFar));
                    float swell = sin(wp.z * 0.38 + uTime * 3.1) * cos(wp.x * 0.24 + uTime * 1.45);
                    float chop  = sin(wp.z * 1.15 + wp.x * 0.65 + uTime * 5.2);
                    wp.y += (swell * 0.032 + chop * 0.012) * channelMask;
                    vWorldPos = wp.xyz;
                    gl_Position = projectionMatrix * viewMatrix * wp;
                }
            `,
            fragmentShader: /* glsl */ `
                #define texture2D texture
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
                uniform vec3  uBoulders[16];
                in vec3  vWorldPos;
                out vec4 fragColor;

                ${cloudShadowChunk}

                float riverFbm(vec2 p) {
                    float v = 0.56 * roamerSimplex2D(p);
                    p = mat2(1.62, 1.21, -1.21, 1.62) * p + vec2(4.7, 2.3);
                    v += 0.29 * roamerSimplex2D(p);
                    p = mat2(1.62, 1.21, -1.21, 1.62) * p + vec2(1.9, 6.1);
                    v += 0.15 * roamerSimplex2D(p);
                    return v;
                }

                void main() {
                    float dNear = max(-10.2 - vWorldPos.x, 0.0);
                    float dFar  = max(vWorldPos.x - (-66.8), 0.0);
                    float edgeDist = min(dNear, dFar);
                    float shallow = 1.0 - smoothstep(0.0, 8.0, edgeDist);
                    float flowSpeed = mix(1.45, 0.72, shallow);

                    // Branchless bow-wave pillows, flow deflection & turbulent downstream V-wakes around 16 key boulders
                    vec2 wakeWarp = vec2(0.0);
                    float wakeFoam = 0.0;
                    float wakeTurb = 0.0;
                    for (int i = 0; i < 16; i++) {
                        vec3 b = uBoulders[i];
                        float dx = vWorldPos.x - b.x;
                        float dz = vWorldPos.z - b.y;
                        float inBox = step(0.1, b.z) * step(abs(dx), 6.0) * step(-12.0, dz) * step(dz, 3.8);
                        float r = max(b.z, 0.35);
                        float dist2D = length(vec2(dx, dz));
                        float bowArg = (dist2D - r * 1.06) / (0.34 * r + 0.18);
                        float bow = exp(-(bowArg * bowArg)) * smoothstep(-0.35 * r, 0.55 * r, dz);
                        float ds = max(-dz, 0.0);
                        float plumeW = r * (0.85 + 0.26 * ds);
                        float sway = sin(ds * 1.45 - uTime * 5.8 + b.x) * 0.18 * r;
                        float plumeArg = (dx - sway) / max(plumeW, 0.25);
                        float dsMask1 = 1.0 - smoothstep(-0.25 * r, 0.18 * r, dz);
                        float centerPlume = exp(-(plumeArg * plumeArg)) * exp(-ds / (4.4 * r + 1.2)) * dsMask1;
                        float vArg = (abs(dx) - (r * 0.78 + ds * 0.26)) / (0.30 * r + 0.22);
                        float dsMask2 = 1.0 - smoothstep(-0.40 * r, 0.12 * r, dz);
                        float vArm = exp(-(vArg * vArg)) * exp(-ds / (5.2 * r + 1.4)) * dsMask2;
                        float bWake = inBox * clamp(bow * 0.95 + centerPlume * 0.85 + vArm * 0.65, 0.0, 1.0);
                        wakeFoam = max(wakeFoam, bWake);
                        wakeTurb += inBox * (bow + centerPlume + vArm) * 0.55;
                        float invD = 1.0 / (dist2D + 0.45);
                        wakeWarp += vec2(dx, dz) * (inBox * r * invD * invD * 0.28);
                    }

                    // Multi-scale anisotropic glacial current + wind capillary ripples
                    vec2 wCoord = vWorldPos.xz + wakeWarp;
                    vec2 pMain = wCoord * vec2(0.28, 0.11) + vec2(0.0, uTime * 0.82 * flowSpeed);
                    vec2 pFast = wCoord * vec2(0.68, 0.28) + vec2(sin(wCoord.z * 0.07) * 0.35, uTime * 1.65 * flowSpeed);
                    vec2 pWind = wCoord * 1.25 - uWindDir * (uTime * 14.0);

                    float hMain = riverFbm(pMain);
                    float hFast = roamerSimplex2D(pFast);
                    float hWind = roamerSimplex2D(pWind);
                    float hC = hMain * 0.55 + hFast * 0.30 + hWind * 0.15;

                    float eps = 0.24;
                    float hX = riverFbm(pMain + vec2(eps, 0.0)) * 0.55 + roamerSimplex2D(pFast + vec2(eps * 1.8, 0.0)) * 0.30 + roamerSimplex2D(pWind + vec2(eps * 2.2, 0.0)) * 0.15;
                    float hZ = riverFbm(pMain + vec2(0.0, eps)) * 0.55 + roamerSimplex2D(pFast + vec2(0.0, eps * 1.8)) * 0.30 + roamerSimplex2D(pWind + vec2(0.0, eps * 2.2)) * 0.15;
                    float chopGain = 1.75 + shallow * 0.55 + clamp(wakeTurb, 0.0, 1.5) * 1.25;
                    vec3 N = normalize(vec3((hC - hX) * chopGain, 1.0, (hC - hZ) * chopGain));

                    vec3 V = normalize(cameraPosition - vWorldPos);
                    vec3 sun = normalize(uSunDir);
                    vec3 moon = dot(uMoonDir, uMoonDir) > 1e-4 ? normalize(uMoonDir) : vec3(-0.415, 0.356, -0.837);
                    vec3 R = reflect(-V, N);
                    float rElev = clamp(R.y, 0.0, 1.0);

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

                    // Glacial Beas River Beer-Lambert depth absorption (shallow turquoise cobbles -> deep slate-teal)
                    float bedMottle = roamerSimplex2D(vWorldPos.xz * 0.85);
                    vec3 deepWater    = vec3(0.10, 0.27, 0.33);
                    vec3 shallowWater = mix(vec3(0.22, 0.41, 0.39), vec3(0.32, 0.48, 0.43), bedMottle);
                    vec3 bodyCol = mix(deepWater, shallowWater, shallow) * mix(vec3(1.0), mix(uSkyHorizonWarm, vec3(0.78, 0.60, 0.56), 0.4), uSunsetFactor * 0.42);
                    bodyCol *= mix(1.0, 0.18, uNightFactor);

                    // 1:1 slanted overhead cloud shadows sweeping across the river
                    float cShadow = roamerCloudShadow(vWorldPos, sun, uCloudAltLow, uTime, uWindDir, uCloudScale, uCloudCover);
                    float shadAmp = clamp(uCloudShadowStrength * 1.15, 0.0, 0.85) * (1.0 - uNightFactor * 0.85);
                    float directVis = 1.0 - cShadow * shadAmp;

                    // Schlick Fresnel combining icy body color with live sky/cloud reflection
                    float ndv = max(dot(N, V), 0.0);
                    float fresnel = 0.04 + 0.96 * pow(max(1.0 - ndv, 1e-4), 4.2);
                    vec3 waterCol = mix(bodyCol * mix(0.58, 1.0, directVis), skyRefl * mix(0.76, 1.0, directVis), clamp(fresnel * 0.94 + 0.10, 0.0, 0.96));

                    // Blazing V-notch sun glitter trail (dual-lobe tight sparkle + warm sunset shimmer) + night moon glint
                    float sunUp = smoothstep(-0.04, 0.06, sun.y) * (1.0 - uNightFactor * 0.94);
                    vec3 Hsun = normalize(sun + V);
                    float ndh = max(dot(N, Hsun), 0.0);
                    float tightGlint = pow(max(ndh, 1e-4), 220.0) * 1.95;
                    float broadPath  = pow(max(ndh, 1e-4), mix(34.0, 16.0, uSunsetFactor)) * (0.28 + 0.92 * uSunsetFactor);
                    vec3 glintCol = mix(uSunColor, uCloudRimColor, uSunsetFactor * 0.55);
                    waterCol += glintCol * (tightGlint + broadPath) * sunUp * directVis;

                    float moonUp = smoothstep(0.02, 0.16, moon.y) * smoothstep(0.28, 0.82, uNightFactor);
                    if (moonUp > 0.01) {
                        vec3 Hmoon = normalize(moon + V);
                        float mDotH = max(dot(N, Hmoon), 1e-4);
                        float mSpec = pow(mDotH, 150.0) * 0.95 + pow(mDotH, 22.0) * 0.16;
                        waterCol += vec3(0.76, 0.84, 0.98) * mSpec * moonUp;
                    }

                    // Whitewater riffles, shoreline surf edge & boulder wake foam
                    float foamNoise = riverFbm(wCoord * vec2(1.45, 0.62) + vec2(0.0, uTime * 2.15 * flowSpeed));
                    float shoreSurf = (1.0 - smoothstep(0.15, 2.8, edgeDist)) * smoothstep(0.34, 0.70, foamNoise);
                    float midRiffle = smoothstep(0.60, 0.84, hC) * (0.30 + 0.55 * shallow);
                    float boulderFroth = wakeFoam * smoothstep(0.18, 0.62, foamNoise + wakeFoam * 0.45);
                    float foam = clamp(boulderFroth * 0.95 + shoreSurf * 0.72 + midRiffle * 0.58, 0.0, 0.96);
                    vec3 foamDay = mix(vec3(0.84, 0.89, 0.92), uCloudLit, 0.55);
                    vec3 foamCol = mix(foamDay, mix(uCloudUnderlit, uCloudRimColor, 0.45), uSunsetFactor * 0.72);
                    foamCol = mix(foamCol, vec3(0.14, 0.18, 0.28), uNightFactor * 0.88) * mix(0.62, 1.0, directVis);
                    waterCol = mix(waterCol, foamCol, foam * 0.86);

                    // Match SkySpectrumController horizon fog 1:1 so river melts into the V-notch mist
                    vec3 fogCol = mix(uSkyHorizon, uSkyHorizonWarm, 0.30);
                    float dist = length(cameraPosition - vWorldPos);
                    float fd = dist * uFogDensity;
                    float fogF = 1.0 - exp(-(fd * fd));
                    waterCol = mix(waterCol, fogCol, clamp(fogF, 0.0, 1.0));

                    fragColor = vec4(waterCol, 1.0);
                }
            `,
        });

        // CRITICAL: Re-link live cloudFieldUniforms references (ShaderMaterial clones uniforms on construction)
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

            // Phase 4: Sync valley bounce light, exposure & dusk/night cottage/lantern glow
            const sf = cloudFieldUniforms.uSunsetFactor.value;
            const nf = cloudFieldUniforms.uNightFactor.value;
            const duskGlow = Math.max(0, Math.min(1, (sf * 0.55 + nf * 1.15 - 0.35) / 0.50));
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