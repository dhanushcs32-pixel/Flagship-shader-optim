<div align="center">

<img src="docs/himachal_real_time.svg" alt="Himachal Real-Time — 3D WebGL Showcase" width="100%"/>

<br/>

# Himachal Real-Time — 3D WebGL Showcase

**A real-time, walkable Himalayan valley in your browser, plus an AI-assisted shader optimization toolkit that only keeps changes that look identical and run faster.**

<br/>

![WebGL 2](https://img.shields.io/badge/WebGL-2-990000?style=for-the-badge&logo=webgl&logoColor=white)
![Three.js](https://img.shields.io/badge/Three.js-0.170.0-000000?style=for-the-badge&logo=threedotjs&logoColor=white)
![GLSL](https://img.shields.io/badge/GLSL-ES%203.00-5586A4?style=for-the-badge&logo=opengl&logoColor=white)
![Flagsmith](https://img.shields.io/badge/Flagsmith-Feature%20Flags-6837FC?style=for-the-badge)

<br/>

### Built with

<img src="https://skillicons.dev/icons?i=js,html,css,py,nodejs,threejs,github&theme=dark" alt="JavaScript, HTML5, CSS3, Python, Node.js, Three.js, GitHub"/>

<sub>**JavaScript** · **HTML5** · **CSS3** · **Python** · **Node.js** · **Three.js** · **GLSL / WebGL 2** · **GitHub**</sub>

<br/>

[Demo video](#demo-video) · [Gallery](#gallery) · [Quick start](#quick-start-step-by-step) · [Controls](#controls) · [Optimization](#optimization-architecture) · [Shader toolkit](#the-shader-optimization-toolkit) · [Flagsmith](#flagsmith-explained-in-depth)

</div>

---

## Table of contents

1. [What is this?](#what-is-this)
2. [Demo video](#demo-video)
3. [Gallery](#gallery)
4. [Feature highlights](#feature-highlights)
5. [Optimization architecture](#optimization-architecture)
6. [Quick start (step by step)](#quick-start-step-by-step)
7. [Controls](#controls)
8. [The shader optimization toolkit](#the-shader-optimization-toolkit)
9. [Flagsmith, explained in depth](#flagsmith-explained-in-depth)
10. [How this project uses Flagsmith](#how-this-project-uses-flagsmith)
11. [Tech stack](#tech-stack)
12. [Repository structure](#repository-structure)
13. [Contributing](#contributing)
14. [License](#license)

---

## What is this?

**Himachal Real-Time** is an interactive 3D environment inspired by the Himachal Real-Time stretch of the **Beas River in Kullu, Himachal Pradesh**. It runs entirely in the browser on **Three.js 0.170.0**, **WebGL 2** and **GLSL ES 3.00**.

You can walk a 70-metre wooden boardwalk past Himachali-style cottages, autumn poplars and river-stone walls, watch the light move from midday to golden sunset to night, and look closely at a custom river shader with depth-aware water, ripples, wakes and reflections.

Alongside the scene lives a second project: a **shader optimization and validation toolkit**. An LLM agent drafts faster variants of a GLSL shader, a headless renderer captures each result, an SSIM image-similarity gate rejects anything that does not look the same, and a benchmark decides whether it is actually faster. **Nothing is promoted unless it passes both the look test and the speed test.**

> **The idea in one line:** *make a heavy real-time scene faster without making it look worse, and prove it with numbers.*

---

## Demo video

[> **Demo video:** _add your link here (YouTube, Loom, Drive, etc.)_](https://youtu.be/hS4MSL72gTg)

<!-- Replace the line above with e.g.  [![Watch the demo](docs/scene-boardwalk-vista.jpg)](https://your-video-link)  -->

---

## Gallery

### Inside the valley
Real captures from the running scene, with the in-app HUD visible.

<p align="center">
  <img src="docs/scene-boardwalk-vista.jpg" alt="Boardwalk Vista: wooden boardwalk, autumn poplars and the Beas River" width="860"/>
  <br/><sub><b>Boardwalk Vista</b> — the 70 m boardwalk running alongside the river</sub>
</p>

<p align="center">
  <img src="docs/scene-golden-sunset-boardwalk.jpg" alt="Golden V-Notch sunset over the boardwalk and river" width="860"/>
  <br/><sub><b>Golden V-Notch sunset</b> — low sun through the poplars with volumetric haze</sub>
</p>

<p align="center">
  <img src="docs/scene-sunset-dusk.jpg" alt="Dusk over the Beas River valley with a pink and purple sky" width="860"/>
  <br/><sub><b>Dusk</b> — the cottage, river and ridge under a pink and violet sky</sub>
</p>

<p align="center">
  <img src="docs/scene-riverbank.jpg" alt="Gravel riverbank with boulders and the Beas River" width="860"/>
  <br/><sub><b>Riverbank</b> — gravel bars, SDF boulders and driftwood beside the water</sub>
</p>

<p align="center">
  <img src="docs/scene-leafy-trail.jpg" alt="Leafy trail with autumn ground cover, prayer flags and a river view" width="860"/>
  <br/><sub><b>Leafy Trail</b> — autumn leaf litter, prayer flags and the valley beyond</sub>
</p>

### Himalayan PBR texture sets
Photographic 2K PBR sets for the boardwalk planks, stone retaining walls, river gravel, poplar bark, stucco, corrugated roofs and autumn ground cover.

<p align="center">
  <img src="docs/texture-gallery.jpg" alt="Himalayan PBR texture gallery" width="860"/>
</p>

### Octahedral tree impostors
Distant trees are drawn as octahedral impostors: each atlas stores the same tree from many view angles, so far-away forests stay cheap but still look three-dimensional. Species include poplar, deodar, chir pine, alder and riparian thicket.

<p align="center">
  <img src="docs/tree-impostors.jpg" alt="Octahedral impostor atlases for Himalayan tree species" width="760"/>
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

## Optimization architecture

Himachal Real-Time targets **real-time 60 FPS photorealistic rendering on integrated GPUs** (Intel Iris Xe, AMD Radeon 680M/780M), scaling cleanly to discrete GPUs, on **WebGL 2, GLSL ES 3.00 and Three.js 0.170.0 with zero build step**. This section covers how the *scene itself* is engineered to stay fast. The [shader optimization toolkit](#the-shader-optimization-toolkit) below is the separate tool for validating shader changes.

### Philosophy

Integrated GPUs are mainly constrained by **memory bandwidth**, **Special Function Unit (SFU) throughput** (`pow`, `exp`, `sin`, `cos`, `sqrt`, `atan`, division), **divergent texture-gradient stalls** and **draw-call / overdraw overhead**. Every subsystem is built around four principles:

1. **Replace transcendentals with exact algebra:** polynomial power ladders, shared `log2`/`exp2` bases, rational trigonometric identities and fused multiply-add (FMA) depth linearization.
2. **Hoist invariants to CPU or vertex stage:** per-frame weather matrices, linearized HDR palettes and inverse-projection terms are computed once per frame, not per pixel.
3. **Amortize across space and time:** 16-sample Halton TAA and spatiotemporal Interleaved Gradient Noise (IGN) paired with half/quarter/eighth-resolution cascades, alternate-frame updates and early-out bounds.
4. **Minimize geometry and memory traffic:** 1-draw-call 3D SDF-brick raymarching, octahedral/cylindrical impostors, 1-draw-call POM decals and pre-baked lookup atlases.

### Optimization summary matrix

| Subsystem | Primary technique | Replaced baseline | Primary benefit |
|---|---|---|---|
| **SDF Boulders** | 1-draw-call 64³ `R8` raymarching + 4-tap tetrahedron normal + branch-skipped `textureGrad` | 440 instanced sphere meshes (~55k tris) | 1 draw call, infinite zoom, ~20–30% less triplanar bandwidth |
| **Volumetric Clouds** | 0.5× depth-culled sky pass + TAA-alternated 6-tap cone march + power ladders | Full-res unculled volumetric march | ~4× fewer pixels + ~48% fewer light marches (+12–16 FPS) |
| **Global Illumination** | 3-cascade Radiance Cascades (1/8 → 1/4 → 1/2) + even/odd C1/C2 alternation | Full-res SSGI / static ambient | Real-time 1-bounce colored GI + AO on iGPU |
| **Far Forest** | 5,000+ 8×8 octahedral and 4K snapped 2-tri impostors | Dense 3D mountain tree meshes | ~4.52M tris reduced to ~300k in 2–4 draw calls |
| **Optical Beas River** | 0.28× frustum-culled throttled oblique reflection + baked wake/normal LUTs + `vRiverCR` | Per-frame full reflection + procedural fluid noise | ~50%+ reflection GPU savings + zero per-pixel river trig |
| **Shadows** | 12-tap Vogel PCSS with 4-tap dual early-out + throttled 2048² updates + DEM early-out | Unthrottled PCF + full 44-step DEM march | Skips 8 PCF taps in open sun/deep shade; ~45% faster DEM bake |
| **Foreground Relief** | Squared-distance early-out + hoisted `mat2` + `textureLod(..., 0.0)` + `height.png` | Per-step trig rotations + `texture2D()` in loops | Zero divergent mip stalls + crisp dry-stone POM |
| **HDR Post & TAA** | Hardware `blitFramebuffer` + FMA depth linearization + sky fast-path + single-`pow` AgX | Shader depth copy + full 9-tap/Catmull-Rom on sky | Lower fullscreen bandwidth and SFU pressure at 1080p |
| **Startup & UI** | Lazy 64³ cloud bake + 1080p DPR cap on resize + zero `backdrop-filter` blur | Eager unused 3D bake + uncapped HiDPI + CSS blur | Faster boot, lower VRAM, no Chromium compositor bottleneck |

<details>
<summary><b>1. Mathematical, algebraic and SFU optimizations (click to expand)</b></summary>

<br/>

#### Polynomial power ladders replacing `pow()`
`pow(x, y)` compiles to `exp2(y * log2(x))` on GPU SFUs. Hot fragment paths use exact multiplication chains instead:
- **Solar and Mie scattering lobes** (`src/ultra/clouds_cinematic.frag.glsl`): computes $x^2, x^4, x^8, x^9, x^{16}, x^{20}, x^{32}, x^{64}$ by repeated squaring (`sd2` through `sd64`), eliminating several SFU calls per sky pixel.
- **3-octave Beer-Lambert multi-scattering** (same file): evaluates one exponential $z = e^{-\tau \cdot \kappa / 8}$ and derives all three octaves ($z$, $z^3$, $z^8 = (z^2)^4$) with only 4 multiplications.
- **Exact Schlick Fresnel** (`beas_river_optical.js`, `sdf_boulders.js`, `roamer_sky_bridge.js`): $(1 - \mathbf{N}\cdot\mathbf{V})^5$ as $f_1 = 1 - \mathbf{N}\cdot\mathbf{V}$, $f_2 = f_1^2$, $f_2 \cdot f_2 \cdot f_1$, and $(1 - \mathbf{N}\cdot\mathbf{V})^{4.5}$ as $f_2^2 \sqrt{f_1}$.
- **Lacy foam and foliage specular** (`beas_river_optical.js`, `roamer_sky_bridge.js`): $x^{1.5}$ as `fw * sqrt(fw)` and foliage cuticle highlights $x^{24}$ via `rLs8 * rLs8 * rLs8`.

#### Shared `log2` / `exp2` base reuse
When several fractional exponents share one base, `log2` is evaluated once:
- **Sky azimuth horizon glow** (`clouds_cinematic.frag.glsl`): `logSunHoriz = log2(max(sunHorizAlign, 1e-5))` feeds horizon warm glow, cirrus rim lighting and cloud underlighting via `exp2()`.
- **River sun and moon specular glint** (`beas_river_optical.js`): one `log2(max(ndh, 1e-4))` serves both the tight sparkle lobe and the broad sunset-path lobe, and likewise for moonlight.

#### Trigonometry-free canyon sky-visibility identity
In `src/ultra/valley_shadows.js`, the 8-direction horizon-marched canyon ambient occlusion bake avoids `atan()` and `cos()` in its inner loop using the exact identity

$$\cos^2\bigl(\arctan(m)\bigr) = \frac{1}{1 + m^2}$$

where $m$ is the maximum horizon elevation slope (`maxSlope`). This removes 8 `atan()` and 8 `cos()` SFU instructions per texel.

#### Fast Henyey-Greenstein phase evaluation
`clouds_cinematic.frag.glsl` and `valley_froxels.js` evaluate the phase denominator $(1 + g^2 - 2g\cos\theta)^{-3/2}$ with a single hardware `inversesqrt`:

$$r = \frac{1}{\sqrt{\max(1 + g^2 - 2g\cos\theta,\, 10^{-4})}}, \qquad p(\cos\theta, g) = (1 - g^2)\, r^3$$

#### Curved-earth quadratic altitude expansion
In `clouds_cinematic.frag.glsl` and `fishbowl_dome.frag.glsl`, the exact spherical-shell altitude $\sqrt{(R + y_0)^2 + 2(R + y_0) d_y t + t^2} - R$ is replaced at every raymarch step by a second-order expansion (`shellHeightNorm`):

$$u = \left(\frac{t}{2R} + c_1\right) t + c_0, \qquad h = u \left(1 - \frac{u}{2R}\right)$$

This removes the per-step `sqrt()` while staying accurate across the 62 km cloud horizon.

#### Analytical froxel integration and geometric depth recurrence
In `src/ultra/valley_froxels.js`:
- **Exact step integral:** Hillaire's energy-conserving homogeneous slab integral per froxel slice, $L_{\text{step}} = \dfrac{S - S e^{-\sigma_t \Delta s}}{\sigma_t}$.
- **Geometric slice progression:** exponential depth slices $z_k = z_{\text{near}} (z_{\text{far}} / z_{\text{near}})^{k/32}$ are marched with a single multiply per slice (`z1 = z0 * uStepMul`) instead of 32 `exp2()` calls.
- **True view-ray step length:** each slice thickness is multiplied by $\sec(\theta_{\text{view}}) = \sqrt{1 + r_x^2 + r_y^2}$ (`invCosView`), so froxel extinction stays physically uniform from the viewport center to the corners.

#### Quaternion and SDF differential geometry (`src/ultra/sdf_boulders.js`)
- **Direct Rodrigues quaternion rotation:** rays enter and leave local $[-1, +1]^3$ brick space via `v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v)`, with no $3 \times 3$ matrix construction.
- **Exact inverse-transpose world normals:** under non-uniform scale $\mathbf{s}$, $\hat{\mathbf{n}}_W = \text{normalize}\bigl(\mathbf{q} \cdot (\mathbf{n}_L \odot \mathbf{s}^{-1})\bigr)$.
- **4-tap tetrahedron gradient stencil:** analytical SDF normals from 4 tetrahedral offsets instead of 6 central-difference taps, cutting 3D texture fetches by 33%.
- **2-dot hardware `gl_FragDepth`:** flat-interpolated projection rows `vProjRow2` and `vProjRow3` from the vertex shader make exact depth two `dot()` instructions.
- **Hoisted cleavage phase:** `vSeed * vec4(1.7, 2.3, 4.1, 3.1)` is pre-multiplied once per ray instead of inside every cleavage evaluation.

#### Fast depth linearization (1 FMA + 1 reciprocal)
Across `hdr_composer.js`, `gtao_ssgi.js` and `beas_river_optical.js`, the classic $(n f) / (f - d(f - n))$ becomes

$$z_{\text{view}} = \frac{1}{d \cdot A + B}, \qquad A = \frac{1}{f} - \frac{1}{n}, \quad B = \frac{1}{n}$$

with $(A, B)$ precomputed once per frame on the CPU, saving arithmetic across dozens of depth taps per pixel.

#### Color, tone mapping and TAA mathematics (`src/ultra/hdr_composer.js`)
- **Polynomial AgX sigmoid + single-`pow` sRGB transfer:** a 6th-order polynomial AgX contrast curve, with `linearToSRGB(pow(c, 2.2))` folded into one `pow(c, 0.9166667)` (saves 3 `pow()` SFUs per pixel).
- **CPU-premultiplied TAA reprojection:** `prevVP * currInvVP` is multiplied once per frame on the CPU, so per-pixel depth reprojection is a single `mat4 * vec4`.
- **Karis HDR compression and YCoCg variance clipping:** energy is compressed via $c / (1 + \max(c_r, c_g, c_b))$ to suppress fireflies in TAA and bloom prefiltering, and history is clipped to a YCoCg $\mu \pm \gamma\sigma$ box.
- **5-tap Jimenez Catmull-Rom history:** sharp bicubic history reconstruction from 5 hardware bilinear taps instead of 16 discrete fetches.

#### Trig-free hashing and CPU uniform hoisting
- **Dave Hoskins trig-free hashes** (`cloud_shadow_chunk.glsl`, `foreground_reality.js`): multiply-fract hashes replace `sin()`-based pseudo-random functions.
- **Per-frame CPU precompute** (`src/engine/cloud_field_uniforms.js`): `syncCloudPrecompute()` computes `uCloudPre0..2`, the rotated anisotropic wind matrix `uCloudPreM2`, and 11 linearized HDR sky/sun/river/froxel palette vectors once per frame, removing redundant per-fragment `pow(c, 2.2)` conversions across the scene.

</details>

<details>
<summary><b>2. Geometry, instancing and zero-polygon optimizations (click to expand)</b></summary>

<br/>

#### 1-draw-call 3D SDF-brick raymarched boulders (`src/ultra/sdf_boulders.js`)
- **Zero-polygon replacement:** 440 instanced rock meshes become ~360 instanced 12-triangle `BackSide` unit bounding boxes (immune to camera-inside-box clipping), rendered in **1 draw call**.
- **Compact 3D volume:** 8 sculpted boulder SDFs are packed into a single $64 \times 64 \times 512$ `R8` `Data3DTexture` (2.0 MB VRAM), sampled with `textureLod(..., 0.0)` and half-texel Z-clamping to prevent cross-brick trilinear bleed.
- **Adaptive trace and triplanar bandwidth reduction:** 20 raymarch steps within 38 m (10 beyond), angular granite cleavage warping only within 24 m, and branch-skipped triplanar `textureGrad` PBR fetches whenever an axis weight `tw.x/y/z < 0.02`.
- **Hardware shadows:** bit-exact Three.js `RGBADepthPacking` shadows from a lightweight 12-step `SDF_SHADOW_FRAG`, supporting both orthographic sun maps and perspective cameras.

#### Hybrid 3D GLB + octahedral / cylindrical forest (`glb_forest.js`, `octahedral_forest.js`, `kullu_irl_forest.js`)
- **Near-corridor 3D, far-valley 2-triangle quads:** instanced 3D `.glb` trees render only in the walkable corridor, while 5,000+ opposite-bank and Nagwain massif trees render as 2-triangle instanced quads (~4.52M equivalent triangles reduced to ~300k).
- **8×8 octahedral impostors:** cubic $w^3$ 3-view barycentric morphing with depth-parallax refinement gives true 3D orbital parallax on distant Deodar pines.
- **4-angle snapped 4K cylindrical billboards:** broadleaf and bush views snap to discrete 90° atlas columns for full 1024 px sharpness without multi-view ghosting.

#### 1-draw-call POM debris decals and merged static batches
- **Parallax debris atlas** (`micro_props_decals.js`): ~1,350 twigs, bark fragments, pine cones and stone chips in **1 instanced draw call**, using a 4×4 2K albedo + normal/height/AO atlas with 4-step steep POM within 17 m and **vertex-stage distance culling** (> 41.5 m) so distant decals generate zero fragments.
- **Static geometry merging** (`himachal_realtime.html`): all 28 fluted poplar trunks and 3-tier branches, cottage timber framing, window panes, driftwood logs, lanterns and post caps merge into single static draw calls, while legacy egg boulders and flat vertical grass cards are retired.

</details>

<details>
<summary><b>3. Multi-pass HDR and temporal iGPU pipeline (click to expand)</b></summary>

<br/>

#### Half-resolution depth-culled volumetric clouds (`hdr_composer.js`, `clouds_cinematic.frag.glsl`)
- **4× pixel reduction + early discard:** the $128^3 + 64^3$ volumetric cloudscape renders into a 0.5× HDR target on Layer 2. A 5-tap dilated `texelFetch` check against `opaqueRT.depthTexture` `discard`s terrain- and tree-occluded pixels before any raymarching.
- **WebGL2 feedback-loop prevention:** `opaqueRT.depthTexture` is explicitly unbound from `uSkySceneDepth` before the Layer-0 opaque pass and after the Layer-2 sky pass.
- **TAA-alternated cone light-march reuse:** the 6-tap Schneider cone light-march alternates on even/odd dense steps using `(denseHitIdx & 1) == frameParity`, cutting volumetric light-marching cost by ~48% while 16-frame Halton TAA resolves the temporal jitter.
- **2D envelope empty-space skipping and bisection:** coarse strides through empty sky, locking onto cloud footprints with 2D-only bisection before any 3D volume fetch.

#### 3-cascade screen-space Radiance Cascades GI + GTAO (`src/ultra/gtao_ssgi.js`)
- **Hierarchical spatial cascades:** Cascade 2 (1/8 res, 8 rays, long-range canyon/wall bounce), Cascade 1 (1/4 res, 4 rays, mid-range merge), Cascade 0 (1/2 res, 4 rays, tight contact AO + crevice bounce).
- **Temporal cascade alternation:** slow-changing Cascade 2 updates on even frames and Cascade 1 on odd frames, halving upper-cascade GPU time under TAA.
- **Zero-lag 1-bounce GI and bilateral upsample:** samples the current-frame `sceneRT.texture` directly (no feedback loop, no 1-frame color ghosting during fast pans) and upsamples with a 5-tap depth-aware bilateral filter.

#### Hardware depth blit, sky TAA fast-path and GPU auto-exposure (`src/ultra/hdr_composer.js`)
- **WebGL2 `gl.blitFramebuffer`:** copies full-resolution color + 24-bit depth from `opaqueRT` to `sceneRT` in hardware, preserving Hi-Z for Layer-1 water and particles.
- **TAA sky fast-path and 5-tap velocity dilation:** sky pixels (~40% of the screen) use a 5-tap cross neighborhood and a single bilinear history tap, skipping 4 diagonal color fetches and 4 Catmull-Rom taps; closest-depth dilation on scene pixels is limited to the 5-tap cross.
- **Dual-Kawase bloom + 1×1 GPU auto-exposure and autofocus:** $\log_2(\text{luma})$ is packed into the bloom prefilter alpha, and temporal EV100 auto-exposure plus smooth center-crosshair autofocus depth are computed in a 1×1 ping-pong render target with **zero CPU `readPixels` stalls**.

</details>

<details>
<summary><b>4. Shadows, reflections, water, terrain and system-level (click to expand)</b></summary>

<br/>

#### Dual early-out Vogel-disk PCSS and throttled shadow maps (`roamer_sky_bridge.js`)
- **12-tap spatiotemporal PCSS:** a 4-tap rotated blocker search plus 8-tap Vogel-disk PCF, rotated by temporal IGN, replaces standard PCF.
- **Dual early-out:** returns `1.0` when all 4 blockers and the center are sunlit and `0.0` when all are occluded, skipping all 8 PCF taps in open sun and deep shadow interiors.
- **Throttled refresh:** `renderer.shadowMap.autoUpdate = false`; the 2048² shadow map refreshes only when the sun moves or at ~4.5 Hz (0.22 s) for wind-swaying foliage.

#### Valley shadow DEM early-out and hysteresis (`src/ultra/valley_shadows.js`)
- **Static/dynamic split:** the 8-direction canyon sky-visibility AO is baked once at startup into `skyAoRT`; the 44-step alpine sun shadow pass re-bakes only when `sunDir` moves by more than 0.3° (`dot > 0.999985`).
- **Full-occlusion early-out:** the 44-step DEM horizon march breaks as soon as `maxBlockSlope >= sunSlope + penumbra`, cutting diurnal re-bake time by ~40–50%.

#### Throttled, frustum-culled oblique planar reflections (`src/ultra/beas_river_optical.js`)
- **Resolution and clipping:** planar reflections render at 0.28× HDR resolution with Lengyel (2005) oblique near-plane clipping to hardware-cull underwater geometry.
- **Frustum culling and motion-adaptive throttling:** the whole reflection pass is skipped when the Beas River AABB is outside the camera frustum, and updates every 3rd frame while moving and every 6th while idle (masked by wave-normal distortion).
- **Cached skip list:** `userData.skipReflection` meshes are cached and rescanned once every 60 reflection frames instead of traversing the scene graph every frame.
- **Pre-baked river LUTs and vertex interpolation:** a pre-baked 256×512 bow-wave/wake texture and 512² trochoidal wave-normal/foam atlas replace per-pixel fluid noise, and `vRiverCR = vec2(rc, rw)` is interpolated from the vertex shader to remove 5 trig/sqrt calls per water pixel.

#### Stall-free ground and architecture POM (`foreground_reality.js`, `roamer_sky_bridge.js`)
- **Squared-distance early-out and hoisted rotation matrices:** `injectGroundBrickWallRelief()` rejects pixels beyond 22 m via `dot(gToCam, gToCam) < 484.0` before any `sqrt()`, hoists Voronoi cell rotation matrices `R1`/`U1` out of the 6-step POM and 3-step self-shadow loops, and defers secondary cell hashing and trig until `edgeGap < 0.18`.
- **Mip-0 loop fetches and real height maps:** `relief` (dry-stone wall, boardwalk planks) and `heroBark` POM loops use `textureLod(..., 0.0)` to eliminate divergent-loop gradient stalls, and bind the real 2K `pack.stone_wall.heightMap` (`height.png`) instead of a luminance approximation.

#### Boot-time, memory and browser compositor
- **Lazy 64³ cloud volume** (`cloud_field_uniforms.js`): CPU baking of the 64³ LDR cloud volume is deferred until non-HDR mode requests it (`ensureCloudBase3D64`), avoiding wasted startup CPU and VRAM when `ultraHDR` builds the 128³ volume.
- **1080p pixel-budget DPR cap** (`himachal_realtime.html`): `calcOptimalDPR()` caps rendered pixels at 2,073,600 (1080p) and DPR ≤ 1.5 on boot and on window `resize`.
- **Zero CSS `backdrop-filter` blur:** removed from all HUD, inspector and toast overlays to avoid Chromium compositor stalls over WebGL2 canvases on Intel iGPUs.
- **PMREM and froxel idle throttling:** `valley_ibl.js` skips PMREM re-baking unless sun/sunset/night uniforms change (at intervals of at least 0.18 s), and `valley_froxels.js` halves its inject/integrate passes when the camera is stationary.

</details>

<details>
<summary><b>5. Automated validation and telemetry guardrails (click to expand)</b></summary>

<br/>

- **Visual and performance regression gate** (`shader-opt/`): headless Chrome benchmarking (`gate/run_bench.mjs`) captures mean, median and 99th-percentile frame times alongside structural-similarity validation (`gate/ssim_check.py`, target $\text{SSIM} \ge 0.98$), so optimizations keep visual equivalence.
- **Production feature flags and FPS guardrails** (`src/ultra/flagsmith_experiments.js`): tracks `render_fps_sample`, `showcase_engaged` and `inspector_or_tour_used` across A/B variants (`valley_render_experience`), with live boolean kill-switches (`enable_sdf_boulders`, `enable_radiance_cascades`, `enable_half_res_clouds`) for real-world iGPU telemetry. See also [How this project uses Flagsmith](#how-this-project-uses-flagsmith).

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

Go to **<http://localhost:8080/himachal_realtime.html>** (if you used `npx serve`, use the port it prints).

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

### Why Flagsmith fits this project

A heavy real-time 3D scene is the perfect case for runtime flags. Every GPU is different, shader changes are risky, and "does this look identical *and* run faster?" is exactly the kind of question A/B experiments are built to answer.

### Planned integration

| Flagsmith feature | Planned use in Himachal Real-Time |
|---|---|
| **Feature flags** | Gate expensive effects (froxel fog, GTAO/SSGI, Gaussian splats, lens DoF) so they can be switched off remotely if they cause trouble. |
| **Remote config** | Serve live values such as `shader_variant` (`control` / `c` / `llm_1`), `render_scale`, and the dynamic-resolution target. |
| **Segments + traits** | Send the detected GPU class (the benchmark already records a `tier`, for example `integrated`) as a trait, then give integrated GPUs the lighter shader and discrete GPUs the full one. |
| **Experimentation (A/B)** | Serve an optimized shader to a share of sessions and compare real frame times against the control before rolling it out to everyone. |
| **Flagsmith CLI / API / MCP** | Let the optimization agent **promote a winning variant by flipping a flag** instead of overwriting a source file, with the change recorded in Flagsmith's audit history and one click to roll back. |
| **Self-hosted or Cloud** | Run against Flagsmith Cloud for the demo, or self-host with Docker so the whole stack stays under your control. |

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

## Tech stack

<div align="center">

<img src="https://skillicons.dev/icons?i=js,html,css,py,nodejs,threejs&theme=dark" alt="Language and framework logos"/>

</div>

| Technology | Role |
|---|---|
| ![JavaScript](https://img.shields.io/badge/JavaScript-ES%20Modules-F7DF1E?logo=javascript&logoColor=black) | Scene systems, engine modules, shader integration |
| ![HTML5](https://img.shields.io/badge/HTML5-Entry%20page-E34F26?logo=html5&logoColor=white) | `himachal_realtime.html`, the main page and UI |
| ![CSS3](https://img.shields.io/badge/CSS3-HUD%20and%20panels-1572B6?logo=css3&logoColor=white) | On-screen controls, camera buttons, captions |
| ![GLSL](https://img.shields.io/badge/GLSL-ES%203.00-5586A4?logo=opengl&logoColor=white) | Sky, cloud, shadow and river shaders |
| ![WebGL](https://img.shields.io/badge/WebGL-2-990000?logo=webgl&logoColor=white) | Browser graphics API |
| ![Three.js](https://img.shields.io/badge/Three.js-0.170.0-000000?logo=threedotjs&logoColor=white) | 3D scene and rendering |
| ![Python](https://img.shields.io/badge/Python-3-3776AB?logo=python&logoColor=white) | Optimization agent and SSIM checker |
| ![Node.js](https://img.shields.io/badge/Node.js-render%20%26%20bench-339933?logo=nodedotjs&logoColor=white) | Headless renderer, benchmark runner, local servers |
| ![Playwright](https://img.shields.io/badge/Playwright-browser%20automation-2EAD33?logo=playwright&logoColor=white) | Drives Chromium for renders and benchmarks |
| ![Flagsmith](https://img.shields.io/badge/Flagsmith-feature%20flags-6837FC) | Feature flags, remote config, experiments |

---

## Repository structure

```text
.
├── himachal_realtime.html     # Main scene page (serve over HTTP)
├── roamer_sky_bridge.js           # Sky / cloud integration bridge
├── himachal_realtime_part2.txt        # Additional scene source (kept as a text fragment)
├── docs/                          # README banner and gallery images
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

**Made for the Himalayas and WebGL.**

<sub>Himachal Real-Time · Beas River · Kullu, Himachal Pradesh</sub>

</div>
