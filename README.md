Snower Valley — Beas River 3D WebGL Showcase
An interactive, real-time 3D environment inspired by Snower Valley on the Beas River in Kullu, Himachal Pradesh. Built with Three.js 0.170.0, WebGL 2, and GLSL ES 3.00, the scene brings together a procedural Himalayan landscape, a walkable wooden boardwalk, Himachali-style buildings, autumn poplar trees, atmospheric clouds, and a custom river surface shader.

The project also includes a shader optimization and validation toolkit for experimenting with GLSL changes and checking visual or numerical equivalence.
Highlights
- Explore a Himalayan valley — move around a procedural environment with a 70-metre wooden boardwalk, riverbanks, cottages, mountain ridges, and vegetation.
- Watch the environment change — switch between midday, golden sunset, and night, or run the automatic day-to-night cycle.
- Experience a custom Beas River — animated, depth-aware water with multi-scale ripples, boulder interactions, reflections, and atmospheric blending.
- See a living landscape — instanced autumn foliage, wind animation, scrub grass, ground leaf litter, and drifting leaves.
- Inspect the rendering — use camera presets and Clay Inspection mode to examine the scene.
- Experiment with shader optimization — use the included agent, browser harness, headless renderer, benchmark runner, and SSIM comparison utility.
Visual Features
Sky, clouds, and atmosphere
The sky system combines an inverted-box volumetric cloud cap with a time-varying sky model. SkySpectrumController drives the lighting mood through midday, sunset, and night. Shared cloud-density logic is also used to inject slanted cloud shadows into standard materials.

Relevant files:
- roamer_sky_bridge.js
- src/shaders/fishbowl_dome.frag.glsl
- src/shaders/cloud_shadow_chunk.glsl
- src/engine/cloud_field_uniforms.js
- src/engine/cloud_noise_baker.js
- src/engine/cloud_precompute.js
- src/engine/sky_spectrum.js
Beas River
The river material is upgraded through upgradeRiverMaterial. Its GLSL ES 3.00 shader includes:
- Depth-buffered opaque water rendering
- Multi-scale anisotropic ripples
- Branchless bow-wave forms and downstream V-wakes around river boulders
- Beer–Lambert depth absorption
- Sky and cloud reflections
- Sun and moon glitter trails
- Fog blending toward the valley horizon
Autumn vegetation and wind
The foliage system builds procedural, tiered poplar branches and instanced autumn canopy sprigs. Vertex animation adds wind sway, while backlighting and subsurface-scattering-style shading help give the leaves depth. The environment also includes Himalayan scrub grass, ground leaf litter, and wind-drifting leaves.
Architecture and terrain
Procedural materials are used for features including river-stone retaining walls, weathered boardwalk planks, dark timber, corrugated roofs, stucco, and mountain ridges. Cottage windows and boardwalk lanterns use emissive lighting that responds to dusk.
Aerial perspective
Distance-based haze and ridge alpenglow help blend distant terrain and hillside silhouettes into the atmosphere.
Getting Started
Requirements
- A modern browser with WebGL 2 support
- Python 3 or Node.js for a local static HTTP server
- Internet access when the page needs to load its external Three.js module dependency
Important: Do not open the HTML file directly with file://. The scene uses JavaScript ES modules and fetches GLSL files from src/shaders/, so it must be served over HTTP.

Run locally
1. Clone the repository:
   git clone https://github.com/dhanushcs32-pixel/Flagship-shader-optim.git
   cd Flagship-shader-optim
2. Start a local server from the project root.
   Python:
   python -m http.server 8080
   Node.js:
   npx serve .
3. Open the scene in your browser:
   http://localhost:8080/snower_valley_phase_1.html
If the scene does not load, check the browser console for module, shader-fetch, or WebGL errors and confirm that the server was started from the project root.
Controls
Movement and camera
Input	Action
W / A / S / D	Move forward, left, backward, and right
Arrow keys	Alternative movement controls
Shift	Move faster
Click and drag / Pointer Lock button	Look around
F	Toggle grounded Walk mode and Free-Fly mode
E / Space	Move up in Free-Fly mode
Q / Left Ctrl	Move down in Free-Fly mode


Environment and inspection
Input	Action
1 – 5	Switch camera presets
G	Toggle Golden Sunset and Midday Daylight
P	Play or pause the automatic Day → Sunset → Night cycle
K	Open or close the Sky Spectrum control panel
M	Toggle Clay Inspection mode


Camera presets:
1. Boardwalk Vista
2. Stone Wall and Cottage
3. River and V-Notch
4. Leafy Trail
5. Valley Overview
Shader Optimization Toolkit
The shader-opt/ directory contains tools for testing and comparing shader variants.
Path	Purpose
shader-opt/agent/optimize.py	Automated shader optimization agent
shader-opt/harness/	Browser-based shader benchmark harness
shader-opt/gate/render.mjs	Headless rendering entry point
shader-opt/gate/run_bench.mjs	Benchmark runner
shader-opt/gate/ssim_check.py	Structural Similarity (SSIM) image comparison
shader-opt/shaders/control.glsl	Control shader used by the harness


The validation/ directory contains scripts and recorded numerical comparison results used during the v3 shader-equivalence checks.
Validation notes
The v3 change notes report that the CPU-precomputed cloud and palette terms were compared against the previous calculations, with differences around floating-point rounding in the recorded test cases. The notes also report an SSIM result of at least 0.994 for a performance-only sky shader configuration (ROAMER_REALISM=0, MTN_CEIL=0) against the original.

There are important limits to those results:
- The full application could not be run during the recorded offline validation because the Three.js dependency was unavailable.
- The shadow-map update and dynamic-resolution changes in snower_valley_phase_1.html are explicitly marked as not tested in CHANGES.md.
- The checked-in benchmark output currently contains only a control run; it does not establish a measured speedup for an optimized variant.
- The checked-in SSIM report records a variant c score of 0.6255 against a threshold of 0.98, marked as failed. Treat that report as a failed comparison, not as proof that the current optimized build passes the visual gate.
For reproducible performance claims, run the benchmark on the target hardware and browser, compare the same scene and settings, and retain the generated reports alongside the tested shader revision.
Repository Structure
.
├── snower_valley_phase_1.html
├── roamer_sky_bridge.js
├── src/
│   ├── engine/
│   │   ├── cloud_precompute.js
│   │   ├── cloud_field_uniforms.js
│   │   ├── cloud_noise_baker.js
│   │   └── sky_spectrum.js
│   └── shaders/
│       ├── fishbowl_dome.frag.glsl
│       └── cloud_shadow_chunk.glsl
├── shader-opt/
│   ├── agent/
│   │   └── optimize.py
│   ├── gate/
│   │   ├── render.mjs
│   │   ├── serve.mjs
│   │   ├── run_bench.mjs
│   │   ├── ssim_check.py
│   │   └── out/
│   ├── harness/
│   │   ├── index.html
│   │   ├── runner.js
│   │   └── bench.js
│   └── shaders/
│       └── control.glsl
├── validation/
│   ├── extract.mjs
│   ├── run_tests.mjs
│   └── equivalence_results.json
├── CHANGES.md
└── README.md
Technology
- Three.js 0.170.0 — 3D scene and rendering
- WebGL 2 — browser graphics API
- GLSL ES 3.00 — custom sky, cloud, shadow, and water shader work
- JavaScript ES modules — scene systems and shader integration
- Python / Node.js — local serving and shader tooling
Current Scope and Limitations
This repository is a browser-based graphics showcase and shader experimentation project. Visual quality and performance depend on the browser, GPU, driver, display resolution, and scene settings. The optimization reports included in the repository are test artifacts, not universal performance guarantees.

The v3 change log distinguishes between shader changes that received offline equivalence checks and application-level changes that were not tested in a complete running scene. Review CHANGES.md and the validation output before treating those application-level changes as verified.
Contributing
Suggestions, bug reports, shader experiments, and improvements are welcome.

When submitting shader changes, include:
1. The shader and scene configuration used.
2. Browser, GPU, and driver details where relevant.
3. Before/after benchmark output.
4. Visual comparison output and SSIM result, where applicable.
5. Any known visual differences or untested conditions.
Keep performance claims tied to reproducible measurements.
License
No license file was present in the supplied project archive. Until a license is added to the repository, do not assume that the code is available for reuse, modification, or redistribution. Add a LICENSE file to make the project's terms explicit.
