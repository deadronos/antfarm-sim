import {
  GRID_H,
  GRID_W,
  SPECIES_MAP,
  SUBSTRATE_MAP,
  SURFACE_BASE_Y,
  TERRARIUM_HEIGHT_CM,
} from './config';
import { clamp, dist } from './math';
import { RngFn } from './prng';
import { Chamber, SoilParticle, SpeciesId, SubstrateId } from './types';

export interface Pebble {
  x: number;
  y: number;
  rx: number;
  ry: number;
  angle: number;
  shade: number;
}

export class TerrainGrid {
  public readonly width = GRID_W;
  public readonly height = GRID_H;

  /** Continuous soil density field: 0 = air/tunnel, 1 = solid earth (isosurface at 0.5) */
  public readonly soil: Float32Array;
  /** Embedded mineral pebbles (1 = rock, 0 = soil) */
  public readonly rockMask: Uint8Array;
  /** Smooth analytical pebbles for photorealistic high-res cutaway painting */
  public pebbles: Pebble[] = [];
  /** Surface contour Y in grid space */
  public readonly surfaceY: Float32Array;

  public soilDirty = true;
  public surfaceDirty = true;
  public terrainVersion = 1;
  public excavatedCells = 0;

  constructor() {
    const size = GRID_W * GRID_H;
    this.soil = new Float32Array(size);
    this.rockMask = new Uint8Array(size);
    this.surfaceY = new Float32Array(GRID_W);
  }

  public reset(): void {
    this.excavatedCells = 0;
    this.rockMask.fill(0);
    this.pebbles = [];
    this.soilDirty = true;
    this.surfaceDirty = true;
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

    // 1. Organic undulating surface contour with natural entrance crater rim
    for (let x = 0; x < GRID_W; x++) {
      const wave =
        Math.sin(x * 0.055) * 2.1 +
        Math.cos(x * 0.13 + 0.7) * 1.1 +
        Math.sin(x * 0.27) * 0.35;
      const dx = Math.abs(x - cxMid);
      let crater = 0;
      if (dx < 16) {
        const ring = Math.exp(-Math.pow((dx - 6.5) / 4.2, 2));
        crater = -ring * 2.6;
      }
      this.surfaceY[x] = SURFACE_BASE_Y + wave + crater;
    }

    // 2. Smooth continuous soil density
    for (let y = 0; y < GRID_H; y++) {
      for (let x = 0; x < GRID_W; x++) {
        const idx = y * GRID_W + x;
        const depth = y - this.surfaceY[x];
        this.soil[idx] = clamp(depth * 0.68 + 0.5, 0, 1);
      }
    }

    // Scatter realistic smooth organic mineral pebbles in mid/deep strata
    const pebbleCount = Math.round(GRID_W * GRID_H * sub.rockDensity * 0.075);
    for (let p = 0; p < pebbleCount; p++) {
      const rx = 10 + rng() * (GRID_W - 20);
      const ry = SURFACE_BASE_Y + 12 + rng() * (GRID_H - SURFACE_BASE_Y - 20);
      const radX = 1.4 + rng() * 2.4;
      const radY = radX * (0.58 + rng() * 0.34);
      const angle = (rng() - 0.5) * 1.1;
      const shade = 0.72 + rng() * 0.36;
      this.pebbles.push({ x: rx, y: ry, rx: radX, ry: radY, angle, shade });

      const maxR = Math.max(radX, radY);
      const minX = Math.max(4, Math.floor(rx - maxR));
      const maxX = Math.min(GRID_W - 5, Math.ceil(rx + maxR));
      const minY = Math.max(SURFACE_BASE_Y + 6, Math.floor(ry - maxR));
      const maxY = Math.min(GRID_H - 6, Math.ceil(ry + maxR));
      const ca = Math.cos(-angle);
      const sa = Math.sin(-angle);
      for (let y = minY; y <= maxY; y++) {
        for (let x = minX; x <= maxX; x++) {
          const ddx = x - rx;
          const ddy = y - ry;
          const lx = (ddx * ca - ddy * sa) / radX;
          const ly = (ddx * sa + ddy * ca) / radY;
          if (lx * lx + ly * ly <= 1.0) {
            this.rockMask[y * GRID_W + x] = 1;
          }
        }
      }
    }

    // 3. Carve species-differentiated branching subterranean architecture
    const spec = SPECIES_MAP[speciesId];
    const isCamponotus = speciesId === 'camponotus';
    const isLasius = speciesId === 'lasius_niger';
    const isAtta = speciesId === 'atta_cephalotes';

    const tunnelScale = isCamponotus ? 1.18 : isLasius ? 0.92 : 1.04;
    const vaultScaleX = isCamponotus ? 1.24 : isLasius ? 0.96 : 1.06;
    const vaultScaleY = isCamponotus ? 1.18 : isLasius ? 0.95 : 1.05;

    const entrance = { x: cxMid, y: Math.floor(this.surfaceY[cxMid]) };
    const antechamber = { x: cxMid - 2, y: 44 };
    const westBend = { x: 56, y: 54 };
    const eastBend = { x: 122, y: 51 };
    const queenPos = { x: 86, y: 86 };
    const nurseryPos = { x: 44, y: 76 };
    const granaryPos = { x: 134, y: 68 };
    const deepPos = { x: 124, y: 97 };
    const westGallery = { x: 30, y: 49 };
    const eastLookout = { x: 150, y: 45 };

    this.carveTunnel(entrance.x, entrance.y - 2, antechamber.x, antechamber.y, 3.2 * tunnelScale, rng);
    this.carveTunnel(antechamber.x, antechamber.y, 82, 66, 3.0 * tunnelScale, rng);
    this.carveTunnel(82, 66, queenPos.x, queenPos.y, 3.2 * tunnelScale, rng);
    this.carveTunnel(antechamber.x, antechamber.y, westBend.x, westBend.y, 2.9 * tunnelScale, rng);
    this.carveTunnel(westBend.x, westBend.y, nurseryPos.x, nurseryPos.y, 2.9 * tunnelScale, rng);
    this.carveTunnel(nurseryPos.x, nurseryPos.y, queenPos.x, queenPos.y, 2.7 * tunnelScale, rng);
    this.carveTunnel(antechamber.x, antechamber.y, eastBend.x, eastBend.y, 2.9 * tunnelScale, rng);
    this.carveTunnel(eastBend.x, eastBend.y, granaryPos.x, granaryPos.y, 2.9 * tunnelScale, rng);
    this.carveTunnel(queenPos.x, queenPos.y, deepPos.x, deepPos.y, 2.7 * tunnelScale, rng);
    this.carveTunnel(granaryPos.x, granaryPos.y, deepPos.x, deepPos.y, 2.6 * tunnelScale, rng);

    // Lasius niger: dense branching labyrinthine cross-corridors
    if (isLasius) {
      this.carveTunnel(westBend.x, westBend.y, 82, 66, 2.35, rng);
      this.carveTunnel(82, 66, eastBend.x, eastBend.y, 2.35, rng);
      this.carveTunnel(nurseryPos.x + 14, nurseryPos.y + 8, queenPos.x - 10, queenPos.y + 4, 2.25, rng);
      this.carveTunnel(82, 66, granaryPos.x - 10, granaryPos.y + 4, 2.25, rng);
    }

    // Atta cephalotes: auxiliary leaf-mulching vestibule above the cavernous Fungus Garden
    const mulchPos = { x: 112, y: 78 };
    if (isAtta) {
      this.carveTunnel(eastBend.x, eastBend.y, mulchPos.x, mulchPos.y, 2.9, rng);
      this.carveTunnel(mulchPos.x, mulchPos.y, deepPos.x, deepPos.y, 3.0, rng);
      this.carveOrganicChamber(mulchPos.x, mulchPos.y, 8.6, 5.4);
    }

    if (demoMode) {
      this.carveTunnel(westBend.x, westBend.y, westGallery.x, westGallery.y, 2.6 * tunnelScale, rng);
      this.carveOrganicChamber(westGallery.x, westGallery.y, 8.5 * vaultScaleX, 5.2 * vaultScaleY);
      this.carveTunnel(eastBend.x, eastBend.y, eastLookout.x, eastLookout.y, 2.6 * tunnelScale, rng);
      this.carveOrganicChamber(eastLookout.x, eastLookout.y, 8.2 * vaultScaleX, 5.0 * vaultScaleY);
      const eastMouthY = Math.floor(this.surfaceY[146]);
      this.carveTunnel(eastLookout.x, eastLookout.y, 146, eastMouthY - 2, 2.5 * tunnelScale, rng);
    }

    // Carve vaulted domed chambers (flat floor + arched ceiling like real ant nests)
    this.carveOrganicChamber(queenPos.x, queenPos.y, 14.2 * vaultScaleX, 7.6 * vaultScaleY);
    this.carveOrganicChamber(nurseryPos.x, nurseryPos.y, 12.2 * vaultScaleX, 6.8 * vaultScaleY);
    this.carveOrganicChamber(granaryPos.x, granaryPos.y, 11.4 * vaultScaleX, 6.4 * vaultScaleY);
    this.carveOrganicChamber(
      deepPos.x,
      deepPos.y,
      (isAtta ? 14.0 : 10.6) * vaultScaleX,
      (isAtta ? 7.8 : 6.2) * vaultScaleY
    );
    this.carveOrganicChamber(antechamber.x, antechamber.y, 7.8 * vaultScaleX, 5.2 * vaultScaleY);

    const chambers: Chamber[] = [
      {
        id: 'queen',
        name: 'Royal Chamber',
        kind: 'queen',
        x: queenPos.x,
        y: queenPos.y,
        radius: Math.round(12 * vaultScaleX * 10) / 10,
        depthCm: this.gridYToDepthCm(queenPos.y),
      },
      {
        id: 'nursery',
        name: 'Brood Nursery',
        kind: 'nursery',
        x: nurseryPos.x,
        y: nurseryPos.y,
        radius: Math.round(10.5 * vaultScaleX * 10) / 10,
        depthCm: this.gridYToDepthCm(nurseryPos.y),
      },
      {
        id: 'granary',
        name: 'Granary Vault',
        kind: 'granary',
        x: granaryPos.x,
        y: granaryPos.y,
        radius: Math.round(10 * vaultScaleX * 10) / 10,
        depthCm: this.gridYToDepthCm(granaryPos.y),
      },
      {
        id: 'deep',
        name: spec.hasFungusGarden ? 'Fungus Garden' : 'Compost Sump',
        kind: spec.hasFungusGarden ? 'fungus' : 'compost',
        x: deepPos.x,
        y: deepPos.y,
        radius: Math.round((isAtta ? 12.6 : 9.5) * vaultScaleX * 10) / 10,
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
        radius: 8.2,
        depthCm: this.gridYToDepthCm(mulchPos.y),
      });
    }

    if (demoMode) {
      chambers.push(
        {
          id: 'hub',
          name: 'Antechamber',
          kind: 'excavated',
          x: antechamber.x,
          y: antechamber.y,
          radius: 7,
          depthCm: this.gridYToDepthCm(antechamber.y),
        },
        {
          id: 'west',
          name: 'West Gallery',
          kind: 'excavated',
          x: westGallery.x,
          y: westGallery.y,
          radius: 7.5,
          depthCm: this.gridYToDepthCm(westGallery.y),
        },
        {
          id: 'east',
          name: 'East Vent Hall',
          kind: 'excavated',
          x: eastLookout.x,
          y: eastLookout.y,
          radius: 7.2,
          depthCm: this.gridYToDepthCm(eastLookout.y),
        }
      );
    }

    return chambers;
  }

  public randomGroundedPoint(rng: RngFn): { x: number; y: number } {
    for (let tries = 0; tries < 120; tries++) {
      const x = 16 + rng() * (GRID_W - 32);
      const y = SURFACE_BASE_Y + 4 + rng() * (GRID_H - SURFACE_BASE_Y - 16);
      if (this.isAir(x, y)) {
        const fy = this.findFloorY(x, y);
        const groundedY = Math.min(fy - 0.95, y + 6);
        if (this.isAir(x, groundedY)) return { x, y: groundedY };
        return { x, y };
      }
    }
    return { x: Math.round(GRID_W * 0.5), y: 46 };
  }

  /** Scan downward from (gx, gy) to find the exact solid soil floor surface */
  public findFloorY(gx: number, gy: number): number {
    const ix = clamp(Math.floor(gx), 2, GRID_W - 3);
    const startY = clamp(Math.floor(gy), 2, GRID_H - 4);
    for (let y = startY; y < GRID_H - 3; y++) {
      const d = this.soil[y * GRID_W + ix];
      if (d >= 0.5) {
        const prev = y > 0 ? this.soil[(y - 1) * GRID_W + ix] : 0;
        const frac = d > prev ? (0.5 - prev) / (d - prev) : 0;
        return y - 1 + clamp(frac, 0, 1);
      }
    }
    return GRID_H - 4;
  }

  /** Returns approximate distance (in grid cells) from (gx, gy) to the nearest solid soil cell (max 4.0) */
  public nearestSoilDist(gx: number, gy: number): number {
    const ix = clamp(Math.floor(gx), 3, GRID_W - 4);
    const iy = clamp(Math.floor(gy), 3, GRID_H - 4);
    let bestD2 = 16;
    for (let dy = -3; dy <= 3; dy++) {
      const row = (iy + dy) * GRID_W;
      for (let dx = -3; dx <= 3; dx++) {
        const d2 = dx * dx + dy * dy;
        if (d2 >= bestD2) continue;
        if (this.soil[row + ix + dx] >= 0.5) {
          bestD2 = d2;
        }
      }
    }
    return Math.sqrt(bestD2);
  }

  /** Bilinear continuous soil density query for smooth whisker feelers */
  public sampleSoilSmooth(gx: number, gy: number): number {
    const cx = clamp(gx, 0, GRID_W - 1.001);
    const cy = clamp(gy, 0, GRID_H - 1.001);
    const x0 = Math.floor(cx);
    const y0 = Math.floor(cy);
    const tx = cx - x0;
    const ty = cy - y0;
    const i00 = y0 * GRID_W + x0;
    const v0 = this.soil[i00] * (1 - tx) + this.soil[i00 + 1] * tx;
    const v1 = this.soil[i00 + GRID_W] * (1 - tx) + this.soil[i00 + GRID_W + 1] * tx;
    return v0 * (1 - ty) + v1 * ty;
  }

  /**
   * Zero-allocation central-difference soil density gradient pointing INTO solid soil.
   * Writes (gx, gy) into `out` and returns the gradient magnitude.
   */
  public sampleSoilGradientOut(
    x: number,
    y: number,
    out: { gx: number; gy: number },
    step = 1.25
  ): number {
    const gx = this.sampleSoilSmooth(x + step, y) - this.sampleSoilSmooth(x - step, y);
    const gy = this.sampleSoilSmooth(x, y + step) - this.sampleSoilSmooth(x, y - step);
    out.gx = gx;
    out.gy = gy;
    return Math.hypot(gx, gy);
  }

  public isAir(gx: number, gy: number): boolean {
    const ix = Math.floor(gx);
    const iy = Math.floor(gy);
    if (ix < 2 || ix >= GRID_W - 2 || iy < 2 || iy >= GRID_H - 3) return false;
    return this.soil[iy * GRID_W + ix] < 0.5;
  }

  public isSoil(gx: number, gy: number): boolean {
    const ix = Math.floor(gx);
    const iy = Math.floor(gy);
    if (ix < 0 || ix >= GRID_W || iy < 0 || iy >= GRID_H) return true;
    return this.soil[iy * GRID_W + ix] >= 0.5;
  }

  public getSurfaceY(gx: number): number {
    const clamped = clamp(gx, 0, GRID_W - 1.001);
    const i0 = Math.floor(clamped);
    const i1 = Math.min(GRID_W - 1, i0 + 1);
    const frac = clamped - i0;
    return this.surfaceY[i0] * (1 - frac) + this.surfaceY[i1] * frac;
  }

  public isOverTunnelMouth(gx: number): boolean {
    const ix = clamp(Math.round(gx), 3, GRID_W - 4);
    const sy = Math.floor(this.surfaceY[ix]);
    return !this.isSoil(ix, sy + 1) && !this.isSoil(ix, sy + 3);
  }

  public gridYToDepthCm(gy: number): number {
    const depthGrid = Math.max(0, gy - SURFACE_BASE_Y);
    const maxSoilGrid = GRID_H - SURFACE_BASE_Y;
    return Number(((depthGrid / maxSoilGrid) * (TERRARIUM_HEIGHT_CM * 1.05)).toFixed(1));
  }

  public carveTunnel(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    radius: number,
    rng: RngFn
  ): void {
    const steps = Math.ceil(dist(x0, y0, x1, y1) * 1.9);
    const midOffX = (rng() - 0.5) * 9;
    const midOffY = (rng() - 0.5) * 6;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const omt = 1 - t;
      const cx = omt * omt * x0 + 2 * omt * t * ((x0 + x1) * 0.5 + midOffX) + t * t * x1;
      const cy = omt * omt * y0 + 2 * omt * t * ((y0 + y1) * 0.5 + midOffY) + t * t * y1;
      const wobble = 1 + Math.sin(t * Math.PI * 5) * 0.08;
      this.carveSmoothOval(cx, cy, radius * wobble, radius * 0.92 * wobble, true);
    }
  }

  /** Carves a realistic flat-bottomed, vaulted-ceiling ant chamber */
  public carveOrganicChamber(cx: number, cy: number, rx: number, ry: number): number {
    let removed = 0;
    const minX = Math.max(3, Math.floor(cx - rx - 2));
    const maxX = Math.min(GRID_W - 4, Math.ceil(cx + rx + 2));
    const minY = Math.max(5, Math.floor(cy - ry - 2));
    const maxY = Math.min(GRID_H - 5, Math.ceil(cy + ry + 2));

    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        const dx = (x - cx) / rx;
        const dyRaw = y - cy;
        const dy = dyRaw > 0 ? dyRaw / (ry * 0.72) : dyRaw / (ry * 1.12);
        const organicWave = Math.sin(x * 0.45 + y * 0.35) * 0.05;
        const r = Math.sqrt(dx * dx + dy * dy) + organicWave;

        if (r < 1.18) {
          const idx = y * GRID_W + x;
          const prev = this.soil[idx];
          const target = clamp((r - 0.82) / 0.36, 0, 1);
          if (target < prev) {
            if (prev >= 0.5 && target < 0.5) removed++;
            this.soil[idx] = target;
            if (target < 0.5) this.rockMask[idx] = 0;
          }
        }
      }
    }
    if (removed > 0) {
      this.excavatedCells += removed;
      this.soilDirty = true;
      this.terrainVersion++;
    }
    return removed;
  }

  public carveSmoothOval(
    cx: number,
    cy: number,
    rx: number,
    ry: number,
    clearRocks = true
  ): number {
    let removed = 0;
    const minX = Math.max(3, Math.floor(cx - rx - 2));
    const maxX = Math.min(GRID_W - 4, Math.ceil(cx + rx + 2));
    const minY = Math.max(5, Math.floor(cy - ry - 2));
    const maxY = Math.min(GRID_H - 5, Math.ceil(cy + ry + 2));

    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        const idx = y * GRID_W + x;
        if (!clearRocks && this.rockMask[idx] === 1) continue;
        const dx = (x - cx) / rx;
        const dy = (y - cy) / ry;
        const r = Math.sqrt(dx * dx + dy * dy);
        if (r < 1.18) {
          const prev = this.soil[idx];
          const target = clamp((r - 0.78) / 0.4, 0, 1);
          if (target < prev) {
            if (prev >= 0.5 && target < 0.5) removed++;
            this.soil[idx] = target;
            if (target < 0.5 && clearRocks) this.rockMask[idx] = 0;
          }
        }
      }
    }
    if (removed > 0) {
      this.excavatedCells += removed;
      this.soilDirty = true;
      this.terrainVersion++;
    }
    return removed;
  }

  /** Fills and packs soil smoothly back into an excavated region below the surface */
  public packSmoothOval(cx: number, cy: number, rx: number, ry: number): number {
    let added = 0;
    const minX = Math.max(3, Math.floor(cx - rx - 2));
    const maxX = Math.min(GRID_W - 4, Math.ceil(cx + rx + 2));
    const minY = Math.max(5, Math.floor(cy - ry - 2));
    const maxY = Math.min(GRID_H - 5, Math.ceil(cy + ry + 2));

    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        if (y < this.surfaceY[x] - 0.5) continue;
        const idx = y * GRID_W + x;
        const dx = (x - cx) / rx;
        const dy = (y - cy) / ry;
        const r = Math.sqrt(dx * dx + dy * dy);
        if (r < 1.15) {
          const prev = this.soil[idx];
          const target = clamp(1.0 - (r - 0.78) / 0.37, 0, 1);
          if (target > prev) {
            if (prev < 0.5 && target >= 0.5) added++;
            this.soil[idx] = target;
          }
        }
      }
    }
    if (added > 0) {
      this.excavatedCells = Math.max(0, this.excavatedCells - added);
      this.soilDirty = true;
      this.terrainVersion++;
    }
    return added;
  }

  /** Deposit a tiny soil grain onto the surface anthill crater mound */
  public depositSoilOnMound(entranceX: number, rng: RngFn): void {
    const side = rng() < 0.5 ? -1 : 1;
    const mx = clamp(Math.round(entranceX + side * (4.2 + rng() * 5.2)), 8, GRID_W - 9);
    if (this.surfaceY[mx] <= SURFACE_BASE_Y - 5.2) return;

    this.surfaceY[mx] -= 0.18;
    if (mx > 4) this.surfaceY[mx - 1] -= 0.08;
    if (mx < GRID_W - 5) this.surfaceY[mx + 1] -= 0.08;

    const topY = Math.floor(this.surfaceY[mx]);
    for (let dx = -1; dx <= 1; dx++) {
      const nx = mx + dx;
      if (nx < 3 || nx >= GRID_W - 3) continue;
      for (let y = topY; y <= topY + 2; y++) {
        if (y >= 4 && y < GRID_H - 3) {
          const idx = y * GRID_W + nx;
          this.soil[idx] = Math.min(1, this.soil[idx] + (dx === 0 ? 0.55 : 0.25));
        }
      }
    }
    this.soilDirty = true;
    this.surfaceDirty = true;
    this.terrainVersion++;
  }

  /**
   * Deposit loosened ceiling sand onto the floor below as a small 3-column talus pile,
   * spilling upward if a floor cell reaches 1.0 density so total soil mass is conserved.
   */
  private depositTalusMass(cx: number, ceilingY: number, totalMass: number): number {
    let deposited = 0;
    const minDepositY = ceilingY + 2;

    const depositColumn = (colX: number, share: number): number => {
      if (colX < 3 || colX >= GRID_W - 3 || share <= 0) return 0;
      const floorY = this.findFloorY(colX, ceilingY + 1);
      const startY = clamp(Math.floor(floorY), minDepositY, GRID_H - 4);
      let rem = share;
      let colAdded = 0;
      for (let ty = startY; ty >= minDepositY && rem > 1e-6; ty--) {
        const tIdx = ty * GRID_W + colX;
        if (this.rockMask[tIdx] === 1) continue;
        const room = 1 - this.soil[tIdx];
        if (room > 1e-6) {
          const add = Math.min(room, rem);
          this.soil[tIdx] += add;
          rem -= add;
          colAdded += add;
        }
      }
      return colAdded;
    };

    const centerTarget = totalMass * 0.6;
    const flankTarget = totalMass * 0.2;
    deposited += depositColumn(cx, centerTarget);
    deposited += depositColumn(cx - 1, flankTarget);
    deposited += depositColumn(cx + 1, flankTarget);

    // If flanks couldn't absorb their full share, spill any remaining mass onto the center column
    const leftover = totalMass - deposited;
    if (leftover > 1e-6) {
      deposited += depositColumn(cx, leftover);
    }
    return deposited;
  }

  /** Dry sandy ceiling overhangs gently slump and deposit loosened sand onto the floor below (mass-conserving) */
  public stepGeotechnicalSettling(
    substrateId: SubstrateId,
    moisturePct: number,
    moistureField: Float32Array,
    rng: RngFn,
    onParticle: (p: SoilParticle) => void
  ): boolean {
    const sub = SUBSTRATE_MAP[substrateId];
    if (sub.collapseSensitivity <= 0.08 || moisturePct > sub.baseMoisture - 4) return false;

    const dryness = clamp((sub.baseMoisture - moisturePct) / 40, 0, 1);
    const chance = sub.collapseSensitivity * dryness * 0.15;
    if (rng() > chance) return false;

    for (let tries = 0; tries < 25; tries++) {
      const x = 12 + Math.floor(rng() * (GRID_W - 24));
      const y = SURFACE_BASE_Y + 8 + Math.floor(rng() * (GRID_H - SURFACE_BASE_Y - 18));
      const idx = y * GRID_W + x;
      if (
        this.soil[idx] >= 0.5 &&
        this.rockMask[idx] === 0 &&
        this.soil[idx + GRID_W] < 0.5 &&
        this.soil[idx + GRID_W * 2] < 0.5 &&
        moistureField[idx] < 0.52
      ) {
        const prevMass = this.soil[idx];
        const loosenedMass = prevMass - 0.35;
        const deposited = this.depositTalusMass(x, y, loosenedMass);
        if (deposited <= 1e-6) continue;

        this.soil[idx] = Math.max(0.35, prevMass - deposited);
        this.soilDirty = true;
        this.terrainVersion++;
        onParticle({
          x,
          y,
          z: (rng() - 0.5) * 0.5,
          vx: (rng() - 0.5) * 2.5,
          vy: 2,
          vz: (rng() - 0.5) * 0.6,
          life: 0,
          maxLife: 0.75,
          color: sub.strataColors[1],
          size: 0.2,
          kind: 'soil',
        });
        return true;
      }
    }
    return false;
  }
}
