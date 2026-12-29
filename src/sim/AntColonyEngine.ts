import {
  GRID_H,
  GRID_W,
  SPECIES_MAP,
  SUBSTRATE_MAP,
  SURFACE_BASE_Y,
  TERRARIUM_HEIGHT_CM,
} from './config';
import { createDefaultSeed, createMulberry32, RngFn } from './prng';
import {
  AntCaste,
  AntEntity,
  AntRole,
  BroodItem,
  Chamber,
  ColonyConfig,
  ColonyFocus,
  ColonySnapshot,
  FieldLogEntry,
  FoodDrop,
  FoodKind,
  SoilParticle,
  SpeciesId,
  SubstrateId,
  TelemetryPoint,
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
  public seed: number;
  private rng: RngFn;

  /** Continuous soil density field: 0 = air/tunnel, 1 = solid earth (isosurface at 0.5) */
  public soil: Float32Array;
  /** Embedded mineral pebbles (1 = rock, 0 = soil) */
  public rockMask: Uint8Array;
  /** Smooth analytical pebbles for photorealistic high-res cutaway painting */
  public pebbles: Array<{ x: number; y: number; rx: number; ry: number; angle: number; shade: number }> = [];
  /** Per-cell subsurface moisture field (0..1) */
  public moisture: Float32Array;
  /** Surface contour Y in grid space */
  public surfaceY: Float32Array;

  /** 4-channel diffusing pheromone fields */
  public foodPheromone: Float32Array;
  public homePheromone: Float32Array;
  public alarmPheromone: Float32Array;
  public broodPheromone: Float32Array;
  private scratchField: Float32Array;

  public soilDirty = true;
  public moistureDirty = true;
  public surfaceDirty = true;
  public terrainVersion = 1;

  // Cached BFS distance fields for smooth tunnel & surface navigation
  private navDirty = true;
  private navImmediate = false;
  private navRebuildCooldown = 0;
  private distToSurface: Int16Array;
  private distToGranary: Int16Array;
  private distToNursery: Int16Array;
  private distToQueen: Int16Array;
  private distToFungus: Int16Array;
  private surfaceEntrances: number[] = [Math.round(GRID_W * 0.5)];
  private bfsQueue: Int32Array;

  public ants: AntEntity[] = [];
  public foodDrops: FoodDrop[] = [];
  public brood: BroodItem[] = [];
  public chambers: Chamber[] = [];
  public particles: SoilParticle[] = [];
  public fieldLog: FieldLogEntry[] = [];
  public history: TelemetryPoint[] = [];

  public selectedAntId: number | null = null;

  // Colony vitals & climate
  public nectarPct = 82;
  public seedsPct = 66;
  public proteinPct = 58;
  public fungusBiomassPct = 74;
  public moisturePct = 68;
  public temperatureC = 23.4;
  public queenVitality = 98;
  public growthPerWeek = 16;
  public excavatedCells = 0;
  public trophallaxisEvents = 14;
  public alarmLevel = 0;

  // Circadian biological clock
  public day = 14;
  public timeOfDayHours = 10.25; // 0..24
  public elapsedSimSeconds = 0;

  private nextAntId = 101;
  private nextFoodId = 1;
  private nextBroodId = 1;
  private nextLogId = 1;
  private eggLayTimer = 0;
  private fieldTickTimer = 0;
  private collapseTickTimer = 0;
  private historyTimer = 0;
  private excavatedChamberCounter = 0;
  private recentHatches = 2;

  constructor(config: ColonyConfig, demoMode = true, seed?: number) {
    this.colonyName = config.colonyName || 'Oakwood Formicarium';
    this.speciesId = config.speciesId;
    this.substrateId = config.substrateId;
    this.seed = (seed ?? createDefaultSeed()) >>> 0;
    this.rng = createMulberry32(this.seed);

    const size = GRID_W * GRID_H;
    this.soil = new Float32Array(size);
    this.rockMask = new Uint8Array(size);
    this.moisture = new Float32Array(size);
    this.surfaceY = new Float32Array(GRID_W);

    this.foodPheromone = new Float32Array(size);
    this.homePheromone = new Float32Array(size);
    this.alarmPheromone = new Float32Array(size);
    this.broodPheromone = new Float32Array(size);
    this.scratchField = new Float32Array(size);

    this.distToSurface = new Int16Array(size);
    this.distToGranary = new Int16Array(size);
    this.distToNursery = new Int16Array(size);
    this.distToQueen = new Int16Array(size);
    this.distToFungus = new Int16Array(size);
    this.bfsQueue = new Int32Array(size);

    this.reset(config, demoMode, this.seed);
  }

  public reset(config: ColonyConfig, demoMode = true, seed?: number): void {
    this.colonyName = config.colonyName || 'Oakwood Formicarium';
    this.speciesId = config.speciesId;
    this.substrateId = config.substrateId;
    this.focus = 'balanced';
    if (seed !== undefined) {
      this.seed = seed >>> 0;
    }
    this.rng = createMulberry32(this.seed);

    const sub = SUBSTRATE_MAP[this.substrateId];
    this.moisturePct = sub.baseMoisture;
    this.nectarPct = demoMode ? 84 : 74;
    this.seedsPct = demoMode ? 68 : 60;
    this.proteinPct = demoMode ? 58 : 54;
    this.fungusBiomassPct = demoMode ? 78 : 62;
    this.temperatureC = 23.4;
    this.queenVitality = 98;
    this.day = demoMode ? 14 : 1;
    this.timeOfDayHours = demoMode ? 10.25 : 8.5;
    this.elapsedSimSeconds = 0;
    this.excavatedCells = 0;
    this.trophallaxisEvents = demoMode ? 18 : 0;
    this.alarmLevel = 0;

    this.ants = [];
    this.foodDrops = [];
    this.brood = [];
    this.chambers = [];
    this.particles = [];
    this.fieldLog = [];
    this.history = [];
    this.nextAntId = 101;
    this.nextFoodId = 1;
    this.nextBroodId = 1;
    this.nextLogId = 1;
    this.excavatedChamberCounter = 0;
    this.recentHatches = demoMode ? 3 : 0;
    this.eggLayTimer = 0;
    this.fieldTickTimer = 0;
    this.collapseTickTimer = 0;
    this.historyTimer = 0;

    this.foodPheromone.fill(0);
    this.homePheromone.fill(0);
    this.alarmPheromone.fill(0);
    this.broodPheromone.fill(0);
    this.rockMask.fill(0);
    this.pebbles = [];

    this.generateTerrainAndNest(demoMode);
    this.seedColony(demoMode);
    this.seedTelemetryHistory(demoMode);

    this.soilDirty = true;
    this.moistureDirty = true;
    this.surfaceDirty = true;
    this.terrainVersion++;
    this.navDirty = true;
    this.navImmediate = false;
    this.navRebuildCooldown = 0;
    this.rebuildNavFields();
  }

  private generateTerrainAndNest(demoMode: boolean): void {
    const sub = SUBSTRATE_MAP[this.substrateId];
    const cxMid = Math.round(GRID_W * 0.5);

    // 1. Organic undulating surface contour with natural entrance crater rim
    for (let x = 0; x < GRID_W; x++) {
      const wave =
        Math.sin(x * 0.055) * 2.1 +
        Math.cos(x * 0.13 + 0.7) * 1.1 +
        Math.sin(x * 0.27) * 0.35;
      // Subtle anthill crater shoulders flanking entrance at cxMid
      const dx = Math.abs(x - cxMid);
      let crater = 0;
      if (dx < 16) {
        const ring = Math.exp(-Math.pow((dx - 6.5) / 4.2, 2));
        crater = -ring * 2.6;
      }
      this.surfaceY[x] = SURFACE_BASE_Y + wave + crater;
    }

    // 2. Smooth continuous soil density + moisture gradient + embedded pebbles
    const baseMoistNorm = sub.baseMoisture / 100;
    for (let y = 0; y < GRID_H; y++) {
      for (let x = 0; x < GRID_W; x++) {
        const idx = y * GRID_W + x;
        const surf = this.surfaceY[x];
        const depth = y - surf;
        // Soft anti-aliased surface boundary across 1.5 cells
        const density = clamp(depth * 0.68 + 0.5, 0, 1);
        this.soil[idx] = density;

        // Moisture increases gently with soil depth
        const depthNorm = clamp(depth / (GRID_H - SURFACE_BASE_Y), 0, 1);
        this.moisture[idx] =
          density >= 0.5
            ? clamp(baseMoistNorm * (0.82 + depthNorm * 0.32), 0.15, 0.96)
            : clamp(baseMoistNorm * 0.7, 0.15, 0.9);
      }
    }

    // Scatter realistic smooth organic mineral pebbles in mid/deep strata
    const pebbleCount = Math.round(GRID_W * GRID_H * sub.rockDensity * 0.075);
    for (let p = 0; p < pebbleCount; p++) {
      const rx = 10 + this.rng() * (GRID_W - 20);
      const ry = SURFACE_BASE_Y + 12 + this.rng() * (GRID_H - SURFACE_BASE_Y - 20);
      const radX = 1.4 + this.rng() * 2.4;
      const radY = radX * (0.58 + this.rng() * 0.34);
      const angle = (this.rng() - 0.5) * 1.1;
      const shade = 0.72 + this.rng() * 0.36;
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

    // 3. Carve natural branching subterranean architecture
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

    // Main curved entrance shaft
    this.carveTunnel(entrance.x, entrance.y - 2, antechamber.x, antechamber.y, 3.2);
    // Antechamber down to Queen
    this.carveTunnel(antechamber.x, antechamber.y, 82, 66, 3.0);
    this.carveTunnel(82, 66, queenPos.x, queenPos.y, 3.2);
    // West branch to Nursery
    this.carveTunnel(antechamber.x, antechamber.y, westBend.x, westBend.y, 2.9);
    this.carveTunnel(westBend.x, westBend.y, nurseryPos.x, nurseryPos.y, 2.9);
    this.carveTunnel(nurseryPos.x, nurseryPos.y, queenPos.x, queenPos.y, 2.7);
    // East branch to Granary & Deep Chamber
    this.carveTunnel(antechamber.x, antechamber.y, eastBend.x, eastBend.y, 2.9);
    this.carveTunnel(eastBend.x, eastBend.y, granaryPos.x, granaryPos.y, 2.9);
    this.carveTunnel(queenPos.x, queenPos.y, deepPos.x, deepPos.y, 2.7);
    this.carveTunnel(granaryPos.x, granaryPos.y, deepPos.x, deepPos.y, 2.6);

    if (demoMode) {
      this.carveTunnel(westBend.x, westBend.y, westGallery.x, westGallery.y, 2.6);
      this.carveOrganicChamber(westGallery.x, westGallery.y, 8.5, 5.2);
      this.carveTunnel(eastBend.x, eastBend.y, eastLookout.x, eastLookout.y, 2.6);
      this.carveOrganicChamber(eastLookout.x, eastLookout.y, 8.2, 5.0);
      // Secondary surface vent shaft on east side for busy multi-entrance traffic
      const eastMouthY = Math.floor(this.surfaceY[146]);
      this.carveTunnel(eastLookout.x, eastLookout.y, 146, eastMouthY - 2, 2.5);
    }

    // Carve vaulted domed chambers (flat floor + arched ceiling like real ant nests!)
    this.carveOrganicChamber(queenPos.x, queenPos.y, 14.2, 7.6);
    this.carveOrganicChamber(nurseryPos.x, nurseryPos.y, 12.2, 6.8);
    this.carveOrganicChamber(granaryPos.x, granaryPos.y, 11.4, 6.4);
    this.carveOrganicChamber(deepPos.x, deepPos.y, 10.6, 6.2);
    this.carveOrganicChamber(antechamber.x, antechamber.y, 7.8, 5.2);

    const spec = SPECIES_MAP[this.speciesId];

    this.chambers = [
      {
        id: 'queen',
        name: 'Royal Chamber',
        kind: 'queen',
        x: queenPos.x,
        y: queenPos.y,
        radius: 12,
        depthCm: this.gridYToDepthCm(queenPos.y),
      },
      {
        id: 'nursery',
        name: 'Brood Nursery',
        kind: 'nursery',
        x: nurseryPos.x,
        y: nurseryPos.y,
        radius: 10.5,
        depthCm: this.gridYToDepthCm(nurseryPos.y),
      },
      {
        id: 'granary',
        name: 'Granary Vault',
        kind: 'granary',
        x: granaryPos.x,
        y: granaryPos.y,
        radius: 10,
        depthCm: this.gridYToDepthCm(granaryPos.y),
      },
      {
        id: 'deep',
        name: spec.hasFungusGarden ? 'Fungus Garden' : 'Compost Sump',
        kind: spec.hasFungusGarden ? 'fungus' : 'compost',
        x: deepPos.x,
        y: deepPos.y,
        radius: 9.5,
        depthCm: this.gridYToDepthCm(deepPos.y),
      },
    ];

    if (demoMode) {
      this.chambers.push(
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
  }

  private seedColony(demoMode: boolean): void {
    const queenChamber = this.chambers[0];
    const nurseryChamber = this.chambers[1];
    const granaryChamber = this.chambers[2];
    const deepChamber = this.chambers[3];
    const spec = SPECIES_MAP[this.speciesId];

    // 1. Spawn Royal Queen right on the Royal Chamber floor
    const queenFloorY = this.findFloorY(queenChamber.x, queenChamber.y);
    const queen = this.createAnt('queen', 'queen', queenChamber.x, queenFloorY - 1.45);
    queen.task = 'laying_eggs';
    queen.crop = 0.88;
    queen.logMessage = 'Resting on royal chamber floor; attended by nurse retinue.';
    this.ants.push(queen);

    // 2. Spawn Workers & Polymorphic Soldiers grounded on floors/walls
    const initialWorkers = demoMode ? 88 : 30;
    const majorCount = Math.max(3, Math.round(initialWorkers * spec.majorRatio));
    const minorCount = initialWorkers - majorCount;

    for (let i = 0; i < minorCount; i++) {
      const pos = this.randomGroundedPoint();
      const roleRoll = i % 10;
      const role: AntRole = roleRoll < 4 ? 'forager' : roleRoll < 7 ? 'excavator' : 'nurse';
      const ant = this.createAnt('minor', role, pos.x, pos.y);
      // Seed a few pale golden callow ants on the nursery floor for authentic visual variety!
      if (i < 4) {
        const nx = nurseryChamber.x + (this.rng() - 0.5) * 10;
        ant.x = nx;
        ant.y = this.findFloorY(nx, nurseryChamber.y) - 0.95;
        ant.sclerotization = 0.28 + this.rng() * 0.25;
        ant.ageHours = 1 + this.rng() * 3;
        ant.role = 'nurse';
      }
      this.assignWorkerTask(ant);
      this.ants.push(ant);
    }

    for (let i = 0; i < majorCount; i++) {
      const nearEntrance = i % 2 === 0;
      const rawPos = nearEntrance
        ? { x: Math.round(GRID_W * 0.5) + (this.rng() - 0.5) * 3, y: 34 + this.rng() * 10 }
        : this.randomGroundedPoint();
      const pos = this.isAir(rawPos.x, rawPos.y) ? rawPos : this.randomGroundedPoint();
      const ant = this.createAnt('major', 'soldier', pos.x, pos.y);
      ant.task = 'patrolling';
      ant.logMessage = 'Guarding upper entrance shaft with mandibles primed.';
      this.ants.push(ant);
    }

    // Highlight an active worker by default (keep its unique auto-assigned ID!)
    const defaultWorker =
      this.ants.find((a) => a.caste === 'minor' && a.task === 'foraging') || this.ants[1];
    if (defaultWorker) {
      defaultWorker.logMessage =
        'Tracking amber foraging trail toward surface honeydew droplets.';
      this.selectedAntId = defaultWorker.id;
    }

    // 3. Seed Brood cluster resting cleanly on the Nursery floor (eggs, larvae, pupae)
    const initialBrood = demoMode ? 30 : 12;
    const stages: Array<'egg' | 'larva' | 'pupa'> = ['egg', 'larva', 'pupa'];
    for (let i = 0; i < initialBrood; i++) {
      const bx = nurseryChamber.x + (this.rng() - 0.5) * 13;
      const by = this.findFloorY(bx, nurseryChamber.y) - 0.55 - (i % 2) * 0.35;
      this.brood.push({
        id: this.nextBroodId++,
        stage: stages[i % 3],
        progress: this.rng() * 0.85,
        x: bx,
        y: by,
        z: (this.rng() - 0.5) * 0.45,
        carriedByAntId: null,
      });
    }

    // 4. Seed realistic surface food items resting right on the surface contour
    const f1x = 52;
    const f2x = 126;
    const f3x = 158;
    this.foodDrops.push(
      {
        id: this.nextFoodId++,
        x: f1x,
        y: this.surfaceY[f1x] - 0.45,
        z: (this.rng() - 0.5) * 0.35,
        amount: 30,
        maxAmount: 30,
        kind: 'honeydew',
      },
      {
        id: this.nextFoodId++,
        x: f2x,
        y: this.surfaceY[f2x] - 0.45,
        z: (this.rng() - 0.5) * 0.35,
        amount: 26,
        maxAmount: 26,
        kind: spec.hasFungusGarden ? 'leaf' : 'seed',
      },
      {
        id: this.nextFoodId++,
        x: f3x,
        y: this.surfaceY[f3x] - 0.45,
        z: (this.rng() - 0.5) * 0.35,
        amount: 22,
        maxAmount: 22,
        kind: spec.hasFungusGarden ? 'leaf' : 'protein',
      }
    );

    // Seed initial pheromone trails along active corridors
    const entX = Math.round(GRID_W * 0.5);
    this.seedPheromoneLine(entX, this.surfaceY[entX], f1x, this.surfaceY[f1x], 'food', 0.58);
    this.seedPheromoneLine(entX, this.surfaceY[entX], f2x, this.surfaceY[f2x], 'food', 0.42);
    this.seedPheromoneLine(entX, this.surfaceY[entX], granaryChamber.x, granaryChamber.y, 'home', 0.62);
    this.seedPheromoneLine(entX, this.surfaceY[entX], queenChamber.x, queenChamber.y, 'home', 0.55);
    this.seedPheromoneLine(nurseryChamber.x, nurseryChamber.y, nurseryChamber.x + 2, nurseryChamber.y, 'brood', 0.8);
    if (spec.hasFungusGarden) {
      this.seedPheromoneLine(entX, this.surfaceY[entX], deepChamber.x, deepChamber.y, 'food', 0.45);
    }

    // 5. Seed Field Log
    if (demoMode) {
      this.fieldLog = [
        {
          id: this.nextLogId++,
          day: 14,
          timeStr: '09:42',
          category: 'forage',
          message: `Worker #${this.selectedAntId ?? 102} reinforced a high-potency foraging trail to west surface honeydew.`,
        },
        {
          id: this.nextLogId++,
          day: 14,
          timeStr: '08:15',
          category: 'social',
          message: 'Nurse workers completed trophallaxis exchange with the Queen in Royal Chamber.',
        },
        {
          id: this.nextLogId++,
          day: 14,
          timeStr: '06:30',
          category: 'excavate',
          message: `Excavators deposited fresh ${SUBSTRATE_MAP[this.substrateId].name.toLowerCase()} grains onto the entrance crater.`,
        },
        {
          id: this.nextLogId++,
          day: 13,
          timeStr: '21:10',
          category: 'brood',
          message: 'Three pale callow workers eclosed from pupal cocoons in Brood Nursery.',
        },
      ];
    } else {
      this.addLog(
        `Colony "${this.colonyName}" established with ${spec.name} queen and ${initialWorkers} workers.`,
        'brood'
      );
      this.addLog(
        `Subterranean galleries carved into ${SUBSTRATE_MAP[this.substrateId].name} (${SUBSTRATE_MAP[this.substrateId].baseMoisture}% RH).`,
        'excavate'
      );
    }
  }

  private seedTelemetryHistory(demoMode: boolean): void {
    const points = demoMode ? 18 : 6;
    const basePop = this.ants.length + this.brood.length;
    for (let i = points - 1; i >= 0; i--) {
      const progress = 1 - i / Math.max(1, points - 1);
      this.history.push({
        day: Math.max(1, this.day - Math.floor(i / 4)),
        hour: Math.max(0, Math.floor((this.timeOfDayHours - i * 2 + 48) % 24)),
        population: Math.round(basePop * (0.76 + progress * 0.24)),
        brood: Math.round(this.brood.length * (0.7 + progress * 0.3)),
        nectarPct: Math.round(clamp(this.nectarPct + Math.sin(i * 0.8) * 7 - (1 - progress) * 8, 25, 98)),
        proteinPct: Math.round(clamp(this.proteinPct + Math.cos(i * 0.7) * 6, 20, 95)),
        moisturePct: Math.round(clamp(this.moisturePct + Math.sin(i * 0.5) * 4, 30, 92)),
        excavatedCm3: Math.round((demoMode ? 120 : 40) + progress * 48),
      });
    }
  }

  private seedPheromoneLine(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    type: 'food' | 'home' | 'alarm' | 'brood',
    strength: number
  ): void {
    const steps = 48;
    const arr =
      type === 'food'
        ? this.foodPheromone
        : type === 'home'
          ? this.homePheromone
          : type === 'alarm'
            ? this.alarmPheromone
            : this.broodPheromone;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const gx = Math.round(x0 + (x1 - x0) * t);
      const gy = Math.round(y0 + (y1 - y0) * t);
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          const nx = gx + dx;
          const ny = gy + dy;
          if (nx >= 0 && nx < GRID_W && ny >= 0 && ny < GRID_H) {
            const w = Math.max(0, 1 - Math.hypot(dx, dy) / 2.6);
            arr[ny * GRID_W + nx] = Math.max(arr[ny * GRID_W + nx], strength * w);
          }
        }
      }
    }
  }

  private createAnt(caste: AntCaste, role: AntRole, x: number, y: number): AntEntity {
    const startAngle = this.rng() * Math.PI * 2;
    return {
      id: this.nextAntId++,
      caste,
      role,
      x,
      y,
      z: (this.rng() - 0.5) * 0.56,
      vx: Math.cos(startAngle) * 2,
      vy: Math.sin(startAngle) * 2,
      vz: 0,
      angle: startAngle,
      renderFlip: Math.cos(startAngle) < 0 ? -1 : 1,
      wallSlideDir: this.rng() < 0.5 ? 1 : -1,
      stuckTimer: 0,
      anchorX: x,
      anchorY: y,
      speedNorm: 0.5,
      task: caste === 'queen' ? 'laying_eggs' : caste === 'major' ? 'patrolling' : 'foraging',
      carrying: 'none',
      crop: 0.45 + this.rng() * 0.45,
      energy: 0.72 + this.rng() * 0.28,
      sclerotization: 1.0,
      ageHours: 24 + this.rng() * 140,
      targetX: x,
      targetY: y,
      legPhase: this.rng() * Math.PI * 2,
      antennaPhase: this.rng() * Math.PI * 2,
      mandibleOpen: 0,
      stateTimer: 2 + this.rng() * 6,
      partnerId: null,
      logMessage: 'Exploring subterranean gallery.',
    };
  }

  private randomGroundedPoint(): { x: number; y: number } {
    for (let tries = 0; tries < 120; tries++) {
      const x = 16 + this.rng() * (GRID_W - 32);
      const y = SURFACE_BASE_Y + 4 + this.rng() * (GRID_H - SURFACE_BASE_Y - 16);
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
  private nearestSoilDist(gx: number, gy: number): number {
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

  public gridYToDepthCm(gy: number): number {
    const depthGrid = Math.max(0, gy - SURFACE_BASE_Y);
    const maxSoilGrid = GRID_H - SURFACE_BASE_Y;
    return Number(((depthGrid / maxSoilGrid) * (TERRARIUM_HEIGHT_CM * 1.05)).toFixed(1));
  }

  private carveTunnel(x0: number, y0: number, x1: number, y1: number, radius: number): void {
    const steps = Math.ceil(dist(x0, y0, x1, y1) * 1.9);
    const midOffX = (this.rng() - 0.5) * 9;
    const midOffY = (this.rng() - 0.5) * 6;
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
  private carveOrganicChamber(cx: number, cy: number, rx: number, ry: number): number {
    let removed = 0;
    const minX = Math.max(3, Math.floor(cx - rx - 2));
    const maxX = Math.min(GRID_W - 4, Math.ceil(cx + rx + 2));
    const minY = Math.max(5, Math.floor(cy - ry - 2));
    const maxY = Math.min(GRID_H - 5, Math.ceil(cy + ry + 2));

    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        const dx = (x - cx) / rx;
        // Flatten floor slightly (y > cy) while doming ceiling (y < cy)
        const dyRaw = y - cy;
        const dy = dyRaw > 0 ? dyRaw / (ry * 0.72) : dyRaw / (ry * 1.12);
        const organicWave = Math.sin(x * 0.45 + y * 0.35) * 0.05;
        const r = Math.sqrt(dx * dx + dy * dy) + organicWave;

        if (r < 1.18) {
          const idx = y * GRID_W + x;
          const prev = this.soil[idx];
          // Smooth anti-aliased edge transition from r=0.82 to r=1.18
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
      this.navDirty = true;
    }
    return removed;
  }

  private carveSmoothOval(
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
      this.navDirty = true;
    }
    return removed;
  }

  /** Interactive Dig Tool */
  public carveAt(gx: number, gy: number, radius = 5.4, registerChamber = true): number {
    const clampedX = clamp(gx, 6, GRID_W - 7);
    const clampedY = clamp(gy, SURFACE_BASE_Y - 2, GRID_H - 7);
    const removed =
      radius >= 6.5
        ? this.carveOrganicChamber(clampedX, clampedY, radius * 1.15, radius * 0.78)
        : this.carveSmoothOval(clampedX, clampedY, radius, radius * 0.88, true);

    if (removed > 0) {
      this.navImmediate = true;
      const sub = SUBSTRATE_MAP[this.substrateId];
      const particleCount = Math.min(28, Math.max(6, Math.floor(removed * 0.45)));
      for (let i = 0; i < particleCount; i++) {
        this.particles.push({
          x: clampedX + (this.rng() - 0.5) * radius * 1.2,
          y: clampedY + (this.rng() - 0.5) * radius,
          z: (this.rng() - 0.5) * 0.75,
          vx: (this.rng() - 0.5) * 18,
          vy: -5 - this.rng() * 14,
          vz: (this.rng() - 0.5) * 3.2,
          life: 0,
          maxLife: 0.5 + this.rng() * 0.45,
          color: sub.strataColors[Math.floor(this.rng() * sub.strataColors.length)],
          size: 0.22 + this.rng() * 0.28,
          kind: 'soil',
        });
      }

      // Check if user disturbed Queen or Nursery — emit real Alarm Pheromone!
      const qc = this.chambers[0];
      const nc = this.chambers[1];
      if (
        (qc && dist(clampedX, clampedY, qc.x, qc.y) < 18) ||
        (nc && dist(clampedX, clampedY, nc.x, nc.y) < 16)
      ) {
        this.triggerAlarm(clampedX, clampedY);
      }

      if (registerChamber && removed >= 20) {
        const nearExisting = this.chambers.some((c) => dist(c.x, c.y, clampedX, clampedY) < 16);
        if (!nearExisting && clampedY > SURFACE_BASE_Y + 8) {
          this.excavatedChamberCounter++;
          const depthCm = this.gridYToDepthCm(clampedY);
          const name = `Gallery Chamber #${this.excavatedChamberCounter}`;
          this.chambers.push({
            id: `excavated-${this.excavatedChamberCounter}`,
            name,
            kind: 'excavated',
            x: clampedX,
            y: clampedY,
            radius,
            depthCm,
          });
          this.addLog(
            `New chamber sculpted at depth -${depthCm.toFixed(1)} cm. Scouts investigating.`,
            'excavate'
          );

          for (const ant of this.ants) {
            if (ant.caste === 'minor' && ant.carrying === 'none' && this.rng() < 0.16) {
              ant.targetX = clampedX;
              ant.targetY = clampedY;
              ant.task = 'digging';
              ant.logMessage = `Surveying newly excavated chamber at -${depthCm.toFixed(1)} cm.`;
            }
          }
        }
      }
    }

    return removed;
  }

  /** Deposit a tiny soil grain onto the surface anthill crater mound! */
  private depositSoilOnMound(entranceX: number): void {
    const side = this.rng() < 0.5 ? -1 : 1;
    const mx = clamp(Math.round(entranceX + side * (4.2 + this.rng() * 5.2)), 8, GRID_W - 9);
    // Keep mound height tasteful (at most 5 cells above base surface)
    if (this.surfaceY[mx] <= SURFACE_BASE_Y - 5.2) return;

    this.surfaceY[mx] -= 0.18;
    // Smooth neighbors slightly for a natural angle of repose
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

  /** Trigger alarm pheromone pulse that mobilizes Major Soldiers & brood nurses */
  public triggerAlarm(gx: number, gy: number): void {
    this.alarmLevel = Math.min(1, this.alarmLevel + 0.65);
    const ix = clamp(Math.floor(gx), 2, GRID_W - 3);
    const iy = clamp(Math.floor(gy), 2, GRID_H - 3);
    for (let dy = -6; dy <= 6; dy++) {
      for (let dx = -6; dx <= 6; dx++) {
        const nx = ix + dx;
        const ny = iy + dy;
        if (nx >= 0 && nx < GRID_W && ny >= 0 && ny < GRID_H) {
          const w = Math.max(0, 1 - Math.hypot(dx, dy) / 6.5);
          this.alarmPheromone[ny * GRID_W + nx] = Math.min(
            1,
            this.alarmPheromone[ny * GRID_W + nx] + w * 0.9
          );
        }
      }
    }

    let rallied = 0;
    for (const ant of this.ants) {
      if (ant.caste === 'major' && rallied < 6) {
        ant.task = 'alarm_response';
        ant.targetX = gx;
        ant.targetY = gy;
        ant.stateTimer = 8;
        ant.mandibleOpen = 1;
        ant.logMessage = 'Responding to alarm pheromone pulse with mandibles flared!';
        rallied++;
      }
    }
    if (rallied > 0) {
      this.addLog(`Alarm pheromone detected! ${rallied} Major Soldiers mobilized to inspect.`, 'alarm');
    }
  }

  /** Interactive Feed Tool (supports Honeydew, Seeds, Protein, Leaf Cuttings) */
  public dropFoodAt(gx: number, gy: number, kind: FoodKind = 'honeydew'): void {
    const cx = clamp(gx, 8, GRID_W - 9);
    let cy = clamp(gy, 4, GRID_H - 8);

    const surf = this.getSurfaceY(cx);
    if (cy < surf || this.isSoil(cx, cy)) {
      cy = surf - 0.45;
    } else {
      // Dropped inside an underground chamber -> settle onto the chamber floor!
      cy = this.findFloorY(cx, cy) - 0.55;
    }

    this.foodDrops.push({
      id: this.nextFoodId++,
      x: cx,
      y: cy,
      z: (this.rng() - 0.5) * 0.45,
      amount: 32,
      maxAmount: 32,
      kind,
    });

    if (kind === 'honeydew') {
      this.nectarPct = clamp(this.nectarPct + 5, 0, 100);
      this.addLog('Golden honeydew droplet placed. Foragers following scent plume.', 'forage');
    } else if (kind === 'seed') {
      this.seedsPct = clamp(this.seedsPct + 5, 0, 100);
      this.addLog('Crushed botanical seeds scattered on surface.', 'forage');
    } else if (kind === 'protein') {
      this.proteinPct = clamp(this.proteinPct + 6, 0, 100);
      this.addLog('Insect protein morsel placed. Larval nurses alerted.', 'forage');
    } else {
      this.fungusBiomassPct = clamp(this.fungusBiomassPct + 5, 0, 100);
      this.addLog('Fresh leaf cuttings dropped on moss. Workers slicing fragments.', 'forage');
    }

    // Initial aromatic scent plume
    const ix = Math.floor(cx);
    const iy = Math.floor(cy);
    for (let dy = -5; dy <= 5; dy++) {
      for (let dx = -5; dx <= 5; dx++) {
        const nx = ix + dx;
        const ny = iy + dy;
        if (nx >= 0 && nx < GRID_W && ny >= 0 && ny < GRID_H) {
          const w = Math.max(0, 1 - Math.hypot(dx, dy) / 5.5);
          this.foodPheromone[ny * GRID_W + nx] = Math.min(
            1,
            this.foodPheromone[ny * GRID_W + nx] + w * 0.72
          );
        }
      }
    }

    let alerted = 0;
    for (const ant of this.ants) {
      if (ant.caste === 'minor' && ant.carrying === 'none' && alerted < 10) {
        ant.task = 'foraging';
        ant.targetX = cx;
        ant.targetY = cy;
        ant.logMessage = `Sensing fresh ${kind} aroma. Marching to harvest.`;
        alerted++;
      }
    }
  }

  /** Interactive Mist Tool (localized or global terrarium misting) */
  public mistAt(gx?: number): void {
    const centerX = gx !== undefined ? clamp(gx, 14, GRID_W - 14) : GRID_W * 0.5;
    const spread = gx !== undefined ? 28 : GRID_W * 0.45;

    this.moisturePct = clamp(this.moisturePct + (gx !== undefined ? 4.5 : 7), 22, 96);

    // Spawn fine aerosol water droplets
    const count = gx !== undefined ? 26 : 48;
    for (let i = 0; i < count; i++) {
      const px = clamp(centerX + (this.rng() - 0.5) * spread * 2, 6, GRID_W - 6);
      this.particles.push({
        x: px,
        y: 3 + this.rng() * 12,
        z: (this.rng() - 0.5) * 0.85,
        vx: (this.rng() - 0.5) * 4,
        vy: 8 + this.rng() * 9,
        vz: (this.rng() - 0.5) * 1.4,
        life: 0,
        maxLife: 1.0 + this.rng() * 0.8,
        color: 0xa5d8ff,
        size: 0.16 + this.rng() * 0.14,
        kind: 'mist',
      });
    }

    // Dampen topsoil moisture cells directly so soil visibly darkens & percolates downward!
    const minX = Math.max(2, Math.floor(centerX - spread));
    const maxX = Math.min(GRID_W - 3, Math.ceil(centerX + spread));
    for (let x = minX; x <= maxX; x++) {
      const sy = Math.floor(this.surfaceY[x]);
      const falloff = 1 - Math.abs(x - centerX) / (spread + 1);
      for (let y = sy; y < Math.min(GRID_H - 2, sy + 24); y++) {
        const depthFade = 1 - (y - sy) / 24;
        const idx = y * GRID_W + x;
        this.moisture[idx] = clamp(this.moisture[idx] + 0.18 * falloff * depthFade, 0.1, 0.98);
      }
    }
    this.moistureDirty = true;
    this.soilDirty = true;

    this.addLog(
      `Terrarium misted. Topsoil dampened; relative humidity ${Math.round(this.moisturePct)}%.`,
      'climate'
    );
  }

  public setFocus(focus: ColonyFocus): void {
    this.focus = focus;
    for (const ant of this.ants) {
      if (ant.caste === 'minor' && ant.carrying === 'none' && ant.task !== 'trophallaxis') {
        this.assignWorkerTask(ant);
      }
    }
    const label =
      focus === 'balanced'
        ? 'Balanced foraging, gallery excavation, and brood care.'
        : focus === 'excavate'
          ? 'Excavation surge: workers expanding deep subterranean vaults.'
          : 'Foraging surge: maximizing surface nectar, seed & leaf intake.';
    this.addLog(`Colony directive: ${label}`, 'social');
  }

  public selectAntNear(gx: number, gy: number): AntEntity | null {
    let best: AntEntity | null = null;
    let bestD = 15;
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

  public addLog(message: string, category: FieldLogEntry['category'] = 'social'): void {
    const hh = String(Math.floor(this.timeOfDayHours) % 24).padStart(2, '0');
    const mm = String(Math.floor((this.timeOfDayHours % 1) * 60)).padStart(2, '0');
    this.fieldLog.unshift({
      id: this.nextLogId++,
      day: this.day,
      timeStr: `${hh}:${mm}`,
      category,
      message,
    });
    if (this.fieldLog.length > 20) {
      this.fieldLog.pop();
    }
  }

  /** Main simulation tick */
  public step(realDt: number, speed: number): void {
    this.updateParticles(realDt);
    if (speed <= 0) return;

    const dt = Math.max(0, Math.min(realDt, 0.045)) * speed;
    if (dt <= 0) return;
    this.elapsedSimSeconds += dt;

    this.navRebuildCooldown = Math.max(0, this.navRebuildCooldown - dt);
    if (this.navDirty && (this.navImmediate || this.navRebuildCooldown <= 0)) {
      this.rebuildNavFields();
    }

    // Advance circadian clock (1 real min at 1x ≈ 3.8 sim hours)
    this.timeOfDayHours += dt * 0.063;
    if (this.timeOfDayHours >= 24) {
      this.timeOfDayHours -= 24;
      this.day += 1;
      this.growthPerWeek = Math.max(6, Math.round(10 + this.recentHatches * 2.4));
      this.recentHatches = Math.max(0, this.recentHatches - 1);
    }

    // Circadian temperature curve (22.1°C predawn to 24.6°C afternoon)
    const sunPhase = Math.sin(((this.timeOfDayHours - 6) / 24) * Math.PI * 2);
    this.temperatureC = Number((23.35 + sunPhase * 1.15).toFixed(1));

    // Alarm decay
    this.alarmLevel = Math.max(0, this.alarmLevel - dt * 0.08);

    // Passive colony metabolism & moisture evaporation
    const sub = SUBSTRATE_MAP[this.substrateId];
    const spec = SPECIES_MAP[this.speciesId];
    this.moisturePct = clamp(this.moisturePct - sub.evaporationRate * dt, 22, 97);
    const popFactor = this.ants.length / 85;
    this.nectarPct = clamp(this.nectarPct - 0.015 * popFactor * dt, 5, 100);
    this.seedsPct = clamp(this.seedsPct - 0.01 * popFactor * dt, 5, 100);
    this.proteinPct = clamp(this.proteinPct - 0.012 * popFactor * dt, 5, 100);
    if (spec.hasFungusGarden) {
      this.fungusBiomassPct = clamp(
        this.fungusBiomassPct - 0.01 * dt + (this.moisturePct > 55 ? 0.004 * dt : -0.012 * dt),
        10,
        100
      );
    }

    const idealMoisture = Math.abs(this.moisturePct - sub.baseMoisture) < 22;
    const wellFed = this.nectarPct > 25 && this.proteinPct > 20;
    this.queenVitality = clamp(
      this.queenVitality + (idealMoisture && wellFed ? 0.05 : -0.07) * dt,
      65,
      100
    );

    // Periodic 2D pheromone diffusion + moisture percolation
    this.fieldTickTimer += dt;
    if (this.fieldTickTimer >= 0.3) {
      this.fieldTickTimer = 0;
      this.stepPheromonesAndMoisture();
    }

    // Subtle sand ceiling rounding/settling in very dry sandy loam
    this.collapseTickTimer += dt;
    if (this.collapseTickTimer >= 2.2) {
      this.collapseTickTimer = 0;
      this.stepGeotechnicalSettling();
    }

    // Periodic telemetry history snapshot for Dashboard sparklines
    this.historyTimer += dt;
    if (this.historyTimer >= 12) {
      this.historyTimer = 0;
      this.history.push({
        day: this.day,
        hour: Math.floor(this.timeOfDayHours) % 24,
        population: this.ants.length + this.brood.length,
        brood: this.brood.length,
        nectarPct: Math.round(this.nectarPct),
        proteinPct: Math.round(this.proteinPct),
        moisturePct: Math.round(this.moisturePct),
        excavatedCm3: Math.round(this.excavatedCells * 0.035),
      });
      if (this.history.length > 28) this.history.shift();
    }

    // Update brood development & Queen egg laying
    this.updateBrood(dt);

    // Update all ants + emergent social interactions (trophallaxis)
    for (const ant of this.ants) {
      this.updateAnt(ant, dt);
    }
    this.checkTrophallaxisEncounters();

    // Clean up depleted food drops
    for (let i = this.foodDrops.length - 1; i >= 0; i--) {
      if (this.foodDrops[i].amount <= 0) {
        this.foodDrops.splice(i, 1);
      }
    }
  }

  /** True 2D diffusion + evaporation on pheromone channels + downward moisture percolation */
  private stepPheromonesAndMoisture(): void {
    this.diffuseAndDecay(this.foodPheromone, 0.08, 0.985);
    this.diffuseAndDecay(this.homePheromone, 0.05, 0.99);
    this.diffuseAndDecay(this.alarmPheromone, 0.16, 0.94);
    this.diffuseAndDecay(this.broodPheromone, 0.06, 0.988);

    // Subtle downward moisture gravity percolation
    let moistChanged = false;
    for (let y = GRID_H - 3; y >= SURFACE_BASE_Y; y--) {
      const row = y * GRID_W;
      const aboveRow = (y - 1) * GRID_W;
      for (let x = 2; x < GRID_W - 2; x++) {
        const idx = row + x;
        const above = this.moisture[aboveRow + x];
        const curr = this.moisture[idx];
        if (above > curr + 0.015) {
          const transfer = (above - curr) * 0.06;
          this.moisture[idx] = clamp(curr + transfer, 0.1, 0.98);
          this.moisture[aboveRow + x] = clamp(above - transfer * 0.7, 0.1, 0.98);
          moistChanged = true;
        }
      }
    }
    if (moistChanged) {
      this.moistureDirty = true;
    }
  }

  private diffuseAndDecay(field: Float32Array, diffuseRate: number, decay: number): void {
    const scratch = this.scratchField;
    const keep = 1 - diffuseRate;
    const neighborW = diffuseRate * 0.25;

    for (let y = 1; y < GRID_H - 1; y++) {
      const row = y * GRID_W;
      for (let x = 1; x < GRID_W - 1; x++) {
        const i = row + x;
        const v = field[i];
        const sum = field[i - 1] + field[i + 1] + field[i - GRID_W] + field[i + GRID_W];
        const next = (v * keep + sum * neighborW) * decay;
        scratch[i] = next < 0.005 ? 0 : next;
      }
    }
    field.set(scratch);
  }

  /** Dry sandy ceiling overhangs gently trickle fine sand grains down to form vaulted arches */
  private stepGeotechnicalSettling(): void {
    const sub = SUBSTRATE_MAP[this.substrateId];
    if (sub.collapseSensitivity <= 0.08 || this.moisturePct > sub.baseMoisture - 4) return;

    const dryness = clamp((sub.baseMoisture - this.moisturePct) / 40, 0, 1);
    const chance = sub.collapseSensitivity * dryness * 0.15;
    if (this.rng() > chance) return;

    // Sample a few random cells looking for unsupported dry ceiling pixels
    for (let tries = 0; tries < 25; tries++) {
      const x = 12 + Math.floor(this.rng() * (GRID_W - 24));
      const y = SURFACE_BASE_Y + 8 + Math.floor(this.rng() * (GRID_H - SURFACE_BASE_Y - 18));
      const idx = y * GRID_W + x;
      if (
        this.soil[idx] >= 0.5 &&
        this.rockMask[idx] === 0 &&
        this.soil[idx + GRID_W] < 0.5 &&
        this.soil[idx + GRID_W * 2] < 0.5 &&
        this.moisture[idx] < 0.52
      ) {
        // Gentle trickle of 1 sand grain
        this.soil[idx] = 0.35;
        this.soilDirty = true;
        this.terrainVersion++;
        this.navDirty = true;
        this.particles.push({
          x,
          y,
          z: (this.rng() - 0.5) * 0.5,
          vx: (this.rng() - 0.5) * 2.5,
          vy: 2,
          vz: (this.rng() - 0.5) * 0.6,
          life: 0,
          maxLife: 0.75,
          color: sub.strataColors[1],
          size: 0.2,
          kind: 'soil',
        });
        break;
      }
    }
  }

  private updateParticles(dt: number): void {
    const safeDt = Math.min(dt, 0.045);
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life += safeDt;
      if (p.kind === 'soil') {
        p.vy += 38 * safeDt;
      } else if (p.kind === 'mist') {
        p.vy += 5 * safeDt;
        p.vx *= 0.96;
      } else if (p.kind === 'nectar') {
        p.vy -= 4 * safeDt;
      }
      p.x += p.vx * safeDt;
      p.y += p.vy * safeDt;
      p.z += p.vz * safeDt;
      if (p.life >= p.maxLife || (p.kind === 'mist' && p.y > this.getSurfaceY(p.x) + 1.5)) {
        this.particles.splice(i, 1);
      }
    }
  }

  private updateBrood(dt: number): void {
    const nursery = this.chambers[1] || this.chambers[0];
    const queenChamber = this.chambers[0];

    // Emit brood pheromone around nursery
    this.depositPheromone(nursery.x, nursery.y, 'brood', 0.16 * dt);

    // Queen lays eggs periodically when well-nourished
    this.eggLayTimer += dt;
    if (
      this.eggLayTimer > 12 &&
      this.brood.length < 48 &&
      this.ants.length < 180 &&
      this.nectarPct > 18
    ) {
      this.eggLayTimer = 0;
      const ex = queenChamber.x + (this.rng() - 0.5) * 6;
      const ey = this.findFloorY(ex, queenChamber.y) - 0.55;
      this.brood.push({
        id: this.nextBroodId++,
        stage: 'egg',
        progress: 0,
        x: ex,
        y: ey,
        z: (this.rng() - 0.5) * 0.4,
        carriedByAntId: null,
      });
    }

    const growthRate =
      (0.007 + (this.proteinPct / 100) * 0.011) * (this.moisturePct > 42 ? 1.0 : 0.45);
    const spec = SPECIES_MAP[this.speciesId];

    for (let i = this.brood.length - 1; i >= 0; i--) {
      const b = this.brood[i];
      if (b.carriedByAntId !== null) continue;

      // Gravity: if the floor beneath a brood item was excavated, settle smoothly onto the new floor!
      const floorY = this.findFloorY(b.x, b.y) - 0.55;
      if (b.y < floorY - 0.25) {
        b.y = Math.min(floorY, b.y + 18 * dt);
      }

      b.progress += growthRate * dt;
      if (b.progress >= 1) {
        if (b.stage === 'egg') {
          b.stage = 'larva';
          b.progress = 0;
        } else if (b.stage === 'larva') {
          b.stage = 'pupa';
          b.progress = 0;
        } else {
          // Eclosion -> brand new pale golden callow ant!
          this.brood.splice(i, 1);
          if (this.ants.length < 185) {
            const caste: AntCaste = this.rng() < spec.majorRatio ? 'major' : 'minor';
            const role: AntRole =
              caste === 'major'
                ? 'soldier'
                : this.rng() < 0.35
                  ? 'nurse'
                  : this.rng() < 0.55
                    ? 'forager'
                    : 'excavator';
            const newAnt = this.createAnt(caste, role, b.x, b.y);
            newAnt.sclerotization = 0.22; // Newly eclosed callow!
            newAnt.ageHours = 0;
            if (caste === 'minor') this.assignWorkerTask(newAnt);
            else newAnt.task = 'patrolling';
            this.ants.push(newAnt);
            this.recentHatches++;
            if (this.recentHatches % 3 === 1) {
              this.addLog(
                `Pale callow ${caste === 'major' ? 'Major Soldier' : 'Minor Worker'} #${newAnt.id} eclosed in ${nursery.name}.`,
                'brood'
              );
            }
          }
        }
      }
    }
  }

  /** Detect nearby face-to-face workers for authentic mouth-to-mouth Trophallaxis! */
  private checkTrophallaxisEncounters(): void {
    // Only test a small slice per tick for O(1) cost
    const n = this.ants.length;
    if (n < 4) return;
    const rawIdx = Math.floor(Math.max(0, this.elapsedSimSeconds) * 30);
    const startIdx = ((rawIdx % n) + n) % n;

    for (let k = 0; k < 6; k++) {
      const a = this.ants[(startIdx + k) % n];
      if (!a) continue;
      if (
        a.caste === 'queen' ||
        a.task === 'trophallaxis' ||
        a.carrying !== 'none' ||
        a.crop < 0.72
      ) {
        continue;
      }

      for (let j = 0; j < n; j++) {
        const b = this.ants[j];
        if (b.id === a.id || b.task === 'trophallaxis') continue;
        if (b.crop > 0.42 && b.caste !== 'queen') continue;
        if (b.caste === 'queen' && b.crop > 0.85) continue;

        const d = dist(a.x, a.y, b.x, b.y);
        if (d < 4.5 && d > 1.2) {
          // Initiate trophallaxis (smoothly face each other during updateAnt — never instant-snap!)
          a.task = 'trophallaxis';
          a.partnerId = b.id;
          a.stateTimer = 1.6;
          a.targetX = b.x;
          a.targetY = b.y;
          a.vx = 0;
          a.vy = 0;
          a.mandibleOpen = 0.75;
          a.logMessage =
            b.caste === 'queen'
              ? 'Feeding the Royal Queen via mouth-to-mouth trophallaxis.'
              : `Sharing liquid crop nectar with nestmate #${b.id} via trophallaxis.`;

          if (b.caste !== 'queen') {
            b.task = 'trophallaxis';
            b.partnerId = a.id;
            b.stateTimer = 1.6;
            b.targetX = a.x;
            b.targetY = a.y;
            b.vx = 0;
            b.vy = 0;
            b.mandibleOpen = 0.75;
            b.logMessage = `Receiving liquid honeydew via trophallaxis from Worker #${a.id}.`;
          }

          // Equalize social stomach crop
          const avg = Math.min(1, (a.crop + b.crop) * 0.52);
          a.crop = avg;
          b.crop = Math.min(1, avg + 0.12);
          this.trophallaxisEvents++;

          // Subtle golden nectar glint particle between mandibles
          this.particles.push({
            x: (a.x + b.x) * 0.5,
            y: (a.y + b.y) * 0.5,
            z: (a.z + b.z) * 0.5,
            vx: 0,
            vy: -1.5,
            vz: 0,
            life: 0,
            maxLife: 0.7,
            color: 0xf59e0b,
            size: 0.22,
            kind: 'nectar',
          });
          break;
        }
      }
    }
  }

  private assignWorkerTask(ant: AntEntity): void {
    const spec = SPECIES_MAP[this.speciesId];
    const r = this.rng();
    const forageProb = this.focus === 'forage' ? 0.65 : this.focus === 'excavate' ? 0.2 : 0.44;
    const digProb = this.focus === 'excavate' ? 0.62 : this.focus === 'forage' ? 0.18 : 0.34;

    if (r < forageProb) {
      ant.role = 'forager';
      ant.task = 'foraging';
      if (this.foodDrops.length > 0 && this.rng() < 0.78) {
        const preferred = this.foodDrops.find((f) => f.kind === spec.preferredFood);
        const drop =
          preferred && this.rng() < 0.6
            ? preferred
            : this.foodDrops[Math.floor(this.rng() * this.foodDrops.length)];
        ant.targetX = drop.x;
        ant.targetY = drop.y;
      } else {
        const sx = 14 + this.rng() * (GRID_W - 28);
        ant.targetX = sx;
        ant.targetY = this.getSurfaceY(sx) - 0.45;
      }
      ant.logMessage = 'Following foraging pheromone gradient toward surface terrain.';
    } else if (r < forageProb + digProb) {
      ant.role = 'excavator';
      ant.task = 'digging';
      const chamber = this.chambers[Math.floor(this.rng() * this.chambers.length)];
      ant.targetX = clamp(chamber.x + (this.rng() - 0.5) * 34, 14, GRID_W - 14);
      ant.targetY = clamp(
        chamber.y + (this.rng() - 0.35) * 22,
        SURFACE_BASE_Y + 10,
        GRID_H - 12
      );
      ant.logMessage = `Expanding subterranean gallery near ${chamber.name}.`;
    } else {
      ant.role = 'nurse';
      // Check if an egg in the Queen Chamber needs transport to the Nursery!
      const queenChamber = this.chambers[0];
      const nursery = this.chambers[1] || queenChamber;
      const strayEgg = this.brood.find(
        (b) =>
          b.carriedByAntId === null &&
          dist(b.x, b.y, queenChamber.x, queenChamber.y) < 12 &&
          dist(b.x, b.y, nursery.x, nursery.y) > 18
      );
      if (strayEgg && this.rng() < 0.55) {
        ant.task = 'tending_brood';
        ant.targetX = strayEgg.x;
        ant.targetY = strayEgg.y;
        ant.logMessage = 'Moving to Royal Chamber to carry newly laid egg to Brood Nursery.';
      } else if (spec.hasFungusGarden && this.rng() < 0.35) {
        const fungus = this.chambers.find((c) => c.kind === 'fungus') || nursery;
        ant.task = 'tending_fungus';
        ant.targetX = fungus.x + (this.rng() - 0.5) * 8;
        ant.targetY = this.findFloorY(ant.targetX, fungus.y) - 1.0;
        ant.logMessage = 'Cultivating symbiotic Leucoagaricus mycelium in Fungus Garden.';
      } else {
        ant.task = 'tending_brood';
        ant.targetX = nursery.x + (this.rng() - 0.5) * 10;
        ant.targetY = this.findFloorY(ant.targetX, nursery.y) - 1.0;
        ant.logMessage = 'Grooming larvae and regulating brood nursery microclimate.';
      }
    }
    ant.stateTimer = 8 + this.rng() * 14;
  }

  private updateAnt(ant: AntEntity, dt: number): void {
    const spec = SPECIES_MAP[this.speciesId];
    const sub = SUBSTRATE_MAP[this.substrateId];

    // Aging & callow chitin darkening (sclerotization)
    ant.ageHours += dt * 0.063;
    if (ant.sclerotization < 1) {
      ant.sclerotization = Math.min(1, ant.sclerotization + dt * 0.015);
    }
    ant.crop = Math.max(0.08, ant.crop - dt * 0.004);
    ant.antennaPhase += dt * (ant.task === 'trophallaxis' ? 18 : 7.5);
    ant.mandibleOpen = Math.max(0, ant.mandibleOpen - dt * 1.2);

    // Trophallaxis pause (nose-to-nose liquid food sharing with smooth face-turning)
    if (ant.task === 'trophallaxis') {
      ant.stateTimer -= dt;
      ant.vx = 0;
      ant.vy = 0;
      ant.speedNorm = 0.04;
      ant.mandibleOpen = 0.65 + Math.sin(ant.antennaPhase) * 0.2;
      const desiredFace = Math.atan2(ant.targetY - ant.y, ant.targetX - ant.x);
      ant.angle = this.turnToward(ant.angle, desiredFace, 5.0 * dt);
      this.updateSmoothRenderFlip(ant, dt);
      if (ant.stateTimer <= 0) {
        ant.partnerId = null;
        if (ant.caste === 'major') ant.task = 'patrolling';
        else this.assignWorkerTask(ant);
      }
      return;
    }

    // Queen stays regal and firmly grounded on the Royal Chamber floor
    if (ant.caste === 'queen') {
      const qc = this.chambers[0];
      ant.stateTimer -= dt;
      if (ant.stateTimer <= 0) {
        ant.targetX = qc.x + (this.rng() - 0.5) * 10;
        ant.targetY = this.findFloorY(ant.targetX, qc.y) - 1.45;
        ant.stateTimer = 5 + this.rng() * 7;
      }
      const dx = ant.targetX - ant.x;
      if (Math.abs(dx) > 0.75) {
        const dir = dx >= 0 ? 1 : -1;
        const spd = 1.65 * dt;
        const nx = ant.x + dir * spd;
        const floorY = this.findFloorY(nx, qc.y);
        const ny = floorY - 1.45;
        if (this.isAir(nx, ny)) {
          const slopeA = Math.atan2(ny - ant.y, nx - ant.x);
          ant.angle = this.turnToward(ant.angle, slopeA, 4.0 * dt);
          const movedDist = Math.hypot(nx - ant.x, ny - ant.y);
          ant.x = nx;
          ant.y = ny;
          ant.legPhase += movedDist * 3.8;
          ant.speedNorm = 0.45;
        } else {
          ant.speedNorm = 0.04;
        }
      } else {
        // Keep feet settled gently on the chamber floor even while resting
        const restY = this.findFloorY(ant.x, ant.y) - 1.45;
        ant.y += (restY - ant.y) * Math.min(1, dt * 6);
        ant.speedNorm = 0.04;
      }
      this.updateSmoothRenderFlip(ant, dt);
      return;
    }

    ant.stateTimer -= dt;
    const baseSpeed =
      (ant.caste === 'major' ? 6.4 : ant.task === 'alarm_response' ? 9.6 : 7.8) * spec.moveSpeed;

    // --- TASK STATE MACHINE ---
    if (ant.task === 'foraging') {
      for (const drop of this.foodDrops) {
        if (drop.amount > 0 && dist(ant.x, ant.y, drop.x, drop.y) < 4.5) {
          drop.amount = Math.max(0, drop.amount - 2);
          ant.carrying = drop.kind;
          ant.crop = Math.min(1, ant.crop + 0.55);
          ant.mandibleOpen = 0.8;
          ant.task = 'returning_food';
          const dest =
            drop.kind === 'leaf' && spec.hasFungusGarden
              ? this.chambers.find((c) => c.kind === 'fungus') || this.chambers[2]
              : this.chambers[2] || this.chambers[0];
          ant.targetX = dest.x;
          ant.targetY = dest.y;
          ant.logMessage = `Hauling harvested ${drop.kind} along pheromone trail to ${dest.name}.`;
          break;
        }
      }
      if (ant.stateTimer <= 0 && ant.task === 'foraging') {
        this.assignWorkerTask(ant);
      }
    } else if (ant.task === 'returning_food') {
      const dest =
        ant.carrying === 'leaf' && spec.hasFungusGarden
          ? this.chambers.find((c) => c.kind === 'fungus') || this.chambers[2]
          : this.chambers[2] || this.chambers[0];
      this.depositPheromone(ant.x, ant.y, 'food', 0.36 * dt * 8);

      if (dist(ant.x, ant.y, dest.x, dest.y) < 7.5) {
        if (ant.carrying === 'honeydew') {
          this.nectarPct = clamp(this.nectarPct + 0.9, 0, 100);
        } else if (ant.carrying === 'seed') {
          this.seedsPct = clamp(this.seedsPct + 0.85, 0, 100);
        } else if (ant.carrying === 'protein') {
          this.proteinPct = clamp(this.proteinPct + 0.95, 0, 100);
        } else if (ant.carrying === 'leaf') {
          this.fungusBiomassPct = clamp(this.fungusBiomassPct + 1.35, 0, 100);
          this.nectarPct = clamp(this.nectarPct + 0.45, 0, 100);
        }
        ant.carrying = 'none';
        this.assignWorkerTask(ant);
      }
    } else if (ant.task === 'carrying_soil') {
      const entX = this.findNearestEntranceX(ant.x);
      const entY = this.getSurfaceY(entX) - 0.7;
      if (ant.y <= this.getSurfaceY(ant.x) + 0.6 || dist(ant.x, ant.y, entX, entY) < 4.8) {
        this.depositSoilOnMound(entX);
        ant.carrying = 'none';
        this.assignWorkerTask(ant);
      }
    } else if (ant.task === 'carrying_brood') {
      const nursery = this.chambers[1] || this.chambers[0];
      const carried = this.brood.find((b) => b.carriedByAntId === ant.id);
      if (carried) {
        carried.x = ant.x + Math.cos(ant.angle) * 1.4;
        carried.y = ant.y + Math.sin(ant.angle) * 1.4;
        carried.z = ant.z;
      }
      if (dist(ant.x, ant.y, nursery.x, nursery.y) < 7.5 || !carried) {
        if (carried) {
          carried.carriedByAntId = null;
          carried.x = nursery.x + (this.rng() - 0.5) * 10;
          carried.y = this.findFloorY(carried.x, nursery.y) - 0.55;
        }
        ant.carrying = 'none';
        this.assignWorkerTask(ant);
      }
    } else if (ant.task === 'tending_brood') {
      const nursery = this.chambers[1] || this.chambers[0];
      if (ant.carrying === 'none') {
        const egg = this.brood.find(
          (b) =>
            b.carriedByAntId === null &&
            dist(ant.x, ant.y, b.x, b.y) < 4.5 &&
            dist(b.x, b.y, nursery.x, nursery.y) > 16
        );
        if (egg) {
          egg.carriedByAntId = ant.id;
          ant.carrying = 'brood';
          ant.task = 'carrying_brood';
          ant.targetX = nursery.x;
          ant.targetY = nursery.y;
          ant.logMessage = `Carrying newly laid ${egg.stage} gently in mandibles to ${nursery.name}.`;
        }
      }
      if (ant.stateTimer <= 0 && ant.task === 'tending_brood') {
        this.assignWorkerTask(ant);
      } else if (dist(ant.x, ant.y, ant.targetX, ant.targetY) < 3.4 && ant.task === 'tending_brood') {
        ant.targetX = nursery.x + (this.rng() - 0.5) * 10;
        ant.targetY = this.findFloorY(ant.targetX, nursery.y) - 1.0;
      }
    } else if (ant.task === 'tending_fungus') {
      const fungus = this.chambers.find((c) => c.kind === 'fungus') || this.chambers[0];
      if (ant.stateTimer <= 0) {
        this.assignWorkerTask(ant);
      } else if (dist(ant.x, ant.y, ant.targetX, ant.targetY) < 3.4) {
        ant.targetX = fungus.x + (this.rng() - 0.5) * 8;
        ant.targetY = this.findFloorY(ant.targetX, fungus.y) - 1.0;
      }
    } else if (ant.task === 'alarm_response') {
      ant.mandibleOpen = 0.9;
      if (ant.stateTimer <= 0 || dist(ant.x, ant.y, ant.targetX, ant.targetY) < 5.0) {
        ant.task = 'patrolling';
        ant.stateTimer = 6;
        ant.logMessage = 'Threat cleared; resuming entrance perimeter patrol.';
      }
    } else if (ant.task === 'patrolling') {
      if (ant.stateTimer <= 0 || dist(ant.x, ant.y, ant.targetX, ant.targetY) < 5.5) {
        // Patrol between real colony hubs so BFS flow fields guide soldiers smoothly!
        const cxMid = this.findNearestEntranceX(ant.x);
        const hubs = [
          { x: cxMid, y: this.getSurfaceY(cxMid) - 0.75 },
          { x: this.chambers[0].x, y: this.chambers[0].y },
          { x: this.chambers[1].x, y: this.chambers[1].y },
          { x: this.chambers[2].x, y: this.chambers[2].y },
        ];
        const pick = hubs[Math.floor(this.rng() * hubs.length)];
        ant.targetX = pick.x + (this.rng() - 0.5) * 4;
        ant.targetY = pick.y + (this.rng() - 0.5) * 2.5;
        ant.stateTimer = 7 + this.rng() * 9;
        ant.logMessage = 'Patrolling upper gallery shafts and defending nest perimeter.';
      }
    } else if (ant.task === 'digging') {
      if (ant.stateTimer <= 0) {
        this.assignWorkerTask(ant);
      }
    }

    // Deposit subtle home pheromone for nest navigation
    this.depositPheromone(ant.x, ant.y, 'home', 0.14 * dt * 6);

    const stepDist = baseSpeed * dt;
    const antSurfY = this.getSurfaceY(ant.x);
    const targetSurfY = this.getSurfaceY(ant.targetX);
    const targetOnSurface = ant.targetY <= targetSurfY + 1.8;
    const onSurface = ant.y <= antSurfY + 0.35;

    if (onSurface) {
      // Surface ants stay cleanly within the upper soil strip Z-bounds
      ant.vz += (this.rng() - 0.5) * 0.4 * dt;
      ant.vz *= Math.exp(-3.0 * dt);
      ant.z = clamp(ant.z + ant.vz * dt, -0.34, 0.34);

      let goalX = ant.targetX;
      let wantsToEnterTunnel = false;

      if (!targetOnSurface) {
        goalX = this.findNearestEntranceX(ant.x);
        wantsToEnterTunnel = true;
      }

      if (wantsToEnterTunnel && Math.abs(ant.x - goalX) < 3.0 && this.isOverTunnelMouth(ant.x)) {
        const downAngle = Math.atan2(1.0, clamp(goalX - ant.x, -1, 1) * 0.5);
        ant.angle = this.turnToward(ant.angle, downAngle, 5.5 * dt);
        const ny = ant.y + stepDist;
        const nx = ant.x + clamp(goalX - ant.x, -stepDist * 0.5, stepDist * 0.5);
        if (this.isAir(nx, ny)) {
          const movedDist = Math.hypot(nx - ant.x, ny - ant.y);
          ant.vx = (nx - ant.x) / Math.max(dt, 0.001);
          ant.vy = (ny - ant.y) / Math.max(dt, 0.001);
          ant.x = nx;
          ant.y = ny;
          ant.legPhase += movedDist * 3.1;
          ant.speedNorm = 1.0;
          this.updateSmoothRenderFlip(ant, dt);
          return;
        }
      }

      const dx = goalX - ant.x;
      if (Math.abs(dx) < 2.2 && targetOnSurface) {
        if (ant.task === 'foraging') {
          const sx = clamp(ant.x + (this.rng() - 0.5) * 46, 12, GRID_W - 12);
          ant.targetX = sx;
          ant.targetY = this.getSurfaceY(sx) - 0.45;
        } else {
          this.assignWorkerTask(ant);
        }
        ant.vx = 0;
        ant.vy = 0;
        ant.speedNorm = 0.12;
      } else {
        const dir = dx >= 0 ? 1 : -1;
        const nx = clamp(ant.x + dir * stepDist, 5, GRID_W - 6);
        // Feet sit firmly ON the topsoil surface (never hovering in sky!)
        const ny = this.getSurfaceY(nx) - 0.45;
        const slopeAngle = Math.atan2(ny - ant.y, nx - ant.x);
        ant.angle = this.turnToward(ant.angle, slopeAngle, 5.8 * dt);
        const movedDist = Math.hypot(nx - ant.x, ny - ant.y);
        ant.vx = (nx - ant.x) / Math.max(dt, 0.001);
        ant.vy = (ny - ant.y) / Math.max(dt, 0.001);
        ant.x = nx;
        ant.y = ny;
        ant.legPhase += movedDist * 3.1;
        ant.speedNorm = 1.0;
      }
      this.updateSmoothRenderFlip(ant, dt);
      return;
    }

    // --- FLOOR-HUGGING GRAVITY & BACK-WALL CLINGING (ZERO MID-AIR LEVITATION!) ---
    const soilDist = this.nearestSoilDist(ant.x, ant.y);
    const floorY = this.findFloorY(ant.x, ant.y);
    const heightAboveFloor = Math.max(0, floorY - ant.y);

    if (soilDist > 1.35) {
      // Stepping off floor/wall into open chamber -> smoothly plant onto recessed back earthen wall!
      // (-0.58 maps to z = -1.25, legs directly on backWallMesh at z = -1.35)
      ant.z += (-0.58 - ant.z) * Math.min(1, dt * 16.0);
      ant.vz = 0;
    } else {
      // Feet on solid earthen floor/wall/ceiling -> smoothly roam across the 3D tunnel shelf
      ant.vz += (this.rng() - 0.5) * 0.36 * dt;
      ant.vz *= Math.exp(-3.2 * dt);
      ant.z += ant.vz * dt;
      if (ant.z > 0.32) {
        ant.z = 0.32;
        ant.vz = -Math.abs(ant.vz) * 0.5;
      } else if (ant.z < -0.46) {
        ant.z = -0.46;
        ant.vz = Math.abs(ant.vz) * 0.5;
      }
    }

    // --- CONTINUOUS 3-WHISKER + BOUNDED TURN-RATE UNDERGROUND LOCOMOTION ---
    // 1. Pick continuous BFS flow field for destination
    let flowField: Int16Array | null = null;
    if (targetOnSurface || ant.task === 'carrying_soil') {
      flowField = this.distToSurface;
    } else if (ant.task === 'returning_food') {
      flowField =
        ant.carrying === 'leaf' && spec.hasFungusGarden ? this.distToFungus : this.distToGranary;
    } else if (ant.task === 'tending_brood' || ant.task === 'carrying_brood') {
      const qc = this.chambers[0];
      if (ant.task === 'tending_brood' && dist(ant.targetX, ant.targetY, qc.x, qc.y) < 15) {
        flowField = this.distToQueen;
      } else {
        flowField = this.distToNursery;
      }
    } else if (ant.task === 'tending_fungus') {
      flowField = this.distToFungus;
    } else if (ant.task === 'patrolling') {
      const dQ = dist(ant.targetX, ant.targetY, this.chambers[0].x, this.chambers[0].y);
      const dN = dist(ant.targetX, ant.targetY, this.chambers[1].x, this.chambers[1].y);
      const dG = dist(ant.targetX, ant.targetY, this.chambers[2].x, this.chambers[2].y);
      if (dQ <= dN && dQ <= dG && dQ < 12) flowField = this.distToQueen;
      else if (dN <= dG && dN < 12) flowField = this.distToNursery;
      else if (dG < 12) flowField = this.distToGranary;
      else flowField = this.distToSurface;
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

    // Subtle antenna pheromone chemotaxis for foragers
    if (ant.task === 'foraging' && !hasFlowDirection) {
      const pL = this.samplePheromone(
        ant.x + Math.cos(ant.angle - 0.55) * 2.4,
        ant.y + Math.sin(ant.angle - 0.55) * 2.4,
        'food'
      );
      const pR = this.samplePheromone(
        ant.x + Math.cos(ant.angle + 0.55) * 2.4,
        ant.y + Math.sin(ant.angle + 0.55) * 2.4,
        'food'
      );
      if (pL + pR > 0.06) {
        desiredAngle += clamp((pR - pL) * 1.1, -0.4, 0.4);
      }
    }

    // Strong natural floor-hugging gravity bias: when walking horizontally across an open chamber
    // above the floor (and not intentionally climbing steeply upward toward an upper tunnel),
    // pull trajectory down onto the earthen floor so ants walk on dirt rather than mid-air!
    const climbingSteeply = Math.sin(desiredAngle) < -0.58;
    if (!climbingSteeply && heightAboveFloor > 1.25 && heightAboveFloor < 18) {
      const pull = clamp((heightAboveFloor - 1.0) * 0.45, 0.28, 1.4);
      const gx = Math.cos(desiredAngle);
      const gy = Math.sin(desiredAngle) + pull;
      desiredAngle = Math.atan2(gy, gx);
    }

    // 2. Continuous 3-whisker obstacle sensing (Left -38°, Center 0°, Right +38°)
    const sampleWall = (a: number, dProbe: number): number => {
      const px = ant.x + Math.cos(a) * dProbe;
      const py = ant.y + Math.sin(a) * dProbe;
      if (px < 4 || px >= GRID_W - 4 || py < 4 || py >= GRID_H - 4) return 1;
      const surf = this.getSurfaceY(px);
      if (!targetOnSurface && py < surf - 0.15) return 1;
      if (py < surf - 0.55) return 1;
      return this.sampleSoilSmooth(px, py);
    };

    const wCenter = Math.max(sampleWall(ant.angle, 0.85), sampleWall(ant.angle, 1.65));
    const wLeft = Math.max(sampleWall(ant.angle - 0.65, 1.0), sampleWall(ant.angle - 0.65, 1.75));
    const wRight = Math.max(sampleWall(ant.angle + 0.65, 1.0), sampleWall(ant.angle + 0.65, 1.75));

    // Bounded biological turn rate (max ~4.8 rad/s -> NEVER snaps or jitters!)
    const maxTurn = 4.8 * dt;

    if (wCenter > 0.42) {
      // Approaching solid wall ahead: smoothly arc away toward the clearer side (or committed slide dir)
      let turnDir = ant.wallSlideDir;
      if (Math.abs(wLeft - wRight) > 0.14) {
        turnDir = wLeft < wRight ? -1 : 1;
        ant.wallSlideDir = turnDir;
      }
      ant.angle = this.normalizeAngle(ant.angle + turnDir * maxTurn * 1.25);
    } else {
      // Path ahead is open! Smoothly steer toward desiredAngle plus gentle side-whisker centering
      const centerBias = (wLeft - wRight) * 0.55;
      const goalSteer = desiredAngle + centerBias;
      ant.angle = this.turnToward(ant.angle, goalSteer, maxTurn);
    }

    // 3. Advance smoothly strictly along ant.angle!
    const nx = ant.x + Math.cos(ant.angle) * stepDist;
    let ny = ant.y + Math.sin(ant.angle) * stepDist;
    let movedForward = false;

    if (
      nx >= 4 &&
      nx < GRID_W - 4 &&
      ny >= 4 &&
      ny < GRID_H - 4 &&
      this.isAir(nx, ny)
    ) {
      const localSurf = this.getSurfaceY(nx);
      if (ny >= localSurf - 0.55 && (targetOnSurface || ny >= localSurf - 0.15)) {
        if (ny < localSurf - 0.35 && targetOnSurface) {
          ny = localSurf - 0.45;
        }
        const movedDist = Math.hypot(nx - ant.x, ny - ant.y);
        ant.vx = (nx - ant.x) / Math.max(dt, 0.001);
        ant.vy = (ny - ant.y) / Math.max(dt, 0.001);
        ant.x = nx;
        ant.y = ny;
        ant.legPhase += movedDist * 3.1;
        ant.speedNorm = clamp(movedDist / Math.max(stepDist, 0.001), 0.3, 1.0);
        movedForward = true;
      }
    }

    if (!movedForward) {
      // Gently decelerate and keep smoothly turning along committed wallSlideDir (no teleporting!)
      ant.vx = 0;
      ant.vy = 0;
      ant.speedNorm = 0.15;
      ant.angle = this.normalizeAngle(ant.angle + ant.wallSlideDir * maxTurn * 1.35);
    }

    // 4. Excavation bite when digging against a wall face
    if (
      ant.task === 'digging' &&
      ant.y > SURFACE_BASE_Y + 5 &&
      (wCenter > 0.42 || !movedForward || dist(ant.x, ant.y, ant.targetX, ant.targetY) < 4.5)
    ) {
      ant.mandibleOpen = 0.85;
      const digProb = 0.48 * (spec.digSpeed / sub.hardness) * dt * 8;
      if (this.rng() < digProb) {
        const digX = ant.x + Math.cos(desiredAngle) * 2.2;
        const digY = ant.y + Math.sin(desiredAngle) * 2.2;
        const removed = this.carveSmoothOval(digX, digY, 2.75, 2.55, false);
        if (removed > 0) {
          this.navDirty = true;
          ant.carrying = 'soil';
          ant.task = 'carrying_soil';
          ant.targetX = this.findNearestEntranceX(ant.x);
          ant.targetY = this.getSurfaceY(ant.targetX) - 0.75;
          ant.logMessage = `Hauling excavated ${sub.name.toLowerCase()} grains to surface crater.`;
        } else {
          // Solid pebble -> pick a fresh excavation vector
          const altChamber = this.chambers[Math.floor(this.rng() * this.chambers.length)];
          ant.targetX = clamp(altChamber.x + (this.rng() - 0.5) * 30, 14, GRID_W - 14);
          ant.targetY = clamp(altChamber.y + (this.rng() - 0.3) * 20, SURFACE_BASE_Y + 10, GRID_H - 12);
        }
      }
    }

    // 5. Anti-stall safeguard: if an ant fails to progress 2.2 cells in 1.4s, recover cleanly
    ant.stuckTimer += dt;
    if (ant.stuckTimer >= 1.4) {
      const progressed = dist(ant.x, ant.y, ant.anchorX, ant.anchorY);
      ant.anchorX = ant.x;
      ant.anchorY = ant.y;
      ant.stuckTimer = 0;

      if (progressed < 2.2) {
        ant.wallSlideDir *= -1;
        if (ant.task === 'digging' && ant.y > SURFACE_BASE_Y + 6) {
          const digX = ant.x + Math.cos(desiredAngle) * 2.1;
          const digY = ant.y + Math.sin(desiredAngle) * 2.1;
          const removed = this.carveSmoothOval(digX, digY, 2.7, 2.5, false);
          if (removed > 0) {
            this.navDirty = true;
            ant.carrying = 'soil';
            ant.task = 'carrying_soil';
            ant.targetX = this.findNearestEntranceX(ant.x);
            ant.targetY = this.getSurfaceY(ant.targetX) - 0.75;
          } else {
            this.assignWorkerTask(ant);
          }
        } else if (ant.task === 'carrying_soil') {
          // Open a tiny clearance around a tight pocket so excavator never traps itself
          this.carveSmoothOval(ant.x, ant.y, 2.6, 2.4, true);
          this.navDirty = true;
        } else if (ant.caste === 'minor' && ant.carrying === 'none') {
          this.assignWorkerTask(ant);
        } else if (ant.caste === 'major') {
          ant.stateTimer = 0;
        }
      }
    }

    this.updateSmoothRenderFlip(ant, dt);
  }

  private normalizeAngle(a: number): number {
    let r = ((a + Math.PI) % (Math.PI * 2)) - Math.PI;
    if (r < -Math.PI) r += Math.PI * 2;
    return r;
  }

  /** Smoothly rotate current angle toward target with strict maxDelta (rad) cap */
  private turnToward(current: number, target: number, maxDelta: number): number {
    let diff = ((target - current + Math.PI) % (Math.PI * 2)) - Math.PI;
    if (diff < -Math.PI) diff += Math.PI * 2;
    const step = clamp(diff, -maxDelta, maxDelta);
    return this.normalizeAngle(current + step);
  }

  /** Bilinear continuous soil density query for smooth whisker feelers */
  private sampleSoilSmooth(gx: number, gy: number): number {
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

  /** Smooth hysteresis roll interpolation so vertical-climbing ants NEVER snap-flip 180°! */
  private updateSmoothRenderFlip(ant: AntEntity, dt: number): void {
    const cosA = Math.cos(ant.angle);
    const targetFlip = cosA < -0.25 ? -1 : cosA > 0.25 ? 1 : ant.renderFlip >= 0 ? 1 : -1;
    ant.renderFlip += (targetFlip - ant.renderFlip) * Math.min(1, dt * 6.5);
  }

  public getSurfaceY(gx: number): number {
    const clamped = clamp(gx, 0, GRID_W - 1.001);
    const i0 = Math.floor(clamped);
    const i1 = Math.min(GRID_W - 1, i0 + 1);
    const frac = clamped - i0;
    return this.surfaceY[i0] * (1 - frac) + this.surfaceY[i1] * frac;
  }

  /** Returns BFS steps to nearest surface entrance (-1 if unreachable/solid). */
  public getSurfaceDistance(gx: number, gy: number): number {
    const ix = clamp(Math.floor(gx), 0, GRID_W - 1);
    const iy = clamp(Math.floor(gy), 0, GRID_H - 1);
    return this.distToSurface[iy * GRID_W + ix];
  }

  private isOverTunnelMouth(gx: number): boolean {
    const ix = clamp(Math.round(gx), 3, GRID_W - 4);
    const sy = Math.floor(this.surfaceY[ix]);
    return !this.isSoil(ix, sy + 1) && !this.isSoil(ix, sy + 3);
  }

  private findNearestEntranceX(gx: number): number {
    if (this.surfaceEntrances.length === 0) return Math.round(GRID_W * 0.5);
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
    this.navImmediate = false;
    this.navRebuildCooldown = 0.25;

    const entrances: number[] = [];
    let inMouth = false;
    let mouthStart = 0;
    for (let x = 4; x < GRID_W - 4; x++) {
      const open = this.isOverTunnelMouth(x);
      if (open && !inMouth) {
        inMouth = true;
        mouthStart = x;
      } else if (!open && inMouth) {
        inMouth = false;
        entrances.push(Math.round((mouthStart + x - 1) * 0.5));
      }
    }
    if (inMouth) entrances.push(Math.round((mouthStart + GRID_W - 5) * 0.5));
    this.surfaceEntrances = entrances.length > 0 ? entrances : [Math.round(GRID_W * 0.5)];

    const surfaceSeeds: Array<[number, number]> = this.surfaceEntrances.map((ex) => [
      ex,
      Math.max(4, Math.floor(this.surfaceY[ex]) - 1),
    ]);
    this.computeBfsField(surfaceSeeds, this.distToSurface);

    const queen = this.chambers[0];
    const nursery = this.chambers[1] || queen;
    const granary = this.chambers[2] || queen;
    const fungus = this.chambers.find((c) => c.kind === 'fungus') || this.chambers[3] || queen;

    // Seed chamber BFS hubs right along chamber floors (never mid-air center!)
    if (queen) {
      const qy = Math.round(this.findFloorY(queen.x, queen.y) - 1.5);
      this.computeBfsField([[Math.round(queen.x), qy]], this.distToQueen);
    }
    if (nursery) {
      const ny = Math.round(this.findFloorY(nursery.x, nursery.y) - 1.5);
      this.computeBfsField([[Math.round(nursery.x), ny]], this.distToNursery);
    }
    if (granary) {
      const gy = Math.round(this.findFloorY(granary.x, granary.y) - 1.5);
      this.computeBfsField([[Math.round(granary.x), gy]], this.distToGranary);
    }
    if (fungus) {
      const fy = Math.round(this.findFloorY(fungus.x, fungus.y) - 1.5);
      this.computeBfsField([[Math.round(fungus.x), fy]], this.distToFungus);
    }
  }

  private computeBfsField(seeds: Array<[number, number]>, out: Int16Array): void {
    out.fill(-1);
    let head = 0;
    let tail = 0;

    for (const [sx, sy] of seeds) {
      const cx = clamp(sx, 3, GRID_W - 4);
      const cy = clamp(sy, 4, GRID_H - 4);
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
        if (nx < 3 || nx >= GRID_W - 3 || ny < 4 || ny >= GRID_H - 3) continue;

        if (this.soil[next] >= 0.5) continue;
        if (ny < Math.floor(this.surfaceY[nx]) - 1) continue;

        out[next] = currDist + 1;
        this.bfsQueue[tail++] = next;
      }
    }
  }

  /**
   * Computes a smooth continuous weighted-gradient direction from the BFS distance field
   * (instead of snapping to a single discrete integer neighbor cell).
   */
  private sampleFlowAngle(gx: number, gy: number, field: Int16Array): number | null {
    const ix = clamp(Math.floor(gx), 3, GRID_W - 4);
    const iy = clamp(Math.floor(gy), 4, GRID_H - 4);
    const currDist = field[iy * GRID_W + ix];
    if (currDist <= 0) return null;

    let sumX = 0;
    let sumY = 0;

    for (let dy = -3; dy <= 3; dy++) {
      for (let dx = -3; dx <= 3; dx++) {
        if (dx === 0 && dy === 0) continue;
        const nx = ix + dx;
        const ny = iy + dy;
        if (nx < 3 || nx >= GRID_W - 3 || ny < 4 || ny >= GRID_H - 3) continue;
        const nd = field[ny * GRID_W + nx];
        if (nd >= 0 && nd < currDist) {
          const drop = currDist - nd;
          const invD2 = 1 / (dx * dx + dy * dy);
          const weight = drop * invD2;
          sumX += dx * weight;
          sumY += dy * weight;
        }
      }
    }

    if (sumX * sumX + sumY * sumY < 1e-6) return null;
    return Math.atan2(sumY, sumX);
  }

  private depositPheromone(
    gx: number,
    gy: number,
    type: 'food' | 'home' | 'alarm' | 'brood',
    amount: number
  ): void {
    const ix = clamp(Math.floor(gx), 0, GRID_W - 1);
    const iy = clamp(Math.floor(gy), 0, GRID_H - 1);
    const arr =
      type === 'food'
        ? this.foodPheromone
        : type === 'home'
          ? this.homePheromone
          : type === 'alarm'
            ? this.alarmPheromone
            : this.broodPheromone;
    const idx = iy * GRID_W + ix;
    arr[idx] = Math.min(1, arr[idx] + amount);
  }

  private samplePheromone(
    gx: number,
    gy: number,
    type: 'food' | 'home' | 'alarm' | 'brood'
  ): number {
    const ix = clamp(Math.floor(gx), 0, GRID_W - 1);
    const iy = clamp(Math.floor(gy), 0, GRID_H - 1);
    const arr =
      type === 'food'
        ? this.foodPheromone
        : type === 'home'
          ? this.homePheromone
          : type === 'alarm'
            ? this.alarmPheromone
            : this.broodPheromone;
    return arr[iy * GRID_W + ix];
  }

  public getSnapshot(): ColonySnapshot {
    let minorCount = 0;
    let majorCount = 0;
    let callowCount = 0;
    const roleCounts: Record<AntRole, number> = {
      queen: 0,
      forager: 0,
      excavator: 0,
      nurse: 0,
      soldier: 0,
    };

    for (const ant of this.ants) {
      roleCounts[ant.role]++;
      if (ant.caste === 'minor') minorCount++;
      else if (ant.caste === 'major') majorCount++;
      if (ant.sclerotization < 0.8) callowCount++;
    }

    let eggCount = 0;
    let larvaCount = 0;
    let pupaCount = 0;
    let minHours = 72;
    for (const b of this.brood) {
      if (b.stage === 'egg') eggCount++;
      else if (b.stage === 'larva') larvaCount++;
      else pupaCount++;
      const rem =
        b.stage === 'pupa'
          ? (1 - b.progress) * 24
          : b.stage === 'larva'
            ? 24 + (1 - b.progress) * 32
            : 56 + (1 - b.progress) * 20;
      if (rem < minHours) minHours = rem;
    }

    const selectedAnt =
      this.ants.find((a) => a.id === this.selectedAntId) || this.ants[1] || this.ants[0] || null;

    const healthStatus: ColonySnapshot['healthStatus'] =
      this.alarmLevel > 0.25
        ? 'Alert'
        : this.moisturePct < 38
          ? 'Thirsty'
          : this.nectarPct < 25
            ? 'Hungry'
            : 'Thriving';

    const hour = Math.floor(this.timeOfDayHours) % 24;
    const minute = Math.floor((this.timeOfDayHours % 1) * 60);

    return {
      colonyName: this.colonyName,
      speciesId: this.speciesId,
      substrateId: this.substrateId,
      focus: this.focus,
      population: this.ants.length + this.brood.length,
      adultCount: this.ants.length,
      minorCount,
      majorCount,
      callowCount,
      broodCount: this.brood.length,
      eggCount,
      larvaCount,
      pupaCount,
      growthPerWeek: this.growthPerWeek,
      queenVitality: Math.round(this.queenVitality),
      nextEclosionHours: Math.max(2, Math.round(minHours)),
      nectarPct: Math.round(this.nectarPct),
      nectarMg: Math.round(this.nectarPct * 3.7),
      seedsPct: Math.round(this.seedsPct),
      seedsMg: Math.round(this.seedsPct * 2.7),
      proteinPct: Math.round(this.proteinPct),
      proteinMg: Math.round(this.proteinPct * 2.1),
      fungusBiomassPct: Math.round(this.fungusBiomassPct),
      moisturePct: Math.round(this.moisturePct),
      temperatureC: this.temperatureC,
      excavatedCm3: Math.round(this.excavatedCells * 0.035),
      trophallaxisEvents: this.trophallaxisEvents,
      day: this.day,
      hour,
      minute,
      timeOfDayHours: this.timeOfDayHours,
      healthStatus,
      chambers: [...this.chambers],
      fieldLog: [...this.fieldLog],
      history: [...this.history],
      selectedAnt: selectedAnt ? { ...selectedAnt } : null,
      roleCounts,
    };
  }
}
