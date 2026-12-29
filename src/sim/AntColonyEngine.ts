import {
  assignWorkerTask,
  BehaviorContext,
  checkTrophallaxisEncounters,
  createAnt,
  stepAntBehavior,
} from './AntBehavior';
import { LocomotionContext, stepAntLocomotion } from './AntLocomotion';
import { BroodSystem } from './BroodSystem';
import { GRID_H, GRID_W, SPECIES_MAP, SUBSTRATE_MAP, SURFACE_BASE_Y } from './config';
import { FieldSystem } from './FieldSystem';
import { clamp, dist } from './math';
import { NavFlowFields } from './NavFlowFields';
import { createDefaultSeed, createMulberry32, RngFn } from './prng';
import { SpatialHash } from './SpatialHash';
import { Pebble, TerrainGrid } from './TerrainGrid';
import {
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
  HeatingPadMode,
  SoilParticle,
  SpeciesId,
  SubstrateId,
  TelemetryPoint,
  WasteItem,
} from './types';

export class AntColonyEngine {
  public colonyName: string;
  public speciesId: SpeciesId;
  public substrateId: SubstrateId;
  public focus: ColonyFocus = 'balanced';
  public heatingPad: HeatingPadMode = 'off';

  public readonly width = GRID_W;
  public readonly height = GRID_H;
  public seed: number;
  private rng: RngFn;

  public readonly terrain = new TerrainGrid();
  public readonly fields = new FieldSystem();
  public readonly nav = new NavFlowFields();
  public readonly broodSystem = new BroodSystem();
  public readonly spatialHash = new SpatialHash();

  public ants: AntEntity[] = [];
  public foodDrops: FoodDrop[] = [];
  public wasteItems: WasteItem[] = [];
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
  public leafMulchStock = 0;
  public moisturePct = 68;
  public temperatureC = 23.4;
  public queenVitality = 98;
  public growthPerWeek = 16;
  public trophallaxisEvents = 14;
  public alarmLevel = 0;

  // Circadian biological clock
  public day = 14;
  public timeOfDayHours = 10.25; // 0..24
  public elapsedSimSeconds = 0;

  private nextAntId = 101;
  private nextFoodId = 1;
  private nextWasteId = 1;
  private nextLogId = 1;
  private deathLogCooldown = 0;
  private fieldTickTimer = 0;
  private collapseTickTimer = 0;
  private historyTimer = 0;
  private excavatedChamberCounter = 0;

  // Direct field & dirty-flag delegates preserving the exact public API for scene/UI consumers
  public get soil(): Float32Array {
    return this.terrain.soil;
  }
  public get rockMask(): Uint8Array {
    return this.terrain.rockMask;
  }
  public get pebbles(): Pebble[] {
    return this.terrain.pebbles;
  }
  public get surfaceY(): Float32Array {
    return this.terrain.surfaceY;
  }
  public get moisture(): Float32Array {
    return this.fields.moisture;
  }
  public get foodPheromone(): Float32Array {
    return this.fields.foodPheromone;
  }
  public get homePheromone(): Float32Array {
    return this.fields.homePheromone;
  }
  public get alarmPheromone(): Float32Array {
    return this.fields.alarmPheromone;
  }
  public get broodPheromone(): Float32Array {
    return this.fields.broodPheromone;
  }
  public get soilDirty(): boolean {
    return this.terrain.soilDirty;
  }
  public set soilDirty(v: boolean) {
    this.terrain.soilDirty = v;
  }
  public get surfaceDirty(): boolean {
    return this.terrain.surfaceDirty;
  }
  public set surfaceDirty(v: boolean) {
    this.terrain.surfaceDirty = v;
  }
  public get moistureDirty(): boolean {
    return this.fields.moistureDirty;
  }
  public set moistureDirty(v: boolean) {
    this.fields.moistureDirty = v;
  }
  public get terrainVersion(): number {
    return this.terrain.terrainVersion;
  }
  public get excavatedCells(): number {
    return this.terrain.excavatedCells;
  }
  public get brood(): BroodItem[] {
    return this.broodSystem.brood;
  }
  public set brood(items: BroodItem[]) {
    this.broodSystem.brood = items;
  }

  constructor(config: ColonyConfig, demoMode = true, seed?: number) {
    this.colonyName = config.colonyName || 'Oakwood Formicarium';
    this.speciesId = config.speciesId;
    this.substrateId = config.substrateId;
    this.seed = (seed ?? createDefaultSeed()) >>> 0;
    this.rng = createMulberry32(this.seed);
    this.reset(config, demoMode, this.seed);
  }

  public reset(config: ColonyConfig, demoMode = true, seed?: number): void {
    this.colonyName = config.colonyName || 'Oakwood Formicarium';
    this.speciesId = config.speciesId;
    this.substrateId = config.substrateId;
    this.focus = 'balanced';
    this.heatingPad = 'off';
    if (seed !== undefined) this.seed = seed >>> 0;
    this.rng = createMulberry32(this.seed);

    const sub = SUBSTRATE_MAP[this.substrateId];
    this.moisturePct = sub.baseMoisture;
    this.nectarPct = demoMode ? 84 : 74;
    this.seedsPct = demoMode ? 68 : 60;
    this.proteinPct = demoMode ? 58 : 54;
    this.fungusBiomassPct = demoMode ? 78 : 62;
    this.leafMulchStock = demoMode && this.speciesId === 'atta_cephalotes' ? 6 : 0;
    this.temperatureC = 23.4;
    this.queenVitality = 98;
    this.day = demoMode ? 14 : 1;
    this.timeOfDayHours = demoMode ? 10.25 : 8.5;
    this.elapsedSimSeconds = 0;
    this.trophallaxisEvents = demoMode ? 18 : 0;
    this.alarmLevel = 0;

    this.ants = [];
    this.foodDrops = [];
    this.wasteItems = [];
    this.chambers = [];
    this.particles = [];
    this.fieldLog = [];
    this.history = [];
    this.nextAntId = 101;
    this.nextFoodId = 1;
    this.nextWasteId = 1;
    this.nextLogId = 1;
    this.deathLogCooldown = 0;
    this.excavatedChamberCounter = 0;
    this.fieldTickTimer = 0;
    this.collapseTickTimer = 0;
    this.historyTimer = 0;

    this.terrain.reset();
    this.fields.reset();
    this.broodSystem.reset(demoMode);
    this.nav.reset();

    this.chambers = this.terrain.generateTerrainAndNest(
      this.substrateId,
      this.speciesId,
      demoMode,
      this.rng
    );
    this.fields.initMoisture(this.terrain, this.substrateId);
    this.seedColony(demoMode);
    this.seedTelemetryHistory(demoMode);

    this.terrain.soilDirty = true;
    this.terrain.surfaceDirty = true;
    this.terrain.terrainVersion++;
    this.fields.moistureDirty = true;
    this.nav.rebuild(this.terrain, this.chambers);
    this.spatialHash.rebuild(this.ants);
  }

  private createBehaviorContext(deadAntIds?: Set<number>): BehaviorContext {
    const queen = this.ants.find((a) => a.caste === 'queen');
    return {
      speciesId: this.speciesId,
      focus: this.focus,
      chambers: this.chambers,
      foodDrops: this.foodDrops,
      brood: this.broodSystem.brood,
      wasteItems: this.wasteItems,
      terrain: this.terrain,
      fields: this.fields,
      nav: this.nav,
      nectarPct: this.nectarPct,
      seedsPct: this.seedsPct,
      fungusBiomassPct: this.fungusBiomassPct,
      queenCrop: queen ? queen.crop : 0.8,
      timeOfDayHours: this.timeOfDayHours,
      temperatureC: this.temperatureC,
      leafMulchStock: this.leafMulchStock,
      rng: this.rng,
      onDeliverFood: (kind) => this.creditDeliveredFood(kind),
      onMulchLeaf: (amount) => {
        const used = Math.min(this.leafMulchStock, amount);
        if (used > 0) {
          this.leafMulchStock -= used;
          this.fungusBiomassPct = clamp(this.fungusBiomassPct + used * 1.15, 0, 100);
          this.nectarPct = clamp(this.nectarPct + used * 0.45, 0, 100);
        }
      },
      onDepositSoilMound: (entX) => this.terrain.depositSoilOnMound(entX, this.rng),
      onAntDied: (ant) => {
        deadAntIds?.add(ant.id);
        this.handleAntDeath(ant);
      },
    };
  }

  private handleAntDeath(ant: AntEntity): void {
    // Release any carried brood or waste so another worker can recover it
    for (const b of this.broodSystem.brood) {
      if (b.carriedByAntId === ant.id) {
        b.carriedByAntId = null;
      }
    }
    for (const w of this.wasteItems) {
      if (w.carriedByAntId === ant.id) {
        w.carriedByAntId = null;
      }
    }

    if (this.wasteItems.length < 40) {
      const floorY =
        ant.y <= this.terrain.getSurfaceY(ant.x) + 0.5
          ? this.terrain.getSurfaceY(ant.x) - 0.45
          : this.terrain.findFloorY(ant.x, ant.y) - 0.5;
      this.wasteItems.push({
        id: this.nextWasteId++,
        kind: 'corpse',
        x: ant.x,
        y: floorY,
        z: ant.z,
        carriedByAntId: null,
        inCompost: false,
        decay: 0,
      });
    }

    if (this.deathLogCooldown <= 0) {
      const compost = this.chambers.find((c) => c.kind === 'compost');
      this.addLog(
        compost
          ? `Worker #${ant.id} perished; undertakers initiating necrophoresis to ${compost.name}.`
          : `Worker #${ant.id} perished; undertakers clearing remains to surface perimeter.`,
        'social'
      );
      this.deathLogCooldown = 25;
    }
  }

  private createLocomotionContext(behaviorCtx: BehaviorContext): LocomotionContext {
    return {
      speciesId: this.speciesId,
      substrateId: this.substrateId,
      chambers: this.chambers,
      terrain: this.terrain,
      fields: this.fields,
      nav: this.nav,
      spatialHash: this.spatialHash,
      rng: this.rng,
      onAssignWorkerTask: (ant) => assignWorkerTask(ant, behaviorCtx),
    };
  }

  private creditDeliveredFood(kind: FoodKind): void {
    if (kind === 'honeydew') this.nectarPct = clamp(this.nectarPct + 1.25, 0, 100);
    else if (kind === 'seed') this.seedsPct = clamp(this.seedsPct + 1.15, 0, 100);
    else if (kind === 'protein') this.proteinPct = clamp(this.proteinPct + 1.3, 0, 100);
    else if (kind === 'leaf') {
      if (SPECIES_MAP[this.speciesId].hasFungusGarden) {
        // Multi-stage leaf mulching: raw leaf stock is processed into mycelium by fungus gardeners
        this.leafMulchStock = clamp(this.leafMulchStock + 2.5, 0, 30);
        this.fungusBiomassPct = clamp(this.fungusBiomassPct + 0.5, 0, 100);
      } else {
        this.fungusBiomassPct = clamp(this.fungusBiomassPct + 1.1, 0, 100);
        this.nectarPct = clamp(this.nectarPct + 0.5, 0, 100);
      }
    }
  }

  private seedColony(demoMode: boolean): void {
    const [queenChamber, nurseryChamber, granaryChamber, deepChamber] = this.chambers;
    const spec = SPECIES_MAP[this.speciesId];
    const behaviorCtx = this.createBehaviorContext();

    // 1. Spawn Royal Queen on the Royal Chamber floor
    const queenFloorY = this.terrain.findFloorY(queenChamber.x, queenChamber.y);
    const queen = createAnt(
      this.nextAntId++,
      'queen',
      'queen',
      queenChamber.x,
      queenFloorY - 1.45,
      this.rng
    );
    queen.task = 'laying_eggs';
    queen.crop = 0.88;
    queen.logMessage = 'Resting on royal chamber floor; attended by nurse retinue.';
    this.ants.push(queen);

    // 2. Spawn Workers & Polymorphic Soldiers
    const initialWorkers = demoMode ? 88 : 30;
    const majorCount = Math.max(3, Math.round(initialWorkers * spec.majorRatio));
    const minorCount = initialWorkers - majorCount;

    for (let i = 0; i < minorCount; i++) {
      const pos = this.terrain.randomGroundedPoint(this.rng);
      const roleRoll = i % 10;
      const role: AntRole = roleRoll < 4 ? 'forager' : roleRoll < 7 ? 'excavator' : 'nurse';
      const ant = createAnt(this.nextAntId++, 'minor', role, pos.x, pos.y, this.rng);
      if (i < 4) {
        const nx = nurseryChamber.x + (this.rng() - 0.5) * 10;
        ant.x = nx;
        ant.y = this.terrain.findFloorY(nx, nurseryChamber.y) - 0.95;
        ant.sclerotization = 0.28 + this.rng() * 0.25;
        ant.ageHours = 1 + this.rng() * 3;
        ant.role = 'nurse';
      }
      assignWorkerTask(ant, behaviorCtx);
      this.ants.push(ant);
    }

    for (let i = 0; i < majorCount; i++) {
      const nearEntrance = i % 2 === 0;
      const rawPos = nearEntrance
        ? { x: Math.round(GRID_W * 0.5) + (this.rng() - 0.5) * 3, y: 34 + this.rng() * 10 }
        : this.terrain.randomGroundedPoint(this.rng);
      const pos = this.terrain.isAir(rawPos.x, rawPos.y)
        ? rawPos
        : this.terrain.randomGroundedPoint(this.rng);
      const ant = createAnt(this.nextAntId++, 'major', 'soldier', pos.x, pos.y, this.rng);
      ant.task = 'patrolling';
      ant.logMessage = 'Guarding upper entrance shaft with mandibles primed.';
      this.ants.push(ant);
    }

    const defaultWorker =
      this.ants.find((a) => a.caste === 'minor' && a.task === 'foraging') || this.ants[1];
    if (defaultWorker) {
      defaultWorker.logMessage = 'Tracking amber foraging trail toward surface honeydew droplets.';
      this.selectedAntId = defaultWorker.id;
    }

    // 3. Seed Brood cluster in Nursery
    this.broodSystem.seedInitialBrood(nurseryChamber, this.terrain, demoMode, this.rng);

    // 4. Seed surface food drops & initial pheromone trails
    const [f1x, f2x, f3x] = [52, 126, 158];
    this.foodDrops.push(
      {
        id: this.nextFoodId++,
        x: f1x,
        y: this.terrain.surfaceY[f1x] - 0.45,
        z: (this.rng() - 0.5) * 0.35,
        amount: 30,
        maxAmount: 30,
        kind: 'honeydew',
      },
      {
        id: this.nextFoodId++,
        x: f2x,
        y: this.terrain.surfaceY[f2x] - 0.45,
        z: (this.rng() - 0.5) * 0.35,
        amount: 26,
        maxAmount: 26,
        kind: spec.hasFungusGarden ? 'leaf' : 'seed',
      },
      {
        id: this.nextFoodId++,
        x: f3x,
        y: this.terrain.surfaceY[f3x] - 0.45,
        z: (this.rng() - 0.5) * 0.35,
        amount: 22,
        maxAmount: 22,
        kind: spec.hasFungusGarden ? 'leaf' : 'protein',
      }
    );

    const entX = Math.round(GRID_W * 0.5);
    const entY = this.terrain.surfaceY[entX];
    this.fields.seedPheromoneLine(entX, entY, f1x, this.terrain.surfaceY[f1x], 'food', 0.58);
    this.fields.seedPheromoneLine(entX, entY, f2x, this.terrain.surfaceY[f2x], 'food', 0.42);
    this.fields.seedPheromoneLine(entX, entY, granaryChamber.x, granaryChamber.y, 'home', 0.62);
    this.fields.seedPheromoneLine(entX, entY, queenChamber.x, queenChamber.y, 'home', 0.55);
    this.fields.seedPheromoneLine(
      nurseryChamber.x,
      nurseryChamber.y,
      nurseryChamber.x + 2,
      nurseryChamber.y,
      'brood',
      0.8
    );
    if (spec.hasFungusGarden) {
      this.fields.seedPheromoneLine(entX, entY, deepChamber.x, deepChamber.y, 'food', 0.45);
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
    const basePop = this.ants.length + this.broodSystem.brood.length;
    for (let i = points - 1; i >= 0; i--) {
      const progress = 1 - i / Math.max(1, points - 1);
      this.history.push({
        day: Math.max(1, this.day - Math.floor(i / 4)),
        hour: Math.max(0, Math.floor((this.timeOfDayHours - i * 2 + 48) % 24)),
        population: Math.round(basePop * (0.76 + progress * 0.24)),
        brood: Math.round(this.broodSystem.brood.length * (0.7 + progress * 0.3)),
        nectarPct: Math.round(
          clamp(this.nectarPct + Math.sin(i * 0.8) * 7 - (1 - progress) * 8, 25, 98)
        ),
        proteinPct: Math.round(clamp(this.proteinPct + Math.cos(i * 0.7) * 6, 20, 95)),
        moisturePct: Math.round(clamp(this.moisturePct + Math.sin(i * 0.5) * 4, 30, 92)),
        excavatedCm3: Math.round((demoMode ? 120 : 40) + progress * 48),
      });
    }
  }

  // Terrain & navigation query delegates
  public findFloorY(gx: number, gy: number): number {
    return this.terrain.findFloorY(gx, gy);
  }
  public isAir(gx: number, gy: number): boolean {
    return this.terrain.isAir(gx, gy);
  }
  public isSoil(gx: number, gy: number): boolean {
    return this.terrain.isSoil(gx, gy);
  }
  public gridYToDepthCm(gy: number): number {
    return this.terrain.gridYToDepthCm(gy);
  }
  public getSurfaceY(gx: number): number {
    return this.terrain.getSurfaceY(gx);
  }
  public getSurfaceDistance(gx: number, gy: number): number {
    return this.nav.getSurfaceDistance(gx, gy);
  }
  public getLocalTemperatureC(gx: number, gy: number): number {
    return this.fields.getLocalTemperatureC(
      gy,
      this.terrain.getSurfaceY(gx),
      this.temperatureC,
      gx,
      this.heatingPad
    );
  }
  public setHeatingPad(mode: HeatingPadMode): void {
    if (this.heatingPad === mode) return;
    this.heatingPad = mode;
    const msg =
      mode === 'off'
        ? 'Lab heating pad turned off; ambient depth gradient restored.'
        : `Lab heating pad warming ${mode} wall (+4.2°C lateral gradient for brood thermoregulation).`;
    this.addLog(msg, 'climate');
  }
  public cycleSelectedAnt(direction: 1 | -1): AntEntity | null {
    if (this.ants.length === 0) return null;
    const idx = this.ants.findIndex((a) => a.id === this.selectedAntId);
    const nextIdx =
      idx === -1 ? 0 : (idx + direction + this.ants.length) % this.ants.length;
    const next = this.ants[nextIdx];
    this.selectedAntId = next.id;
    return next;
  }

  /** Interactive Fill / Pack Soil Tool */
  public packSoilAt(gx: number, gy: number, radius = 4.6): number {
    const clampedX = clamp(gx, 6, GRID_W - 7);
    const clampedY = clamp(gy, SURFACE_BASE_Y, GRID_H - 7);
    const added = this.terrain.packSmoothOval(clampedX, clampedY, radius, radius * 0.9);
    if (added > 0) {
      this.nav.markDirty(true);
      const sub = SUBSTRATE_MAP[this.substrateId];
      const count = Math.min(18, Math.max(4, Math.floor(added * 0.35)));
      for (let i = 0; i < count; i++) {
        this.particles.push({
          x: clampedX + (this.rng() - 0.5) * radius * 1.1,
          y: clampedY + (this.rng() - 0.5) * radius * 0.9,
          z: (this.rng() - 0.5) * 0.6,
          vx: (this.rng() - 0.5) * 8,
          vy: -2 - this.rng() * 6,
          vz: (this.rng() - 0.5) * 1.8,
          life: 0,
          maxLife: 0.38 + this.rng() * 0.3,
          color: sub.strataColors[Math.floor(this.rng() * sub.strataColors.length)],
          size: 0.2 + this.rng() * 0.2,
          kind: 'soil',
        });
      }

      // Gently nudge any ants caught inside newly packed soil to nearby open air
      for (const ant of this.ants) {
        if (!this.terrain.isSoil(ant.x, ant.y)) continue;
        let escaped = false;
        for (let r = 2; r <= 12 && !escaped; r += 2) {
          for (let a = 0; a < 8; a++) {
            const ang = (a / 8) * Math.PI * 2;
            const nx = clamp(ant.x + Math.cos(ang) * r, 5, GRID_W - 6);
            const ny = clamp(ant.y + Math.sin(ang) * r, 5, GRID_H - 6);
            if (this.terrain.isAir(nx, ny)) {
              ant.x = nx;
              ant.y = ny;
              escaped = true;
              break;
            }
          }
        }
        if (!escaped) {
          ant.y = this.terrain.getSurfaceY(ant.x) - 0.85;
        }
      }
    }
    return added;
  }

  /** Interactive Dig Tool */
  public carveAt(gx: number, gy: number, radius = 5.4, registerChamber = true): number {
    const clampedX = clamp(gx, 6, GRID_W - 7);
    const clampedY = clamp(gy, SURFACE_BASE_Y - 2, GRID_H - 7);
    const removed =
      radius >= 6.5
        ? this.terrain.carveOrganicChamber(clampedX, clampedY, radius * 1.15, radius * 0.78)
        : this.terrain.carveSmoothOval(clampedX, clampedY, radius, radius * 0.88, true);

    if (removed > 0) {
      this.nav.markDirty(true);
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
          const depthCm = this.terrain.gridYToDepthCm(clampedY);
          this.chambers.push({
            id: `excavated-${this.excavatedChamberCounter}`,
            name: `Gallery Chamber #${this.excavatedChamberCounter}`,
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

  /** Trigger alarm pheromone pulse; emits a diffusing plume that dynamically mobilizes nearby soldiers */
  public triggerAlarm(gx: number, gy: number): void {
    this.alarmLevel = Math.min(1, this.alarmLevel + 0.65);
    this.fields.emitRadialPheromone(gx, gy, 'alarm', 10, 1.0);

    let rallied = 0;
    for (const ant of this.ants) {
      if (ant.caste === 'major' && dist(ant.x, ant.y, gx, gy) < 28 && rallied < 2) {
        ant.task = 'alarm_response';
        ant.targetX = gx;
        ant.targetY = gy;
        ant.stateTimer = 8;
        ant.mandibleOpen = 1;
        ant.logMessage = 'Responding to alarm pheromone pulse with mandibles flared!';
        rallied++;
      }
    }
    this.addLog(
      rallied > 0
        ? `Alarm pheromone plume emitted! ${rallied} nearby Major Soldiers mobilizing immediately.`
        : 'Alarm pheromone plume emitted! Diffusing scent alerting nearby Major Soldiers.',
      'alarm'
    );
  }

  /** Interactive Feed Tool (Honeydew, Seeds, Protein, Leaf Cuttings) */
  public dropFoodAt(gx: number, gy: number, kind: FoodKind = 'honeydew'): void {
    const cx = clamp(gx, 8, GRID_W - 9);
    let cy = clamp(gy, 4, GRID_H - 8);

    const surf = this.terrain.getSurfaceY(cx);
    if (cy < surf || this.terrain.isSoil(cx, cy)) {
      cy = surf - 0.45;
    } else {
      cy = this.terrain.findFloorY(cx, cy) - 0.55;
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

    // Reserves only increase when foragers actually harvest and deliver to Granary / Fungus Garden
    if (kind === 'honeydew') {
      this.addLog('Golden honeydew droplet placed. Foragers following scent plume.', 'forage');
    } else if (kind === 'seed') {
      this.addLog('Crushed botanical seeds scattered on surface.', 'forage');
    } else if (kind === 'protein') {
      this.addLog('Insect protein morsel placed. Larval nurses alerted.', 'forage');
    } else {
      this.addLog('Fresh leaf cuttings dropped on moss. Workers slicing fragments.', 'forage');
    }

    this.fields.emitRadialPheromone(cx, cy, 'food', 5, 0.72);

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

    this.fields.applyMist(this.terrain, centerX, spread);
    this.terrain.soilDirty = true;

    this.addLog(
      `Terrarium misted. Topsoil dampened; relative humidity ${Math.round(this.moisturePct)}%.`,
      'climate'
    );
  }

  public setFocus(focus: ColonyFocus): void {
    this.focus = focus;
    const behaviorCtx = this.createBehaviorContext();
    for (const ant of this.ants) {
      if (ant.caste === 'minor' && ant.carrying === 'none' && ant.task !== 'trophallaxis') {
        assignWorkerTask(ant, behaviorCtx);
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
    if (best) this.selectedAntId = best.id;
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
    if (this.fieldLog.length > 20) this.fieldLog.pop();
  }

  /** Main simulation tick */
  public step(realDt: number, speed: number): void {
    this.updateParticles(realDt);
    if (speed <= 0) return;

    const dt = Math.max(0, Math.min(realDt, 0.045)) * speed;
    if (dt <= 0) return;
    this.elapsedSimSeconds += dt;

    this.nav.tickAndRebuildIfNeeded(dt, this.terrain, this.chambers);

    // Circadian clock & climate
    this.timeOfDayHours += dt * 0.063;
    if (this.timeOfDayHours >= 24) {
      this.timeOfDayHours -= 24;
      this.day += 1;
      this.growthPerWeek = Math.max(6, Math.round(10 + this.broodSystem.recentHatches * 2.4));
      this.broodSystem.recentHatches = Math.max(0, this.broodSystem.recentHatches - 1);
    }
    const sunPhase = Math.sin(((this.timeOfDayHours - 6) / 24) * Math.PI * 2);
    this.temperatureC = Number((23.35 + sunPhase * 1.15).toFixed(1));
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
    const queen = this.ants.find((a) => a.caste === 'queen');
    const wellFed = queen ? queen.crop > 0.35 && this.proteinPct > 15 : this.nectarPct > 25 && this.proteinPct > 20;
    this.queenVitality = clamp(
      this.queenVitality + (idealMoisture && wellFed ? 0.05 : -0.07) * dt,
      45,
      100
    );
    this.deathLogCooldown = Math.max(0, this.deathLogCooldown - dt);

    // Periodic cavity-aware 2D pheromone diffusion + soil-only moisture percolation
    this.fieldTickTimer += dt;
    if (this.fieldTickTimer >= 0.3) {
      this.fieldTickTimer = 0;
      this.fields.stepPheromonesAndMoisture(this.terrain, this.substrateId);
    }

    // Subtle sand ceiling rounding/settling in very dry sandy loam
    this.collapseTickTimer += dt;
    if (this.collapseTickTimer >= 2.2) {
      this.collapseTickTimer = 0;
      const settled = this.terrain.stepGeotechnicalSettling(
        this.substrateId,
        this.moisturePct,
        this.fields.moisture,
        this.rng,
        (p) => this.particles.push(p)
      );
      if (settled) this.nav.markDirty(false);
    }

    // Periodic telemetry history snapshot for Dashboard sparklines
    this.historyTimer += dt;
    if (this.historyTimer >= 12) {
      this.historyTimer = 0;
      this.history.push({
        day: this.day,
        hour: Math.floor(this.timeOfDayHours) % 24,
        population: this.ants.length + this.broodSystem.brood.length,
        brood: this.broodSystem.brood.length,
        nectarPct: Math.round(this.nectarPct),
        proteinPct: Math.round(this.proteinPct),
        moisturePct: Math.round(this.moisturePct),
        excavatedCm3: Math.round(this.terrain.excavatedCells * 0.035),
      });
      if (this.history.length > 28) this.history.shift();
    }

    const deadAntIds = new Set<number>();
    const behaviorCtx = this.createBehaviorContext(deadAntIds);
    const locoCtx = this.createLocomotionContext(behaviorCtx);

    // Brood development & Queen crop-gated egg laying
    this.broodSystem.update(dt, {
      speciesId: this.speciesId,
      chambers: this.chambers,
      terrain: this.terrain,
      fields: this.fields,
      antCount: this.ants.length,
      queenCrop: queen ? queen.crop : 0,
      queenVitality: this.queenVitality,
      proteinPct: this.proteinPct,
      moisturePct: this.moisturePct,
      temperatureC: this.temperatureC,
      heatingPad: this.heatingPad,
      rng: this.rng,
      onQueenLayEgg: (cropCost) => {
        if (queen) {
          queen.crop = Math.max(0.08, queen.crop - cropCost);
        }
      },
      onEclose: (caste, role, x, y, nurseryName) => {
        const newAnt = createAnt(this.nextAntId++, caste, role, x, y, this.rng);
        newAnt.sclerotization = 0.22;
        newAnt.ageHours = 0;
        if (caste === 'minor') assignWorkerTask(newAnt, behaviorCtx);
        else newAnt.task = 'patrolling';
        this.ants.push(newAnt);
        if (this.broodSystem.recentHatches % 3 === 1) {
          this.addLog(
            `Pale callow ${caste === 'major' ? 'Major Soldier' : 'Minor Worker'} #${newAnt.id} eclosed in ${nurseryName}.`,
            'brood'
          );
        }
      },
    });

    // Rebuild O(1) spatial hash once per tick before locomotion separation
    this.spatialHash.rebuild(this.ants);

    // Update all ants + emergent social interactions (trophallaxis)
    for (const ant of this.ants) {
      const handled = stepAntBehavior(ant, dt, behaviorCtx);
      if (!handled) {
        stepAntLocomotion(ant, dt, locoCtx);
      }
    }

    if (deadAntIds.size > 0) {
      this.ants = this.ants.filter((a) => !deadAntIds.has(a.id));
      if (this.selectedAntId !== null && deadAntIds.has(this.selectedAntId)) {
        this.selectedAntId = this.ants[1]?.id ?? this.ants[0]?.id ?? null;
      }
      this.spatialHash.rebuild(this.ants);
    }

    // Settle & slowly decompose organic waste / corpses in Compost Sump
    for (let i = this.wasteItems.length - 1; i >= 0; i--) {
      const w = this.wasteItems[i];
      if (w.carriedByAntId === null) {
        const surfY = this.terrain.getSurfaceY(w.x);
        const floorY = w.y <= surfY + 0.5 ? surfY - 0.45 : this.terrain.findFloorY(w.x, w.y) - 0.5;
        if (w.y < floorY - 0.25) {
          w.y = Math.min(floorY, w.y + 18 * dt);
        }
      }
      if (w.inCompost) {
        w.decay += dt * 0.008;
        if (w.decay >= 1) {
          this.wasteItems.splice(i, 1);
        }
      }
    }

    checkTrophallaxisEncounters(this.ants, this.spatialHash, this.elapsedSimSeconds, (particle) => {
      this.trophallaxisEvents++;
      this.particles.push(particle);
    });

    // Settle food drops smoothly onto the floor below whenever underlying soil is excavated, and prune depleted drops
    for (let i = this.foodDrops.length - 1; i >= 0; i--) {
      const f = this.foodDrops[i];
      if (f.amount <= 0) {
        this.foodDrops.splice(i, 1);
        continue;
      }
      const floorY = this.terrain.findFloorY(f.x, f.y) - 0.45;
      if (f.y < floorY - 0.15) {
        f.y = Math.min(floorY, f.y + 18 * dt);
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
      if (p.life >= p.maxLife || (p.kind === 'mist' && p.y > this.terrain.getSurfaceY(p.x) + 1.5)) {
        this.particles.splice(i, 1);
      }
    }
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

    const { eggCount, larvaCount, pupaCount, nextEclosionHours } = this.broodSystem.getStats();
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

    return {
      colonyName: this.colonyName,
      speciesId: this.speciesId,
      substrateId: this.substrateId,
      seed: this.seed,
      focus: this.focus,
      heatingPad: this.heatingPad,
      population: this.ants.length + this.broodSystem.brood.length,
      adultCount: this.ants.length,
      minorCount,
      majorCount,
      callowCount,
      broodCount: this.broodSystem.brood.length,
      eggCount,
      larvaCount,
      pupaCount,
      growthPerWeek: this.growthPerWeek,
      queenVitality: Math.round(this.queenVitality),
      nextEclosionHours,
      nectarPct: Math.round(this.nectarPct),
      nectarMg: Math.round(this.nectarPct * 3.7),
      seedsPct: Math.round(this.seedsPct),
      seedsMg: Math.round(this.seedsPct * 2.7),
      proteinPct: Math.round(this.proteinPct),
      proteinMg: Math.round(this.proteinPct * 2.1),
      fungusBiomassPct: Math.round(this.fungusBiomassPct),
      moisturePct: Math.round(this.moisturePct),
      temperatureC: this.temperatureC,
      excavatedCm3: Math.round(this.terrain.excavatedCells * 0.035),
      trophallaxisEvents: this.trophallaxisEvents,
      day: this.day,
      hour: Math.floor(this.timeOfDayHours) % 24,
      minute: Math.floor((this.timeOfDayHours % 1) * 60),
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
