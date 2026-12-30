import { AntColonyEngine } from './AntColonyEngine';
import { FIELD_D, FIELD_H, FIELD_W, GRID_D, GRID_H, GRID_W, SPECIES_MAP, SUBSTRATE_MAP } from './config';
import { clamp } from './math';
import { createMulberry32 } from './prng';
import { MAX_FINE_GRAINS, Pebble } from './TerrainGrid';
import {
  AntCaste,
  AntEntity,
  AntRole,
  AntTask,
  BroodItem,
  CarryItem,
  Chamber,
  ColonyConfig,
  ColonyFocus,
  FieldLogEntry,
  FoodDrop,
  FoodKind,
  GranularGrain,
  HeatingPadMode,
  SpeciesId,
  SubstrateId,
  TelemetryPoint,
  WasteItem,
} from './types';

export const PERSISTENCE_SCHEMA_VERSION = 2;
export const AUTOSAVE_STORAGE_KEY = 'formicarium_lab_autosave_v2';

export const MAX_SAVED_ANTS = 300;
export const MAX_SAVED_BROOD = 128;
export const MAX_SAVED_FOOD_DROPS = 128;
export const MAX_SAVED_WASTE_ITEMS = 64;
export const MAX_SAVED_CHAMBERS = 32;
export const MAX_SAVED_FIELD_LOG = 200;
export const MAX_SAVED_HISTORY = 200;
export const MAX_SAVED_PEBBLES = 2000;
export const MAX_SAVED_ACTIVE_GRAINS = MAX_FINE_GRAINS;

const VALID_CASTES = new Set<AntCaste>(['queen', 'minor', 'major']);
const VALID_ROLES = new Set<AntRole>(['queen', 'forager', 'excavator', 'nurse', 'soldier']);
const VALID_TASKS = new Set<AntTask>([
  'foraging',
  'digging',
  'returning_food',
  'carrying_soil',
  'carrying_waste',
  'tending_brood',
  'carrying_brood',
  'tending_fungus',
  'trophallaxis',
  'patrolling',
  'alarm_response',
  'laying_eggs',
  'resting',
]);
const VALID_CARRY_ITEMS = new Set<CarryItem>([
  'none',
  'honeydew',
  'seed',
  'protein',
  'leaf',
  'soil',
  'brood',
  'waste',
]);
const VALID_BROOD_STAGES = new Set<BroodItem['stage']>(['egg', 'larva', 'pupa']);
const VALID_FOOD_KINDS = new Set<FoodKind>(['honeydew', 'seed', 'protein', 'leaf']);
const VALID_WASTE_KINDS = new Set<WasteItem['kind']>(['corpse', 'refuse']);
const VALID_CHAMBER_KINDS = new Set<Chamber['kind']>([
  'queen',
  'nursery',
  'granary',
  'compost',
  'fungus',
  'excavated',
]);
const VALID_LOG_CATEGORIES = new Set<FieldLogEntry['category']>([
  'forage',
  'excavate',
  'brood',
  'climate',
  'social',
  'alarm',
]);

export interface SerializedColonyV1 {
  schemaVersion: 2;
  savedAt: string;
  config: ColonyConfig;
  seed: number;
  focus: ColonyFocus;
  heatingPad: HeatingPadMode;
  selectedAntId: number | null;
  vitals: {
    nectarPct: number;
    seedsPct: number;
    proteinPct: number;
    fungusBiomassPct: number;
    leafMulchStock: number;
    moisturePct: number;
    temperatureC: number;
    queenVitality: number;
    growthPerWeek: number;
    trophallaxisEvents: number;
    alarmLevel: number;
    day: number;
    timeOfDayHours: number;
    elapsedSimSeconds: number;
    excavatedCells: number;
  };
  grid: {
    width: number;
    height: number;
    depth: number;
    /** Base64 of RLE-encoded 8-bit quantized 3D soil density (0..255) */
    soilRleB64: string;
    /** Base64 of RLE-encoded 8-bit quantized 3D subsurface moisture (0..255) */
    moistureRleB64: string;
    /** Base64 of RLE-encoded 3D rockMask (0 or 1) */
    rockRleB64: string;
    /** Rounded 2D surfaceY heightmap (GRID_W * GRID_D) */
    surfaceY: number[];
    pebbles: Pebble[];
  };
  ants: AntEntity[];
  brood: BroodItem[];
  foodDrops: FoodDrop[];
  wasteItems: WasteItem[];
  chambers: Chamber[];
  fieldLog: FieldLogEntry[];
  history: TelemetryPoint[];
  /** Optional full-resume state (4-channel 3D pheromones, PRNG state, timers, ID counters, in-flight grains) */
  pheromones?: {
    foodRleB64: string;
    homeRleB64: string;
    alarmRleB64: string;
    broodRleB64: string;
  };
  rngState?: number;
  timers?: {
    deathLogCooldown: number;
    fieldTickTimer: number;
    collapseTickTimer: number;
    historyTimer: number;
    eggLayTimer: number;
    recentHatches: number;
  };
  idCounters?: {
    nextAntId: number;
    nextFoodId: number;
    nextWasteId: number;
    nextLogId: number;
    nextBroodId: number;
    excavatedChamberCounter: number;
  };
  activeGrains?: GranularGrain[];
}

// ---------------------------------------------------------------------------
// Compact RLE + Base64 encoding for Float32Array / Uint8Array fields
// ---------------------------------------------------------------------------

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array | null {
  try {
    const binary = atob(b64);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      out[i] = binary.charCodeAt(i);
    }
    return out;
  } catch {
    return null;
  }
}

/**
 * Encodes a byte stream using simple 2-byte RLE pairs: [runLength (1..255), value (0..255)].
 * Ideal for continuous soil/moisture fields where long runs of 0 (air) and 255 (solid soil) dominate.
 */
export function encodeBytesRleBase64(bytes: Uint8Array): string {
  const out: number[] = [];
  let i = 0;
  while (i < bytes.length) {
    const val = bytes[i];
    let run = 1;
    while (i + run < bytes.length && bytes[i + run] === val && run < 255) {
      run++;
    }
    out.push(run, val);
    i += run;
  }
  return bytesToBase64(new Uint8Array(out));
}

export function decodeBytesRleBase64(b64: string, expectedLength: number): Uint8Array | null {
  const raw = base64ToBytes(b64);
  if (!raw || raw.length % 2 !== 0) return null;
  const out = new Uint8Array(expectedLength);
  let cursor = 0;
  for (let i = 0; i < raw.length; i += 2) {
    const run = raw[i];
    const val = raw[i + 1];
    if (run === 0 || cursor + run > expectedLength) return null;
    out.fill(val, cursor, cursor + run);
    cursor += run;
  }
  if (cursor !== expectedLength) return null;
  return out;
}

function encodeFloatGrid(arr: Float32Array): string {
  const quantized = new Uint8Array(arr.length);
  for (let i = 0; i < arr.length; i++) {
    quantized[i] = Math.round(clamp(arr[i], 0, 1) * 255);
  }
  return encodeBytesRleBase64(quantized);
}

function decodeFloatGrid(b64: string, target: Float32Array): boolean {
  const bytes = decodeBytesRleBase64(b64, target.length);
  if (!bytes) return false;
  for (let i = 0; i < target.length; i++) {
    target[i] = bytes[i] / 255;
  }
  return true;
}

// ---------------------------------------------------------------------------
// Colony Serialization & Deserialization (with schema guard)
// ---------------------------------------------------------------------------

export function serializeColony(engine: AntColonyEngine): SerializedColonyV1 {
  const surfaceY: number[] = new Array(engine.surfaceY.length);
  for (let i = 0; i < engine.surfaceY.length; i++) {
    surfaceY[i] = Math.round(engine.surfaceY[i] * 100) / 100;
  }

  return {
    schemaVersion: PERSISTENCE_SCHEMA_VERSION,
    savedAt: new Date().toISOString(),
    config: {
      colonyName: engine.colonyName,
      speciesId: engine.speciesId,
      substrateId: engine.substrateId,
    },
    seed: engine.seed >>> 0,
    focus: engine.focus,
    heatingPad: engine.heatingPad,
    selectedAntId: engine.selectedAntId,
    vitals: {
      nectarPct: engine.nectarPct,
      seedsPct: engine.seedsPct,
      proteinPct: engine.proteinPct,
      fungusBiomassPct: engine.fungusBiomassPct,
      leafMulchStock: engine.leafMulchStock,
      moisturePct: engine.moisturePct,
      temperatureC: engine.temperatureC,
      queenVitality: engine.queenVitality,
      growthPerWeek: engine.growthPerWeek,
      trophallaxisEvents: engine.trophallaxisEvents,
      alarmLevel: engine.alarmLevel,
      day: engine.day,
      timeOfDayHours: engine.timeOfDayHours,
      elapsedSimSeconds: engine.elapsedSimSeconds,
      excavatedCells: engine.terrain.excavatedCells,
    },
    grid: {
      width: GRID_W,
      height: GRID_H,
      depth: GRID_D,
      soilRleB64: encodeFloatGrid(engine.soil),
      moistureRleB64: encodeFloatGrid(engine.moisture),
      rockRleB64: encodeBytesRleBase64(engine.rockMask),
      surfaceY,
      pebbles: engine.pebbles.map((p) => ({ ...p })),
    },
    ants: engine.ants.map((a) => ({ ...a })),
    brood: engine.brood.map((b) => ({ ...b })),
    foodDrops: engine.foodDrops.map((f) => ({ ...f })),
    wasteItems: engine.wasteItems.map((w) => ({ ...w })),
    chambers: engine.chambers.map((c) => ({ ...c })),
    fieldLog: engine.fieldLog.map((l) => ({ ...l })),
    history: engine.history.map((h) => ({ ...h })),
    pheromones: {
      foodRleB64: encodeFloatGrid(engine.foodPheromone),
      homeRleB64: encodeFloatGrid(engine.homePheromone),
      alarmRleB64: encodeFloatGrid(engine.alarmPheromone),
      broodRleB64: encodeFloatGrid(engine.broodPheromone),
    },
    rngState: engine.getRngState(),
    timers: {
      deathLogCooldown: engine.getInternalState().deathLogCooldown,
      fieldTickTimer: engine.getInternalState().fieldTickTimer,
      collapseTickTimer: engine.getInternalState().collapseTickTimer,
      historyTimer: engine.getInternalState().historyTimer,
      eggLayTimer: engine.broodSystem.getInternalState().eggLayTimer,
      recentHatches: engine.broodSystem.getInternalState().recentHatches,
    },
    idCounters: {
      nextAntId: engine.getInternalState().nextAntId,
      nextFoodId: engine.getInternalState().nextFoodId,
      nextWasteId: engine.getInternalState().nextWasteId,
      nextLogId: engine.getInternalState().nextLogId,
      nextBroodId: engine.broodSystem.getInternalState().nextBroodId,
      excavatedChamberCounter: engine.getInternalState().excavatedChamberCounter,
    },
    activeGrains: engine.terrain.grains.filter((g) => g.active).map((g) => ({ ...g })),
  };
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Zero-safe finite number coercion: preserves explicit 0 instead of falling back like `||` */
function finiteOr(v: unknown, fallback: number): number {
  if (v === null || v === undefined || v === '') return fallback;
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function isFiniteNumber(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

function sanitizeAnt(raw: unknown, idx: number): { ok: true; value: AntEntity } | { ok: false; error: string } {
  if (!isRecord(raw)) {
    return { ok: false, error: `Snapshot ant[${idx}] must be an object.` };
  }
  const caste = raw.caste as AntCaste;
  const role = raw.role as AntRole;
  const task = raw.task as AntTask;
  const carrying = raw.carrying as CarryItem;
  if (!VALID_CASTES.has(caste)) {
    return { ok: false, error: `Snapshot ant[${idx}] has invalid caste (${String(raw.caste)}).` };
  }
  if (!VALID_ROLES.has(role)) {
    return { ok: false, error: `Snapshot ant[${idx}] has invalid role (${String(raw.role)}).` };
  }
  if (!VALID_TASKS.has(task)) {
    return { ok: false, error: `Snapshot ant[${idx}] has invalid task (${String(raw.task)}).` };
  }
  if (!VALID_CARRY_ITEMS.has(carrying)) {
    return { ok: false, error: `Snapshot ant[${idx}] has invalid carrying item (${String(raw.carrying)}).` };
  }

  const requiredNums: ReadonlyArray<keyof AntEntity> = [
    'id',
    'x',
    'y',
    'z',
    'vx',
    'vy',
    'vz',
    'angle',
    'dirX',
    'dirY',
    'dirZ',
    'normX',
    'normY',
    'normZ',
    'renderFlip',
    'surfaceNormalAngle',
    'wallRoll',
    'wallSlideDir',
    'stuckTimer',
    'anchorX',
    'anchorY',
    'anchorZ',
    'speedNorm',
    'crop',
    'energy',
    'sclerotization',
    'ageHours',
    'targetX',
    'targetY',
    'targetZ',
    'legPhase',
    'antennaPhase',
    'mandibleOpen',
    'stateTimer',
  ];
  for (const key of requiredNums) {
    if (!isFiniteNumber(raw[key])) {
      return { ok: false, error: `Snapshot ant[${idx}].${key} must be a finite number.` };
    }
  }
  if (raw.partnerId !== null && raw.partnerId !== undefined && !isFiniteNumber(raw.partnerId)) {
    return { ok: false, error: `Snapshot ant[${idx}].partnerId must be a finite number or null.` };
  }
  if (typeof raw.logMessage !== 'string') {
    return { ok: false, error: `Snapshot ant[${idx}].logMessage must be a string.` };
  }

  return {
    ok: true,
    value: {
      id: Math.max(1, Math.floor(raw.id as number)),
      caste,
      role,
      x: clamp(raw.x as number, 0, GRID_W),
      y: clamp(raw.y as number, 0, GRID_H),
      z: clamp(raw.z as number, 0, GRID_D),
      vx: raw.vx as number,
      vy: raw.vy as number,
      vz: raw.vz as number,
      angle: raw.angle as number,
      dirX: raw.dirX as number,
      dirY: raw.dirY as number,
      dirZ: raw.dirZ as number,
      normX: raw.normX as number,
      normY: raw.normY as number,
      normZ: raw.normZ as number,
      renderFlip: raw.renderFlip as number,
      surfaceNormalAngle: raw.surfaceNormalAngle as number,
      wallRoll: raw.wallRoll as number,
      wallSlideDir: raw.wallSlideDir as number,
      stuckTimer: Math.max(0, raw.stuckTimer as number),
      anchorX: clamp(raw.anchorX as number, 0, GRID_W),
      anchorY: clamp(raw.anchorY as number, 0, GRID_H),
      anchorZ: clamp(raw.anchorZ as number, 0, GRID_D),
      speedNorm: clamp(raw.speedNorm as number, 0, 1),
      task,
      carrying,
      crop: clamp(raw.crop as number, 0, 1),
      energy: clamp(raw.energy as number, 0, 1),
      sclerotization: clamp(raw.sclerotization as number, 0, 1),
      ageHours: Math.max(0, raw.ageHours as number),
      targetX: clamp(raw.targetX as number, 0, GRID_W),
      targetY: clamp(raw.targetY as number, 0, GRID_H),
      targetZ: clamp(raw.targetZ as number, 0, GRID_D),
      legPhase: raw.legPhase as number,
      antennaPhase: raw.antennaPhase as number,
      mandibleOpen: clamp(raw.mandibleOpen as number, 0, 1),
      stateTimer: Math.max(0, raw.stateTimer as number),
      partnerId: isFiniteNumber(raw.partnerId) ? Math.max(1, Math.floor(raw.partnerId)) : null,
      logMessage: raw.logMessage.slice(0, 256),
    },
  };
}

function sanitizeBrood(raw: unknown, idx: number): { ok: true; value: BroodItem } | { ok: false; error: string } {
  if (!isRecord(raw)) {
    return { ok: false, error: `Snapshot brood[${idx}] must be an object.` };
  }
  const stage = raw.stage as BroodItem['stage'];
  if (!VALID_BROOD_STAGES.has(stage)) {
    return { ok: false, error: `Snapshot brood[${idx}] has invalid stage (${String(raw.stage)}).` };
  }
  if (
    !isFiniteNumber(raw.id) ||
    !isFiniteNumber(raw.progress) ||
    !isFiniteNumber(raw.x) ||
    !isFiniteNumber(raw.y) ||
    !isFiniteNumber(raw.z)
  ) {
    return { ok: false, error: `Snapshot brood[${idx}] has non-finite numeric fields.` };
  }
  if (raw.carriedByAntId !== null && raw.carriedByAntId !== undefined && !isFiniteNumber(raw.carriedByAntId)) {
    return { ok: false, error: `Snapshot brood[${idx}].carriedByAntId must be a finite number or null.` };
  }
  return {
    ok: true,
    value: {
      id: Math.max(1, Math.floor(raw.id)),
      stage,
      progress: clamp(raw.progress, 0, 1),
      x: clamp(raw.x, 0, GRID_W),
      y: clamp(raw.y, 0, GRID_H),
      z: clamp(raw.z, 0, GRID_D),
      carriedByAntId: isFiniteNumber(raw.carriedByAntId)
        ? Math.max(1, Math.floor(raw.carriedByAntId))
        : null,
    },
  };
}

function sanitizeFoodDrop(raw: unknown, idx: number): { ok: true; value: FoodDrop } | { ok: false; error: string } {
  if (!isRecord(raw)) {
    return { ok: false, error: `Snapshot foodDrops[${idx}] must be an object.` };
  }
  const kind = raw.kind as FoodKind;
  if (!VALID_FOOD_KINDS.has(kind)) {
    return { ok: false, error: `Snapshot foodDrops[${idx}] has invalid kind (${String(raw.kind)}).` };
  }
  if (
    !isFiniteNumber(raw.id) ||
    !isFiniteNumber(raw.x) ||
    !isFiniteNumber(raw.y) ||
    !isFiniteNumber(raw.z) ||
    !isFiniteNumber(raw.amount) ||
    !isFiniteNumber(raw.maxAmount)
  ) {
    return { ok: false, error: `Snapshot foodDrops[${idx}] has non-finite numeric fields.` };
  }
  const maxAmount = Math.max(0.01, raw.maxAmount);
  return {
    ok: true,
    value: {
      id: Math.max(1, Math.floor(raw.id)),
      x: clamp(raw.x, 0, GRID_W),
      y: clamp(raw.y, 0, GRID_H),
      z: clamp(raw.z, 0, GRID_D),
      amount: clamp(raw.amount, 0, maxAmount),
      maxAmount,
      kind,
    },
  };
}

function sanitizeWasteItem(raw: unknown, idx: number): { ok: true; value: WasteItem } | { ok: false; error: string } {
  if (!isRecord(raw)) {
    return { ok: false, error: `Snapshot wasteItems[${idx}] must be an object.` };
  }
  const kind = raw.kind as WasteItem['kind'];
  if (!VALID_WASTE_KINDS.has(kind)) {
    return { ok: false, error: `Snapshot wasteItems[${idx}] has invalid kind (${String(raw.kind)}).` };
  }
  if (
    !isFiniteNumber(raw.id) ||
    !isFiniteNumber(raw.x) ||
    !isFiniteNumber(raw.y) ||
    !isFiniteNumber(raw.z) ||
    !isFiniteNumber(raw.decay)
  ) {
    return { ok: false, error: `Snapshot wasteItems[${idx}] has non-finite numeric fields.` };
  }
  if (raw.carriedByAntId !== null && raw.carriedByAntId !== undefined && !isFiniteNumber(raw.carriedByAntId)) {
    return { ok: false, error: `Snapshot wasteItems[${idx}].carriedByAntId must be a finite number or null.` };
  }
  if (typeof raw.inCompost !== 'boolean') {
    return { ok: false, error: `Snapshot wasteItems[${idx}].inCompost must be a boolean.` };
  }
  return {
    ok: true,
    value: {
      id: Math.max(1, Math.floor(raw.id)),
      kind,
      x: clamp(raw.x, 0, GRID_W),
      y: clamp(raw.y, 0, GRID_H),
      z: clamp(raw.z, 0, GRID_D),
      carriedByAntId: isFiniteNumber(raw.carriedByAntId)
        ? Math.max(1, Math.floor(raw.carriedByAntId))
        : null,
      inCompost: raw.inCompost,
      decay: clamp(raw.decay, 0, 1),
    },
  };
}

function sanitizeChamber(raw: unknown, idx: number): { ok: true; value: Chamber } | { ok: false; error: string } {
  if (!isRecord(raw)) {
    return { ok: false, error: `Snapshot chambers[${idx}] must be an object.` };
  }
  const kind = raw.kind as Chamber['kind'];
  if (!VALID_CHAMBER_KINDS.has(kind)) {
    return { ok: false, error: `Snapshot chambers[${idx}] has invalid kind (${String(raw.kind)}).` };
  }
  if (typeof raw.id !== 'string' || typeof raw.name !== 'string') {
    return { ok: false, error: `Snapshot chambers[${idx}] must have string id and name.` };
  }
  if (
    !isFiniteNumber(raw.x) ||
    !isFiniteNumber(raw.y) ||
    !isFiniteNumber(raw.z) ||
    !isFiniteNumber(raw.radius) ||
    !isFiniteNumber(raw.depthCm)
  ) {
    return { ok: false, error: `Snapshot chambers[${idx}] has non-finite numeric fields.` };
  }
  return {
    ok: true,
    value: {
      id: raw.id.slice(0, 64),
      name: raw.name.slice(0, 64),
      kind,
      x: clamp(raw.x, 0, GRID_W),
      y: clamp(raw.y, 0, GRID_H),
      z: clamp(raw.z, 0, GRID_D),
      radius: clamp(raw.radius, 0.5, 32),
      depthCm: Math.max(0, raw.depthCm),
    },
  };
}

function sanitizeFieldLogEntry(
  raw: unknown,
  idx: number
): { ok: true; value: FieldLogEntry } | { ok: false; error: string } {
  if (!isRecord(raw)) {
    return { ok: false, error: `Snapshot fieldLog[${idx}] must be an object.` };
  }
  const category = raw.category as FieldLogEntry['category'];
  if (!VALID_LOG_CATEGORIES.has(category)) {
    return { ok: false, error: `Snapshot fieldLog[${idx}] has invalid category (${String(raw.category)}).` };
  }
  if (
    !isFiniteNumber(raw.id) ||
    !isFiniteNumber(raw.day) ||
    typeof raw.timeStr !== 'string' ||
    typeof raw.message !== 'string'
  ) {
    return { ok: false, error: `Snapshot fieldLog[${idx}] has malformed fields.` };
  }
  return {
    ok: true,
    value: {
      id: Math.max(1, Math.floor(raw.id)),
      day: Math.max(1, Math.floor(raw.day)),
      timeStr: raw.timeStr.slice(0, 16),
      category,
      message: raw.message.slice(0, 256),
    },
  };
}

function sanitizeTelemetryPoint(
  raw: unknown,
  idx: number
): { ok: true; value: TelemetryPoint } | { ok: false; error: string } {
  if (!isRecord(raw)) {
    return { ok: false, error: `Snapshot history[${idx}] must be an object.` };
  }
  if (
    !isFiniteNumber(raw.day) ||
    !isFiniteNumber(raw.hour) ||
    !isFiniteNumber(raw.population) ||
    !isFiniteNumber(raw.brood) ||
    !isFiniteNumber(raw.nectarPct) ||
    !isFiniteNumber(raw.proteinPct) ||
    !isFiniteNumber(raw.moisturePct) ||
    !isFiniteNumber(raw.excavatedCm3)
  ) {
    return { ok: false, error: `Snapshot history[${idx}] has non-finite numeric fields.` };
  }
  return {
    ok: true,
    value: {
      day: Math.max(1, Math.floor(raw.day)),
      hour: clamp(Math.floor(raw.hour), 0, 23),
      population: Math.max(0, Math.round(raw.population)),
      brood: Math.max(0, Math.round(raw.brood)),
      nectarPct: clamp(raw.nectarPct, 0, 100),
      proteinPct: clamp(raw.proteinPct, 0, 100),
      moisturePct: clamp(raw.moisturePct, 0, 100),
      excavatedCm3: Math.max(0, raw.excavatedCm3),
    },
  };
}

function sanitizePebble(raw: unknown, idx: number): { ok: true; value: Pebble } | { ok: false; error: string } {
  if (!isRecord(raw)) {
    return { ok: false, error: `Snapshot pebbles[${idx}] must be an object.` };
  }
  if (
    !isFiniteNumber(raw.x) ||
    !isFiniteNumber(raw.y) ||
    !isFiniteNumber(raw.z) ||
    !isFiniteNumber(raw.rx) ||
    !isFiniteNumber(raw.ry) ||
    !isFiniteNumber(raw.rz) ||
    !isFiniteNumber(raw.shade)
  ) {
    return { ok: false, error: `Snapshot pebbles[${idx}] has non-finite numeric fields.` };
  }
  return {
    ok: true,
    value: {
      x: clamp(raw.x, 0, GRID_W),
      y: clamp(raw.y, 0, GRID_H),
      z: clamp(raw.z, 0, GRID_D),
      rx: clamp(raw.rx, 0.1, 12),
      ry: clamp(raw.ry, 0.1, 12),
      rz: clamp(raw.rz, 0.1, 12),
      shade: clamp(raw.shade, 0.1, 3),
    },
  };
}

function sanitizeGrain(
  raw: unknown,
  idx: number
): { ok: true; value: GranularGrain } | { ok: false; error: string } {
  if (!isRecord(raw)) {
    return { ok: false, error: `Snapshot activeGrains[${idx}] must be an object.` };
  }
  if (
    !isFiniteNumber(raw.x) ||
    !isFiniteNumber(raw.y) ||
    !isFiniteNumber(raw.z) ||
    !isFiniteNumber(raw.vx) ||
    !isFiniteNumber(raw.vy) ||
    !isFiniteNumber(raw.vz) ||
    !isFiniteNumber(raw.color) ||
    !isFiniteNumber(raw.size) ||
    !isFiniteNumber(raw.age) ||
    typeof raw.active !== 'boolean'
  ) {
    return { ok: false, error: `Snapshot activeGrains[${idx}] has malformed fields.` };
  }
  return {
    ok: true,
    value: {
      x: clamp(raw.x, 0, GRID_W),
      y: clamp(raw.y, 0, GRID_H),
      z: clamp(raw.z, 0, GRID_D),
      vx: raw.vx,
      vy: raw.vy,
      vz: raw.vz,
      color: clamp(Math.floor(raw.color), 0, 0xffffff),
      size: clamp(raw.size, 0.05, 4),
      active: raw.active,
      age: Math.max(0, raw.age),
    },
  };
}

function validateArray<T>(
  raw: unknown,
  name: string,
  maxLen: number,
  required: boolean,
  sanitizer: (item: unknown, idx: number) => { ok: true; value: T } | { ok: false; error: string }
): { ok: true; items: T[] } | { ok: false; error: string } {
  if (raw === undefined) {
    return required
      ? { ok: false, error: `Snapshot is missing required ${name} array.` }
      : { ok: true, items: [] };
  }
  if (!Array.isArray(raw)) {
    return { ok: false, error: `Snapshot ${name} must be an array.` };
  }
  if (raw.length > maxLen) {
    return {
      ok: false,
      error: `Snapshot ${name} exceeds maximum allowed length (${raw.length} > ${maxLen}).`,
    };
  }
  const items: T[] = new Array(raw.length);
  for (let i = 0; i < raw.length; i++) {
    const res = sanitizer(raw[i], i);
    if (!res.ok) return res;
    items[i] = res.value;
  }
  return { ok: true, items };
}

export function deserializeColony(
  engine: AntColonyEngine,
  payload: unknown
): { ok: true } | { ok: false; error: string } {
  if (!isRecord(payload)) {
    return { ok: false, error: 'Invalid colony snapshot: expected a JSON object.' };
  }
  if (payload.schemaVersion !== PERSISTENCE_SCHEMA_VERSION) {
    return {
      ok: false,
      error: `Unsupported snapshot schemaVersion (${String(payload.schemaVersion)}). Expected ${PERSISTENCE_SCHEMA_VERSION}.`,
    };
  }

  const cfg = payload.config;
  const grid = payload.grid;
  const vitals = payload.vitals;
  if (!isRecord(cfg) || !isRecord(grid) || !isRecord(vitals)) {
    return { ok: false, error: 'Snapshot missing required config, grid, or vitals sections.' };
  }

  const speciesId = cfg.speciesId as SpeciesId;
  const substrateId = cfg.substrateId as SubstrateId;
  if (!(speciesId in SPECIES_MAP) || !(substrateId in SUBSTRATE_MAP)) {
    return { ok: false, error: 'Snapshot contains unknown speciesId or substrateId.' };
  }
  if (grid.width !== GRID_W || grid.height !== GRID_H || grid.depth !== GRID_D) {
    return { ok: false, error: 'Snapshot grid dimensions do not match this simulator build.' };
  }
  if (
    typeof grid.soilRleB64 !== 'string' ||
    typeof grid.moistureRleB64 !== 'string' ||
    typeof grid.rockRleB64 !== 'string' ||
    !Array.isArray(grid.surfaceY) ||
    grid.surfaceY.length !== GRID_W * GRID_D
  ) {
    return { ok: false, error: 'Snapshot terrain grids are malformed.' };
  }
  if (
    !Array.isArray(payload.ants) ||
    !Array.isArray(payload.brood) ||
    !Array.isArray(payload.foodDrops) ||
    !Array.isArray(payload.chambers)
  ) {
    return { ok: false, error: 'Snapshot entity arrays are malformed.' };
  }

  // Validate surfaceY heightmap values before mutating engine
  const nextSurfaceY = new Float32Array(GRID_W * GRID_D);
  for (let i = 0; i < GRID_W * GRID_D; i++) {
    const sy = grid.surfaceY[i];
    if (!isFiniteNumber(sy)) {
      return { ok: false, error: `Snapshot grid.surfaceY[${i}] must be a finite number.` };
    }
    nextSurfaceY[i] = clamp(sy, 4, GRID_H - 6);
  }

  // Validate and sanitize all entity arrays BEFORE mutating engine
  const antsRes = validateArray(payload.ants, 'ants', MAX_SAVED_ANTS, true, sanitizeAnt);
  if (!antsRes.ok) return antsRes;
  const broodRes = validateArray(payload.brood, 'brood', MAX_SAVED_BROOD, true, sanitizeBrood);
  if (!broodRes.ok) return broodRes;
  const foodRes = validateArray(
    payload.foodDrops,
    'foodDrops',
    MAX_SAVED_FOOD_DROPS,
    true,
    sanitizeFoodDrop
  );
  if (!foodRes.ok) return foodRes;
  const wasteRes = validateArray(
    payload.wasteItems,
    'wasteItems',
    MAX_SAVED_WASTE_ITEMS,
    false,
    sanitizeWasteItem
  );
  if (!wasteRes.ok) return wasteRes;
  const chambersRes = validateArray(
    payload.chambers,
    'chambers',
    MAX_SAVED_CHAMBERS,
    true,
    sanitizeChamber
  );
  if (!chambersRes.ok) return chambersRes;
  const logRes = validateArray(
    payload.fieldLog,
    'fieldLog',
    MAX_SAVED_FIELD_LOG,
    false,
    sanitizeFieldLogEntry
  );
  if (!logRes.ok) return logRes;
  const historyRes = validateArray(
    payload.history,
    'history',
    MAX_SAVED_HISTORY,
    false,
    sanitizeTelemetryPoint
  );
  if (!historyRes.ok) return historyRes;
  const pebblesRes = validateArray(
    grid.pebbles,
    'grid.pebbles',
    MAX_SAVED_PEBBLES,
    false,
    sanitizePebble
  );
  if (!pebblesRes.ok) return pebblesRes;
  const grainsRes = validateArray(
    payload.activeGrains,
    'activeGrains',
    MAX_SAVED_ACTIVE_GRAINS,
    false,
    sanitizeGrain
  );
  if (!grainsRes.ok) return grainsRes;

  // Decode 3D grids into temporary buffers first so a corrupt payload never partially mutates engine
  const voxelTotal = GRID_W * GRID_H * GRID_D;
  const fieldTotal = FIELD_W * FIELD_H * FIELD_D;
  const nextSoil = new Float32Array(voxelTotal);
  const nextMoisture = new Float32Array(fieldTotal);
  if (!decodeFloatGrid(grid.soilRleB64, nextSoil)) {
    return { ok: false, error: 'Failed to decode soil terrain grid.' };
  }
  if (!decodeFloatGrid(grid.moistureRleB64, nextMoisture)) {
    return { ok: false, error: 'Failed to decode moisture field.' };
  }
  const nextRock = decodeBytesRleBase64(grid.rockRleB64, voxelTotal);
  if (!nextRock) {
    return { ok: false, error: 'Failed to decode rock mask.' };
  }

  // Decode optional 4-channel 3D pheromone fields into temp buffers before mutating engine
  let nextFoodPhero: Float32Array | null = null;
  let nextHomePhero: Float32Array | null = null;
  let nextAlarmPhero: Float32Array | null = null;
  let nextBroodPhero: Float32Array | null = null;
  if (isRecord(payload.pheromones)) {
    const ph = payload.pheromones;
    if (
      typeof ph.foodRleB64 !== 'string' ||
      typeof ph.homeRleB64 !== 'string' ||
      typeof ph.alarmRleB64 !== 'string' ||
      typeof ph.broodRleB64 !== 'string'
    ) {
      return { ok: false, error: 'Snapshot pheromone fields are malformed.' };
    }
    nextFoodPhero = new Float32Array(fieldTotal);
    nextHomePhero = new Float32Array(fieldTotal);
    nextAlarmPhero = new Float32Array(fieldTotal);
    nextBroodPhero = new Float32Array(fieldTotal);
    if (
      !decodeFloatGrid(ph.foodRleB64, nextFoodPhero) ||
      !decodeFloatGrid(ph.homeRleB64, nextHomePhero) ||
      !decodeFloatGrid(ph.alarmRleB64, nextAlarmPhero) ||
      !decodeFloatGrid(ph.broodRleB64, nextBroodPhero)
    ) {
      return { ok: false, error: 'Failed to decode pheromone fields.' };
    }
  }

  const seed = typeof payload.seed === 'number' && Number.isFinite(payload.seed) ? payload.seed >>> 0 : engine.seed;
  const colonyName =
    typeof cfg.colonyName === 'string' && cfg.colonyName.trim().length > 0
      ? cfg.colonyName.trim().slice(0, 64)
      : 'Oakwood Formicarium';

  // Reset base engine state cleanly, then apply deserialized fields
  engine.reset({ colonyName, speciesId, substrateId }, false, seed);

  const focus = payload.focus;
  engine.focus =
    focus === 'balanced' || focus === 'excavate' || focus === 'forage' ? focus : 'balanced';

  const pad = payload.heatingPad;
  engine.heatingPad = pad === 'left' || pad === 'right' || pad === 'off' ? pad : 'off';

  engine.soil.set(nextSoil);
  engine.moisture.set(nextMoisture);
  engine.rockMask.set(nextRock);
  engine.surfaceY.set(nextSurfaceY);
  engine.terrain.pebbles = pebblesRes.items;
  engine.terrain.excavatedCells = Math.max(0, finiteOr(vitals.excavatedCells, 0));

  engine.nectarPct = clamp(finiteOr(vitals.nectarPct, 50), 0, 100);
  engine.seedsPct = clamp(finiteOr(vitals.seedsPct, 50), 0, 100);
  engine.proteinPct = clamp(finiteOr(vitals.proteinPct, 50), 0, 100);
  engine.fungusBiomassPct = clamp(finiteOr(vitals.fungusBiomassPct, 50), 0, 100);
  engine.leafMulchStock = clamp(finiteOr(vitals.leafMulchStock, 0), 0, 30);
  engine.moisturePct = clamp(finiteOr(vitals.moisturePct, 65), 0, 100);
  engine.temperatureC = clamp(finiteOr(vitals.temperatureC, 23.4), 15, 35);
  engine.queenVitality = clamp(finiteOr(vitals.queenVitality, 95), 0, 100);
  engine.growthPerWeek = Math.max(0, finiteOr(vitals.growthPerWeek, 10));
  engine.trophallaxisEvents = Math.max(0, finiteOr(vitals.trophallaxisEvents, 0));
  engine.alarmLevel = clamp(finiteOr(vitals.alarmLevel, 0), 0, 1);
  engine.day = Math.max(1, Math.floor(finiteOr(vitals.day, 1)));
  engine.timeOfDayHours = ((finiteOr(vitals.timeOfDayHours, 10) % 24) + 24) % 24;
  engine.elapsedSimSeconds = Math.max(0, finiteOr(vitals.elapsedSimSeconds, 0));

  if (nextFoodPhero && nextHomePhero && nextAlarmPhero && nextBroodPhero) {
    engine.foodPheromone.set(nextFoodPhero);
    engine.homePheromone.set(nextHomePhero);
    engine.alarmPheromone.set(nextAlarmPhero);
    engine.broodPheromone.set(nextBroodPhero);
  }

  if (typeof payload.rngState === 'number' && Number.isFinite(payload.rngState)) {
    engine.setRngState(payload.rngState);
  }

  if (isRecord(payload.timers)) {
    const t = payload.timers;
    engine.setInternalState({
      deathLogCooldown: finiteOr(t.deathLogCooldown, 0),
      fieldTickTimer: finiteOr(t.fieldTickTimer, 0),
      collapseTickTimer: finiteOr(t.collapseTickTimer, 0),
      historyTimer: finiteOr(t.historyTimer, 0),
    });
    engine.broodSystem.setInternalState({
      eggLayTimer: finiteOr(t.eggLayTimer, 0),
      recentHatches: finiteOr(t.recentHatches, 0),
    });
  }

  if (isRecord(payload.idCounters)) {
    const c = payload.idCounters;
    engine.setInternalState({
      nextAntId: finiteOr(c.nextAntId, 101),
      nextFoodId: finiteOr(c.nextFoodId, 1),
      nextWasteId: finiteOr(c.nextWasteId, 1),
      nextLogId: finiteOr(c.nextLogId, 1),
      excavatedChamberCounter: finiteOr(c.excavatedChamberCounter, 0),
    });
    engine.broodSystem.setInternalState({
      nextBroodId: finiteOr(c.nextBroodId, 1),
    });
  }

  // Re-seed resting grains onto the restored sculpted terrain using a dedicated seeded PRNG
  // so engine.getRngState() continues to round-trip identically.
  const grainRng = createMulberry32((seed ^ 0x9e3779b9) >>> 0);
  engine.terrain.reseedRestingGrains(substrateId, grainRng);
  if (grainsRes.items.length > 0) {
    const keepResting = Math.max(0, MAX_FINE_GRAINS - grainsRes.items.length);
    engine.terrain.grains =
      engine.terrain.grains.length > keepResting
        ? engine.terrain.grains.slice(0, keepResting).concat(grainsRes.items)
        : engine.terrain.grains.concat(grainsRes.items);
    engine.terrain.grainsDirty = true;
    engine.terrain.grainColorsDirty = true;
  }

  engine.ants = antsRes.items;
  engine.brood = broodRes.items;
  engine.foodDrops = foodRes.items;
  engine.wasteItems = wasteRes.items;
  engine.chambers = chambersRes.items;
  engine.fieldLog = logRes.items.slice(0, 20);
  engine.history = historyRes.items.slice(-28);
  engine.selectedAntId =
    isFiniteNumber(payload.selectedAntId)
      ? Math.max(1, Math.floor(payload.selectedAntId))
      : engine.ants[1]?.id ?? engine.ants[0]?.id ?? null;

  engine.terrain.markAllChunksDirty();
  engine.terrain.terrainVersion++;
  engine.fields.moistureDirty = true;
  engine.nav.rebuild(engine.terrain, engine.chambers);

  return { ok: true };
}

// ---------------------------------------------------------------------------
// localStorage Autosave Helpers
// ---------------------------------------------------------------------------

export function saveColonyToStorage(
  engine: AntColonyEngine,
  storage: Storage | undefined = typeof window !== 'undefined' ? window.localStorage : undefined
): boolean {
  if (!storage) return false;
  try {
    const serialized = serializeColony(engine);
    storage.setItem(AUTOSAVE_STORAGE_KEY, JSON.stringify(serialized));
    return true;
  } catch {
    return false;
  }
}

export function loadColonyFromStorage(
  engine: AntColonyEngine,
  storage: Storage | undefined = typeof window !== 'undefined' ? window.localStorage : undefined
): boolean {
  if (!storage) return false;
  try {
    const raw = storage.getItem(AUTOSAVE_STORAGE_KEY);
    if (!raw) return false;
    const parsed: unknown = JSON.parse(raw);
    const res = deserializeColony(engine, parsed);
    return res.ok;
  } catch {
    return false;
  }
}

export function clearColonyStorage(
  storage: Storage | undefined = typeof window !== 'undefined' ? window.localStorage : undefined
): void {
  if (!storage) return;
  try {
    storage.removeItem(AUTOSAVE_STORAGE_KEY);
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

// ---------------------------------------------------------------------------
// Shareable Seed Code Helpers (e.g. FL2-LN-SL-1A2B3C4D)
// ---------------------------------------------------------------------------

const SPECIES_TO_CODE: Record<SpeciesId, string> = {
  lasius_niger: 'LN',
  camponotus: 'CC',
  atta_cephalotes: 'AC',
};
const CODE_TO_SPECIES: Record<string, SpeciesId> = {
  LN: 'lasius_niger',
  CC: 'camponotus',
  AC: 'atta_cephalotes',
};

const SUBSTRATE_TO_CODE: Record<SubstrateId, string> = {
  sandy_loam: 'SL',
  forest_humus: 'FH',
  chalk_clay: 'CC',
};
const CODE_TO_SUBSTRATE: Record<string, SubstrateId> = {
  SL: 'sandy_loam',
  FH: 'forest_humus',
  CC: 'chalk_clay',
};

export function encodeSeedCode(config: Pick<ColonyConfig, 'speciesId' | 'substrateId'>, seed: number): string {
  const sp = SPECIES_TO_CODE[config.speciesId];
  const sub = SUBSTRATE_TO_CODE[config.substrateId];
  const hex = (seed >>> 0).toString(16).toUpperCase().padStart(8, '0');
  return `FL2-${sp}-${sub}-${hex}`;
}

export function decodeSeedCode(
  code: string
): { speciesId: SpeciesId; substrateId: SubstrateId; seed: number } | null {
  const match = code.trim().toUpperCase().match(/^FL2-([A-Z]{2})-([A-Z]{2})-([0-9A-F]{1,8})$/);
  if (!match) return null;
  const speciesId = CODE_TO_SPECIES[match[1]];
  const substrateId = CODE_TO_SUBSTRATE[match[2]];
  const seed = Number.parseInt(match[3], 16) >>> 0;
  if (!speciesId || !substrateId || !Number.isFinite(seed)) return null;
  return { speciesId, substrateId, seed };
}
