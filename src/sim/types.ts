export type SpeciesId = 'lasius_niger' | 'camponotus' | 'atta_cephalotes';
export type SubstrateId = 'sandy_loam' | 'forest_humus' | 'chalk_clay';
export type ColonyFocus = 'balanced' | 'excavate' | 'forage';
export type ToolMode = 'dig' | 'feed' | 'mist' | 'inspect';
export type DigBrushSize = 'tunnel' | 'chamber' | 'fill';
export type HeatingPadMode = 'off' | 'left' | 'right';
export type FoodKind = 'honeydew' | 'seed' | 'protein' | 'leaf';
export type OverlayMode = 'none' | 'pheromones' | 'moisture';
export type CameraPreset = 'diorama' | 'cutaway' | 'surface' | 'queen' | 'follow';
export type ViewScreen = 'sim' | 'setup' | 'dashboard';
export type SimSpeed = 0 | 1 | 2 | 4;

export type AntCaste = 'queen' | 'minor' | 'major';
export type AntRole = 'queen' | 'forager' | 'excavator' | 'nurse' | 'soldier';
export type AntTask =
  | 'foraging'
  | 'digging'
  | 'returning_food'
  | 'carrying_soil'
  | 'carrying_waste'
  | 'tending_brood'
  | 'carrying_brood'
  | 'tending_fungus'
  | 'trophallaxis'
  | 'patrolling'
  | 'alarm_response'
  | 'laying_eggs'
  | 'resting';

export type CarryItem =
  | 'none'
  | 'honeydew'
  | 'seed'
  | 'protein'
  | 'leaf'
  | 'soil'
  | 'brood'
  | 'waste';

export interface SpeciesConfig {
  id: SpeciesId;
  name: string;
  commonName: string;
  tag: string;
  shortNote: string;
  description: string;
  chitinColor: number;
  chitinHighlight: number;
  callowColor: number;
  queenScale: number;
  minorScale: number;
  majorScale: number;
  digSpeed: number;
  moveSpeed: number;
  majorRatio: number;
  hasFungusGarden: boolean;
  preferredFood: FoodKind;
  maxLifespanHours: number;
  circadianProfile: 'diurnal' | 'crepuscular_nocturnal' | 'tropical_steady';
}

export interface SubstrateConfig {
  id: SubstrateId;
  name: string;
  baseMoisture: number;
  badgeText: string;
  hardness: number;
  evaporationRate: number;
  collapseSensitivity: number;
  rockDensity: number;
  /** 5 geological strata hex colors from topsoil to deep bedrock clay */
  strataColors: [number, number, number, number, number];
  cavityColor: number;
  wallColor: number;
  pebbleColor: number;
  mossColor: number;
}

export interface AntEntity {
  id: number;
  caste: AntCaste;
  role: AntRole;
  x: number; // 3D grid coordinates 0..GRID_W
  y: number; // 3D grid coordinates 0..GRID_H (0 = top sky, GRID_H = bottom)
  z: number; // 3D grid coordinates 0..GRID_D (0 = back glass, GRID_D = front glass)
  vx: number;
  vy: number;
  vz: number;
  /** Primary yaw/heading angle (XZ or XY projection kept for compatibility) */
  angle: number;
  /** Smooth 3D forward unit vector in grid coordinates */
  dirX: number;
  dirY: number;
  dirZ: number;
  /** Smooth 3D outward surface normal (pointing from soil into air, grid space) */
  normX: number;
  normY: number;
  normZ: number;
  renderFlip: number;
  surfaceNormalAngle: number;
  wallRoll: number;
  wallSlideDir: number;
  stuckTimer: number;
  anchorX: number;
  anchorY: number;
  anchorZ: number;
  speedNorm: number; // 0..1 for gait amplitude
  task: AntTask;
  carrying: CarryItem;
  crop: number; // 0..1 social stomach nectar fullness
  energy: number; // 0..1
  sclerotization: number; // 0..1 (callow ants start ~0.25 pale amber and darken to 1.0)
  ageHours: number;
  targetX: number;
  targetY: number;
  targetZ: number;
  legPhase: number;
  antennaPhase: number;
  mandibleOpen: number; // 0..1
  stateTimer: number;
  partnerId: number | null;
  logMessage: string;
}

export interface FoodDrop {
  id: number;
  x: number;
  y: number;
  z: number;
  amount: number;
  maxAmount: number;
  kind: FoodKind;
}

export interface BroodItem {
  id: number;
  stage: 'egg' | 'larva' | 'pupa';
  progress: number; // 0..1
  x: number;
  y: number;
  z: number;
  carriedByAntId: number | null;
}

export interface WasteItem {
  id: number;
  kind: 'corpse' | 'refuse';
  x: number;
  y: number;
  z: number;
  carriedByAntId: number | null;
  inCompost: boolean;
  decay: number; // 0..1 decomposition progress in compost sump
}

export interface SoilParticle {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  maxLife: number;
  color: number;
  size: number;
  kind: 'soil' | 'mist' | 'nectar';
}

export interface GranularGrain {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  color: number;
  size: number;
  active: boolean; // true = falling/rolling physically, false = resting on soil bed
  age: number;
}

export interface Chamber {
  id: string;
  name: string;
  kind: 'queen' | 'nursery' | 'granary' | 'compost' | 'fungus' | 'excavated';
  x: number;
  y: number;
  z: number;
  radius: number;
  depthCm: number;
}

export interface FieldLogEntry {
  id: number;
  day: number;
  timeStr: string;
  category: 'forage' | 'excavate' | 'brood' | 'climate' | 'social' | 'alarm';
  message: string;
}

export interface TelemetryPoint {
  day: number;
  hour: number;
  population: number;
  brood: number;
  nectarPct: number;
  proteinPct: number;
  moisturePct: number;
  excavatedCm3: number;
}

export interface ColonyConfig {
  colonyName: string;
  speciesId: SpeciesId;
  substrateId: SubstrateId;
}

export interface ColonySnapshot {
  colonyName: string;
  speciesId: SpeciesId;
  substrateId: SubstrateId;
  seed: number;
  focus: ColonyFocus;
  heatingPad: HeatingPadMode;
  population: number;
  adultCount: number;
  minorCount: number;
  majorCount: number;
  callowCount: number;
  broodCount: number;
  eggCount: number;
  larvaCount: number;
  pupaCount: number;
  growthPerWeek: number;
  queenVitality: number;
  nextEclosionHours: number;
  nectarPct: number;
  nectarMg: number;
  seedsPct: number;
  seedsMg: number;
  proteinPct: number;
  proteinMg: number;
  fungusBiomassPct: number;
  moisturePct: number;
  temperatureC: number;
  excavatedCm3: number;
  trophallaxisEvents: number;
  day: number;
  hour: number;
  minute: number;
  timeOfDayHours: number;
  healthStatus: 'Thriving' | 'Thirsty' | 'Hungry' | 'Alert';
  chambers: Chamber[];
  fieldLog: FieldLogEntry[];
  history: TelemetryPoint[];
  selectedAnt: AntEntity | null;
  roleCounts: Record<AntRole, number>;
}
