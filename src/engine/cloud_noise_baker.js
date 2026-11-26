function hash2Periodic(ix, iy, period, seed) {
  const x = ((ix % period) + period) % period;
  const y = ((iy % period) + period) % period;
  let h = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h = h ^ (h >>> 16);
  return [(h & 0xffff) / 65536, ((h >>> 16) & 0xffff) / 65536];
}

function buildPerlinGrad2D(period, seed) {
  const grads = new Float32Array(period * period * 2);
  let k = 0;
  for (let y = 0; y < period; y++) {
    for (let x = 0; x < period; x++) {
      const [rx] = hash2Periodic(x, y, period, seed);
      const ang = rx * Math.PI * 2;
      grads[k++] = Math.cos(ang);
      grads[k++] = Math.sin(ang);
    }
  }
  return grads;
}

function perlinPeriodicTable(u, v, period, mask, grads) {
  const x = u * period;
  const y = v * period;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const sx = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
  const sy = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
  const x0 = ix & mask, x1 = (ix + 1) & mask;
  const y0 = (iy & mask) * period, y1 = ((iy + 1) & mask) * period;

  let i = (y0 + x0) * 2; const n00 = grads[i] * fx + grads[i + 1] * fy;
  i = (y0 + x1) * 2;     const n10 = grads[i] * (fx - 1) + grads[i + 1] * fy;
  i = (y1 + x0) * 2;     const n01 = grads[i] * fx + grads[i + 1] * (fy - 1);
  i = (y1 + x1) * 2;     const n11 = grads[i] * (fx - 1) + grads[i + 1] * (fy - 1);
  const nx0 = n00 + (n10 - n00) * sx;
  const nx1 = n01 + (n11 - n01) * sx;
  return Math.max(0, Math.min(1, (nx0 + (nx1 - nx0) * sy) * 0.72 + 0.5));
}

function worleyPeriodic(u, v, period, seed) {
  const x = u * period;
  const y = v * period;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  let minD2 = 2.0;
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const [rx, ry] = hash2Periodic(ix + dx, iy + dy, period, seed);
      const px = dx + 0.12 + rx * 0.76 - fx;
      const py = dy + 0.12 + ry * 0.76 - fy;
      const d2 = px * px + py * py;
      if (d2 < minD2) minD2 = d2;
    }
  }
  return Math.max(0, Math.min(1, 1.0 - Math.sqrt(minD2)));
}

function remap01(val, lo, hi) {
  return Math.max(0, Math.min(1, (val - lo) / Math.max(hi - lo, 1e-4)));
}

/** 2D Seamless Weather + Altocumulus/Cirrus Atlas (256x256 RGBA). */
export function generateCloudNoiseRGBA(size = 256) {
  const g2  = buildPerlinGrad2D(2, 71);
  const g4  = buildPerlinGrad2D(4, 89);
  const g8  = buildPerlinGrad2D(8, 107);
  const g16 = buildPerlinGrad2D(16, 131);
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const w4  = worleyPeriodic(u, v, 4, 11);
      const w8  = worleyPeriodic(u, v, 8, 23);
      const w16 = worleyPeriodic(u, v, 16, 37);
      const w28 = worleyPeriodic(u, v, 28, 53);

      const p2  = perlinPeriodicTable(u, v, 2, 1, g2);
      const p4  = perlinPeriodicTable(u, v, 4, 3, g4);
      const p8  = perlinPeriodicTable(u, v, 8, 7, g8);
      const p16 = perlinPeriodicTable(u, v, 16, 15, g16);

      const perlinBase = p4 * 0.56 + p8 * 0.29 + p16 * 0.15;
      const worleyFbm  = w4 * 0.625 + w8 * 0.25 + w16 * 0.125;
      const pw = remap01(perlinBase, (1.0 - worleyFbm) * 0.72, 1.0);
      const rChan = Math.max(0, Math.min(1, pw * 0.72 + worleyFbm * 0.28));
      const gChan = Math.max(0, Math.min(1, w8 * 0.55 + w16 * 0.30 + w28 * 0.15));
      const bChan = remap01(w8 * 0.28 + w16 * 0.44 + w28 * 0.28, 0.24, 0.88);
      const aChan = Math.max(0, Math.min(1, p2 * 0.58 + p4 * 0.28 + p8 * 0.14));

      const idx = (y * size + x) * 4;
      data[idx]     = Math.round(rChan * 255);
      data[idx + 1] = Math.round(gChan * 255);
      data[idx + 2] = Math.round(bChan * 255);
      data[idx + 3] = Math.round(aChan * 255);
    }
  }
  return data;
}

// ---------------------------------------------------------------------------
// Fast Power-of-Two Periodic 3D Perlin & 3D Worley Generators (Table I)
// ---------------------------------------------------------------------------
const GRAD3 = new Int8Array([
  1, 1, 0, -1, 1, 0, 1, -1, 0, -1, -1, 0,
  1, 0, 1, -1, 0, 1, 1, 0, -1, -1, 0, -1,
  0, 1, 1, 0, -1, 1, 0, 1, -1, 0, -1, -1,
]);

function hash3Int(x, y, z, seed) {
  let h = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(z, 2147483647) + Math.imul(seed, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return (h ^ (h >>> 16)) >>> 0;
}

function buildWorleyGrid3D(period, seed) {
  const n = period * period * period;
  const pts = new Float32Array(n * 3);
  let k = 0;
  for (let z = 0; z < period; z++) {
    for (let y = 0; y < period; y++) {
      for (let x = 0; x < period; x++) {
        const h1 = hash3Int(x, y, z, seed);
        const h2 = hash3Int(x, y, z, seed + 97);
        const h3 = hash3Int(x, y, z, seed + 193);
        pts[k++] = 0.10 + (h1 / 4294967296) * 0.80;
        pts[k++] = 0.10 + (h2 / 4294967296) * 0.80;
        pts[k++] = 0.10 + (h3 / 4294967296) * 0.80;
      }
    }
  }
  return pts;
}

function fillWorleyVolume3D(out, size, period, seed) {
  const pts = buildWorleyGrid3D(period, seed);
  const mask = period - 1;
  const p2 = period * period;
  const invSize = period / size;

  let idx = 0;
  for (let z = 0; z < size; z++) {
    const gz = z * invSize;
    const iz = gz | 0;
    const fz = gz - iz;
    const zm1 = ((iz - 1) & mask) * p2;
    const z0  = (iz & mask) * p2;
    const zp1 = ((iz + 1) & mask) * p2;
    const zSlices = [zm1, z0, zp1];

    for (let y = 0; y < size; y++) {
      const gy = y * invSize;
      const iy = gy | 0;
      const fy = gy - iy;
      const ym1 = ((iy - 1) & mask) * period;
      const y0  = (iy & mask) * period;
      const yp1 = ((iy + 1) & mask) * period;
      const yRows = [ym1, y0, yp1];

      for (let x = 0; x < size; x++) {
        const gx = x * invSize;
        const ix = gx | 0;
        const fx = gx - ix;
        const xm1 = (ix - 1) & mask;
        const x0  = ix & mask;
        const xp1 = (ix + 1) & mask;

        let minD2 = 3.0;
        for (let dz = -1; dz <= 1; dz++) {
          const zOff = zSlices[dz + 1];
          const dzBase = dz - fz;
          for (let dy = -1; dy <= 1; dy++) {
            const zyOff = zOff + yRows[dy + 1];
            const dyBase = dy - fy;

            let c = (zyOff + xm1) * 3;
            let dx = -1 - fx + pts[c], ddy = dyBase + pts[c + 1], ddz = dzBase + pts[c + 2];
            let d2 = dx * dx + ddy * ddy + ddz * ddz;
            if (d2 < minD2) minD2 = d2;

            c = (zyOff + x0) * 3;
            dx = -fx + pts[c]; ddy = dyBase + pts[c + 1]; ddz = dzBase + pts[c + 2];
            d2 = dx * dx + ddy * ddy + ddz * ddz;
            if (d2 < minD2) minD2 = d2;

            c = (zyOff + xp1) * 3;
            dx = 1 - fx + pts[c]; ddy = dyBase + pts[c + 1]; ddz = dzBase + pts[c + 2];
            d2 = dx * dx + ddy * ddy + ddz * ddz;
            if (d2 < minD2) minD2 = d2;
          }
        }
        // Spherical convex dome profile (round cauliflower crowns + crisp concave creases)
        const r = Math.min(1.0, Math.sqrt(minD2) * 0.94);
        const v = 1.0 - (0.45 * r + 0.55 * r * r);
        out[idx++] = v;
      }
    }
  }
  // Contrast-normalize 3D Worley to full [0..1] range so cauliflower lobes stay bold & crisp
  let lo = 1e9, hi = -1e9;
  for (let i = 0; i < out.length; i++) {
    if (out[i] < lo) lo = out[i];
    if (out[i] > hi) hi = out[i];
  }
  const invSpan = 1.0 / Math.max(hi - lo, 1e-4);
  for (let i = 0; i < out.length; i++) {
    out[i] = (out[i] - lo) * invSpan;
  }
}

function buildPerlinGradIdx3D(period, seed) {
  const table = new Uint8Array(period * period * period);
  let k = 0;
  for (let z = 0; z < period; z++) {
    for (let y = 0; y < period; y++) {
      for (let x = 0; x < period; x++) {
        table[k++] = (hash3Int(x, y, z, seed) % 12) * 3;
      }
    }
  }
  return table;
}

function evalPerlin3DTable(gx, gy, gz, period, mask, p2, idxTable) {
  const ix = Math.floor(gx);
  const iy = Math.floor(gy);
  const iz = Math.floor(gz);
  const fx = gx - ix, fy = gy - iy, fz = gz - iz;
  const u = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
  const v = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
  const w = fz * fz * fz * (fz * (fz * 6 - 15) + 10);

  const x0 = ix & mask, x1 = (ix + 1) & mask;
  const y0 = (iy & mask) * period, y1 = ((iy + 1) & mask) * period;
  const z0 = (iz & mask) * p2,     z1 = ((iz + 1) & mask) * p2;

  let gi = idxTable[z0 + y0 + x0]; const n000 = GRAD3[gi] * fx + GRAD3[gi + 1] * fy + GRAD3[gi + 2] * fz;
  gi = idxTable[z0 + y0 + x1];     const n100 = GRAD3[gi] * (fx - 1) + GRAD3[gi + 1] * fy + GRAD3[gi + 2] * fz;
  gi = idxTable[z0 + y1 + x0];     const n010 = GRAD3[gi] * fx + GRAD3[gi + 1] * (fy - 1) + GRAD3[gi + 2] * fz;
  gi = idxTable[z0 + y1 + x1];     const n110 = GRAD3[gi] * (fx - 1) + GRAD3[gi + 1] * (fy - 1) + GRAD3[gi + 2] * fz;
  gi = idxTable[z1 + y0 + x0];     const n001 = GRAD3[gi] * fx + GRAD3[gi + 1] * fy + GRAD3[gi + 2] * (fz - 1);
  gi = idxTable[z1 + y0 + x1];     const n101 = GRAD3[gi] * (fx - 1) + GRAD3[gi + 1] * fy + GRAD3[gi + 2] * (fz - 1);
  gi = idxTable[z1 + y1 + x0];     const n011 = GRAD3[gi] * fx + GRAD3[gi + 1] * (fy - 1) + GRAD3[gi + 2] * (fz - 1);
  gi = idxTable[z1 + y1 + x1];     const n111 = GRAD3[gi] * (fx - 1) + GRAD3[gi + 1] * (fy - 1) + GRAD3[gi + 2] * (fz - 1);

  const nx00 = n000 + (n100 - n000) * u;
  const nx10 = n010 + (n110 - n010) * u;
  const nx01 = n001 + (n101 - n001) * u;
  const nx11 = n011 + (n111 - n011) * u;
  const nxy0 = nx00 + (nx10 - nx00) * v;
  const nxy1 = nx01 + (nx11 - nx01) * v;
  return Math.max(0, Math.min(1, (nxy0 + (nxy1 - nxy0) * w) * 0.65 + 0.5));
}

/**
 * Pre-baked Single-Channel R8 3D Base Cloud Volume (64^3 = 256 KB VRAM — fits in Intel L2 cache).
 * Stores final baseCloud = remap01(pw, (1 - worleyFbm) * 0.42, 1.0) so mipmaps filter density linearly.
 */
export function generateCloudBase3DR8(size = 64) {
  const n = size * size * size;
  const w4  = new Float32Array(n);
  const w8  = new Float32Array(n);
  const w16 = new Float32Array(n);

  fillWorleyVolume3D(w4,  size, 4,  17);
  fillWorleyVolume3D(w8,  size, 8,  41);
  fillWorleyVolume3D(w16, size, 16, 73);

  const pIdx4  = buildPerlinGradIdx3D(4, 101);
  const pIdx8  = buildPerlinGradIdx3D(8, 149);
  const pIdx16 = buildPerlinGradIdx3D(16, 197);

  const data = new Uint8Array(n);
  const invS = 1 / size;
  let idx = 0;
  for (let z = 0; z < size; z++) {
    const fz = z * invS;
    for (let y = 0; y < size; y++) {
      const fy = y * invS;
      for (let x = 0; x < size; x++) {
        const fx = x * invS;
        const pRaw = evalPerlin3DTable(fx * 4,  fy * 4,  fz * 4,  4,  3,  16,  pIdx4)  * 0.62
                   + evalPerlin3DTable(fx * 8,  fy * 8,  fz * 8,  8,  7,  64,  pIdx8)  * 0.28
                   + evalPerlin3DTable(fx * 16, fy * 16, fz * 16, 16, 15, 256, pIdx16) * 0.10;
        const p = Math.max(0, Math.min(1, (pRaw - 0.5) * 1.7 + 0.5));
        const worleyFbm = w4[idx] * 0.625 + w8[idx] * 0.25 + w16[idx] * 0.125;
        // Bold bulbous Worley domes dilated by Perlin for sculpted cumulus congestus
        const pw = Math.max(0, Math.min(1, p * 0.36 + worleyFbm * 0.64));
        const baseCloud = remap01(pw, (1.0 - worleyFbm) * 0.36, 1.0);
        data[idx] = Math.round(baseCloud * 255);
        idx++;
      }
    }
  }
  return data;
}

/**
 * Pre-baked Single-Channel R8 3D Detail Erosion Volume (64^3 = 256 KB VRAM).
 * Stores exact linear 3-octave Worley FBM (commutes identically with hardware trilinear/mipmap filtering).
 */
export function generateCloudDetail3DR8(size = 64) {
  const n = size * size * size;
  const w4  = new Float32Array(n);
  const w8  = new Float32Array(n);
  const w16 = new Float32Array(n);

  fillWorleyVolume3D(w4,  size, 4,  211);
  fillWorleyVolume3D(w8,  size, 8,  251);
  fillWorleyVolume3D(w16, size, 16, 293);

  const data = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const fbm = w4[i] * 0.625 + w8[i] * 0.25 + w16[i] * 0.125;
    data[i] = Math.round(fbm * 255);
  }
  return data;
}

export function createCloudNoiseTexture(THREE, size = 256) {
  const data = generateCloudNoiseRGBA(size);
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export function createCloudBase3DTexture(THREE, size = 64) {
  const data = generateCloudBase3DR8(size);
  const tex = new THREE.Data3DTexture(data, size, size, size);
  tex.format = THREE.RedFormat;
  tex.internalFormat = 'R8';
  tex.type = THREE.UnsignedByteType;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.wrapR = THREE.RepeatWrapping;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.unpackAlignment = 1;
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export function createCloudDetail3DTexture(THREE, size = 64) {
  const data = generateCloudDetail3DR8(size);
  const tex = new THREE.Data3DTexture(data, size, size, size);
  tex.format = THREE.RedFormat;
  tex.internalFormat = 'R8';
  tex.type = THREE.UnsignedByteType;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.wrapR = THREE.RepeatWrapping;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.unpackAlignment = 1;
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}
