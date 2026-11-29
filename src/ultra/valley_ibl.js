import * as THREE from 'three';

const ENV_VERT = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = normalize(position);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

// Linear-HDR Kullu Valley & Sky Radiance Dome for PMREM IBL prefiltering
const ENV_FRAG = /* glsl */ `
precision highp float;
uniform vec3 uSunDir;
uniform vec3 uSkyZenith;
uniform vec3 uSkyMid;
uniform vec3 uSkyHorizon;
uniform vec3 uSkyHorizonWarm;
uniform vec3 uSunColor;
uniform vec3 uGroundBounce;
uniform float uSunsetFactor;
uniform float uNightFactor;
varying vec3 vDir;

vec3 srgbToLin(vec3 c) {
  return pow(max(c, vec3(0.0)), vec3(2.2));
}

void main() {
  vec3 rd = normalize(vDir);
  vec3 sun = normalize(uSunDir);

  vec3 zLin  = srgbToLin(uSkyZenith);
  vec3 mLin  = srgbToLin(uSkyMid);
  vec3 hLin  = srgbToLin(uSkyHorizon);
  vec3 hwLin = srgbToLin(uSkyHorizonWarm);
  vec3 sunLin = srgbToLin(uSunColor);
  vec3 bncLin = srgbToLin(uGroundBounce);

  float elev = clamp(rd.y, 0.0, 1.0);
  vec2 rdH = normalize(rd.xz + vec2(1e-5));
  vec2 sunH = normalize(sun.xz + vec2(1e-5));
  float sunHoriz = max(dot(rdH, sunH), 0.0);
  float warmBand = pow(sunHoriz, mix(2.2, 1.35, uSunsetFactor)) * exp(-elev * mix(4.8, 2.5, uSunsetFactor));

  vec3 horiz = mix(hLin, hwLin, clamp(warmBand * (0.45 + 0.55 * uSunsetFactor) + uSunsetFactor * 0.22, 0.0, 1.0));
  vec3 sky = mix(horiz, mLin, smoothstep(0.0, 0.36, elev));
  sky = mix(sky, zLin, smoothstep(0.22, 0.86, elev));
  sky *= mix(1.08, 0.96, uSunsetFactor);

  // Physical solar specular lobe for wet rocks, water & metal roofs
  float sunDot = max(dot(rd, sun), 0.0);
  float sunUp = smoothstep(-0.08, 0.05, sun.y) * (1.0 - uNightFactor * 0.94);
  float sd2 = sunDot * sunDot;
  float sd4 = sd2 * sd2;
  float sd8 = sd4 * sd4;
  float sd16 = sd8 * sd8;
  float sd32 = sd16 * sd16;
  float sd64 = sd32 * sd32;
  sky += sunLin * ((sd8 * sd2) * 0.28 + (sd64 * sd64) * 1.75) * sunUp;

  // Kullu valley mountain rim (elev 0.0..0.18) + glacial river / autumn-leaf lower hemisphere bounce
  float ridgeProfile = 0.16 * (0.65 + 0.35 * sin(atan(rd.z, rd.x) * 2.0 + 0.6));
  float ridgeMask = smoothstep(-0.02, 0.02, rd.y) * (1.0 - smoothstep(ridgeProfile - 0.04, ridgeProfile + 0.04, rd.y));
  vec3 mtnCol = mix(vec3(0.11, 0.10, 0.08), vec3(0.16, 0.12, 0.08), uSunsetFactor) * (1.0 - uNightFactor * 0.90);
  mtnCol = mix(mtnCol, horiz * 0.65, 0.42);
  vec3 upper = mix(sky, mtnCol, ridgeMask * 0.72);

  // Lower hemisphere: glacial Beas turquoise on west (-X) + warm autumn foliage bounce on east (+X)
  float riverSide = smoothstep(0.3, -0.5, rd.x);
  vec3 riverBounce = vec3(0.025, 0.068, 0.082) * (1.0 - uNightFactor * 0.88);
  vec3 leafBounce  = max(bncLin * 0.24, vec3(0.045, 0.032, 0.018)) * (1.0 - uNightFactor * 0.90);
  vec3 lower = mix(leafBounce, riverBounce, riverSide * 0.65);
  lower = mix(horiz * 0.42, lower, smoothstep(0.0, -0.35, rd.y));

  vec3 col = mix(lower, upper, smoothstep(-0.03, 0.03, rd.y));
  gl_FragColor = vec4(max(col, vec3(0.0)), 1.0);
}
`;

export function createValleyIBL(renderer, scene, cloudUniforms) {
    const pmrem = new THREE.PMREMGenerator(renderer);
    pmrem.compileCubemapShader();

    const envScene = new THREE.Scene();
    const envMat = new THREE.ShaderMaterial({
        vertexShader: ENV_VERT,
        fragmentShader: ENV_FRAG,
        side: THREE.BackSide,
        depthWrite: false,
        depthTest: false,
        uniforms: {
            uSunDir: cloudUniforms.uSunDir,
            uSkyZenith: cloudUniforms.uSkyZenith,
            uSkyMid: cloudUniforms.uSkyMid,
            uSkyHorizon: cloudUniforms.uSkyHorizon,
            uSkyHorizonWarm: cloudUniforms.uSkyHorizonWarm,
            uSunColor: cloudUniforms.uSunColor,
            uGroundBounce: cloudUniforms.uGroundBounce,
            uSunsetFactor: cloudUniforms.uSunsetFactor,
            uNightFactor: cloudUniforms.uNightFactor,
        },
    });
    const envMesh = new THREE.Mesh(new THREE.SphereGeometry(10, 24, 16), envMat);
    envScene.add(envMesh);

    let currentRT = null;
    const lastSun = new THREE.Vector3(99, 99, 99);
    let lastSf = -1;
    let lastNf = -1;
    let accumSec = 99;

    function bake() {
        const prevTM = renderer.toneMapping;
        const prevRT = renderer.getRenderTarget();
        renderer.toneMapping = THREE.NoToneMapping;
        const nextRT = pmrem.fromScene(envScene, 0.04, 0.1, 100);
        renderer.toneMapping = prevTM;
        renderer.setRenderTarget(prevRT);

        if (currentRT) currentRT.dispose();
        currentRT = nextRT;
        scene.environment = currentRT.texture;
        scene.environmentIntensity = 0.40;
    }

    return {
        update(dt = 0.016, force = false) {
            accumSec += dt;
            const sun = cloudUniforms.uSunDir.value;
            const sf = cloudUniforms.uSunsetFactor.value;
            const nf = cloudUniforms.uNightFactor.value;
            const changed =
                force ||
                lastSun.dot(sun) < 0.9996 ||
                Math.abs(sf - lastSf) > 0.025 ||
                Math.abs(nf - lastNf) > 0.025;
            if (!changed || (!force && accumSec < 0.18)) return false;

            lastSun.copy(sun);
            lastSf = sf;
            lastNf = nf;
            accumSec = 0;
            bake();
            return true;
        },
        dispose() {
            if (currentRT) currentRT.dispose();
            envMesh.geometry.dispose();
            envMat.dispose();
            pmrem.dispose();
        },
    };
}
