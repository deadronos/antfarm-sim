# Formicarium Lab v3 — Volumetric 3D Ant Colony Simulation

A high-fidelity 3D myrmecology sandbox and volumetric ant farm simulator built with **React**, **TypeScript**, **Three.js**, **Procedural Binary glTF 2.0 (.glb) Models**, and **Tailwind CSS**.

## What's New in v3.0

- **True 3D Volumetric Terrain & Chunked Marching Cubes**:
  - Continuous **`84 × 64 × 60`** 3D volumetric voxel grid (`35 × 26.5 × 25 cm`), partitioned into `7 × 4 × 5` (`140`) chunks so edits rebuild only touched chunks in milliseconds.
  - Custom PBR granular earth material patched with a 3D world-space multi-scale sand, silt, and quartz micro-grain shader with distance-attenuated relief bump.
  - **4-Wall Glass Cross-Section Caps & Cutaway Slice Cap** (`GlassCrossSectionCap`): High-resolution per-face cross-section canvases with per-face dirty tracking and throttled passive moisture repaints (~1 Hz).
  - **Real-Time Z-Cutaway & X-Ray Earth**: Slice cleanly through the 3D volume with an amber cutaway plane frame, frosted X-Ray ghost shell for the sliced front volume, and full translucent X-Ray Earth mode.
  - **4,200 Fine Ballistic Sand Grains**: GPU-instanced micro-grains with 2-substep ballistic settling physics and dirty-flag gated GPU uploads.
- **3D Pheromone, Moisture & Navigation Fields**:
  - Continuous **`42 × 32 × 30`** 3D scalar fields powering 4-channel diffusing pheromones (Food amber, Home cyan, Brood violet, Alarm crimson), soil moisture darkening/humidity, and BFS subterranean navigation flow fields.
- **Sculpted 3D Anatomical GLB Models (`public/models/*.glb`)**:
  - Reproducible procedural 3D sculptor (`npm run generate:models`) exporting smooth-normal glTF 2.0 binary assets for **Minor Workers**, **Polymorphic Major Soldiers**, **Royal Queens**, **Brood**, **Food Drops**, **Botanical Fern Fronds**, **Driftwood Branches**, and **Water-Worn Quartz Stones**.
  - **GPU-Animated Insect Locomotion**: Custom PBR chitin `MeshPhysicalMaterial` (`clearcoat`, `sheen`, `RoomEnvironment` IBL) with an alternating **6-leg tripod gait** (`L1/R2/L3` vs `R1/L2/R3`), sweeping **geniculate antennae**, articulated **serrated mandibles**, and translucent honeydew **crop distension**.
- **High-Fidelity Colony Biology**:
  - **Mouth-to-Mouth Trophallaxis**: Full-crop workers pause face-to-face with hungry nestmates and the Queen to equalize liquid crop nectar.
  - **Callow Sclerotization & Brood Transport**: Newly eclosed ants emerge pale golden-amber and darken over time; nurses physically pick up and carry eggs from the Royal Chamber to the Brood Nursery.
  - **Leafcutter Fungus Symbiosis (*Atta cephalotes*)**: Workers hoist emerald leaf cuttings overhead into the subterranean fungus chamber to grow a living 3D *Leucoagaricus* mycelium sponge.
- **Darkroom Laboratory HUD, Persistence & Reliability**:
  - Interactive **Sculpt** (`Fine Tunnel` / `Vault Chamber` / `Fill Soil`), **Feed** (`Honeydew` / `Seeds` / `Protein` / `Leaf`), **Mist**, and **Inspect** tools.
  - **Red Lab Lamp** (660nm crimson darkroom observation lighting), **3D Volumetric Pheromone Plumes**, **Moisture Heatmap**, **3D Chamber Depth Pins**, and **Macro Follow-Cam**.
  - **Biometrics & Telemetry Dashboard** with live SVG trend sparklines, research milestones, and **Colony Archive** (`localStorage` autosave, manual save, deterministic JSON export/import, and shareable seed codes).
  - **WebGL Context Recovery & Error Boundary**: Graceful handling of `webglcontextlost`/`webglcontextrestored` events plus React `LabErrorBoundary`.

## Getting Started

```bash
npm install
npm run generate:models   # optional: regenerates public/models/*.glb
npm run dev
```

## Verification & Build

```bash
npm run lint
npm test
npm run build
```
