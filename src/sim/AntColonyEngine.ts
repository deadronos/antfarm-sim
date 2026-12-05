import {
  GRID_H,
  GRID_W,
  SPECIES_MAP,
  SUBSTRATE_MAP,
  SURFACE_BASE_Y,
  TERRARIUM_HEIGHT_CM,
} from './config';
import {
  AntCaste,
  AntEntity,
  BroodItem,
  Chamber,
  ColonyConfig,
  ColonyFocus,
  ColonySnapshot,
  FieldLogEntry,
  FoodDrop,
  MistParticle,
  SoilParticle,
  SpeciesId,
  SubstrateId,
} from './types';

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function dist(ax: number, ay: number, bx: number, by: number): number {
  const dx = ax - bx;
  const dy = ay - by;
  return Math.sqrt(dx * dx + dy * dy);
}

export class AntColonyEngine {
  public colonyName: string;
  public speciesId: SpeciesId;
  public substrateId: SubstrateId;
  public focus: ColonyFocus = 'balanced';

  public readonly width = GRID_W;
  public readonly height = GRID_H;
  public soil: Uint8Array;
  public surfaceY: Float32Array;
  public foodPheromone: Float32Array;
  public homePheromone: Float32Array;
  public soilDirty = true;

  // Cached BFS distance fields for smooth tunnel & surface navigation
  private navDirty = true;
  private distToSurface: Int16Array;
  private distToGranary: Int16Array;
  private distToNursery: Int16Array;
  private distToQueen: Int16Array;
  private surfaceEntrances: number[] = [60];
  private bfsQueue: Int32Array;

  public ants: AntEntity[] = [];
  public foodDrops: FoodDrop[] = [];
  public brood: BroodItem[] = [];
  public chambers: Chamber[] = [];
  public soilParticles: SoilParticle[] = [];
  public mistParticles: MistParticle[] = [];
  public fieldLog: FieldLogEntry[] = [];

  public selectedAntId: number | null = null;

  // Resources & climate
  public nectarPct = 84;
  public seedsPct = 68;
  public proteinPct = 52;
  public moisturePct = 68;
  public temperatureC = 23.4;
  public queenVitality = 98;
  public growthPerWeek = 14;

  // Time
  public day = 12;
  public timeOfDayHours = 9.5; // 0..24
  public elapsedSimSeconds = 0;

  private nextAntId = 101;
  private nextFoodId = 1;
  private nextBroodId = 1;
  private nextLogId = 1;
  private eggLayTimer = 0;
  private pheromoneTickTimer = 0;
  private excavatedCounter = 0;
  private recentHatches = 0;

  constructor(config: ColonyConfig, demoMode = false) {
    this.colonyName = config.colonyName || 'Oakwood Terrarium';
    this.speciesId = config.speciesId;
    this.substrateId = config.substrateId;

    this.soil = new Uint8Array(GRID_W * GRID_H);
    this.surfaceY = new Float32Array(GRID_W);
    this.foodPheromone = new Float32Array(GRID_W * GRID_H);
    this.homePheromone = new Float32Array(GRID_W * GRID_H);

    this.distToSurface = new Int16Array(GRID_W * GRID_H);
    this.distToGranary = new Int16Array(GRID_W * GRID_H);
    this.distToNursery = new Int16Array(GRID_W * GRID_H);
    this.distToQueen = new Int16Array(GRID_W * GRID_H);
    this.bfsQueue = new Int32Array(GRID_W * GRID_H);

    this.reset(config, demoMode);
  }

  public reset(config: ColonyConfig, demoMode = false): void {
    this.colonyName = config.colonyName || 'Oakwood Terrarium';
    this.speciesId = config.speciesId;
    this.substrateId = config.substrateId;
    this.focus = 'balanced';

    const sub = SUBSTRATE_MAP[this.substrateId];
    this.moisturePct = sub.baseMoisture;
    this.nectarPct = demoMode ? 84 : 76;
    this.seedsPct = demoMode ? 68 : 62;
    this.proteinPct = demoMode ? 52 : 58;
    this.temperatureC = 23.4;
    this.queenVitality = 98;
    this.day = demoMode ? 12 : 1;
    this.timeOfDayHours = demoMode ? 9.5 : 8.0;
    this.elapsedSimSeconds = 0;

    this.ants = [];
    this.foodDrops = [];
    this.brood = [];
    this.chambers = [];
    this.soilParticles = [];
    this.mistParticles = [];
    this.fieldLog = [];
    this.nextAntId = 101;
    this.nextFoodId = 1;
    this.nextBroodId = 1;
    this.nextLogId = 1;
    this.excavatedCounter = 0;
    this.recentHatches = 0;

    this.foodPheromone.fill(0);
    this.homePheromone.fill(0);

    this.generateTerrainAndNest(demoMode);
    this.seedColony(demoMode);
    this.soilDirty = true;
    this.navDirty = true;
    this.rebuildNavFields();
  }

  private generateTerrainAndNest(demoMode: boolean): void {
    // 1. Undulating surface profile
    for (let x = 0; x < GRID_W; x++) {
      const wave =
        Math.sin(x * 0.08) * 1.4 +
        Math.cos(x * 0.19) * 0.8 +
        (Math.abs(x - 60) < 10 ? -1.2 * (1 - Math.abs(x - 60) / 10) : 0); // tiny mound at nest entrance
      this.surfaceY[x] = SURFACE_BASE_Y + wave;
    }

    // 2. Fill soil below surface
    for (let y = 0; y < GRID_H; y++) {
      for (let x = 0; x < GRID_W; x++) {
        this.soil[y * GRID_W + x] = y >= Math.floor(this.surfaceY[x]) ? 1 : 0;
      }
    }

    // 3. Carve natural branching tunnel network & named chambers
    const entrance = { x: 60, y: Math.floor(this.surfaceY[60]) };
    const hub = { x: 59, y: 31 };
    const westBend = { x: 38, y: 38 };
    const eastBend = { x: 78, y: 36 };
    const queenPos = { x: 58, y: 56 };
    const nurseryPos = { x: 30, y: 51 };
    const granaryPos = { x: 88, y: 46 };
    const deepPos = { x: 82, y: 65 };
    const westGallery = { x: 22, y: 35 };

    // Main vertical shaft
    this.carveTunnel(entrance.x, entrance.y - 1, hub.x, hub.y, 2.3);
    // Hub to Queen
    this.carveTunnel(hub.x, hub.y, 56, 44, 2.2);
    this.carveTunnel(56, 44, queenPos.x, queenPos.y, 2.3);
    // West branch to Nursery
    this.carveTunnel(hub.x, hub.y, westBend.x, westBend.y, 2.1);
    this.carveTunnel(westBend.x, westBend.y, nurseryPos.x, nurseryPos.y, 2.1);
    this.carveTunnel(nurseryPos.x, nurseryPos.y, queenPos.x, queenPos.y, 2.0);
    // East branch to Granary & Sump
    this.carveTunnel(hub.x, hub.y, eastBend.x, eastBend.y, 2.1);
    this.carveTunnel(eastBend.x, eastBend.y, granaryPos.x, granaryPos.y, 2.1);
    this.carveTunnel(queenPos.x, queenPos.y, deepPos.x, deepPos.y, 2.0);
    this.carveTunnel(granaryPos.x, granaryPos.y, deepPos.x, deepPos.y, 1.9);

    if (demoMode) {
      this.carveTunnel(westBend.x, westBend.y, westGallery.x, westGallery.y, 2.0);
      this.carveOval(westGallery.x, westGallery.y, 6, 4);
      this.carveTunnel(eastBend.x, eastBend.y, 98, 30, 1.9);
      this.carveOval(98, 30, 5.5, 3.8);
    }

    // Carve chambers
    this.carveOval(queenPos.x, queenPos.y, 9.5, 5.5);
    this.carveOval(nurseryPos.x, nurseryPos.y, 8.0, 5.0);
    this.carveOval(granaryPos.x, granaryPos.y, 7.5, 4.8);
    this.carveOval(deepPos.x, deepPos.y, 6.8, 4.4);
    this.carveOval(hub.x, hub.y, 5.2, 3.8);

    const spec = SPECIES_MAP[this.speciesId];

    this.chambers = [
      {
        id: 'queen',
        name: 'Queen Chamber',
        kind: 'queen',
        x: queenPos.x,
        y: queenPos.y,
        radius: 8,
        depthCm: this.gridYToDepthCm(queenPos.y),
      },
      {
        id: 'nursery',
        name: 'Brood Nursery B2',
        kind: 'nursery',
        x: nurseryPos.x,
        y: nurseryPos.y,
        radius: 7,
        depthCm: this.gridYToDepthCm(nurseryPos.y),
      },
      {
        id: 'granary',
        name: 'Granary Vault',
        kind: 'granary',
        x: granaryPos.x,
        y: granaryPos.y,
        radius: 6.5,
        depthCm: this.gridYToDepthCm(granaryPos.y),
      },
      {
        id: 'deep',
        name: spec.hasFungusGarden ? 'Fungus Garden' : 'Compost Sump',
        kind: spec.hasFungusGarden ? 'fungus' : 'compost',
        x: deepPos.x,
        y: deepPos.y,
        radius: 6,
        depthCm: this.gridYToDepthCm(deepPos.y),
      },
    ];

    if (demoMode) {
      this.chambers.push(
        {
          id: 'hub',
          name: 'Entrance Antechamber',
          kind: 'excavated',
          x: hub.x,
          y: hub.y,
          radius: 5,
          depthCm: this.gridYToDepthCm(hub.y),
        },
        {
          id: 'west',
          name: 'West Gallery',
          kind: 'excavated',
          x: westGallery.x,
          y: westGallery.y,
          radius: 5.5,
          depthCm: this.gridYToDepthCm(westGallery.y),
        },
        {
          id: 'east',
          name: 'East Lookout',
          kind: 'excavated',
          x: 98,
          y: 30,
          radius: 5,
          depthCm: this.gridYToDepthCm(30),
        }
      );
    }
  }

  private seedColony(demoMode: boolean): void {
    const queenChamber = this.chambers[0];
    const nurseryChamber = this.chambers[1];
    const granaryChamber = this.chambers[2];
    const spec = SPECIES_MAP[this.speciesId];

    // 1. Spawn Queen
    const queen = this.createAnt('queen', queenChamber.x, queenChamber.y + 1.5);
    queen.task = 'laying_eggs';
    queen.logMessage = 'Resting in royal chamber. Steady egg-laying cadence.';
    this.ants.push(queen);

    // 2. Spawn Workers & Soldiers
    const initialWorkers = demoMode ? 68 : 24;
    const majorCount = Math.max(2, Math.round(initialWorkers * spec.majorRatio));
    const minorCount = initialWorkers - majorCount;

    for (let i = 0; i < minorCount; i++) {
      const pos = this.randomOpenPoint();
      const ant = this.createAnt('minor', pos.x, pos.y);
      this.assignWorkerTask(ant);
      this.ants.push(ant);
    }

    for (let i = 0; i < majorCount; i++) {
      const nearEntrance = i % 2 === 0;
      const pos = nearEntrance
        ? { x: 60 + (Math.random() - 0.5) * 8, y: 24 + Math.random() * 10 }
        : this.randomOpenPoint();
      const ant = this.createAnt('major', pos.x, pos.y);
      ant.task = 'patrolling';
      ant.logMessage = 'Patrolling entrance shaft and upper perimeter galleries.';
      this.ants.push(ant);
    }

    // Select a nice active worker by default
    const defaultWorker = this.ants.find((a) => a.caste === 'minor' && a.task === 'foraging') || this.ants[1];
    if (defaultWorker) {
      defaultWorker.id = 142;
      defaultWorker.logMessage =
        'Following pheromone gradient toward surface moss. Queen brood chamber stable.';
      this.selectedAntId = defaultWorker.id;
    }

    // 3. Seed Brood in Nursery
    const initialBrood = demoMode ? 24 : 10;
    const stages: Array<'egg' | 'larva' | 'pupa'> = ['egg', 'larva', 'pupa'];
    for (let i = 0; i < initialBrood; i++) {
      this.brood.push({
        id: this.nextBroodId++,
        stage: stages[i % 3],
        progress: Math.random() * 0.85,
        x: nurseryChamber.x + (Math.random() - 0.5) * 10,
        y: nurseryChamber.y + 1 + (Math.random() - 0.5) * 4,
        z: (Math.random() - 0.5) * 0.6,
      });
    }

    // 4. Seed initial surface honeydew & seeds
    this.foodDrops.push(
      {
        id: this.nextFoodId++,
        x: 34,
        y: this.surfaceY[34] - 0.8,
        z: (Math.random() - 0.5) * 0.4,
        amount: 24,
        maxAmount: 24,
        kind: 'honeydew',
      },
      {
        id: this.nextFoodId++,
        x: 84,
        y: this.surfaceY[84] - 0.8,
        z: (Math.random() - 0.5) * 0.4,
        amount: 20,
        maxAmount: 20,
        kind: 'seed',
      }
    );

    // Seed subtle initial pheromone trail along main corridors
    this.seedPheromoneLine(60, this.surfaceY[60], 34, this.surfaceY[34], 'food', 0.45);
    this.seedPheromoneLine(60, this.surfaceY[60], granaryChamber.x, granaryChamber.y, 'home', 0.5);
    this.seedPheromoneLine(60, this.surfaceY[60], queenChamber.x, queenChamber.y, 'home', 0.6);

    // 5. Seed Field Log
    if (demoMode) {
      this.fieldLog = [
        {
          id: this.nextLogId++,
          day: 12,
          timeStr: '08:40',
          message: 'Worker #142 established a fresh pheromone trail to surface honeydew.',
        },
        {
          id: this.nextLogId++,
          day: 12,
          timeStr: '06:15',
          message: `East tunnel extended by +4.2 cm through ${SUBSTRATE_MAP[this.substrateId].name.toLowerCase()} layer.`,
        },
        {
          id: this.nextLogId++,
          day: 11,
          timeStr: '21:00',
          message: `Evening misting stabilized terrarium humidity at ${Math.round(this.moisturePct)}%.`,
        },
      ];
    } else {
      this.addLog(
        `Colony "${this.colonyName}" seeded with ${spec.name} queen and ${initialWorkers} workers.`
      );
      this.addLog(`Initial chamber network established in ${SUBSTRATE_MAP[this.substrateId].name}.`);
    }
  }

  private seedPheromoneLine(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    type: 'food' | 'home',
    strength: number
  ): void {
    const steps = 40;
    const arr = type === 'food' ? this.foodPheromone : this.homePheromone;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const gx = Math.round(x0 + (x1 - x0) * t);
      const gy = Math.round(y0 + (y1 - y0) * t);
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = gx + dx;
          const ny = gy + dy;
          if (nx >= 0 && nx < GRID_W && ny >= 0 && ny < GRID_H) {
            arr[ny * GRID_W + nx] = Math.max(arr[ny * GRID_W + nx], strength);
          }
        }
      }
    }
  }

  private createAnt(caste: AntCaste, x: number, y: number): AntEntity {
    return {
      id: this.nextAntId++,
      caste,
      x,
      y,
      z: (Math.random() - 0.5) * 0.7,
      vx: 0,
      vy: 0,
      angle: Math.random() * Math.PI * 2,
      task: caste === 'queen' ? 'laying_eggs' : caste === 'major' ? 'patrolling' : 'foraging',
      carrying: 'none',
      energy: 0.7 + Math.random() * 0.3,
      targetX: x,
      targetY: y,
      legPhase: Math.random() * Math.PI * 2,
      stateTimer: 2 + Math.random() * 6,
      logMessage: 'Exploring subterranean gallery.',
    };
  }

  private randomOpenPoint(): { x: number; y: number } {
    for (let tries = 0; tries < 80; tries++) {
      const x = 14 + Math.random() * (GRID_W - 28);
      const y = SURFACE_BASE_Y + 2 + Math.random() * (GRID_H - SURFACE_BASE_Y - 12);
      if (this.isAir(x, y)) return { x, y };
    }
    return { x: 60, y: 31 };
  }

  public isAir(gx: number, gy: number): boolean {
    const ix = Math.floor(gx);
    const iy = Math.floor(gy);
    if (ix < 1 || ix >= GRID_W - 1 || iy < 2 || iy >= GRID_H - 2) return false;
    return this.soil[iy * GRID_W + ix] === 0;
  }

  public isSoil(gx: number, gy: number): boolean {
    const ix = Math.floor(gx);
    const iy = Math.floor(gy);
    if (ix < 0 || ix >= GRID_W || iy < 0 || iy >= GRID_H) return true;
    return this.soil[iy * GRID_W + ix] === 1;
  }

  public gridYToDepthCm(gy: number): number {
    const depthGrid = Math.max(0, gy - SURFACE_BASE_Y);
    const maxSoilGrid = GRID_H - SURFACE_BASE_Y;
    return Number(((depthGrid / maxSoilGrid) * (TERRARIUM_HEIGHT_CM * 1.15)).toFixed(1));
  }

  private carveTunnel(x0: number, y0: number, x1: number, y1: number, radius: number): void {
    const steps = Math.ceil(dist(x0, y0, x1, y1) * 2.2);
    const midOffX = (Math.random() - 0.5) * 6;
    const midOffY = (Math.random() - 0.5) * 4;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const omt = 1 - t;
      const cx = omt * omt * x0 + 2 * omt * t * ((x0 + x1) * 0.5 + midOffX) + t * t * x1;
      const cy = omt * omt * y0 + 2 * omt * t * ((y0 + y1) * 0.5 + midOffY) + t * t * y1;
      this.carveOval(cx, cy, radius, radius * 0.92);
    }
  }

  private carveOval(cx: number, cy: number, rx: number, ry: number): number {
    let removed = 0;
    const minX = Math.max(2, Math.floor(cx - rx - 1));
    const maxX = Math.min(GRID_W - 3, Math.ceil(cx + rx + 1));
    const minY = Math.max(4, Math.floor(cy - ry - 1));
    const maxY = Math.min(GRID_H - 3, Math.ceil(cy + ry + 1));

    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        const dx = (x - cx) / rx;
        const dy = (y - cy) / ry;
        if (dx * dx + dy * dy <= 1.0) {
          const idx = y * GRID_W + x;
          if (this.soil[idx] === 1) {
            this.soil[idx] = 0;
            removed++;
          }
        }
      }
    }
    if (removed > 0) {
      this.soilDirty = true;
      this.navDirty = true;
    }
    return removed;
  }

  /** Interactive Dig Tool */
  public carveAt(gx: number, gy: number, radius = 4.2, registerChamber = true): number {
    const clampedX = clamp(gx, 4, GRID_W - 5);
    const clampedY = clamp(gy, SURFACE_BASE_Y - 1, GRID_H - 5);
    const removed = this.carveOval(clampedX, clampedY, radius, radius * 0.84);

    if (removed > 0) {
      const sub = SUBSTRATE_MAP[this.substrateId];
      const particleCount = Math.min(24, Math.max(6, Math.floor(removed * 0.6)));
      for (let i = 0; i < particleCount; i++) {
        this.soilParticles.push({
          x: clampedX + (Math.random() - 0.5) * radius,
          y: clampedY + (Math.random() - 0.5) * radius,
          z: (Math.random() - 0.5) * 0.7,
          vx: (Math.random() - 0.5) * 14,
          vy: -4 - Math.random() * 10,
          vz: (Math.random() - 0.5) * 2.5,
          life: 0,
          maxLife: 0.45 + Math.random() * 0.35,
          color: sub.strataColors[Math.floor(Math.random() * sub.strataColors.length)],
          size: 0.22 + Math.random() * 0.22,
        });
      }

      if (registerChamber && removed >= 12) {
        const nearExisting = this.chambers.some((c) => dist(c.x, c.y, clampedX, clampedY) < 11);
        if (!nearExisting && clampedY > SURFACE_BASE_Y + 4) {
          this.excavatedCounter++;
          const depthCm = this.gridYToDepthCm(clampedY);
          const name = `Excavated Chamber #${this.excavatedCounter}`;
          this.chambers.push({
            id: `excavated-${this.excavatedCounter}`,
            name,
            kind: 'excavated',
            x: clampedX,
            y: clampedY,
            radius,
            depthCm,
          });
          this.addLog(`New chamber excavated at depth -${depthCm.toFixed(1)} cm. Workers investigating.`);

          // Attract a few nearby workers to investigate
          for (const ant of this.ants) {
            if (ant.caste === 'minor' && Math.random() < 0.18) {
              ant.targetX = clampedX;
              ant.targetY = clampedY;
              ant.task = 'digging';
              ant.logMessage = `Inspecting newly carved chamber at depth -${depthCm.toFixed(1)} cm.`;
            }
          }
        }
      }
    }

    return removed;
  }

  /** Interactive Feed Tool */
  public dropFoodAt(gx: number, gy: number, kind: 'honeydew' | 'seed' | 'protein' = 'honeydew'): void {
    const cx = clamp(gx, 6, GRID_W - 7);
    let cy = clamp(gy, 4, GRID_H - 6);

    // If dropped in sky above surface, land on surface
    const surf = this.surfaceY[Math.floor(cx)] ?? SURFACE_BASE_Y;
    if (cy < surf) {
      cy = surf - 0.8;
    } else if (this.isSoil(cx, cy)) {
      // If clicked on solid soil, drop on surface above that X
      cy = surf - 0.8;
    }

    this.foodDrops.push({
      id: this.nextFoodId++,
      x: cx,
      y: cy,
      z: (Math.random() - 0.5) * 0.5,
      amount: 28,
      maxAmount: 28,
      kind,
    });

    if (kind === 'honeydew') {
      this.nectarPct = clamp(this.nectarPct + 5, 0, 100);
      this.addLog('Honeydew droplet placed. Nearby foragers rerouting.');
    } else if (kind === 'seed') {
      this.seedsPct = clamp(this.seedsPct + 5, 0, 100);
      this.addLog('Crushed seeds placed on surface. Foragers gathering.');
    } else {
      this.proteinPct = clamp(this.proteinPct + 6, 0, 100);
      this.addLog('Protein morsel added. Brood nurses notified.');
    }

    // Emit initial scent pulse around food
    const ix = Math.floor(cx);
    const iy = Math.floor(cy);
    for (let dy = -3; dy <= 3; dy++) {
      for (let dx = -3; dx <= 3; dx++) {
        const nx = ix + dx;
        const ny = iy + dy;
        if (nx >= 0 && nx < GRID_W && ny >= 0 && ny < GRID_H) {
          this.foodPheromone[ny * GRID_W + nx] = Math.min(
            1,
            this.foodPheromone[ny * GRID_W + nx] + 0.6
          );
        }
      }
    }

    // Alert several foraging workers
    let alerted = 0;
    for (const ant of this.ants) {
      if (ant.caste === 'minor' && ant.carrying === 'none' && alerted < 8) {
        ant.task = 'foraging';
        ant.targetX = cx;
        ant.targetY = cy;
        ant.logMessage = `Sensing fresh ${kind} gradient. Moving to harvest.`;
        alerted++;
      }
    }
  }

  /** Mist Terrarium action */
  public mistTerrarium(): void {
    this.moisturePct = clamp(this.moisturePct + 6, 20, 96);
    for (let i = 0; i < 36; i++) {
      this.mistParticles.push({
        x: 8 + Math.random() * (GRID_W - 16),
        y: 2 + Math.random() * 8,
        z: (Math.random() - 0.5) * 0.9,
        vy: 5 + Math.random() * 6,
        life: 0,
        maxLife: 1.4 + Math.random() * 0.8,
      });
    }
    this.addLog(
      `Misted terrarium top moss. Soil humidity raised to ${Math.round(this.moisturePct)}%.`
    );
  }

  public setFocus(focus: ColonyFocus): void {
    this.focus = focus;
    for (const ant of this.ants) {
      if (ant.caste === 'minor' && ant.carrying === 'none') {
        this.assignWorkerTask(ant);
      }
    }
    const label =
      focus === 'balanced'
        ? 'Balanced foraging, tunneling, and brood care.'
        : focus === 'excavate'
          ? 'Excavation priority: workers expanding deep galleries.'
          : 'Foraging priority: maximizing surface nectar & seed intake.';
    this.addLog(`Colony focus updated: ${label}`);
  }

  public selectAntNear(gx: number, gy: number): AntEntity | null {
    let best: AntEntity | null = null;
    let bestD = 12;
    for (const ant of this.ants) {
      const d = dist(ant.x, ant.y, gx, gy);
      if (d < bestD) {
        bestD = d;
        best = ant;
      }
    }
    if (best) {
      this.selectedAntId = best.id;
    }
    return best;
  }

  public addLog(message: string): void {
    const hh = String(Math.floor(this.timeOfDayHours) % 24).padStart(2, '0');
    const mm = String(Math.floor((this.timeOfDayHours % 1) * 60)).padStart(2, '0');
    this.fieldLog.unshift({
      id: this.nextLogId++,
      day: this.day,
      timeStr: `${hh}:${mm}`,
      message,
    });
    if (this.fieldLog.length > 12) {
      this.fieldLog.pop();
    }
  }

  /** Main simulation tick (dt in real seconds, multiplied by speed) */
  public step(realDt: number, speed: number): void {
    this.updateParticles(realDt);

    if (speed <= 0) return;
    if (this.navDirty) {
      this.rebuildNavFields();
    }
    const dt = Math.min(realDt, 0.05) * speed;
    this.elapsedSimSeconds += dt;

    // Advance biological clock (1 real minute at 1x ~ 4 sim hours)
    this.timeOfDayHours += dt * 0.065;
    if (this.timeOfDayHours >= 24) {
      this.timeOfDayHours -= 24;
      this.day += 1;
      this.growthPerWeek = Math.max(6, Math.round(10 + this.recentHatches * 2.5));
      this.recentHatches = Math.max(0, this.recentHatches - 1);
    }

    // Gentle daylight temperature curve (22.4°C at night to 24.4°C midday)
    const sunPhase = Math.sin(((this.timeOfDayHours - 6) / 24) * Math.PI * 2);
    this.temperatureC = Number((23.4 + sunPhase * 0.95).toFixed(1));

    // Moisture & passive resource metabolism
    const sub = SUBSTRATE_MAP[this.substrateId];
    this.moisturePct = clamp(this.moisturePct - sub.evaporationRate * dt, 22, 98);
    const popFactor = this.ants.length / 80;
    this.nectarPct = clamp(this.nectarPct - 0.018 * popFactor * dt, 5, 100);
    this.seedsPct = clamp(this.seedsPct - 0.012 * popFactor * dt, 5, 100);
    this.proteinPct = clamp(this.proteinPct - 0.014 * popFactor * dt, 5, 100);

    // Queen vitality responds to resources
    const idealMoisture = Math.abs(this.moisturePct - sub.baseMoisture) < 22;
    const wellFed = this.nectarPct > 25 && this.proteinPct > 20;
    this.queenVitality = clamp(
      this.queenVitality + (idealMoisture && wellFed ? 0.05 : -0.08) * dt,
      65,
      100
    );

    // Pheromone evaporation
    this.pheromoneTickTimer += dt;
    if (this.pheromoneTickTimer >= 0.25) {
      this.pheromoneTickTimer = 0;
      const decayFood = 0.988;
      const decayHome = 0.992;
      for (let i = 0; i < this.foodPheromone.length; i++) {
        this.foodPheromone[i] *= decayFood;
        if (this.foodPheromone[i] < 0.008) this.foodPheromone[i] = 0;
        this.homePheromone[i] *= decayHome;
        if (this.homePheromone[i] < 0.008) this.homePheromone[i] = 0;
      }
    }

    // Update brood growth & Queen egg laying
    this.updateBrood(dt);

    // Update all ants
    for (const ant of this.ants) {
      this.updateAnt(ant, dt);
    }

    // Remove depleted food drops
    for (let i = this.foodDrops.length - 1; i >= 0; i--) {
      if (this.foodDrops[i].amount <= 0) {
        this.foodDrops.splice(i, 1);
      }
    }
  }

  private updateParticles(dt: number): void {
    const safeDt = Math.min(dt, 0.05);
    for (let i = this.soilParticles.length - 1; i >= 0; i--) {
      const p = this.soilParticles[i];
      p.life += safeDt;
      p.vy += 32 * safeDt;
      p.x += p.vx * safeDt;
      p.y += p.vy * safeDt;
      p.z += p.vz * safeDt;
      if (p.life >= p.maxLife) this.soilParticles.splice(i, 1);
    }
    for (let i = this.mistParticles.length - 1; i >= 0; i--) {
      const m = this.mistParticles[i];
      m.life += safeDt;
      m.y += m.vy * safeDt;
      if (m.life >= m.maxLife || m.y > SURFACE_BASE_Y + 4) {
        this.mistParticles.splice(i, 1);
      }
    }
  }

  private updateBrood(dt: number): void {
    const nursery = this.chambers[1] || this.chambers[0];
    const queenChamber = this.chambers[0];

    // Queen lays an egg periodically
    this.eggLayTimer += dt;
    if (this.eggLayTimer > 14 && this.brood.length < 40 && this.ants.length < 160 && this.nectarPct > 20) {
      this.eggLayTimer = 0;
      this.brood.push({
        id: this.nextBroodId++,
        stage: 'egg',
        progress: 0,
        x: nursery.x + (Math.random() - 0.5) * 9,
        y: nursery.y + 1 + (Math.random() - 0.5) * 3.5,
        z: (Math.random() - 0.5) * 0.5,
      });
    }

    const growthRate = (0.008 + (this.proteinPct / 100) * 0.012) * (this.moisturePct > 40 ? 1 : 0.45);
    const spec = SPECIES_MAP[this.speciesId];

    for (let i = this.brood.length - 1; i >= 0; i--) {
      const b = this.brood[i];
      b.progress += growthRate * dt;
      if (b.progress >= 1) {
        if (b.stage === 'egg') {
          b.stage = 'larva';
          b.progress = 0;
        } else if (b.stage === 'larva') {
          b.stage = 'pupa';
          b.progress = 0;
        } else {
          // Eclosion -> new adult ant!
          this.brood.splice(i, 1);
          if (this.ants.length < 165) {
            const caste: AntCaste = Math.random() < spec.majorRatio ? 'major' : 'minor';
            const newAnt = this.createAnt(caste, nursery.x, nursery.y);
            if (caste === 'minor') this.assignWorkerTask(newAnt);
            else newAnt.task = 'patrolling';
            this.ants.push(newAnt);
            this.recentHatches++;
            if (this.recentHatches % 3 === 1) {
              this.addLog(
                `New ${caste === 'major' ? 'Major Soldier' : 'Minor Worker'} #${newAnt.id} eclosed in ${nursery.name}.`
              );
            }
          }
        }
      }
    }

    // Keep queen chamber reference used
    void queenChamber;
  }

  private assignWorkerTask(ant: AntEntity): void {
    const r = Math.random();
    const forageProb = this.focus === 'forage' ? 0.65 : this.focus === 'excavate' ? 0.2 : 0.42;
    const digProb = this.focus === 'excavate' ? 0.62 : this.focus === 'forage' ? 0.18 : 0.36;

    if (r < forageProb) {
      ant.task = 'foraging';
      if (this.foodDrops.length > 0 && Math.random() < 0.75) {
        const drop = this.foodDrops[Math.floor(Math.random() * this.foodDrops.length)];
        ant.targetX = drop.x;
        ant.targetY = drop.y;
      } else {
        const sx = 12 + Math.random() * (GRID_W - 24);
        ant.targetX = sx;
        ant.targetY = (this.surfaceY[Math.floor(sx)] ?? SURFACE_BASE_Y) - 0.8;
      }
      ant.logMessage = 'Following pheromone gradient toward surface moss.';
    } else if (r < forageProb + digProb) {
      ant.task = 'digging';
      const chamber = this.chambers[Math.floor(Math.random() * this.chambers.length)];
      ant.targetX = clamp(chamber.x + (Math.random() - 0.5) * 26, 10, GRID_W - 10);
      ant.targetY = clamp(chamber.y + (Math.random() - 0.5) * 18, SURFACE_BASE_Y + 6, GRID_H - 8);
      ant.logMessage = `Excavating new gallery branch near ${chamber.name}.`;
    } else {
      ant.task = 'tending_brood';
      const nursery = this.chambers[1] || this.chambers[0];
      ant.targetX = nursery.x + (Math.random() - 0.5) * 6;
      ant.targetY = nursery.y + (Math.random() - 0.5) * 3;
      ant.logMessage = 'Feeding larvae and regulating brood nursery humidity.';
    }
    ant.stateTimer = 8 + Math.random() * 14;
  }

  private updateAnt(ant: AntEntity, dt: number): void {
    const spec = SPECIES_MAP[this.speciesId];
    const sub = SUBSTRATE_MAP[this.substrateId];

    // Queen stays in Queen Chamber
    if (ant.caste === 'queen') {
      const qc = this.chambers[0];
      ant.stateTimer -= dt;
      if (ant.stateTimer <= 0) {
        ant.targetX = qc.x + (Math.random() - 0.5) * 6;
        ant.targetY = qc.y + 1.2 + (Math.random() - 0.5) * 2.2;
        ant.stateTimer = 4 + Math.random() * 5;
      }
      const dx = ant.targetX - ant.x;
      const dy = ant.targetY - ant.y;
      const d = Math.sqrt(dx * dx + dy * dy);
      if (d > 0.3) {
        const spd = 1.6 * dt;
        const nx = ant.x + (dx / d) * spd;
        const ny = ant.y + (dy / d) * spd;
        if (this.isAir(nx, ny)) {
          ant.x = nx;
          ant.y = ny;
          ant.angle = Math.atan2(dy, dx);
          ant.legPhase += dt * 7;
        }
      }
      return;
    }

    ant.stateTimer -= dt;
    const baseSpeed = (ant.caste === 'major' ? 5.2 : 6.4) * spec.moveSpeed;

    // Task state transitions
    if (ant.task === 'foraging') {
      // Check if near any food drop
      for (const drop of this.foodDrops) {
        if (drop.amount > 0 && dist(ant.x, ant.y, drop.x, drop.y) < 3.6) {
          drop.amount = Math.max(0, drop.amount - 2);
          ant.carrying = drop.kind === 'seed' ? 'seed' : 'honeydew';
          ant.task = 'returning_food';
          const granary = this.chambers[2] || this.chambers[0];
          ant.targetX = granary.x;
          ant.targetY = granary.y;
          ant.logMessage = `Carrying ${drop.kind} droplet back to ${granary.name}.`;
          break;
        }
      }
      if (ant.stateTimer <= 0 && ant.task === 'foraging') {
        this.assignWorkerTask(ant);
      }
    } else if (ant.task === 'returning_food') {
      const granary = this.chambers[2] || this.chambers[0];
      // Deposit food pheromone!
      this.depositPheromone(ant.x, ant.y, 'food', 0.32 * dt * 8);
      if (dist(ant.x, ant.y, granary.x, granary.y) < 5.5) {
        if (ant.carrying === 'honeydew') {
          this.nectarPct = clamp(this.nectarPct + 0.85, 0, 100);
        } else {
          this.seedsPct = clamp(this.seedsPct + 0.75, 0, 100);
          this.proteinPct = clamp(this.proteinPct + 0.35, 0, 100);
        }
        ant.carrying = 'none';
        this.assignWorkerTask(ant);
      }
    } else if (ant.task === 'carrying_soil') {
      const entX = this.findNearestEntranceX(ant.x);
      const entY = this.getSurfaceY(entX) - 0.65;
      if (ant.y <= this.getSurfaceY(ant.x) + 0.5 || dist(ant.x, ant.y, entX, entY) < 3.5) {
        ant.carrying = 'none';
        this.assignWorkerTask(ant);
      }
    } else if (ant.task === 'patrolling') {
      if (ant.stateTimer <= 0 || dist(ant.x, ant.y, ant.targetX, ant.targetY) < 3.5) {
        const patrolNodes = [
          { x: 60, y: this.surfaceY[60] - 0.8 },
          { x: 59, y: 31 },
          { x: 46, y: 36 },
          { x: 74, y: 36 },
          { x: 58, y: 55 },
        ];
        const pick = patrolNodes[Math.floor(Math.random() * patrolNodes.length)];
        ant.targetX = pick.x + (Math.random() - 0.5) * 4;
        ant.targetY = pick.y + (Math.random() - 0.5) * 3;
        ant.stateTimer = 5 + Math.random() * 8;
        ant.logMessage = 'Patrolling entrance shaft and defending upper chambers.';
      }
    } else if (ant.task === 'tending_brood') {
      if (ant.stateTimer <= 0) {
        this.assignWorkerTask(ant);
      } else if (dist(ant.x, ant.y, ant.targetX, ant.targetY) < 2.2) {
        const nursery = this.chambers[1] || this.chambers[0];
        ant.targetX = nursery.x + (Math.random() - 0.5) * 8;
        ant.targetY = nursery.y + (Math.random() - 0.5) * 4;
      }
    } else if (ant.task === 'digging') {
      if (ant.stateTimer <= 0) {
        this.assignWorkerTask(ant);
      }
    }

    // Deposit subtle home pheromone
    this.depositPheromone(ant.x, ant.y, 'home', 0.14 * dt * 6);

    const stepDist = baseSpeed * dt;
    const antSurfY = this.getSurfaceY(ant.x);
    const targetSurfY = this.getSurfaceY(ant.targetX);
    const targetOnSurface = ant.targetY <= targetSurfY + 1.2;

    // Ant is on the surface if near/above surface contour AND not already descended into a tunnel shaft
    const onSurface = ant.y <= antSurfY + 0.35;

    if (onSurface) {
      // Determine horizontal destination on the surface
      let goalX = ant.targetX;
      let wantsToEnterTunnel = false;

      if (!targetOnSurface) {
        goalX = this.findNearestEntranceX(ant.x);
        wantsToEnterTunnel = true;
      }

      // If we want to enter a tunnel and are right over a tunnel mouth, descend cleanly!
      if (wantsToEnterTunnel && Math.abs(ant.x - goalX) < 1.8 && this.isOverTunnelMouth(ant.x)) {
        const ny = ant.y + stepDist;
        const nx = ant.x + clamp(goalX - ant.x, -stepDist * 0.5, stepDist * 0.5);
        if (this.isAir(nx, ny)) {
          ant.vx = (nx - ant.x) / Math.max(dt, 0.001);
          ant.vy = (ny - ant.y) / Math.max(dt, 0.001);
          ant.x = nx;
          ant.y = ny;
          ant.angle = Math.atan2(ant.vy, ant.vx);
          ant.legPhase += dt * 18;
          ant.z = clamp(ant.z + (Math.random() - 0.5) * 0.25 * dt, -0.4, 0.4);
          return;
        }
      }

      // Walk smoothly along the undulating surface contour (never blocked by terrain slopes!)
      const dx = goalX - ant.x;
      if (Math.abs(dx) < 1.2 && targetOnSurface) {
        // Reached surface foraging spot — pick a new nearby surface spot or switch task
        if (ant.task === 'foraging') {
          const sx = clamp(ant.x + (Math.random() - 0.5) * 28, 10, GRID_W - 10);
          ant.targetX = sx;
          ant.targetY = this.getSurfaceY(sx) - 0.65;
        } else {
          this.assignWorkerTask(ant);
        }
      } else {
        const dir = dx >= 0 ? 1 : -1;
        const nx = clamp(ant.x + dir * stepDist, 4, GRID_W - 5);
        const ny = this.getSurfaceY(nx) - 0.65;
        ant.vx = (nx - ant.x) / Math.max(dt, 0.001);
        ant.vy = (ny - ant.y) / Math.max(dt, 0.001);
        ant.x = nx;
        ant.y = ny;
        ant.angle = Math.atan2(ant.vy, ant.vx);
        ant.legPhase += dt * 18;
      }

      ant.z = clamp(ant.z + (Math.random() - 0.5) * 0.25 * dt, -0.4, 0.4);
      return;
    }

    // --- UNDERGROUND NAVIGATION ---
    // Choose a BFS flow field when heading to a known colony hub or surface
    let flowField: Int16Array | null = null;
    if (targetOnSurface || ant.task === 'carrying_soil') {
      flowField = this.distToSurface;
    } else if (ant.task === 'returning_food') {
      flowField = this.distToGranary;
    } else if (ant.task === 'tending_brood') {
      flowField = this.distToNursery;
    }

    let desiredAngle = Math.atan2(ant.targetY - ant.y, ant.targetX - ant.x);
    let hasFlowDirection = false;

    if (flowField) {
      const flowAngle = this.sampleFlowAngle(ant.x, ant.y, flowField);
      if (flowAngle !== null) {
        desiredAngle = flowAngle;
        hasFlowDirection = true;
      }
    }

    // Candidate steering angles: prioritize desiredAngle, with smooth wall-sliding fallbacks
    const offsets = [0, 0.32, -0.32, 0.68, -0.68, 1.1, -1.1, 1.65, -1.65, 2.3, -2.3];
    let moved = false;
    let bestAngle = desiredAngle;
    let bestScore = -Infinity;

    for (const off of offsets) {
      const a = desiredAngle + off;
      const nx = ant.x + Math.cos(a) * stepDist;
      const ny = ant.y + Math.sin(a) * stepDist;

      if (nx < 3 || nx >= GRID_W - 3 || ny < 4 || ny >= GRID_H - 3) continue;

      const localSurf = this.getSurfaceY(nx);
      // Don't float into sky above surface!
      if (ny < localSurf - 1.2) continue;

      if (this.isAir(nx, ny)) {
        // Blend goal alignment with current heading momentum so ants glide cleanly around corners
        const headingAlign = Math.cos(a - ant.angle);
        let score =
          Math.cos(off) * (hasFlowDirection ? 2.6 : 1.9) +
          headingAlign * 0.65 +
          (Math.random() - 0.5) * 0.18;
        if (ant.task === 'foraging') {
          score += this.samplePheromone(nx, ny, 'food') * 1.4;
        } else if (ant.task === 'returning_food') {
          score += this.samplePheromone(nx, ny, 'home') * 0.9;
        }
        if (score > bestScore) {
          bestScore = score;
          bestAngle = a;
          moved = true;
        }
      }
    }

    if (moved) {
      const nx = ant.x + Math.cos(bestAngle) * stepDist;
      let ny = ant.y + Math.sin(bestAngle) * stepDist;
      const localSurf = this.getSurfaceY(nx);
      // If we just emerged out of a tunnel onto the surface, settle cleanly onto surface contour
      if (ny < localSurf - 0.45 && targetOnSurface) {
        ny = localSurf - 0.65;
      }
      ant.vx = (nx - ant.x) / Math.max(dt, 0.001);
      ant.vy = (ny - ant.y) / Math.max(dt, 0.001);
      ant.x = nx;
      ant.y = ny;
      ant.angle = Math.atan2(ant.vy, ant.vx);
      ant.legPhase += dt * 18;
    } else if (ant.task === 'digging' && ant.y > SURFACE_BASE_Y + 3) {
      // Autonomously nibble soil in desired direction!
      const digProb = 0.28 * (spec.digSpeed / sub.hardness) * dt * 8;
      if (Math.random() < digProb) {
        const digX = ant.x + Math.cos(desiredAngle) * 2.1;
        const digY = ant.y + Math.sin(desiredAngle) * 2.1;
        const removed = this.carveAt(digX, digY, 1.85, false);
        if (removed > 0) {
          ant.carrying = 'soil';
          ant.task = 'carrying_soil';
          ant.targetX = this.findNearestEntranceX(ant.x);
          ant.targetY = this.getSurfaceY(ant.targetX) - 0.65;
          ant.logMessage = `Carrying excavated ${sub.name.toLowerCase()} grains to surface.`;
        }
      }
    } else {
      // Unstick: step toward any open neighbor cell or reassign task
      for (let k = 0; k < 8; k++) {
        const a = ant.angle + Math.PI * 0.25 * (k + 1);
        const nx = ant.x + Math.cos(a) * stepDist;
        const ny = ant.y + Math.sin(a) * stepDist;
        if (this.isAir(nx, ny)) {
          ant.x = nx;
          ant.y = ny;
          ant.angle = a;
          break;
        }
      }
      if (Math.random() < 0.15) {
        if (ant.caste === 'minor' && ant.carrying === 'none') {
          this.assignWorkerTask(ant);
        } else if (ant.caste === 'major') {
          ant.stateTimer = 0;
        }
      }
    }

    // Gentle Z drift inside glass walls
    ant.z = clamp(ant.z + (Math.random() - 0.5) * 0.25 * dt, -0.4, 0.4);
  }

  public getSurfaceY(gx: number): number {
    const clamped = clamp(gx, 0, GRID_W - 1.001);
    const i0 = Math.floor(clamped);
    const i1 = Math.min(GRID_W - 1, i0 + 1);
    const frac = clamped - i0;
    return this.surfaceY[i0] * (1 - frac) + this.surfaceY[i1] * frac;
  }

  private isOverTunnelMouth(gx: number): boolean {
    const ix = clamp(Math.round(gx), 2, GRID_W - 3);
    const sy = Math.floor(this.surfaceY[ix]);
    return (
      !this.isSoil(ix, sy + 1) &&
      !this.isSoil(ix, sy + 2)
    );
  }

  private findNearestEntranceX(gx: number): number {
    if (this.surfaceEntrances.length === 0) return 60;
    let bestX = this.surfaceEntrances[0];
    let bestD = Math.abs(gx - bestX);
    for (let i = 1; i < this.surfaceEntrances.length; i++) {
      const d = Math.abs(gx - this.surfaceEntrances[i]);
      if (d < bestD) {
        bestD = d;
        bestX = this.surfaceEntrances[i];
      }
    }
    return bestX;
  }

  private rebuildNavFields(): void {
    this.navDirty = false;

    // Discover all open surface tunnel mouths (clustered by X)
    const entrances: number[] = [];
    let inMouth = false;
    let mouthStart = 0;
    for (let x = 3; x < GRID_W - 3; x++) {
      const open = this.isOverTunnelMouth(x);
      if (open && !inMouth) {
        inMouth = true;
        mouthStart = x;
      } else if (!open && inMouth) {
        inMouth = false;
        entrances.push(Math.round((mouthStart + x - 1) * 0.5));
      }
    }
    if (inMouth) entrances.push(Math.round((mouthStart + GRID_W - 4) * 0.5));
    this.surfaceEntrances = entrances.length > 0 ? entrances : [60];

    // 1. Distance to any surface entrance mouth
    const surfaceSeeds: Array<[number, number]> = this.surfaceEntrances.map((ex) => [
      ex,
      Math.max(4, Math.floor(this.surfaceY[ex]) - 1),
    ]);
    this.computeBfsField(surfaceSeeds, this.distToSurface);

    // 2. Distance to key chambers
    const queen = this.chambers[0];
    const nursery = this.chambers[1] || queen;
    const granary = this.chambers[2] || queen;

    if (queen) this.computeBfsField([[Math.round(queen.x), Math.round(queen.y)]], this.distToQueen);
    if (nursery) this.computeBfsField([[Math.round(nursery.x), Math.round(nursery.y)]], this.distToNursery);
    if (granary) this.computeBfsField([[Math.round(granary.x), Math.round(granary.y)]], this.distToGranary);
  }

  private computeBfsField(seeds: Array<[number, number]>, out: Int16Array): void {
    out.fill(-1);
    let head = 0;
    let tail = 0;

    for (const [sx, sy] of seeds) {
      const cx = clamp(sx, 2, GRID_W - 3);
      const cy = clamp(sy, 3, GRID_H - 3);
      const idx = cy * GRID_W + cx;
      if (out[idx] === -1) {
        out[idx] = 0;
        this.bfsQueue[tail++] = idx;
      }
    }

    const dirs = [-1, 1, -GRID_W, GRID_W];
    while (head < tail) {
      const curr = this.bfsQueue[head++];
      const currDist = out[curr];
      const cx = curr % GRID_W;
      const cy = (curr - cx) / GRID_W;

      for (let d = 0; d < 4; d++) {
        const next = curr + dirs[d];
        if (next < 0 || next >= GRID_W * GRID_H) continue;
        if (out[next] !== -1) continue;
        const nx = next % GRID_W;
        const ny = (next - nx) / GRID_W;
        if (Math.abs(nx - cx) + Math.abs(ny - cy) !== 1) continue;
        if (nx < 2 || nx >= GRID_W - 2 || ny < 3 || ny >= GRID_H - 2) continue;

        // Only traverse underground air + narrow surface corridor (prevent BFS flooding sky)
        if (this.soil[next] !== 0) continue;
        if (ny < Math.floor(this.surfaceY[nx]) - 1) continue;

        out[next] = currDist + 1;
        this.bfsQueue[tail++] = next;
      }
    }
  }

  private sampleFlowAngle(gx: number, gy: number, field: Int16Array): number | null {
    const ix = clamp(Math.floor(gx), 2, GRID_W - 3);
    const iy = clamp(Math.floor(gy), 3, GRID_H - 3);
    const currDist = field[iy * GRID_W + ix];
    if (currDist <= 0) return null;

    // Sample a 5x5 neighborhood for smooth diagonal flow vectors
    let bestDist = currDist;
    let bestDx = 0;
    let bestDy = 0;

    for (let dy = -2; dy <= 2; dy++) {
      for (let dx = -2; dx <= 2; dx++) {
        if (dx === 0 && dy === 0) continue;
        const nx = ix + dx;
        const ny = iy + dy;
        if (nx < 2 || nx >= GRID_W - 2 || ny < 3 || ny >= GRID_H - 2) continue;
        const nd = field[ny * GRID_W + nx];
        if (nd >= 0 && nd < bestDist) {
          bestDist = nd;
          bestDx = dx;
          bestDy = dy;
        }
      }
    }

    if (bestDx === 0 && bestDy === 0) return null;
    return Math.atan2(bestDy, bestDx);
  }

  private depositPheromone(gx: number, gy: number, type: 'food' | 'home', amount: number): void {
    const ix = clamp(Math.floor(gx), 0, GRID_W - 1);
    const iy = clamp(Math.floor(gy), 0, GRID_H - 1);
    const arr = type === 'food' ? this.foodPheromone : this.homePheromone;
    const idx = iy * GRID_W + ix;
    arr[idx] = Math.min(1, arr[idx] + amount);
  }

  private samplePheromone(gx: number, gy: number, type: 'food' | 'home'): number {
    const ix = clamp(Math.floor(gx), 0, GRID_W - 1);
    const iy = clamp(Math.floor(gy), 0, GRID_H - 1);
    const arr = type === 'food' ? this.foodPheromone : this.homePheromone;
    return arr[iy * GRID_W + ix];
  }

  public getSnapshot(): ColonySnapshot {
    let minorCount = 0;
    let majorCount = 0;
    for (const ant of this.ants) {
      if (ant.caste === 'minor') minorCount++;
      else if (ant.caste === 'major') majorCount++;
    }

    const selectedAnt =
      this.ants.find((a) => a.id === this.selectedAntId) || this.ants[1] || this.ants[0] || null;

    // Closest pupa to eclosion
    let minHours = 72;
    for (const b of this.brood) {
      const rem =
        b.stage === 'pupa'
          ? (1 - b.progress) * 24
          : b.stage === 'larva'
            ? 24 + (1 - b.progress) * 32
            : 56 + (1 - b.progress) * 20;
      if (rem < minHours) minHours = rem;
    }

    const healthStatus: 'Healthy' | 'Thirsty' | 'Hungry' =
      this.moisturePct < 38 ? 'Thirsty' : this.nectarPct < 25 ? 'Hungry' : 'Healthy';

    const hour = Math.floor(this.timeOfDayHours) % 24;
    const minute = Math.floor((this.timeOfDayHours % 1) * 60);

    return {
      colonyName: this.colonyName,
      speciesId: this.speciesId,
      substrateId: this.substrateId,
      focus: this.focus,
      population: this.ants.length + this.brood.length,
      minorCount,
      majorCount,
      broodCount: this.brood.length,
      growthPerWeek: this.growthPerWeek,
      queenVitality: Math.round(this.queenVitality),
      nextEclosionHours: Math.max(2, Math.round(minHours)),
      nectarPct: Math.round(this.nectarPct),
      nectarMg: Math.round(this.nectarPct * 3.7),
      seedsPct: Math.round(this.seedsPct),
      seedsMg: Math.round(this.seedsPct * 2.7),
      proteinPct: Math.round(this.proteinPct),
      proteinMg: Math.round(this.proteinPct * 2.1),
      moisturePct: Math.round(this.moisturePct),
      temperatureC: this.temperatureC,
      day: this.day,
      hour,
      minute,
      healthStatus,
      chambers: [...this.chambers],
      fieldLog: [...this.fieldLog],
      selectedAnt: selectedAnt ? { ...selectedAnt } : null,
    };
  }
}
