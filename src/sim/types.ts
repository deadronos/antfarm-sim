export type SpeciesId = 'lasius_niger' | 'camponotus' | 'atta_cephalotes';
export type SubstrateId = 'sandy_loam' | 'forest_humus' | 'chalk_clay';
export type ColonyFocus = 'balanced' | 'excavate' | 'forage';
export type ToolMode = 'dig' | 'feed' | 'inspect';
export type ViewScreen = 'setup' | 'sim' | 'dashboard';
export type SimSpeed = 0 | 1 | 2 | 5;

export type AntCaste = 'queen' | 'minor' | 'major';
export type AntTask =
  | 'foraging'
  | 'digging'
  | 'returning_food'
  | 'carrying_soil'
  | 'tending_brood'
  | 'patrolling'
  | 'laying_eggs'
  | 'resting';

export type CarryItem = 'none' | 'honeydew' | 'seed' | 'soil' | 'brood';

export interface SpeciesConfig {
  id: SpeciesId;
  name: string;
  tag: string;
  tagColorClass: string;
  shortNote: string;
  description: string;
  antColor: number;
  antAccentColor: number;
  queenScale: number;
  minorScale: number;
  majorScale: number;
  digSpeed: number;
  moveSpeed: number;
  majorRatio: number;
  hasFungusGarden: boolean;
}

export interface SubstrateConfig {
  id: SubstrateId;
  name: string;
  baseMoisture: number;
  badgeText: string;
  hardness: number;
  evaporationRate: number;
  /** RGB hex colors from top stratum to deep stratum */
  strataColors: [number, number, number, number];
  cavityColor: number;
  pebbleColor: number;
  mossColor: number;
}

export interface AntEntity {
  id: number;
  caste: AntCaste;
  x: number; // grid coordinates 0..GRID_W
  y: number; // grid coordinates 0..GRID_H (0 is top/sky, GRID_H is bottom)
  z: number; // -0.45..0.45 depth within glass slice
  vx: number;
  vy: number;
  angle: number;
  task: AntTask;
  carrying: CarryItem;
  energy: number;
  targetX: number;
  targetY: number;
  legPhase: number;
  stateTimer: number;
  logMessage: string;
}

export interface FoodDrop {
  id: number;
  x: number;
  y: number;
  z: number;
  amount: number;
  maxAmount: number;
  kind: 'honeydew' | 'seed' | 'protein';
}

export interface BroodItem {
  id: number;
  stage: 'egg' | 'larva' | 'pupa';
  progress: number; // 0..1
  x: number;
  y: number;
  z: number;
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
}

export interface MistParticle {
  x: number;
  y: number;
  z: number;
  vy: number;
  life: number;
  maxLife: number;
}

export interface Chamber {
  id: string;
  name: string;
  kind: 'queen' | 'nursery' | 'granary' | 'compost' | 'fungus' | 'excavated';
  x: number;
  y: number;
  radius: number;
  depthCm: number;
}

export interface FieldLogEntry {
  id: number;
  day: number;
  timeStr: string;
  message: string;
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
  focus: ColonyFocus;
  population: number;
  minorCount: number;
  majorCount: number;
  broodCount: number;
  growthPerWeek: number;
  queenVitality: number;
  nextEclosionHours: number;
  nectarPct: number;
  nectarMg: number;
  seedsPct: number;
  seedsMg: number;
  proteinPct: number;
  proteinMg: number;
  moisturePct: number;
  temperatureC: number;
  day: number;
  hour: number;
  minute: number;
  healthStatus: 'Healthy' | 'Thirsty' | 'Hungry';
  chambers: Chamber[];
  fieldLog: FieldLogEntry[];
  selectedAnt: AntEntity | null;
}
