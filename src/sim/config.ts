import { SpeciesConfig, SpeciesId, SubstrateConfig, SubstrateId } from './types';

export const GRID_W = 84;
export const GRID_H = 64;
export const GRID_D = 60;
export const SURFACE_BASE_Y = 12;

/** Half-resolution 3D grid dimensions for fast 3D pheromone diffusion & 3D BFS flow fields */
export const FIELD_W = 42;
export const FIELD_H = 32;
export const FIELD_D = 30;

export const TERRARIUM_WIDTH_CM = 35;
export const TERRARIUM_HEIGHT_CM = 26.5;
export const TERRARIUM_DEPTH_CM = 25;

export const SPECIES_LIST: SpeciesConfig[] = [
  {
    id: 'lasius_niger',
    name: 'Lasius niger',
    commonName: 'Black Garden Ant',
    tag: 'Rapid Tunneler',
    shortNote: 'Lasius niger · Glossy jet chitin, dense labyrinthine tunnels',
    description:
      'Industrious black garden ant. Fast colony growth, vigorous honeydew trophallaxis, and intricate branching galleries.',
    chitinColor: 0x201c1a,
    chitinHighlight: 0x52453b,
    callowColor: 0xb9854a,
    queenScale: 1.55,
    minorScale: 0.94,
    majorScale: 1.18,
    digSpeed: 1.28,
    moveSpeed: 1.12,
    majorRatio: 0.14,
    hasFungusGarden: false,
    preferredFood: 'honeydew',
    maxLifespanHours: 720,
    circadianProfile: 'diurnal',
  },
  {
    id: 'camponotus',
    name: 'Camponotus pennsylvanicus',
    commonName: 'Black Carpenter Ant',
    tag: 'Polymorphic Majors',
    shortNote: 'Camponotus · Broad-headed soldiers, vaulted deep galleries',
    description:
      'Large polymorphic carpenter ant. Massive macrocephalic soldiers guard entrances while workers carve spacious deep chambers.',
    chitinColor: 0x181515,
    chitinHighlight: 0x61422e,
    callowColor: 0xa67346,
    queenScale: 1.82,
    minorScale: 1.1,
    majorScale: 1.52,
    digSpeed: 0.92,
    moveSpeed: 0.96,
    majorRatio: 0.28,
    hasFungusGarden: false,
    preferredFood: 'protein',
    maxLifespanHours: 960,
    circadianProfile: 'crepuscular_nocturnal',
  },
  {
    id: 'atta_cephalotes',
    name: 'Atta cephalotes',
    commonName: 'Leafcutter Ant',
    tag: 'Fungus Farmer',
    shortNote: 'Atta cephalotes · Mahogany cuticle, living Leucoagaricus fungus',
    description:
      'Tropical leafcutter ant. Workers hoist green leaf fragments into subterranean fungus chambers to cultivate living mycelium.',
    chitinColor: 0x7a3219,
    chitinHighlight: 0xb85932,
    callowColor: 0xd99b66,
    queenScale: 1.72,
    minorScale: 1.0,
    majorScale: 1.4,
    digSpeed: 1.12,
    moveSpeed: 1.06,
    majorRatio: 0.22,
    hasFungusGarden: true,
    preferredFood: 'leaf',
    maxLifespanHours: 840,
    circadianProfile: 'tropical_steady',
  },
];

export const SPECIES_MAP: Record<SpeciesId, SpeciesConfig> = {
  lasius_niger: SPECIES_LIST[0],
  camponotus: SPECIES_LIST[1],
  atta_cephalotes: SPECIES_LIST[2],
};

export const SUBSTRATE_LIST: SubstrateConfig[] = [
  {
    id: 'sandy_loam',
    name: 'Sandy Loam',
    baseMoisture: 68,
    badgeText: 'Sandy Loam · 68% RH',
    hardness: 1.0,
    evaporationRate: 0.011,
    collapseSensitivity: 0.35,
    rockDensity: 0.014,
    strataColors: [0xb88b5e, 0xc79c6d, 0xa8794c, 0x895c38, 0x624027],
    cavityColor: 0x2a1b10,
    wallColor: 0x7b5434,
    pebbleColor: 0xb7aa98,
    mossColor: 0x457439,
  },
  {
    id: 'forest_humus',
    name: 'Forest Humus',
    baseMoisture: 78,
    badgeText: 'Forest Humus · 78% RH',
    hardness: 0.78,
    evaporationRate: 0.007,
    collapseSensitivity: 0.12,
    rockDensity: 0.01,
    strataColors: [0x59412d, 0x4c3624, 0x3f2b1c, 0x322115, 0x24170e],
    cavityColor: 0x180f09,
    wallColor: 0x46301f,
    pebbleColor: 0x8c8478,
    mossColor: 0x356930,
  },
  {
    id: 'chalk_clay',
    name: 'Chalk Clay',
    baseMoisture: 56,
    badgeText: 'Chalk Clay · 56% RH',
    hardness: 1.32,
    evaporationRate: 0.014,
    collapseSensitivity: 0.06,
    rockDensity: 0.02,
    strataColors: [0xcfc1aa, 0xc2b097, 0xab977c, 0x917c62, 0x73604b],
    cavityColor: 0x372d23,
    wallColor: 0x87745d,
    pebbleColor: 0xe0d8ca,
    mossColor: 0x5c7d46,
  },
];

export const SUBSTRATE_MAP: Record<SubstrateId, SubstrateConfig> = {
  sandy_loam: SUBSTRATE_LIST[0],
  forest_humus: SUBSTRATE_LIST[1],
  chalk_clay: SUBSTRATE_LIST[2],
};
