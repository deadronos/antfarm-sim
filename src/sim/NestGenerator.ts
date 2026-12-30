import {
  GRID_D,
  GRID_H,
  GRID_W,
  SPECIES_MAP,
  SUBSTRATE_MAP,
  SURFACE_BASE_Y,
} from './config';
import { clamp } from './math';
import { RngFn } from './prng';
import type { TerrainGrid } from './TerrainGrid';
import { Chamber, SpeciesId, SubstrateId } from './types';

/**
 * Procedural 3D terrarium & species-specific ant nest generator:
 * - Organic undulating surface heightmap with volcanic anthill crater rim
 * - Continuous 3D soil density field & mineral pebble scattering
 * - Branching subterranean 3D tunnels and vaulted domed chambers
 */
export function generateTerrainAndNest(
  terrain: TerrainGrid,
  substrateId: SubstrateId,
  speciesId: SpeciesId,
  demoMode: boolean,
  rng: RngFn
): Chamber[] {
  const sub = SUBSTRATE_MAP[substrateId];
  const cxMid = Math.round(GRID_W * 0.5);
  const czMid = Math.round(GRID_D * 0.56);

  // 1. Organic 3D undulating surface heightmap with volcanic anthill crater rim
  for (let z = 0; z < GRID_D; z++) {
    for (let x = 0; x < GRID_W; x++) {
      const wave =
        Math.sin(x * 0.11 + z * 0.06) * 1.15 +
        Math.cos(z * 0.14 - x * 0.07 + 0.5) * 0.85 +
        Math.sin(x * 0.25 + z * 0.22) * 0.28;
      const dr = Math.hypot(x - cxMid, z - czMid);
      let crater = 0;
      if (dr < 12) {
        const ring = Math.exp(-Math.pow((dr - 4.8) / 2.9, 2));
        crater = -ring * 2.1;
      }
      terrain.surfaceY[z * GRID_W + x] = SURFACE_BASE_Y + wave + crater;
    }
  }

  // 2. Smooth continuous 3D soil density field
  for (let z = 0; z < GRID_D; z++) {
    const zOff = z * terrain.sliceSize;
    for (let x = 0; x < GRID_W; x++) {
      const sy = terrain.surfaceY[z * GRID_W + x];
      for (let y = 0; y < GRID_H; y++) {
        const depth = y - sy;
        terrain.soil[zOff + y * GRID_W + x] = clamp(depth * 0.82 + 0.5, 0, 1);
      }
    }
  }

  // 3. Scatter realistic 3D mineral pebbles in mid & deep strata
  const pebbleCount = Math.round(GRID_W * GRID_D * sub.rockDensity * 0.45);
  for (let p = 0; p < pebbleCount; p++) {
    const rx = 5 + rng() * (GRID_W - 10);
    const ry = SURFACE_BASE_Y + 7 + rng() * (GRID_H - SURFACE_BASE_Y - 12);
    const rz = 5 + rng() * (GRID_D - 10);
    const radX = 1.1 + rng() * 1.6;
    const radY = radX * (0.62 + rng() * 0.3);
    const radZ = radX * (0.7 + rng() * 0.35);
    const shade = 0.72 + rng() * 0.36;
    terrain.pebbles.push({ x: rx, y: ry, z: rz, rx: radX, ry: radY, rz: radZ, shade });

    const minX = Math.max(2, Math.floor(rx - radX));
    const maxX = Math.min(GRID_W - 3, Math.ceil(rx + radX));
    const minY = Math.max(SURFACE_BASE_Y + 3, Math.floor(ry - radY));
    const maxY = Math.min(GRID_H - 3, Math.ceil(ry + radY));
    const minZ = Math.max(2, Math.floor(rz - radZ));
    const maxZ = Math.min(GRID_D - 3, Math.ceil(rz + radZ));
    for (let z = minZ; z <= maxZ; z++) {
      const dz = (z - rz) / radZ;
      const zOff = z * terrain.sliceSize;
      for (let y = minY; y <= maxY; y++) {
        const dy = (y - ry) / radY;
        const yOff = zOff + y * GRID_W;
        for (let x = minX; x <= maxX; x++) {
          const dx = (x - rx) / radX;
          if (dx * dx + dy * dy + dz * dz <= 1.0) {
            terrain.rockMask[yOff + x] = 1;
          }
        }
      }
    }
  }

  // 4. Carve true 3D branching subterranean tunnel network in ALL directions (X, Y, Z!)
  const spec = SPECIES_MAP[speciesId];
  const isCamponotus = speciesId === 'camponotus';
  const isLasius = speciesId === 'lasius_niger';
  const isAtta = speciesId === 'atta_cephalotes';

  const tScale = isCamponotus ? 1.15 : isLasius ? 0.94 : 1.05;
  const vScale = isCamponotus ? 1.18 : isLasius ? 0.96 : 1.06;

  const entrance = {
    x: cxMid,
    y: Math.floor(terrain.getSurfaceY(cxMid, czMid)),
    z: czMid,
  };
  // Central 3D branching hub
  const antechamber = { x: cxMid - 1, y: 24, z: 33 };
  // Royal Chamber hugs front glass (z=51) with a clean viewing window and solid earthen floor cushion
  const queenPos = { x: 36, y: 43, z: 51 };
  // Brood Nursery near front-right glass (x=66, z=48)
  const nurseryPos = { x: 65, y: 36, z: 48 };
  // Granary Vault near left glass wall (x=11, z=32)
  const granaryPos = { x: 12, y: 36, z: 32 };
  // Deep Fungus Garden / Compost Sump near back glass wall (z=11)
  const deepPos = { x: 48, y: 50, z: 12 };
  // Mid-depth 3D waypoints curving through the interior volume
  const frontDrop = { x: 41, y: 35, z: 45 };
  const westBend = { x: 24, y: 29, z: 38 };
  const eastBend = { x: 58, y: 29, z: 39 };
  const backSpiral = { x: 44, y: 38, z: 21 };
  // Extra demo galleries touching front-left & back-right glass walls
  const westGallery = { x: 18, y: 26, z: 52 };
  const eastLookout = { x: 70, y: 26, z: 18 };

  // Main vertical-helical entrance shaft into central antechamber
  terrain.carveTunnel3D(
    entrance.x, entrance.y - 2, entrance.z,
    antechamber.x, antechamber.y, antechamber.z,
    2.35 * tScale, rng
  );
  // Antechamber -> Front-drop -> Royal Chamber (front glass)
  terrain.carveTunnel3D(
    antechamber.x, antechamber.y, antechamber.z,
    frontDrop.x, frontDrop.y, frontDrop.z,
    2.15 * tScale, rng
  );
  terrain.carveTunnel3D(
    frontDrop.x, frontDrop.y, frontDrop.z,
    queenPos.x, queenPos.y, queenPos.z,
    2.25 * tScale, rng
  );
  // Antechamber -> West bend -> Granary (left glass) -> Royal Chamber
  terrain.carveTunnel3D(
    antechamber.x, antechamber.y, antechamber.z,
    westBend.x, westBend.y, westBend.z,
    2.05 * tScale, rng
  );
  terrain.carveTunnel3D(
    westBend.x, westBend.y, westBend.z,
    granaryPos.x, granaryPos.y, granaryPos.z,
    2.1 * tScale, rng
  );
  terrain.carveTunnel3D(
    granaryPos.x, granaryPos.y, granaryPos.z,
    queenPos.x, queenPos.y, queenPos.z,
    2.0 * tScale, rng
  );
  // Antechamber -> East bend -> Brood Nursery (front-right glass) -> Royal Chamber
  terrain.carveTunnel3D(
    antechamber.x, antechamber.y, antechamber.z,
    eastBend.x, eastBend.y, eastBend.z,
    2.05 * tScale, rng
  );
  terrain.carveTunnel3D(
    eastBend.x, eastBend.y, eastBend.z,
    nurseryPos.x, nurseryPos.y, nurseryPos.z,
    2.15 * tScale, rng
  );
  terrain.carveTunnel3D(
    nurseryPos.x, nurseryPos.y, nurseryPos.z,
    queenPos.x, queenPos.y, queenPos.z,
    2.0 * tScale, rng
  );
  // Deep 3D spiral corridor to back glass chamber (Fungus Garden / Compost Sump)
  terrain.carveTunnel3D(
    antechamber.x, antechamber.y, antechamber.z,
    backSpiral.x, backSpiral.y, backSpiral.z,
    2.05 * tScale, rng
  );
  terrain.carveTunnel3D(
    backSpiral.x, backSpiral.y, backSpiral.z,
    deepPos.x, deepPos.y, deepPos.z,
    2.1 * tScale, rng
  );
  terrain.carveTunnel3D(
    queenPos.x, queenPos.y, queenPos.z,
    deepPos.x, deepPos.y, deepPos.z,
    1.95 * tScale, rng
  );
  terrain.carveTunnel3D(
    granaryPos.x, granaryPos.y, granaryPos.z,
    deepPos.x, deepPos.y, deepPos.z,
    1.9 * tScale, rng
  );

  // Lasius niger: dense 3D labyrinthine cross-bridges weaving in all 3 axes
  if (isLasius) {
    terrain.carveTunnel3D(westBend.x, westBend.y, westBend.z, frontDrop.x, frontDrop.y, frontDrop.z, 1.8, rng);
    terrain.carveTunnel3D(frontDrop.x, frontDrop.y, frontDrop.z, eastBend.x, eastBend.y, eastBend.z, 1.8, rng);
    terrain.carveTunnel3D(eastBend.x, eastBend.y, eastBend.z, backSpiral.x, backSpiral.y, backSpiral.z, 1.8, rng);
    terrain.carveTunnel3D(westBend.x, westBend.y, westBend.z, backSpiral.x, backSpiral.y, backSpiral.z, 1.8, rng);
  }

  // Atta cephalotes: auxiliary 3D leaf-mulching vestibule feeding the deep Fungus Garden
  const mulchPos = { x: 56, y: 40, z: 26 };
  if (isAtta) {
    terrain.carveTunnel3D(eastBend.x, eastBend.y, eastBend.z, mulchPos.x, mulchPos.y, mulchPos.z, 2.1, rng);
    terrain.carveTunnel3D(mulchPos.x, mulchPos.y, mulchPos.z, deepPos.x, deepPos.y, deepPos.z, 2.15, rng);
    terrain.carveOrganicChamber3D(mulchPos.x, mulchPos.y, mulchPos.z, 5.2, 3.6, 4.8);
  }

  if (demoMode) {
    // West gallery touching front-left glass
    terrain.carveTunnel3D(westBend.x, westBend.y, westBend.z, westGallery.x, westGallery.y, westGallery.z, 1.95 * tScale, rng);
    terrain.carveOrganicChamber3D(westGallery.x, westGallery.y, westGallery.z, 5.4 * vScale, 3.6 * vScale, 5.2 * vScale);
    // East vent hall touching right-back glass + second surface entrance!
    terrain.carveTunnel3D(eastBend.x, eastBend.y, eastBend.z, eastLookout.x, eastLookout.y, eastLookout.z, 1.95 * tScale, rng);
    terrain.carveOrganicChamber3D(eastLookout.x, eastLookout.y, eastLookout.z, 5.2 * vScale, 3.5 * vScale, 5.0 * vScale);
    const eastMouthY = Math.floor(terrain.getSurfaceY(68, 20));
    terrain.carveTunnel3D(eastLookout.x, eastLookout.y, eastLookout.z, 68, eastMouthY - 2, 20, 1.9 * tScale, rng);
    // Connect east lookout to deep back chamber along the back glass!
    terrain.carveTunnel3D(eastLookout.x, eastLookout.y, eastLookout.z, deepPos.x, deepPos.y, deepPos.z, 1.9 * tScale, rng);
  }

  // Carve vaulted 3D domed chambers (flat floor + arched dome ceiling!)
  terrain.carveOrganicChamber3D(queenPos.x, queenPos.y, queenPos.z, 7.2 * vScale, 4.4 * vScale, 5.8 * vScale);
  terrain.carveOrganicChamber3D(nurseryPos.x, nurseryPos.y, nurseryPos.z, 6.8 * vScale, 4.4 * vScale, 6.4 * vScale);
  terrain.carveOrganicChamber3D(granaryPos.x, granaryPos.y, granaryPos.z, 6.4 * vScale, 4.2 * vScale, 6.4 * vScale);
  terrain.carveOrganicChamber3D(
    deepPos.x,
    deepPos.y,
    deepPos.z,
    (isAtta ? 8.0 : 6.4) * vScale,
    (isAtta ? 5.0 : 4.2) * vScale,
    (isAtta ? 7.2 : 6.0) * vScale
  );
  terrain.carveOrganicChamber3D(antechamber.x, antechamber.y, antechamber.z, 4.8 * vScale, 3.6 * vScale, 4.8 * vScale);

  // Seed initial fine mineral sand/silt grains across the 3D topsoil and chamber floors
  terrain.reseedRestingGrains(substrateId, rng);

  const chambers: Chamber[] = [
    {
      id: 'queen',
      name: 'Royal Chamber',
      kind: 'queen',
      x: queenPos.x,
      y: queenPos.y,
      z: queenPos.z,
      radius: Math.round(7.4 * vScale * 10) / 10,
      depthCm: terrain.gridYToDepthCm(queenPos.y),
    },
    {
      id: 'nursery',
      name: 'Brood Nursery',
      kind: 'nursery',
      x: nurseryPos.x,
      y: nurseryPos.y,
      z: nurseryPos.z,
      radius: Math.round(6.6 * vScale * 10) / 10,
      depthCm: terrain.gridYToDepthCm(nurseryPos.y),
    },
    {
      id: 'granary',
      name: 'Granary Vault',
      kind: 'granary',
      x: granaryPos.x,
      y: granaryPos.y,
      z: granaryPos.z,
      radius: Math.round(6.2 * vScale * 10) / 10,
      depthCm: terrain.gridYToDepthCm(granaryPos.y),
    },
    {
      id: 'deep',
      name: spec.hasFungusGarden ? 'Fungus Garden' : 'Compost Sump',
      kind: spec.hasFungusGarden ? 'fungus' : 'compost',
      x: deepPos.x,
      y: deepPos.y,
      z: deepPos.z,
      radius: Math.round((isAtta ? 7.6 : 6.0) * vScale * 10) / 10,
      depthCm: terrain.gridYToDepthCm(deepPos.y),
    },
  ];

  if (isAtta) {
    chambers.push({
      id: 'mulch',
      name: 'Leaf Mulch Alcove',
      kind: 'excavated',
      x: mulchPos.x,
      y: mulchPos.y,
      z: mulchPos.z,
      radius: 5.0,
      depthCm: terrain.gridYToDepthCm(mulchPos.y),
    });
  }

  if (demoMode) {
    chambers.push(
      {
        id: 'hub',
        name: 'Central Hub',
        kind: 'excavated',
        x: antechamber.x,
        y: antechamber.y,
        z: antechamber.z,
        radius: 4.8,
        depthCm: terrain.gridYToDepthCm(antechamber.y),
      },
      {
        id: 'west',
        name: 'Front-West Gallery',
        kind: 'excavated',
        x: westGallery.x,
        y: westGallery.y,
        z: westGallery.z,
        radius: 5.2,
        depthCm: terrain.gridYToDepthCm(westGallery.y),
      },
      {
        id: 'east',
        name: 'East Vent Hall',
        kind: 'excavated',
        x: eastLookout.x,
        y: eastLookout.y,
        z: eastLookout.z,
        radius: 5.0,
        depthCm: terrain.gridYToDepthCm(eastLookout.y),
      }
    );
  }

  terrain.markAllChunksDirty();
  terrain.terrainVersion++;
  return chambers;
}
