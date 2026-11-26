# Snower Valley: Beas River 3D WebGL Showcase

An interactive Three.js (v0.170.0) and GLSL ES 3.00 3D environment depicting Snower Valley along the Beas River in Kullu, Himachal Pradesh. The scene combines a procedural Himalayan valley, a 70m walkable wooden boardwalk, Himachali architecture, autumn poplar foliage, a volumetric cloud and atmosphere dome, and a custom rushing river shader.

## Features

- **Volumetric Sky and Atmosphere (`roamer_sky_bridge.js`, `src/shaders/fishbowl_dome.frag.glsl`)**: Inverted-box volumetric cloud cap with early-Z rejection, live `SkySpectrumController` lighting across midday, sunset, and night, and 1:1 slanted overhead cloud shadows (`src/shaders/cloud_shadow_chunk.glsl`) injected into `MeshStandardMaterial`s.
- **Rushing Beas River Shader (`upgradeRiverMaterial`)**: GLSL ES 3.00 opaque depth-buffered water shader featuring branchless bow-wave pillows and downstream V-wakes around river boulders, multi-scale anisotropic ripples, Beer-Lambert depth absorption, live sky and cloud reflections, sun/moon glitter trails, and horizon fog matching.
- **Autumn Foliage and Wind (`roamerFoliage`)**: Procedural 3-tier poplar branching, instanced backlit autumn canopy sprigs with vertex wind sway and subsurface scattering, Himalayan scrub grass tufts, a 3D ground leaf-litter carpet, and wind-drifting falling leaves.
- **Architecture and Valley Terrain**: Procedural PBR textures for river-stone retaining walls, weathered boardwalk planks, dark timber, corrugated roofs, stucco, and mountain ridges, plus dusk-activated cottage window emissives and boardwalk railing lanterns.
- **Aerial Perspective (`roamerAerial`)**: Distance-based atmospheric haze and ridge alpenglow on distant terrain and hillside tree silhouettes.

## Project Structure

```text
Flagship/
├── snower_valley_phase_1.html       # Main interactive 3D scene, UI, camera presets, and procedural builders
├── roamer_sky_bridge.js             # Sky, cloud shadow, foliage, aerial haze, and GLSL3 river bridge
├── src/
│   ├── engine/
│   │   ├── cloud_field_uniforms.js  # Shared shader uniforms and per-frame update logic
│   │   ├── cloud_noise_baker.js     # Procedural 3D/2D cloud noise texture baker
│   │   └── sky_spectrum.js          # Time-of-day, mood, and sky control panel (Key K)
│   └── shaders/
│       ├── fishbowl_dome.frag.glsl  # Volumetric cloud and atmospheric sky dome shader
│       └── cloud_shadow_chunk.glsl  # Shared cloud density and slanted shadow GLSL chunk
├── shader-opt/                      # Shader optimization agent, benchmark harness, and SSIM gate
├── .gitignore
└── README.md
```

## Running Locally

Because `snower_valley_phase_1.html` uses ES modules and `fetch()` to load GLSL shaders from `./src/shaders/`, it must be served over HTTP rather than opened via `file://`.

Using Python:

```bash
python -m http.server 8080
```

Or using Node.js:

```bash
npx serve .
```

Then open `http://localhost:8080/snower_valley_phase_1.html` in a WebGL2-capable browser.

## Controls

### Movement and Camera

- `W` / `A` / `S` / `D` or Arrow Keys: Walk or fly
- `Shift`: Move faster
- `Click + Drag` or `Pointer Lock` button: Look around
- `F`: Toggle between grounded Walk mode and Free-Fly mode
- `E` / `Space`: Move up (Free-Fly mode)
- `Q` / `Left Ctrl`: Move down (Free-Fly mode)

### Environment and Inspection

- `1` to `5`: Jump to camera presets (Boardwalk Vista, Stone Wall and Cottage, River and V-Notch, Leafy Trail, Valley Overview)
- `G`: Toggle V-Notch Golden Sunset / Midday Daylight
- `P`: Play or pause automatic Day -> Sunset -> Night time cycle
- `K`: Open or close the live Sky Spectrum control panel
- `M`: Toggle Clay Inspection mode (geometry and scale check)

## Shader Optimization Harness (`shader-opt/`)

The `shader-opt/` directory contains tooling for benchmarking and validating GLSL shader variants:

- `shader-opt/agent/optimize.py`: Automated shader optimization script
- `shader-opt/gate/`: Headless rendering (`render.mjs`), benchmarking (`run_bench.mjs`), and SSIM image comparison (`ssim_check.py`)
- `shader-opt/harness/`: Browser-based shader benchmark runner
