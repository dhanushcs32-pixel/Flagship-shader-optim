export function detectGPU(gl) {
  const ext = gl.getExtension('WEBGL_debug_renderer_info');
  const renderer = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : 'unknown';
  const lower = renderer.toLowerCase();
  let tier = 'unknown';
  if (/nvidia|geforce|rtx|gtx|radeon rx/.test(lower)) tier = 'discrete';
  else if (/intel|iris|uhd|vega|apple/.test(lower)) tier = 'integrated';
  else if (/adreno|mali|powervr/.test(lower)) tier = 'mobile';
  return { renderer, tier };
}

export async function benchVariant(drawFrame, gl, { frames = 90, warmup = 20, maxFrameMs = 500 } = {}) {
  if (document.hidden) return { skipped: true, reason: 'tab-hidden' };
  const times = [];
  const syncPx = new Uint8Array(4);

  // Drain any pending GPU work before timing begins
  gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, syncPx);

  for (let i = 0; i < frames + warmup; i++) {
    if (document.hidden) return { skipped: true, reason: 'tab-hidden' };
    const t0 = performance.now();
    drawFrame(i * 0.016);
    // 1x1 readPixels forces a true CPU<->GPU pipeline sync on Chromium/ANGLE D3D11
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, syncPx);
    const dt = performance.now() - t0;
    if (dt > maxFrameMs) return { aborted: true, dt: Number(dt.toFixed(2)) };
    if (i >= warmup) times.push(dt);
    if (i % 5 === 0) await new Promise((r) => setTimeout(r, 0));
  }

  times.sort((a, b) => a - b);
  const medianMs = times[Math.floor(times.length / 2)];
  const p95Ms = times[Math.floor(times.length * 0.95)];
  return {
    medianMs: Number(medianMs.toFixed(3)),
    p95Ms: Number(p95Ms.toFixed(3)),
    frames: times.length,
    gpu: detectGPU(gl),
  };
}
