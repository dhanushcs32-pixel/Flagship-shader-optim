import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { startHarnessServer } from './serve.mjs';

const OUT_DIR  = path.resolve('shader-opt/gate/out');
const STEPS    = process.env.BENCH_STEPS || '24';
const OCTAVES  = process.env.BENCH_OCTAVES || '5';
const SCALE    = process.env.BENCH_SCALE || '1.0';
const ROUNDS   = Number(process.env.BENCH_ROUNDS || '3');
const FRAMES   = Number(process.env.BENCH_FRAMES || '30');

const reportPath = path.join(OUT_DIR, 'report.json');
if (!fs.existsSync(reportPath)) {
  console.error('Missing shader-opt/gate/out/report.json — run ssim_check.py first');
  process.exit(1);
}
const report = JSON.parse(fs.readFileSync(reportPath, 'utf8'));
const passing = Object.entries(report.variants || {})
  .filter(([, v]) => v.pass)
  .map(([k]) => k);
const targets = ['control', ...passing];

const buckets = Object.fromEntries(targets.map((n) => [n, []]));

const { baseUrl, close } = await startHarnessServer();
// Headful Chromium so the benchmark executes on your real GPU (not SwiftShader).
const browser = await chromium.launch({ headless: false });
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  page.on('pageerror', (err) => console.error('[PAGE ERROR]', err.message));
  page.on('console', (msg) => {
    if (msg.type() === 'error') console.error('[CONSOLE ERROR]', msg.text());
  });
  page.on('response', (res) => {
    if (res.status() >= 400) console.error(`[HTTP ${res.status()}]`, res.url());
  });

  for (let round = 0; round < ROUNDS; round++) {
    const order = round % 2 === 0 ? targets : [...targets].reverse();
    for (const name of order) {
      const url = `${baseUrl}?variant=${encodeURIComponent(name)}&mode=bench&steps=${STEPS}&octaves=${OCTAVES}&scale=${SCALE}&frames=${FRAMES}&warmup=10`;
      await page.goto(url, { waitUntil: 'networkidle' });
      await page.waitForFunction(() => window.__FRAME_READY__ === true, null, { timeout: 120000 });
      const res = await page.evaluate(() => window.__BENCH_RESULT__ || { variant: name, error: window.__SHADER_ERROR__ });
      if (res) buckets[name].push(res);
    }
  }
} finally {
  await browser.close();
  await close();
}

const pickMedian = (arr) => {
  const nums = arr.filter((n) => typeof n === 'number').sort((a, b) => a - b);
  return nums.length ? nums[Math.floor(nums.length / 2)] : null;
};

const results = targets.map((name) => {
  const runs = buckets[name];
  return {
    variant: name,
    compileMs: runs[0]?.compileMs ?? null,
    medianMs: pickMedian(runs.map((r) => r.medianMs)),
    p95Ms: pickMedian(runs.map((r) => r.p95Ms)),
    rounds: runs.length,
    gpu: runs[0]?.gpu ?? { renderer: 'unknown', tier: 'unknown' },
  };
});

const ctrl = results.find((r) => r.variant === 'control');
for (const r of results) {
  if (ctrl?.medianMs && r.medianMs) {
    r.speedup = Number((ctrl.medianMs / r.medianMs).toFixed(2));
    r.speedupPct = Number((((ctrl.medianMs - r.medianMs) / ctrl.medianMs) * 100).toFixed(1));
  }
}

fs.writeFileSync(path.join(OUT_DIR, 'bench.json'), JSON.stringify(results, null, 2));
console.log(JSON.stringify(results, null, 2));
