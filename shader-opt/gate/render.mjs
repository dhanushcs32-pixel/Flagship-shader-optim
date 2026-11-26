import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { startHarnessServer } from './serve.mjs';

const SHADERS_DIR = path.resolve('shader-opt/shaders');
const OUT_DIR     = path.resolve('shader-opt/gate/out');
const FIXED_TIME  = process.env.FIXED_TIME || '2.5';

fs.mkdirSync(OUT_DIR, { recursive: true });
for (const f of fs.readdirSync(OUT_DIR)) {
  if (f.endsWith('.png')) fs.unlinkSync(path.join(OUT_DIR, f));
}

const variants = fs.readdirSync(SHADERS_DIR)
  .filter((f) => f.endsWith('.glsl'))
  .map((f) => f.replace(/\.glsl$/, ''))
  .sort((a, b) => (a === 'control' ? -1 : b === 'control' ? 1 : a.localeCompare(b)));

if (!variants.includes('control')) {
  console.error('Missing shader-opt/shaders/control.glsl');
  process.exit(1);
}

const { baseUrl, close } = await startHarnessServer();
const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 640, height: 360 } });
  const errors = {};

  for (const name of variants) {
    const url = `${baseUrl}?variant=${encodeURIComponent(name)}&mode=gate&t=${FIXED_TIME}&steps=16&octaves=5&scale=1`;
    await page.goto(url, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => window.__FRAME_READY__ === true, null, { timeout: 30000 });

    const err = await page.evaluate(() => window.__SHADER_ERROR__ || null);
    if (err) {
      errors[name] = err;
      console.error(`[FAIL compile] ${name}: ${err}`);
      continue;
    }
    const outPng = path.join(OUT_DIR, `${name}.png`);
    await page.locator('#gl-canvas').screenshot({ path: outPng });
    console.log(`[RENDERED] ${name} -> ${path.relative(process.cwd(), outPng)}`);
  }

  fs.writeFileSync(path.join(OUT_DIR, 'compile_errors.json'), JSON.stringify(errors, null, 2));
} finally {
  await browser.close();
  await close();
}
