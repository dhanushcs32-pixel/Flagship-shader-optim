import * as THREE from 'three';

const FULLSCREEN_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

// Fused 0.5x Horizon-Based GTAO + 1-Bounce Colored SSGI (Jimenez 2016 + Mayaux 2018)
const GTAO_SSGI_FRAG = /* glsl */ `
precision highp float;

uniform sampler2D uDepthTex;
uniform sampler2D uPrevColorTex;
uniform mat4 uInvProj;
uniform vec2 uFullRes;
uniform vec2 uInvFullRes;
uniform float uProjScale; // 0.5 * fullHeight / tan(fov / 2)
uniform float uFrameIndex;
varying vec2 vUv;

const float PI = 3.14159265359;
const float HALF_PI = 1.57079632679;

float temporalIGN(vec2 p, float frameIdx) {
  float ign = fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
  return fract(ign + 0.61803398875 * mod(frameIdx, 64.0));
}

vec3 reconstructViewPos(vec2 uv, float rawD) {
  vec4 ndc = vec4(uv * 2.0 - 1.0, rawD * 2.0 - 1.0, 1.0);
  vec4 vp = uInvProj * ndc;
  return vp.xyz / max(vp.w, 1e-5);
}

// Edge-preserving view-space normal from minimum-slope depth differences (avoids black trunk/railing halos)
vec3 reconstructViewNormal(vec2 uv, vec3 pC) {
  vec2 dx = vec2(uInvFullRes.x, 0.0);
  vec2 dy = vec2(0.0, uInvFullRes.y);

  vec3 pL = reconstructViewPos(uv - dx, texture2D(uDepthTex, uv - dx).r);
  vec3 pR = reconstructViewPos(uv + dx, texture2D(uDepthTex, uv + dx).r);
  vec3 pD = reconstructViewPos(uv - dy, texture2D(uDepthTex, uv - dy).r);
  vec3 pU = reconstructViewPos(uv + dy, texture2D(uDepthTex, uv + dy).r);

  vec3 dX = (abs(pR.z - pC.z) < abs(pC.z - pL.z)) ? (pR - pC) : (pC - pL);
  vec3 dY = (abs(pU.z - pC.z) < abs(pC.z - pD.z)) ? (pU - pC) : (pC - pD);
  vec3 n = cross(dX, dY);
  float len2 = dot(n, n);
  return (len2 > 1e-8) ? (n * inversesqrt(len2)) : vec3(0.0, 0.0, 1.0);
}

// Firefly-safe HDR compression for SSGI color taps
vec3 clampBounceHDR(vec3 c) {
  c = max(c, vec3(0.0));
  float lum = dot(c, vec3(0.2126, 0.7152, 0.0722));
  return c / (1.0 + lum * 0.45);
}

float integrateArc(float h1, float h2, float nAng) {
  float cosN = cos(nAng);
  float sinN = sin(nAng);
  float a1 = -cos(2.0 * h1 - nAng) + cosN + 2.0 * h1 * sinN;
  float a2 = -cos(2.0 * h2 - nAng) + cosN + 2.0 * h2 * sinN;
  return 0.25 * (a1 + a2);
}

void main() {
  float rawD = texture2D(uDepthTex, vUv).r;
  if (rawD >= 0.99985) {
    gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0);
    return;
  }

  vec3 pC = reconstructViewPos(vUv, rawD);
  float viewZ = -pC.z;
  // Distant mountain crevices already receive 8-dir Canyon Sky AO; fade screen-space GTAO past 220m
  float distFade = 1.0 - smoothstep(95.0, 220.0, viewZ);
  if (distFade <= 0.005) {
    gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0);
    return;
  }

  vec3 V = normalize(-pC);
  vec3 N = reconstructViewNormal(vUv, pC);

  // World-space search radius (2.3m grounds boulders, boardwalk planks, trunks & cottage eaves)
  float worldR = mix(2.1, 3.6, smoothstep(8.0, 70.0, viewZ));
  float screenR = clamp((worldR * uProjScale) / max(viewZ, 0.5), 6.0, 88.0);
  float invWorldR2 = 1.0 / (worldR * worldR);

  float n1 = temporalIGN(gl_FragCoord.xy, uFrameIndex);
  float n2 = temporalIGN(gl_FragCoord.xy + vec2(37.0, 17.0), uFrameIndex + 11.0);

  float aoSum = 0.0;
  vec3 giSum = vec3(0.0);

  const int SLICES = 2;
  const int STEPS = 4;

  for (int s = 0; s < SLICES; s++) {
    float phi = (float(s) + n1) * (PI / float(SLICES));
    vec2 dirScreen = vec2(cos(phi), sin(phi));
    vec3 sliceDirV = vec3(dirScreen.x, dirScreen.y, 0.0);

    // Project normal onto slice plane for exact cosine-weighted GTAO hemisphere integral
    vec3 orthoDir = sliceDirV - dot(sliceDirV, V) * V;
    vec3 axis = normalize(cross(sliceDirV, V));
    vec3 projN = N - axis * dot(N, axis);
    float projNLen = length(projN);
    if (projNLen < 1e-4) {
      aoSum += 1.0;
      continue;
    }
    vec3 projNN = projN / projNLen;
    float sgnN = sign(dot(projNN, orthoDir));
    float cosN = clamp(dot(projNN, V), -1.0, 1.0);
    float nAng = sgnN * acos(cosN);

    float hNeg = -HALF_PI;
    float hPos = -HALF_PI;

    for (int side = 0; side < 2; side++) {
      float sideSign = (side == 0) ? -1.0 : 1.0;
      float maxCos = -1.0;

      for (int st = 1; st <= STEPS; st++) {
        float frac = (float(st) - 0.5 + 0.5 * n2) / float(STEPS);
        float pxOff = max(1.5, frac * frac * screenR);
        vec2 sUv = vUv + dirScreen * (sideSign * pxOff) * uInvFullRes;
        if (sUv.x <= 0.002 || sUv.x >= 0.998 || sUv.y <= 0.002 || sUv.y >= 0.998) break;

        float sD = texture2D(uDepthTex, sUv).r;
        if (sD >= 0.99985) continue;

        vec3 pS = reconstructViewPos(sUv, sD);
        vec3 delta = pS - pC;
        float dist2 = dot(delta, delta);
        if (dist2 < 1e-4 || dist2 > worldR * worldR * 3.2) continue;

        float invDist = inversesqrt(dist2);
        vec3 dirS = delta * invDist;
        float horizCos = dot(dirS, V);
        // Smooth distance falloff prevents foreground trunks from casting dark halos onto distant hills
        float falloff = clamp(1.0 - dist2 * invWorldR2 * 0.65, 0.0, 1.0);
        float weightedCos = mix(-1.0, horizCos, falloff);

        if (weightedCos > maxCos) {
          // Sample previous-frame TAA HDR radiance for unoccluded 1-bounce colored SSGI
          float nDotS = max(dot(N, dirS), 0.0);
          if (nDotS > 0.05 && falloff > 0.08) {
            float dHorizon = max(weightedCos - max(maxCos, 0.0), 0.04);
            vec3 bounceCol = clampBounceHDR(texture2D(uPrevColorTex, sUv).rgb);
            giSum += bounceCol * (nDotS * falloff * dHorizon);
          }
          maxCos = weightedCos;
        }
      }

      float hAng = acos(clamp(maxCos, -1.0, 1.0));
      if (side == 0) hNeg = nAng + max(-hAng - nAng, -HALF_PI);
      else           hPos = nAng + min( hAng - nAng,  HALF_PI);
    }

    aoSum += projNLen * integrateArc(hPos, -hNeg, nAng);
  }

  float ao = clamp(aoSum / float(SLICES), 0.0, 1.0);
  ao = mix(1.0, ao, distFade);
  vec3 gi = (giSum / float(SLICES)) * (1.25 * distFade);
  gl_FragColor = vec4(max(gi, vec3(0.0)), ao);
}
`;

export function createGTAOSSGISystem(renderer, width, height, pixelRatio = 1) {
    const gl = renderer.getContext();
    const hasFloatRT = renderer.capabilities.isWebGL2 && Boolean(gl.getExtension('EXT_color_buffer_float'));
    const rtType = hasFloatRT ? THREE.HalfFloatType : THREE.UnsignedByteType;

    let fullW = Math.max(2, Math.round(width * pixelRatio));
    let fullH = Math.max(2, Math.round(height * pixelRatio));
    let halfW = Math.max(2, fullW >> 1);
    let halfH = Math.max(2, fullH >> 1);

    const giHalfRT = new THREE.WebGLRenderTarget(halfW, halfH, {
        type: rtType,
        format: THREE.RGBAFormat,
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
        depthBuffer: false,
        stencilBuffer: false,
    });

    const invProj = new THREE.Matrix4();
    const mat = new THREE.ShaderMaterial({
        vertexShader: FULLSCREEN_VERT,
        fragmentShader: GTAO_SSGI_FRAG,
        depthWrite: false,
        depthTest: false,
        uniforms: {
            uDepthTex: { value: null },
            uPrevColorTex: { value: null },
            uInvProj: { value: invProj },
            uFullRes: { value: new THREE.Vector2(fullW, fullH) },
            uInvFullRes: { value: new THREE.Vector2(1 / fullW, 1 / fullH) },
            uProjScale: { value: 500.0 },
            uFrameIndex: { value: 0.0 },
        },
    });

    const orthoCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const quadGeo = new THREE.PlaneGeometry(2, 2);
    const quadMesh = new THREE.Mesh(quadGeo, mat);
    const quadScene = new THREE.Scene();
    quadScene.add(quadMesh);

    return {
        texture: giHalfRT.texture,
        resize(newW, newH, newPR = 1) {
            fullW = Math.max(2, Math.round(newW * newPR));
            fullH = Math.max(2, Math.round(newH * newPR));
            halfW = Math.max(2, fullW >> 1);
            halfH = Math.max(2, fullH >> 1);
            giHalfRT.setSize(halfW, halfH);
            mat.uniforms.uFullRes.value.set(fullW, fullH);
            mat.uniforms.uInvFullRes.value.set(1 / fullW, 1 / fullH);
        },
        render(camera, depthTex, prevColorTex, frameIndex = 0) {
            invProj.copy(camera.projectionMatrix).invert();
            const tanHalfFov = Math.tan((camera.fov * Math.PI) / 360);
            mat.uniforms.uDepthTex.value = depthTex;
            mat.uniforms.uPrevColorTex.value = prevColorTex;
            mat.uniforms.uProjScale.value = (0.5 * fullH) / Math.max(tanHalfFov, 0.1);
            mat.uniforms.uFrameIndex.value = frameIndex;

            const prevRT = renderer.getRenderTarget();
            const prevTM = renderer.toneMapping;
            const prevAutoClear = renderer.autoClear;
            renderer.toneMapping = THREE.NoToneMapping;
            renderer.autoClear = true;
            renderer.setRenderTarget(giHalfRT);
            renderer.render(quadScene, orthoCam);
            renderer.setRenderTarget(prevRT);
            renderer.toneMapping = prevTM;
            renderer.autoClear = prevAutoClear;
        },
        dispose() {
            giHalfRT.dispose();
            quadGeo.dispose();
            mat.dispose();
        },
    };
}