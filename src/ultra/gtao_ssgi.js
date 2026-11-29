import * as THREE from 'three';

const FULLSCREEN_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

const SHARED_RC_UTILS = /* glsl */ `
precision highp float;

uniform sampler2D uDepthTex;
uniform sampler2D uPrevColorTex;
uniform vec4 uUnproj;     // (aspect * tanHalfFov, tanHalfFov, near * far, far - near)
uniform float uCamFar;
uniform vec2 uInvFullRes;
uniform float uFrameIndex;
varying vec2 vUv;

const float TAU = 6.28318530718;

float temporalIGN(vec2 p, float frameIdx) {
  float ign = fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
  return fract(ign + 0.61803398875 * mod(frameIdx, 64.0));
}

vec3 reconstructViewPos(vec2 uv, float rawD) {
  float viewZ = uUnproj.z / max(uCamFar - rawD * uUnproj.w, 1e-4);
  return vec3((uv * 2.0 - 1.0) * uUnproj.xy * viewZ, -viewZ);
}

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

vec3 clampBounceHDR(vec3 c) {
  c = max(c, vec3(0.0));
  float lum = dot(c, vec3(0.2126, 0.7152, 0.0722));
  return c / (1.0 + lum * 0.42);
}
`;

// Cascade 2 (1/8 res): Long-range 360-deg canyon, river-to-bank & sunlit-wall bounce (18..115 px)
const CASCADE2_FRAG = /* glsl */ `
${SHARED_RC_UTILS}

void main() {
  float rawD = texture2D(uDepthTex, vUv).r;
  if (rawD >= 0.99985) {
    gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0);
    return;
  }
  vec3 pC = reconstructViewPos(vUv, rawD);
  float viewZ = -pC.z;
  float distFade = 1.0 - smoothstep(110.0, 240.0, viewZ);
  if (distFade <= 0.005) {
    gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0);
    return;
  }

  vec3 N = reconstructViewNormal(vUv, pC);
  float jit = temporalIGN(gl_FragCoord.xy, uFrameIndex);
  float maxWorldDist = mix(14.0, 32.0, smoothstep(6.0, 65.0, viewZ));
  float invMaxW2 = 1.0 / (maxWorldDist * maxWorldDist);

  vec3 giAcc = vec3(0.0);
  float visAcc = 0.0;
  const int RAYS = 8;
  const int STEPS = 3;

  for (int r = 0; r < RAYS; r++) {
    float ang = (float(r) + jit) * (TAU / float(RAYS));
    vec2 dir = vec2(cos(ang), sin(ang));
    bool hit = false;
    for (int s = 1; s <= STEPS; s++) {
      float f = (float(s) - 0.35) / float(STEPS);
      float pxOff = mix(20.0, 118.0, f * f);
      vec2 sUv = vUv + dir * pxOff * uInvFullRes;
      if (sUv.x <= 0.004 || sUv.x >= 0.996 || sUv.y <= 0.004 || sUv.y >= 0.996) break;
      float sD = texture2D(uDepthTex, sUv).r;
      if (sD >= 0.99985) continue;
      vec3 pS = reconstructViewPos(sUv, sD);
      vec3 delta = pS - pC;
      float d2 = dot(delta, delta);
      if (d2 < 0.25 || d2 > maxWorldDist * maxWorldDist * 2.2) continue;
      float invD = inversesqrt(d2);
      vec3 dirS = delta * invD;
      float ndl = dot(N, dirS);
      if (ndl > 0.08) {
        float atten = clamp(1.0 - d2 * invMaxW2 * 0.55, 0.0, 1.0);
        vec3 rad = clampBounceHDR(texture2D(uPrevColorTex, sUv).rgb);
        giAcc += rad * (ndl * atten);
        hit = true;
        break;
      }
    }
    if (!hit) visAcc += 1.0;
  }

  vec3 gi = (giAcc / float(RAYS)) * (1.85 * distFade);
  float vis = mix(1.0, visAcc / float(RAYS), distFade * 0.45);
  gl_FragColor = vec4(max(gi, vec3(0.0)), vis);
}
`;

// Cascade 1 (1/4 res): Mid-range eaves, boardwalk-to-wall & ground-to-trunk bounce (5..24 px), merged with Cascade 2
const CASCADE1_FRAG = /* glsl */ `
${SHARED_RC_UTILS}
uniform sampler2D uUpperCascadeTex;

void main() {
  float rawD = texture2D(uDepthTex, vUv).r;
  if (rawD >= 0.99985) {
    gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0);
    return;
  }
  vec3 pC = reconstructViewPos(vUv, rawD);
  float viewZ = -pC.z;
  float distFade = 1.0 - smoothstep(95.0, 220.0, viewZ);
  if (distFade <= 0.005) {
    gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0);
    return;
  }

  vec3 N = reconstructViewNormal(vUv, pC);
  vec4 upper = texture2D(uUpperCascadeTex, vUv);
  float jit = temporalIGN(gl_FragCoord.xy + vec2(19.0, 7.0), uFrameIndex + 5.0);
  float maxWorldDist = mix(4.2, 9.5, smoothstep(5.0, 55.0, viewZ));
  float invMaxW2 = 1.0 / (maxWorldDist * maxWorldDist);

  vec3 giAcc = vec3(0.0);
  float visAcc = 0.0;
  const int RAYS = 4;
  const int STEPS = 3;

  for (int r = 0; r < RAYS; r++) {
    float ang = (float(r) + jit) * (TAU / float(RAYS));
    vec2 dir = vec2(cos(ang), sin(ang));
    bool hit = false;
    for (int s = 1; s <= STEPS; s++) {
      float f = (float(s) - 0.35) / float(STEPS);
      float pxOff = mix(5.5, 24.0, f * f);
      vec2 sUv = vUv + dir * pxOff * uInvFullRes;
      if (sUv.x <= 0.003 || sUv.x >= 0.997 || sUv.y <= 0.003 || sUv.y >= 0.997) break;
      float sD = texture2D(uDepthTex, sUv).r;
      if (sD >= 0.99985) continue;
      vec3 pS = reconstructViewPos(sUv, sD);
      vec3 delta = pS - pC;
      float d2 = dot(delta, delta);
      if (d2 < 0.015 || d2 > maxWorldDist * maxWorldDist * 2.0) continue;
      float invD = inversesqrt(d2);
      vec3 dirS = delta * invD;
      float ndl = dot(N, dirS);
      if (ndl > 0.10) {
        float atten = clamp(1.0 - d2 * invMaxW2 * 0.60, 0.0, 1.0);
        vec3 rad = clampBounceHDR(texture2D(uPrevColorTex, sUv).rgb);
        giAcc += rad * (ndl * atten);
        hit = true;
        break;
      }
    }
    if (!hit) {
      // Unoccluded mid-range ray seamlessly inherits long-range Cascade 2 radiance
      giAcc += upper.rgb;
      visAcc += upper.a;
    }
  }

  vec3 gi = (giAcc / float(RAYS)) * (1.28 * distFade);
  float vis = mix(1.0, visAcc / float(RAYS), distFade * 0.65);
  gl_FragColor = vec4(max(gi, vec3(0.0)), vis);
}
`;

// Cascade 0 (1/2 res): Crisp near-field contact AO & tight crevice bounce (1.5..6.5 px), merged with Cascade 1
const CASCADE0_FRAG = /* glsl */ `
${SHARED_RC_UTILS}
uniform sampler2D uUpperCascadeTex;

void main() {
  float rawD = texture2D(uDepthTex, vUv).r;
  if (rawD >= 0.99985) {
    gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0);
    return;
  }
  vec3 pC = reconstructViewPos(vUv, rawD);
  float viewZ = -pC.z;
  float distFade = 1.0 - smoothstep(95.0, 220.0, viewZ);
  if (distFade <= 0.005) {
    gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0);
    return;
  }

  vec3 N = reconstructViewNormal(vUv, pC);
  vec4 upper = texture2D(uUpperCascadeTex, vUv);
  float jit = temporalIGN(gl_FragCoord.xy + vec2(37.0, 17.0), uFrameIndex + 11.0);
  float nearWorldR = mix(1.35, 2.8, smoothstep(6.0, 60.0, viewZ));
  float invR2 = 1.0 / (nearWorldR * nearWorldR);

  vec3 giAcc = vec3(0.0);
  float occAcc = 0.0;
  const int RAYS = 4;
  const int STEPS = 3;

  for (int r = 0; r < RAYS; r++) {
    float ang = (float(r) + jit) * (TAU / float(RAYS));
    vec2 dir = vec2(cos(ang), sin(ang));
    float maxOcc = 0.0;
    vec3 rayBounce = vec3(0.0);
    for (int s = 1; s <= STEPS; s++) {
      float f = (float(s) - 0.3) / float(STEPS);
      float pxOff = mix(1.5, 6.8, f * f);
      vec2 sUv = vUv + dir * pxOff * uInvFullRes;
      if (sUv.x <= 0.002 || sUv.x >= 0.998 || sUv.y <= 0.002 || sUv.y >= 0.998) break;
      float sD = texture2D(uDepthTex, sUv).r;
      if (sD >= 0.99985) continue;
      vec3 pS = reconstructViewPos(sUv, sD);
      vec3 delta = pS - pC;
      float d2 = dot(delta, delta);
      if (d2 < 0.0008 || d2 > nearWorldR * nearWorldR * 2.4) continue;
      float invD = inversesqrt(d2);
      vec3 dirS = delta * invD;
      float ndl = max(dot(N, dirS) - 0.08, 0.0);
      float falloff = clamp(1.0 - d2 * invR2 * 0.65, 0.0, 1.0);
      float o = ndl * falloff;
      if (o > maxOcc) {
        maxOcc = o;
        rayBounce = clampBounceHDR(texture2D(uPrevColorTex, sUv).rgb) * o;
      }
    }
    occAcc += maxOcc;
    // Blend near hit bounce with unoccluded Cascade 1+2 multi-scale radiance
    giAcc += mix(upper.rgb, rayBounce, clamp(maxOcc * 1.15, 0.0, 0.85));
  }

  float nearAO = clamp(1.0 - (occAcc / float(RAYS)) * 1.18, 0.0, 1.0);
  float finalAO = mix(1.0, nearAO * mix(0.65, 1.0, upper.a), distFade);
  vec3 finalGI = (giAcc / float(RAYS)) * (1.18 * distFade);
  gl_FragColor = vec4(max(finalGI, vec3(0.0)), clamp(finalAO, 0.0, 1.0));
}
`;

export function createGTAOSSGISystem(renderer, width, height, pixelRatio = 1) {
  const gl = renderer.getContext();
  const hasFloatRT = renderer.capabilities.isWebGL2 && Boolean(gl.getExtension('EXT_color_buffer_float'));
  const rtType = hasFloatRT ? THREE.HalfFloatType : THREE.UnsignedByteType;

  let fullW = Math.max(2, Math.round(width * pixelRatio));
  let fullH = Math.max(2, Math.round(height * pixelRatio));

  const makeRT = (rw, rh) =>
    new THREE.WebGLRenderTarget(Math.max(2, rw), Math.max(2, rh), {
      type: rtType,
      format: THREE.RGBAFormat,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: false,
      stencilBuffer: false,
    });

  const c2RT = makeRT(fullW >> 3, fullH >> 3); // Cascade 2: 1/8 res (long range)
  const c1RT = makeRT(fullW >> 2, fullH >> 2); // Cascade 1: 1/4 res (mid range)
  const giHalfRT = makeRT(fullW >> 1, fullH >> 1); // Cascade 0: 1/2 res (near + merged)

  const sharedUniforms = {
    uDepthTex: { value: null },
    uPrevColorTex: { value: null },
    uUnproj: { value: new THREE.Vector4(1.0, 0.6, 320.0, 3199.9) },
    uCamFar: { value: 3200.0 },
    uInvFullRes: { value: new THREE.Vector2(1 / fullW, 1 / fullH) },
    uFrameIndex: { value: 0.0 },
  };

  const c2Mat = new THREE.ShaderMaterial({
    vertexShader: FULLSCREEN_VERT,
    fragmentShader: CASCADE2_FRAG,
    depthWrite: false,
    depthTest: false,
    uniforms: { ...sharedUniforms },
  });

  const c1Mat = new THREE.ShaderMaterial({
    vertexShader: FULLSCREEN_VERT,
    fragmentShader: CASCADE1_FRAG,
    depthWrite: false,
    depthTest: false,
    uniforms: {
      ...sharedUniforms,
      uUpperCascadeTex: { value: c2RT.texture },
    },
  });

  const c0Mat = new THREE.ShaderMaterial({
    vertexShader: FULLSCREEN_VERT,
    fragmentShader: CASCADE0_FRAG,
    depthWrite: false,
    depthTest: false,
    uniforms: {
      ...sharedUniforms,
      uUpperCascadeTex: { value: c1RT.texture },
    },
  });

  const orthoCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const quadGeo = new THREE.PlaneGeometry(2, 2);
  const quadMesh = new THREE.Mesh(quadGeo, c2Mat);
  const quadScene = new THREE.Scene();
  quadScene.add(quadMesh);

  return {
    texture: giHalfRT.texture,
    resize(newW, newH, newPR = 1) {
      fullW = Math.max(2, Math.round(newW * newPR));
      fullH = Math.max(2, Math.round(newH * newPR));
      c2RT.setSize(Math.max(2, fullW >> 3), Math.max(2, fullH >> 3));
      c1RT.setSize(Math.max(2, fullW >> 2), Math.max(2, fullH >> 2));
      giHalfRT.setSize(Math.max(2, fullW >> 1), Math.max(2, fullH >> 1));
      sharedUniforms.uInvFullRes.value.set(1 / fullW, 1 / fullH);
    },
    render(camera, depthTex, prevColorTex, frameIndex = 0) {
      const tanHalfFov = Math.tan((camera.fov * Math.PI) / 360);
      sharedUniforms.uDepthTex.value = depthTex;
      sharedUniforms.uPrevColorTex.value = prevColorTex;
      sharedUniforms.uUnproj.value.set(
        tanHalfFov * camera.aspect,
        tanHalfFov,
        camera.near * camera.far,
        camera.far - camera.near
      );
      sharedUniforms.uCamFar.value = camera.far;
      sharedUniforms.uFrameIndex.value = frameIndex;

      const prevRT = renderer.getRenderTarget();
      const prevTM = renderer.toneMapping;
      const prevAutoClear = renderer.autoClear;
      renderer.toneMapping = THREE.NoToneMapping;
      renderer.autoClear = true;

      // Alternate slow-changing far (1/8) & mid (1/4) Radiance Cascades on even/odd frames (TAA resolves smoothly!)
      const forceBoth = frameIndex < 2;
      if (forceBoth || (frameIndex & 1) === 0) {
        quadMesh.material = c2Mat;
        renderer.setRenderTarget(c2RT);
        renderer.render(quadScene, orthoCam);
      }
      if (forceBoth || (frameIndex & 1) === 1) {
        quadMesh.material = c1Mat;
        renderer.setRenderTarget(c1RT);
        renderer.render(quadScene, orthoCam);
      }

      quadMesh.material = c0Mat;
      renderer.setRenderTarget(giHalfRT);
      renderer.render(quadScene, orthoCam);

      renderer.setRenderTarget(prevRT);
      renderer.toneMapping = prevTM;
      renderer.autoClear = prevAutoClear;
    },
    dispose() {
      c2RT.dispose();
      c1RT.dispose();
      giHalfRT.dispose();
      quadGeo.dispose();
      c2Mat.dispose();
      c1Mat.dispose();
      c0Mat.dispose();
    },
  };
}