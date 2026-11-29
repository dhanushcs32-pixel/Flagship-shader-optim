import * as THREE from 'three';

const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
const smoothstep = (e0, e1, x) => {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};
const lerp = (a, b, t) => a + (b - a) * t;
const lerpRgb = (a, b, t) => [
  lerp(a[0], b[0], t),
  lerp(a[1], b[1], t),
  lerp(a[2], b[2], t),
];
const srgbToLin = (c) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));

// Time stops along the expanding trapezoid:
// 0.00 Midday | 0.26 Late Afternoon | 0.45 Blue->Peach | 0.60 Red/Peach/Orange
// 0.74 Red/Pink & Light/Dark Purple | 0.87 Dark Purple/Blue | 1.00 Dark Blue-Black / Night
const TIME_STOPS = [0.00, 0.26, 0.45, 0.60, 0.74, 0.87, 1.00];

// Real-world tropical/subtropical land cloud co-occurrence table
// Based on Warren, Hahn & London (1985, JCAM 24:658) & Hahn et al. (2001, J. Clim. 14:11):
// includes single-type skies (alone), 2-type pairs (incl. WMO CL=8), 3-type tropical convection,
// and full 4-type multi-etage skies across [Cumulus, Stratocumulus, Altocumulus, Cirrus].
const COOCCURRENCE_STATES = [
  // Single-type ("alone") skies common over land
  { name: 'Cirrus Alone',        w: 0.09, cum: [0.00, 0.00], str: [0.00, 0.00], alto: [0.00, 0.00], cirr: [0.68, 0.96], cover: [0.35, 0.55], size: [0.85, 1.25] },
  { name: 'Fair Cumulus Alone',  w: 0.13, cum: [0.46, 0.68], str: [0.00, 0.00], alto: [0.00, 0.00], cirr: [0.00, 0.00], cover: [0.34, 0.50], size: [0.75, 1.08] },
  { name: 'Altocumulus Alone',   w: 0.08, cum: [0.00, 0.00], str: [0.00, 0.00], alto: [0.72, 0.98], cirr: [0.00, 0.00], cover: [0.40, 0.60], size: [0.85, 1.20] },
  { name: 'Stratocumulus Alone', w: 0.10, cum: [0.00, 0.00], str: [0.78, 1.00], alto: [0.00, 0.00], cirr: [0.00, 0.00], cover: [0.60, 0.78], size: [1.10, 1.50] },
  // 2-type co-occurrences
  { name: 'Cumulus + Cirrus',    w: 0.13, cum: [0.58, 0.88], str: [0.00, 0.00], alto: [0.00, 0.00], cirr: [0.56, 0.90], cover: [0.38, 0.56], size: [0.85, 1.25] },
  { name: 'Alto + Cirrus',       w: 0.09, cum: [0.00, 0.00], str: [0.00, 0.00], alto: [0.62, 0.92], cirr: [0.58, 0.92], cover: [0.42, 0.62], size: [0.85, 1.25] },
  { name: 'Cumulus + Strato',    w: 0.12, cum: [0.62, 0.92], str: [0.58, 0.88], alto: [0.00, 0.18], cirr: [0.00, 0.12], cover: [0.52, 0.70], size: [0.95, 1.40] },
  // 3-type tropical deep convection (high Ci-Cb/Cu co-occurrence in 30S-30N land)
  { name: 'Tropical Convection', w: 0.14, cum: [0.85, 1.00], str: [0.00, 0.24], alto: [0.48, 0.82], cirr: [0.68, 0.98], cover: [0.46, 0.64], size: [1.05, 1.52] },
  // Full 4-type multi-etage frontal/monsoon sky
  { name: 'Multi-Etage Sky',     w: 0.12, cum: [0.56, 0.88], str: [0.60, 0.90], alto: [0.52, 0.86], cirr: [0.48, 0.84], cover: [0.54, 0.74], size: [0.95, 1.45] },
];

let _lastCoStateIdx = -1;

function rollMixedSkyState() {
  const randRange = ([lo, hi]) => lo + Math.random() * (hi - lo);
  let picked = 0;
  for (let tries = 0; tries < 4; tries++) {
    let r = Math.random();
    for (let i = 0; i < COOCCURRENCE_STATES.length; i++) {
      r -= COOCCURRENCE_STATES[i].w;
      if (r <= 0 || i === COOCCURRENCE_STATES.length - 1) { picked = i; break; }
    }
    if (picked !== _lastCoStateIdx) break;
  }
  _lastCoStateIdx = picked;
  const st = COOCCURRENCE_STATES[picked];
  const cum  = randRange(st.cum);
  const str  = randRange(st.str);
  const alto = randRange(st.alto);
  const cirr = randRange(st.cirr);
  const cover = randRange(st.cover);
  const sizeScale = randRange(st.size);
  const frontCurve = 0.05 + Math.random() * 0.075;
  const codes = [];
  if (cum  > 0.05) codes.push('Cu');
  if (str  > 0.05) codes.push('Sc');
  if (alto > 0.05) codes.push('Ac');
  if (cirr > 0.05) codes.push('Ci');
  const name = `${st.name} (${codes.join('+')})`;
  return { name, shape: [cum, str, alto, cirr], cover, sizeScale, frontCurve };
}

// 4 Breadthwise Mood Lanes inside the expanding trapezoid (restored original true sRGB hues)
// Lane 0.00: Pastel Peach -> Lavender Dusk
// Lane 0.33: Golden Amber -> Tangerine Sunset
// Lane 0.66: Cotton-Candy Pink -> Vivid Magenta Ceiling
// Lane 1.00: Dramatic Fiery Crimson -> Storm Indigo
const HORIZON_WARM_LANES = [
  [
    [0.74, 0.84, 0.92], [0.76, 0.82, 0.89], [0.95, 0.82, 0.70],
    [0.94, 0.72, 0.73], [0.72, 0.64, 0.82], [0.46, 0.56, 0.76], [0.035, 0.045, 0.105],
  ],
  [
    [0.73, 0.83, 0.91], [0.82, 0.84, 0.82], [0.98, 0.79, 0.50],
    [1.00, 0.56, 0.24], [0.86, 0.44, 0.36], [0.34, 0.36, 0.52], [0.030, 0.040, 0.090],
  ],
  [
    [0.73, 0.83, 0.91], [0.76, 0.78, 0.88], [0.96, 0.60, 0.54],
    [0.96, 0.34, 0.46], [0.82, 0.28, 0.52], [0.30, 0.22, 0.46], [0.032, 0.038, 0.098],
  ],
  [
    [0.68, 0.76, 0.83], [0.68, 0.72, 0.79], [0.92, 0.50, 0.30],
    [0.90, 0.26, 0.25], [0.64, 0.22, 0.34], [0.20, 0.24, 0.40], [0.020, 0.028, 0.072],
  ],
];

const ZENITH_LANES = [
  [
    [0.36, 0.57, 0.82], [0.32, 0.50, 0.76], [0.30, 0.44, 0.69],
    [0.29, 0.36, 0.62], [0.22, 0.26, 0.50], [0.14, 0.22, 0.42], [0.015, 0.020, 0.055],
  ],
  [
    [0.35, 0.56, 0.81], [0.30, 0.48, 0.73], [0.26, 0.42, 0.65],
    [0.24, 0.34, 0.56], [0.18, 0.22, 0.40], [0.10, 0.15, 0.30], [0.014, 0.018, 0.050],
  ],
  [
    [0.35, 0.56, 0.81], [0.30, 0.46, 0.74], [0.30, 0.39, 0.67],
    [0.30, 0.34, 0.62], [0.24, 0.20, 0.44], [0.11, 0.12, 0.28], [0.015, 0.018, 0.054],
  ],
  [
    [0.34, 0.48, 0.66], [0.28, 0.38, 0.54], [0.24, 0.30, 0.46],
    [0.18, 0.22, 0.38], [0.14, 0.16, 0.30], [0.08, 0.12, 0.24], [0.010, 0.015, 0.042],
  ],
];

const CLOUD_SHADOW_LANES = [
  [
    [0.54, 0.59, 0.66], [0.48, 0.52, 0.59], [0.42, 0.42, 0.49],
    [0.36, 0.32, 0.44], [0.28, 0.28, 0.40], [0.22, 0.29, 0.44], [0.032, 0.038, 0.075],
  ],
  [
    [0.52, 0.57, 0.64], [0.42, 0.45, 0.50], [0.34, 0.35, 0.40],
    [0.27, 0.25, 0.35], [0.20, 0.19, 0.29], [0.14, 0.18, 0.30], [0.028, 0.034, 0.068],
  ],
  [
    [0.52, 0.57, 0.64], [0.44, 0.46, 0.55], [0.38, 0.33, 0.46],
    [0.31, 0.23, 0.42], [0.24, 0.18, 0.34], [0.15, 0.15, 0.28], [0.030, 0.032, 0.072],
  ],
  [
    [0.34, 0.37, 0.41], [0.28, 0.31, 0.36], [0.26, 0.25, 0.32],
    [0.20, 0.18, 0.27], [0.14, 0.14, 0.22], [0.10, 0.13, 0.22], [0.018, 0.022, 0.048],
  ],
];

function sampleLaneAtTime(lane, u) {
  const uc = clamp(u, 0, 1);
  for (let i = 0; i < TIME_STOPS.length - 1; i++) {
    const t0 = TIME_STOPS[i];
    const t1 = TIME_STOPS[i + 1];
    if (uc <= t1 || i === TIME_STOPS.length - 2) {
      const f = smoothstep(t0, t1, uc);
      return lerpRgb(lane[i], lane[i + 1], f);
    }
  }
  return lane[lane.length - 1];
}

function sampleTrapezoid2D(lanes, u, v) {
  // Expanding trapezoid: pinched narrow at midday (all moods converge to blue),
  // fanning out across sunset so the drifting "sky" frame hits rich mood variety.
  const spread = smoothstep(0.10, 0.48, u);
  const effectiveV = clamp(lerp(0.35, clamp(v, 0, 1), spread), 0, 1);
  const scaled = effectiveV * (lanes.length - 1);
  const i0 = Math.floor(scaled);
  const i1 = Math.min(lanes.length - 1, i0 + 1);
  const frac = scaled - i0;
  const c0 = sampleLaneAtTime(lanes[i0], u);
  const c1 = sampleLaneAtTime(lanes[i1], u);
  return lerpRgb(c0, c1, frac);
}

export class SkySpectrumController {
  constructor({ scene, uniforms, initialTime = 0.0, initialMood = 0.35 } = {}) {
    this.scene = scene;
    this.uniforms = uniforms;

    this.time = clamp(initialTime, 0, 1);
    this.mood = clamp(initialMood, 0, 1);
    this.autoCycle = false;
    this.cycleSpeed = 0.008; // full midday->night in ~125s when playing
    this.useRandomDrift = true;
    this.sunAzimuth = 2.42;  // WSW sunset direction over the hills

    // Dynamic live weather state (random direction, sizes, and cloud genera every session)
    this.autoEvolveWeather = true;
    this.weatherName = 'Fair Cumulus';
    this.windAngleRad = Math.random() * Math.PI * 2;
    this.windSpeed = 0.018;
    this._weatherTarget = null;
    this._weatherTimer = 0;
    this._weatherDuration = 160;
    this._weatherUiAccum = 0;

    // Random breadthwise spline for the "sky" frame (5 control points across u in 0..1)
    this._driftCtrl = [0.35, 0.35, 0.55, 0.45, 0.30];
    this.newRandomSunset(false);
    // Keep initial mood clean until user plays or rolls random sunset
    this.useRandomDrift = false;

    // Discover existing scene lights (preserve their daytime baseline)
    this._dirLight = scene?.children.find((c) => c.isDirectionalLight) || null;
    this._hemiLight = scene?.children.find((c) => c.isHemisphereLight) || null;
    this._ambLight = scene?.children.find((c) => c.isAmbientLight) || null;
    this._baseDirIntensity = this._dirLight ? this._dirLight.intensity : 1.1;
    this._baseHemiIntensity = this._hemiLight ? this._hemiLight.intensity : 0.6;
    this._baseAmbIntensity = this._ambLight ? this._ambLight.intensity : 0.45;

    this._uiOpen = false;
    this._panelEl = null;
    this._canvasEl = null;
    this._trapezoidCanvas = null;
    this._uiEls = null;
    this._uiAccum = 0;
    this._pendingInputRaf = 0;

    this._buildUI();
    this._bindHotkey();
    this.newRandomWeather();
    this.apply();
  }

  /** Rolls a randomized multi-type, multi-size sky composition, curvature, seed, and wind direction. */
  newRandomWeather() {
    const U = this.uniforms;
    this.autoEvolveWeather = true;
    const roll = rollMixedSkyState();

    this.weatherName = roll.name;
    this.windAngleRad = Math.random() * Math.PI * 2;
    this.windSpeed = 0.022 + Math.random() * 0.018;
    const { cover, sizeScale, frontCurve, shape } = roll;
    const lifeSpeed = 0.0004 + Math.random() * 0.0005;
    const shear = 0.22 + Math.random() * 0.24;

    if (U) {
      U.uWindDir.value.set(Math.cos(this.windAngleRad) * this.windSpeed, Math.sin(this.windAngleRad) * this.windSpeed);
      U.uCloudCover.value = cover;
      if (U.uCloudSeed) U.uCloudSeed.value.set(Math.random() * 8, Math.random() * 8, Math.random() * 8, Math.random() * 8);
      if (U.uCloudShape) U.uCloudShape.value.set(shape[0], shape[1], shape[2], shape[3]);
      if (U.uCloudDynamics) U.uCloudDynamics.value.set(sizeScale, lifeSpeed, shear, frontCurve);
    }

    this._pickNextWeatherTarget();
    this._syncUI();
    return {
      regime: this.weatherName,
      windDeg: Math.round(((this.windAngleRad * 180) / Math.PI + 360) % 360),
      cover: Number(cover.toFixed(2)),
      sizeScale: Number(sizeScale.toFixed(2)),
      shape: shape.map((n) => Number(n.toFixed(2))),
    };
  }

  _pickNextWeatherTarget() {
    const roll = rollMixedSkyState();
    // Gently veer wind direction (+/- 55 deg) over the next ~2.5-4 minutes
    const dAng = (Math.random() * 2 - 1) * 0.95;
    this._weatherTarget = {
      name: roll.name,
      shape: roll.shape,
      cover: roll.cover,
      sizeScale: roll.sizeScale,
      windAngle: this.windAngleRad + dAng,
      windSpeed: 0.022 + Math.random() * 0.018,
    };
    this._weatherTimer = 0;
    this._weatherDuration = 150 + Math.random() * 90;
  }

  _updateWeatherDrift(deltaSec) {
    const U = this.uniforms;
    if (!this.autoEvolveWeather || !U || !this._weatherTarget) return;
    this._weatherTimer += deltaSec;
    const rate = Math.min(1, deltaSec / Math.max(25, this._weatherDuration * 0.35));
    const tgt = this._weatherTarget;

    // Smoothly evolve cloud genera, cover, and wind direction (uWindOffset integrates seamlessly!)
    this.windAngleRad = lerp(this.windAngleRad, tgt.windAngle, rate * 0.65);
    this.windSpeed = lerp(this.windSpeed, tgt.windSpeed, rate * 0.65);
    U.uWindDir.value.set(Math.cos(this.windAngleRad) * this.windSpeed, Math.sin(this.windAngleRad) * this.windSpeed);
    U.uCloudCover.value = lerp(U.uCloudCover.value, tgt.cover, rate * 0.6);
    if (U.uCloudDynamics && tgt.sizeScale) {
      U.uCloudDynamics.value.x = lerp(U.uCloudDynamics.value.x, tgt.sizeScale, rate * 0.45);
    }
    if (U.uCloudShape) {
      const s = U.uCloudShape.value;
      s.x = lerp(s.x, tgt.shape[0], rate);
      s.y = lerp(s.y, tgt.shape[1], rate);
      s.z = lerp(s.z, tgt.shape[2], rate);
      s.w = lerp(s.w, tgt.shape[3], rate);
    }

    if (this._weatherTimer >= this._weatherDuration) {
      this.weatherName = tgt.name;
      this._pickNextWeatherTarget();
    }

    this._weatherUiAccum += deltaSec;
    if (this._uiOpen && this._weatherUiAccum >= 0.4) {
      this._weatherUiAccum = 0;
      this._syncUI();
    }
  }

  /** Generates a new smooth random breadthwise path for the "sky" frame. */
  newRandomSunset(jumpToSunset = false) {
    const startV = 0.15 + Math.random() * 0.7;
    const midV = Math.random();
    const peakV = Math.random();
    const duskV = Math.random();
    const endV = 0.1 + Math.random() * 0.8;
    this._driftCtrl = [startV, midV, peakV, duskV, endV];
    this.useRandomDrift = true;
    if (jumpToSunset) {
      this.time = 0.56 + Math.random() * 0.18;
    }
    this.mood = this._evalDriftMood(this.time);
    this.apply();
    this._syncUI();
    return { time: this.time, mood: this.mood, path: [...this._driftCtrl] };
  }

  _evalDriftMood(u) {
    const pts = this._driftCtrl;
    const segs = pts.length - 1;
    const t = clamp(u, 0, 1) * segs;
    const i = Math.min(segs - 1, Math.floor(t));
    const f = t - i;
    // Smoothstep Hermite interpolation between random breadthwise control points
    const s = f * f * (3 - 2 * f);
    return clamp(lerp(pts[i], pts[i + 1], s), 0, 1);
  }

  get timeOfDay() { return this.time; }
  set timeOfDay(u) { this.time = clamp(u, 0, 1); }

  setTime(u) {
    this.time = clamp(u, 0, 1);
    if (this.useRandomDrift) this.mood = this._evalDriftMood(this.time);
    this.apply();
    this._syncUI();
  }

  setMood(v) {
    this.useRandomDrift = false;
    this.mood = clamp(v, 0, 1);
    this.apply();
    this._syncUI();
  }

  setPreset(name) {
    const presets = {
      hazyday:  { time: 0.08, mood: 0.15, cover: 0.50, rays: 0.25, haze: 0.75, shape: [0.90, 0.15, 0.30, 0.35], label: 'Fair Cumulus' },
      overcast: { time: 0.24, mood: 0.98, cover: 0.78, rays: 0.65, haze: 0.60, shape: [0.25, 1.00, 0.20, 0.05], label: 'Monsoon Overcast' },
      golden:   { time: 0.53, mood: 0.34, cover: 0.62, rays: 0.82, haze: 0.52, shape: [0.65, 0.65, 0.72, 0.28], label: 'Broken Strato' },
      gtasun:   { time: 0.61, mood: 0.68, cover: 0.46, rays: 1.00, haze: 0.58, shape: [0.92, 0.12, 0.75, 0.55], label: 'Sunset Cumulus' },
      duskbrk:  { time: 0.73, mood: 0.92, cover: 0.76, rays: 0.45, haze: 0.48, shape: [0.30, 0.95, 0.35, 0.15], label: 'Dusk Strato' },
      bluehour: { time: 0.84, mood: 0.06, cover: 0.72, rays: 0.20, haze: 0.45, shape: [0.35, 0.85, 0.55, 0.30], label: 'Twilight Deck' },
      night:    { time: 0.97, mood: 0.25, cover: 0.40, rays: 0.00, haze: 0.35, shape: [0.55, 0.15, 0.35, 0.60], label: 'Starry Night' },
    };
    const p = presets[name];
    if (!p) return;
    this.useRandomDrift = false;
    this.autoEvolveWeather = false;
    this.time = p.time;
    this.mood = p.mood;
    this.weatherName = p.label;
    if (this.uniforms?.uCloudCover) this.uniforms.uCloudCover.value = p.cover;
    if (this.uniforms?.uRayStrength) this.uniforms.uRayStrength.value = p.rays;
    if (this.uniforms?.uHazeDensity) this.uniforms.uHazeDensity.value = p.haze;
    if (this.uniforms?.uCloudShape && p.shape) {
      this.uniforms.uCloudShape.value.set(p.shape[0], p.shape[1], p.shape[2], p.shape[3]);
    }
    this.apply();
    this._syncUI();
  }

  update(deltaSec) {
    this._updateWeatherDrift(deltaSec);
    if (!this.autoCycle) return;
    this.time = (this.time + deltaSec * this.cycleSpeed);
    if (this.time >= 1.0) {
      this.time = 0.0;
      this.newRandomSunset(false);
      this.newRandomWeather();
    } else if (this.useRandomDrift) {
      this.mood = this._evalDriftMood(this.time);
    }
    this.apply();
    this._uiAccum += deltaSec;
    if (this._uiOpen && this._uiAccum >= 0.08) {
      this._uiAccum = 0;
      this._syncUI();
    }
  }

  apply() {
    const u = this.time;
    const v = this.mood;
    const U = this.uniforms;
    if (!U) return;

    // Frame spans a small window [u - 0.04 .. u + 0.06] so horizon & mid-sky show multi-hue sunset transitions
    const horizonWarm = sampleTrapezoid2D(HORIZON_WARM_LANES, clamp(u - 0.02, 0, 1), v);
    const zenith = sampleTrapezoid2D(ZENITH_LANES, u, v);
    const cloudShad = sampleTrapezoid2D(CLOUD_SHADOW_LANES, u, v);

    // Anti-sun horizon is cooler/blended toward zenith; mid-sky bridges the frame
    const horizonCool = lerpRgb(horizonWarm, zenith, 0.28 + 0.22 * smoothstep(0.35, 0.85, u));
    const midSky = lerpRgb(horizonCool, zenith, 0.48);
    // Physically aligned solar elevation schedule (Spitschan 2016 / Lee & Hernandez-Andres 2003):
    // u=0.00 -> +52° (midday) | u=0.50 -> +8° (golden hour) | u=0.63 -> 0° (geometric sunset)
    // u=0.78 -> -5° (civil twilight / purple light) | u=1.00 -> -14° (nautical twilight / night)
    let elevDeg;
    if (u <= 0.63) {
      elevDeg = lerp(52.0, 0.0, Math.pow(u / 0.63, 0.82));
    } else {
      elevDeg = lerp(0.0, -14.0, (u - 0.63) / 0.37);
    }
    // Daylight stays bright while sun is above horizon; steep darkening happens ONLY after sunset (0° -> -10°)
    const dayExposure = lerp(0.58, 1.0, smoothstep(-5.5, 2.5, elevDeg));
    const twilightDrop = lerp(0.16, 1.0, smoothstep(-11.5, -1.5, elevDeg));
    const sunsetFactor = smoothstep(18.0, 2.0, elevDeg) * (1.0 - smoothstep(-6.0, -11.5, elevDeg));
    const nightFactor = smoothstep(-4.5, -11.5, elevDeg);
    const scaleRgb = (rgb, s) => [rgb[0] * s, rgb[1] * s, rgb[2] * s];
    const elevRad = (elevDeg * Math.PI) / 180;
    const az = this.sunAzimuth + u * 0.45;
    const sx = Math.cos(elevRad) * Math.cos(az);
    const sy = Math.sin(elevRad);
    const sz = Math.cos(elevRad) * Math.sin(az);
    U.uSunDir.value.set(sx, sy, sz).normalize();

    // Crescent moon rises opposite the setting sun during dusk/night
    const moonElev = lerp(0.18, 0.52, smoothstep(0.65, 1.0, u));
    const moonAz = az + 2.35;
    U.uMoonDir.value.set(
      Math.cos(moonElev) * Math.cos(moonAz),
      Math.sin(moonElev),
      Math.cos(moonElev) * Math.sin(moonAz)
    ).normalize();

    // True spectrum hues; brightness follows actual solar elevation (no premature darkening while sun is up)
    const sunDay = [1.0, 0.96, 0.87];
    const sunSunset = [
      clamp(horizonWarm[0] * 1.04, 0, 1.0),
      clamp(horizonWarm[1] * 0.92 + 0.06, 0, 0.94),
      clamp(horizonWarm[2] * 0.78, 0, 0.88),
    ];
    const sunNight = [0.22, 0.28, 0.45];
    const sunRgb = lerpRgb(lerpRgb(sunDay, sunSunset, sunsetFactor), sunNight, nightFactor);

    const cloudLitDay = [1.0, 0.99, 0.96];
    const cloudLitSunset = lerpRgb([0.98, 0.93, 0.88], horizonWarm, 0.58);
    const cloudLitNight = [0.15, 0.19, 0.30];
    const cloudLit = lerpRgb(lerpRgb(cloudLitDay, cloudLitSunset, sunsetFactor), cloudLitNight, nightFactor);

    // Crisp fiery gold-apricot cloud undersides even against magenta/violet skies
    const goldenFlame = [1.0, 0.74, 0.34];
    const sunsetUnderRgb = lerpRgb(horizonWarm, goldenFlame, 0.58);
    const cloudUnderlit = lerpRgb(
      lerpRgb([0.92, 0.94, 0.96], [
        clamp(sunsetUnderRgb[0] * 1.04, 0, 1.0),
        clamp(sunsetUnderRgb[1] * 0.98, 0, 0.95),
        clamp(sunsetUnderRgb[2] * 0.92, 0, 0.90),
      ], clamp(sunsetFactor * 1.05, 0, 1)),
      [0.09, 0.11, 0.20],
      nightFactor
    );

    const cloudRim = lerpRgb(
      lerpRgb([1.0, 0.97, 0.91], [
        1.0,
        clamp(lerp(horizonWarm[1], 0.82, 0.65), 0, 0.96),
        clamp(lerp(horizonWarm[2], 0.42, 0.65), 0, 0.86),
      ], sunsetFactor),
      [0.24, 0.30, 0.48],
      nightFactor
    );

    const bounce = lerpRgb(
      lerpRgb([0.56, 0.49, 0.41], [horizonWarm[0] * 0.62, horizonWarm[1] * 0.48, horizonWarm[2] * 0.42], sunsetFactor),
      [0.05, 0.06, 0.11],
      nightFactor
    );

    // Preserve sky chroma while the sun is up; dim gently only after civil twilight begins
    const skyScale = lerp(0.84, 1.0, smoothstep(-5.0, 1.0, elevDeg));
    const zDim = scaleRgb(zenith, skyScale);
    const mDim = scaleRgb(midSky, skyScale);
    const hcDim = scaleRgb(horizonCool, skyScale);
    const hwDim = scaleRgb(horizonWarm, skyScale);

    U.uSkyZenith.value.set(zDim[0], zDim[1], zDim[2]);
    U.uSkyMid.value.set(mDim[0], mDim[1], mDim[2]);
    U.uSkyHorizon.value.set(hcDim[0], hcDim[1], hcDim[2]);
    U.uSkyHorizonWarm.value.set(hwDim[0], hwDim[1], hwDim[2]);
    U.uSunColor.value.set(sunRgb[0], sunRgb[1], sunRgb[2]);
    U.uCloudLit.value.set(cloudLit[0], cloudLit[1], cloudLit[2]);
    U.uCloudUnderlit.value.set(cloudUnderlit[0], cloudUnderlit[1], cloudUnderlit[2]);
    U.uCloudShadow.value.set(cloudShad[0], cloudShad[1], cloudShad[2]);
    U.uCloudRimColor.value.set(cloudRim[0], cloudRim[1], cloudRim[2]);
    U.uGroundBounce.value.set(bounce[0], bounce[1], bounce[2]);
    U.uSunsetFactor.value = sunsetFactor;
    U.uNightFactor.value = nightFactor;

    // Keep city bright while sun is above horizon; dim naturally across civil & nautical twilight (Spitschan 2016)
    const warmCity = lerpRgb([1.0, 0.96, 0.92], horizonWarm, 0.28 * sunsetFactor);
    const twilightBlue = [0.56, 0.62, 0.80]; // Chappuis ozone blue enrichment after sunset
    const postSunsetMix = smoothstep(0.5, -5.5, elevDeg);
    const cityChroma = lerpRgb(warmCity, twilightBlue, postSunsetMix * 0.55);
    const cityBright = dayExposure * lerp(0.32, 1.0, twilightDrop);
    const tintSrgb = lerpRgb(
      scaleRgb(cityChroma, cityBright),
      [0.20, 0.24, 0.36],
      nightFactor
    );
    U.uWorldLightTint.value.set(srgbToLin(tintSrgb[0]), srgbToLin(tintSrgb[1]), srgbToLin(tintSrgb[2]));

    // Physical linear ambient-fill ratio under cloud shadows:
    // Midday keeps crisp cool-blue contrast (~0.46 linear); sunset shadows soften (~0.64-0.78 linear)
    // as sky-dome diffuse light dominates over the grazing sunbeam (prevents pitch-black sunset voids).
    const shadLinDay = [0.44, 0.49, 0.58];
    const shadLinSunset = [0.60, 0.59, 0.72];
    const shadLinNight = [0.85, 0.86, 0.92];
    const shadLin = lerpRgb(lerpRgb(shadLinDay, shadLinSunset, sunsetFactor), shadLinNight, nightFactor);
    U.uCloudShadowTint.value.set(shadLin[0], shadLin[1], shadLin[2]);

    // Sync Three.js scene fog & lights with the active spectrum frame
    if (this.scene?.fog?.color) {
      const fogMix = lerpRgb(hcDim, hwDim, 0.30);
      this.scene.fog.color.setRGB(fogMix[0], fogMix[1], fogMix[2]).convertSRGBToLinear();
    }
    if (this._dirLight) {
      this._dirLight.position.set(sx * 300, Math.max(sy, 0.08) * 300, sz * 300);
      const dirCol = lerpRgb([1.0, 0.96, 0.90], sunRgb, 0.55);
      this._dirLight.color.setRGB(dirCol[0], dirCol[1], dirCol[2]).convertSRGBToLinear();
      // Direct sun stays strong until it touches the horizon, then cuts out sharply at 0° -> -2°
      const directVis = smoothstep(-2.0, 3.0, elevDeg);
      this._dirLight.intensity = this._baseDirIntensity * lerp(0.10, 1.0, directVis);
    }
    if (this._hemiLight) {
      this._hemiLight.color.setRGB(mDim[0], mDim[1], mDim[2]).convertSRGBToLinear();
      this._hemiLight.groundColor.setRGB(bounce[0], bounce[1], bounce[2]).convertSRGBToLinear();
      this._hemiLight.intensity = this._baseHemiIntensity * lerp(0.28, 1.0, twilightDrop);
    }
    if (this._ambLight) {
      this._ambLight.color.setRGB(hcDim[0], hcDim[1], hcDim[2]).convertSRGBToLinear();
      this._ambLight.intensity = this._baseAmbIntensity * lerp(0.30, 1.0, twilightDrop);
    }
  }

  // ── Compact Toggleable Sky Spectrum UI (press K) ───────────────────────────
  _bindHotkey() {
    if (typeof document === 'undefined') return;
    document.addEventListener('keydown', (e) => {
      const tag = document.activeElement?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if ((e.code === 'KeyK' || (e.key || '').toLowerCase() === 'k') && !e.ctrlKey && !e.altKey) {
        this._uiOpen = !this._uiOpen;
        if (this._panelEl) this._panelEl.style.display = this._uiOpen ? 'block' : 'none';
        if (this._uiOpen) {
          if (document.pointerLockElement) document.exitPointerLock?.();
          this._syncUI();
        }
      }
    });
  }

  _buildUI() {
    if (typeof document === 'undefined' || !document.body) return;
    const panel = document.createElement('div');
    panel.id = 'sky-spectrum-panel';
    Object.assign(panel.style, {
      position: 'fixed', right: '14px', bottom: '14px', width: '272px', zIndex: '30',
      // Avoid CSS backdropFilter blur over WebGL canvas (cuts Intel iGPU FPS in half)
      background: 'rgba(13, 17, 23, 0.94)', color: '#e6edf3', border: '1px solid rgba(255,255,255,0.18)',
      borderRadius: '10px', padding: '10px 12px', fontFamily: 'system-ui, sans-serif', fontSize: '12px',
      display: 'none', boxShadow: '0 8px 24px rgba(0,0,0,0.45)',
    });
    panel.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
        <b style="letter-spacing:.3px">🌅 Sky Spectrum <span style="opacity:.55;font-weight:400">(K)</span></b>
        <div style="display:flex;gap:4px">
          <button id="skyPlayBtn" style="background:#1f6feb;color:#fff;border:0;border-radius:4px;padding:2px 7px;cursor:pointer;font-size:11px">▶ Play</button>
          <button id="skyCloudBtn" title="Randomize cloud types, size & wind direction" style="background:#2ea043;color:#fff;border:0;border-radius:4px;padding:2px 7px;cursor:pointer;font-size:11px">☁🎲</button>
          <button id="skyRandBtn" title="Random sunset path" style="background:#30363d;color:#fff;border:0;border-radius:4px;padding:2px 7px;cursor:pointer;font-size:11px">🎲</button>
        </div>
      </div>
      <div id="skyWeatherMeta" style="font-size:11px;color:#8cc8ff;margin-bottom:5px;display:flex;justify-content:space-between;"><span>Fair Cumulus</span><span>Wind 0°</span></div>
      <canvas id="skySpecCanvas" width="248" height="74" style="width:100%;height:74px;border-radius:6px;cursor:crosshair;display:block;margin-bottom:8px;background:#05070a"></canvas>
      <label style="display:flex;justify-content:space-between;font-size:11px;opacity:.85"><span>Time (Midday → Night)</span><span id="skyTimeVal">0.00</span></label>
      <input id="skyTimeSlider" type="range" min="0" max="1" step="0.005" value="0" style="width:100%;margin:2px 0 6px" />
      <label style="display:flex;justify-content:space-between;font-size:11px;opacity:.85"><span>Spectrum Mood (Breadth)</span><span id="skyMoodVal">0.35</span></label>
      <input id="skyMoodSlider" type="range" min="0" max="1" step="0.01" value="0.35" style="width:100%;margin:2px 0 6px" />
      <label style="display:flex;justify-content:space-between;font-size:11px;opacity:.85"><span>Cloud Cover</span><span id="skyCoverVal">0.54</span></label>
      <input id="skyCoverSlider" type="range" min="0.15" max="0.85" step="0.01" value="0.54" style="width:100%;margin:2px 0 7px" />
      <label style="display:flex;justify-content:space-between;font-size:11px;opacity:.85"><span>Cloud Size</span><span id="skySizeVal">1.00x</span></label>
      <input id="skySizeSlider" type="range" min="0.60" max="1.75" step="0.05" value="1.00" style="width:100%;margin:2px 0 7px" />
      <label style="display:flex;justify-content:space-between;font-size:11px;opacity:.85"><span>Crepuscular Rays</span><span id="skyRayVal">0.72</span></label>
      <input id="skyRaySlider" type="range" min="0" max="1.2" step="0.02" value="0.72" style="width:100%;margin:2px 0 7px" />
      <div style="display:flex;gap:4px;flex-wrap:wrap">
        <button class="sky-pre" data-p="hazyday">Hazy Day</button>
        <button class="sky-pre" data-p="overcast">Overcast</button>
        <button class="sky-pre" data-p="golden">Golden</button>
        <button class="sky-pre" data-p="gtasun">Sunset Rays</button>
        <button class="sky-pre" data-p="duskbrk">Dusk Break</button>
        <button class="sky-pre" data-p="bluehour">Blue Hour</button>
        <button class="sky-pre" data-p="night">Night</button>
      </div>
    `;
    panel.querySelectorAll('.sky-pre').forEach((b) => {
      Object.assign(b.style, {
        flex: '1 1 30%', background: '#21262d', color: '#e6edf3', border: '1px solid #30363d',
        borderRadius: '4px', padding: '3px 4px', cursor: 'pointer', fontSize: '11px',
      });
      b.onclick = () => this.setPreset(b.dataset.p);
    });
    document.body.appendChild(panel);
    this._panelEl = panel;
    this._canvasEl = panel.querySelector('#skySpecCanvas');
    this._uiEls = {
      playBtn: panel.querySelector('#skyPlayBtn'),
      weatherMeta: panel.querySelector('#skyWeatherMeta'),
      timeSlider: panel.querySelector('#skyTimeSlider'),
      timeVal: panel.querySelector('#skyTimeVal'),
      moodSlider: panel.querySelector('#skyMoodSlider'),
      moodVal: panel.querySelector('#skyMoodVal'),
      coverSlider: panel.querySelector('#skyCoverSlider'),
      coverVal: panel.querySelector('#skyCoverVal'),
      sizeSlider: panel.querySelector('#skySizeSlider'),
      sizeVal: panel.querySelector('#skySizeVal'),
      raySlider: panel.querySelector('#skyRaySlider'),
      rayVal: panel.querySelector('#skyRayVal'),
    };

    const scheduleApplyAndSync = () => {
      if (this._pendingInputRaf) return;
      this._pendingInputRaf = requestAnimationFrame(() => {
        this._pendingInputRaf = 0;
        this.apply();
        this._syncUI();
      });
    };

    this._uiEls.playBtn.onclick = () => {
      this.autoCycle = !this.autoCycle;
      this._syncUI();
    };
    panel.querySelector('#skyCloudBtn').onclick = () => this.newRandomWeather();
    panel.querySelector('#skyRandBtn').onclick = () => this.newRandomSunset(true);
    this._uiEls.timeSlider.oninput = (e) => {
      this.time = clamp(parseFloat(e.target.value), 0, 1);
      if (this.useRandomDrift) this.mood = this._evalDriftMood(this.time);
      scheduleApplyAndSync();
    };
    this._uiEls.moodSlider.oninput = (e) => {
      this.useRandomDrift = false;
      this.mood = clamp(parseFloat(e.target.value), 0, 1);
      scheduleApplyAndSync();
    };
    this._uiEls.coverSlider.oninput = (e) => {
      if (this.uniforms?.uCloudCover) this.uniforms.uCloudCover.value = parseFloat(e.target.value);
      scheduleApplyAndSync();
    };
    this._uiEls.sizeSlider.oninput = (e) => {
      if (this.uniforms?.uCloudDynamics) this.uniforms.uCloudDynamics.value.x = parseFloat(e.target.value);
      scheduleApplyAndSync();
    };
    this._uiEls.raySlider.oninput = (e) => {
      if (this.uniforms?.uRayStrength) this.uniforms.uRayStrength.value = parseFloat(e.target.value);
      scheduleApplyAndSync();
    };

    // Click or drag directly inside the expanding trapezoid (rAF-throttled for 60 FPS)
    const pickOnTrapezoid = (e) => {
      const rect = this._canvasEl.getBoundingClientRect();
      const u = clamp((e.clientX - rect.left) / rect.width, 0, 1);
      const yNorm = clamp((e.clientY - rect.top) / rect.height, 0, 1);
      const halfH = lerp(0.18, 0.48, smoothstep(0.0, 0.72, u));
      const v = clamp((yNorm - (0.5 - halfH)) / (2 * halfH), 0, 1);
      this.useRandomDrift = false;
      this.time = u;
      this.mood = v;
      scheduleApplyAndSync();
    };
    let dragging = false;
    this._canvasEl.addEventListener('mousedown', (e) => { dragging = true; pickOnTrapezoid(e); });
    window.addEventListener('mousemove', (e) => { if (dragging) pickOnTrapezoid(e); });
    window.addEventListener('mouseup', () => { dragging = false; });
  }

  _renderTrapezoidPreview() {
    const cv = this._canvasEl;
    if (!cv) return;
    const ctx = cv.getContext('2d');
    const w = cv.width, h = cv.height;

    if (!this._trapezoidCanvas) {
      const off = document.createElement('canvas');
      off.width = w; off.height = h;
      const octx = off.getContext('2d');
      const img = octx.createImageData(w, h);
      for (let x = 0; x < w; x++) {
        const u = x / (w - 1);
        const halfH = lerp(0.18, 0.48, smoothstep(0.0, 0.72, u));
        const y0 = (0.5 - halfH) * h;
        const y1 = (0.5 + halfH) * h;
        for (let y = 0; y < h; y++) {
          const idx = (y * w + x) * 4;
          if (y < y0 || y > y1) {
            img.data[idx] = 10; img.data[idx + 1] = 13; img.data[idx + 2] = 18; img.data[idx + 3] = 255;
          } else {
            const v = clamp((y - y0) / Math.max(1, y1 - y0), 0, 1);
            const c = sampleTrapezoid2D(HORIZON_WARM_LANES, u, v);
            img.data[idx] = Math.round(c[0] * 255);
            img.data[idx + 1] = Math.round(c[1] * 255);
            img.data[idx + 2] = Math.round(c[2] * 255);
            img.data[idx + 3] = 255;
          }
        }
      }
      octx.putImageData(img, 0, 0);
      this._trapezoidCanvas = off;
    }
    ctx.drawImage(this._trapezoidCanvas, 0, 0);

    // Draw random breadthwise path if active
    if (this.useRandomDrift) {
      ctx.strokeStyle = 'rgba(255,255,255,0.45)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      for (let x = 0; x < w; x += 4) {
        const u = x / (w - 1);
        const halfH = lerp(0.18, 0.48, smoothstep(0.0, 0.72, u));
        const y = (0.5 - halfH + this._evalDriftMood(u) * 2 * halfH) * h;
        if (x === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }

    // Draw the active "sky" frame rectangle
    const fx = this.time * (w - 1);
    const halfH = lerp(0.18, 0.48, smoothstep(0.0, 0.72, this.time));
    const fy = (0.5 - halfH + this.mood * 2 * halfH) * h;
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.8;
    ctx.strokeRect(fx - 7, fy - 7, 14, 14);
  }

  _syncUI() {
    if (!this._uiEls) return;
    this._uiEls.playBtn.textContent = this.autoCycle ? '⏸ Pause' : '▶ Play';
    this._uiEls.timeSlider.value = this.time.toFixed(3);
    this._uiEls.timeVal.textContent = this.time.toFixed(2);
    this._uiEls.moodSlider.value = this.mood.toFixed(2);
    this._uiEls.moodVal.textContent = this.mood.toFixed(2);
    if (this._uiEls.weatherMeta) {
      const deg = Math.round(((this.windAngleRad * 180) / Math.PI + 360) % 360);
      this._uiEls.weatherMeta.innerHTML = `<span>☁ ${this.weatherName}</span><span>Wind ${deg}°</span>`;
    }
    const cov = this.uniforms?.uCloudCover?.value ?? 0.54;
    this._uiEls.coverSlider.value = cov.toFixed(2);
    this._uiEls.coverVal.textContent = cov.toFixed(2);
    const sz = this.uniforms?.uCloudDynamics?.value?.x ?? 1.0;
    this._uiEls.sizeSlider.value = sz.toFixed(2);
    this._uiEls.sizeVal.textContent = `${sz.toFixed(2)}x`;
    const rays = this.uniforms?.uRayStrength?.value ?? 0.72;
    this._uiEls.raySlider.value = rays.toFixed(2);
    this._uiEls.rayVal.textContent = rays.toFixed(2);
    this._renderTrapezoidPreview();
  }
}
