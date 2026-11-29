// Live Flagsmith Feature Flags + Experimentation Integration for Himachal Real-Time WebGL2 Engine
// Supports Flagsmith Cloud & Self-Hosted via @flagsmith/flagsmith (12.4.0+ ESM)

const DEFAULT_ENV_KEY = 'SGirX3EjXoe29K8SDcMw7R';
const SDK_CDN = 'https://cdn.jsdelivr.net/npm/@flagsmith/flagsmith@12.5.0/+esm';

function getOrCreateVisitorId() {
    const params = new URLSearchParams(window.location.search);
    const forced = params.get('user');
    if (forced) return forced;
    let id = localStorage.getItem('himachal_flagsmith_uid');
    if (!id) {
        id = `visitor_${Math.random().toString(36).slice(2, 10)}`;
        localStorage.setItem('himachal_flagsmith_uid', id);
    }
    return id;
}

function getEnvKey() {
    const params = new URLSearchParams(window.location.search);
    return params.get('envKey') || window.FLAGSMITH_ENV_KEY || localStorage.getItem('himachal_flagsmith_key') || DEFAULT_ENV_KEY;
}

export async function initFlagsmithExperiments({
    onFlagsChanged,
    getCurrentFps = () => 45,
} = {}) {
    const visitorId = getOrCreateVisitorId();
    const envKey = getEnvKey();
    const hasRealKey = Boolean(envKey && envKey !== 'PASTE_YOUR_FLAGSMITH_CLIENT_KEY_HERE' && envKey.length > 8);

    let sdk = null;
    let connected = false;
    let currentState = {
        variant: 'golden_sdf_ultra',
        enableSdfBoulders: true,
        enableRadianceCascades: true,
        enableHalfResClouds: true,
        source: hasRealKey ? 'connecting' : 'local_fallback',
    };

    const firedOnce = new Set();
    const eventLog = [];

    // Compact Flagsmith Experimentation HUD widget (bottom-right, cleanly hidden in Cinema Mode H)
    let badge = null;
    if (typeof document !== 'undefined') {
        badge = document.createElement('div');
        badge.id = 'flagsmith-hud';
        badge.style.cssText = [
            'position:fixed;right:12px;bottom:68px;z-index:22;width:270px;',
            'background:rgba(12,17,24,0.90);border:1px solid rgba(110,168,254,0.38);',
            'border-radius:10px;padding:9px 11px;font-family:Inter,system-ui,sans-serif;',
            'color:#e8f2fc;font-size:11px;box-shadow:0 6px 20px rgba(0,0,0,0.42);',
        ].join('');
        document.body.appendChild(badge);
    }

    function renderBadge() {
        if (!badge) return;
        const dotCol = connected ? '#4ade80' : '#fbbf24';
        const statusTxt = connected ? 'FLAGSMITH LIVE' : 'LOCAL FALLBACK (add ?envKey=)';
        const vCol = currentState.variant === 'golden_sdf_ultra' ? '#fbbf24' : '#7cd4ff';
        const pill = (label, on) =>
            `<span style="display:inline-block;padding:1px 6px;border-radius:4px;margin:2px 3px 0 0;font-size:10px;` +
            `background:${on ? 'rgba(74,222,128,0.18)' : 'rgba(248,113,113,0.18)'};` +
            `color:${on ? '#86efac' : '#fca5a5'};border:1px solid ${on ? 'rgba(74,222,128,0.4)' : 'rgba(248,113,113,0.4)'};">` +
            `${label}: ${on ? 'ON' : 'OFF'}</span>`;
        const recent = eventLog.slice(-3).map((e) => `<div style="color:#9bb6ce;font-size:10px;">• ${e}</div>`).join('');

        badge.innerHTML =
            `<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:5px;">` +
            `<strong style="font-size:11px;letter-spacing:0.04em;color:#93c5fd;">TOGGLE WARS · FLAGSMITH</strong>` +
            `<span style="font-size:9.5px;color:${dotCol};font-weight:700;">● ${statusTxt}</span>` +
            `</div>` +
            `<div style="font-family:ui-monospace,monospace;font-size:10.5px;margin-bottom:4px;color:#cbd5e1;">` +
            `ID: <span style="color:#f8fafc;">${visitorId}</span><br/>` +
            `Variant: <strong style="color:${vCol};">${currentState.variant}</strong>` +
            `</div>` +
            `<div style="margin-bottom:5px;">` +
            pill('SDF Rocks', currentState.enableSdfBoulders) +
            pill('RC GI', currentState.enableRadianceCascades) +
            pill('0.5x Clouds', currentState.enableHalfResClouds) +
            `</div>` +
            `<div style="border-top:1px solid rgba(255,255,255,0.1);padding-top:4px;">` +
            `<div style="font-size:9.5px;color:#7dd3fc;font-weight:600;margin-bottom:2px;">EXPERIMENT EVENTS</div>` +
            (recent || '<div style="color:#64748b;font-size:10px;">Exploring valley...</div>') +
            `</div>` +
            `<div style="margin-top:6px;display:flex;gap:5px;">` +
            `<button id="fs-new-user" style="flex:1;background:rgba(59,130,246,0.28);color:#e0f2fe;border:1px solid rgba(125,211,252,0.4);border-radius:5px;padding:3px 6px;font-size:10px;cursor:pointer;">New Visitor Split</button>` +
            `<button id="fs-flush" style="background:rgba(34,197,94,0.22);color:#dcfce7;border:1px solid rgba(74,222,128,0.4);border-radius:5px;padding:3px 7px;font-size:10px;cursor:pointer;">Flush</button>` +
            `</div>`;

        badge.querySelector('#fs-new-user')?.addEventListener('click', () => {
            const nextId = `visitor_${Math.random().toString(36).slice(2, 10)}`;
            localStorage.setItem('himachal_flagsmith_uid', nextId);
            const url = new URL(window.location.href);
            url.searchParams.delete('user');
            window.location.href = url.toString();
        });
        badge.querySelector('#fs-flush')?.addEventListener('click', () => flushNow());
    }

    let lastStateSig = '';
    function readFlagsAndApply(force = false) {
        if (sdk && connected) {
            // Evaluates Flagsmith's onboarding flag so the dashboard console unlocks immediately
            sdk.hasFeature('show_demo_button');
            const all = (typeof sdk.getAllFlags === 'function' ? sdk.getAllFlags() : null) || {};
            const flagOrTrue = (name) => (Object.prototype.hasOwnProperty.call(all, name) ? sdk.hasFeature(name) : true);
            const expFlag = typeof sdk.getExperimentFlag === 'function'
                ? sdk.getExperimentFlag('valley_render_experience')
                : null;
            const rawVar = expFlag?.variant ?? expFlag?.value ?? sdk.getValue('valley_render_experience');
            const variant = (rawVar === 'Control' || rawVar === 'midday_classic')
                ? 'midday_classic'
                : 'golden_sdf_ultra';
            currentState = {
                variant,
                enableSdfBoulders: flagOrTrue('enable_sdf_boulders'),
                enableRadianceCascades: flagOrTrue('enable_radiance_cascades'),
                enableHalfResClouds: flagOrTrue('enable_half_res_clouds'),
                source: 'flagsmith_cloud',
            };
        }
        const sig = `${currentState.variant}|${currentState.enableSdfBoulders}|${currentState.enableRadianceCascades}|${currentState.enableHalfResClouds}|${currentState.source}`;
        if (!force && sig === lastStateSig) return;
        lastStateSig = sig;
        onFlagsChanged?.(currentState);
        renderBadge();
    }

    async function trackMetric(eventName, payload = undefined, once = false) {
        if (once && firedOnce.has(eventName)) return;
        if (once) firedOnce.add(eventName);

        const label = payload?.value !== undefined
            ? `${eventName} (${Number(payload.value).toFixed(1)})`
            : eventName;
        eventLog.push(label);
        renderBadge();

        if (sdk && connected && typeof sdk.trackEvent === 'function') {
            try {
                if (payload !== undefined) sdk.trackEvent(eventName, payload);
                else sdk.trackEvent(eventName);
            } catch (err) {
                console.warn(`[Flagsmith] trackEvent(${eventName}) failed:`, err);
            }
        }
    }

    async function flushNow() {
        if (sdk && connected && typeof sdk.flushEvents === 'function') {
            try {
                await sdk.flushEvents();
                eventLog.push('flushed -> warehouse');
                renderBadge();
            } catch (err) {
                console.warn('[Flagsmith] flushEvents failed:', err);
            }
        }
    }

    if (hasRealKey) {
        try {
            const mod = await import(SDK_CDN);
            sdk = mod.default || mod.flagsmith || mod;
            await sdk.init({
                environmentID: envKey,
                identity: visitorId,
                enableAnalytics: true,
                enableEvents: true,
                defaultFlags: {
                    valley_render_experience: { enabled: true, value: 'golden_sdf_ultra' },
                    enable_sdf_boulders: { enabled: true },
                    enable_radiance_cascades: { enabled: true },
                    enable_half_res_clouds: { enabled: true },
                },
                onChange: () => readFlagsAndApply(),
            });
            connected = true;
            // Poll Flagsmith every 4 seconds so flipping flags in the dashboard live-updates the 3D scene!
            if (typeof sdk.startListening === 'function') sdk.startListening(4000);
            readFlagsAndApply();
            console.info(`[Flagsmith] Connected as ${visitorId} -> variant=${currentState.variant}`);
        } catch (err) {
            console.warn('[Flagsmith] Live SDK init failed, running fallback:', err);
            readFlagsAndApply();
        }
    } else {
        readFlagsAndApply();
    }

    // Auto-record FPS guardrail metric after 6s warm-up & engagement after 10s active exploration
    setTimeout(() => {
        const fps = getCurrentFps();
        if (Number.isFinite(fps) && fps > 5) {
            trackMetric('render_fps_sample', { value: Math.round(fps * 10) / 10 }, true);
            flushNow();
        }
    }, 6000);

    setTimeout(() => {
        trackMetric('showcase_engaged', undefined, true);
        flushNow();
    }, 10000);

    window.addEventListener('beforeunload', () => { flushNow(); });

    return {
        getState: () => currentState,
        trackMetric,
        flushNow,
        setHudVisible(visible) {
            if (badge) badge.style.display = visible ? '' : 'none';
        },
    };
}
