import { SpeciesConfig, SpeciesId, SubstrateConfig, SubstrateId } from './types';

export const GRID_W = 120;
export const GRID_H = 80;
export const SURFACE_BASE_Y = 14;
export const TERRARIUM_WIDTH_CM = 45;
export const TERRARIUM_HEIGHT_CM = 30;
export const TERRARIUM_DEPTH_CM = 12;

export const SPECIES_LIST: SpeciesConfig[] = [
  {
    id: 'lasius_niger',
    name: 'Lasius niger',
    tag: 'Hardy · Sandbox',
    tagColorClass: 'text-light-primary',
    shortNote: 'Lasius niger · Rapid initial tunneling',
    description: 'Black garden ant. Fast tunnelers, balanced brood growth.',
    antColor: 0x1c1917,
    antAccentColor: 0x44403c,
    queenScale: 1.55,
    minorScale: 0.92,
    majorScale: 1.18,
    digSpeed: 1.25,
    moveSpeed: 1.1,
    majorRatio: 0.14,
    hasFungusGarden: false,
  },
  {
    id: 'camponotus',
    name: 'Camponotus pennsylvanicus',
    tag: 'Large · Slow',
    tagColorClass: 'text-light-on-surface-variant',
    shortNote: 'Camponotus · Deep gallery architecture',
    description: 'Black carpenter ant. Distinct major & minor worker castes.',
    antColor: 0x171515,
    antAccentColor: 0x573b26,
    queenScale: 1.8,
    minorScale: 1.08,
    majorScale: 1.48,
    digSpeed: 0.9,
    moveSpeed: 0.95,
    majorRatio: 0.28,
    hasFungusGarden: false,
  },
  {
    id: 'atta_cephalotes',
    name: 'Atta cephalotes',
    tag: 'Bio Lab',
    tagColorClass: 'text-light-tertiary',
    shortNote: 'Atta cephalotes · Symbiotic fungus chambers',
    description: 'Leafcutter ant. Cultivates subterranean fungus gardens.',
    antColor: 0x6b2f1a,
    antAccentColor: 0x9a4b2b,
    queenScale: 1.72,
    minorScale: 0.98,
    majorScale: 1.38,
    digSpeed: 1.1,
    moveSpeed: 1.05,
    majorRatio: 0.22,
    hasFungusGarden: true,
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
    badgeText: 'Sandy Loam · 68% Moisture',
    hardness: 1.0,
    evaporationRate: 0.012,
    strataColors: [0xc9a374, 0xb88b5a, 0x9b6e42, 0x765031],
    cavityColor: 0x3b2818,
    pebbleColor: 0xa89f91,
    mossColor: 0x4d7c3f,
  },
  {
    id: 'forest_humus',
    name: 'Forest Humus',
    baseMoisture: 76,
    badgeText: 'Forest Humus · 76% Moisture',
    hardness: 0.78,
    evaporationRate: 0.008,
    strataColors: [0x6e5239, 0x5c412b, 0x4a3322, 0x362418],
    cavityColor: 0x24170f,
    pebbleColor: 0x7c7469,
    mossColor: 0x3a6b35,
  },
  {
    id: 'chalk_clay',
    name: 'Chalk Clay',
    baseMoisture: 54,
    badgeText: 'Chalk Clay · 54% Moisture',
    hardness: 1.35,
    evaporationRate: 0.016,
    strataColors: [0xd9ccb8, 0xc7b59d, 0xb09b80, 0x8e7960],
    cavityColor: 0x4c3f31,
    pebbleColor: 0xd6cfc2,
    mossColor: 0x62834b,
  },
];

export const SUBSTRATE_MAP: Record<SubstrateId, SubstrateConfig> = {
  sandy_loam: SUBSTRATE_LIST[0],
  forest_humus: SUBSTRATE_LIST[1],
  chalk_clay: SUBSTRATE_LIST[2],
};
