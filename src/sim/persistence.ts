import { AntColonyEngine } from './AntColonyEngine';
import { FIELD_D, FIELD_H, FIELD_W, GRID_D, GRID_H, GRID_W, SPECIES_MAP, SUBSTRATE_MAP } from './config';
import { clamp } from './math';
import { Pebble } from './TerrainGrid';
import {
  AntEntity,
  BroodItem,
  Chamber,
  ColonyConfig,
  ColonyFocus,
  FieldLogEntry,
  FoodDrop,
  GranularGrain,
  HeatingPadMode,
  SpeciesId,
  SubstrateId,
  TelemetryPoint,
  WasteItem,
} from './types';

export const PERSISTENCE_SCHEMA_VERSION = 2;
export const AUTOSAVE_STORAGE_KEY = 'formicarium_lab_autosave_v2';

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
  for (let i = 0; i < GRID_W * GRID_D; i++) {
    const sy = Number(grid.surfaceY[i]);
    engine.surfaceY[i] = Number.isFinite(sy) ? clamp(sy, 4, GRID_H - 6) : engine.surfaceY[i];
  }
  engine.terrain.pebbles = Array.isArray(grid.pebbles)
    ? (grid.pebbles as Pebble[]).map((p) => ({ ...p }))
    : [];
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

  if (Array.isArray(payload.activeGrains)) {
    const restoredActive = (payload.activeGrains as GranularGrain[]).map((g) => ({ ...g }));
    // Keep resting grains from reset and append restored in-flight active grains
    engine.terrain.grains = engine.terrain.grains
      .filter((g) => !g.active)
      .concat(restoredActive);
  }

  engine.ants = (payload.ants as AntEntity[]).map((a) => ({ ...a }));
  engine.brood = (payload.brood as BroodItem[]).map((b) => ({ ...b }));
  engine.foodDrops = (payload.foodDrops as FoodDrop[]).map((f) => ({ ...f }));
  engine.wasteItems = Array.isArray(payload.wasteItems)
    ? (payload.wasteItems as WasteItem[]).map((w) => ({ ...w }))
    : [];
  engine.chambers = (payload.chambers as Chamber[]).map((c) => ({ ...c }));
  engine.fieldLog = Array.isArray(payload.fieldLog)
    ? (payload.fieldLog as FieldLogEntry[]).slice(0, 20).map((l) => ({ ...l }))
    : [];
  engine.history = Array.isArray(payload.history)
    ? (payload.history as TelemetryPoint[]).slice(-28).map((h) => ({ ...h }))
    : [];
  engine.selectedAntId =
    typeof payload.selectedAntId === 'number'
      ? payload.selectedAntId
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
