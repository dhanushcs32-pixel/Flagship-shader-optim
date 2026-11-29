import * as THREE from 'three';

function clamp01(v) { return Math.max(0, Math.min(1, v)); }
function smooth01(e0, e1, x) {
    const t = clamp01((x - e0) / (e1 - e0));
    return t * t * (3 - 2 * t);
}

function riverCenterX(z) {
    const d = Math.max(0.0, -85.0 - z);
    const meander = 4.8 * Math.sin(z * 0.015 + 0.35)
                  + 2.4 * Math.cos(z * 0.035 - 0.80)
                  + 1.1 * Math.sin(z * 0.072 + 1.70);
    return -42.5 + 0.0052 * d * d + meander;
}

function riverHalfW(z) {
    const d = Math.max(0.0, -85.0 - z);
    const slope = 0.0104 * d;
    const varW = 21.5 + 3.6 * Math.sin(z * 0.021 - 0.50) + 1.7 * Math.cos(z * 0.053 + 1.10);
    return varW * Math.min(1.45, Math.hypot(1.0, slope));
}

/**
 * High-resolution 256x512 local corridor boulder bow-wave & Kelvin V-wake map
 * focused tightly on Z = -95..+145m (~0.25m/texel along the walkable corridor).
 */
function bakeHighResRiverWakes(boulderList = []) {
    const w = 256, h = 512;
    const minZ = -95.0, maxZ = 145.0;
    const spanZ = maxZ - minZ;

    const rBuf = new Float32Array(w * h);
    const gBuf = new Float32Array(w * h);
    const bBuf = new Float32Array(w * h);
    const aBuf = new Float32Array(w * h);

    for (let py = 0; py < h; py++) {
        const wz = minZ + (py / (h - 1)) * spanZ;
        const rw = riverHalfW(wz);
        for (let px = 0; px < w; px++) {
            const u = px / (w - 1);
            const edgeDist = Math.min(u, 1.0 - u) * (2.0 * rw);
            const idx = py * w + px;
            bBuf[idx] = 1.0 - smooth01(0.0, 6.5, edgeDist);
            const localX = (u - 0.5) * 56.0;
            const rapidBand = Math.max(0, Math.sin(wz * 0.062 + localX * 0.075) * 0.5 + 0.5);
            aBuf[idx] = 0.24 + rapidBand * 0.30 + bBuf[idx] * 0.22;
        }
    }

    for (let i = 0; i < boulderList.length; i++) {
        const [bx, bz, sc] = boulderList[i];
        if (bz < minZ - 14 || bz > maxZ + 8) continue;
        const r = Math.max(0.38, sc * 0.64);
        const bRc = riverCenterX(bz);
        const bRw = riverHalfW(bz);
        const uMin = (bx - 5.2 - (bRc - bRw)) / (2.0 * bRw);
        const uMax = (bx + 5.2 - (bRc - bRw)) / (2.0 * bRw);
        const px0 = Math.max(0, Math.floor(uMin * (w - 1)));
        const px1 = Math.min(w - 1, Math.ceil(uMax * (w - 1)));
        const py0 = Math.max(0, Math.floor(((bz - 11.5 - minZ) / spanZ) * (h - 1)));
        const py1 = Math.min(h - 1, Math.ceil(((bz + 3.0 - minZ) / spanZ) * (h - 1)));

        for (let py = py0; py <= py1; py++) {
            const wz = minZ + (py / (h - 1)) * spanZ;
            const rc = riverCenterX(wz);
            const rw = riverHalfW(wz);
            const dz = wz - bz; // +Z upstream, -Z downstream
            const ds = Math.max(-dz, 0.0);
            for (let px = px0; px <= px1; px++) {
                const wx = (rc - rw) + (px / (w - 1)) * (2.0 * rw);
                const dx = wx - bx;
                const dist2D = Math.hypot(dx, dz);

                // Compact frothy upstream bow cushion + subtle turbulent downstream tail (zero giant white cones!)
                const bowArg = (dist2D - r * 0.96) / (0.24 * r + 0.10);
                const bow = Math.exp(-(bowArg * bowArg)) * smooth01(-0.20 * r, 0.45 * r, dz) * 0.78;

                const plumeW = r * (0.62 + 0.12 * ds);
                const pArg = dx / Math.max(plumeW, 0.18);
                const dsMask1 = 1.0 - smooth01(-0.18 * r, 0.14 * r, dz);
                const plume = Math.exp(-(pArg * pArg)) * Math.exp(-ds / (2.1 * r + 0.75)) * dsMask1 * 0.62;

                const idx = py * w + px;
                if (bow > rBuf[idx]) rBuf[idx] = bow;
                const wake = clamp01(plume);
                if (wake > gBuf[idx]) gBuf[idx] = wake;
                aBuf[idx] = Math.min(1.0, aBuf[idx] + (bow + wake) * 0.45);
            }
        }
    }

    const data = new Uint8Array(w * h * 4);
    for (let i = 0; i < w * h; i++) {
        data[i * 4] = Math.round(clamp01(rBuf[i]) * 255);
        data[i * 4 + 1] = Math.round(clamp01(gBuf[i]) * 255);
        data[i * 4 + 2] = Math.round(clamp01(bBuf[i]) * 255);
        data[i * 4 + 3] = Math.round(clamp01(aBuf[i]) * 255);
    }

    const tex = new THREE.DataTexture(data, w, h, THREE.RGBAFormat);
    tex.flipY = false;
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.colorSpace = THREE.NoColorSpace;
    tex.needsUpdate = true;
    return { tex, zBounds: new THREE.Vector2(minZ, maxZ) };
}

export function createOpticalBeasRiver({
    renderer,
    scene,
    riverObj,
    waterNormTex,
    boulderList = [],
    cloudUniforms,
    valleyShadowUniforms,
    cloudShadowChunk,
    waterY = -0.35,
    width = window.innerWidth,
    height = window.innerHeight,
    pixelRatio = 1,
}) {
    const gl = renderer.getContext();
    const hasFloatRT = renderer.capabilities.isWebGL2 && Boolean(gl.getExtension('EXT_color_buffer_float'));
    const reflType = hasFloatRT ? THREE.HalfFloatType : THREE.UnsignedByteType;

    // 0.28x HDR planar reflection target (masked cleanly by wave ripple)
    let rw = Math.max(2, Math.round(width * pixelRatio * 0.28));
    let rh = Math.max(2, Math.round(height * pixelRatio * 0.28));
    const reflRT = new THREE.WebGLRenderTarget(rw, rh, {
        type: reflType,
        format: THREE.RGBAFormat,
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
        depthBuffer: true,
        stencilBuffer: false,
    });

    const { tex: wakeTex, zBounds: wakeZBounds } = bakeHighResRiverWakes(boulderList);

    const reflCam = new THREE.PerspectiveCamera();
    const reflMatrix = new THREE.Matrix4();
    const worldClipPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -(waterY - 0.03));
    const viewClipPlane = new THREE.Plane();
    const clipVec = new THREE.Vector4();
    const qVec = new THREE.Vector4();
    const tmpTarget = new THREE.Vector3();
    const tmpFwd = new THREE.Vector3();
    const savedCamPos = new THREE.Vector3();
    const savedCamU = new THREE.Vector3();
    const riverBounds = new THREE.Box3(
        new THREE.Vector3(-95.0, waterY - 2.0, -280.0),
        new THREE.Vector3(15.0, waterY + 2.0, 480.0)
    );
    const frustum = new THREE.Frustum();
    const projScreenMatrix = new THREE.Matrix4();
    const lastReflPos = new THREE.Vector3(1e9, 1e9, 1e9);
    const lastReflFwd = new THREE.Vector3(0, 0, 1);
    let lastReflFrame = -99;

    const sharedKeys = [
        'uTime', 'uSunDir', 'uWindDir', 'uWindOffset',
        'uCloudAltLow', 'uCloudScale', 'uCloudCover', 'uCloudShadowStrength',
        'uCloudNoiseTex', 'uCloudSeed', 'uCloudShape', 'uCloudDynamics',
        'uSkyZenith', 'uSkyMid', 'uSkyHorizon', 'uSkyHorizonWarm',
        'uSunColor', 'uCloudLit', 'uCloudUnderlit', 'uCloudShadow', 'uCloudRimColor',
        'uSunsetFactor', 'uNightFactor', 'uMoonDir',
        'uCloudPre0', 'uCloudPre1', 'uCloudPre2', 'uCloudPreM2',
        'uSunLin', 'uSkyRiverAmbLin', 'uSkyHorizWarmLin', 'uRiverGlintLin', 'uRiverFoamLitLin',
    ];

    const uniforms = {
        uPlanarReflTex: { value: reflRT.texture },
        uReflMatrix: { value: reflMatrix },
        uOpaqueColorTex: { value: null },
        uOpaqueDepthTex: { value: null },
        uInvRes: { value: new THREE.Vector2(1 / Math.max(1, width * pixelRatio), 1 / Math.max(1, height * pixelRatio)) },
        uCamNearFar: { value: new THREE.Vector2(0.1, 3200.0) },
        uDepthLin: { value: new THREE.Vector2((1 / 3200.0) - (1 / 0.1), 1 / 0.1) },
        uRiverDataTex: { value: wakeTex },
        uWaterNormTex: { value: waterNormTex },
        uRiverZBounds: { value: wakeZBounds },
        uValleyShadowTex: valleyShadowUniforms.uValleyShadowTex,
        uValleyShadowBounds: valleyShadowUniforms.uValleyShadowBounds,
        uValleyShadowEnabled: valleyShadowUniforms.uValleyShadowEnabled,
    };
    for (const k of sharedKeys) {
        if (cloudUniforms[k]) uniforms[k] = cloudUniforms[k];
    }

    const riverMat = new THREE.ShaderMaterial({
        transparent: false,
        depthWrite: true,
        depthTest: true,
        side: THREE.DoubleSide,
        uniforms,
        vertexShader: /* glsl */ `
      uniform float uTime;
      uniform mat4 uReflMatrix;
      varying vec3 vWorldPos;
      varying vec4 vReflClip;
      varying vec2 vRiverCR;

      float riverCenterX(float z) {
        float d = max(-85.0 - z, 0.0);
        float meander = 4.8 * sin(z * 0.015 + 0.35)
                      + 2.4 * cos(z * 0.035 - 0.80)
                      + 1.1 * sin(z * 0.072 + 1.70);
        return -42.5 + 0.0052 * d * d + meander;
      }
      float riverHalfW(float z) {
        float d = max(-85.0 - z, 0.0);
        float s = 0.0104 * d;
        float varW = 21.5 + 3.6 * sin(z * 0.021 - 0.50) + 1.7 * cos(z * 0.053 + 1.10);
        return varW * min(1.45, sqrt(1.0 + s * s));
      }
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        float rc = riverCenterX(wp.z);
        float rw = riverHalfW(wp.z);
        float edgeDist = max(rw - abs(wp.x - rc), 0.0);
        float channelMask = smoothstep(0.0, 4.5, edgeDist);
        float swell = sin(wp.z * 0.36 + uTime * 3.0) * cos(wp.x * 0.24 + uTime * 1.4);
        float chop  = sin(wp.z * 1.10 + wp.x * 0.58 + uTime * 5.0);
        wp.y += (swell * 0.024 + chop * 0.009) * channelMask;
        vWorldPos = wp.xyz;
        vReflClip = uReflMatrix * wp;
        vRiverCR = vec2(rc, rw);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
        fragmentShader: /* glsl */ `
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
      uniform vec3  uSunLin;
      uniform vec3  uSkyRiverAmbLin;
      uniform vec3  uSkyHorizWarmLin;
      uniform vec3  uRiverGlintLin;
      uniform vec3  uRiverFoamLitLin;
      uniform sampler2D uPlanarReflTex;
      uniform sampler2D uOpaqueColorTex;
      uniform sampler2D uOpaqueDepthTex;
      uniform vec2  uInvRes;
      uniform vec2  uCamNearFar;
      uniform vec2  uDepthLin;
      uniform sampler2D uRiverDataTex;
      uniform sampler2D uWaterNormTex;
      uniform vec2  uRiverZBounds;
      uniform sampler2D uValleyShadowTex;
      uniform vec4  uValleyShadowBounds;
      uniform float uValleyShadowEnabled;

      varying vec3 vWorldPos;
      varying vec4 vReflClip;
      varying vec2 vRiverCR;

      ${cloudShadowChunk}

      float linearizeDepth(float d) {
        return 1.0 / max(d * uDepthLin.x + uDepthLin.y, 1e-7);
      }

      void main() {
        vec2 screenUv = gl_FragCoord.xy * uInvRes;

        float rc = vRiverCR.x;
        float rw = vRiverCR.y;
        float inWakeZ = step(uRiverZBounds.x, vWorldPos.z) * step(vWorldPos.z, uRiverZBounds.y);
        vec2 rUv = vec2(
          clamp((vWorldPos.x - (rc - rw)) / (2.0 * rw), 0.0, 1.0),
          clamp((vWorldPos.z - uRiverZBounds.x) / max(uRiverZBounds.y - uRiverZBounds.x, 1.0), 0.0, 1.0)
        );
        vec4 rData = texture2D(uRiverDataTex, rUv);
        float bowWave  = rData.r * inWakeZ;
        float wakeMask = rData.g * inWakeZ;
        float edgeDist = max(rw - abs(vWorldPos.x - rc), 0.0);
        float shallow  = 1.0 - smoothstep(0.0, 6.5, edgeDist);
        float turb     = mix(0.24 + shallow * 0.30, rData.a, inWakeZ);

        float flowSpeed = mix(1.42, 0.78, shallow);
        vec3 camToSurf = vWorldPos - cameraPosition;
        float dist = length(camToSurf);
        float distAA = smoothstep(18.0, 220.0, dist);
        vec3 V = -camToSurf / max(dist, 1e-4);

        // 1. 3-Scale Flow-Steered Glacial River Wave Normals (Dual-Phase Valve Flow + Cross-Chop + Capillary)
        vec2 flowCoord = vec2((vWorldPos.x - rc) * (28.0 / rw), vWorldPos.z);
        float phNoise = texture2D(uWaterNormTex, flowCoord * 0.028).a;
        float t0 = fract(uTime * 0.26 + phNoise);
        float t1 = fract(t0 + 0.5);
        float phBlend = abs(2.0 * t0 - 1.0);
        vec2 steer = vec2(sin(flowCoord.x * 0.38 + flowCoord.y * 0.14) * (0.16 + 0.44 * turb), 1.0) * flowSpeed;
        vec4 w0 = texture2D(uWaterNormTex, flowCoord * vec2(0.115, 0.088) + steer * (t0 * 1.85));
        vec4 w1 = texture2D(uWaterNormTex, flowCoord * vec2(0.115, 0.088) + steer * (t1 * 1.85));
        vec4 wMain = mix(w0, w1, phBlend);

        vec2 diagCoord = mat2(0.866, 0.50, -0.50, 0.866) * flowCoord;
        vec4 wChop = texture2D(uWaterNormTex, diagCoord * 0.21 + vec2(0.26, 0.88) * (uTime * 0.50 * flowSpeed));
        vec4 wCap  = texture2D(uWaterNormTex, vWorldPos.xz * 0.50 + vec2(0.0, uTime * 0.72 * flowSpeed) - uWindDir * (uTime * 3.0));

        vec2 nMain = wMain.xy * 2.0 - 1.0;
        vec2 nChopRaw = wChop.xy * 2.0 - 1.0;
        vec2 nChop = mat2(0.866, -0.50, 0.50, 0.866) * nChopRaw;
        vec2 nCap  = wCap.xy * 2.0 - 1.0;
        vec2 nSlope = nMain * 0.44 + nChop * 0.36 + nCap * (0.22 * (1.0 - distAA * 0.70));
        float chopGain = mix(1.02 + shallow * 0.24 + turb * 0.78 + bowWave * 0.65, 0.42, distAA);
        vec3 N = normalize(vec3(nSlope.x * chopGain, 1.0, nSlope.y * chopGain));
        float hC = wMain.a * 0.46 + wChop.a * 0.34 + wCap.a * 0.20;

        // 2. Direct Sunlight Visibility (Alpine Mountain Shadow x Slanted Cloud Shadow)
        vec3 sun = normalize(uSunDir);
        vec3 moon = dot(uMoonDir, uMoonDir) > 1e-4 ? normalize(uMoonDir) : vec3(-0.415, 0.356, -0.837);
        float sunUp = smoothstep(-0.04, 0.06, sun.y) * (1.0 - uNightFactor * 0.94);
        float mtnSunVis = 1.0;
        float canyonAO = 1.0;
        if (uValleyShadowEnabled > 0.5) {
          vec2 vShadUv = (vWorldPos.xz - uValleyShadowBounds.xy) * uValleyShadowBounds.zw;
          if (vShadUv.x >= 0.0 && vShadUv.x <= 1.0 && vShadUv.y >= 0.0 && vShadUv.y <= 1.0) {
            vec2 vs = texture2D(uValleyShadowTex, vShadUv).rg;
            mtnSunVis = vs.r;
            canyonAO = vs.g;
          }
        }
        float shadAmp = clamp(uCloudShadowStrength * 1.15, 0.0, 0.85) * (1.0 - uNightFactor * 0.85);
        float cShadow = (sunUp > 0.005 && mtnSunVis > 0.01 && shadAmp > 0.005)
          ? roamerCloudShadow(vWorldPos, sun, uCloudAltLow, uTime, uWindDir, uCloudScale, uCloudCover)
          : 0.0;
        float directVis = mtnSunVis * (1.0 - cShadow * shadAmp);

        // 3. Exact DepthTexture Refraction, Submerged Boulders & 3D World-Space Caustics
        float zSurf = linearizeDepth(gl_FragCoord.z);
        float rawBedD = texture2D(uOpaqueDepthTex, screenUv).r;
        // Belt-and-suspenders guard: never shade water behind foreground geometry
        if (rawBedD < gl_FragCoord.z - 0.00001) discard;

        float zBed = linearizeDepth(rawBedD);
        bool hitSkyBed = (rawBedD > 0.9998);
        float rawWaterRatio = hitSkyBed ? 1.15 : max(zBed / max(zSurf, 1e-4), 1.0);
        float rawThick = hitSkyBed ? 3.2 : max(dist * (rawWaterRatio - 1.0), 0.0);

        // Refracted UV with foreground-silhouette occlusion guard (prevents boulders/rails above water from bleeding in)
        vec2 refrOffset = N.xz * clamp(rawThick * 0.022, 0.0, 0.036) * (1.0 - distAA * 0.72);
        vec2 refrUv = clamp(screenUv + refrOffset, vec2(0.002), vec2(0.998));
        float rawRefrD = texture2D(uOpaqueDepthTex, refrUv).r;
        float zBedRefr = linearizeDepth(rawRefrD);
        if (zBedRefr < zSurf + 0.02) {
          refrUv = screenUv;
          rawRefrD = rawBedD;
          zBedRefr = zBed;
        }

        bool refrHitSky = (rawRefrD > 0.9998);
        float ratio = refrHitSky ? 1.15 : max(zBedRefr / max(zSurf, 1e-4), 1.0);
        float waterRayLen = refrHitSky ? 3.5 : max(dist * (ratio - 1.0), 0.0);
        vec3 bedWorldPos = cameraPosition + camToSurf * ratio;
        float vertDepth = refrHitSky ? 2.2 : max(vWorldPos.y - bedWorldPos.y, 0.0);

        vec3 bedLin = refrHitSky ? (uSkyRiverAmbLin * 0.35) : texture2D(uOpaqueColorTex, refrUv).rgb;
        // 3D world-space animated caustics (skipped on deep channels, shade, night & distant water!)
        float sunVis = sunUp * directVis;
        if (vertDepth > 0.02 && vertDepth < 2.4 && distAA < 0.95 && sunVis > 0.01) {
          vec2 caustUv1 = bedWorldPos.xz * 0.38 + vec2(0.0, uTime * 0.42);
          vec2 caustUv2 = mat2(0.80, 0.60, -0.60, 0.80) * bedWorldPos.xz * 0.46 + vec2(uTime * 0.24, uTime * 0.56);
          float cA = texture2D(uWaterNormTex, caustUv1).a;
          float cB = texture2D(uWaterNormTex, caustUv2).a;
          float cBase = max(1.0 - abs(cA - cB) * 2.65, 0.0);
          float c2 = cBase * cBase;
          float caustic = (c2 * c2)
                        * smoothstep(0.02, 0.16, vertDepth)
                        * (1.0 - smoothstep(0.35, 2.4, vertDepth))
                        * (1.0 - distAA * 0.80);
          bedLin += uSunLin * caustic * 1.10 * sunVis;
        }

        // Moody realistic dark Himalayan Beas River optics (dark wet cobble shallows -> deep slate-emerald channel!)
        float optPath = min(waterRayLen, vertDepth * 2.35 + 0.08);
        vec3 transmittance = exp(-optPath * vec3(1.28, 0.76, 0.72));
        vec3 skyAmbientLin = uSkyRiverAmbLin * canyonAO;
        vec3 siltBase = vec3(0.0040, 0.0112, 0.0124) * mix(vec3(1.0), uSkyHorizWarmLin * 1.10, uSunsetFactor * 0.32);
        vec3 siltScatter = siltBase * (0.34 + 0.66 * directVis) * (skyAmbientLin * 0.58 + uSunLin * (0.38 * sunUp))
                         + vec3(0.0006, 0.0018, 0.0022) * (1.0 - uNightFactor * 0.72);
        float crestGlow = smoothstep(0.56, 0.90, hC) * (0.28 + 0.72 * turb) * sunUp * directVis;
        vec3 bodyCol = (bedLin * 0.76) * transmittance + siltScatter * (1.0 - transmittance)
                     + vec3(0.005, 0.018, 0.020) * crestGlow * 0.35;

        // 4. Real Oblique-Clipped Planar Mirror Reflection (Mountains, Autumn Trees, Cottages & Volumetric Clouds!)
        vec2 reflUvBase = (vReflClip.xy / max(vReflClip.w, 1e-4)) * 0.5 + 0.5;
        vec2 reflDistort = N.xz * mix(0.048, 0.020, distAA);
        vec2 reflUv = clamp(reflUvBase + reflDistort, vec2(0.003), vec2(0.997));
        vec3 envRefl = texture2D(uPlanarReflTex, reflUv).rgb;
        // Soft edge fallback if distorted ray pushes outside viewport
        float edgeValid = smoothstep(0.0, 0.04, reflUvBase.x) * (1.0 - smoothstep(0.96, 1.0, reflUvBase.x))
                        * smoothstep(0.0, 0.04, reflUvBase.y) * (1.0 - smoothstep(0.96, 1.0, reflUvBase.y));
        envRefl = mix(skyAmbientLin * 0.85, envRefl, edgeValid);

        // Physical dielectric Schlick Fresnel (exact x^5 ladder, zero pow SFUs)
        float ndv = max(dot(N, V), 0.0);
        float f1 = max(1.0 - ndv, 0.0);
        float f2 = f1 * f1;
        float fresnel = 0.02 + 0.98 * (f2 * f2 * f1);
        // Keep shallow margins ultra-transparent so cobbles shine right through the waterline
        float shoreBlend = smoothstep(0.0, 0.14, vertDepth);
        vec3 waterCol = mix(bodyCol, envRefl * mix(0.76, 1.0, directVis), clamp(fresnel * 0.92 * shoreBlend, 0.0, 0.92));

        // 5. Linear-HDR Sparkling Sun & Moon Glitter Trail (blooms naturally through AgX!)
        vec3 Hsun = normalize(sun + V);
        float ndh = max(dot(N, Hsun), 0.0);
        float specPow = mix(320.0, 64.0, distAA);
        float logNdh = log2(max(ndh, 1e-4));
        float tightGlint = exp2(logNdh * specPow) * mix(3.8, 1.1, distAA);
        float broadPath  = exp2(logNdh * mix(36.0, 16.0, uSunsetFactor)) * (0.18 + 0.72 * uSunsetFactor);
        waterCol += uRiverGlintLin * (tightGlint + broadPath) * sunUp * directVis * shoreBlend;

        float moonUp = smoothstep(0.02, 0.16, moon.y) * smoothstep(0.28, 0.82, uNightFactor);
        if (moonUp > 0.01) {
          vec3 Hmoon = normalize(moon + V);
          float mDotH = max(dot(N, Hmoon), 1e-4);
          float logM = log2(mDotH);
          float mSpec = exp2(logM * 160.0) * 1.65 + exp2(logM * 24.0) * 0.22;
          waterCol += vec3(0.45, 0.58, 0.88) * mSpec * moonUp * shoreBlend;
        }

        // 6. Organic Churning Beas River Whitewater Riffles + Lacy Rock Collars (matches image_8aa3f6!)
        float foamWeb = wMain.b * 0.48 + wChop.b * 0.34 + wCap.b * 0.18;
        float fw = clamp(foamWeb, 0.0, 1.0);
        float lacyWeb = fw * sqrt(fw);
        // Macro organic whitewater rapid shoal patches via cached water-height map (replaces 2x Simplex2D)
        float rapidPatch = texture2D(uWaterNormTex, flowCoord * vec2(0.022, 0.014) + vec2(0.0, uTime * 0.08)).a * 0.62
                         + texture2D(uWaterNormTex, flowCoord * vec2(0.048, 0.035) + vec2(uTime * 0.02, uTime * 0.14)).a * 0.38;
        float shoalBand = smoothstep(0.20, 0.55, vertDepth) * (1.0 - smoothstep(1.35, 2.20, vertDepth) * 0.35);
        float rapidWhitewater = smoothstep(0.62, 0.84, rapidPatch * 0.56 + hC * 0.24 + lacyWeb * 0.44) * shoalBand;

        // Subtle broken cobble-edge foam (no solid white stripe along beach!)
        float contactDepth = 1.0 - smoothstep(0.01, 0.09, vertDepth);
        float contactFoam = smoothstep(0.48, 0.86, contactDepth * 0.65 + lacyWeb * 0.68)
                          * smoothstep(0.02, 0.20, contactDepth) * lacyWeb;
        float bowSplash  = smoothstep(0.44, 0.84, bowWave * 0.95 + lacyWeb * 0.62) * smoothstep(0.20, 0.55, bowWave) * lacyWeb;
        float wakeLace   = smoothstep(0.58, 0.90, wakeMask * 0.48 + lacyWeb * 0.78) * smoothstep(0.22, 0.52, wakeMask) * lacyWeb;
        float foam = clamp(max(max(contactFoam * 0.52, bowSplash * 0.78), max(wakeLace * 0.64, rapidWhitewater * 0.62)), 0.0, 0.86);

        vec3 foamShadLin = skyAmbientLin * 0.52 + vec3(0.015, 0.022, 0.036);
        vec3 foamCol = mix(foamShadLin, uRiverFoamLitLin * 1.18, 0.22 + 0.78 * directVis * sunUp);
        foamCol = mix(foamCol, vec3(0.04, 0.06, 0.11), uNightFactor * 0.88);
        waterCol = mix(waterCol, foamCol, foam * 0.85 * smoothstep(0.004, 0.028, vertDepth));

        gl_FragColor = vec4(max(waterCol, vec3(0.0)), 1.0);
      }
    `,
    });

    // Re-link live shared cloudFieldUniforms wrappers
    for (const k of sharedKeys) {
        if (cloudUniforms[k]) riverMat.uniforms[k] = cloudUniforms[k];
    }

    if (riverObj.material) riverObj.material.dispose();
    riverObj.mesh.frustumCulled = false;
    riverObj.mesh.renderOrder = 0;
    riverObj.mesh.material = riverMat;
    riverObj.material = riverMat;

    function updateObliqueReflCamera(mainCamera) {
        reflCam.fov = mainCamera.fov;
        reflCam.aspect = mainCamera.aspect;
        reflCam.near = mainCamera.near;
        reflCam.far = mainCamera.far;
        reflCam.layers.set(0); // Only reflect Layer 0 (opaque valley + trees + mountains + sky dome)

        // Right-handed mirrored camera across y = waterY (preserves CCW triangle winding!)
        reflCam.position.set(mainCamera.position.x, 2.0 * waterY - mainCamera.position.y, mainCamera.position.z);
        mainCamera.getWorldDirection(tmpFwd);
        tmpTarget.set(
            mainCamera.position.x + tmpFwd.x * 10.0,
            2.0 * waterY - (mainCamera.position.y + tmpFwd.y * 10.0),
            mainCamera.position.z + tmpFwd.z * 10.0
        );
        reflCam.up.set(0, 1, 0);
        reflCam.lookAt(tmpTarget);
        reflCam.updateMatrixWorld(true);
        reflCam.updateProjectionMatrix();

        // Save non-oblique reflection view-projection matrix for exact water-plane UV lookup
        reflMatrix.multiplyMatrices(reflCam.projectionMatrix, reflCam.matrixWorldInverse);

        // Apply Lengyel (2005) oblique near-plane clipping at y = waterY so underwater geometry is hardware-clipped
        if (mainCamera.position.y > waterY + 0.05) {
            viewClipPlane.copy(worldClipPlane).applyMatrix4(reflCam.matrixWorldInverse);
            clipVec.set(viewClipPlane.normal.x, viewClipPlane.normal.y, viewClipPlane.normal.z, viewClipPlane.constant);
            const P = reflCam.projectionMatrix.elements;
            qVec.x = (Math.sign(clipVec.x) + P[8]) / P[0];
            qVec.y = (Math.sign(clipVec.y) + P[9]) / P[5];
            qVec.z = -1.0;
            qVec.w = (1.0 + P[10]) / P[14];
            const dotCQ = clipVec.dot(qVec);
            if (Math.abs(dotCQ) > 1e-5) {
                clipVec.multiplyScalar(2.0 / dotCQ);
                P[2] = clipVec.x;
                P[6] = clipVec.y;
                P[10] = clipVec.z + 1.0;
                P[14] = clipVec.w;
            }
        }
    }

    // Cached list of meshes skipped in reflection pass (re-scanned periodically to pick up async GLBs)
    const cachedSkipRefl = [];
    const skippedMeshes = [];
    let reflScanCountdown = 0;

    return {
        mesh: riverObj.mesh,
        material: riverMat,
        reflRT,
        isVisible(mainCamera) {
            projScreenMatrix.multiplyMatrices(mainCamera.projectionMatrix, mainCamera.matrixWorldInverse);
            frustum.setFromProjectionMatrix(projScreenMatrix);
            return frustum.intersectsBox(riverBounds);
        },
        setOpaqueTextures(colorTex, depthTex, invW, invH, near, far) {
            riverMat.uniforms.uOpaqueColorTex.value = colorTex;
            riverMat.uniforms.uOpaqueDepthTex.value = depthTex;
            riverMat.uniforms.uInvRes.value.set(invW, invH);
            riverMat.uniforms.uCamNearFar.value.set(near, far);
            const invNear = 1.0 / near;
            riverMat.uniforms.uDepthLin.value.set((1.0 / far) - invNear, invNear);
        },
        resize(newW, newH, newPR = 1) {
            rw = Math.max(2, Math.round(newW * newPR * 0.28));
            rh = Math.max(2, Math.round(newH * newPR * 0.28));
            reflRT.setSize(rw, rh);
            lastReflFrame = -99;
        },
        renderReflection(mainCamera, domeMesh = null, frameIndex = 0) {
            if (mainCamera.position.y <= waterY + 0.02) return;

            // 1. Frustum cull: skip entire reflection render if the Beas River channel is off-screen
            projScreenMatrix.multiplyMatrices(mainCamera.projectionMatrix, mainCamera.matrixWorldInverse);
            frustum.setFromProjectionMatrix(projScreenMatrix);
            if (!frustum.intersectsBox(riverBounds)) return;

            // 2. Motion-adaptive throttle: every 3rd frame while walking/panning, every 6th frame idle
            //    (strong river-wave normal distortion masks 1-frame reflection lag cleanly; saves ~50% refl GPU work!)
            mainCamera.getWorldDirection(tmpFwd);
            const moved = mainCamera.position.distanceToSquared(lastReflPos) > 0.0225 || tmpFwd.dot(lastReflFwd) < 0.999985;
            const minGap = moved ? 3 : 6;
            if (((frameIndex - lastReflFrame) & 1023) < minGap) return;
            lastReflPos.copy(mainCamera.position);
            lastReflFwd.copy(tmpFwd);
            lastReflFrame = frameIndex;

            updateObliqueReflCamera(mainCamera);

            // Refresh skipReflection cache once every 60 reflection frames (zero per-frame scene.traverse)
            if (reflScanCountdown <= 0) {
                cachedSkipRefl.length = 0;
                scene.traverse((o) => {
                    if (o.userData?.skipReflection) cachedSkipRefl.push(o);
                });
                reflScanCountdown = 60;
            } else {
                reflScanCountdown--;
            }
            skippedMeshes.length = 0;
            for (let i = 0; i < cachedSkipRefl.length; i++) {
                const o = cachedSkipRefl[i];
                if (o.visible) {
                    o.visible = false;
                    skippedMeshes.push(o);
                }
            }

            // Center sky dome on reflected camera & sync uCamPos so clouds reflect at true altitude
            if (domeMesh) {
                savedCamPos.copy(domeMesh.position);
                domeMesh.position.copy(reflCam.position);
            }
            savedCamU.copy(cloudUniforms.uCamPos.value);
            cloudUniforms.uCamPos.value.copy(reflCam.position);

            const prevRT = renderer.getRenderTarget();
            const prevTM = renderer.toneMapping;
            const prevAutoClear = renderer.autoClear;
            renderer.toneMapping = THREE.NoToneMapping;
            renderer.autoClear = true;
            renderer.setRenderTarget(reflRT);
            renderer.clear();
            renderer.render(scene, reflCam);

            renderer.setRenderTarget(prevRT);
            renderer.toneMapping = prevTM;
            renderer.autoClear = prevAutoClear;

            cloudUniforms.uCamPos.value.copy(savedCamU);
            if (domeMesh) domeMesh.position.copy(savedCamPos);
            for (let i = 0; i < skippedMeshes.length; i++) skippedMeshes[i].visible = true;
        },
        dispose() {
            reflRT.dispose();
            wakeTex.dispose();
            riverMat.dispose();
        },
    };
}