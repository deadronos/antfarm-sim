import { GRID_H, GRID_W, SPECIES_MAP, SURFACE_BASE_Y } from './config';
import { updateSmoothRenderFlip } from './AntLocomotion';
import { FieldSystem } from './FieldSystem';
import { clamp, dist, turnToward } from './math';
import { NavFlowFields } from './NavFlowFields';
import { RngFn } from './prng';
import { SpatialHash } from './SpatialHash';
import { TerrainGrid } from './TerrainGrid';
import {
  AntCaste,
  AntEntity,
  AntRole,
  BroodItem,
  Chamber,
  ColonyFocus,
  FoodDrop,
  FoodKind,
  SoilParticle,
  SpeciesId,
  WasteItem,
} from './types';

export interface BehaviorContext {
  speciesId: SpeciesId;
  focus: ColonyFocus;
  chambers: Chamber[];
  foodDrops: FoodDrop[];
  brood: BroodItem[];
  wasteItems: WasteItem[];
  terrain: TerrainGrid;
  fields: FieldSystem;
  nav: NavFlowFields;
  nectarPct: number;
  seedsPct: number;
  fungusBiomassPct: number;
  queenCrop: number;
  timeOfDayHours: number;
  temperatureC: number;
  leafMulchStock: number;
  rng: RngFn;
  onDeliverFood: (kind: FoodKind) => void;
  onMulchLeaf: (amount: number) => void;
  onDepositSoilMound: (entranceX: number) => void;
  onAntDied: (ant: AntEntity) => void;
}

/**
 * Species-specific circadian foraging rhythm multiplier:
 * - Lasius niger: diurnal (daytime peak)
 * - Camponotus: crepuscular/nocturnal (dusk/night peak)
 * - Atta cephalotes: tropical steady (mild circadian ripple)
 */
export function getCircadianForageMultiplier(speciesId: SpeciesId, timeOfDayHours: number): number {
  const profile = SPECIES_MAP[speciesId].circadianProfile;
  if (profile === 'diurnal') {
    return 0.78 + 0.36 * Math.max(0, Math.sin(((timeOfDayHours - 6) / 24) * Math.PI * 2));
  }
  if (profile === 'crepuscular_nocturnal') {
    return 0.78 + 0.36 * Math.max(0, Math.sin(((timeOfDayHours - 18) / 24) * Math.PI * 2));
  }
  return 0.96 + 0.08 * Math.sin(((timeOfDayHours - 8) / 24) * Math.PI * 2);
}

/**
 * Chooses the optimal chamber for brood thermoregulation & microclimate care:
 * - Pupae prefer warmer, moderately drier upper chambers when ambient temperature is warm.
 * - Eggs and larvae prefer the moister, thermally buffered Brood Nursery (or deeper moist vault).
 */
export function selectThermoregulationChamber(
  brood: BroodItem,
  chambers: Chamber[],
  fields: FieldSystem,
  temperatureC: number
): Chamber | null {
  const nursery = chambers.find((c) => c.kind === 'nursery') || chambers[1] || chambers[0];
  if (!nursery) return null;

  if (brood.stage === 'pupa' && temperatureC >= 23.4) {
    // Look for a warmer upper excavated chamber with moderate humidity
    let bestUpper: Chamber | null = null;
    for (const c of chambers) {
      if (c.kind === 'excavated' && c.y < nursery.y - 12) {
        const m = fields.sampleMoisture(c.x, c.y);
        if (m < 0.78 && (!bestUpper || c.y < bestUpper.y)) {
          bestUpper = c;
        }
      }
    }
    if (bestUpper) return bestUpper;
  }

  // Larvae, eggs, and cool-night pupae belong in the moist, thermally buffered Brood Nursery
  if (brood.stage === 'larva') {
    const nurseryMoist = fields.sampleMoisture(nursery.x, nursery.y);
    if (nurseryMoist < 0.45) {
      const queen = chambers.find((c) => c.kind === 'queen');
      if (queen && fields.sampleMoisture(queen.x, queen.y) > nurseryMoist + 0.08) {
        return queen;
      }
    }
  }
  return nursery;
}

export function createAnt(
  id: number,
  caste: AntCaste,
  role: AntRole,
  x: number,
  y: number,
  rng: RngFn
): AntEntity {
  const startAngle = rng() * Math.PI * 2;
  return {
    id,
    caste,
    role,
    x,
    y,
    z: (rng() - 0.5) * 0.56,
    vx: Math.cos(startAngle) * 2,
    vy: Math.sin(startAngle) * 2,
    vz: 0,
    angle: startAngle,
    renderFlip: Math.cos(startAngle) < 0 ? -1 : 1,
    surfaceNormalAngle: -Math.PI * 0.5,
    wallRoll: Math.cos(startAngle) < 0 ? Math.PI - 0.35 : 0.35,
    wallSlideDir: rng() < 0.5 ? 1 : -1,
    stuckTimer: 0,
    anchorX: x,
    anchorY: y,
    speedNorm: 0.5,
    task: caste === 'queen' ? 'laying_eggs' : caste === 'major' ? 'patrolling' : 'foraging',
    carrying: 'none',
    crop: 0.45 + rng() * 0.45,
    energy: 0.72 + rng() * 0.28,
    sclerotization: 1.0,
    ageHours: 24 + rng() * 140,
    targetX: x,
    targetY: y,
    legPhase: rng() * Math.PI * 2,
    antennaPhase: rng() * Math.PI * 2,
    mandibleOpen: 0,
    stateTimer: 2 + rng() * 6,
    partnerId: null,
    logMessage: 'Exploring subterranean gallery.',
  };
}

export function assignWorkerTask(ant: AntEntity, ctx: BehaviorContext): void {
  const spec = SPECIES_MAP[ctx.speciesId];

  // Prioritize necrophoresis (undertaker duty) when unclaimed corpses/refuse exist outside Compost Sump
  const unclaimedWaste = ctx.wasteItems.find((w) => !w.inCompost && w.carriedByAntId === null);
  if (unclaimedWaste && ctx.rng() < 0.55) {
    ant.role = 'nurse';
    ant.task = 'carrying_waste';
    ant.targetX = unclaimedWaste.x;
    ant.targetY = unclaimedWaste.y;
    ant.stateTimer = 14 + ctx.rng() * 10;
    ant.logMessage = 'Dispatched as undertaker for necrophoresis toward Compost Sump.';
    return;
  }

  const r = ctx.rng();
  const baseForageProb = ctx.focus === 'forage' ? 0.65 : ctx.focus === 'excavate' ? 0.2 : 0.44;
  const circadianScale = getCircadianForageMultiplier(ctx.speciesId, ctx.timeOfDayHours);
  const forageProb = clamp(baseForageProb * circadianScale, 0.16, 0.74);
  const digProb = ctx.focus === 'excavate' ? 0.62 : ctx.focus === 'forage' ? 0.18 : 0.34;

  if (r < forageProb) {
    ant.role = 'forager';
    ant.task = 'foraging';
    if (ctx.foodDrops.length > 0 && ctx.rng() < 0.78) {
      const preferred = ctx.foodDrops.find((f) => f.kind === spec.preferredFood);
      const drop =
        preferred && ctx.rng() < 0.6
          ? preferred
          : ctx.foodDrops[Math.floor(ctx.rng() * ctx.foodDrops.length)];
      ant.targetX = drop.x;
      ant.targetY = drop.y;
    } else {
      const sx = 14 + ctx.rng() * (GRID_W - 28);
      ant.targetX = sx;
      ant.targetY = ctx.terrain.getSurfaceY(sx) - 0.45;
    }
    ant.logMessage = 'Following foraging pheromone gradient toward surface terrain.';
  } else if (r < forageProb + digProb) {
    ant.role = 'excavator';
    ant.task = 'digging';
    const chamber = ctx.chambers[Math.floor(ctx.rng() * ctx.chambers.length)];
    ant.targetX = clamp(chamber.x + (ctx.rng() - 0.5) * 34, 14, GRID_W - 14);
    ant.targetY = clamp(
      chamber.y + (ctx.rng() - 0.35) * 22,
      SURFACE_BASE_Y + 10,
      GRID_H - 12
    );
    ant.logMessage = `Expanding subterranean gallery near ${chamber.name}.`;
  } else {
    ant.role = 'nurse';
    const queenChamber = ctx.chambers[0];
    const nursery = ctx.chambers[1] || queenChamber;
    const strayEgg = ctx.brood.find(
      (b) =>
        b.carriedByAntId === null &&
        dist(b.x, b.y, queenChamber.x, queenChamber.y) < 12 &&
        dist(b.x, b.y, nursery.x, nursery.y) > 18
    );
    // Check for brood thermoregulation candidate (e.g., pupa to warm upper chamber, larva to moist nursery)
    const thermoCandidate = ctx.brood.find((b) => {
      if (b.carriedByAntId !== null) return false;
      const ideal = selectThermoregulationChamber(b, ctx.chambers, ctx.fields, ctx.temperatureC);
      return ideal !== null && dist(b.x, b.y, ideal.x, ideal.y) > 18;
    });

    if (ctx.queenCrop < 0.72 && ant.crop >= 0.55 && ctx.rng() < 0.65) {
      ant.task = 'tending_brood';
      ant.targetX = queenChamber.x + (ctx.rng() - 0.5) * 6;
      ant.targetY = ctx.terrain.findFloorY(ant.targetX, queenChamber.y) - 1.0;
      ant.logMessage = 'Bringing liquid crop nectar to feed the Royal Queen.';
    } else if (strayEgg && ctx.rng() < 0.55) {
      ant.task = 'tending_brood';
      ant.targetX = strayEgg.x;
      ant.targetY = strayEgg.y;
      ant.logMessage = 'Moving to Royal Chamber to carry newly laid egg to Brood Nursery.';
    } else if (thermoCandidate && ctx.rng() < 0.45) {
      ant.task = 'tending_brood';
      ant.targetX = thermoCandidate.x;
      ant.targetY = thermoCandidate.y;
      ant.logMessage = `Sensing brood microclimate; moving to thermoregulate ${thermoCandidate.stage}.`;
    } else if (spec.hasFungusGarden && (ctx.leafMulchStock > 0.5 || ctx.rng() < 0.35)) {
      const fungus = ctx.chambers.find((c) => c.kind === 'fungus') || nursery;
      ant.task = 'tending_fungus';
      ant.targetX = fungus.x + (ctx.rng() - 0.5) * 8;
      ant.targetY = ctx.terrain.findFloorY(ant.targetX, fungus.y) - 1.0;
      ant.logMessage = 'Cultivating symbiotic Leucoagaricus mycelium in Fungus Garden.';
    } else {
      ant.task = 'tending_brood';
      ant.targetX = nursery.x + (ctx.rng() - 0.5) * 10;
      ant.targetY = ctx.terrain.findFloorY(ant.targetX, nursery.y) - 1.0;
      ant.logMessage = 'Grooming larvae and regulating brood nursery microclimate.';
    }
  }
  ant.stateTimer = 8 + ctx.rng() * 14;
}

/**
 * Updates vitals, trophallaxis pause, queen movement, and worker/soldier task transitions.
 * Returns true if the ant's full update for this tick is already complete (trophallaxis or queen).
 */
export function stepAntBehavior(ant: AntEntity, dt: number, ctx: BehaviorContext): boolean {
  const spec = SPECIES_MAP[ctx.speciesId];

  // Aging, callow chitin darkening (sclerotization), and metabolic energy consumption
  ant.ageHours += dt * 0.063;
  if (ant.sclerotization < 1) {
    ant.sclerotization = Math.min(1, ant.sclerotization + dt * 0.015);
  }
  ant.crop = Math.max(0.08, ant.crop - dt * 0.004);
  ant.antennaPhase += dt * (ant.task === 'trophallaxis' ? 18 : 7.5);
  ant.mandibleOpen = Math.max(0, ant.mandibleOpen - dt * 1.2);

  if (ant.caste !== 'queen') {
    const activityDrain =
      ant.task === 'digging' ||
      ant.task === 'carrying_soil' ||
      ant.task === 'carrying_waste' ||
      ant.task === 'alarm_response' ||
      ant.task === 'returning_food'
        ? 0.002
        : ant.task === 'foraging' || ant.task === 'patrolling' || ant.task === 'carrying_brood'
          ? 0.0013
          : 0.0007;

    ant.energy = Math.max(0, ant.energy - activityDrain * dt);

    // Metabolize crop nectar into energy
    if (ant.energy < 0.88 && ant.crop > 0.14) {
      const cropBurn = Math.min(ant.crop - 0.12, 0.006 * dt);
      ant.crop -= cropBurn;
      ant.energy = Math.min(1, ant.energy + cropBurn * 1.45);
    }

    // Refuel crop & energy when passing through Granary or Fungus Garden with colony reserves
    const storageChamber =
      (spec.hasFungusGarden
        ? ctx.chambers.find((c) => c.kind === 'fungus')
        : ctx.chambers.find((c) => c.kind === 'granary')) || ctx.chambers[2];
    const hasColonyFood =
      ctx.nectarPct > 14 ||
      ctx.seedsPct > 14 ||
      (spec.hasFungusGarden && ctx.fungusBiomassPct > 16);
    if (storageChamber && hasColonyFood && dist(ant.x, ant.y, storageChamber.x, storageChamber.y) < 9.5) {
      if (ant.crop < 0.72) {
        ant.crop = Math.min(0.82, ant.crop + 0.32 * dt);
      }
      if (ant.energy < 0.92) {
        ant.energy = Math.min(1, ant.energy + 0.25 * dt);
      }
    }

    // Starvation acceleration when both personal crop and colony reserves are depleted
    const colonyStarving =
      ctx.nectarPct < 12 &&
      ctx.seedsPct < 12 &&
      (!spec.hasFungusGarden || ctx.fungusBiomassPct < 14);
    if (ant.crop <= 0.12 && colonyStarving) {
      ant.energy = Math.max(0, ant.energy - 0.014 * dt);
      ant.ageHours += dt * 0.45;
    }

    // Natural senescence or starvation death -> spawn corpse for necrophoresis
    if (ant.energy <= 0 || ant.ageHours >= spec.maxLifespanHours) {
      ctx.onAntDied(ant);
      return true;
    }
  }

  // Trophallaxis pause (nose-to-nose liquid food sharing with smooth face-turning)
  if (ant.task === 'trophallaxis') {
    ant.stateTimer -= dt;
    ant.vx = 0;
    ant.vy = 0;
    ant.speedNorm = 0.04;
    ant.mandibleOpen = 0.65 + Math.sin(ant.antennaPhase) * 0.2;
    const desiredFace = Math.atan2(ant.targetY - ant.y, ant.targetX - ant.x);
    ant.angle = turnToward(ant.angle, desiredFace, 5.0 * dt);
    updateSmoothRenderFlip(ant, dt, ctx.terrain);
    if (ant.stateTimer <= 0) {
      ant.partnerId = null;
      if (ant.caste === 'major') ant.task = 'patrolling';
      else assignWorkerTask(ant, ctx);
    }
    return true;
  }

  // Queen stays regal and firmly grounded on the Royal Chamber floor
  if (ant.caste === 'queen') {
    const qc = ctx.chambers[0];
    ant.stateTimer -= dt;
    if (ant.stateTimer <= 0) {
      ant.targetX = qc.x + (ctx.rng() - 0.5) * 10;
      ant.targetY = ctx.terrain.findFloorY(ant.targetX, qc.y) - 1.45;
      ant.stateTimer = 5 + ctx.rng() * 7;
    }
    const dx = ant.targetX - ant.x;
    if (Math.abs(dx) > 0.75) {
      const dir = dx >= 0 ? 1 : -1;
      const spd = 1.65 * dt;
      const nx = ant.x + dir * spd;
      const floorY = ctx.terrain.findFloorY(nx, qc.y);
      const ny = floorY - 1.45;
      if (ctx.terrain.isAir(nx, ny)) {
        const slopeA = Math.atan2(ny - ant.y, nx - ant.x);
        ant.angle = turnToward(ant.angle, slopeA, 4.0 * dt);
        const movedDist = Math.hypot(nx - ant.x, ny - ant.y);
        ant.x = nx;
        ant.y = ny;
        ant.legPhase += movedDist * 3.8;
        ant.speedNorm = 0.45;
      } else {
        ant.speedNorm = 0.04;
      }
    } else {
      const restY = ctx.terrain.findFloorY(ant.x, ant.y) - 1.45;
      ant.y += (restY - ant.y) * Math.min(1, dt * 6);
      ant.speedNorm = 0.04;
    }
    updateSmoothRenderFlip(ant, dt, ctx.terrain);
    return true;
  }

  ant.stateTimer -= dt;

  // Dynamic alarm pheromone detection for Major Soldiers (emergent mobilization)
  if (ant.caste === 'major' && ant.task !== 'alarm_response') {
    const localAlarm = Math.max(
      ctx.fields.samplePheromone(ant.x, ant.y, 'alarm'),
      ctx.fields.samplePheromone(ant.x + 3, ant.y, 'alarm'),
      ctx.fields.samplePheromone(ant.x - 3, ant.y, 'alarm'),
      ctx.fields.samplePheromone(ant.x, ant.y + 3, 'alarm'),
      ctx.fields.samplePheromone(ant.x, ant.y - 3, 'alarm')
    );
    if (localAlarm > 0.14) {
      ant.task = 'alarm_response';
      ant.stateTimer = 7.5;
      ant.mandibleOpen = 1;
      const gradAngle = ctx.fields.sampleGradientAngle(ant.x, ant.y, 'alarm', 3.5, 0.04);
      if (gradAngle !== null) {
        ant.targetX = clamp(ant.x + Math.cos(gradAngle) * 18, 8, GRID_W - 8);
        ant.targetY = clamp(ant.y + Math.sin(gradAngle) * 18, SURFACE_BASE_Y - 2, GRID_H - 8);
      }
      ant.logMessage = 'Detected diffusing alarm pheromone plume; mobilizing to defend!';
    }
  }

  // --- TASK STATE MACHINE ---
  if (ant.task === 'foraging') {
    for (const drop of ctx.foodDrops) {
      if (drop.amount > 0 && dist(ant.x, ant.y, drop.x, drop.y) < 4.5) {
        drop.amount = Math.max(0, drop.amount - 2);
        ant.carrying = drop.kind;
        ant.crop = Math.min(1, ant.crop + 0.55);
        ant.energy = Math.min(1, ant.energy + 0.22);
        ant.mandibleOpen = 0.8;
        ant.task = 'returning_food';
        const dest =
          drop.kind === 'leaf' && spec.hasFungusGarden
            ? ctx.chambers.find((c) => c.kind === 'fungus') || ctx.chambers[2]
            : ctx.chambers[2] || ctx.chambers[0];
        ant.targetX = dest.x;
        ant.targetY = dest.y;
        ant.logMessage = `Hauling harvested ${drop.kind} along pheromone trail to ${dest.name}.`;
        break;
      }
    }
    if (ant.stateTimer <= 0 && ant.task === 'foraging') {
      assignWorkerTask(ant, ctx);
    }
  } else if (ant.task === 'returning_food') {
    const dest =
      ant.carrying === 'leaf' && spec.hasFungusGarden
        ? ctx.chambers.find((c) => c.kind === 'fungus') || ctx.chambers[2]
        : ctx.chambers[2] || ctx.chambers[0];
    ctx.fields.depositPheromone(ant.x, ant.y, 'food', 0.36 * dt * 8);

    if (dist(ant.x, ant.y, dest.x, dest.y) < 7.5) {
      if (
        ant.carrying === 'honeydew' ||
        ant.carrying === 'seed' ||
        ant.carrying === 'protein' ||
        ant.carrying === 'leaf'
      ) {
        ctx.onDeliverFood(ant.carrying);
      }
      ant.carrying = 'none';
      assignWorkerTask(ant, ctx);
    }
  } else if (ant.task === 'carrying_soil') {
    const entX = ctx.nav.findNearestEntranceX(ant.x);
    const entY = ctx.terrain.getSurfaceY(entX) - 0.7;
    if (ant.y <= ctx.terrain.getSurfaceY(ant.x) + 0.6 || dist(ant.x, ant.y, entX, entY) < 4.8) {
      ctx.onDepositSoilMound(entX);
      ant.carrying = 'none';
      assignWorkerTask(ant, ctx);
    }
  } else if (ant.task === 'carrying_waste') {
    const compost = ctx.chambers.find((c) => c.kind === 'compost');
    if (ant.carrying === 'none') {
      const targetWaste = ctx.wasteItems.find(
        (w) => !w.inCompost && w.carriedByAntId === null && dist(ant.x, ant.y, w.x, w.y) < 5.0
      );
      if (targetWaste) {
        targetWaste.carriedByAntId = ant.id;
        ant.carrying = 'waste';
        ant.mandibleOpen = 0.75;
        if (compost) {
          ant.targetX = compost.x;
          ant.targetY = compost.y;
          ant.logMessage = `Performing necrophoresis: hauling deceased ant to ${compost.name}.`;
        } else {
          const entX = ctx.nav.findNearestEntranceX(ant.x);
          ant.targetX = entX;
          ant.targetY = ctx.terrain.getSurfaceY(entX) - 0.65;
          ant.logMessage = 'Carrying organic refuse to exterior surface perimeter.';
        }
      } else if (ant.stateTimer <= 0) {
        assignWorkerTask(ant, ctx);
      } else {
        const nextWaste = ctx.wasteItems.find((w) => !w.inCompost && w.carriedByAntId === null);
        if (nextWaste) {
          ant.targetX = nextWaste.x;
          ant.targetY = nextWaste.y;
        } else {
          assignWorkerTask(ant, ctx);
        }
      }
    } else {
      const carriedWaste = ctx.wasteItems.find((w) => w.carriedByAntId === ant.id);
      if (carriedWaste) {
        carriedWaste.x = ant.x + Math.cos(ant.angle) * 1.35;
        carriedWaste.y = ant.y + Math.sin(ant.angle) * 1.35;
        carriedWaste.z = ant.z;
      }
      const reachedDest = compost
        ? dist(ant.x, ant.y, compost.x, compost.y) < 7.5
        : ant.y <= ctx.terrain.getSurfaceY(ant.x) + 0.8;
      if (reachedDest || !carriedWaste) {
        if (carriedWaste) {
          carriedWaste.carriedByAntId = null;
          carriedWaste.inCompost = true;
          if (compost) {
            carriedWaste.x = compost.x + (ctx.rng() - 0.5) * 8;
            carriedWaste.y = ctx.terrain.findFloorY(carriedWaste.x, compost.y) - 0.5;
          } else {
            carriedWaste.x = clamp(ant.x + (ctx.rng() - 0.5) * 6, 8, GRID_W - 8);
            carriedWaste.y = ctx.terrain.getSurfaceY(carriedWaste.x) - 0.45;
          }
        }
        ant.carrying = 'none';
        assignWorkerTask(ant, ctx);
      }
    }
  } else if (ant.task === 'carrying_brood') {
    const fallbackNursery = ctx.chambers[1] || ctx.chambers[0];
    let destChamber = fallbackNursery;
    let bestD = Infinity;
    for (const c of ctx.chambers) {
      const d = dist(ant.targetX, ant.targetY, c.x, c.y);
      if (d < bestD) {
        bestD = d;
        destChamber = c;
      }
    }
    const carried = ctx.brood.find((b) => b.carriedByAntId === ant.id);
    if (carried) {
      carried.x = ant.x + Math.cos(ant.angle) * 1.4;
      carried.y = ant.y + Math.sin(ant.angle) * 1.4;
      carried.z = ant.z;
    }
    if (dist(ant.x, ant.y, destChamber.x, destChamber.y) < 7.5 || !carried) {
      if (carried) {
        carried.carriedByAntId = null;
        carried.x = destChamber.x + (ctx.rng() - 0.5) * 9;
        carried.y = ctx.terrain.findFloorY(carried.x, destChamber.y) - 0.55;
      }
      ant.carrying = 'none';
      assignWorkerTask(ant, ctx);
    }
  } else if (ant.task === 'tending_brood') {
    const nursery = ctx.chambers[1] || ctx.chambers[0];
    if (ant.carrying === 'none') {
      const candidate = ctx.brood.find((b) => {
        if (b.carriedByAntId !== null || dist(ant.x, ant.y, b.x, b.y) >= 4.8) return false;
        const ideal = selectThermoregulationChamber(b, ctx.chambers, ctx.fields, ctx.temperatureC);
        return ideal !== null && dist(b.x, b.y, ideal.x, ideal.y) > 16;
      });
      if (candidate) {
        const ideal =
          selectThermoregulationChamber(candidate, ctx.chambers, ctx.fields, ctx.temperatureC) ||
          nursery;
        candidate.carriedByAntId = ant.id;
        ant.carrying = 'brood';
        ant.task = 'carrying_brood';
        ant.targetX = ideal.x;
        ant.targetY = ideal.y;
        ant.logMessage =
          candidate.stage === 'pupa' && ideal.y < nursery.y - 10
            ? `Thermoregulating pupa: moving to warmer upper ${ideal.name}.`
            : `Carrying ${candidate.stage} gently in mandibles to ${ideal.name}.`;
      }
    }
    if (ant.stateTimer <= 0 && ant.task === 'tending_brood') {
      assignWorkerTask(ant, ctx);
    } else if (
      dist(ant.x, ant.y, ant.targetX, ant.targetY) < 3.4 &&
      ant.task === 'tending_brood'
    ) {
      ant.targetX = nursery.x + (ctx.rng() - 0.5) * 10;
      ant.targetY = ctx.terrain.findFloorY(ant.targetX, nursery.y) - 1.0;
    }
  } else if (ant.task === 'tending_fungus') {
    const fungus = ctx.chambers.find((c) => c.kind === 'fungus') || ctx.chambers[0];
    if (ctx.leafMulchStock > 0 && dist(ant.x, ant.y, fungus.x, fungus.y) < 11) {
      ctx.onMulchLeaf(dt * 0.45);
      ant.mandibleOpen = 0.65;
      ant.logMessage = 'Mulching harvested leaf fragments into living Leucoagaricus mycelium.';
    }
    if (ant.stateTimer <= 0) {
      assignWorkerTask(ant, ctx);
    } else if (dist(ant.x, ant.y, ant.targetX, ant.targetY) < 3.4) {
      ant.targetX = fungus.x + (ctx.rng() - 0.5) * 8;
      ant.targetY = ctx.terrain.findFloorY(ant.targetX, fungus.y) - 1.0;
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
      const cxMid = ctx.nav.findNearestEntranceX(ant.x);
      const hubs = [
        { x: cxMid, y: ctx.terrain.getSurfaceY(cxMid) - 0.75 },
        { x: ctx.chambers[0].x, y: ctx.chambers[0].y },
        { x: ctx.chambers[1].x, y: ctx.chambers[1].y },
        { x: ctx.chambers[2].x, y: ctx.chambers[2].y },
      ];
      const pick = hubs[Math.floor(ctx.rng() * hubs.length)];
      ant.targetX = pick.x + (ctx.rng() - 0.5) * 4;
      ant.targetY = pick.y + (ctx.rng() - 0.5) * 2.5;
      ant.stateTimer = 7 + ctx.rng() * 9;
      ant.logMessage = 'Patrolling upper gallery shafts and defending nest perimeter.';
    }
  } else if (ant.task === 'digging') {
    if (ant.stateTimer <= 0) {
      assignWorkerTask(ant, ctx);
    }
  }

  return false;
}

/** Detect nearby face-to-face workers for authentic mouth-to-mouth Trophallaxis via O(1) spatial hash */
export function checkTrophallaxisEncounters(
  ants: AntEntity[],
  spatialHash: SpatialHash,
  elapsedSimSeconds: number,
  onExchange: (particle: SoilParticle) => void
): void {
  const n = ants.length;
  if (n < 4) return;
  const rawIdx = Math.floor(Math.max(0, elapsedSimSeconds) * 30);
  const startIdx = ((rawIdx % n) + n) % n;

  // 1. Prioritize Queen trophallaxis whenever a well-fed nurse is nearby (O(1) spatial lookup)
  const queen = ants.find((a) => a.caste === 'queen');
  if (queen && queen.crop < 0.88) {
    const minD2 = 0.8 * 0.8;
    spatialHash.forEachInRadius(queen.x, queen.y, 5.5, (donor, _dx, _dy, d2) => {
      if (
        d2 <= minD2 ||
        donor.caste === 'queen' ||
        donor.task === 'trophallaxis' ||
        donor.carrying !== 'none' ||
        donor.crop < 0.55
      ) {
        return false;
      }

      donor.task = 'trophallaxis';
      donor.partnerId = queen.id;
      donor.stateTimer = 1.6;
      donor.targetX = queen.x;
      donor.targetY = queen.y;
      donor.vx = 0;
      donor.vy = 0;
      donor.mandibleOpen = 0.75;
      donor.logMessage = 'Feeding the Royal Queen via mouth-to-mouth trophallaxis.';

      const transfer = Math.min(0.24, Math.max(0.08, donor.crop - 0.25));
      donor.crop = Math.max(0.15, donor.crop - transfer * 0.75);
      queen.crop = Math.min(1, queen.crop + transfer);

      onExchange({
        x: (donor.x + queen.x) * 0.5,
        y: (donor.y + queen.y) * 0.5,
        z: (donor.z + queen.z) * 0.5,
        vx: 0,
        vy: -1.5,
        vz: 0,
        life: 0,
        maxLife: 0.7,
        color: 0xf59e0b,
        size: 0.24,
        kind: 'nectar',
      });
      return true;
    });
  }

  const minPairD2 = 1.2 * 1.2;
  for (let k = 0; k < 6; k++) {
    const a = ants[(startIdx + k) % n];
    if (!a) continue;
    if (
      a.caste === 'queen' ||
      a.task === 'trophallaxis' ||
      a.carrying !== 'none' ||
      a.crop < 0.72
    ) {
      continue;
    }

    spatialHash.forEachInRadius(a.x, a.y, 4.5, (b, _dx, _dy, d2) => {
      if (d2 <= minPairD2 || b.id === a.id || b.task === 'trophallaxis') return false;
      if (b.crop > 0.42 && b.caste !== 'queen') return false;
      if (b.caste === 'queen' && b.crop > 0.85) return false;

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

      const avg = Math.min(1, (a.crop + b.crop) * 0.52);
      a.crop = avg;
      b.crop = Math.min(1, avg + 0.12);

      onExchange({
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
      return true;
    });
  }
}
