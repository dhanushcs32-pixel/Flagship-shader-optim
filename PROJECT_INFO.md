# PROJECT INFO: Himachal Real-Time — Beas River 3D WebGL Showcase & Engine

> **Project Name:** Himachal Real-Time — Beas River 3D WebGL Showcase (Flagship Shader Optimization Engine)  
> **Repository:** `Flagship-shader-optim`  
> **Remote Origin:** `https://github.com/dhanushcs32-pixel/Flagship-shader-optim.git`  
> **Stack:** Three.js 0.170.0, WebGL 2, GLSL ES 3.00, Vanilla ES Modules, Flagsmith Feature Experimentation, Python 3 / Node.js Tooling  
> **Target Profile:** 60 FPS Photoreal Himalayan Real-Time Simulation optimized for integrated GPUs (Intel Iris Xe / AMD Radeon 680M/780M) up to discrete desktop GPUs.

---

## 1. Executive Summary

**Himachal Real-Time** is a photorealistic, real-time 3D simulation of a Himalayan alpine riverbank corridor set along the Beas River near Nagwain in Kullu Valley, Himachal Pradesh.

The project merges advanced real-time rendering pipelines (typically found in modern deferred/clustered desktop engines) into a pure browser-based WebGL 2 engine with zero build-step overhead:
- **Zero-Polygon 3D SDF-Brick Raymarched Boulders** (12-triangle bounding boxes executing 64³ 3D Lipschitz raymarching with exact analytical normals, gl_FragDepth write, and PCSS shadows).
- **Hillaire Froxel Volumetric Mist** (32x32x32 logarithmic view-frustum fog atlas with analytical Henyey-Greenstein phase function and terrain shadow marching).
- **Temporal Radiance Cascades Screen-Space Global Illumination (SSGI) + Ground Truth Ambient Occlusion (GTAO)** over 3 angular cascades.
- **Physical Optical Water Engine** modeling anisotropic swells, Beer-Lambert depth extinction, dynamic Kelvin wake patterns, and pre-baked corridor bow-waves.
- **5-Species Octahedral Impostor Canopy & High-Fidelity Forest** (Deodar Cedar, Alder, Poplar, and Riparian Shrubs) rendering 5,000+ trees in minimal draw calls.
- **Micro-Detail Sub-System**: 3D V-curled instanced autumn leaves, Parallax Occlusion Mapped (POM) debris decals, slope-aligned mossy fallen logs, and stochastic Gaussian splats.
- **Production Experimentation Pipeline**: Integrated with **Flagsmith** for remote feature flags, live A/B testing, and real-time telemetry tracking.
- **Dedicated Shader Optimization Toolkit**: Headless testing harness, Puppeteer benchmarks, and automated SSIM validation pipelines.

---

## 2. Project Architecture & File Structure

```
Flagship/
├── himachal_realtime.html     # Primary application entry point (~5,440 lines)
├── roamer_sky_bridge.js           # Central engine coordinator & sky/lighting bridge (~2,430 lines)
├── simulate_flagsmith_experiment.mjs # Standalone Node/ESM simulator for Flagsmith feature tests
├── README.md                      # High-level overview & basic user guide
├── PROJECT_INFO.md                # (This Document) Complete architectural reference & specifications
│
├── src/
│   ├── engine/                    # Core atmospheric simulation & uniform bindings
│   │   ├── cloud_field_uniforms.js# Shared uniform table between sky dome, terrain, & water
│   │   ├── cloud_noise_baker.js   # 3D Perlin-Worley noise generator & 2D curl noise baker
│   │   └── sky_spectrum.js        # Expanding trapezoid time-of-day model & multi-etage cloud co-occurrence
│   │
│   ├── shaders/                   # Core GLSL ES 3.00 shader source files
│   │   ├── fishbowl_dome.frag.glsl# Inverted-box raymarched volumetric cloud dome
│   │   └── cloud_shadow_chunk.glsl# Slanted directional cloud shadow projection logic
│   │
│   └── ultra/                     # Ultra-realism rendering modules
│       ├── hdr_composer.js        # Multi-pass HDR pipeline: AgX tone mapping, GTAO+SSGI fusion, Froxel composite
│       ├── beas_river_optical.js  # Physical water simulation with Kelvin wakes & Beer-Lambert absorption
│       ├── sdf_boulders.js        # 3D SDF-brick procedural raymarched boulders (64³ volume)
│       ├── gaussian_splats.js     # Stochastic 3D Gaussian splatting system with depth sort & LOD
│       ├── foreground_reality.js  # 3D curled leaf litter, riverbank cobbles, & DEM corridor baking
│       ├── micro_props_decals.js  # POM debris decals & slope-aligned mossy logs/stumps
│       ├── glb_forest.js          # Hybrid forest manager: near 3D GLB instances & far impostors
│       ├── glb_mountains.js       # Massive Nagwain & Pir Panjal mountain terrain meshes with DEM sampling
│       ├── octahedral_forest.js   # Octahedral billboarding system for distant forest rendering
│       ├── kullu_irl_forest.js    # 4-angle snapped cylindrical billboard trees with natural tints
│       ├── valley_froxels.js      # 32x32x32 logarithmic frustum froxel volumetric mist
│       ├── valley_shadows.js      # Horizon-marched alpine ridge shadows & sky-visibility AO
│       ├── valley_ibl.js          # Dynamic PMREM environment map generator & lower-hemisphere river bounce
│       ├── valley_life.js         # Atmospheric motes, pollen, and drifting wind leaves
│       ├── pbr_textures.js        # Himalayan 2K PBR texture pack loader & material patcher
│       ├── clouds_ultra.js        # 128³ 3D cloud density volume builder
│       ├── gtao_ssgi.js           # Multi-cascade screen-space diffuse bounce & ambient occlusion
│       ├── flagship_showcase.js   # 4-Act cinematic tour camera spline, letterboxing & captions
│       └── flagsmith_experiments.js # Flagsmith feature flags, live polling, and FPS telemetry HUD
│
├── assets/
│   ├── impostors/                 # 4K Albedo & Normal/Depth atlases for octahedral trees
│   ├── models/                    # GLB models: Kullu massifs, Pir Panjal, Cedars, Shrubs
│   ├── props_v1/                  # 8x64 SDF boulder binary volumes & POM debris decal sheets
│   ├── splats/                    # Gaussian splat binary point sets & hero GLB meshes
│   └── textures/                  # 2K PBR textures (poplar bark, river gravel, stone masonry, foliage)
│
└── shader-opt/                    # Shader Optimization, Automation & Regression Harness
    ├── agent/optimize.py          # Python optimization agent
    ├── gate/                      # Headless render and SSIM verification gate
    ├── harness/                   # Web-based shader benchmarking runner
    └── shaders/                   # Control and optimized shader variants
```

---

## 3. Core Engine Subsystems

```mermaid
flowchart TD
    HTML[himachal_realtime.html Entry] --> RSB[roamer_sky_bridge.js Engine Coordinator]
    
    subgraph Atmosphere_Lighting [Atmosphere & Lighting]
        SkySpec[SkySpectrumController] --> CFU[cloudFieldUniforms]
        CFU --> FBD[fishbowl_dome Sky Dome]
        RSB --> VIBL[valley_ibl PMREM Dome]
        RSB --> VShad[valley_shadows Alpine Ridge Occlusion]
    end

    subgraph Geometry_Ecology [Terrain, Foliage & Geometry]
        DEM[Mountain DEM / Local Ground DEM] --> GLBM[glb_mountains]
        DEM --> GLBF[glb_forest]
        GLBF --> Octa[octahedral_forest 5-Species Impostors]
        GLBF --> Near3D[Instanced GLB Hero Trees]
        DEM --> FR[foreground_reality 3D Curled Leaves & Cobbles]
        DEM --> MP[micro_props_decals POM Decals & Logs]
        RSB --> SDFB[sdf_boulders 3D Raymarched Rocks]
        RSB --> Life[valley_life Motes & Drifting Leaves]
    end

    subgraph Water_Simulation [Water Simulation]
        RSB --> BRO[beas_river_optical]
        SDFB -. Wake Obstacles .-> BRO
    end

    subgraph MultiPass_Pipeline [Ultra HDR Rendering Pipeline]
        RSB --> HDR[hdr_composer.js]
        HDR --> Pass1[1. Opaque & Foliage Pass: G-Buffer / Depth]
        Pass1 --> Pass2[2. Depth-Culled Half-Res Sky Pass]
        Pass1 --> Pass3[3. Froxel Volumetric Marching 32x32x32]
        Pass1 --> Pass4[4. Radiance Cascades GTAO + SSGI]
        Pass1 --> Pass5[5. Optical River Water Pass]
        Pass2 & Pass3 & Pass4 & Pass5 --> Pass6[6. Composite & AgX / ACES Tone Mapping]
    end

    subgraph Live_Telemetrics [Live Controls & Telemetrics]
        Showcase[flagship_showcase 4-Act Cinema Tour]
        Flagsmith[flagsmith_experiments Feature Flags & Analytics]
    end
```

---

## 4. Key Technical Specifications

| Subsystem | Technique | Resolution / Memory | Performance Impact |
| :--- | :--- | :--- | :--- |
| **SDF Boulders** | 3D Raymarched Lipschitz SDF Bricks | 8 bricks @ 64³, binary format (~2 MB) | 1 draw call, 0 polygons added |
| **Volumetric Clouds** | 3D Raymarched Perlin-Worley Volume | 128³ 3D Texture (2 MB VRAM), rendered at 0.5x | Depth-culled to save ~60% fill-rate |
| **Volumetric Fog** | Logarithmic View-Frustum Froxels | 32x32x32 atlas (1024x32 buffer) | Real-time light-shafts and shadow evaluation |
| **Global Illumination** | Radiance Cascades 1-Bounce SSGI + GTAO | 3 cascades (1/1, 1/4, 1/8 resolution) | Screen-space diffuse bounce without RT hardware |
| **Terrain & Mountains** | 256x256 DEM + Normal/Splat Blending | 2K splatmaps & normal maps | Seamless cliff-to-ground erosion matching |
| **Far Forest** | 8x8 Octahedral Impostors + Snapped Billboards | 4K Impostor Atlases (Albedo + Depth/Normal) | Over 5,000 trees rendered in 2-4 draw calls |
| **Water Surface** | Physical Depth-Aware Extinction + Kelvin Wakes | 256x512 baked corridor wake texture | Branchless bow pillows & foam tails |
| **Tone Mapping** | AgX / ACES Film-Grade Color Transform | Full Float16 HDR pipeline | Preserves solar highlights & prevents neon clipping |
| **Experimentation** | Flagsmith Live Polling (4s cycle) | Cloud / Self-hosted REST API | Real-time feature toggle without page reload |

---

## 5. Controls & User Interactions

### Exploration & Camera
- **W / A / S / D** or **Arrow Keys**: Walk / Pan across boardwalk and trail.
- **Shift**: Fast sprint.
- **Mouse Drag** or **Pointer Lock Button**: Look around (360° pan and tilt).
- **F**: Toggle between **Grounded Walk Mode** (terrain gravity collision) and **Free-Fly Mode**.
- **E / Space**: Ascend in Free-Fly mode.
- **Q / Left Ctrl**: Descend in Free-Fly mode.

### Visual & Inspection Modes
- **1 – 5**: Teleport camera to curated vantage points:
  1. *Boardwalk Vista* (boardwalk & prayer flags)
  2. *Stone Wall and Himachali Cottage*
  3. *River Rapids & V-Notch Canyon*
  4. *Leafy Trail & Curled Autumn Leaves*
  5. *Valley Overview (Massif Panorama)*
- **G**: Instant toggle between **Midday Daylight** and **Golden Sunset**.
- **P**: Start/pause automatic 24-hour diurnal cycle.
- **K**: Toggle interactive **Sky Spectrum Control Panel** (live cloud types, sun height, and haze).
- **M**: Toggle **Clay / Albedo Inspection Mode** for geometry and lighting audits.
- **H / Cinema Button**: Enter **Cinematic Mode** (letterbox framing, captions, hides HUD).
- **T / Tour Button**: Start/stop the **4-Act Flagship Spline Tour** (64s continuous automated showcase).

---

## 6. How to Run & Develop

### Prerequisites
- Modern Web browser with **WebGL 2** support (Chrome 90+, Edge 90+, Firefox 90+, Safari 16+).
- Python 3.x or Node.js (for serving static ES modules over HTTP).

### Local Execution
```bash
# 1. Clone repository
git clone https://github.com/dhanushcs32-pixel/Flagship-shader-optim.git
cd Flagship-shader-optim

# 2. Start HTTP server (choose one)
# Option A: Python 3
python -m http.server 8080

# Option B: Node.js
npx serve . -p 8080

# 3. Open in browser
http://localhost:8080/himachal_realtime.html
```

> [!IMPORTANT]
> Never open the files via `file://`. The project relies on standard JavaScript ES module loading (`import`) and runtime fetches of `.bin`, `.glb`, and `.glsl` assets, which require an HTTP origin.

---

## 7. Experimentation & Feature Flag Configuration

The project features out-of-the-box integration with [Flagsmith](https://flagsmith.com):

- **Default Key:** Configured in `src/ultra/flagsmith_experiments.js`.
- **Query Parameter Override:** Pass custom keys directly via URL:  
  `http://localhost:8080/himachal_realtime.html?envKey=YOUR_KEY`
- **Supported Feature Flags:**
  - `valley_render_experience`: String value (`golden_sdf_ultra` or `midday_classic`).
  - `enable_sdf_boulders`: Boolean toggle for 3D raymarched rock volumes.
  - `enable_radiance_cascades`: Boolean toggle for real-time GTAO + SSGI.
  - `enable_half_res_clouds`: Boolean toggle for half-resolution depth-culled sky pass.
- **Simulation Script:**
  Run `node simulate_flagsmith_experiment.mjs` to test remote API flag retrieval and metric reporting outside the browser.

---

## 8. Shader Optimization & Regression Suite

The `shader-opt/` folder provides automated tooling for validating shader performance and visual accuracy:
- `gate/render.mjs`: Headless Chrome rendering through Puppeteer to render control and test frames.
- `gate/run_bench.mjs`: Automated frame-time benchmark capturing mean, median, and 99th percentile durations.
- `gate/ssim_check.py`: Image structural similarity (SSIM) comparator ensuring mathematical visual equivalence (target $\ge 0.98$).
- `agent/optimize.py`: Automated search and transformation script for GLSL optimizations.
