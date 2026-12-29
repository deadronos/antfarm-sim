# Formicarium Lab v2 — Volumetric 3D Ant Colony Simulation

A high-fidelity 3D myrmecology sandbox and volumetric ant farm simulator built with **React**, **TypeScript**, **Three.js**, **Procedural Binary glTF 2.0 (.glb) Models**, and **Tailwind CSS**.

## What's New in v2.0

- **Sculpted 3D Anatomical GLB Models (`public/models/*.glb`)**:
  - Reproducible procedural 3D sculptor (`npm run generate:models`) exporting smooth-normal glTF 2.0 binary assets for **Minor Workers**, **Polymorphic Major Soldiers**, **Royal Queens**, **Botanical Fern Fronds**, **Driftwood Branches**, and **Water-Worn Quartz Stones**.
  - **GPU-Animated Insect Locomotion**: Custom PBR chitin `MeshPhysicalMaterial` (`clearcoat`, `sheen`, `RoomEnvironment` IBL) patched with a custom vertex shader driving an **alternating 6-leg tripod gait** (`L1/R2/L3` vs `R1/L2/R3`), independent sweeping **geniculate antennae**, articulated **serrated mandibles**, and translucent honeydew **crop distension** along gaster tergites.
- **True Volumetric 3D Cutaway Soil & Museum Enclosure**:
  - Continuous `180 × 120` soil density & moisture fields extracted into seamless **3D extruded Marching Squares earthen tunnel walls** with shared displacement and granular damp-earth PBR textures.
  - Real-time undulating 3D top surface terrain that **grows an organic anthill crater mound** as excavator ants haul soil pellets out of the nest.
  - Smooth sub-pixel analytical embedded pebbles, rootlets, real-time moisture darkening, walnut & brushed brass laboratory plinth, etched cm depth ruler, and physical glass panes.
- **High-Fidelity Colony Biology**:
  - **4-Channel Diffusing Pheromone Fields**: Food recruitment (amber), Home navigation (cyan), Brood care (violet), and Alarm defense (crimson — mobilizes Major Soldiers when the royal chamber or nursery is disturbed).
  - **Mouth-to-Mouth Trophallaxis**: Full-crop workers pause face-to-face with hungry nestmates and the Queen to equalize liquid crop nectar.
  - **Callow Sclerotization & Brood Transport**: Newly eclosed ants emerge pale golden-amber and darken over time; nurses physically pick up and carry eggs from the Royal Chamber to the Brood Nursery.
  - **Leafcutter Fungus Symbiosis (*Atta cephalotes*)**: Workers hoist emerald leaf cuttings overhead into the subterranean chamber to grow a living 3D *Leucoagaricus* mycelium sponge.
- **Darkroom Laboratory HUD & Macro Camera**:
  - Interactive **Sculpt** (`Fine Tunnel` / `Vault Chamber`), **Feed** (`Honeydew` / `Seeds` / `Protein` / `Leaf`), **Mist**, and **Inspect** tools.
  - **Red Lab Lamp** (660nm crimson darkroom observation lighting), **Pheromone Trails**, **Moisture Heatmap**, **3D Chamber Depth Pins**, and **Macro Follow-Cam** tracking any selected ant up close.
  - **Biometrics & Telemetry Dashboard** with live SVG trend sparklines for population, nectar reserves, and substrate humidity.

## Getting Started

```bash
npm install
npm run generate:models   # optional: regenerates public/models/*.glb
npm run dev
```

Build for production:

```bash
npm run build
```
