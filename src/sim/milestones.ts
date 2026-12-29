import { SPECIES_MAP } from './config';
import { ColonySnapshot } from './types';

export interface ResearchMilestone {
  id: string;
  title: string;
  description: string;
  icon: string;
  completed: boolean;
  progressPct: number;
  progressLabel: string;
}

/**
 * Evaluates non-intrusive Field Notebook research milestones from a live colony snapshot.
 */
export function evaluateMilestones(snapshot: ColonySnapshot): ResearchMilestone[] {
  const spec = SPECIES_MAP[snapshot.speciesId];

  const popTarget = 100;
  const popPct = Math.min(100, Math.round((snapshot.population / popTarget) * 100));

  const trophTarget = 25;
  const trophPct = Math.min(100, Math.round((snapshot.trophallaxisEvents / trophTarget) * 100));

  const chamberTarget = 6;
  const chamberPct = Math.min(100, Math.round((snapshot.chambers.length / chamberTarget) * 100));

  const excTarget = 160;
  const excPct = Math.min(100, Math.round((snapshot.excavatedCm3 / excTarget) * 100));

  const humidOptimal = snapshot.moisturePct >= 55 && snapshot.moisturePct <= 82;
  const vitalityOptimal = snapshot.queenVitality >= 90;
  const climateCompleted = humidOptimal && vitalityOptimal;
  const climatePct = (humidOptimal ? 50 : 0) + Math.min(50, Math.round((snapshot.queenVitality / 90) * 50));

  const specialtyVal = spec.hasFungusGarden ? snapshot.fungusBiomassPct : snapshot.nectarPct;
  const specialtyTarget = 85;
  const specialtyPct = Math.min(100, Math.round((specialtyVal / specialtyTarget) * 100));

  return [
    {
      id: 'population-100',
      title: 'Thriving Superorganism',
      description: 'Grow the colony census to 100+ total ants and brood.',
      icon: 'groups',
      completed: snapshot.population >= popTarget,
      progressPct: popPct,
      progressLabel: `${snapshot.population}/${popTarget}`,
    },
    {
      id: 'trophallaxis-25',
      title: 'Social Stomach Network',
      description: 'Observe 25+ mouth-to-mouth trophallaxis exchanges.',
      icon: 'diversity_3',
      completed: snapshot.trophallaxisEvents >= trophTarget,
      progressPct: trophPct,
      progressLabel: `${snapshot.trophallaxisEvents}/${trophTarget}`,
    },
    {
      id: 'chambers-6',
      title: 'Subterranean Architect',
      description: 'Maintain 6+ active subterranean chambers in the formicarium.',
      icon: 'architecture',
      completed: snapshot.chambers.length >= chamberTarget,
      progressPct: chamberPct,
      progressLabel: `${snapshot.chambers.length}/${chamberTarget}`,
    },
    {
      id: 'excavated-160',
      title: 'Deep Gallery Excavation',
      description: 'Excavate 160+ cm³ of subterranean substrate volume.',
      icon: 'construction',
      completed: snapshot.excavatedCm3 >= excTarget,
      progressPct: excPct,
      progressLabel: `${snapshot.excavatedCm3}/${excTarget} cm³`,
    },
    {
      id: 'climate-optimal',
      title: 'Balanced Microclimate',
      description: 'Hold 55–82% RH humidity with Queen vitality at 90%+.',
      icon: 'thermostat',
      completed: climateCompleted,
      progressPct: climateCompleted ? 100 : Math.min(95, climatePct),
      progressLabel: `${snapshot.moisturePct}% RH · ${snapshot.queenVitality}% Q`,
    },
    {
      id: 'species-specialty',
      title: spec.hasFungusGarden ? 'Symbiotic Mycelium' : 'Abundant Granary',
      description: spec.hasFungusGarden
        ? 'Cultivate Leucoagaricus fungus biomass to 85%+.'
        : 'Build stored honeydew nectar reserves to 85%+.',
      icon: spec.hasFungusGarden ? 'eco' : 'water_drop',
      completed: specialtyVal >= specialtyTarget,
      progressPct: specialtyPct,
      progressLabel: `${specialtyVal}/${specialtyTarget}%`,
    },
  ];
}
