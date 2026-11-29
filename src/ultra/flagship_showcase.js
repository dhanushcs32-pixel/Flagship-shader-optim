import * as THREE from 'three';

function clamp01(v) { return Math.max(0, Math.min(1, v)); }
function smooth01(e0, e1, x) {
    const t = clamp01((x - e0) / (e1 - e0));
    return t * t * (3 - 2 * t);
}

// 4-Act Guided Flagship Showcase Spline (64 seconds total, smooth loop)
const TOUR_DURATION = 64.0;
const POS_POINTS = [
    new THREE.Vector3(0.15, 3.05, -15.5),   // Act 1: South Boardwalk entrance
    new THREE.Vector3(0.45, 3.00, -1.5),    // Mid-boardwalk past Himachali cottage & stone wall
    new THREE.Vector3(0.65, 3.10, 14.0),    // Under Kullu prayer flags & poplars
    new THREE.Vector3(-1.40, 2.75, 27.5),   // Act 2: Onto 3D curled leaf trail
    new THREE.Vector3(-6.20, 2.35, 22.0),   // Swoop low across cool gravel shore & SDF boulders
    new THREE.Vector3(-10.8, 2.60, 6.5),    // Low glide right over dark glacial Beas rapids
    new THREE.Vector3(-7.50, 5.20, -12.0),  // Act 3: Rising into Golden V-Notch Sunset
    new THREE.Vector3(-18.0, 12.5, -24.0),  // Valley climb looking straight into the V-Notch sun
    new THREE.Vector3(-34.0, 24.0, -28.0),  // Act 4: Grand Kullu Valley & Nagwain massif reveal
    new THREE.Vector3(-12.0, 11.0, -22.0),  // Graceful return swoop
];

const LOOK_POINTS = [
    new THREE.Vector3(0.40, 2.95, 6.0),
    new THREE.Vector3(3.60, 4.40, 9.0),     // Showcase dry-stone wall & parallax-interior cottage
    new THREE.Vector3(-2.50, 3.30, 32.0),   // Prayer flags + Beas corridor
    new THREE.Vector3(-3.80, 1.35, 36.0),   // 3D curled leaf pile & smooth gravel interlock
    new THREE.Vector3(-8.50, 0.35, 16.0),   // Close-up on 3D SDF-Brick raymarched boulders
    new THREE.Vector3(-28.0, 1.20, 28.0),   // Dark Beas River refraction & far pines
    new THREE.Vector3(-24.0, 6.50, 55.0),   // V-Notch Golden Sunset opening
    new THREE.Vector3(-32.0, 8.00, 95.0),   // Crepuscular rays & Nagwain ridge alpenglow
    new THREE.Vector3(-18.0, 5.50, 32.0),   // Full valley overview (boardwalk + river + massif)
    new THREE.Vector3(0.25, 3.10, 2.0),
];

const CAPTIONS = [
    { t0: 0.00, t1: 0.22, tag: 'ACT I · CORRIDOR REALITY', title: 'Himachal Real-Time — Beas River', desc: '2K Relief-Mapped Dry-Stone Masonry · Ray-Box Parallax Cottage Interiors · Dynamic Wind' },
    { t0: 0.22, t1: 0.44, tag: 'ACT II · ZERO-POLYGON ROCKS', title: '3D SDF-Brick Raymarched Boulders', desc: '12-Tri Boxes · 64³ Local-Space Lipschitz Trace · Infinite Zoom · Exact gl_FragDepth & PCSS Shadows' },
    { t0: 0.44, t1: 0.72, tag: 'ACT III · LIVE VOLUMETRIC RELIGHTING', title: 'V-Notch Golden Sunset', desc: 'Half-Res Depth-Culled 128³ Volumetric Clouds · 32³ Hillaire Valley Froxels · Oblique River Reflections' },
    { t0: 0.72, t1: 1.00, tag: 'ACT IV · iGPU ENGINE ARCHITECTURE', title: '3-Cascade Radiance Cascades GI + AgX HDR', desc: '5,000+ Forest Impostors · 28mm Lens Optics · Running Real-Time on Integrated Graphics' },
];

export function createFlagshipShowcase({ camera, skyController, onSyncTourButton = null, onSyncCinemaButton = null }) {
    const posCurve = new THREE.CatmullRomCurve3(POS_POINTS, true, 'centripetal', 0.5);
    const lookCurve = new THREE.CatmullRomCurve3(LOOK_POINTS, true, 'centripetal', 0.5);

    let tourActive = false;
    let cinemaMode = false;
    let tourTime = 0;
    let savedSkyTime = 0.10;
    let savedAutoCycle = false;
    let savedCycleSpeed = 0.014;

    const tmpPos = new THREE.Vector3();
    const tmpLook = new THREE.Vector3();

    // Minimalist Cinema Letterbox + Captions DOM (pointer-events: none -> zero input blocking)
    let barTop = null, barBot = null, captionEl = null, cinemaHint = null;
    if (typeof document !== 'undefined') {
        const makeBar = (edge) => {
            const d = document.createElement('div');
            d.style.cssText = [
                `position:fixed;left:0;right:0;${edge}:0;height:0;z-index:18;pointer-events:none;`,
                'background:rgba(5,8,12,0.92);transition:height 0.55s cubic-bezier(0.22,1,0.36,1);',
            ].join('');
            document.body.appendChild(d);
            return d;
        };
        barTop = makeBar('top');
        barBot = makeBar('bottom');

        captionEl = document.createElement('div');
        captionEl.style.cssText = [
            'position:fixed;left:28px;bottom:64px;z-index:22;pointer-events:none;max-width:520px;',
            'font-family:Inter,system-ui,sans-serif;color:#f4f8fc;opacity:0;transform:translateY(10px);',
            'transition:opacity 0.45s ease,transform 0.45s ease;',
            'text-shadow:0 2px 14px rgba(0,0,0,0.75);',
        ].join('');
        document.body.appendChild(captionEl);

        cinemaHint = document.createElement('div');
        cinemaHint.style.cssText = [
            'position:fixed;top:14px;right:16px;z-index:24;pointer-events:none;',
            'padding:5px 11px;border-radius:999px;font-family:Inter,system-ui,sans-serif;font-size:11px;',
            'background:rgba(10,14,20,0.68);border:1px solid rgba(255,255,255,0.16);color:#d7e5f2;',
            'opacity:0;transition:opacity 0.35s ease;',
        ].join('');
        document.body.appendChild(cinemaHint);
    }

    let hintTimer = null;
    function flashHint(msg) {
        if (!cinemaHint) return;
        cinemaHint.textContent = msg;
        cinemaHint.style.opacity = '1';
        if (hintTimer) clearTimeout(hintTimer);
        hintTimer = setTimeout(() => { cinemaHint.style.opacity = '0'; }, 2800);
    }

    function applyHudVisibility(hide) {
        if (typeof document === 'undefined') return;
        const hud = document.getElementById('hud-top');
        const camBar = document.getElementById('camera-bar');
        const vis = hide ? 'none' : '';
        if (hud) hud.style.display = vis;
        if (camBar) camBar.style.display = vis;
    }

    let lastCaptionIdx = -1;
    function updateCaption(u) {
        if (!captionEl) return;
        const idx = CAPTIONS.findIndex((c) => u >= c.t0 && u < c.t1);
        const safeIdx = idx >= 0 ? idx : CAPTIONS.length - 1;
        if (safeIdx !== lastCaptionIdx) {
            lastCaptionIdx = safeIdx;
            const c = CAPTIONS[safeIdx];
            captionEl.innerHTML =
                `<div style="font-size:10px;font-weight:700;letter-spacing:0.16em;color:#7cd4ff;margin-bottom:4px;">${c.tag}</div>` +
                `<div style="font-size:21px;font-weight:700;letter-spacing:-0.01em;margin-bottom:3px;">${c.title}</div>` +
                `<div style="font-size:12px;color:#cddae8;line-height:1.4;">${c.desc}</div>`;
        }
    }

    function setTour(active) {
        tourActive = Boolean(active);
        if (tourActive) {
            tourTime = 0;
            lastCaptionIdx = -1;
            if (skyController) {
                savedSkyTime = skyController.timeOfDay;
                savedAutoCycle = skyController.autoCycle;
                savedCycleSpeed = skyController.cycleSpeed ?? 0.014;
                // Start right in warm Golden Hour (0.34) & run LIVE Sunset -> Twilight -> Dawn cycle continuously!
                skyController.timeOfDay = 0.34;
                skyController.cycleSpeed = 0.0125;
                skyController.autoCycle = true;
                skyController.apply();
                skyController._syncUI?.();
            }
            applyHudVisibility(true);
            if (barTop) barTop.style.height = '42px';
            if (barBot) barBot.style.height = '42px';
            if (captionEl) { captionEl.style.opacity = '1'; captionEl.style.transform = 'translateY(0)'; }
            flashHint('Live Sunset Showcase Active · Press V for X-Ray Inspector · T, Esc, or WASD to exit');
        } else {
            if (skyController) {
                skyController.timeOfDay = savedSkyTime;
                skyController.autoCycle = savedAutoCycle;
                skyController.cycleSpeed = savedCycleSpeed;
                skyController.apply();
                skyController._syncUI?.();
            }
            applyHudVisibility(cinemaMode);
            if (barTop) barTop.style.height = '0';
            if (barBot) barBot.style.height = '0';
            if (captionEl) { captionEl.style.opacity = '0'; captionEl.style.transform = 'translateY(10px)'; }
        }
        onSyncTourButton?.(tourActive);
        return tourActive;
    }

    function setCinema(active) {
        cinemaMode = Boolean(active);
        if (!tourActive) applyHudVisibility(cinemaMode);
        if (cinemaMode) flashHint('Cinema Mode · Press H to restore HUD · Press T for Showcase Tour');
        onSyncCinemaButton?.(cinemaMode);
        return cinemaMode;
    }

    if (typeof window !== 'undefined') {
        window.addEventListener('keydown', (ev) => {
            if (ev.repeat || ev.ctrlKey || ev.altKey || ev.metaKey) return;
            const tag = ev.target?.tagName;
            if (tag === 'INPUT' || tag === 'TEXTAREA') return;
            const k = ev.key.toLowerCase();
            if (k === 't') {
                setTour(!tourActive);
            } else if (k === 'h') {
                setCinema(!cinemaMode);
            } else if (tourActive && (k === 'escape' || k === 'w' || k === 'a' || k === 's' || k === 'd')) {
                setTour(false);
            }
        });
    }

    return {
        isTourActive: () => tourActive,
        isCinemaMode: () => cinemaMode,
        toggleTour: () => setTour(!tourActive),
        stopTour: () => setTour(false),
        toggleCinema: () => setCinema(!cinemaMode),
        update(dt) {
            if (!tourActive || !camera) return false;
            tourTime = (tourTime + dt) % TOUR_DURATION;
            const u = tourTime / TOUR_DURATION;

            posCurve.getPointAt(u, tmpPos);
            lookCurve.getPointAt(u, tmpLook);
            camera.position.copy(tmpPos);
            camera.lookAt(tmpLook);
            updateCaption(u);
            // Live skyController.autoCycle runs continuously during the entire tour (no manual override -> G/K still work live!)
            return true;
        },
    };
}