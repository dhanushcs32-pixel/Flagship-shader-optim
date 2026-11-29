import * as THREE from 'three';

const FULLSCREEN_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

// Mip level 0 (1/2 res): packs clamped HDR color (.rgb) + linear view depth (.a, 0 = sky)
const MIP_FULL_TO_HALF_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D uDepthTex;
uniform sampler2D uPrevColorTex;
uniform vec4 uUnproj;
uniform vec2 uInvFullRes;
varying vec2 vUv;

vec3 clampBounceHDR(vec3 c) {
  c = max(c, vec3(0.0));
  float lum = dot(c, vec3(0.2126, 0.7152, 0.0722));
  return c / (1.0 + lum * 0.42);
}

void main() {
  vec2 h = uInvFullRes * 0.5;
  vec2 offs[4];
  offs[0] = vec2(-h.x, -h.y); offs[1] = vec2( h.x, -h.y);
  offs[2] = vec2(-h.x,  h.y); offs[3] = vec2( h.x,  h.y);
  vec3 colSum = vec3(0.0);
  float zSum = 0.0;
  float cnt = 0.0;
  for (int i = 0; i < 4; i++) {
    vec2 sUv = clamp(vUv + offs[i], vec2(0.001), vec2(0.999));
    float d = texture2D(uDepthTex, sUv).r;
    if (d < 0.99985) {
      float z = 1.0 / max(d * uUnproj.z + uUnproj.w, 1e-7);
      colSum += clampBounceHDR(texture2D(uPrevColorTex, sUv).rgb);
      zSum += z;
      cnt += 1.0;
    }
  }
  if (cnt < 0.5) {
    gl_FragColor = vec4(0.0);
  } else {
    float invC = 1.0 / cnt;
    gl_FragColor = vec4(colSum * invC, zSum * invC);
  }
}
`;

// Mip downsample (1/2 -> 1/4, 1/4 -> 1/8): averages valid non-sky color & linear Z
const MIP_DOWN_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D uSrcMip;
uniform vec2 uInvSrcRes;
varying vec2 vUv;

void main() {
  vec2 h = uInvSrcRes * 0.5;
  vec4 t0 = texture2D(uSrcMip, vUv + vec2(-h.x, -h.y));
  vec4 t1 = texture2D(uSrcMip, vUv + vec2( h.x, -h.y));
  vec4 t2 = texture2D(uSrcMip, vUv + vec2(-h.x,  h.y));
  vec4 t3 = texture2D(uSrcMip, vUv + vec2( h.x,  h.y));
  float w0 = step(0.001, t0.a);
  float w1 = step(0.001, t1.a);
  float w2 = step(0.001, t2.a);
  float w3 = step(0.001, t3.a);
  float wSum = w0 + w1 + w2 + w3;
  if (wSum < 0.5) {
    gl_FragColor = vec4(0.0);
  } else {
    gl_FragColor = (t0 * w0 + t1 * w1 + t2 * w2 + t3 * w3) / wSum;
  }
}
`;

const SHARED_RC_UTILS = /* glsl */ `
precision highp float;

uniform sampler2D uDepthTex;
uniform sampler2D uPrevColorTex;
uniform sampler2D uMipTex;
uniform float uUseMip;
uniform vec4 uUnproj;     // (aspect * tanHalfFov, tanHalfFov, 1/far - 1/near, 1/near)
uniform vec2 uInvFullRes;
uniform float uFrameJitter;
varying vec2 vUv;

const float TAU = 6.28318530718;

float temporalIGN(vec2 p, float frameJitter) {
  float ign = fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
  return fract(ign + frameJitter);
}

vec3 reconstructViewPos(vec2 uv, float rawD) {
  float viewZ = 1.0 / max(rawD * uUnproj.z + uUnproj.w, 1e-7);
  return vec3((uv * 2.0 - 1.0) * uUnproj.xy * viewZ, -viewZ);
}

vec3 reconstructViewPosLinear(vec2 uv, float viewZ) {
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

// Cascade 2 (1/8 res): Zero-trig 8-ray rotation + 1/8 mip pyramid (eliminates 1080p cache thrash + 87.5% trig SFUs!)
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
  float jit = temporalIGN(gl_FragCoord.xy, uFrameJitter);
  float maxWorldDist = mix(14.0, 32.0, smoothstep(6.0, 65.0, viewZ));
  float invMaxW2 = 1.0 / (maxWorldDist * maxWorldDist);

  // Single sin/cos per pixel generates all 8 exact 45-degree rays algebraically!
  float ang0 = jit * (TAU * 0.125);
  vec2 d0 = vec2(cos(ang0), sin(ang0));
  vec2 d1 = vec2(d0.x - d0.y, d0.x + d0.y) * 0.70710678;
  vec2 dirs[8];
  dirs[0] = d0;                  dirs[1] = d1;
  dirs[2] = vec2(-d0.y,  d0.x);  dirs[3] = vec2(-d1.y,  d1.x);
  dirs[4] = -d0;                 dirs[5] = -d1;
  dirs[6] = vec2( d0.y, -d0.x);  dirs[7] = vec2( d1.y, -d1.x);

  vec3 giAcc = vec3(0.0);
  float visAcc = 0.0;
  const int RAYS = 8;
  const int STEPS = 3;

  for (int r = 0; r < RAYS; r++) {
    vec2 dir = dirs[r];
    bool hit = false;
    for (int s = 1; s <= STEPS; s++) {
      float f = (float(s) - 0.35) / float(STEPS);
      float pxOff = mix(20.0, 118.0, f * f);
      vec2 sUv = vUv + dir * pxOff * uInvFullRes;
      if (sUv.x <= 0.004 || sUv.x >= 0.996 || sUv.y <= 0.004 || sUv.y >= 0.996) break;
      vec3 pS;
      vec3 rad;
      if (uUseMip > 0.5) {
        vec4 m = texture2D(uMipTex, sUv);
        if (m.a <= 0.001) continue;
        pS = reconstructViewPosLinear(sUv, m.a);
        rad = m.rgb;
      } else {
        float sD = texture2D(uDepthTex, sUv).r;
        if (sD >= 0.99985) continue;
        pS = reconstructViewPos(sUv, sD);
        rad = clampBounceHDR(texture2D(uPrevColorTex, sUv).rgb);
      }
      vec3 delta = pS - pC;
      float d2 = dot(delta, delta);
      if (d2 < 0.25 || d2 > maxWorldDist * maxWorldDist * 2.2) continue;
      float invD = inversesqrt(d2);
      vec3 dirS = delta * invD;
      float ndl = dot(N, dirS);
      if (ndl > 0.08) {
        float atten = clamp(1.0 - d2 * invMaxW2 * 0.55, 0.0, 1.0);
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

// Cascade 1 (1/4 res): Zero-trig 4-ray rotation + 1/4 mip pyramid, merged with Cascade 2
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
  float jit = temporalIGN(gl_FragCoord.xy + vec2(19.0, 7.0), fract(uFrameJitter + 0.09016994));
  float maxWorldDist = mix(4.2, 9.5, smoothstep(5.0, 55.0, viewZ));
  float invMaxW2 = 1.0 / (maxWorldDist * maxWorldDist);

  float ang0 = jit * (TAU * 0.25);
  vec2 d0 = vec2(cos(ang0), sin(ang0));
  vec2 dirs[4];
  dirs[0] = d0;                 dirs[1] = vec2(-d0.y,  d0.x);
  dirs[2] = -d0;                dirs[3] = vec2( d0.y, -d0.x);

  vec3 giAcc = vec3(0.0);
  float visAcc = 0.0;
  const int RAYS = 4;
  const int STEPS = 3;

  for (int r = 0; r < RAYS; r++) {
    vec2 dir = dirs[r];
    bool hit = false;
    for (int s = 1; s <= STEPS; s++) {
      float f = (float(s) - 0.35) / float(STEPS);
      float pxOff = mix(5.5, 24.0, f * f);
      vec2 sUv = vUv + dir * pxOff * uInvFullRes;
      if (sUv.x <= 0.003 || sUv.x >= 0.997 || sUv.y <= 0.003 || sUv.y >= 0.997) break;
      vec3 pS;
      vec3 rad;
      if (uUseMip > 0.5) {
        vec4 m = texture2D(uMipTex, sUv);
        if (m.a <= 0.001) continue;
        pS = reconstructViewPosLinear(sUv, m.a);
        rad = m.rgb;
      } else {
        float sD = texture2D(uDepthTex, sUv).r;
        if (sD >= 0.99985) continue;
        pS = reconstructViewPos(sUv, sD);
        rad = clampBounceHDR(texture2D(uPrevColorTex, sUv).rgb);
      }
      vec3 delta = pS - pC;
      float d2 = dot(delta, delta);
      if (d2 < 0.015 || d2 > maxWorldDist * maxWorldDist * 2.0) continue;
      float invD = inversesqrt(d2);
      vec3 dirS = delta * invD;
      float ndl = dot(N, dirS);
      if (ndl > 0.10) {
        float atten = clamp(1.0 - d2 * invMaxW2 * 0.60, 0.0, 1.0);
        giAcc += rad * (ndl * atten);
        hit = true;
        break;
      }
    }
    if (!hit) {
      giAcc += upper.rgb;
      visAcc += upper.a;
    }
  }

  vec3 gi = (giAcc / float(RAYS)) * (1.28 * distFade);
  float vis = mix(1.0, visAcc / float(RAYS), distFade * 0.65);
  gl_FragColor = vec4(max(gi, vec3(0.0)), vis);
}
`;

// Cascade 0 (1/2 res): Zero-trig 4-ray rotation + crisp near-field contact AO & crevice bounce, merged with Cascade 1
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
  float jit = temporalIGN(gl_FragCoord.xy + vec2(37.0, 17.0), fract(uFrameJitter + 0.79837388));
  float nearWorldR = mix(1.35, 2.8, smoothstep(6.0, 60.0, viewZ));
  float invR2 = 1.0 / (nearWorldR * nearWorldR);

  float ang0 = jit * (TAU * 0.25);
  vec2 d0 = vec2(cos(ang0), sin(ang0));
  vec2 dirs[4];
  dirs[0] = d0;                 dirs[1] = vec2(-d0.y,  d0.x);
  dirs[2] = -d0;                dirs[3] = vec2( d0.y, -d0.x);

  vec3 giAcc = vec3(0.0);
  float occAcc = 0.0;
  const int RAYS = 4;
  const int STEPS = 3;

  for (int r = 0; r < RAYS; r++) {
    vec2 dir = dirs[r];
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
        vec3 bounceSrc = (uUseMip > 0.5)
          ? texture2D(uMipTex, sUv).rgb
          : clampBounceHDR(texture2D(uPrevColorTex, sUv).rgb);
        rayBounce = bounceSrc * o;
      }
    }
    occAcc += maxOcc;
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

  const makeRT = (rw, rh, filter = THREE.LinearFilter) =>
    new THREE.WebGLRenderTarget(Math.max(2, rw), Math.max(2, rh), {
      type: rtType,
      format: THREE.RGBAFormat,
      minFilter: filter,
      magFilter: filter,
      depthBuffer: false,
      stencilBuffer: false,
    });

  const c2RT = makeRT(fullW >> 3, fullH >> 3); // Cascade 2: 1/8 res (long range)
  const c1RT = makeRT(fullW >> 2, fullH >> 2); // Cascade 1: 1/4 res (mid range)
  const giHalfRT = makeRT(fullW >> 1, fullH >> 1); // Cascade 0: 1/2 res (near + merged)

  // Cache-friendly 1/2 -> 1/4 -> 1/8 linear-depth + clamped-color pyramid (NearestFilter prevents sky/edge depth bleed)
  const mipHalfRT = makeRT(fullW >> 1, fullH >> 1, THREE.NearestFilter);
  const mipQuarterRT = makeRT(fullW >> 2, fullH >> 2, THREE.NearestFilter);
  const mipEighthRT = makeRT(fullW >> 3, fullH >> 3, THREE.NearestFilter);

  const sharedUniforms = {
    uDepthTex: { value: null },
    uPrevColorTex: { value: null },
    uUseMip: { value: hasFloatRT ? 1.0 : 0.0 },
    uUnproj: { value: new THREE.Vector4(1.0, 0.6, (1 / 3200.0) - (1 / 0.1), 1 / 0.1) },
    uInvFullRes: { value: new THREE.Vector2(1 / fullW, 1 / fullH) },
    uFrameJitter: { value: 0.0 },
  };

  const mipFullMat = new THREE.ShaderMaterial({
    vertexShader: FULLSCREEN_VERT,
    fragmentShader: MIP_FULL_TO_HALF_FRAG,
    depthWrite: false,
    depthTest: false,
    uniforms: {
      uDepthTex: sharedUniforms.uDepthTex,
      uPrevColorTex: sharedUniforms.uPrevColorTex,
      uUnproj: sharedUniforms.uUnproj,
      uInvFullRes: sharedUniforms.uInvFullRes,
    },
  });

  const mipDownMat = new THREE.ShaderMaterial({
    vertexShader: FULLSCREEN_VERT,
    fragmentShader: MIP_DOWN_FRAG,
    depthWrite: false,
    depthTest: false,
    uniforms: {
      uSrcMip: { value: mipHalfRT.texture },
      uInvSrcRes: { value: new THREE.Vector2(1 / mipHalfRT.width, 1 / mipHalfRT.height) },
    },
  });

  const c2Mat = new THREE.ShaderMaterial({
    vertexShader: FULLSCREEN_VERT,
    fragmentShader: CASCADE2_FRAG,
    depthWrite: false,
    depthTest: false,
    uniforms: {
      ...sharedUniforms,
      uMipTex: { value: mipEighthRT.texture },
    },
  });

  const c1Mat = new THREE.ShaderMaterial({
    vertexShader: FULLSCREEN_VERT,
    fragmentShader: CASCADE1_FRAG,
    depthWrite: false,
    depthTest: false,
    uniforms: {
      ...sharedUniforms,
      uMipTex: { value: mipQuarterRT.texture },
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
      uMipTex: { value: mipHalfRT.texture },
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
      mipHalfRT.setSize(Math.max(2, fullW >> 1), Math.max(2, fullH >> 1));
      mipQuarterRT.setSize(Math.max(2, fullW >> 2), Math.max(2, fullH >> 2));
      mipEighthRT.setSize(Math.max(2, fullW >> 3), Math.max(2, fullH >> 3));
      sharedUniforms.uInvFullRes.value.set(1 / fullW, 1 / fullH);
    },
    render(camera, depthTex, prevColorTex, frameIndex = 0) {
      const tanHalfFov = Math.tan((camera.fov * Math.PI) / 360);
      const invNear = 1.0 / camera.near;
      sharedUniforms.uDepthTex.value = depthTex;
      sharedUniforms.uPrevColorTex.value = prevColorTex;
      sharedUniforms.uUnproj.value.set(
        tanHalfFov * camera.aspect,
        tanHalfFov,
        (1.0 / camera.far) - invNear,
        invNear
      );
      sharedUniforms.uFrameJitter.value = 0.61803398875 * (frameIndex & 63);

      const prevRT = renderer.getRenderTarget();
      const prevTM = renderer.toneMapping;
      const prevAutoClear = renderer.autoClear;
      renderer.toneMapping = THREE.NoToneMapping;
      renderer.autoClear = true;

      const forceBoth = frameIndex < 2;
      const runC2 = forceBoth || (frameIndex & 1) === 0;
      const runC1 = forceBoth || (frameIndex & 1) === 1;

      // Build matching linear-depth + clamped-color mip pyramid levels (only builds 1/8 when C2 runs!)
      if (hasFloatRT) {
        quadMesh.material = mipFullMat;
        renderer.setRenderTarget(mipHalfRT);
        renderer.render(quadScene, orthoCam);

        mipDownMat.uniforms.uSrcMip.value = mipHalfRT.texture;
        mipDownMat.uniforms.uInvSrcRes.value.set(1 / mipHalfRT.width, 1 / mipHalfRT.height);
        quadMesh.material = mipDownMat;
        renderer.setRenderTarget(mipQuarterRT);
        renderer.render(quadScene, orthoCam);

        if (runC2) {
          mipDownMat.uniforms.uSrcMip.value = mipQuarterRT.texture;
          mipDownMat.uniforms.uInvSrcRes.value.set(1 / mipQuarterRT.width, 1 / mipQuarterRT.height);
          renderer.setRenderTarget(mipEighthRT);
          renderer.render(quadScene, orthoCam);
        }
      }

      if (runC2) {
        quadMesh.material = c2Mat;
        renderer.setRenderTarget(c2RT);
        renderer.render(quadScene, orthoCam);
      }
      if (runC1) {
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
      mipHalfRT.dispose();
      mipQuarterRT.dispose();
      mipEighthRT.dispose();
      quadGeo.dispose();
      mipFullMat.dispose();
      mipDownMat.dispose();
      c2Mat.dispose();
      c1Mat.dispose();
      c0Mat.dispose();
    },
  };
}
