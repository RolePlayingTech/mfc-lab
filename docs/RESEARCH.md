# Research and technology evaluation
Research snapshot: 2026-12-10. This is a source-backed design investigation, not an implementation benchmark or literature validation. Recheck upstream versions and licenses before adoption.

## Existing work and differentiation
- [MESSAI platform](https://www.messai.io/) and [lab guide](https://www.messai.io/lab/guide): directly overlapping workbench, reactor configuration, 30-day scenarios, timed interventions, flow visualization, reproducibility export. Do not claim that MFC Lab is the first of its kind. Focus on an exceptional multi-scale interactive experience, transparent time evolution, experimentally validated models and wastewater-focused teaching.
- [MESS-Simulations](https://github.com/Messai-io/MESS-Simulations): upstream README lists MIT licensing, TypeScript scientific utilities (Monod, Butler–Volmer, Nernst, temperature, pH, mass/gas transport) and React Three Fiber reactor components. It is a downstream mirror and README says package not yet published to npm. Candidate for targeted reuse, not an unquestioned dependency. Inspect source, exact license and file-level provenance, tests, units, sign conventions, applicability, and version history. Pin a commit, preserve notices; independently verify equations against papers. Avoid importing the entire platform. Other MESSAI repositories may have separate terms.
- [MESS-Methods](https://github.com/Messai-io/MESS-Methods): potential validation-rule/reference source. Review rules individually, not a substitute for scientific review.
- [Virtual Labs MFC](https://biosensor-au.vlabs.ac.in/exp/microbial-fuel/): reference for guided educational interactions; confirm contents before reuse.
- [VTK.js](https://kitware.github.io/vtk-js/docs/index.html): alternative scientific viewer for structured/volumetric data and interoperability with ParaView/VTK; do not introduce a second renderer until a concrete need exists.

## Scientific reading list
1. Logan et al. (2006), *Microbial Fuel Cells: Methodology and Technology*. https://doi.org/10.1021/es0605016 — measurement conventions, polarization, normalized power, Coulombic efficiency and COD.
2. Picioreanu et al. (2007), *A computational model for biofilm-based microbial fuel cells*. https://pubmed.ncbi.nlm.nih.gov/17537478/ — mechanistic multi-population, soluble mediators, dissolved species; distinguish mediated mechanisms from direct transfer.
3. Marcus, Torres & Rittmann (2007), *Conduction-based modeling of the biofilm anode of a microbial fuel cell*. https://pubmed.ncbi.nlm.nih.gov/17570714/ — Nernst–Monod kinetics and biofilm electrical conductivity.
4. Picioreanu et al. (2008), *Mathematical model for microbial fuel cells with anodic biofilms and anaerobic digestion*. https://pubmed.ncbi.nlm.nih.gov/18441420/ — mixed substrates and competing microbial processes.
5. Picioreanu et al. (2010), *Model based evaluation of the effect of pH and electrode geometry on microbial fuel cell performance*. https://pubmed.ncbi.nlm.nih.gov/19523880/ — multi-scale balances, convection, diffusion, electromigration, pH.
6. *Modelling and simulation of two-chamber microbial fuel cell*. https://www.sciencedirect.com/science/article/abs/pii/S0378775309011744 — dynamic and steady-state two-chamber equations incorporating biochemical/electrode processes.
7. *A 1D mathematical model for a microbial fuel cell*. https://www.sciencedirect.com/science/article/pii/S0360544213007445 — coupled transport and electrode/biofilm phenomena.
8. *Microbial fuel cells for wastewater treatment and electricity production: A multi-platform simulation workflow* (2026). https://doi.org/10.1371/journal.pone.0348078 — example of complementary modeling tools; spatial static-biofilm models and equilibrium bounds do not establish fully predictive dynamics.

9. Ahn, Y. & Logan, B. E. (2013), *Altering Anode Thickness to Improve Power Production in Microbial Fuel Cells with Different Electrode Distances*. https://doi.org/10.1021/ef3015553 — direct experimental evidence that thickness effects depend on electrode spacing and oxygen crossover; do not treat its values as a universal calibration curve.
10. Kim, J. R., Cheng, S., Oh, S.-E. & Logan, B. E. (2007), *Power Generation Using Different Cation, Anion, and Ultrafiltration Membranes in Microbial Fuel Cells*, *Environ. Sci. Technol.* 41(3):1004–1009. https://doi.org/10.1021/es062202m — primary abiotic O₂ mass-transfer benchmarks (`Nafion 117` $1.3 \times 10^{-6}$ m/s, `Ultrex CMI-7000` $0.94 \times 10^{-6}$ m/s, Table 1; audited in `#56`).
11. Cheng, S., Liu, H. & Logan, B. E. (2006), *Increased performance of single-chamber microbial fuel cells using an improved cathode structure*, *Electrochem. Commun.* 8(3):489–494. https://doi.org/10.1016/j.elecom.2006.01.010 — PTFE diffusion-layer series (0–6 DL, CE 19.1% at 0 DL vs 32.0% at 4 DL; GDL flooding sign inversion remains open in `#44`).
12. Liu, H. & Logan, B. E. (2004), *Electricity Generation Using an Air-Cathode Single Chamber Microbial Fuel Cell in the Presence and Absence of a Proton Exchange Membrane*, *Environ. Sci. Technol.* 38(14):4040–4046. https://doi.org/10.1021/es0499344 — PEM vs membraneless benchmark (transmembrane pH-splitting remains open in `#26`).
13. Primary-source audit updates (2026-12-20, `#55`/`#56`): verified primary locators for Volkov et al. (2021, *Solid State Ionics* 364:115627, Na⁺-form Nafion 98% RH 1.1 S/m), Huggins et al. (2014, *Bioresour. Technol.* `10.1016/j.biortech.2014.01.058`, biochar), Roche et al. (2010, *J. Appl. Electrochem.* `10.1007/s10800-009-9957-4`, MnO₂), Dollhopf et al. (2000, *Shewanella* sp. MR-4), and Small 2023 (`10.1002/smll.202304754`, PANI-CNT sponge). `pedot-pss` remains explicitly flagged `not_checked_inaccessible`; independent held-out pointwise/longitudinal experimental validation remains open (`#43`).

Prioritize acquiring full papers and extracting exact equations, boundaries, parameter ranges, measured curves and uncertainty. Record source page/table/equation for every adopted value. Abstracts and repository claims are not validation evidence. Researcher review before promoting fidelity levels.

## Stack decision matrix
| Layer | Recommended v0.1 | Later / alternatives and decision gate |
|---|---|---|
| Application | Vite + React + strict TypeScript; native HTML controls, CSS tokens | No SSR, authentication or backend without a use case |
| Rendering | Three.js + React Three Fiber, WebGL2 baseline, Drei for cameras/interaction as needed | WebGPURenderer + TSL spike; benchmark actual feature parity and Safari/Firefox/device support before adopting. No assumption that WebGPU compute has WebGL parity |
| Assets | Parametric dimensions; Blender-authored detailed reusable pieces, GLB/glTF, PBR textures and controlled HDR environment | glTF Transform/meshopt/KTX2 when measurable asset savings; verify license and attribution |
| Simulation | Pure TS Float64 calculations with explicit units, tested ODE integrator, bracketed current root; worker | Python/SciPy reference fixtures and fit offline; Rust/WASM only after profiling; implicit stiff solver and sparse grids if needed |
| Data transport | Typed worker messages, transferable ArrayBuffers, bounded sample buffers | SharedArrayBuffer only if needed and deployment supports cross-origin isolation |
| Charts | Evaluate uPlot vs ECharts; choose one based on curves, accessibility, performance and export | Scientific 2D plotting offline in Python, export CSV |
| State | Small reducer/store for experiment config and view controls; mutable scene data refs | Zustand only if coordination complexity warrants it |
| Tests | Vitest, optional fast-check, Playwright, ESLint, TypeScript | Actual GPU/browser smoke tests and reproducible screenshot baselines; software CI alone cannot prove rendering performance |

## Visual techniques to evaluate
- Physically based rendering: roughness/metalness, realistic carbon felt fibers, graphite, steel connectors, transparent glass and fluid using transmission, thickness and absorption; environment lighting, contact shadows, restrained tone mapping. Avoid expensive nested transmission and sorting problems; compare a cutaway alternative. 
- Parametric geometry: chamber volume, electrode spacing and dimensions should update geometry and model consistently. Procedural fiber instancing or surface texture for macro view; close-up mesh only when needed. Use real metric scales; microscopy scene may use a separate normalized coordinate frame and explicit scale bar.
- GPU particles: instanced meshes/points, seeded positions, shader-driven advection, paths along circuit, particle pools; represent flux with density or brightness plus a legend. Do not represent electrons floating through wastewater or literal molecular velocity. Separate illustrative and computed flows.
- Biofilm: mapped local thickness/biomass, procedural roughness and colonies; instanced rods/cocci in microscope view, growth/death/detachment driven by state. Later voxel/diffusion-reaction or agent-based model only with supported mechanisms. A decorative bacterium is not a simulated organism.
- Field views: concentration slices, arrow glyphs, streamlines, isosurfaces/marching cubes and ray-marched 3D textures with perceptually uniform color scale and units. Import validated grids if available. A 0D model cannot produce a physically computed spatial field.
- Cinematic camera: focus targets, smoothly controlled macro-to-micro transitions, orbit and keyboard shortcuts, exploded assembly, clipping planes, selectable layers. Reduced-motion mode. Use labels in DOM with occlusion rules, not baked text.
- Optional high tier: TSL compute for dense particle motion, volume ray marching, adaptive resolution, post-processing (subtle AO/bloom only if meaningful). GPU visualization is not a substitute for reference CPU physics.
- Performance: reuse geometry/materials, instance repeated objects, avoid React updates inside per-frame loops, dispose buffers on reset, quality levels based on measured frame time; reduced motion and a 2D fallback preserve access to controls and results.

## Technical references and examples
- [Three.js WebGPURenderer manual](https://threejs.org/manual/pages/webgpurenderer), [TSL](https://threejs.org/docs/pages/TSL.html), [WebGPU example gallery](https://threejs.org/examples/?q=webgpu) (compute particles, clipping, transmission, volume).
- [Three.js InstancedMesh](https://threejs.org/docs/pages/InstancedMesh.html), [Data3DTexture](https://threejs.org/docs/pages/Data3DTexture.html), [materials](https://threejs.org/manual/pages/materials.html), [GLTFLoader](https://threejs.org/docs/pages/GLTFLoader.html).
- [R3F performance pitfalls](https://r3f.docs.pmnd.rs/next/advanced/pitfalls), [adaptive performance](https://r3f.docs.pmnd.rs/advanced/scaling-performance).
- [MDN Web Workers](https://developer.mozilla.org/en-US/docs/Web/API/Web_Workers_API/Using_web_workers), [transferable objects](https://developer.mozilla.org/en-US/docs/Web/API/Web_Workers_API/Transferable_objects).
- [VTK.js GPU volume rendering](https://kitware.github.io/vtk-js/api/Rendering_Core_Volume.html).
- [Playwright visual comparisons](https://playwright.dev/docs/test-snapshots), [trace viewer](https://playwright.dev/docs/trace-viewer).
- Additional candidates to investigate against official docs: Blender, glTF Transform, Apache ECharts, uPlot, SciPy solve_ivp/least_squares, FEniCSx, FiPy, OpenFOAM, iDynoMiCS. These are exploratory candidates, not audited dependencies.

## Required technical spikes
A. Build one representative reactor in WebGL2 and (if useful) WebGPU. Measure transparent surface artifacts, frame-time percentiles, memory, draw calls, shader compatibility and first load on documented hardware. Pick the simplest approach that meets the visual standard.
B. Reproduce a sourced polarization curve using a simple equivalent circuit and then a mechanistic loss model. Check identifiability and report fit residuals, not just R².
C. Simulate a 30-day protocol independently of rendering; compare time-step convergence, check COD/electron balances and exact event timing. Benchmark worker throughput.
D. Produce a microscope scene with controllable biomass and compare it to scientific reference imagery. Clearly distinguish artistic scale/appearance from prediction.
Record decisions, evidence, licenses and rejected alternatives. No feature adoption merely because it sounds advanced.
