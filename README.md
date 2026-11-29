<div align="center">

<img src="docs/images/banner.svg" alt="Snower Valley — Beas River 3D WebGL Showcase" width="100%"/>

<br/>

# Snower Valley — Beas River 3D WebGL Showcase

**A real-time, walkable Himalayan valley in your browser, plus an AI-assisted shader optimization toolkit that only keeps changes that look identical and run faster.**

<br/>

![WebGL 2](https://img.shields.io/badge/WebGL-2-990000?style=for-the-badge&logo=webgl&logoColor=white)
![Three.js](https://img.shields.io/badge/Three.js-0.170.0-000000?style=for-the-badge&logo=threedotjs&logoColor=white)
![GLSL](https://img.shields.io/badge/GLSL-ES%203.00-5586A4?style=for-the-badge&logo=opengl&logoColor=white)
![Flagsmith](https://img.shields.io/badge/Flagsmith-Hackathon-6837FC?style=for-the-badge)
![Status](https://img.shields.io/badge/status-hackathon%20submission-brightgreen?style=for-the-badge)

<br/>

### Built with

<img src="https://skillicons.dev/icons?i=js,html,css,py,nodejs,threejs,github&theme=dark" alt="JavaScript, HTML5, CSS3, Python, Node.js, Three.js, GitHub"/>

<sub>**JavaScript** · **HTML5** · **CSS3** · **Python** · **Node.js** · **Three.js** · **GLSL / WebGL 2** · **GitHub**</sub>

<br/>

[Demo video](#demo-video) · [Gallery](#gallery) · [Quick start](#quick-start-step-by-step) · [Controls](#controls) · [Shader toolkit](#the-shader-optimization-toolkit) · [Flagsmith](#flagsmith-explained-in-depth) · [Hackathon submission](#hackathon-submission)

</div>

---

## Table of contents

1. [What is this?](#what-is-this)
2. [Demo video](#demo-video)
3. [Gallery](#gallery)
4. [Feature highlights](#feature-highlights)
5. [Quick start (step by step)](#quick-start-step-by-step)
6. [Controls](#controls)
7. [The shader optimization toolkit](#the-shader-optimization-toolkit)
8. [Flagsmith, explained in depth](#flagsmith-explained-in-depth)
9. [How this project uses Flagsmith](#how-this-project-uses-flagsmith)
10. [Hackathon submission](#hackathon-submission)
11. [Tech stack](#tech-stack)
12. [Repository structure](#repository-structure)
13. [Honest status and known limitations](#honest-status-and-known-limitations)
14. [Contributing](#contributing)
15. [License](#license)

---

## What is this?

**Snower Valley** is an interactive 3D environment inspired by the Snower Valley stretch of the **Beas River in Kullu, Himachal Pradesh**. It runs entirely in the browser on **Three.js 0.170.0**, **WebGL 2** and **GLSL ES 3.00**.

You can walk a 70-metre wooden boardwalk past Himachali-style cottages, autumn poplars and river-stone walls, watch the light move from midday to golden sunset to night, and look closely at a custom river shader with depth-aware water, ripples, wakes and reflections.

Alongside the scene lives a second project: a **shader optimization and validation toolkit**. An LLM agent drafts faster variants of a GLSL shader, a headless renderer captures each result, an SSIM image-similarity gate rejects anything that does not look the same, and a benchmark decides whether it is actually faster. **Nothing is promoted unless it passes both the look test and the speed test.**

> **The idea in one line:** *make a heavy real-time scene faster without making it look worse, and prove it with numbers.*

---

## Demo video

> **Demo video:** _add your link here (YouTube, Loom, Drive, etc.)_

<!-- Replace the line above with e.g.  [![Watch the demo](docs/images/scene-boardwalk-vista.jpg)](https://your-video-link)  -->

---

## Gallery

### Inside the valley
Real captures from the running scene, with the in-app HUD visible.

<p align="center">
  <img src="docs/images/scene-boardwalk-vista.jpg" alt="Boardwalk Vista: wooden boardwalk, autumn poplars and the Beas River" width="860"/>
  <br/><sub><b>Boardwalk Vista</b> — the 70 m boardwalk running alongside the river</sub>
</p>

<p align="center">
  <img src="docs/images/scene-golden-sunset-boardwalk.jpg" alt="Golden V-Notch sunset over the boardwalk and river" width="860"/>
  <br/><sub><b>Golden V-Notch sunset</b> — low sun through the poplars with volumetric haze</sub>
</p>

<p align="center">
  <img src="docs/images/scene-sunset-dusk.jpg" alt="Dusk over the Beas River valley with a pink and purple sky" width="860"/>
  <br/><sub><b>Dusk</b> — the cottage, river and ridge under a pink and violet sky</sub>
</p>

<p align="center">
  <img src="docs/images/scene-riverbank.jpg" alt="Gravel riverbank with boulders and the Beas River" width="860"/>
  <br/><sub><b>Riverbank</b> — gravel bars, SDF boulders and driftwood beside the water</sub>
</p>

<p align="center">
  <img src="docs/images/scene-leafy-trail.jpg" alt="Leafy trail with autumn ground cover, prayer flags and a river view" width="860"/>
  <br/><sub><b>Leafy Trail</b> — autumn leaf litter, prayer flags and the valley beyond</sub>
</p>

### Himalayan PBR texture sets
Photographic 2K PBR sets for the boardwalk planks, stone retaining walls, river gravel, poplar bark, stucco, corrugated roofs and autumn ground cover.

<p align="center">
  <img src="docs/images/texture-gallery.jpg" alt="Himalayan PBR texture gallery" width="860"/>
</p>

### Octahedral tree impostors
Distant trees are drawn as octahedral impostors: each atlas stores the same tree from many view angles, so far-away forests stay cheap but still look three-dimensional. Species include poplar, deodar, chir pine, alder and riparian thicket.

<p align="center">
  <img src="docs/images/tree-impostors.jpg" alt="Octahedral impostor atlases for Himalayan tree species" width="760"/>
</p>

---

## Feature highlights

| Feature | What you get |
|---|---|
| **Walkable valley** | A 70 m boardwalk, riverbanks, cottages, mountain ridges and vegetation, in grounded Walk mode or Free-Fly mode. |
| **Day to night** | Midday, golden sunset and night, or an automatic day → sunset → night cycle. |
| **Custom Beas River** | Animated, depth-aware water with multi-scale ripples, boulder bow-waves and V-wakes, reflections and fog blending. |
| **Living landscape** | Instanced autumn foliage, wind animation, scrub grass, leaf litter and drifting leaves. |
| **Volumetric clouds** | An inverted-box cloud cap with shared cloud-density logic that also casts slanted cloud shadows onto materials. |
| **Inspection tools** | Five camera presets, a Clay Inspection mode, optional lens depth-of-field and ambient audio. |
| **Shader lab** | Agent, browser harness, headless renderer, benchmark runner and SSIM comparison utility. |

<details>
<summary><b> Rendering techniques in more detail (click to expand)</b></summary>

<br/>

**Beas River shader** (`upgradeRiverMaterial`, GLSL ES 3.00)
- Depth-buffered opaque water rendering
- Multi-scale anisotropic ripples
- Branchless bow-wave forms and downstream V-wakes around boulders
- Beer–Lambert depth absorption
- Sky and cloud reflections, plus sun and moon glitter trails
- Fog blending toward the valley horizon

**Advanced rendering modules** (`src/ultra/`)
- **Screen-space lighting:** `gtao_ssgi.js` and `hdr_composer.js` provide ground-truth ambient occlusion, one-bounce colored global illumination and valley mist in a fused HDR pass
- **Volumetric fog:** `valley_froxels.js` uses a 32×32×32 frustum-aligned voxel grid
- **Clouds:** `clouds_ultra.js` generates a 128³ Perlin-Worley volume for temporally accumulated clouds
- **Image-based lighting:** `valley_ibl.js` builds a linear-HDR valley radiance dome for PMREM prefiltering
- **Shadows:** `valley_shadows.js` bakes canyon sky-visibility AO and soft alpine ridge shadows
- **Vegetation:** `octahedral_forest.js`, `glb_forest.js`, `glb_mountains.js` and `kullu_irl_forest.js` mix near 3D hero trees with far impostors
- **Nature detail:** `gaussian_splats.js` stages 2D Gaussian-splat ground cover, with `.glb` models up close
- **Rocks and ground:** `sdf_boulders.js` uses 3D signed-distance-field boulders; `foreground_reality.js` and `micro_props_decals.js` add gravel, debris and micro-shadowing
- **Atmosphere and life:** `valley_life.js` adds drifting motes and, at night, fireflies; `sky_spectrum.js` drives the sky mood through the day
- **Cinematic mode:** `flagship_showcase.js` adds a letterbox with captions and a scripted sky sweep

**Sky and cloud sharing** (`src/engine/`)
- `cloud_field_uniforms.js` is a single shared uniform table so the sky dome, terrain, roofs and buildings stay locked to the same clouds and shadows
- `cloud_noise_baker.js` bakes periodic 3D Perlin and Worley noise

</details>

---

## Quick start (step by step)

### Before you begin

- A modern browser with **WebGL 2** support (current Chrome, Edge, Firefox or Safari)
- **Git**
- **Python 3** *or* **Node.js** to run a tiny local web server
- Internet access, because the page loads **Three.js 0.170.0** from the jsDelivr CDN
- About **450 MB** of free disk space, since the repository ships its textures, splats and models

> [!IMPORTANT]
> **Do not open the HTML file by double-clicking it (`file://`).** The scene uses JavaScript ES modules and fetches GLSL files, so it **must be served over HTTP**.

### Step 1 — Clone the repository

```bash
git clone https://github.com/dhanushcs32-pixel/Flagship-shader-optim.git
cd Flagship-shader-optim
```

> Note: the repo contains about 450 MB of assets. For a faster download you can use `git clone --depth 1 …`.

### Step 2 — Start a local web server from the project root

Pick **one**:

```bash
# Option A: Python 3
python3 -m http.server 8080
```

```bash
# Option B: Node.js
npx serve .
```

### Step 3 — Open the scene

Go to **<http://localhost:8080/snower_valley_phase_1.html>** (if you used `npx serve`, use the port it prints).

### Step 4 — Explore

1. Click the canvas, or the **Pointer Lock** button, to capture the mouse and look around.
2. Walk with **W A S D** or the arrow keys. Hold **Shift** to move faster.
3. Press **1 – 5** to jump between the camera presets.
4. Press **G** for golden sunset, or **P** to run the full day → sunset → night cycle.
5. Press **M** for Clay Inspection mode, **F** to switch between Walk and Free-Fly.

### Troubleshooting

| Symptom | Fix |
|---|---|
| Blank page, errors about modules or CORS | You opened the file directly. Serve it over HTTP as in Step 2. |
| `Failed to fetch` for `.glsl` files | Start the server **from the project root**, not from inside a sub-folder. |
| Three.js fails to load | The page needs internet access to reach `cdn.jsdelivr.net`. |
| Black screen or "WebGL not supported" | Enable hardware acceleration in your browser, or update your GPU driver. |
| Low frame rate | Use a discrete GPU, close other GPU-heavy tabs and lower the browser window size. |

---

## Controls

### Movement and camera

| Input | Action |
|---|---|
| `W` `A` `S` `D` / arrow keys | Move forward, left, backward, right |
| `Shift` | Move faster |
| Click and drag / **Pointer Lock** button | Look around |
| `F` | Toggle grounded **Walk** mode and **Free-Fly** mode |
| `E` / `Space` | Move up in Free-Fly mode |
| `Q` / `Left Ctrl` | Move down in Free-Fly mode |
| On-screen D-pad | Touch movement controls for phones and tablets |

### Environment and inspection

| Input | Action |
|---|---|
| `1` – `5` | Switch camera presets |
| `G` | Toggle golden sunset and midday daylight |
| `P` | Play or pause the automatic day → sunset → night cycle |
| `K` | Open or close the Sky Spectrum control panel |
| `M` | Toggle Clay Inspection mode |
| `B` | Toggle lens depth-of-field |
| `A` | Toggle ambient audio (the same key also strafes left) |

### Camera presets

| Key | Preset |
|:---:|---|
| `1` | Boardwalk Vista |
| `2` | Stone Wall and Cottage |
| `3` | River and V-Notch |
| `4` | Leafy Trail |
| `5` | Valley Overview |

---

## The shader optimization toolkit

The `shader-opt/` folder is a small **optimize → render → compare → benchmark → promote** pipeline.

```mermaid
flowchart LR
    A[control.glsl<br/>baseline shader] --> B[LLM agent<br/>drafts variants]
    B --> C[render.mjs<br/>headless render]
    C --> D{ssim_check.py<br/>SSIM ≥ 0.98?}
    D -- no --> X[rejected]
    D -- yes --> E[run_bench.mjs<br/>GPU benchmark]
    E --> F{Faster than<br/>control?}
    F -- no --> X
    F -- yes --> G[promote winner]
```

| Path | Purpose |
|---|---|
| `shader-opt/agent/optimize.py` | Drives the loop: asks Gemini for optimized variants, then runs the gate and benchmark |
| `shader-opt/shaders/control.glsl` | The baseline (control) fragment shader |
| `shader-opt/shaders/c.glsl` | A hand-written candidate variant |
| `shader-opt/gate/render.mjs` | Renders every variant headlessly at a fixed time value |
| `shader-opt/gate/ssim_check.py` | Scores each render against the control using SSIM (default threshold **0.98**) |
| `shader-opt/gate/run_bench.mjs` | Benchmarks the control plus every variant that passed the SSIM gate |
| `shader-opt/gate/serve.mjs` | Tiny static server used by the render and benchmark scripts |
| `shader-opt/harness/` | Browser harness (`index.html`, `runner.js`, `bench.js`) |
| `shader-opt/gate/out/` | Generated renders, `report.json` and `bench.json` |

### Run it, step by step

**1. Install the tooling** (the toolkit needs Node, Python and a browser it can drive)

```bash
npm install playwright
npx playwright install chromium
pip install scikit-image numpy
```

**2. Render the variants** (writes PNGs into `shader-opt/gate/out/`)

```bash
node shader-opt/gate/render.mjs
```

**3. Run the SSIM visual gate**

```bash
python3 shader-opt/gate/ssim_check.py
# change the pass mark if you like:  SSIM_THRESH=0.99 python3 shader-opt/gate/ssim_check.py
```

**4. Benchmark everything that passed**

```bash
node shader-opt/gate/run_bench.mjs
# tune it:  BENCH_ROUNDS=5 BENCH_FRAMES=60 node shader-opt/gate/run_bench.mjs
```

> Note: the benchmark launches a **visible** Chromium window on purpose, so it measures your **real GPU** rather than a software renderer. Run it on the hardware you care about.

**5. Or run the whole loop with the agent**

```bash
# Benchmark the shaders already in shader-opt/shaders/ (no LLM call)
python3 shader-opt/agent/optimize.py --skip-draft

# Let Gemini draft two new variants first (needs an API key)
export GEMINI_API_KEY="your-key-here"
python3 shader-opt/agent/optimize.py
```

If a variant is both visually identical and faster, the agent shows the speedup and asks `Promote … ? [y/N]` before touching any live shader.

### What a result looks like

`shader-opt/gate/out/bench.json` records the GPU, compile time, median and 95th-percentile frame time, and the speedup against control:

```json
{
  "variant": "control",
  "compileMs": 1408.9,
  "medianMs": 4.5,
  "p95Ms": 5.7,
  "gpu": { "renderer": "ANGLE (Intel … Direct3D11 …)", "tier": "integrated" }
}
```

---

## Flagsmith, explained in depth

[**Flagsmith**](https://www.flagsmith.com/) is an **open-source feature management platform**. In plain words: it lets you **change how your software behaves while it is running, without deploying new code**.

### The problem it solves

Normally, shipping a feature means: merge code → deploy → hope. If something breaks, you roll back the whole release. Features go out to everybody at once, and "turn it off for just the people it is breaking" is not an option.

Flagsmith separates **deploying code** from **releasing a feature**. The code ships switched *off*, hidden behind a *flag*. You then turn it on from a dashboard: for yourself first, then 5% of users, then a beta group, then everyone. If it misbehaves, you flip it back off in seconds.

### Core concepts

| Concept | What it means |
|---|---|
| **Feature flag** | A named on/off switch (for example `new_river_shader`) that your code checks at runtime. |
| **Remote config** | A flag can also carry a **value** (a string, number or JSON), such as `quality_tier = "high"` or `ssim_threshold = 0.98`, which you change remotely. |
| **Environment** | Separate copies of every flag for *Development*, *Staging* and *Production*, each with its own key. A flag can be on in dev and off in prod. |
| **Identity** | A user or device that your app tells Flagsmith about, so each one can get personalized flag values. |
| **Trait** | A key/value attribute on an identity, such as `gpu_tier = "integrated"` or `country = "IN"`. |
| **Segment** | A group of identities defined by rules over traits, for example "all users whose `gpu_tier` is `integrated`". Flags can behave differently for a segment. |
| **Percentage rollout** | Release to a slice of users (say 10%) and widen it gradually. |
| **Multivariate flag** | One flag with several weighted values, the building block of **A/B and multivariate experiments**. |
| **Project / Organisation** | The containers that hold your environments, flags and team members. |

### What Flagsmith offers

| Capability | Why it matters |
|---|---|
| **Feature flags** | Toggle features on or off instantly, with no redeploy. |
| **Remote config** | Tune values (limits, copy, thresholds, JSON) live. |
| **Segments** | Target beta testers, regions, plans or device classes. |
| **Experimentation (A/B tests)** | Serve variants to different groups and compare outcomes with data. |
| **Flagsmith API** | Full Management API for automating everything the dashboard can do. |
| **Flagsmith CLI** | Script and automate flag operations from a terminal or CI. |
| **Flagsmith MCP server** | Lets **AI assistants and agents** manage flags through the Model Context Protocol. |
| **Flagsmith Cloud** | A hosted, managed version with a free tier. Sign up at app.flagsmith.com. |
| **Self-hosted Flagsmith** | Run the open-source platform yourself with Docker or Kubernetes, so your data and flags stay on your own infrastructure. |
| **SDKs** | Client-side: JavaScript, React, Next.js, Android, iOS, Flutter. Server-side: Python, Java, .NET, Node.js, Ruby, PHP, Go, Rust, Elixir. |
| **OpenFeature support** | Works with the vendor-neutral OpenFeature standard, so you are not locked in. |
| **Team features** | Organisations, projects, roles, audit history and integrations. |

### Why open source matters

Most of Flagsmith is released under the **BSD-3-Clause** license. You can read the code, self-host it, extend it, and contribute back. Core functionality stays open source, while some enterprise governance features need an Enterprise license. See the [Flagsmith repository](https://github.com/Flagsmith/flagsmith).

### Try it in five minutes

**Option A — Flagsmith Cloud (fastest):** sign up at <https://app.flagsmith.com/signup>, create a project, create a feature, and copy the **client-side environment key**.

**Option B — Self-hosted with Docker:**

```bash
curl -o docker-compose.yml https://raw.githubusercontent.com/Flagsmith/flagsmith/main/docker-compose.yml
docker-compose -f docker-compose.yml up
# then open http://localhost:8000 to create your admin account and first organisation
```

**Use it from JavaScript:**

```bash
npm i @flagsmith/flagsmith --save
```

```js
import flagsmith from '@flagsmith/flagsmith';

await flagsmith.init({
  environmentID: '<YOUR_CLIENT_SIDE_ENVIRONMENT_KEY>',
  cacheFlags: true,
  onChange: () => {
    if (flagsmith.hasFeature('my_cool_feature')) {
      // turn the feature on
    }
    const bannerSize = flagsmith.getValue('banner_size'); // a remote-config value
  },
});

// Optional: personalize flags per user or device
await flagsmith.identify('some-user-id');
await flagsmith.setTraits({ gpu_tier: 'integrated' });
```

**Let an AI agent manage flags (MCP):**

```json
{
  "mcpServers": {
    "flagsmith": {
      "command": "uvx",
      "args": ["--from", "git+https://github.com/Flagsmith/flagsmith.git@main#subdirectory=mcp", "flagsmith-mcp"],
      "env": {
        "FLAGSMITH_API_URL": "https://flagsmith.example.com",
        "TRANSPORT": "stdio",
        "FLAGSMITH_API_TOKEN": "<your-api-key>"
      }
    }
  }
}
```

 Docs: <https://docs.flagsmith.com> · JavaScript SDK: <https://docs.flagsmith.com/clients/javascript> · MCP server: <https://docs.flagsmith.com/deployment-self-hosting/mcp-server>

---

## How this project uses Flagsmith

> [!IMPORTANT]
> **Integration status: planned, not yet wired in.** At the time of writing, no Flagsmith SDK, CLI, API or MCP call exists in this repository's code. This section describes the intended design so reviewers can see where Flagsmith fits. Update the status table below as each piece is actually implemented.

### Why Flagsmith fits this project

A heavy real-time 3D scene is the perfect case for runtime flags. Every GPU is different, shader changes are risky, and "does this look identical *and* run faster?" is exactly the kind of question A/B experiments are built to answer.

### Planned integration

| Flagsmith feature | Planned use in Snower Valley |
|---|---|
| **Feature flags** | Gate expensive effects (froxel fog, GTAO/SSGI, Gaussian splats, lens DoF) so they can be switched off remotely if they cause trouble. |
| **Remote config** | Serve live values such as `shader_variant` (`control` / `c` / `llm_1`), `render_scale`, and the dynamic-resolution target. |
| **Segments + traits** | Send the detected GPU class (the benchmark already records a `tier`, for example `integrated`) as a trait, then give integrated GPUs the lighter shader and discrete GPUs the full one. |
| **Experimentation (A/B)** | Serve an optimized shader to a share of sessions and compare real frame times against the control before rolling it out to everyone. |
| **Flagsmith CLI / API / MCP** | Let the optimization agent **promote a winning variant by flipping a flag** instead of overwriting a source file, with the change recorded in Flagsmith's audit history and one click to roll back. |
| **Self-hosted or Cloud** | Run against Flagsmith Cloud for the demo, or self-host with Docker so the whole stack stays under your control. |

### Integration status

| Piece | Status |
|---|---|
| Flagsmith project and environment created | To do |
| JavaScript SDK initialised in the scene | To do |
| Feature flags gating expensive passes | To do |
| Remote-config `shader_variant` | To do |
| GPU-tier trait and segment | To do |
| A/B experiment on shader variants | To do |
| Agent promotes variants via CLI / API / MCP | To do |

### Sketch of the scene-side wiring

```js
// Illustrative only. Not yet present in the codebase.
import flagsmith from '@flagsmith/flagsmith';

await flagsmith.init({ environmentID: FLAGSMITH_ENV_ID, cacheFlags: true });
await flagsmith.identify(sessionId);
await flagsmith.setTraits({ gpu_tier: detectGpuTier(renderer) });

const useFroxelFog = flagsmith.hasFeature('froxel_fog');
const shaderVariant = flagsmith.getValue('shader_variant') ?? 'control';
```

---

## Hackathon submission

This repository is an entry for the **Flagsmith hackathon**. The submission form asks for the following.

### What gets submitted

| Requirement | Where it lives |
|---|---|
| A public GitHub repository | <https://github.com/dhanushcs32-pixel/Flagship-shader-optim> |
| A README with setup steps and how Flagsmith was used | You are reading it: [Quick start](#quick-start-step-by-step) and [How this project uses Flagsmith](#how-this-project-uses-flagsmith) |
| A short demo video | [Demo video](#demo-video) (add the link above) |
| The tracks you are entering | See below |

### Tracks

| Track | Entering? |
|---|---|
| **[Track 1] Test Something Real** | To confirm |
| **[Track 2] AI Agents and Feature Flags** | To confirm |
| **[Track 3] Build on Open Source Flagsmith** | To confirm |
| **[Track 4] Flagsmith Agent Skills** | To confirm |

### Which parts of Flagsmith

| Part | Used? |
|---|---|
| Feature flags | To confirm |
| Experimentation (A/B tests) | To confirm |
| Segments | To confirm |
| Remote config | To confirm |
| Flagsmith CLI | To confirm |
| Flagsmith API | To confirm |
| Flagsmith MCP server | To confirm |
| Self-hosted Flagsmith | To confirm |
| Flagsmith Cloud | To confirm |

> Tick these only for what is genuinely implemented and visible in the code, and keep them in step with the [integration status](#integration-status) table.

### One-paragraph project description

*What did you build, and what problem does it solve?* Snower Valley is a real-time WebGL 2 recreation of the Beas River valley, paired with a toolkit that uses an LLM to draft faster GLSL shaders and then verifies each one with a headless render, an SSIM visual-equivalence gate and a GPU benchmark. It is for graphics developers and web-3D teams who want to cut frame time without silently changing how the scene looks. The scene is the workload, the toolkit is the safety net, and feature flags are the natural way to roll a verified optimization out gradually.

---

## Tech stack

<div align="center">

<img src="https://skillicons.dev/icons?i=js,html,css,py,nodejs,threejs&theme=dark" alt="Language and framework logos"/>

</div>

| Technology | Role |
|---|---|
| ![JavaScript](https://img.shields.io/badge/JavaScript-ES%20Modules-F7DF1E?logo=javascript&logoColor=black) | Scene systems, engine modules, shader integration |
| ![HTML5](https://img.shields.io/badge/HTML5-Entry%20page-E34F26?logo=html5&logoColor=white) | `snower_valley_phase_1.html`, the main page and UI |
| ![CSS3](https://img.shields.io/badge/CSS3-HUD%20and%20panels-1572B6?logo=css3&logoColor=white) | On-screen controls, camera buttons, captions |
| ![GLSL](https://img.shields.io/badge/GLSL-ES%203.00-5586A4?logo=opengl&logoColor=white) | Sky, cloud, shadow and river shaders |
| ![WebGL](https://img.shields.io/badge/WebGL-2-990000?logo=webgl&logoColor=white) | Browser graphics API |
| ![Three.js](https://img.shields.io/badge/Three.js-0.170.0-000000?logo=threedotjs&logoColor=white) | 3D scene and rendering |
| ![Python](https://img.shields.io/badge/Python-3-3776AB?logo=python&logoColor=white) | Optimization agent and SSIM checker |
| ![Node.js](https://img.shields.io/badge/Node.js-render%20%26%20bench-339933?logo=nodedotjs&logoColor=white) | Headless renderer, benchmark runner, local servers |
| ![Playwright](https://img.shields.io/badge/Playwright-browser%20automation-2EAD33?logo=playwright&logoColor=white) | Drives Chromium for renders and benchmarks |
| ![Flagsmith](https://img.shields.io/badge/Flagsmith-feature%20flags-6837FC) | Feature flags, remote config, experiments (see [status](#integration-status)) |

---

## Repository structure

```text
.
├── snower_valley_phase_1.html     # Main scene page (serve over HTTP)
├── roamer_sky_bridge.js           # Sky / cloud integration bridge
├── snower_valley_part2.txt        # Additional scene source (kept as a text fragment)
├── docs/
│   └── images/                    # README banner and gallery images
├── src/
│   ├── engine/                    # Cloud uniforms, noise baking, sky spectrum
│   ├── shaders/                   # fishbowl_dome.frag.glsl, cloud_shadow_chunk.glsl
│   └── ultra/                     # GTAO/SSGI, HDR composer, froxel fog, clouds, IBL,
│                                  #   shadows, forests, splats, SDF boulders, river optics…
├── shader-opt/
│   ├── agent/optimize.py          # LLM-driven optimization loop
│   ├── shaders/                   # control.glsl (baseline) + candidate variants
│   ├── gate/                      # render.mjs, ssim_check.py, run_bench.mjs, serve.mjs, out/
│   └── harness/                   # Browser benchmark harness
└── assets/
    ├── textures/                  # 2K Himalayan PBR + foliage sets
    ├── impostors/                 # Octahedral tree impostor atlases
    ├── models/                    # Mountain and tree .glb models
    ├── splats/                    # Gaussian-splat ground cover
    └── props_v1/                  # Debris decals and micro props
```

---

## Honest status and known limitations

Good engineering means saying what has and has not been proven.

- **No measured speedup yet.** The checked-in `bench.json` contains only a control run (about 4.5 ms median on an Intel integrated GPU). It does not demonstrate a faster optimized variant.
- **The checked-in SSIM report is a failure.** Variant `c` scored **0.6255** against a **0.98** threshold, so it was correctly rejected. Treat it as proof the gate works, not as a passing optimization.
- **Flagsmith is not integrated in code yet.** See the [integration status](#integration-status) table.
- **The promote step needs a `build` script.** `optimize.py` runs `npm run build` after promotion, but this repository has no `package.json`. Add one (or adjust the script) before relying on that step.
- **No pinned dependencies.** Playwright, scikit-image and numpy are installed manually. Add a `package.json` and `requirements.txt` for reproducible setups.
- **Needs internet for Three.js.** The page loads it from a CDN.
- **Results vary by hardware.** Performance depends on the browser, GPU, driver, resolution and settings.

For any performance claim, run the benchmark on the target hardware and browser, compare the same scene and settings, and keep the generated reports with the shader revision you tested.

---

## Contributing

Suggestions, bug reports, shader experiments and improvements are welcome. When you submit a shader change, please include:

1. The shader and scene configuration used
2. Browser, GPU and driver details where relevant
3. Before/after benchmark output
4. Visual comparison output and the SSIM result
5. Any known visual differences or untested conditions

Keep performance claims tied to reproducible measurements.

---

## License

No license file is currently included in this repository. Until one is added, do not assume the code is available for reuse, modification or redistribution. Add a `LICENSE` file to make the terms explicit.

---

<div align="center">

**Made for the Himalayas, WebGL, and the Flagsmith hackathon.**

<sub>Snower Valley · Beas River · Kullu, Himachal Pradesh</sub>

</div>
