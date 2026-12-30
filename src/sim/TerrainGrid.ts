import {
  GRID_D,
  GRID_H,
  GRID_W,
  SPECIES_MAP,
  SUBSTRATE_MAP,
  SURFACE_BASE_Y,
  TERRARIUM_HEIGHT_CM,
} from './config';
import { clamp, dist3 } from './math';
import { RngFn } from './prng';
import { Chamber, GranularGrain, SoilParticle, SpeciesId, SubstrateId } from './types';

export const CHUNK_W = 12;
export const CHUNK_H = 16;
export const CHUNK_D = 12;
export const CHUNKS_X = Math.ceil(GRID_W / CHUNK_W); // 7
export const CHUNKS_Y = Math.ceil(GRID_H / CHUNK_H); // 4
export const CHUNKS_Z = Math.ceil(GRID_D / CHUNK_D); // 5
export const TOTAL_CHUNKS = CHUNKS_X * CHUNKS_Y * CHUNKS_Z;

export const MAX_FINE_GRAINS = 4200;

export interface Pebble {
  x: number;
  y: number;
  z: number;
  rx: number;
  ry: number;
  rz: number;
  shade: number;
}

const gradTmp = { gx: 0, gy: 0, gz: 0 };

/**
 * Full 3D Volumetric Granular Earth Terrain Grid (GRID_W x GRID_H x GRID_D).
 *
 * Combines:
 * - Continuous 3D soil density field (0 = air/tunnel, 1 = solid earth, isosurface 0.5)
 * - 3D mineral pebbles (rockMask)
 * - 2D undulating 3D topsoil heightmap surfaceY[z * GRID_W + x]
 * - Chunk-level dirty tracking for <1ms localized Marching Cubes updates
 * - Real 3D granular physics: gravity free-fall, moisture-dependent capillary cohesion,
 *   3D angle-of-repose avalanching, ceiling arch slumping, and mass-conserving talus piles
 * - Fine-grain 3D micro-particle physics (up to 4,200 individual sand/silt/quartz grains)
 */
export class TerrainGrid {
  public readonly width = GRID_W;
  public readonly height = GRID_H;
  public readonly depth = GRID_D;
  public readonly sliceSize = GRID_W * GRID_H;
  public readonly totalSize = GRID_W * GRID_H * GRID_D;

  /** Continuous 3D soil density field: indexed (z * GRID_H + y) * GRID_W + x */
  public readonly soil: Float32Array;
  /** Embedded 3D mineral pebbles (1 = rock, 0 = soil) */
  public readonly rockMask: Uint8Array;
  /** Smooth analytical pebbles for strata rendering */
  public pebbles: Pebble[] = [];
  /** 2D surface heightmap surfaceY[z * GRID_W + x] in grid Y coordinates */
  public readonly surfaceY: Float32Array;
  /** Chunk dirty flags for fast incremental 3D Marching Cubes rebuilds */
  public readonly chunkDirty: Uint8Array;

  /** Individual fine mineral sand/earth grains physically simulated in 3D */
  public grains: GranularGrain[] = [];
  private grainCursor = 0;

  /** Ring queue of disturbed voxel coordinates for localized granular avalanching */
  private readonly activeQueueX = new Int16Array(512);
  private readonly activeQueueY = new Int16Array(512);
  private readonly activeQueueZ = new Int16Array(512);
  private activeQueueCount = 0;

  public soilDirty = true;
  public surfaceDirty = true;
  public grainsDirty = true;
  public grainColorsDirty = true;
  public terrainVersion = 1;
  public excavatedCells = 0;

  constructor() {
    this.soil = new Float32Array(this.totalSize);
    this.rockMask = new Uint8Array(this.totalSize);
    this.surfaceY = new Float32Array(GRID_W * GRID_D);
    this.chunkDirty = new Uint8Array(TOTAL_CHUNKS);
    this.chunkDirty.fill(1);
  }

  public idx(x: number, y: number, z: number): number {
    return (z * GRID_H + y) * GRID_W + x;
  }

  public chunkIndex(cx: number, cy: number, cz: number): number {
    return (cz * CHUNKS_Y + cy) * CHUNKS_X + cx;
  }

  public markAllChunksDirty(): void {
    this.chunkDirty.fill(1);
    this.soilDirty = true;
    this.surfaceDirty = true;
    this.grainsDirty = true;
    this.grainColorsDirty = true;
  }

  public markRegionDirty(
    minX: number,
    maxX: number,
    minY: number,
    maxY: number,
    minZ: number,
    maxZ: number
  ): void {
    const cx0 = clamp(Math.floor((minX - 2) / CHUNK_W), 0, CHUNKS_X - 1);
    const cx1 = clamp(Math.floor((maxX + 2) / CHUNK_W), 0, CHUNKS_X - 1);
    const cy0 = clamp(Math.floor((minY - 2) / CHUNK_H), 0, CHUNKS_Y - 1);
    const cy1 = clamp(Math.floor((maxY + 2) / CHUNK_H), 0, CHUNKS_Y - 1);
    const cz0 = clamp(Math.floor((minZ - 2) / CHUNK_D), 0, CHUNKS_Z - 1);
    const cz1 = clamp(Math.floor((maxZ + 2) / CHUNK_D), 0, CHUNKS_Z - 1);
    for (let cz = cz0; cz <= cz1; cz++) {
      for (let cy = cy0; cy <= cy1; cy++) {
        for (let cx = cx0; cx <= cx1; cx++) {
          this.chunkDirty[(cz * CHUNKS_Y + cy) * CHUNKS_X + cx] = 1;
        }
      }
    }
    this.soilDirty = true;
  }

  private enqueueDisturbed(x: number, y: number, z: number): void {
    if (this.activeQueueCount >= this.activeQueueX.length) return;
    const i = this.activeQueueCount++;
    this.activeQueueX[i] = x;
    this.activeQueueY[i] = y;
    this.activeQueueZ[i] = z;
  }

  public reset(): void {
    this.excavatedCells = 0;
    this.soil.fill(0);
    this.rockMask.fill(0);
    this.pebbles = [];
    this.grains = [];
    this.grainCursor = 0;
    this.activeQueueCount = 0;
    this.markAllChunksDirty();
    this.terrainVersion++;
  }

  public generateTerrainAndNest(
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
        this.surfaceY[z * GRID_W + x] = SURFACE_BASE_Y + wave + crater;
      }
    }

    // 2. Smooth continuous 3D soil density field
    for (let z = 0; z < GRID_D; z++) {
      const zOff = z * this.sliceSize;
      for (let x = 0; x < GRID_W; x++) {
        const sy = this.surfaceY[z * GRID_W + x];
        for (let y = 0; y < GRID_H; y++) {
          const depth = y - sy;
          this.soil[zOff + y * GRID_W + x] = clamp(depth * 0.82 + 0.5, 0, 1);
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
      this.pebbles.push({ x: rx, y: ry, z: rz, rx: radX, ry: radY, rz: radZ, shade });

      const minX = Math.max(2, Math.floor(rx - radX));
      const maxX = Math.min(GRID_W - 3, Math.ceil(rx + radX));
      const minY = Math.max(SURFACE_BASE_Y + 3, Math.floor(ry - radY));
      const maxY = Math.min(GRID_H - 3, Math.ceil(ry + radY));
      const minZ = Math.max(2, Math.floor(rz - radZ));
      const maxZ = Math.min(GRID_D - 3, Math.ceil(rz + radZ));
      for (let z = minZ; z <= maxZ; z++) {
        const dz = (z - rz) / radZ;
        const zOff = z * this.sliceSize;
        for (let y = minY; y <= maxY; y++) {
          const dy = (y - ry) / radY;
          const yOff = zOff + y * GRID_W;
          for (let x = minX; x <= maxX; x++) {
            const dx = (x - rx) / radX;
            if (dx * dx + dy * dy + dz * dz <= 1.0) {
              this.rockMask[yOff + x] = 1;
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
      y: Math.floor(this.getSurfaceY(cxMid, czMid)),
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
    this.carveTunnel3D(
      entrance.x, entrance.y - 2, entrance.z,
      antechamber.x, antechamber.y, antechamber.z,
      2.35 * tScale, rng
    );
    // Antechamber -> Front-drop -> Royal Chamber (front glass)
    this.carveTunnel3D(
      antechamber.x, antechamber.y, antechamber.z,
      frontDrop.x, frontDrop.y, frontDrop.z,
      2.15 * tScale, rng
    );
    this.carveTunnel3D(
      frontDrop.x, frontDrop.y, frontDrop.z,
      queenPos.x, queenPos.y, queenPos.z,
      2.25 * tScale, rng
    );
    // Antechamber -> West bend -> Granary (left glass) -> Royal Chamber
    this.carveTunnel3D(
      antechamber.x, antechamber.y, antechamber.z,
      westBend.x, westBend.y, westBend.z,
      2.05 * tScale, rng
    );
    this.carveTunnel3D(
      westBend.x, westBend.y, westBend.z,
      granaryPos.x, granaryPos.y, granaryPos.z,
      2.1 * tScale, rng
    );
    this.carveTunnel3D(
      granaryPos.x, granaryPos.y, granaryPos.z,
      queenPos.x, queenPos.y, queenPos.z,
      2.0 * tScale, rng
    );
    // Antechamber -> East bend -> Brood Nursery (front-right glass) -> Royal Chamber
    this.carveTunnel3D(
      antechamber.x, antechamber.y, antechamber.z,
      eastBend.x, eastBend.y, eastBend.z,
      2.05 * tScale, rng
    );
    this.carveTunnel3D(
      eastBend.x, eastBend.y, eastBend.z,
      nurseryPos.x, nurseryPos.y, nurseryPos.z,
      2.15 * tScale, rng
    );
    this.carveTunnel3D(
      nurseryPos.x, nurseryPos.y, nurseryPos.z,
      queenPos.x, queenPos.y, queenPos.z,
      2.0 * tScale, rng
    );
    // Deep 3D spiral corridor to back glass chamber (Fungus Garden / Compost Sump)
    this.carveTunnel3D(
      antechamber.x, antechamber.y, antechamber.z,
      backSpiral.x, backSpiral.y, backSpiral.z,
      2.05 * tScale, rng
    );
    this.carveTunnel3D(
      backSpiral.x, backSpiral.y, backSpiral.z,
      deepPos.x, deepPos.y, deepPos.z,
      2.1 * tScale, rng
    );
    this.carveTunnel3D(
      queenPos.x, queenPos.y, queenPos.z,
      deepPos.x, deepPos.y, deepPos.z,
      1.95 * tScale, rng
    );
    this.carveTunnel3D(
      granaryPos.x, granaryPos.y, granaryPos.z,
      deepPos.x, deepPos.y, deepPos.z,
      1.9 * tScale, rng
    );

    // Lasius niger: dense 3D labyrinthine cross-bridges weaving in all 3 axes
    if (isLasius) {
      this.carveTunnel3D(westBend.x, westBend.y, westBend.z, frontDrop.x, frontDrop.y, frontDrop.z, 1.8, rng);
      this.carveTunnel3D(frontDrop.x, frontDrop.y, frontDrop.z, eastBend.x, eastBend.y, eastBend.z, 1.8, rng);
      this.carveTunnel3D(eastBend.x, eastBend.y, eastBend.z, backSpiral.x, backSpiral.y, backSpiral.z, 1.8, rng);
      this.carveTunnel3D(westBend.x, westBend.y, westBend.z, backSpiral.x, backSpiral.y, backSpiral.z, 1.8, rng);
    }

    // Atta cephalotes: auxiliary 3D leaf-mulching vestibule feeding the deep Fungus Garden
    const mulchPos = { x: 56, y: 40, z: 26 };
    if (isAtta) {
      this.carveTunnel3D(eastBend.x, eastBend.y, eastBend.z, mulchPos.x, mulchPos.y, mulchPos.z, 2.1, rng);
      this.carveTunnel3D(mulchPos.x, mulchPos.y, mulchPos.z, deepPos.x, deepPos.y, deepPos.z, 2.15, rng);
      this.carveOrganicChamber3D(mulchPos.x, mulchPos.y, mulchPos.z, 5.2, 3.6, 4.8);
    }

    if (demoMode) {
      // West gallery touching front-left glass
      this.carveTunnel3D(westBend.x, westBend.y, westBend.z, westGallery.x, westGallery.y, westGallery.z, 1.95 * tScale, rng);
      this.carveOrganicChamber3D(westGallery.x, westGallery.y, westGallery.z, 5.4 * vScale, 3.6 * vScale, 5.2 * vScale);
      // East vent hall touching right-back glass + second surface entrance!
      this.carveTunnel3D(eastBend.x, eastBend.y, eastBend.z, eastLookout.x, eastLookout.y, eastLookout.z, 1.95 * tScale, rng);
      this.carveOrganicChamber3D(eastLookout.x, eastLookout.y, eastLookout.z, 5.2 * vScale, 3.5 * vScale, 5.0 * vScale);
      const eastMouthY = Math.floor(this.getSurfaceY(68, 20));
      this.carveTunnel3D(eastLookout.x, eastLookout.y, eastLookout.z, 68, eastMouthY - 2, 20, 1.9 * tScale, rng);
      // Connect east lookout to deep back chamber along the back glass!
      this.carveTunnel3D(eastLookout.x, eastLookout.y, eastLookout.z, deepPos.x, deepPos.y, deepPos.z, 1.9 * tScale, rng);
    }

    // Carve vaulted 3D domed chambers (flat floor + arched dome ceiling!)
    this.carveOrganicChamber3D(queenPos.x, queenPos.y, queenPos.z, 7.2 * vScale, 4.4 * vScale, 5.8 * vScale);
    this.carveOrganicChamber3D(nurseryPos.x, nurseryPos.y, nurseryPos.z, 6.8 * vScale, 4.4 * vScale, 6.4 * vScale);
    this.carveOrganicChamber3D(granaryPos.x, granaryPos.y, granaryPos.z, 6.4 * vScale, 4.2 * vScale, 6.4 * vScale);
    this.carveOrganicChamber3D(
      deepPos.x,
      deepPos.y,
      deepPos.z,
      (isAtta ? 8.0 : 6.4) * vScale,
      (isAtta ? 5.0 : 4.2) * vScale,
      (isAtta ? 7.2 : 6.0) * vScale
    );
    this.carveOrganicChamber3D(antechamber.x, antechamber.y, antechamber.z, 4.8 * vScale, 3.6 * vScale, 4.8 * vScale);

    // Seed initial fine mineral sand/silt grains across the 3D topsoil and chamber floors
    this.seedInitialFineGrains(substrateId, rng);

    const chambers: Chamber[] = [
      {
        id: 'queen',
        name: 'Royal Chamber',
        kind: 'queen',
        x: queenPos.x,
        y: queenPos.y,
        z: queenPos.z,
        radius: Math.round(7.4 * vScale * 10) / 10,
        depthCm: this.gridYToDepthCm(queenPos.y),
      },
      {
        id: 'nursery',
        name: 'Brood Nursery',
        kind: 'nursery',
        x: nurseryPos.x,
        y: nurseryPos.y,
        z: nurseryPos.z,
        radius: Math.round(6.6 * vScale * 10) / 10,
        depthCm: this.gridYToDepthCm(nurseryPos.y),
      },
      {
        id: 'granary',
        name: 'Granary Vault',
        kind: 'granary',
        x: granaryPos.x,
        y: granaryPos.y,
        z: granaryPos.z,
        radius: Math.round(6.2 * vScale * 10) / 10,
        depthCm: this.gridYToDepthCm(granaryPos.y),
      },
      {
        id: 'deep',
        name: spec.hasFungusGarden ? 'Fungus Garden' : 'Compost Sump',
        kind: spec.hasFungusGarden ? 'fungus' : 'compost',
        x: deepPos.x,
        y: deepPos.y,
        z: deepPos.z,
        radius: Math.round((isAtta ? 7.6 : 6.0) * vScale * 10) / 10,
        depthCm: this.gridYToDepthCm(deepPos.y),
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
        depthCm: this.gridYToDepthCm(mulchPos.y),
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
          depthCm: this.gridYToDepthCm(antechamber.y),
        },
        {
          id: 'west',
          name: 'Front-West Gallery',
          kind: 'excavated',
          x: westGallery.x,
          y: westGallery.y,
          z: westGallery.z,
          radius: 5.2,
          depthCm: this.gridYToDepthCm(westGallery.y),
        },
        {
          id: 'east',
          name: 'East Vent Hall',
          kind: 'excavated',
          x: eastLookout.x,
          y: eastLookout.y,
          z: eastLookout.z,
          radius: 5.0,
          depthCm: this.gridYToDepthCm(eastLookout.y),
        }
      );
    }

    this.markAllChunksDirty();
    this.terrainVersion++;
    return chambers;
  }

  private pickGrainColor(substrateId: SubstrateId, depthNorm: number, rng: RngFn): number {
    const sub = SUBSTRATE_MAP[substrateId];
    const r = rng();
    if (r < 0.14) return sub.pebbleColor; // tiny quartz/mineral glint
    const sIdx = clamp(
      Math.floor(depthNorm * sub.strataColors.length + (rng() - 0.5) * 1.4),
      0,
      sub.strataColors.length - 1
    );
    return sub.strataColors[sIdx];
  }

  /** Re-seed resting surface & floor grains onto the current sculpted terrain */
  public reseedRestingGrains(substrateId: SubstrateId, rng: RngFn): void {
    this.seedInitialFineGrains(substrateId, rng);
  }

  /** Populate thousands of fine resting mineral grains on the 3D topsoil & excavated chamber floors */
  private seedInitialFineGrains(substrateId: SubstrateId, rng: RngFn): void {
    this.grains = [];
    this.grainCursor = 0;

    // 1. 1,600 fine loose grains scattered across the 3D surface & crater rim
    for (let i = 0; i < 1600; i++) {
      const gx = 2 + rng() * (GRID_W - 4);
      const gz = 2 + rng() * (GRID_D - 4);
      const gy = this.getSurfaceY(gx, gz) - 0.18;
      if (!this.isAir(gx, gy - 0.5, gz)) continue;
      this.grains.push({
        x: gx,
        y: gy,
        z: gz,
        vx: 0,
        vy: 0,
        vz: 0,
        color: this.pickGrainColor(substrateId, 0.08, rng),
        size: 0.45 + rng() * 0.75,
        active: false,
        age: 0,
      });
    }

    // 2. 900 fine talus grains scattered across subterranean tunnel & chamber floors
    let floorGrains = 0;
    for (let tries = 0; tries < 4500 && floorGrains < 900; tries++) {
      const gx = 3 + rng() * (GRID_W - 6);
      const gy = SURFACE_BASE_Y + 4 + rng() * (GRID_H - SURFACE_BASE_Y - 8);
      const gz = 3 + rng() * (GRID_D - 6);
      if (!this.isAir(gx, gy, gz)) continue;
      const fy = this.findFloorY(gx, gy, gz);
      if (fy < SURFACE_BASE_Y + 3 || fy >= GRID_H - 3) continue;
      const depthNorm = clamp((fy - SURFACE_BASE_Y) / (GRID_H - SURFACE_BASE_Y), 0, 1);
      this.grains.push({
        x: gx,
        y: fy - 0.14,
        z: gz,
        vx: 0,
        vy: 0,
        vz: 0,
        color: this.pickGrainColor(substrateId, depthNorm, rng),
        size: 0.4 + rng() * 0.7,
        active: false,
        age: 0,
      });
      floorGrains++;
    }
    this.grainsDirty = true;
    this.grainColorsDirty = true;
  }

  /** Spawn fine physically-simulated falling/rolling sand grains in 3D */
  public spawnFineGrains(
    cx: number,
    cy: number,
    cz: number,
    count: number,
    substrateId: SubstrateId,
    rng: RngFn,
    spread = 1.4,
    upwardKick = 0
  ): void {
    const depthNorm = clamp((cy - SURFACE_BASE_Y) / (GRID_H - SURFACE_BASE_Y), 0, 1);
    for (let i = 0; i < count; i++) {
      const gx = clamp(cx + (rng() - 0.5) * spread * 2, 1.5, GRID_W - 2.5);
      const gy = clamp(cy + (rng() - 0.5) * spread, 1.5, GRID_H - 2.5);
      const gz = clamp(cz + (rng() - 0.5) * spread * 2, 1.5, GRID_D - 2.5);
      const grain: GranularGrain = {
        x: gx,
        y: gy,
        z: gz,
        vx: (rng() - 0.5) * 4.5,
        vy: -upwardKick * rng() + (rng() - 0.3) * 2.2,
        vz: (rng() - 0.5) * 4.5,
        color: this.pickGrainColor(substrateId, depthNorm, rng),
        size: 0.42 + rng() * 0.78,
        active: true,
        age: 0,
      };
      if (this.grains.length < MAX_FINE_GRAINS) {
        this.grains.push(grain);
      } else {
        this.grains[this.grainCursor] = grain;
        this.grainCursor = (this.grainCursor + 1) % MAX_FINE_GRAINS;
      }
    }
    if (count > 0) {
      this.grainsDirty = true;
      this.grainColorsDirty = true;
    }
  }

  /** Wake any resting fine grains near a carved/disturbed 3D region so they physically fall! */
  public wakeGrainsNear(cx: number, cy: number, cz: number, radius: number): void {
    const r2 = radius * radius;
    let woke = false;
    for (let i = 0; i < this.grains.length; i++) {
      const g = this.grains[i];
      if (g.active) continue;
      const dx = g.x - cx;
      const dy = g.y - cy;
      const dz = g.z - cz;
      if (dx * dx + dy * dy + dz * dz <= r2) {
        g.active = true;
        g.vy = Math.max(g.vy, 0.5);
        woke = true;
      }
    }
    if (woke) {
      this.grainsDirty = true;
    }
  }

  /** Recompute surfaceY[z*GRID_W + x] from the 3D topsoil without dropping into deep tunnel shafts */
  public resyncSurfaceColumn(x: number, z: number): void {
    const ix = clamp(Math.floor(x), 0, GRID_W - 1);
    const iz = clamp(Math.floor(z), 0, GRID_D - 1);
    const zOff = iz * this.sliceSize;
    const maxTopsoilY = Math.min(GRID_H - 3, SURFACE_BASE_Y + 5);
    for (let y = 1; y <= maxTopsoilY; y++) {
      const d = this.soil[zOff + y * GRID_W + ix];
      if (d >= 0.5) {
        const prev = this.soil[zOff + (y - 1) * GRID_W + ix];
        const frac = d > prev ? (0.5 - prev) / (d - prev) : 0;
        this.surfaceY[iz * GRID_W + ix] = y - 1 + clamp(frac, 0, 1);
        return;
      }
    }
  }

  /**
   * Real 3D slope-driven granular angle-of-repose relaxation around (cx, cy, cz):
   * Loose soil mass on steep slopes above the moisture-dependent critical repose angle
   * physically avalanches downslope into the lowest of the 8 surrounding 3D neighbors!
   */
  public relaxGranularZone3D(
    cx: number,
    cy: number,
    cz: number,
    radius: number,
    moistureVal: number,
    substrateId: SubstrateId,
    rng: RngFn
  ): number {
    const sub = SUBSTRATE_MAP[substrateId];
    const cohesion = clamp((moistureVal - 0.22) * 1.35, 0, 1) * (1 - sub.collapseSensitivity * 0.75);
    // Dry sand critical repose threshold ~0.75 cells/cell (~36°); damp cohesive loam holds steeper slopes
    const maxSlope = 0.75 + cohesion * 1.45;

    const minX = Math.max(2, Math.floor(cx - radius));
    const maxX = Math.min(GRID_W - 3, Math.ceil(cx + radius));
    const minZ = Math.max(2, Math.floor(cz - radius));
    const maxZ = Math.min(GRID_D - 3, Math.ceil(cz + radius));
    const maxY = Math.min(GRID_H - 3, Math.ceil(cy + radius + 3));
    const minY = Math.max(2, Math.floor(cy - radius));

    let movedMass = 0;
    const dirs: ReadonlyArray<readonly [number, number]> = [
      [-1, 0], [1, 0], [0, -1], [0, 1],
      [-1, -1], [1, -1], [-1, 1], [1, 1],
    ];

    // Bottom-up 3D granular cellular relaxation pass
    for (let y = maxY; y >= minY; y--) {
      for (let z = minZ; z <= maxZ; z++) {
        const zOff = z * this.sliceSize;
        for (let x = minX; x <= maxX; x++) {
          const vi = zOff + y * GRID_W + x;
          const mass = this.soil[vi];
          if (mass < 0.35 || this.rockMask[vi] === 1) continue;

          // Only loose surface/floor grains (exposed to air directly above) avalanche freely
          if (this.soil[zOff + (y - 1) * GRID_W + x] >= 0.45) continue;

          // Find lowest open 3D neighbor below (y + 1)
          let bestIdx = -1;
          let bestRoom = 0;
          let bestDist = 1;
          for (let k = 0; k < 8; k++) {
            const nx = x + dirs[k][0];
            const nz = z + dirs[k][1];
            const distH = k < 4 ? 1.0 : 1.414;
            if (1.0 / distH <= maxSlope * 0.55) continue; // within angle of repose
            const ni = (nz * GRID_H + (y + 1)) * GRID_W + nx;
            if (this.rockMask[ni] === 1) continue;
            const room = 1.0 - this.soil[ni];
            if (room > bestRoom + 0.05) {
              bestRoom = room;
              bestIdx = ni;
              bestDist = distH;
            }
          }

          if (bestIdx !== -1 && bestRoom > 0.25) {
            const flow = Math.min(mass - 0.15, bestRoom, 0.32 / bestDist);
            if (flow > 0.02) {
              this.soil[vi] -= flow;
              this.soil[bestIdx] += flow;
              movedMass += flow;
            }
          }
        }
      }
    }

    if (movedMass > 0.05) {
      for (let z = minZ; z <= maxZ; z++) {
        for (let x = minX; x <= maxX; x++) {
          this.resyncSurfaceColumn(x, z);
        }
      }
      this.markRegionDirty(minX - 1, maxX + 1, minY - 1, maxY + 1, minZ - 1, maxZ + 1);
      this.spawnFineGrains(cx, cy, cz, Math.min(10, Math.ceil(movedMass * 3)), substrateId, rng, 1.2, 0.2);
      this.surfaceDirty = true;
      this.terrainVersion++;
    }
    return movedMass;
  }

  /**
   * Integrate 2-substep swept 3D ballistic gravity, soil-isosurface collision,
   * bouncing & slope rolling for fine grains, with two-way mass coupling on settle!
   */
  public stepFineGrains(dt: number, rng: RngFn): void {
    const gravity = 28.0;
    const totalDt = Math.min(dt, 0.04);
    if (totalDt <= 0) return;
    const subDt = totalDt * 0.5;
    const drag = Math.exp(-1.1 * subDt);
    let anyMoved = false;

    for (let i = 0; i < this.grains.length; i++) {
      const g = this.grains[i];
      if (!g.active) continue;
      anyMoved = true;
      g.age += totalDt;

      for (let sub = 0; sub < 2 && g.active; sub++) {
        g.vy += gravity * subDt;
        g.vx *= drag;
        g.vz *= drag;

        const nx = g.x + g.vx * subDt;
        const ny = g.y + g.vy * subDt;
        const nz = g.z + g.vz * subDt;

        // Tank glass wall collisions
        if (nx < 1.0 || nx > GRID_W - 2.0) {
          g.vx = -g.vx * 0.35;
          g.x = clamp(nx, 1.0, GRID_W - 2.0);
        } else {
          g.x = nx;
        }
        if (nz < 1.0 || nz > GRID_D - 2.0) {
          g.vz = -g.vz * 0.35;
          g.z = clamp(nz, 1.0, GRID_D - 2.0);
        } else {
          g.z = nz;
        }
        if (ny >= GRID_H - 2.0) {
          g.y = GRID_H - 2.0;
          g.vx *= 0.4;
          g.vz *= 0.4;
          g.vy = 0;
          if (Math.abs(g.vx) + Math.abs(g.vz) < 0.25) {
            g.active = false;
          }
          continue;
        }
        if (ny < 1.0) {
          g.y = 1.0;
          g.vy = Math.abs(g.vy) * 0.3;
          continue;
        }

        // Swept collision with 3D soil isosurface
        const density = this.sampleSoilSmooth(g.x, ny, g.z);
        if (density >= 0.48) {
          const gradMag = this.sampleSoilGradientOut(g.x, ny, g.z, gradTmp, 1.0);
          let snx = 0;
          let sny = -1;
          let snz = 0;
          if (gradMag > 0.02) {
            snx = -gradTmp.gx / gradMag;
            sny = -gradTmp.gy / gradMag;
            snz = -gradTmp.gz / gradMag;
          }
          g.x = clamp(g.x + snx * 0.16, 1.0, GRID_W - 2.0);
          g.y = clamp(ny + sny * 0.16, 1.0, GRID_H - 2.0);
          g.z = clamp(g.z + snz * 0.16, 1.0, GRID_D - 2.0);

          const vn = g.vx * snx + g.vy * sny + g.vz * snz;
          if (vn < 0) {
            const restitution = 0.14;
            g.vx -= (1 + restitution) * vn * snx;
            g.vy -= (1 + restitution) * vn * sny;
            g.vz -= (1 + restitution) * vn * snz;
            g.vx *= 0.56;
            g.vz *= 0.56;
            if (Math.abs(vn) > 2.5) {
              g.vx += (rng() - 0.5) * 1.1;
              g.vz += (rng() - 0.5) * 1.1;
            }
          }
          const speed2 = g.vx * g.vx + g.vy * g.vy + g.vz * g.vz;
          if ((sny < -0.52 && speed2 < 0.75) || g.age > 4.2) {
            g.vx = 0;
            g.vy = 0;
            g.vz = 0;
            g.active = false;
          }
        } else {
          g.y = ny;
        }
      }
    }

    if (anyMoved) {
      this.grainsDirty = true;
    }
  }

  public randomGroundedPoint(rng: RngFn): { x: number; y: number; z: number } {
    for (let tries = 0; tries < 140; tries++) {
      const x = 6 + rng() * (GRID_W - 12);
      const y = SURFACE_BASE_Y + 3 + rng() * (GRID_H - SURFACE_BASE_Y - 10);
      const z = 5 + rng() * (GRID_D - 10);
      if (this.isAir(x, y, z)) {
        const fy = this.findFloorY(x, y, z);
        const groundedY = Math.min(fy - 0.7, y + 4);
        if (this.isAir(x, groundedY, z)) return { x, y: groundedY, z };
        return { x, y, z };
      }
    }
    return { x: Math.round(GRID_W * 0.5), y: 24, z: Math.round(GRID_D * 0.56) };
  }

  /** Scan downward from (gx, gy, gz) to find the exact solid 3D soil floor surface */
  public findFloorY(gx: number, gy: number, gz = GRID_D * 0.5): number {
    const ix = clamp(Math.floor(gx), 1, GRID_W - 2);
    const iz = clamp(Math.floor(gz), 1, GRID_D - 2);
    const startY = clamp(Math.floor(gy), 1, GRID_H - 3);
    const zOff = iz * this.sliceSize;
    for (let y = startY; y < GRID_H - 2; y++) {
      const d = this.soil[zOff + y * GRID_W + ix];
      if (d >= 0.5) {
        const prev = y > 0 ? this.soil[zOff + (y - 1) * GRID_W + ix] : 0;
        const frac = d > prev ? (0.5 - prev) / (d - prev) : 0;
        return y - 1 + clamp(frac, 0, 1);
      }
    }
    return GRID_H - 2.5;
  }

  /** Approximate 3D distance (in grid cells) from (gx, gy, gz) to nearest solid soil cell (max 4.0) */
  public nearestSoilDist(gx: number, gy: number, gz = GRID_D * 0.5): number {
    const ix = clamp(Math.floor(gx), 2, GRID_W - 3);
    const iy = clamp(Math.floor(gy), 2, GRID_H - 3);
    const iz = clamp(Math.floor(gz), 2, GRID_D - 3);
    let bestD2 = 16;
    for (let dz = -2; dz <= 2; dz++) {
      const zOff = (iz + dz) * this.sliceSize;
      const dz2 = dz * dz;
      for (let dy = -2; dy <= 2; dy++) {
        const row = zOff + (iy + dy) * GRID_W;
        const dyz2 = dz2 + dy * dy;
        if (dyz2 >= bestD2) continue;
        for (let dx = -2; dx <= 2; dx++) {
          const d2 = dyz2 + dx * dx;
          if (d2 >= bestD2) continue;
          if (this.soil[row + ix + dx] >= 0.5) {
            bestD2 = d2;
          }
        }
      }
    }
    return Math.sqrt(bestD2);
  }

  /** Trilinear continuous 3D soil density query */
  public sampleSoilSmooth(gx: number, gy: number, gz = GRID_D * 0.5): number {
    const cx = clamp(gx, 0, GRID_W - 1.001);
    const cy = clamp(gy, 0, GRID_H - 1.001);
    const cz = clamp(gz, 0, GRID_D - 1.001);
    const x0 = Math.floor(cx);
    const y0 = Math.floor(cy);
    const z0 = Math.floor(cz);
    const tx = cx - x0;
    const ty = cy - y0;
    const tz = cz - z0;

    const z0Off = z0 * this.sliceSize;
    const z1Off = (z0 + 1) * this.sliceSize;
    const y0Off = y0 * GRID_W + x0;
    const y1Off = (y0 + 1) * GRID_W + x0;

    const c000 = this.soil[z0Off + y0Off];
    const c100 = this.soil[z0Off + y0Off + 1];
    const c010 = this.soil[z0Off + y1Off];
    const c110 = this.soil[z0Off + y1Off + 1];
    const c001 = this.soil[z1Off + y0Off];
    const c101 = this.soil[z1Off + y0Off + 1];
    const c011 = this.soil[z1Off + y1Off];
    const c111 = this.soil[z1Off + y1Off + 1];

    const c00 = c000 + (c100 - c000) * tx;
    const c10 = c010 + (c110 - c010) * tx;
    const c01 = c001 + (c101 - c001) * tx;
    const c11 = c011 + (c111 - c011) * tx;

    const c0 = c00 + (c10 - c00) * ty;
    const c1 = c01 + (c11 - c01) * ty;
    return c0 + (c1 - c0) * tz;
  }

  /**
   * Zero-allocation central-difference 3D soil density gradient pointing INTO solid soil.
   * Writes (gx, gy, gz) into `out` and returns the gradient magnitude.
   */
  public sampleSoilGradientOut(
    x: number,
    y: number,
    z: number,
    out: { gx: number; gy: number; gz: number },
    step = 1.15
  ): number {
    const gx = this.sampleSoilSmooth(x + step, y, z) - this.sampleSoilSmooth(x - step, y, z);
    const gy = this.sampleSoilSmooth(x, y + step, z) - this.sampleSoilSmooth(x, y - step, z);
    const gz = this.sampleSoilSmooth(x, y, z + step) - this.sampleSoilSmooth(x, y, z - step);
    out.gx = gx;
    out.gy = gy;
    out.gz = gz;
    return Math.hypot(gx, gy, gz);
  }

  public isAir(gx: number, gy: number, gz = GRID_D * 0.5): boolean {
    const ix = Math.floor(gx);
    const iy = Math.floor(gy);
    const iz = Math.floor(gz);
    if (
      ix < 1 ||
      ix >= GRID_W - 1 ||
      iy < 1 ||
      iy >= GRID_H - 2 ||
      iz < 1 ||
      iz >= GRID_D - 1
    ) {
      return false;
    }
    return this.soil[(iz * GRID_H + iy) * GRID_W + ix] < 0.5;
  }

  public isSoil(gx: number, gy: number, gz = GRID_D * 0.5): boolean {
    const ix = Math.floor(gx);
    const iy = Math.floor(gy);
    const iz = Math.floor(gz);
    if (
      ix < 0 ||
      ix >= GRID_W ||
      iy < 0 ||
      iy >= GRID_H ||
      iz < 0 ||
      iz >= GRID_D
    ) {
      return true;
    }
    return this.soil[(iz * GRID_H + iy) * GRID_W + ix] >= 0.5;
  }

  /** Bilinear 2D heightmap lookup for the 3D topsoil at (gx, gz) */
  public getSurfaceY(gx: number, gz = GRID_D * 0.5): number {
    const cx = clamp(gx, 0, GRID_W - 1.001);
    const cz = clamp(gz, 0, GRID_D - 1.001);
    const x0 = Math.floor(cx);
    const z0 = Math.floor(cz);
    const tx = cx - x0;
    const tz = cz - z0;
    const r0 = z0 * GRID_W + x0;
    const r1 = (z0 + 1) * GRID_W + x0;
    const v0 = this.surfaceY[r0] * (1 - tx) + this.surfaceY[r0 + 1] * tx;
    const v1 = this.surfaceY[r1] * (1 - tx) + this.surfaceY[r1 + 1] * tx;
    return v0 * (1 - tz) + v1 * tz;
  }

  public isOverTunnelMouth(gx: number, gz = GRID_D * 0.5): boolean {
    const ix = clamp(Math.round(gx), 2, GRID_W - 3);
    const iz = clamp(Math.round(gz), 2, GRID_D - 3);
    const sy = Math.floor(this.surfaceY[iz * GRID_W + ix]);
    return !this.isSoil(ix, sy + 1, iz) && !this.isSoil(ix, sy + 2, iz);
  }

  public gridYToDepthCm(gy: number): number {
    const depthGrid = Math.max(0, gy - SURFACE_BASE_Y);
    const maxSoilGrid = GRID_H - SURFACE_BASE_Y;
    return Number(((depthGrid / maxSoilGrid) * (TERRARIUM_HEIGHT_CM * 1.02)).toFixed(1));
  }

  /** Carve a true 3D curved Bezier tunnel in X, Y, AND Z */
  public carveTunnel3D(
    x0: number,
    y0: number,
    z0: number,
    x1: number,
    y1: number,
    z1: number,
    radius: number,
    rng: RngFn
  ): void {
    const totalLen = dist3(x0, y0, z0, x1, y1, z1);
    const steps = Math.max(8, Math.ceil(totalLen * 1.7));
    const midOffX = (rng() - 0.5) * 7.5;
    const midOffY = (rng() - 0.5) * 4.5;
    const midOffZ = (rng() - 0.5) * 7.5;
    const mx = clamp((x0 + x1) * 0.5 + midOffX, 4, GRID_W - 5);
    const my = clamp((y0 + y1) * 0.5 + midOffY, SURFACE_BASE_Y + 3, GRID_H - 5);
    const mz = clamp((z0 + z1) * 0.5 + midOffZ, 4, GRID_D - 5);

    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const omt = 1 - t;
      const cx = omt * omt * x0 + 2 * omt * t * mx + t * t * x1;
      const cy = omt * omt * y0 + 2 * omt * t * my + t * t * y1;
      const cz = omt * omt * z0 + 2 * omt * t * mz + t * t * z1;
      const wobble = 1 + Math.sin(t * Math.PI * 5) * 0.09;
      this.carveSmoothEllipsoid3D(
        cx,
        cy,
        cz,
        radius * wobble,
        radius * 0.9 * wobble,
        radius * wobble,
        true
      );
    }
  }

  /** Carves a realistic flat-bottomed, domed-ceiling 3D subterranean chamber */
  public carveOrganicChamber3D(
    cx: number,
    cy: number,
    cz: number,
    rx: number,
    ry: number,
    rz: number
  ): number {
    let removed = 0;
    const minX = Math.max(1, Math.floor(cx - rx - 2));
    const maxX = Math.min(GRID_W - 2, Math.ceil(cx + rx + 2));
    const minY = Math.max(3, Math.floor(cy - ry - 2));
    const maxY = Math.min(GRID_H - 3, Math.ceil(cy + ry + 2));
    const minZ = Math.max(1, Math.floor(cz - rz - 2));
    const maxZ = Math.min(GRID_D - 2, Math.ceil(cz + rz + 2));

    for (let z = minZ; z <= maxZ; z++) {
      const dz = (z - cz) / rz;
      const dz2 = dz * dz;
      const zOff = z * this.sliceSize;
      for (let y = minY; y <= maxY; y++) {
        const dyRaw = y - cy;
        const dy = dyRaw > 0 ? dyRaw / (ry * 0.68) : dyRaw / (ry * 1.12);
        const dyz2 = dy * dy + dz2;
        const yOff = zOff + y * GRID_W;
        for (let x = minX; x <= maxX; x++) {
          const dx = (x - cx) / rx;
          const organicWave = Math.sin(x * 0.52 + y * 0.41 + z * 0.47) * 0.05;
          const r = Math.sqrt(dx * dx + dyz2) + organicWave;
          if (r < 1.18) {
            const i = yOff + x;
            const prev = this.soil[i];
            const target = clamp((r - 0.82) / 0.36, 0, 1);
            if (target < prev) {
              if (prev >= 0.5 && target < 0.5) removed++;
              this.soil[i] = target;
              if (target < 0.5) this.rockMask[i] = 0;
            }
          }
        }
      }
    }

    if (removed > 0) {
      this.excavatedCells += removed;
      this.markRegionDirty(minX, maxX, minY, maxY, minZ, maxZ);
      this.terrainVersion++;
    }
    return removed;
  }

  /** Carve a smooth 3D ellipsoid (used by ants digging & user sculpt tool) */
  public carveSmoothEllipsoid3D(
    cx: number,
    cy: number,
    cz: number,
    rx: number,
    ry: number,
    rz: number,
    clearRocks = true
  ): number {
    let removed = 0;
    const minX = Math.max(1, Math.floor(cx - rx - 2));
    const maxX = Math.min(GRID_W - 2, Math.ceil(cx + rx + 2));
    const minY = Math.max(2, Math.floor(cy - ry - 2));
    const maxY = Math.min(GRID_H - 3, Math.ceil(cy + ry + 2));
    const minZ = Math.max(1, Math.floor(cz - rz - 2));
    const maxZ = Math.min(GRID_D - 2, Math.ceil(cz + rz + 2));

    for (let z = minZ; z <= maxZ; z++) {
      const dz = (z - cz) / rz;
      const dz2 = dz * dz;
      const zOff = z * this.sliceSize;
      for (let y = minY; y <= maxY; y++) {
        const dy = (y - cy) / ry;
        const dyz2 = dy * dy + dz2;
        const yOff = zOff + y * GRID_W;
        for (let x = minX; x <= maxX; x++) {
          const i = yOff + x;
          if (!clearRocks && this.rockMask[i] === 1) continue;
          const dx = (x - cx) / rx;
          const r = Math.sqrt(dx * dx + dyz2);
          if (r < 1.18) {
            const prev = this.soil[i];
            const target = clamp((r - 0.78) / 0.4, 0, 1);
            if (target < prev) {
              if (prev >= 0.5 && target < 0.5) removed++;
              this.soil[i] = target;
              if (target < 0.5 && clearRocks) this.rockMask[i] = 0;
            }
          }
        }
      }
    }

    if (removed > 0) {
      this.excavatedCells += removed;
      if (minY <= SURFACE_BASE_Y + 6) {
        for (let z = minZ; z <= maxZ; z++) {
          for (let x = minX; x <= maxX; x++) {
            this.resyncSurfaceColumn(x, z);
          }
        }
        this.surfaceDirty = true;
      }
      this.markRegionDirty(minX, maxX, minY, maxY, minZ, maxZ);
      this.wakeGrainsNear(cx, cy, cz, Math.max(rx, ry, rz) + 2.2);
      const ceilY = clamp(Math.floor(cy - ry - 1), SURFACE_BASE_Y + 2, GRID_H - 4);
      this.enqueueDisturbed(Math.round(cx), ceilY, Math.round(cz));
      this.terrainVersion++;
    }
    return removed;
  }

  /** Backward-compatible 2D-signature helper mapping to center Z if omitted */
  public carveSmoothOval(
    cx: number,
    cy: number,
    rx: number,
    ry: number,
    clearRocks = true,
    cz = GRID_D * 0.5
  ): number {
    return this.carveSmoothEllipsoid3D(cx, cy, cz, rx, ry, (rx + ry) * 0.5, clearRocks);
  }

  /** Pack soil back into an excavated 3D region below the topsoil */
  public packSmoothEllipsoid3D(
    cx: number,
    cy: number,
    cz: number,
    rx: number,
    ry: number,
    rz: number
  ): number {
    let added = 0;
    const minX = Math.max(1, Math.floor(cx - rx - 2));
    const maxX = Math.min(GRID_W - 2, Math.ceil(cx + rx + 2));
    const minY = Math.max(2, Math.floor(cy - ry - 2));
    const maxY = Math.min(GRID_H - 3, Math.ceil(cy + ry + 2));
    const minZ = Math.max(1, Math.floor(cz - rz - 2));
    const maxZ = Math.min(GRID_D - 2, Math.ceil(cz + rz + 2));

    for (let z = minZ; z <= maxZ; z++) {
      const dz = (z - cz) / rz;
      const dz2 = dz * dz;
      const zOff = z * this.sliceSize;
      for (let y = minY; y <= maxY; y++) {
        const dy = (y - cy) / ry;
        const dyz2 = dy * dy + dz2;
        const yOff = zOff + y * GRID_W;
        for (let x = minX; x <= maxX; x++) {
          if (y < this.surfaceY[z * GRID_W + x] - 0.5) continue;
          const dx = (x - cx) / rx;
          const r = Math.sqrt(dx * dx + dyz2);
          if (r < 1.15) {
            const i = yOff + x;
            const prev = this.soil[i];
            const target = clamp(1.0 - (r - 0.78) / 0.37, 0, 1);
            if (target > prev) {
              if (prev < 0.5 && target >= 0.5) added++;
              this.soil[i] = target;
            }
          }
        }
      }
    }

    if (added > 0) {
      this.excavatedCells = Math.max(0, this.excavatedCells - added);
      if (minY <= SURFACE_BASE_Y + 6) {
        for (let z = minZ; z <= maxZ; z++) {
          for (let x = minX; x <= maxX; x++) {
            this.resyncSurfaceColumn(x, z);
          }
        }
        this.surfaceDirty = true;
      }
      this.markRegionDirty(minX, maxX, minY, maxY, minZ, maxZ);
      this.enqueueDisturbed(Math.round(cx), Math.round(cy), Math.round(cz));
      this.terrainVersion++;
    }
    return added;
  }

  public packSmoothOval(
    cx: number,
    cy: number,
    rx: number,
    ry: number,
    cz = GRID_D * 0.5
  ): number {
    return this.packSmoothEllipsoid3D(cx, cy, cz, rx, ry, (rx + ry) * 0.5);
  }

  /**
   * Deposit excavated soil onto the 3D surface anthill crater mound around (entranceX, entranceZ),
   * relaxing local slopes via 3D angle-of-repose so an authentic 3D conical crater forms!
   */
  public depositSoilOnMound(
    entranceX: number,
    entranceZ: number,
    substrateId: SubstrateId,
    rng: RngFn
  ): void {
    const theta = rng() * Math.PI * 2;
    const rad = 2.8 + rng() * 3.4;
    const mx = clamp(Math.round(entranceX + Math.cos(theta) * rad), 3, GRID_W - 4);
    const mz = clamp(Math.round(entranceZ + Math.sin(theta) * rad), 3, GRID_D - 4);
    const sIdx = mz * GRID_W + mx;
    if (this.surfaceY[sIdx] <= SURFACE_BASE_Y - 4.2) return;

    // Raise crater rim height & relax neighbors for 3D angle-of-repose cone
    this.surfaceY[sIdx] -= 0.16;
    const neighbors: Array<[number, number]> = [
      [-1, 0],
      [1, 0],
      [0, -1],
      [0, 1],
    ];
    for (const [dx, dz] of neighbors) {
      const nx = mx + dx;
      const nz = mz + dz;
      if (nx < 2 || nx >= GRID_W - 2 || nz < 2 || nz >= GRID_D - 2) continue;
      const nIdx = nz * GRID_W + nx;
      // Angle-of-repose avalanche: if height difference > 0.65 cells, spill mass outward
      const diff = this.surfaceY[nIdx] - this.surfaceY[sIdx];
      if (diff > 0.65) {
        const spill = (diff - 0.65) * 0.35;
        this.surfaceY[sIdx] += spill * 0.5;
        this.surfaceY[nIdx] -= spill * 0.5;
      } else {
        this.surfaceY[nIdx] -= 0.04;
      }
    }

    const topY = Math.floor(this.surfaceY[sIdx]);
    for (let dz = -1; dz <= 1; dz++) {
      const nz = mz + dz;
      if (nz < 1 || nz >= GRID_D - 1) continue;
      for (let dx = -1; dx <= 1; dx++) {
        const nx = mx + dx;
        if (nx < 1 || nx >= GRID_W - 1) continue;
        for (let y = topY; y <= topY + 2; y++) {
          if (y >= 2 && y < GRID_H - 2) {
            const vi = this.idx(nx, y, nz);
            this.soil[vi] = Math.min(1, this.soil[vi] + (dx === 0 && dz === 0 ? 0.55 : 0.22));
          }
        }
      }
    }

    // Spawn 2–3 fine loose grains rolling down the crater flank!
    this.spawnFineGrains(mx, topY - 0.3, mz, 3, substrateId, rng, 0.7, 1.2);
    this.markRegionDirty(mx - 2, mx + 2, topY - 1, topY + 3, mz - 2, mz + 2);
    this.surfaceDirty = true;
    this.terrainVersion++;
  }

  /**
   * Mass-conserving 3D talus pile deposition with 3D angle-of-repose spreading
   * across the 5-column (center + N/S/E/W) footprint on the chamber floor below.
   */
  private depositTalusMass3D(
    cx: number,
    ceilingY: number,
    cz: number,
    totalMass: number
  ): number {
    let deposited = 0;
    const minDepositY = ceilingY + 2;
    let minYModified = GRID_H;
    let maxYModified = 0;

    const depositCol = (colX: number, colZ: number, share: number): number => {
      if (colX < 2 || colX >= GRID_W - 2 || colZ < 2 || colZ >= GRID_D - 2 || share <= 0) {
        return 0;
      }
      const floorY = this.findFloorY(colX, ceilingY + 1, colZ);
      const startY = clamp(Math.floor(floorY), minDepositY, GRID_H - 3);
      let rem = share;
      let colAdded = 0;
      const zOff = colZ * this.sliceSize;
      for (let ty = startY; ty >= minDepositY && rem > 1e-6; ty--) {
        const tIdx = zOff + ty * GRID_W + colX;
        if (this.rockMask[tIdx] === 1) continue;
        const room = 1 - this.soil[tIdx];
        if (room > 1e-6) {
          const add = Math.min(room, rem);
          this.soil[tIdx] += add;
          rem -= add;
          colAdded += add;
          if (ty < minYModified) minYModified = ty;
          if (ty > maxYModified) maxYModified = ty;
        }
      }
      return colAdded;
    };

    deposited += depositCol(cx, cz, totalMass * 0.48);
    deposited += depositCol(cx - 1, cz, totalMass * 0.13);
    deposited += depositCol(cx + 1, cz, totalMass * 0.13);
    deposited += depositCol(cx, cz - 1, totalMass * 0.13);
    deposited += depositCol(cx, cz + 1, totalMass * 0.13);

    const leftover = totalMass - deposited;
    if (leftover > 1e-6) {
      deposited += depositCol(cx, cz, leftover);
    }

    if (deposited > 1e-6 && minYModified <= maxYModified) {
      this.markRegionDirty(cx - 2, cx + 2, minYModified - 1, maxYModified + 1, cz - 2, cz + 2);
    }
    return deposited;
  }

  /**
   * 3D Granular Geotechnical Settling & Arch Collapse:
   * Dry or disturbed overhanging tunnel ceilings slump under gravity, conserving exact soil mass
   * into 3D conical talus piles on the floor below and emitting cascading fine sand grains!
   */
  public stepGeotechnicalSettling(
    substrateId: SubstrateId,
    moisturePct: number,
    sampleMoistureAt: (x: number, y: number, z: number) => number,
    rng: RngFn,
    onParticle: (p: SoilParticle) => void
  ): boolean {
    const sub = SUBSTRATE_MAP[substrateId];
    const dryness = clamp((sub.baseMoisture - moisturePct) / 38, 0, 1);

    // 1. Check disturbed voxels from recent excavation/filling first (fast localized settling)
    while (this.activeQueueCount > 0) {
      this.activeQueueCount--;
      const qx = clamp(this.activeQueueX[this.activeQueueCount], 3, GRID_W - 4);
      const qy = clamp(this.activeQueueY[this.activeQueueCount], SURFACE_BASE_Y + 2, GRID_H - 5);
      const qz = clamp(this.activeQueueZ[this.activeQueueCount], 3, GRID_D - 4);
      // Run real 3D angle-of-repose relaxation on disturbed zone first!
      const localM = sampleMoistureAt(qx, qy, qz);
      this.relaxGranularZone3D(qx, qy + 2, qz, 3.5, localM, substrateId, rng);

      // Loose dry overhang collapses immediately after disturbance
      if (localM < 0.48 && sub.collapseSensitivity > 0.1 && rng() < sub.collapseSensitivity * 0.8) {
        const vi = this.idx(qx, qy, qz);
        if (
          this.soil[vi] >= 0.5 &&
          this.rockMask[vi] === 0 &&
          this.soil[this.idx(qx, qy + 1, qz)] < 0.5 &&
          this.soil[this.idx(qx, qy + 2, qz)] < 0.5
        ) {
          const prevMass = this.soil[vi];
          const loosened = prevMass - 0.32;
          const deposited = this.depositTalusMass3D(qx, qy, qz, loosened);
          if (deposited > 1e-6) {
            this.soil[vi] = Math.max(0.32, prevMass - deposited);
            this.markRegionDirty(qx - 1, qx + 1, qy - 1, qy + 1, qz - 1, qz + 1);
            this.spawnFineGrains(qx, qy + 0.5, qz, 8, substrateId, rng, 0.9, 0);
            this.terrainVersion++;
            return true;
          }
        }
      }
    }

    // 2. Stochastic global dry-sand ceiling slumping (column scan finds true 3D overhangs)
    if (sub.collapseSensitivity <= 0.08 || moisturePct > sub.baseMoisture - 4) return false;
    const chance = sub.collapseSensitivity * dryness * 0.28;
    if (rng() > chance) return false;

    for (let tries = 0; tries < 24; tries++) {
      const x = 4 + Math.floor(rng() * (GRID_W - 8));
      const z = 4 + Math.floor(rng() * (GRID_D - 8));
      const startY = Math.max(SURFACE_BASE_Y + 3, Math.floor(this.getSurfaceY(x, z)) + 3);
      for (let y = startY; y < GRID_H - 6; y++) {
        const vi = this.idx(x, y, z);
        if (
          this.soil[vi] >= 0.5 &&
          this.rockMask[vi] === 0 &&
          this.soil[this.idx(x, y + 1, z)] < 0.5 &&
          this.soil[this.idx(x, y + 2, z)] < 0.5 &&
          sampleMoistureAt(x, y, z) < 0.52
        ) {
          const prevMass = this.soil[vi];
          const loosenedMass = prevMass - 0.35;
          const deposited = this.depositTalusMass3D(x, y, z, loosenedMass);
          if (deposited <= 1e-6) continue;

          this.soil[vi] = Math.max(0.35, prevMass - deposited);
          this.markRegionDirty(x - 1, x + 1, y - 1, y + 1, z - 1, z + 1);
          this.spawnFineGrains(x, y + 0.4, z, 10, substrateId, rng, 1.0, 0);
          this.terrainVersion++;
          onParticle({
            x,
            y,
            z,
            vx: (rng() - 0.5) * 2.5,
            vy: 2,
            vz: (rng() - 0.5) * 2.5,
            life: 0,
            maxLife: 0.75,
            color: sub.strataColors[1],
            size: 0.2,
            kind: 'soil',
          });
          return true;
        }
      }
    }
    return false;
  }
}
