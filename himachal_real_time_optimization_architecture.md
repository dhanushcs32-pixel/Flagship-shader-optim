# Himachal Real-Time — Beas River: Optimization & Engineering Reference

> **Repository:** `Flagship-shader-optim`  
> **Entry Point:** `himachal_realtime.html` · `roamer_sky_bridge.js`  
> **Rendering Stack:** WebGL 2, GLSL ES 3.00, Three.js 0.170.0 (zero build step)  
> **Target Profile:** Real-time 60 FPS photorealistic rendering on integrated GPUs (Intel Iris Xe, AMD Radeon 680M/780M) scaling cleanly to discrete GPUs.

---

## 1. Optimization Philosophy

Integrated GPUs are primarily constrained by **memory bandwidth**, **Special Function Unit (SFU) throughput** (`pow`, `exp`, `sin`, `cos`, `sqrt`, `atan`, division), **divergent texture-gradient stalls**, and **draw-call / overdraw overhead**. Every subsystem in Himachal Real-Time is engineered around four core principles:

1. **Replace transcendentals with exact algebra:** Use polynomial power ladders, shared `log2`/`exp2` bases, rational trigonometric identities, and fused multiply-add (FMA) depth linearization.
2. **Hoist invariants to CPU or vertex stage:** Precompute per-frame weather matrices, linearized HDR palettes, and inverse projection terms once per frame rather than per pixel.
3. **Amortize across space and time:** Pair 16-sample Halton TAA and spatiotemporal Interleaved Gradient Noise (IGN) with half/quarter/eighth-resolution cascades, alternate-frame updates, and early-out bounds.
4. **Minimize geometry & memory traffic:** Replace dense polygon meshes with 1-draw-call 3D SDF-brick raymarching, octahedral/cylindrical impostors, 1-draw-call POM decals, and pre-baked lookup atlases.

---

## 2. Mathematical, Algebraic & SFU Optimizations

### 2.1 Polynomial Power Ladders Replacing `pow()` SFUs
Transcendental `pow(x, y)` compiles to `exp2(y * log2(x))` on GPU SFUs. Hot fragment paths replace `pow()` with exact multiplication chains:
* **Solar & Mie Scattering Lobes (`src/ultra/clouds_cinematic.frag.glsl`):** Computes $x^2, x^4, x^8, x^9, x^{16}, x^{20}, x^{32}, x^{64}$ via repeated squaring (`sd2` through `sd64`), eliminating multiple SFU calls per sky pixel.
* **3-Octave Beer-Lambert Multi-Scattering (`src/ultra/clouds_cinematic.frag.glsl`):** Evaluates a single exponential $z = e^{-\tau \cdot \kappa / 8}$ and derives all three scattering octaves ($z$, $z^3$, and $z^8 = (z^2)^4$) using only 4 multiplications.
* **Exact Schlick Fresnel (`beas_river_optical.js`, `sdf_boulders.js`, `roamer_sky_bridge.js`):** Evaluates $(1 - \mathbf{N}\cdot\mathbf{V})^5$ as $f_1 = 1 - \mathbf{N}\cdot\mathbf{V}$, $f_2 = f_1^2$, $f_2 \cdot f_2 \cdot f_1$, and $(1 - \mathbf{N}\cdot\mathbf{V})^{4.5}$ as $f_2^2 \sqrt{f_1}$.
* **Lacy Foam & Foliage Specular (`beas_river_optical.js`, `roamer_sky_bridge.js`):** Computes $x^{1.5}$ as `fw * sqrt(fw)` and foliage cuticle highlights $x^{24}$ via `rLs8 * rLs8 * rLs8`.

### 2.2 Shared `log2` / `exp2` Base Reuse
When multiple arbitrary fractional exponents share the same base, `log2` is evaluated once and reused:
* **Sky Azimuth Horizon Glow (`clouds_cinematic.frag.glsl`):** Computes `logSunHoriz = log2(max(sunHorizAlign, 1e-5))` once and feeds it into horizon warm glow, cirrus rim lighting, and cloud underlighting via `exp2()`.
* **River Sun & Moon Specular Glint (`beas_river_optical.js`):** Shares a single `log2(max(ndh, 1e-4))` across both the tight sparkle lobe and broad sunset path lobe (and likewise for moonlight).

### 2.3 Trigonometry-Free Canyon Sky-Visibility Identity
In `src/ultra/valley_shadows.js`, baking 8-direction horizon-marched canyon ambient occlusion avoids `atan()` and `cos()` inside the inner loop using the exact identity:
$$\cos^2\bigl(\arctan(m)\bigr) = \frac{1}{1 + m^2}$$
where $m$ is the maximum horizon elevation slope (`maxSlope`). This removes 8 `atan()` and 8 `cos()` SFU instructions per texel.

### 2.4 Fast Henyey-Greenstein Phase Evaluation
Both `clouds_cinematic.frag.glsl` and `valley_froxels.js` evaluate the Henyey-Greenstein phase denominator $(1 + g^2 - 2g\cos\theta)^{-3/2}$ using a single hardware `inversesqrt`:
$$r = \frac{1}{\sqrt{\max(1 + g^2 - 2g\cos\theta,\, 10^{-4})}}, \qquad p(\cos\theta, g) = (1 - g^2)\, r^3$$

### 2.5 Curved-Earth Quadratic Altitude Expansion
In `clouds_cinematic.frag.glsl` and `fishbowl_dome.frag.glsl`, computing exact spherical-shell altitude $\sqrt{(R + y_0)^2 + 2(R + y_0) d_y t + t^2} - R$ at every raymarch step is replaced by a second-order expansion (`shellHeightNorm`):
$$u = \left(\frac{t}{2R} + c_1\right) t + c_0, \qquad h = u \left(1 - \frac{u}{2R}\right)$$
This eliminates per-step `sqrt()` calls while remaining accurate across the $62\text{ km}$ cloud horizon.

### 2.6 Analytical Froxel Integration & Geometric Depth Recurrence
In `src/ultra/valley_froxels.js`:
* **Exact Step Integral:** Uses Hillaire's energy-conserving homogeneous slab integral per froxel slice:
  $$L_{\text{step}} = \frac{S - S e^{-\sigma_t \Delta s}}{\sigma_t}$$
* **Geometric Slice Progression:** Exponential depth slices $z_k = z_{\text{near}} (z_{\text{far}} / z_{\text{near}})^{k/32}$ are marched with a single multiply per slice (`z1 = z0 * uStepMul`) instead of 32 `exp2()` calls.
* **True View-Ray Step Length:** Multiplies each slice thickness by $\sec(\theta_{\text{view}}) = \sqrt{1 + r_x^2 + r_y^2}$ (`invCosView`) so froxel extinction remains physically uniform from viewport center to corners.

### 2.7 Quaternion & SDF Differential Geometry (`src/ultra/sdf_boulders.js`)
* **Direct Rodrigues Quaternion Rotation:** Rotates rays into and out of local $[-1, +1]^3$ brick space via `v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v)` with zero $3 \times 3$ matrix construction.
* **Exact Inverse-Transpose World Normals:** Under non-uniform boulder scaling $\mathbf{s} = (s_x, s_y, s_z)$, world normals are computed directly as $\hat{\mathbf{n}}_W = \text{normalize}\bigl(\mathbf{q} \cdot (\mathbf{n}_L \odot \mathbf{s}^{-1})\bigr)$.
* **4-Tap Tetrahedron Gradient Stencil:** Evaluates analytical SDF surface normals using 4 tetrahedral offsets instead of 6 central-difference taps—cutting 3D texture fetches by $33\%$.
* **2-Dot Hardware `gl_FragDepth`:** Passes flat-interpolated projection matrix rows `vProjRow2` and `vProjRow3` from the vertex shader so exact hardware depth requires only two `dot()` instructions.
* **Hoisted Cleavage Phase:** Pre-multiplies `vSeed * vec4(1.7, 2.3, 4.1, 3.1)` once per ray instead of inside every cleavage evaluation.

### 2.8 Fast Depth Linearization (1 FMA + 1 Reciprocal)
Across `hdr_composer.js`, `gtao_ssgi.js`, and `beas_river_optical.js`, depth linearization is reformulated from $(n f) / (f - d(f - n))$ into:
$$z_{\text{view}} = \frac{1}{d \cdot A + B}, \qquad A = \frac{1}{f} - \frac{1}{n}, \quad B = \frac{1}{n}$$
with $(A, B)$ precomputed once per frame on CPU, saving arithmetic across dozens of depth taps per pixel.

### 2.9 Color, Tone Mapping & TAA Mathematics (`src/ultra/hdr_composer.js`)
* **Polynomial AgX Sigmoid + Single-`pow` sRGB Transfer:** Uses a 6th-order polynomial AgX contrast curve and folds `linearToSRGB(pow(c, 2.2))` into a single `pow(c, 0.9166667)` (saving 3 `pow()` SFUs per screen pixel).
* **CPU-Premultiplied TAA Reprojection:** Multiplies `prevVP * currInvVP` once per frame on CPU so depth reprojection per pixel is a single `mat4 * vec4`.
* **Karis HDR Compression & YCoCg Variance Clipping:** Compresses HDR energy via $c / (1 + \max(c_r, c_g, c_b))$ to suppress firefly aliasing in both TAA and bloom prefiltering, and clips history inside a YCoCg $\mu \pm \gamma\sigma$ bounding box.
* **5-Tap Jimenez Catmull-Rom History Reconstruction:** Reconstructs sharp bicubic TAA history using 5 hardware bilinear taps instead of 16 discrete fetches.

### 2.10 Trig-Free Hashing & CPU Uniform Hoisting
* **Dave Hoskins Trig-Free Hashes (`cloud_shadow_chunk.glsl`, `foreground_reality.js`):** Replaces `sin()`-based pseudo-random hashes with multiply-fract integer-style hashes, avoiding trig SFUs across ground relief and cloud noise.
* **Per-Frame CPU Precomputation (`src/engine/cloud_field_uniforms.js`):** `syncCloudPrecompute()` computes `uCloudPre0..2`, the rotated anisotropic wind matrix `uCloudPreM2`, and 11 linearized HDR sky/sun/river/froxel palette vectors once per frame on CPU, removing redundant per-fragment `pow(c, 2.2)` conversions across every shader in the scene.

---

## 3. Geometry, Instancing & Zero-Polygon Optimizations

### 3.1 1-Draw-Call 3D SDF-Brick Raymarched Boulders (`src/ultra/sdf_boulders.js`)
* **Zero-Polygon Replacement:** Replaces 440 instanced rock meshes with ~360 instanced 12-triangle `BackSide` unit bounding boxes (immune to camera-inside-box clipping) rendered in **1 draw call**.
* **Compact 3D Volume:** Packs 8 distinct sculpted boulder SDFs into a single $64 \times 64 \times 512$ `R8` `Data3DTexture` ($2.0\text{ MB}$ VRAM) sampled with `textureLod(..., 0.0)` and half-texel Z-clamping to prevent cross-brick trilinear bleed.
* **Adaptive Trace & Triplanar Bandwidth Reduction:** Runs 20 raymarch steps within $38\text{ m}$ (10 steps beyond), enables angular granite cleavage warping strictly within $24\text{ m}$, and branch-skips triplanar `textureGrad` PBR fetches whenever an axis weight `tw.x/y/z < 0.02`.
* **Hardware Shadows:** Casts bit-exact Three.js `RGBADepthPacking` shadows via a lightweight 12-step `SDF_SHADOW_FRAG` supporting both orthographic sun maps and perspective cameras.

### 3.2 Hybrid 3D GLB + Octahedral / Cylindrical Forest (`glb_forest.js`, `octahedral_forest.js`, `kullu_irl_forest.js`)
* **Near-Corridor 3D, Far-Valley 2-Tri Quads:** Instanced 3D `.glb` trees render strictly in the walkable corridor, while 5,000+ opposite-bank and Nagwain massif trees render as 2-triangle instanced quads (~4.52M equivalent triangles reduced to ~300k).
* **8×8 Octahedral Impostors:** Uses cubic $w^3$ 3-view barycentric morphing with depth-parallax refinement for true 3D orbital parallax on distant Deodar pines.
* **4-Angle Snapped 4K Cylindrical Billboards:** Snaps broadleaf/bush views to discrete $90^\circ$ atlas columns for full 1024px sharpness without multi-view ghosting.

### 3.3 1-Draw-Call POM Debris Decals & Merged Static Batches
* **Parallax Debris Atlas (`micro_props_decals.js`):** Renders ~1,350 twigs, bark fragments, pine cones, and stone chips in **1 instanced draw call** using a $4 \times 4$ 2K albedo + normal/height/AO atlas with 4-step steep POM within $17\text{ m}$ and **vertex-stage distance culling** (`> 41.5m`) so distant decals generate zero fragments.
* **Static Geometry Merging (`himachal_realtime.html`):** Merges all 28 fluted poplar trunks and 3-tier branches, cottage timber framing, window panes, driftwood logs, lanterns, and post caps into single static draw calls, while retiring legacy egg boulders and flat vertical grass cards.

---

## 4. Multi-Pass HDR & Temporal iGPU Pipeline Optimizations

### 4.1 Half-Resolution Depth-Culled Volumetric Clouds (`hdr_composer.js`, `clouds_cinematic.frag.glsl`)
* **4× Pixel Reduction + Early Discard:** Renders the $128^3 + 64^3$ volumetric cloudscape into a $0.5\times$ HDR target on Layer 2, performing a 5-tap dilated `texelFetch` check against `opaqueRT.depthTexture` to `discard` terrain- and tree-occluded pixels before any raymarching begins.
* **WebGL2 Feedback-Loop Prevention:** Explicitly unbinds `opaqueRT.depthTexture` from `uSkySceneDepth` before the Layer-0 opaque pass and after the Layer-2 sky pass.
* **TAA-Alternated Cone Light-March Reuse:** Alternates the 6-tap Schneider cone light-march on even/odd dense steps using `(denseHitIdx & 1) == frameParity`, cutting volumetric light-marching cost by ~48% while 16-frame Halton TAA resolves the temporal jitter cleanly.
* **2D Envelope Empty-Space Skipping & Bisection:** Strides coarsely through empty sky and locks onto cloud footprints with 2D-only bisection before stepping into 3D volume fetches.

### 4.2 3-Cascade Screen-Space Radiance Cascades GI + GTAO (`src/ultra/gtao_ssgi.js`)
* **Hierarchical Spatial Cascades:** Splits screen-space GI and AO across three cascades: Cascade 2 ($1/8$ res, 8 rays, long-range canyon/wall bounce), Cascade 1 ($1/4$ res, 4 rays, mid-range merge), and Cascade 0 ($1/2$ res, 4 rays, tight contact AO + crevice bounce).
* **Temporal Cascade Alternation:** Alternates slow-changing Cascade 2 (even frames) and Cascade 1 (odd frames), halving upper-cascade GPU time under TAA.
* **Zero-Lag 1-Bounce GI & Bilateral Upsample:** Samples current-frame `sceneRT.texture` directly (zero feedback loop, zero 1-frame color-ghosting during fast camera pans) and upsamples to full resolution via a 5-tap depth-aware bilateral filter.

### 4.3 Hardware Depth Blit, Sky TAA Fast-Path & GPU Auto-Exposure (`src/ultra/hdr_composer.js`)
* **WebGL2 `gl.blitFramebuffer`:** Copies full-resolution color + 24-bit depth from `opaqueRT` to `sceneRT` in hardware, preserving Hi-Z for Layer-1 water and particles.
* **TAA Sky Fast-Path & 5-Tap Velocity Dilation:** Uses a 5-tap cross neighborhood and single bilinear history tap on sky pixels (~40% of screen), skipping 4 diagonal color fetches and 4 Catmull-Rom taps, and limits closest-depth dilation to the 5-tap cross on scene pixels.
* **Dual-Kawase Bloom + $1 \times 1$ GPU Auto-Exposure/Autofocus:** Packs $\log_2(\text{luma})$ into bloom prefilter alpha and computes temporal EV100 auto-exposure plus smooth center-crosshair autofocus depth in a $1 \times 1$ ping-pong render target with **zero CPU `readPixels` stalls**.

---

## 5. Shadows, Reflections, Water, Terrain & System-Level Optimizations

### 5.1 Dual Early-Out Vogel-Disk PCSS & Throttled Shadow Maps (`roamer_sky_bridge.js`)
* **12-Tap Spatiotemporal PCSS:** Replaces standard PCF with a 4-tap rotated blocker search + 8-tap Vogel-disk PCF filter rotated by temporal IGN.
* **Dual Early-Out:** Immediately returns `1.0` when all 4 blockers + center are sunlit and `0.0` when all 4 blockers + center are occluded, skipping all 8 PCF taps on open sun and deep shadow interiors.
* **Throttled Refresh:** Sets `renderer.shadowMap.autoUpdate = false` and refreshes the $2048^2$ shadow map only when the sun moves or at ~4.5 Hz (`0.22s`) for wind-swaying foliage.

### 5.2 Valley Shadow DEM Early-Out & Hysteresis (`src/ultra/valley_shadows.js`)
* **Static/Dynamic Split:** Bakes 8-direction canyon sky-visibility AO once at startup into `skyAoRT`, and only re-bakes the 44-step alpine sun shadow pass when `sunDir` moves by $> 0.3^\circ$ (`dot > 0.999985`).
* **Full-Occlusion Early-Out:** Breaks out of the 44-step DEM horizon march as soon as `maxBlockSlope >= sunSlope + penumbra`, cutting diurnal re-bake time by ~40–50%.

### 5.3 Throttled & Frustum-Culled Oblique Planar Reflections (`src/ultra/beas_river_optical.js`)
* **Resolution & Clipping:** Renders planar reflections at $0.28\times$ HDR resolution with Lengyel (2005) oblique near-plane clipping to hardware-cull underwater geometry.
* **Frustum Culling & Motion-Adaptive Throttling:** Skips the entire reflection pass when the Beas River AABB is outside the camera frustum; updates every 3rd frame while moving and every 6th frame while idle (masked by wave normal distortion).
* **Cached Skip List:** Caches `userData.skipReflection` meshes and rescans only once every 60 reflection frames instead of traversing the scene graph every frame.
* **Pre-Baked River LUTs & Vertex Interpolation:** Replaces per-pixel fluid noise with a pre-baked $256 \times 512$ bow-wave/wake texture and $512^2$ trochoidal wave-normal/foam atlas, and interpolates `vRiverCR = vec2(rc, rw)` from the vertex shader to remove 5 trig/sqrt calls per water pixel.

### 5.4 Stall-Free Ground & Architecture POM (`foreground_reality.js`, `roamer_sky_bridge.js`)
* **Squared-Distance Early-Out & Hoisted Rotation Matrices:** `injectGroundBrickWallRelief()` rejects pixels beyond $22\text{ m}$ via `dot(gToCam, gToCam) < 484.0` before calling `sqrt()`, hoists Voronoi cell rotation matrices `R1`/`U1` out of the 6-step POM and 3-step self-shadow loops, and defers secondary cell hashing/trig until `edgeGap < 0.18`.
* **Mip-0 Loop Fetches & Real Height Maps:** `relief` (dry-stone wall, boardwalk planks) and `heroBark` POM loops use `textureLod(..., 0.0)` to eliminate divergent-loop gradient stalls, and bind the real 2K `pack.stone_wall.heightMap` (`height.png`) instead of luminance approximation.

### 5.5 Boot-Time, Memory & Browser Compositor Optimizations
* **Lazy $64^3$ Cloud Volume Allocation (`cloud_field_uniforms.js`):** Defers CPU baking of the $64^3$ LDR cloud volume until non-HDR mode actually requests it (`ensureCloudBase3D64`), avoiding wasted startup CPU and VRAM when `ultraHDR` builds the $128^3$ volume.
* **1080p Pixel-Budget DPR Cap (`himachal_realtime.html`):** `calcOptimalDPR()` caps total rendered pixels at $2{,}073{,}600\text{ px}$ (1080p) and $\text{DPR} \le 1.5$ on both boot and window `resize`.
* **Zero CSS `backdrop-filter` Blur:** Removes `backdrop-filter: blur()` from all HUD, inspector, and toast overlays to prevent Chromium compositor stalls over WebGL2 canvases on Intel iGPUs.
* **PMREM & Froxel Idle Throttling:** `valley_ibl.js` skips PMREM re-baking unless sun/sunset/night uniforms change (capped at $\ge 0.18\text{ s}$ intervals), and `valley_froxels.js` halves inject/integrate passes when the camera is stationary.

---

## 6. Optimization Summary Matrix

| Subsystem | Primary Technique | Replaced Baseline | Primary Benefit |
| :--- | :--- | :--- | :--- |
| **SDF Boulders** | 1-draw-call $64^3$ `R8` raymarching + 4-tap tet normal + branch-skipped `textureGrad` | 440 instanced sphere meshes (~55k tris) | 1 draw call, infinite zoom, ~20–30% less triplanar bandwidth |
| **Volumetric Clouds** | $0.5\times$ depth-culled sky pass + TAA-alternated 6-tap cone march + power ladders | Full-res unculled volumetric march | ~4× fewer pixels + ~48% fewer light marches (+12–16 FPS) |
| **Global Illumination** | 3-cascade Radiance Cascades ($1/8 \to 1/4 \to 1/2$) + even/odd C1/C2 alternation | Full-res SSGI / static ambient | Real-time 1-bounce colored GI + AO on iGPU |
| **Far Forest** | 5,000+ 8×8 octahedral & 4K snapped 2-tri impostors | Dense 3D mountain tree meshes | ~4.52M tris reduced to ~300k in 2–4 draw calls |
| **Optical Beas River** | $0.28\times$ frustum-culled throttled oblique reflection + baked wake/normal LUTs + `vRiverCR` | Per-frame full reflection + procedural fluid noise | ~50%+ reflection GPU savings + zero per-pixel river trig |
| **Shadows** | 12-tap Vogel PCSS with 4-tap dual early-out + throttled $2048^2$ updates + DEM early-out | Unthrottled PCF + full 44-step DEM march | Skips 8 PCF taps in open sun/deep shade; ~45% faster DEM bake |
| **Foreground Relief** | Squared-distance early-out + hoisted `mat2` + `textureLod(..., 0.0)` + `height.png` | Per-step trig rotations + `texture2D()` in loops | Zero divergent mip stalls + crisp dry-stone POM |
| **HDR Post & TAA** | Hardware `blitFramebuffer` + FMA depth linearization + sky fast-path + single-`pow` AgX | Shader depth copy + full 9-tap/Catmull-Rom on sky | Lower fullscreen bandwidth & SFU pressure at 1080p |
| **Startup & UI** | Lazy $64^3$ cloud bake + 1080p DPR cap on resize + zero `backdrop-filter` blur | Eager unused 3D bake + uncapped HiDPI + CSS blur | Faster boot, lower VRAM, no Chromium compositor bottleneck |

---

## 7. Automated Validation & Telemetry Guardrails

* **Visual & Performance Regression Gate (`shader-opt/`):** Automated headless Chrome benchmarking (`gate/run_bench.mjs`) captures mean, median, and 99th-percentile frame times alongside structural similarity validation (`gate/ssim_check.py`, target $\text{SSIM} \ge 0.98$) to ensure optimizations maintain visual equivalence.
* **Production Feature Flags & FPS Guardrails (`src/ultra/flagsmith_experiments.js`):** Tracks `render_fps_sample`, `showcase_engaged`, and `inspector_or_tour_used` across A/B variants (`valley_render_experience`) with live boolean kill-switches (`enable_sdf_boulders`, `enable_radiance_cascades`, `enable_half_res_clouds`) for real-world iGPU telemetry.