import * as THREE from 'three';

function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
        a |= 0;
        a = (a + 0x6D2B79F5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

const MOTES_VERT = /* glsl */ `
uniform float uTime;
uniform vec2  uWindDir;
attribute vec4 aMoteData; // xyz = basePos, w = seed
varying vec2  vUv;
varying vec3  vWorldPos;
varying float vSeed;
varying float vPulse;

void main() {
  vUv = uv;
  float seed = aMoteData.w;
  float driftT = uTime * (0.28 + fract(seed * 7.3) * 0.22);

  // Lazy swirling Himalayan air current along the boardwalk & river corridor
  vec3 center = aMoteData.xyz;
  center.x += sin(driftT * 1.1 + seed * 6.2831) * 1.45 + sin(uTime * 0.25 + seed * 19.0) * 0.65;
  center.y += sin(driftT * 0.85 + seed * 11.4) * 0.72;
  center.z += cos(driftT * 0.95 + seed * 9.1) * 1.65 - uWindDir.y * 8.0 * sin(uTime * 0.18 + seed * 4.0);

  vec3 camRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
  vec3 camUp    = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
  float size = 0.028 + fract(seed * 13.7) * 0.036;
  vec3 wp = center + camRight * (position.x * size) + camUp * (position.y * size);

  vWorldPos = wp;
  vSeed = seed;
  vPulse = 0.45 + 0.55 * sin(uTime * (1.8 + fract(seed * 5.9) * 2.4) + seed * 31.4);
  gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
}
`;

const MOTES_FRAG = /* glsl */ `
precision highp float;
uniform vec3  uSunDir;
uniform vec3  uSunColor;
uniform float uSunsetFactor;
uniform float uNightFactor;
uniform sampler2D uValleyShadowTex;
uniform vec4  uValleyShadowBounds;
uniform float uValleyShadowEnabled;
varying vec2  vUv;
varying vec3  vWorldPos;
varying float vSeed;
varying float vPulse;

vec3 srgbToLin(vec3 c) {
  return pow(max(c, vec3(0.0)), vec3(2.2));
}

void main() {
  vec2 q = vUv * 2.0 - 1.0;
  float r2 = dot(q, q);
  if (r2 >= 1.0) discard;
  float soft = (1.0 - r2);
  soft *= soft;

  vec3 V = normalize(cameraPosition - vWorldPos);
  vec3 sun = normalize(uSunDir);
  float dist = length(cameraPosition - vWorldPos);
  float distFade = smoothstep(0.6, 2.2, dist) * (1.0 - smoothstep(22.0, 42.0, dist));

  float mtnVis = 1.0;
  if (uValleyShadowEnabled > 0.5) {
    vec2 vUvShad = (vWorldPos.xz - uValleyShadowBounds.xy) * uValleyShadowBounds.zw;
    if (vUvShad.x >= 0.0 && vUvShad.x <= 1.0 && vUvShad.y >= 0.0 && vUvShad.y <= 1.0) {
      mtnVis = texture2D(uValleyShadowTex, vUvShad).r;
    }
  }

  // Daytime/sunset: delicate backlit sunlit pollen/dust motes catching Mie forward glow
  float sunUp = smoothstep(-0.04, 0.08, sun.y) * (1.0 - uNightFactor * 0.95);
  float fwdMie = 0.25 + 1.85 * pow(max(dot(V, -sun), 0.0), 3.2);
  vec3 dayCol = srgbToLin(mix(vec3(1.0, 0.96, 0.84), uSunColor, 0.65)) * fwdMie * (1.1 + 1.4 * uSunsetFactor);
  float dayAlpha = soft * (0.28 + 0.52 * vPulse) * sunUp * mtnVis * distFade * (0.45 + 0.35 * uSunsetFactor);

  // Nighttime: warm flickering Himalayan riverside fireflies (selective ~35% of particles)
  float isFirefly = step(0.65, fract(vSeed * 19.37));
  float p2 = vPulse * vPulse;
  float blink = (p2 * p2) * isFirefly * smoothstep(0.45, 0.88, uNightFactor);
  vec3 nightCol = vec3(3.4, 2.8, 0.55) * blink;
  float nightAlpha = soft * blink * distFade * 0.95;

  vec3 col = dayCol * (1.0 - uNightFactor * 0.9) + nightCol;
  float alpha = clamp(max(dayAlpha, nightAlpha), 0.0, 0.92);
  if (alpha < 0.008) discard;
  gl_FragColor = vec4(col, alpha);
}
`;

export function createValleyLife(scene, cloudUniforms, valleyShadowUniforms) {
    const count = 160;
    const rand = mulberry32(71829);
    const baseGeo = new THREE.PlaneGeometry(1, 1);
    const instGeo = new THREE.InstancedBufferGeometry();
    instGeo.index = baseGeo.index;
    instGeo.attributes.position = baseGeo.attributes.position;
    instGeo.attributes.uv = baseGeo.attributes.uv;

    const moteData = new Float32Array(count * 4);
    for (let i = 0; i < count; i++) {
        const z = -20.0 + rand() * 62.0; // full boardwalk + leafy trail corridor
        const cx = 0.54 * Math.sin(Math.max(-24, Math.min(34, z)) * 0.145)
            + 0.26 * Math.cos(Math.max(-24, Math.min(34, z)) * 0.08 - 0.45);
        const x = cx + (rand() * 2.0 - 1.0) * 6.5;
        const y = 1.6 + Math.pow(rand(), 1.2) * 7.5;
        moteData[i * 4] = x;
        moteData[i * 4 + 1] = y;
        moteData[i * 4 + 2] = z;
        moteData[i * 4 + 3] = rand();
    }
    instGeo.setAttribute('aMoteData', new THREE.InstancedBufferAttribute(moteData, 4));
    instGeo.instanceCount = count;

    const mat = new THREE.ShaderMaterial({
        vertexShader: MOTES_VERT,
        fragmentShader: MOTES_FRAG,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        depthTest: true,
        uniforms: {
            uTime: cloudUniforms.uTime,
            uWindDir: cloudUniforms.uWindDir,
            uSunDir: cloudUniforms.uSunDir,
            uSunColor: cloudUniforms.uSunColor,
            uSunsetFactor: cloudUniforms.uSunsetFactor,
            uNightFactor: cloudUniforms.uNightFactor,
            uValleyShadowTex: valleyShadowUniforms.uValleyShadowTex,
            uValleyShadowBounds: valleyShadowUniforms.uValleyShadowBounds,
            uValleyShadowEnabled: valleyShadowUniforms.uValleyShadowEnabled,
        },
    });

    const mesh = new THREE.Mesh(instGeo, mat);
    mesh.frustumCulled = false;
    mesh.renderOrder = 6;
    mesh.layers.set(1); // Rendered cleanly in Layer 1 depth-tested behind boardwalk/trunks
    mesh.userData.skipClay = true;
    mesh.userData.skipReflection = true;
    scene.add(mesh);

    const baseWind = new THREE.Vector2();
    let lastWindLen = -1;

    return {
        mesh,
        // Gentle rolling Himalayan valley breeze gusts (multiplies wind smoothly without drifting base speed)
        applyGust(elapsedSec, windVec, baseAngle = null, baseSpeed = null) {
            if (!windVec) return;
            if (Number.isFinite(baseAngle) && Number.isFinite(baseSpeed)) {
                baseWind.set(Math.cos(baseAngle) * baseSpeed, Math.sin(baseAngle) * baseSpeed);
            } else if (lastWindLen < 0) {
                baseWind.copy(windVec);
                lastWindLen = baseWind.length();
            }
            const gust = 1.0 + 0.24 * Math.sin(elapsedSec * 0.42) + 0.14 * Math.sin(elapsedSec * 1.07 + 1.3);
            const veer = 0.08 * Math.sin(elapsedSec * 0.27);
            const cs = Math.cos(veer), sn = Math.sin(veer);
            windVec.set(
                (baseWind.x * cs - baseWind.y * sn) * gust,
                (baseWind.x * sn + baseWind.y * cs) * gust
            );
        },
        dispose() {
            baseGeo.dispose();
            instGeo.dispose();
            mat.dispose();
        },
    };
}