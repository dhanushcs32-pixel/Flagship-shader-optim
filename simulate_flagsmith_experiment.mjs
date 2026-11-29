// simulate_flagsmith_experiment.mjs
import { createFlagsmithInstance } from '@flagsmith/flagsmith';

const ENV_KEY = process.env.FLAGSMITH_ENV_KEY || 'SGirX3EjXoe29K8SDcMw7R';
const VISITOR_COUNT = Number(process.env.VISITORS || 40);

const counts = {};

for (let i = 1; i <= VISITOR_COUNT; i++) {
    const identity = `sim_visitor_${Date.now()}_${i}`;
    const fs = createFlagsmithInstance();

    await fs.init({
        environmentID: ENV_KEY,
        identity,
        fetch: globalThis.fetch,
        enableAnalytics: true,
        enableEvents: true,
    });

    // 1. Evaluate experiment flag -> emits $flag_exposure automatically
    const exp = typeof fs.getExperimentFlag === 'function'
        ? fs.getExperimentFlag('valley_render_experience')
        : null;
    const variant = exp?.variant ?? exp?.value ?? fs.getValue('valley_render_experience') ?? 'unknown';
    counts[variant] = (counts[variant] || 0) + 1;

    // 2. Simulate realistic engagement + FPS guardrail per variant
    const isUltra = variant !== 'Control' && variant !== 'midday_classic';
    const engageProb = isUltra ? 0.72 : 0.45;
    const tourProb = isUltra ? 0.48 : 0.25;
    const fps = isUltra
        ? Number((54 + Math.random() * 6).toFixed(1))
        : Number((58 + Math.random() * 4).toFixed(1));

    fs.trackEvent('render_fps_sample', { value: fps });
    if (Math.random() < engageProb) fs.trackEvent('showcase_engaged');
    if (Math.random() < tourProb) fs.trackEvent('inspector_or_tour_used');

    await fs.flushEvents();
    process.stdout.write(`\r[${i}/${VISITOR_COUNT}] ${identity} -> ${variant} (${fps} FPS)`);
}

console.log('\nDone. Variant distribution:', counts);