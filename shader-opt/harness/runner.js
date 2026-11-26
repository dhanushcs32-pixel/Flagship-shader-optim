import { benchVariant } from './bench.js';

const VERT_SRC = `#version 300 es
uniform vec3 uCamForward;
uniform vec3 uCamRight;
uniform vec3 uCamUp;
uniform float uAspect;
uniform float uTanHalfFov;
out vec3 vRayDir;
void main() {
  vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  vec2 ndc = p * 2.0 - 1.0;
  vRayDir = uCamForward + uCamRight * (ndc.x * uAspect * uTanHalfFov) + uCamUp * (ndc.y * uTanHalfFov);
  gl_Position = vec4(ndc, 0.0, 1.0);
}`;

const params   = new URLSearchParams(window.location.search);
const variant  = params.get('variant') || 'control';
const mode     = params.get('mode') || 'view';
const fixedT   = Number(params.get('t') ?? 2.5);
const steps    = Number(params.get('steps') ?? 8);
const octaves  = Number(params.get('octaves') ?? 4);
const scale    = Math.max(0.25, Math.min(2.0, Number(params.get('scale') ?? 1.0)));
const camX     = Number(params.get('camX') ?? 0);
const camY     = Number(params.get('camY') ?? 45);
const camZ     = Number(params.get('camZ') ?? 0);
const yawDeg   = Number(params.get('yaw') ?? 0);
const pitchDeg = Number(params.get('pitch') ?? 10);
const sunsetOn = Number(params.get('sunset') ?? 0);

const canvas = document.getElementById('gl-canvas');
const hud    = document.getElementById('hud');
if (mode === 'gate') hud.style.display = 'none';

canvas.width  = Math.round(window.innerWidth * scale);
canvas.height = Math.round(window.innerHeight * scale);
canvas.style.width  = `${window.innerWidth}px`;
canvas.style.height = `${window.innerHeight}px`;

const gl = canvas.getContext('webgl2', { preserveDrawingBuffer: mode === 'gate', antialias: false });
if (!gl) throw new Error('WebGL2 unavailable');

function compileShader(type, src) {
  const sh = gl.createShader(type);
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(sh) || 'unknown compile error';
    gl.deleteShader(sh);
    throw new Error(log);
  }
  return sh;
}

function buildProgram(fragSrc) {
  const t0 = performance.now();
  const vs = compileShader(gl.VERTEX_SHADER, VERT_SRC);
  const fs = compileShader(gl.FRAGMENT_SHADER, fragSrc);
  const prog = gl.createProgram();
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(prog) || 'unknown link error';
    gl.deleteProgram(prog);
    throw new Error(log);
  }
  return { prog, compileMs: performance.now() - t0 };
}

function createCloudNoiseGLTexture(gl, size = 256) {
  const hash2 = (ix, iy, period, seed) => {
    const x = ((ix % period) + period) % period;
    const y = ((iy % period) + period) % period;
    let h = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1442695041);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    h = h ^ (h >>> 16);
    return [(h & 0xffff) / 65536, ((h >>> 16) & 0xffff) / 65536];
  };
  const perlin = (u, v, period, seed) => {
    const x = u * period, y = v * period, ix = Math.floor(x), iy = Math.floor(y);
    const fx = x - ix, fy = y - iy;
    const sx = fx * fx * fx * (fx * (fx * 6 - 15) + 10), sy = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
    const dotG = (gx, gy, dx, dy) => {
      const [rx, ry] = hash2(gx, gy, period, seed);
      const ang = rx * Math.PI * 2;
      return Math.cos(ang) * dx + Math.sin(ang) * dy;
    };
    const n00 = dotG(ix, iy, fx, fy), n10 = dotG(ix + 1, iy, fx - 1, fy);
    const n01 = dotG(ix, iy + 1, fx, fy - 1), n11 = dotG(ix + 1, iy + 1, fx - 1, fy - 1);
    const nx0 = n00 + (n10 - n00) * sx, nx1 = n01 + (n11 - n01) * sx;
    return Math.max(0, Math.min(1, (nx0 + (nx1 - nx0) * sy) * 0.72 + 0.5));
  };
  const worley = (u, v, period, seed) => {
    const x = u * period, y = v * period, ix = Math.floor(x), iy = Math.floor(y);
    const fx = x - ix, fy = y - iy;
    let minD2 = 2.0;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const [rx, ry] = hash2(ix + dx, iy + dy, period, seed);
        const px = dx + 0.12 + rx * 0.76 - fx, py = dy + 0.12 + ry * 0.76 - fy;
        const d2 = px * px + py * py;
        if (d2 < minD2) minD2 = d2;
      }
    }
    return Math.max(0, Math.min(1, 1.0 - Math.sqrt(minD2)));
  };
  const remap = (val, lo, hi) => Math.max(0, Math.min(1, (val - lo) / Math.max(hi - lo, 1e-4)));
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const w4 = worley(u, v, 4, 11), w8 = worley(u, v, 8, 23), w16 = worley(u, v, 16, 37), w28 = worley(u, v, 28, 53);
      const p2 = perlin(u, v, 2, 71), p4 = perlin(u, v, 4, 89), p8 = perlin(u, v, 8, 107), p16 = perlin(u, v, 16, 131);
      const pw = remap(p4 * 0.56 + p8 * 0.29 + p16 * 0.15, (1.0 - (w4 * 0.625 + w8 * 0.25 + w16 * 0.125)) * 0.72, 1.0);
      const i = (y * size + x) * 4;
      data[i]     = Math.round((pw * 0.72 + (w4 * 0.625 + w8 * 0.25 + w16 * 0.125) * 0.28) * 255);
      data[i + 1] = Math.round((w8 * 0.55 + w16 * 0.30 + w28 * 0.15) * 255);
      data[i + 2] = Math.round(remap(w8 * 0.28 + w16 * 0.44 + w28 * 0.28, 0.24, 0.88) * 255);
      data[i + 3] = Math.round((p2 * 0.58 + p4 * 0.28 + p8 * 0.14) * 255);
    }
  }
  const tex = gl.createTexture();
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, size, size, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.generateMipmap(gl.TEXTURE_2D);
  return tex;
}

function createCloud3DGLTextures(gl, baseSize = 64, detSize = 32) {
  const GRAD3 = new Int8Array([
    1, 1, 0, -1, 1, 0, 1, -1, 0, -1, -1, 0,
    1, 0, 1, -1, 0, 1, 1, 0, -1, -1, 0, -1,
    0, 1, 1, 0, -1, 1, 0, 1, -1, 0, -1, -1,
  ]);
  const h3 = (x, y, z, s) => {
    let h = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(z, 2147483647) + Math.imul(s, 1442695041);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return (h ^ (h >>> 16)) >>> 0;
  };
  const fillWorley3D = (out, size, period, seed) => {
    const pts = new Float32Array(period * period * period * 3);
    let k = 0;
    for (let z = 0; z < period; z++)
      for (let y = 0; y < period; y++)
        for (let x = 0; x < period; x++) {
          pts[k++] = 0.1 + (h3(x, y, z, seed) / 4294967296) * 0.8;
          pts[k++] = 0.1 + (h3(x, y, z, seed + 97) / 4294967296) * 0.8;
          pts[k++] = 0.1 + (h3(x, y, z, seed + 193) / 4294967296) * 0.8;
        }
    const mask = period - 1, p2 = period * period, invS = period / size;
    let idx = 0;
    for (let z = 0; z < size; z++) {
      const gz = z * invS, iz = gz | 0, fz = gz - iz;
      const zs = [((iz - 1) & mask) * p2, (iz & mask) * p2, ((iz + 1) & mask) * p2];
      for (let y = 0; y < size; y++) {
        const gy = y * invS, iy = gy | 0, fy = gy - iy;
        const ys = [((iy - 1) & mask) * period, (iy & mask) * period, ((iy + 1) & mask) * period];
        for (let x = 0; x < size; x++) {
          const gx = x * invS, ix = gx | 0, fx = gx - ix;
          const xm1 = (ix - 1) & mask, x0 = ix & mask, xp1 = (ix + 1) & mask;
          let minD2 = 3.0;
          for (let dz = -1; dz <= 1; dz++) {
            const zOff = zs[dz + 1], dzB = dz - fz;
            for (let dy = -1; dy <= 1; dy++) {
              const zyOff = zOff + ys[dy + 1], dyB = dy - fy;
              let c = (zyOff + xm1) * 3, dx = -1 - fx + pts[c], ddy = dyB + pts[c + 1], ddz = dzB + pts[c + 2];
              let d2 = dx * dx + ddy * ddy + ddz * ddz; if (d2 < minD2) minD2 = d2;
              c = (zyOff + x0) * 3; dx = -fx + pts[c]; ddy = dyB + pts[c + 1]; ddz = dzB + pts[c + 2];
              d2 = dx * dx + ddy * ddy + ddz * ddz; if (d2 < minD2) minD2 = d2;
              c = (zyOff + xp1) * 3; dx = 1 - fx + pts[c]; ddy = dyB + pts[c + 1]; ddz = dzB + pts[c + 2];
              d2 = dx * dx + ddy * ddy + ddz * ddz; if (d2 < minD2) minD2 = d2;
            }
          }
          const r = Math.min(1.0, Math.sqrt(minD2) * 0.94);
          out[idx++] = 1.0 - (0.45 * r + 0.55 * r * r);
        }
      }
    }
    let lo = 1e9, hi = -1e9;
    for (let j = 0; j < out.length; j++) { if (out[j] < lo) lo = out[j]; if (out[j] > hi) hi = out[j]; }
    const inv = 1.0 / Math.max(hi - lo, 1e-4);
    for (let j = 0; j < out.length; j++) out[j] = (out[j] - lo) * inv;
  };
  const perlin3 = (gx, gy, gz, mask, seed) => {
    const ix = Math.floor(gx), iy = Math.floor(gy), iz = Math.floor(gz);
    const fx = gx - ix, fy = gy - iy, fz = gz - iz;
    const u = fx * fx * fx * (fx * (fx * 6 - 15) + 10), v = fy * fy * fy * (fy * (fy * 6 - 15) + 10), w = fz * fz * fz * (fz * (fz * 6 - 15) + 10);
    const x0 = ix & mask, x1 = (ix + 1) & mask, y0 = iy & mask, y1 = (iy + 1) & mask, z0 = iz & mask, z1 = (iz + 1) & mask;
    const gd = (cx, cy, cz, dx, dy, dz) => { const gi = (h3(cx, cy, cz, seed) % 12) * 3; return GRAD3[gi] * dx + GRAD3[gi + 1] * dy + GRAD3[gi + 2] * dz; };
    const nx00 = gd(x0, y0, z0, fx, fy, fz) + (gd(x1, y0, z0, fx - 1, fy, fz) - gd(x0, y0, z0, fx, fy, fz)) * u;
    const nx10 = gd(x0, y1, z0, fx, fy - 1, fz) + (gd(x1, y1, z0, fx - 1, fy - 1, fz) - gd(x0, y1, z0, fx, fy - 1, fz)) * u;
    const nx01 = gd(x0, y0, z1, fx, fy, fz - 1) + (gd(x1, y0, z1, fx - 1, fy, fz - 1) - gd(x0, y0, z1, fx, fy, fz - 1)) * u;
    const nx11 = gd(x0, y1, z1, fx, fy - 1, fz - 1) + (gd(x1, y1, z1, fx - 1, fy - 1, fz - 1) - gd(x0, y1, z1, fx, fy - 1, fz - 1)) * u;
    return Math.max(0, Math.min(1, ((nx00 + (nx10 - nx00) * v) * (1 - w) + (nx01 + (nx11 - nx01) * v) * w) * 0.65 + 0.5));
  };
  const upload3DR8 = (unit, size, r8) => {
    const tex = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_3D, tex);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.R8, size, size, size, 0, gl.RED, gl.UNSIGNED_BYTE, r8);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_T, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_R, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.generateMipmap(gl.TEXTURE_3D);
    return tex;
  };

  const nb = baseSize * baseSize * baseSize;
  const bw4 = new Float32Array(nb), bw8 = new Float32Array(nb), bw16 = new Float32Array(nb);
  fillWorley3D(bw4, baseSize, 4, 17); fillWorley3D(bw8, baseSize, 8, 41); fillWorley3D(bw16, baseSize, 16, 73);
  const baseR8 = new Uint8Array(nb);
  let i = 0;
  for (let z = 0; z < baseSize; z++)
    for (let y = 0; y < baseSize; y++)
      for (let x = 0; x < baseSize; x++) {
        const fx = x / baseSize, fy = y / baseSize, fz = z / baseSize;
        const pRaw = perlin3(fx * 4, fy * 4, fz * 4, 3, 101) * 0.62 + perlin3(fx * 8, fy * 8, fz * 8, 7, 149) * 0.28 + perlin3(fx * 16, fy * 16, fz * 16, 15, 197) * 0.10;
        const p = Math.max(0, Math.min(1, (pRaw - 0.5) * 1.7 + 0.5));
        const wf = bw4[i] * 0.625 + bw8[i] * 0.25 + bw16[i] * 0.125;
        const pw = Math.max(0, Math.min(1, p * 0.36 + wf * 0.64));
        const lo = (1 - wf) * 0.36;
        const bc = Math.max(0, Math.min(1, (pw - lo) / Math.max(1 - lo, 1e-4)));
        baseR8[i] = Math.round(bc * 255);
        i++;
      }
  upload3DR8(1, baseSize, baseR8);

  const nd = detSize * detSize * detSize;
  const dw4 = new Float32Array(nd), dw8 = new Float32Array(nd), dw16 = new Float32Array(nd);
  fillWorley3D(dw4, detSize, 4, 211); fillWorley3D(dw8, detSize, 8, 251); fillWorley3D(dw16, detSize, 16, 293);
  const detR8 = new Uint8Array(nd);
  for (let j = 0; j < nd; j++) {
    detR8[j] = Math.round((dw4[j] * 0.625 + dw8[j] * 0.25 + dw16[j] * 0.125) * 255);
  }
  upload3DR8(2, detSize, detR8);
}

async function main() {
  const res = await fetch(`../shaders/${variant}.glsl?t=${Date.now()}`);
  if (!res.ok) throw new Error(`Failed to fetch shader: ${variant} (${res.status})`);
  let fragSrc = await res.text();
  if (!fragSrc.trimStart().startsWith('#version')) {
    fragSrc = `#version 300 es\n${fragSrc}`;
  }

  const { prog, compileMs } = buildProgram(fragSrc);
  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  gl.useProgram(prog);
  gl.viewport(0, 0, canvas.width, canvas.height);

  const loc = (n) => gl.getUniformLocation(prog, n);
  const yaw = (yawDeg * Math.PI) / 180;
  const pitch = (pitchDeg * Math.PI) / 180;
  const fwd = [Math.cos(pitch) * Math.sin(yaw), Math.sin(pitch), -Math.cos(pitch) * Math.cos(yaw)];
  const right = [Math.cos(yaw), 0, Math.sin(yaw)];
  const up = [
    right[1] * fwd[2] - right[2] * fwd[1],
    right[2] * fwd[0] - right[0] * fwd[2],
    right[0] * fwd[1] - right[1] * fwd[0],
  ];
  const sunLen = Math.hypot(0.55, 0.62, 0.56);

  gl.uniform3fv(loc('uCamForward'), fwd);
  gl.uniform3fv(loc('uCamRight'), right);
  gl.uniform3fv(loc('uCamUp'), up);
  gl.uniform1f(loc('uAspect'), canvas.width / canvas.height);
  gl.uniform1f(loc('uTanHalfFov'), Math.tan((65 * Math.PI) / 360));

  createCloudNoiseGLTexture(gl, 256);
  gl.uniform1i(loc('uCloudNoiseTex'), 0);
  createCloud3DGLTextures(gl, 64, 64);
  gl.uniform1i(loc('uCloudBase3D'), 1);
  gl.uniform1i(loc('uCloudDetail3D'), 2);
  gl.uniform2f(loc('uWindOffset'), 0.0, 0.0);
  gl.uniform4f(loc('uCloudSeed'), 0.17, 0.43, 0.61, 0.29);
  gl.uniform4f(loc('uCloudShape'), 0.85, 0.25, 0.45, 0.38);
  gl.uniform4f(loc('uCloudDynamics'), 1.0, 0.0006, 0.28, 0.075);
  gl.uniform1f(loc('uRayStrength'), 0.85);
  gl.uniform1f(loc('uHazeDensity'), 0.55);

  gl.uniform2f(loc('uWindDir'), 0.028, 0.011);
  gl.uniform1f(loc('uCloudAltLow'), 1350.0);
  gl.uniform1f(loc('uCloudAltHigh'), 2600.0);
  gl.uniform1f(loc('uCloudScale'), 0.00055);
  gl.uniform1f(loc('uCloudCover'), 0.54);
  gl.uniform1f(loc('uCloudShadowStrength'), 0.48);
  gl.uniform1f(loc('uFishbowlShadowStrength'), 0.62);
  gl.uniform1f(loc('uCloudMorphSpeed'), 0.0035);
  gl.uniform4f(loc('uCityMapBounds'), 0, 0, 0, 0);
  gl.uniform1f(loc('uNearRadius'), 2000.0);
  gl.uniform1f(loc('uFarRadius'), 28000.0);
  if (sunsetOn > 0.5) {
    gl.uniform3f(loc('uSkyZenith'), 0.28, 0.18, 0.44);
    gl.uniform3f(loc('uSkyMid'), 0.58, 0.34, 0.52);
    gl.uniform3f(loc('uSkyHorizon'), 0.78, 0.42, 0.50);
    gl.uniform3f(loc('uSkyHorizonWarm'), 0.98, 0.48, 0.54);
    gl.uniform3f(loc('uSunColor'), 1.0, 0.56, 0.42);
    gl.uniform3f(loc('uCloudLit'), 0.98, 0.66, 0.62);
    gl.uniform3f(loc('uCloudUnderlit'), 1.0, 0.72, 0.36);
    gl.uniform3f(loc('uCloudShadow'), 0.26, 0.18, 0.34);
    gl.uniform3f(loc('uCloudRimColor'), 1.0, 0.80, 0.40);
    gl.uniform3f(loc('uGroundBounce'), 0.42, 0.25, 0.28);
    gl.uniform1f(loc('uSunsetFactor'), 0.95);
    gl.uniform1f(loc('uNightFactor'), 0.15);
  } else {
    gl.uniform3f(loc('uSkyZenith'), 0.18, 0.44, 0.78);
    gl.uniform3f(loc('uSkyMid'), 0.40, 0.64, 0.86);
    gl.uniform3f(loc('uSkyHorizon'), 0.53, 0.81, 0.92);
    gl.uniform3f(loc('uSkyHorizonWarm'), 0.72, 0.86, 0.94);
    gl.uniform3f(loc('uSunColor'), 1.0, 0.96, 0.87);
    gl.uniform3f(loc('uCloudLit'), 1.0, 0.99, 0.96);
    gl.uniform3f(loc('uCloudUnderlit'), 0.96, 0.95, 0.93);
    gl.uniform3f(loc('uCloudShadow'), 0.45, 0.53, 0.64);
    gl.uniform3f(loc('uCloudRimColor'), 1.0, 0.97, 0.90);
    gl.uniform3f(loc('uGroundBounce'), 0.56, 0.49, 0.41);
    gl.uniform1f(loc('uSunsetFactor'), 0.0);
    gl.uniform1f(loc('uNightFactor'), 0.0);
  }
  gl.uniform3f(loc('uMoonDir'), -0.42, 0.36, -0.83);

  // Cache per-frame uniform locations outside the benchmark hot loop
  const uResolutionLoc = loc('uResolution');
  const uTimeLoc = loc('uTime');
  const uCamPosLoc = loc('uCamPos');
  const uStepsLoc = loc('uSteps');
  const uOctavesLoc = loc('uOctaves');
  const uSunDirLoc = loc('uSunDir');

  function drawFrame(t) {
    gl.uniform2f(uResolutionLoc, canvas.width, canvas.height);
    gl.uniform1f(uTimeLoc, t);
    gl.uniform3f(uCamPosLoc, camX + (mode === 'view' ? t * 40.0 : 0.0), camY, camZ);
    gl.uniform1i(uStepsLoc, steps);
    gl.uniform1i(uOctavesLoc, octaves);
    if (sunsetOn > 0.5) {
      gl.uniform3f(uSunDirLoc, -0.25, 0.07, -0.965);
    } else {
      gl.uniform3f(uSunDirLoc, 0.55 / sunLen, 0.62 / sunLen, 0.56 / sunLen);
    }
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  if (mode === 'gate') {
    drawFrame(fixedT);
    gl.finish();
    window.__COMPILE_MS__ = compileMs;
    window.__FRAME_READY__ = true;
    return;
  }

  if (mode === 'bench') {
    hud.textContent = `benchmarking ${variant}...`;
    await new Promise((r) => setTimeout(r, 0));
    const frames = Number(params.get('frames') ?? 90);
    const warmup = Number(params.get('warmup') ?? 20);
    const result = await benchVariant(drawFrame, gl, { frames, warmup });
    window.__BENCH_RESULT__ = { variant, compileMs: Number(compileMs.toFixed(2)), ...result };
    hud.textContent = `${variant}: ${result.medianMs ?? 'aborted'} ms`;
    window.__FRAME_READY__ = true;
    return;
  }

  hud.textContent = `variant=${variant} | ${canvas.width}x${canvas.height} | compile=${compileMs.toFixed(1)}ms`;
  const start = performance.now();
  function loop() {
    drawFrame((performance.now() - start) * 0.001);
    requestAnimationFrame(loop);
  }
  loop();
}

main().catch((err) => {
  hud.textContent = `ERROR: ${err.message}`;
  window.__SHADER_ERROR__ = err.message;
  window.__FRAME_READY__ = true;
});
