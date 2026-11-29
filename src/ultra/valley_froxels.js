import * as THREE from 'three';

const FROXEL_VERT = /* glsl */ `
out vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

// Pass 1: Evaluate local scattering (RGB) & extinction (A) at every cell in the 32x32x32 frustum atlas (1024x32)
function buildInjectFrag(cloudShadowChunk) {
    return /* glsl */ `
precision highp float;
#define texture2D texture

uniform vec3  uCamPos;
uniform vec3  uCamFwd;
uniform vec3  uCamRight;
uniform vec3  uCamUp;
uniform float uAspect;
uniform float uTanHalfFov;
uniform vec2  uFroxelNearFar; // (2.0, 1650.0)
uniform float uFroxelLog2Ratio;

uniform float uTime;
uniform vec3  uSunDir;
uniform vec2  uWindDir;
uniform float uCloudAltLow;
uniform float uCloudScale;
uniform float uCloudCover;
uniform vec3  uSkyZenith;
uniform vec3  uSkyMid;
uniform vec3  uSkyHorizon;
uniform vec3  uSkyHorizonWarm;
uniform vec3  uSunColor;
uniform float uSunsetFactor;
uniform float uNightFactor;
uniform vec3  uFroxelSunLin;
uniform vec3  uFroxelSkyAmbLin;

uniform sampler2D uValleyShadowTex;
uniform vec4  uValleyShadowBounds;
uniform float uValleyShadowEnabled;

in vec2 vUv;
out vec4 fragColor;

${cloudShadowChunk}

float hgPhase(float cosTheta, float g) {
  float g2 = g * g;
  float r = inversesqrt(max(1.0 + g2 - 2.0 * g * cosTheta, 1e-4));
  return 0.07957747 * (1.0 - g2) * r * r * r;
}

float riverCenterX(float z) {
  float d = max(-85.0 - z, 0.0);
  float meander = 4.8 * sin(z * 0.015 + 0.35)
                + 2.4 * cos(z * 0.035 - 0.80)
                + 1.1 * sin(z * 0.072 + 1.70);
  return -42.5 + 0.0052 * d * d + meander;
}

void main() {
  float px = floor(gl_FragCoord.x);
  float slice = floor(px / 32.0); // 0..31
  float fx = (mod(px, 32.0) + 0.5) / 32.0;
  float fy = vUv.y;

  // Exponential depth slicing: dense along 70m boardwalk corridor, wide across 1.65km Kullu ridges
  float zNear = uFroxelNearFar.x;
  float tMid  = (slice + 0.5) / 32.0;
  float zDist = zNear * exp2(uFroxelLog2Ratio * tMid);

  vec3 rd = normalize(
    uCamFwd
    + uCamRight * ((fx * 2.0 - 1.0) * uAspect * uTanHalfFov)
    + uCamUp    * ((fy * 2.0 - 1.0) * uTanHalfFov)
  );
  float cosView = max(dot(rd, uCamFwd), 0.12);
  vec3 worldPos = uCamPos + rd * (zDist / cosView);

  // 1. Coupled Hillaire Valley Medium: uniform Alpine air + river-gorge glacial mist pooling near Beas River
  float hAboveWater = max(worldPos.y - (-0.35), 0.0);
  float riverDist = abs(worldPos.x - riverCenterX(worldPos.z));
  float riverCorridor = exp(-(riverDist * riverDist) / (95.0 * 95.0));

  // Cached tileable cloud noise replaces ALU Simplex2D across all 32,768 froxel cells (~60% faster inject pass)
  float mistNoise = 0.68 + 0.32 * texture(uCloudNoiseTex, worldPos.xz * 0.0065 + vec2(0.0, uTime * 0.012)).a;
  float sigmaRayleigh = mix(0.00017, 0.00024, uSunsetFactor) * exp(-hAboveWater / 720.0);
  float sigmaValleyMist = (0.00022 + 0.00068 * uSunsetFactor) * exp(-hAboveWater / 18.0)
                        * (0.28 + 0.72 * riverCorridor) * mistNoise;
  float sigmaT = sigmaRayleigh + sigmaValleyMist;

  // 2. Real 3D Visibility: Alpine Ridge Shadow x Slanted Cloud Shadow -> true V-Notch & ridge god rays!
  vec3 sun = normalize(uSunDir);
  float sunUp = smoothstep(-0.06, 0.06, sun.y) * (1.0 - uNightFactor * 0.94);
  float mtnVis = 1.0;
  float canyonAO = 1.0;
  if (uValleyShadowEnabled > 0.5) {
    vec2 vUvShad = (worldPos.xz - uValleyShadowBounds.xy) * uValleyShadowBounds.zw;
    if (vUvShad.x >= 0.0 && vUvShad.x <= 1.0 && vUvShad.y >= 0.0 && vUvShad.y <= 1.0) {
      vec2 vs = texture(uValleyShadowTex, vUvShad).rg;
      mtnVis = vs.r;
      canyonAO = vs.g;
    }
  }
  float cShad = (sunUp > 0.005 && mtnVis > 0.005)
    ? roamerCloudShadow(worldPos, sun, uCloudAltLow, uTime, uWindDir, uCloudScale, uCloudCover)
    : 0.0;
  float sunVis = mtnVis * (1.0 - cShad * 0.85);

  // 3. Physical Rayleigh + Mie Forward Scattering Radiance
  float cosSun = dot(rd, sun);
  float rayleighPhase = 0.0596831 * (1.0 + cosSun * cosSun);
  float miePhase = mix(hgPhase(cosSun, 0.58), hgPhase(cosSun, 0.76), uSunsetFactor);

  vec3 skyAmbLin = uFroxelSkyAmbLin * mix(0.45, 1.0, canyonAO);
  skyAmbLin = mix(skyAmbLin, vec3(0.012, 0.018, 0.036), uNightFactor * 0.90);

  vec3 rayleighTint = vec3(0.54, 0.76, 1.06);
  vec3 directScat = uFroxelSunLin * sunUp * sunVis * (
    sigmaRayleigh * rayleighTint * rayleighPhase * 2.8
    + sigmaValleyMist * mix(vec3(0.88, 0.94, 1.0), vec3(1.14, 0.76, 0.48), uSunsetFactor) * miePhase * 4.4
  );
  vec3 ambientScat = skyAmbLin * (sigmaRayleigh * rayleighTint * 0.82 + sigmaValleyMist * 0.55);

  fragColor = vec4(max(directScat + ambientScat, vec3(0.0)), sigmaT);
}
`;
}

// Pass 2: Front-to-back energy-conserving integration along slices 0..31 inside the 1024x32 atlas
const INTEGRATE_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D uInjectTex;
uniform vec2 uFroxelNearFar;
uniform float uStepMul; // exact (zFar / zNear)^(1/32)
uniform float uAspect;
uniform float uTanHalfFov;
in vec2 vUv;
out vec4 fragColor;

void main() {
  int px = int(floor(gl_FragCoord.x));
  int py = int(floor(gl_FragCoord.y));
  int targetSlice = px / 32;
  int localX = px - targetSlice * 32;
  float fx = (float(localX) + 0.5) / 32.0;
  float rx = (fx * 2.0 - 1.0) * uAspect * uTanHalfFov;
  float ry = (vUv.y * 2.0 - 1.0) * uTanHalfFov;
  float invCosView = min(sqrt(1.0 + rx * rx + ry * ry), 8.3333333);

  vec3 accumLight = vec3(0.0);
  float T = 1.0;
  float z0 = uFroxelNearFar.x;

  for (int s = 0; s < 32; s++) {
    if (s > targetSlice) break;
    float z1 = z0 * uStepMul;
    float ds = (z1 - z0) * invCosView;
    z0 = z1;

    vec4 cell = texelFetch(uInjectTex, ivec2(s * 32 + localX, py), 0);
    vec3 S = cell.rgb;
    float sigmaT = max(cell.a, 1e-6);
    float stepT = exp(-sigmaT * ds);
    vec3 stepInt = (S - S * stepT) / sigmaT;

    accumLight += T * stepInt;
    T *= stepT;
    if (T < 0.015) break;
  }

  fragColor = vec4(accumLight, T);
}
`;

export function createValleyFroxelSystem(renderer, cloudUniforms, valleyShadowUniforms, cloudShadowChunk) {
    const gl = renderer.getContext();
    const hasFloatRT = renderer.capabilities.isWebGL2 && Boolean(gl.getExtension('EXT_color_buffer_float'));
    const rtType = hasFloatRT ? THREE.HalfFloatType : THREE.UnsignedByteType;

    const rtOpts = {
        type: rtType,
        format: THREE.RGBAFormat,
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
        wrapS: THREE.ClampToEdgeWrapping,
        wrapT: THREE.ClampToEdgeWrapping,
        depthBuffer: false,
        stencilBuffer: false,
    };
    const injectRT = new THREE.WebGLRenderTarget(1024, 32, rtOpts);
    const volumeRT = new THREE.WebGLRenderTarget(1024, 32, rtOpts);

    const froxelNearFar = new THREE.Vector2(2.0, 1650.0);

    const sharedKeys = [
        'uTime', 'uSunDir', 'uWindDir', 'uWindOffset',
        'uCloudAltLow', 'uCloudScale', 'uCloudCover',
        'uCloudNoiseTex', 'uCloudSeed', 'uCloudShape', 'uCloudDynamics',
        'uSkyZenith', 'uSkyMid', 'uSkyHorizon', 'uSkyHorizonWarm',
        'uSunColor', 'uSunsetFactor', 'uNightFactor',
        'uCloudPre0', 'uCloudPre1', 'uCloudPre2', 'uCloudPreM2',
        'uFroxelSunLin', 'uFroxelSkyAmbLin',
    ];

    const injectUniforms = {
        uCamPos: { value: new THREE.Vector3() },
        uCamFwd: { value: new THREE.Vector3(0, 0, -1) },
        uCamRight: { value: new THREE.Vector3(1, 0, 0) },
        uCamUp: { value: new THREE.Vector3(0, 1, 0) },
        uAspect: { value: 1.77 },
        uTanHalfFov: { value: Math.tan((62 * Math.PI) / 360) },
        uFroxelNearFar: { value: froxelNearFar },
        uFroxelLog2Ratio: { value: Math.log2(froxelNearFar.y / froxelNearFar.x) },
        uValleyShadowTex: valleyShadowUniforms.uValleyShadowTex,
        uValleyShadowBounds: valleyShadowUniforms.uValleyShadowBounds,
        uValleyShadowEnabled: valleyShadowUniforms.uValleyShadowEnabled,
    };
    for (const k of sharedKeys) {
        if (cloudUniforms[k]) injectUniforms[k] = cloudUniforms[k];
    }

    const injectMat = new THREE.ShaderMaterial({
        glslVersion: THREE.GLSL3,
        vertexShader: FROXEL_VERT,
        fragmentShader: buildInjectFrag(cloudShadowChunk),
        depthWrite: false,
        depthTest: false,
        uniforms: injectUniforms,
    });

    const integrateMat = new THREE.ShaderMaterial({
        glslVersion: THREE.GLSL3,
        vertexShader: FROXEL_VERT,
        fragmentShader: INTEGRATE_FRAG,
        depthWrite: false,
        depthTest: false,
        uniforms: {
            uInjectTex: { value: injectRT.texture },
            uFroxelNearFar: { value: froxelNearFar },
            uStepMul: { value: Math.pow(froxelNearFar.y / froxelNearFar.x, 1.0 / 32.0) },
            uAspect: injectUniforms.uAspect,
            uTanHalfFov: injectUniforms.uTanHalfFov,
        },
    });

    const orthoCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const quadGeo = new THREE.PlaneGeometry(2, 2);
    const quadMesh = new THREE.Mesh(quadGeo, injectMat);
    const quadScene = new THREE.Scene();
    quadScene.add(quadMesh);

    const tmpRight = new THREE.Vector3();
    const tmpUp = new THREE.Vector3();
    const tmpFwd = new THREE.Vector3();
    const lastCamPos = new THREE.Vector3(1e9, 1e9, 1e9);
    const lastCamFwd = new THREE.Vector3(0, 0, 1);
    let idleSkip = 0;

    return {
        texture: volumeRT.texture,
        nearFar: froxelNearFar,
        update(camera) {
            camera.matrixWorld.extractBasis(tmpRight, tmpUp, tmpFwd);
            tmpFwd.negate(); // Three.js camera looks down -Z
            const camMoved = camera.position.distanceToSquared(lastCamPos) > 0.0025 || tmpFwd.dot(lastCamFwd) < 0.99998;
            if (!camMoved && (idleSkip++ & 1) === 1) return;
            lastCamPos.copy(camera.position);
            lastCamFwd.copy(tmpFwd);

            injectUniforms.uCamPos.value.copy(camera.position);
            injectUniforms.uCamRight.value.copy(tmpRight).normalize();
            injectUniforms.uCamUp.value.copy(tmpUp).normalize();
            injectUniforms.uCamFwd.value.copy(tmpFwd).normalize();
            injectUniforms.uAspect.value = camera.aspect;
            injectUniforms.uTanHalfFov.value = Math.tan((camera.fov * Math.PI) / 360);

            const prevRT = renderer.getRenderTarget();
            const prevTM = renderer.toneMapping;
            const prevAutoClear = renderer.autoClear;
            renderer.toneMapping = THREE.NoToneMapping;
            renderer.autoClear = true;

            quadMesh.material = injectMat;
            renderer.setRenderTarget(injectRT);
            renderer.render(quadScene, orthoCam);

            quadMesh.material = integrateMat;
            renderer.setRenderTarget(volumeRT);
            renderer.render(quadScene, orthoCam);

            renderer.setRenderTarget(prevRT);
            renderer.toneMapping = prevTM;
            renderer.autoClear = prevAutoClear;
        },
        dispose() {
            injectRT.dispose();
            volumeRT.dispose();
            quadGeo.dispose();
            injectMat.dispose();
            integrateMat.dispose();
        },
    };
}
