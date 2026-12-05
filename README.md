# Formicarium Lab — 3D Ant Colony Simulation

A relaxed 3D biology sandbox and ant farm simulator built with **React**, **TypeScript**, **Three.js**, and **Tailwind CSS**.

## Features

- **Colony Setup & Live 3D Preview**: Choose between *Lasius niger*, *Camponotus pennsylvanicus*, and *Atta cephalotes* (with symbiotic fungus chambers), plus three soil substrates (*Sandy Loam*, *Forest Humus*, *Chalk Clay*) with live 3D cutaway preview.
- **Interactive 3D Glass Terrarium**:
  - **Dig Mode**: Click or drag directly on the stratified 3D soil cutaway to carve new chambers and tunnels with soil particle bursts.
  - **Feed Mode**: Drop golden honeydew droplets on the surface or inside chambers; foragers sense the gradient, harvest, lay pheromone trails, and haul food to the Granary Vault.
  - **Pheromone Trails Overlay**: Visualize live dynamic foraging (amber) and home/exploration (cobalt) pheromone fields.
  - **Specimen Inspector**: Click near any ant to track its caste, depth, task, and live behavioral log.
  - **3D Orbit Camera**: Right-drag (or left-drag in Inspect mode) to orbit, scroll to zoom, and toggle between angled 3D view and flat cutaway.
- **Colony Management & Resource Dashboard**: Monitor live population, brood eclosion, nectar/seed/protein reserves, soil humidity, caste roles, chamber depths, field logs, and switch Colony Focus (`Balanced`, `Excavate`, `Forage`).

## Getting Started

```bash
npm install
npm run dev
```

Build for production:

```bash
npm run build
```
