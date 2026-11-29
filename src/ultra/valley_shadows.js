import * as THREE from 'three';

const FULLSCREEN_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

// Static 8-direction Canyon Sky-Visibility AO (baked once at startup)
const SKY_AO_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D uDemTex;
uniform vec4 uValleyBounds; // (minX, minZ, spanX, spanZ)
varying vec2 vUv;

void main() {
  float h0 = texture2D(uDemTex, vUv).r;
  vec2 posXZ = uValleyBounds.xy + vUv * uValleyBounds.zw;
  vec2 invSpan = 1.0 / uValleyBounds.zw;

  float skyVis = 0.0;
  const int DIRS = 8;
  const int STEPS = 14;
  for (int d = 0; d < DIRS; d++) {
    float ang = float(d) * 0.78539816339; // PI / 4
    vec2 dir = vec2(cos(ang), sin(ang));
    float maxSlope = 0.0;
    float dist = 16.0;
    for (int s = 0; s < STEPS; s++) {
      vec2 sUv = (posXZ + dir * dist - uValleyBounds.xy) * invSpan;
      if (sUv.x >= 0.0 && sUv.x <= 1.0 && sUv.y >= 0.0 && sUv.y <= 1.0) {
        float hs = texture2D(uDemTex, sUv).r;
        float slope = (hs - h0) / dist;
        if (slope > maxSlope) maxSlope = slope;
      }
      dist *= 1.36; // 16m -> ~850m exponential horizon search
    }
    // Exact identity: cos^2(atan(maxSlope)) == 1 / (1 + maxSlope^2)
    skyVis += 1.0 / (1.0 + maxSlope * maxSlope);
  }
  skyVis /= float(DIRS);
  float ao = clamp(mix(0.32, 1.0, smoothstep(0.38, 0.96, skyVis)), 0.32, 1.0);
  gl_FragColor = vec4(1.0, ao, 0.0, 1.0);
}
`;

// Dynamic Soft Alpine Ridge Shadow (re-baked only when sunDir moves > 0.25 deg)
const SUN_SHADOW_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D uDemTex;
uniform sampler2D uSkyAoTex;
uniform vec4 uValleyBounds; // (minX, minZ, spanX, spanZ)
uniform vec3 uSunDir;
varying vec2 vUv;

void main() {
  float skyAo = texture2D(uSkyAoTex, vUv).g;
  if (uSunDir.y <= 0.005) {
    gl_FragColor = vec4(0.0, skyAo, 0.0, 1.0);
    return;
  }

  float h0 = texture2D(uDemTex, vUv).r + 2.2; // small height bias prevents 5.6m DEM stair acne
  vec2 posXZ = uValleyBounds.xy + vUv * uValleyBounds.zw;
  vec2 invSpan = 1.0 / uValleyBounds.zw;

  float horizLen = max(length(uSunDir.xz), 1e-4);
  vec2 marchDir = uSunDir.xz / horizLen;
  float sunSlope = uSunDir.y / horizLen;

  // Soft solar-disc + alpine ridge diffraction penumbra (hoisted for exact full-occlusion early-out)
  float penumbra = mix(0.028, 0.055, 1.0 - clamp(uSunDir.y * 2.5, 0.0, 1.0));
  float fullBlockSlope = sunSlope + penumbra;
  float maxBlockSlope = -1.0;
  float dist = 12.0;
  const int STEPS = 44;
  for (int i = 0; i < STEPS; i++) {
    vec2 sUv = (posXZ + marchDir * dist - uValleyBounds.xy) * invSpan;
    if (sUv.x < 0.0 || sUv.x > 1.0 || sUv.y < 0.0 || sUv.y > 1.0) break;
    float hs = texture2D(uDemTex, sUv).r;
    float slope = (hs - h0) / dist;
    if (slope > maxBlockSlope) {
      maxBlockSlope = slope;
      if (maxBlockSlope >= fullBlockSlope) break;
    }
    dist *= 1.118; // 12m -> ~1,450m across full Kullu & Pir Panjal massifs
  }

  float sunVis = 1.0 - smoothstep(sunSlope - penumbra, fullBlockSlope, maxBlockSlope);
  gl_FragColor = vec4(sunVis, skyAo, 0.0, 1.0);
}
`;

export function createValleyShadowSystem(renderer, sampleValleyY, options = {}) {
    const size = options.size ?? 512;
    const minX = options.minX ?? -1960.0;
    const maxX = options.maxX ?? 920.0;
    const minZ = options.minZ ?? -760.0;
    const maxZ = options.maxZ ?? 720.0;
    const spanX = maxX - minX;
    const spanZ = maxZ - minZ;

    // 1. Sample unified Valley + Eroded West/East/Pir Panjal DEM into R16F (core-WebGL2 linearly filterable)
    const demHalf = new Uint16Array(size * size);
    function fillDemHalf(samplerFn) {
        for (let py = 0; py < size; py++) {
            const z = minZ + (py / (size - 1)) * spanZ;
            for (let px = 0; px < size; px++) {
                const x = minX + (px / (size - 1)) * spanX;
                const h = samplerFn(x, z);
                demHalf[py * size + px] = THREE.DataUtils.toHalfFloat(Number.isFinite(h) ? h : 0.0);
            }
        }
    }
    fillDemHalf(sampleValleyY);

    const demTex = new THREE.DataTexture(demHalf, size, size, THREE.RedFormat, THREE.HalfFloatType);
    demTex.internalFormat = 'R16F';
    demTex.flipY = false;
    demTex.wrapS = THREE.ClampToEdgeWrapping;
    demTex.wrapT = THREE.ClampToEdgeWrapping;
    demTex.minFilter = THREE.LinearFilter;
    demTex.magFilter = THREE.LinearFilter;
    demTex.generateMipmaps = false;
    demTex.colorSpace = THREE.NoColorSpace;
    demTex.needsUpdate = true;

    const rtOpts = {
        format: THREE.RGBAFormat,
        type: THREE.UnsignedByteType,
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
        depthBuffer: false,
        stencilBuffer: false,
    };
    const skyAoRT = new THREE.WebGLRenderTarget(size, size, rtOpts);
    const shadowRT = new THREE.WebGLRenderTarget(size, size, rtOpts);

    const boundsVec = new THREE.Vector4(minX, minZ, spanX, spanZ);
    const invBoundsVec = new THREE.Vector4(minX, minZ, 1.0 / spanX, 1.0 / spanZ);

    const orthoCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const quadGeo = new THREE.PlaneGeometry(2, 2);

    const skyAoMat = new THREE.ShaderMaterial({
        vertexShader: FULLSCREEN_VERT,
        fragmentShader: SKY_AO_FRAG,
        depthWrite: false,
        depthTest: false,
        uniforms: {
            uDemTex: { value: demTex },
            uValleyBounds: { value: boundsVec },
        },
    });

    const sunShadowMat = new THREE.ShaderMaterial({
        vertexShader: FULLSCREEN_VERT,
        fragmentShader: SUN_SHADOW_FRAG,
        depthWrite: false,
        depthTest: false,
        uniforms: {
            uDemTex: { value: demTex },
            uSkyAoTex: { value: skyAoRT.texture },
            uValleyBounds: { value: boundsVec },
            uSunDir: { value: new THREE.Vector3(0, 1, 0) },
        },
    });

    const quadMesh = new THREE.Mesh(quadGeo, skyAoMat);
    const quadScene = new THREE.Scene();
    quadScene.add(quadMesh);

    function renderPass(mat, target) {
        const prevRT = renderer.getRenderTarget();
        const prevAutoClear = renderer.autoClear;
        const prevTM = renderer.toneMapping;
        renderer.autoClear = true;
        renderer.toneMapping = THREE.NoToneMapping;
        quadMesh.material = mat;
        renderer.setRenderTarget(target);
        renderer.render(quadScene, orthoCam);
        renderer.setRenderTarget(prevRT);
        renderer.autoClear = prevAutoClear;
        renderer.toneMapping = prevTM;
    }

    // Bake static 8-direction Canyon Sky AO once at boot
    renderPass(skyAoMat, skyAoRT);

    const lastSun = new THREE.Vector3(99, 99, 99);
    const uniforms = {
        uValleyShadowTex: { value: shadowRT.texture },
        uValleyShadowBounds: { value: invBoundsVec }, // (minX, minZ, invSpanX, invSpanZ)
        uValleyShadowEnabled: { value: 1.0 },
    };

    return {
        uniforms,
        demTex,
        shadowRT,
        update(sunDir, force = false) {
            if (!sunDir) return false;
            if (!force && lastSun.dot(sunDir) > 0.999985) return false; // ~0.3 deg hysteresis
            lastSun.copy(sunDir).normalize();
            sunShadowMat.uniforms.uSunDir.value.copy(lastSun);
            renderPass(sunShadowMat, shadowRT);
            return true;
        },
        rebuildDEM(nextSampleValleyY, currentSunDir = null) {
            if (typeof nextSampleValleyY !== 'function') return;
            fillDemHalf(nextSampleValleyY);
            demTex.needsUpdate = true;
            renderPass(skyAoMat, skyAoRT);
            lastSun.set(99, 99, 99);
            if (currentSunDir) this.update(currentSunDir, true);
        },
        dispose() {
            demTex.dispose();
            skyAoRT.dispose();
            shadowRT.dispose();
            quadGeo.dispose();
            skyAoMat.dispose();
            sunShadowMat.dispose();
        },
    };
}