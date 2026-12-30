import { updateSmoothSurfaceNormal3D } from './AntLocomotion';
import { findChamberByKind } from './chambers';
import { GRID_D, GRID_H, GRID_W, SPECIES_MAP, SURFACE_BASE_Y } from './config';
import { FieldSystem } from './FieldSystem';
import { clamp, dist3 } from './math';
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
  onDepositSoilMound: (entranceX: number, entranceZ: number) => void;
  onAntDied: (ant: AntEntity) => void;
}

const alarmGradTmp = { dx: 0, dy: 0, dz: 0 };

/** Species-specific circadian foraging rhythm multiplier */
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

/** Chooses optimal 3D chamber for brood thermoregulation & microclimate care */
export function selectThermoregulationChamber(
  brood: BroodItem,
  chambers: Chamber[],
  fields: FieldSystem,
  temperatureC: number
): Chamber | null {
  const nursery =
    findChamberByKind(chambers, 'nursery', 1) ?? findChamberByKind(chambers, 'queen', 0);
  if (!nursery) return null;

  if (brood.stage === 'pupa' && temperatureC >= 23.4) {
    let bestUpper: Chamber | null = null;
    for (const c of chambers) {
      if (c.kind === 'excavated' && c.y < nursery.y - 6) {
        const m = fields.sampleMoisture(c.x, c.y, c.z);
        if (m < 0.78 && (!bestUpper || c.y < bestUpper.y)) {
          bestUpper = c;
        }
      }
    }
    if (bestUpper) return bestUpper;
  }

  if (brood.stage === 'larva') {
    const nurseryMoist = fields.sampleMoisture(nursery.x, nursery.y, nursery.z);
    if (nurseryMoist < 0.45) {
      const queen = chambers.find((c) => c.kind === 'queen');
      if (queen && fields.sampleMoisture(queen.x, queen.y, queen.z) > nurseryMoist + 0.08) {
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
  z: number,
  rng: RngFn
): AntEntity {
  const yaw = rng() * Math.PI * 2;
  const dirX = Math.cos(yaw);
  const dirZ = Math.sin(yaw);
  return {
    id,
    caste,
    role,
    x,
    y,
    z,
    vx: dirX * 1.5,
    vy: 0,
    vz: dirZ * 1.5,
    angle: yaw,
    dirX,
    dirY: 0,
    dirZ,
    normX: 0,
    normY: -1,
    normZ: 0,
    wallSlideDir: rng() < 0.5 ? 1 : -1,
    stuckTimer: 0,
    anchorX: x,
    anchorY: y,
    anchorZ: z,
    speedNorm: 0.5,
    task: caste === 'queen' ? 'laying_eggs' : caste === 'major' ? 'patrolling' : 'foraging',
    carrying: 'none',
    crop: 0.45 + rng() * 0.45,
    energy: 0.72 + rng() * 0.28,
    sclerotization: 1.0,
    ageHours: 24 + rng() * 140,
    targetX: x,
    targetY: y,
    targetZ: z,
    legPhase: rng() * Math.PI * 2,
    antennaPhase: rng() * Math.PI * 2,
    mandibleOpen: 0,
    stateTimer: 2 + rng() * 6,
    partnerId: null,
    logMessage: 'Exploring 3D subterranean gallery.',
  };
}

export function assignWorkerTask(ant: AntEntity, ctx: BehaviorContext): void {
  const spec = SPECIES_MAP[ctx.speciesId];

  const unclaimedWaste = ctx.wasteItems.find((w) => !w.inCompost && w.carriedByAntId === null);
  if (unclaimedWaste && ctx.rng() < 0.55) {
    ant.role = 'nurse';
    ant.task = 'carrying_waste';
    ant.targetX = unclaimedWaste.x;
    ant.targetY = unclaimedWaste.y;
    ant.targetZ = unclaimedWaste.z;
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
      ant.targetZ = drop.z;
    } else {
      const sx = 6 + ctx.rng() * (GRID_W - 12);
      const sz = 6 + ctx.rng() * (GRID_D - 12);
      ant.targetX = sx;
      ant.targetZ = sz;
      ant.targetY = ctx.terrain.getSurfaceY(sx, sz) - 0.35;
    }
    ant.logMessage = 'Following 3D foraging pheromone plume toward surface terrain.';
  } else if (r < forageProb + digProb) {
    ant.role = 'excavator';
    ant.task = 'digging';
    const chamber = ctx.chambers[Math.floor(ctx.rng() * ctx.chambers.length)];
    ant.targetX = clamp(chamber.x + (ctx.rng() - 0.5) * 20, 6, GRID_W - 6);
    ant.targetY = clamp(chamber.y + (ctx.rng() - 0.35) * 14, SURFACE_BASE_Y + 6, GRID_H - 7);
    ant.targetZ = clamp(chamber.z + (ctx.rng() - 0.5) * 20, 6, GRID_D - 6);
    ant.logMessage = `Expanding 3D subterranean gallery near ${chamber.name}.`;
  } else {
    ant.role = 'nurse';
    const queenChamber = findChamberByKind(ctx.chambers, 'queen', 0)!;
    const nursery = findChamberByKind(ctx.chambers, 'nursery', 1) ?? queenChamber;
    const strayEgg = ctx.brood.find(
      (b) =>
        b.carriedByAntId === null &&
        dist3(b.x, b.y, b.z, queenChamber.x, queenChamber.y, queenChamber.z) < 9 &&
        dist3(b.x, b.y, b.z, nursery.x, nursery.y, nursery.z) > 12
    );
    const thermoCandidate = ctx.brood.find((b) => {
      if (b.carriedByAntId !== null) return false;
      const ideal = selectThermoregulationChamber(b, ctx.chambers, ctx.fields, ctx.temperatureC);
      return ideal !== null && dist3(b.x, b.y, b.z, ideal.x, ideal.y, ideal.z) > 12;
    });

    if (ctx.queenCrop < 0.72 && ant.crop >= 0.55 && ctx.rng() < 0.65) {
      ant.task = 'tending_brood';
      ant.targetX = clamp(queenChamber.x + (ctx.rng() - 0.5) * 4, 3, GRID_W - 4);
      ant.targetZ = clamp(queenChamber.z + (ctx.rng() - 0.5) * 4, 3, GRID_D - 4);
      ant.targetY = ctx.terrain.findFloorY(ant.targetX, queenChamber.y, ant.targetZ) - 0.8;
      ant.logMessage = 'Bringing liquid crop nectar to feed the Royal Queen.';
    } else if (strayEgg && ctx.rng() < 0.55) {
      ant.task = 'tending_brood';
      ant.targetX = strayEgg.x;
      ant.targetY = strayEgg.y;
      ant.targetZ = strayEgg.z;
      ant.logMessage = 'Moving to Royal Chamber to carry newly laid egg to Brood Nursery.';
    } else if (thermoCandidate && ctx.rng() < 0.45) {
      ant.task = 'tending_brood';
      ant.targetX = thermoCandidate.x;
      ant.targetY = thermoCandidate.y;
      ant.targetZ = thermoCandidate.z;
      ant.logMessage = `Sensing brood microclimate; moving to thermoregulate ${thermoCandidate.stage}.`;
    } else if (spec.hasFungusGarden && (ctx.leafMulchStock > 0.5 || ctx.rng() < 0.35)) {
      const fungus = ctx.chambers.find((c) => c.kind === 'fungus') || nursery;
      ant.task = 'tending_fungus';
      ant.targetX = clamp(fungus.x + (ctx.rng() - 0.5) * 5, 3, GRID_W - 4);
      ant.targetZ = clamp(fungus.z + (ctx.rng() - 0.5) * 5, 3, GRID_D - 4);
      ant.targetY = ctx.terrain.findFloorY(ant.targetX, fungus.y, ant.targetZ) - 0.8;
      ant.logMessage = 'Cultivating symbiotic Leucoagaricus mycelium in Fungus Garden.';
    } else {
      ant.task = 'tending_brood';
      ant.targetX = clamp(nursery.x + (ctx.rng() - 0.5) * 6, 3, GRID_W - 4);
      ant.targetZ = clamp(nursery.z + (ctx.rng() - 0.5) * 6, 3, GRID_D - 4);
      ant.targetY = ctx.terrain.findFloorY(ant.targetX, nursery.y, ant.targetZ) - 0.8;
      ant.logMessage = 'Grooming larvae and regulating brood nursery microclimate.';
    }
  }
  ant.stateTimer = 8 + ctx.rng() * 14;
}

export function stepAntBehavior(ant: AntEntity, dt: number, ctx: BehaviorContext): boolean {
  const spec = SPECIES_MAP[ctx.speciesId];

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

    if (ant.energy < 0.88 && ant.crop > 0.14) {
      const cropBurn = Math.min(ant.crop - 0.12, 0.006 * dt);
      ant.crop -= cropBurn;
      ant.energy = Math.min(1, ant.energy + cropBurn * 1.45);
    }

    const storageChamber =
      (spec.hasFungusGarden
        ? findChamberByKind(ctx.chambers, 'fungus')
        : findChamberByKind(ctx.chambers, 'granary')) ?? findChamberByKind(ctx.chambers, 'granary', 2);
    const hasColonyFood =
      ctx.nectarPct > 14 ||
      ctx.seedsPct > 14 ||
      (spec.hasFungusGarden && ctx.fungusBiomassPct > 16);
    if (
      storageChamber &&
      hasColonyFood &&
      dist3(ant.x, ant.y, ant.z, storageChamber.x, storageChamber.y, storageChamber.z) < 7.5
    ) {
      if (ant.crop < 0.72) ant.crop = Math.min(0.82, ant.crop + 0.32 * dt);
      if (ant.energy < 0.92) ant.energy = Math.min(1, ant.energy + 0.25 * dt);
    }

    const colonyStarving =
      ctx.nectarPct < 12 &&
      ctx.seedsPct < 12 &&
      (!spec.hasFungusGarden || ctx.fungusBiomassPct < 14);
    if (ant.crop <= 0.12 && colonyStarving) {
      ant.energy = Math.max(0, ant.energy - 0.014 * dt);
      ant.ageHours += dt * 0.45;
    }

    if (ant.energy <= 0 || ant.ageHours >= spec.maxLifespanHours) {
      ctx.onAntDied(ant);
      return true;
    }
  }

  // Trophallaxis pause (face-to-face in 3D)
  if (ant.task === 'trophallaxis') {
    ant.stateTimer -= dt;
    ant.vx = 0;
    ant.vy = 0;
    ant.vz = 0;
    ant.speedNorm = 0.04;
    ant.mandibleOpen = 0.65 + Math.sin(ant.antennaPhase) * 0.2;
    const fx = ant.targetX - ant.x;
    const fy = ant.targetY - ant.y;
    const fz = ant.targetZ - ant.z;
    const fl = Math.hypot(fx, fy, fz);
    if (fl > 1e-4) {
      const blend = Math.min(1, dt * 6);
      ant.dirX += (fx / fl - ant.dirX) * blend;
      ant.dirY += (fy / fl - ant.dirY) * blend;
      ant.dirZ += (fz / fl - ant.dirZ) * blend;
      const dl = Math.hypot(ant.dirX, ant.dirY, ant.dirZ) || 1;
      ant.dirX /= dl;
      ant.dirY /= dl;
      ant.dirZ /= dl;
    }
    updateSmoothSurfaceNormal3D(ant, dt, ctx.terrain);
    if (ant.stateTimer <= 0) {
      ant.partnerId = null;
      if (ant.caste === 'major') ant.task = 'patrolling';
      else assignWorkerTask(ant, ctx);
    }
    return true;
  }

  // Queen paces regally firmly grounded on the 3D Royal Chamber floor
  if (ant.caste === 'queen') {
    const qc = findChamberByKind(ctx.chambers, 'queen', 0);
    if (!qc) return true;
    ant.stateTimer -= dt;
    if (ant.stateTimer <= 0) {
      ant.targetX = clamp(qc.x + (ctx.rng() - 0.5) * 5.5, 3, GRID_W - 4);
      ant.targetZ = clamp(qc.z + (ctx.rng() - 0.5) * 4.2, 3, GRID_D - 4);
      ant.targetY = ctx.terrain.findFloorY(ant.targetX, qc.y, ant.targetZ) - 0.38;
      ant.stateTimer = 5 + ctx.rng() * 7;
    }
    const dx = ant.targetX - ant.x;
    const dz = ant.targetZ - ant.z;
    const dXZ = Math.hypot(dx, dz);
    if (dXZ > 0.6) {
      const spd = 1.2 * dt;
      const nx = ant.x + (dx / dXZ) * spd;
      const nz = ant.z + (dz / dXZ) * spd;
      const ny = ctx.terrain.findFloorY(nx, qc.y, nz) - 0.38;
      if (ctx.terrain.isAir(nx, ny, nz)) {
        const moved = dist3(ant.x, ant.y, ant.z, nx, ny, nz);
        if (moved > 1e-4) {
          const blend = Math.min(1, dt * 5);
          ant.dirX += ((nx - ant.x) / moved - ant.dirX) * blend;
          ant.dirY += ((ny - ant.y) / moved - ant.dirY) * blend;
          ant.dirZ += ((nz - ant.z) / moved - ant.dirZ) * blend;
          const dl = Math.hypot(ant.dirX, ant.dirY, ant.dirZ) || 1;
          ant.dirX /= dl;
          ant.dirY /= dl;
          ant.dirZ /= dl;
        }
        ant.x = nx;
        ant.y = ny;
        ant.z = nz;
        ant.legPhase += moved * 4.2;
        ant.speedNorm = 0.45;
      } else {
        ant.speedNorm = 0.04;
      }
    } else {
      const restY = ctx.terrain.findFloorY(ant.x, ant.y, ant.z) - 0.38;
      ant.y += (restY - ant.y) * Math.min(1, dt * 6);
      ant.speedNorm = 0.04;
    }
    updateSmoothSurfaceNormal3D(ant, dt, ctx.terrain);
    return true;
  }

  ant.stateTimer -= dt;

  // Dynamic 3D alarm pheromone detection for Major Soldiers
  if (ant.caste === 'major' && ant.task !== 'alarm_response') {
    const localAlarm = ctx.fields.samplePheromone(ant.x, ant.y, ant.z, 'alarm');
    if (localAlarm > 0.12) {
      ant.task = 'alarm_response';
      ant.stateTimer = 7.5;
      ant.mandibleOpen = 1;
      if (ctx.fields.sampleGradient3D(ant.x, ant.y, ant.z, 'alarm', alarmGradTmp, 3.0, 0.035)) {
        ant.targetX = clamp(ant.x + alarmGradTmp.dx * 12, 4, GRID_W - 4);
        ant.targetY = clamp(ant.y + alarmGradTmp.dy * 12, SURFACE_BASE_Y - 1, GRID_H - 4);
        ant.targetZ = clamp(ant.z + alarmGradTmp.dz * 12, 4, GRID_D - 4);
      }
      ant.logMessage = 'Detected diffusing 3D alarm pheromone plume; mobilizing to defend!';
    }
  }

  // --- TASK STATE MACHINE ---
  if (ant.task === 'foraging') {
    for (const drop of ctx.foodDrops) {
      if (drop.amount > 0 && dist3(ant.x, ant.y, ant.z, drop.x, drop.y, drop.z) < 3.6) {
        drop.amount = Math.max(0, drop.amount - 2);
        ant.carrying = drop.kind;
        ant.crop = Math.min(1, ant.crop + 0.55);
        ant.energy = Math.min(1, ant.energy + 0.22);
        ant.mandibleOpen = 0.8;
        ant.task = 'returning_food';
        const granary =
          findChamberByKind(ctx.chambers, 'granary', 2) ?? findChamberByKind(ctx.chambers, 'queen', 0)!;
        const dest =
          drop.kind === 'leaf' && spec.hasFungusGarden
            ? findChamberByKind(ctx.chambers, 'fungus') ?? granary
            : granary;
        ant.targetX = dest.x;
        ant.targetY = dest.y;
        ant.targetZ = dest.z;
        ant.logMessage = `Hauling harvested ${drop.kind} along 3D pheromone trail to ${dest.name}.`;
        break;
      }
    }
    if (ant.stateTimer <= 0 && ant.task === 'foraging') {
      assignWorkerTask(ant, ctx);
    }
  } else if (ant.task === 'returning_food') {
    const granary =
      findChamberByKind(ctx.chambers, 'granary', 2) ?? findChamberByKind(ctx.chambers, 'queen', 0)!;
    const dest =
      ant.carrying === 'leaf' && spec.hasFungusGarden
        ? findChamberByKind(ctx.chambers, 'fungus') ?? granary
        : granary;
    ctx.fields.depositPheromone(ant.x, ant.y, ant.z, 'food', 0.36 * dt * 8);

    if (dist3(ant.x, ant.y, ant.z, dest.x, dest.y, dest.z) < 5.5) {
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
    const ent = ctx.nav.findNearestEntrance(ant.x, ant.z);
    const entY = ctx.terrain.getSurfaceY(ent.x, ent.z) - 0.5;
    if (
      ant.y <= ctx.terrain.getSurfaceY(ant.x, ant.z) + 0.55 ||
      dist3(ant.x, ant.y, ant.z, ent.x, entY, ent.z) < 3.6
    ) {
      ctx.onDepositSoilMound(ent.x, ent.z);
      ant.carrying = 'none';
      assignWorkerTask(ant, ctx);
    }
  } else if (ant.task === 'carrying_waste') {
    const compost = ctx.chambers.find((c) => c.kind === 'compost');
    if (ant.carrying === 'none') {
      const targetWaste = ctx.wasteItems.find(
        (w) =>
          !w.inCompost &&
          w.carriedByAntId === null &&
          dist3(ant.x, ant.y, ant.z, w.x, w.y, w.z) < 4.0
      );
      if (targetWaste) {
        targetWaste.carriedByAntId = ant.id;
        ant.carrying = 'waste';
        ant.mandibleOpen = 0.75;
        if (compost) {
          ant.targetX = compost.x;
          ant.targetY = compost.y;
          ant.targetZ = compost.z;
          ant.logMessage = `Performing necrophoresis: hauling deceased ant to ${compost.name}.`;
        } else {
          const ent = ctx.nav.findNearestEntrance(ant.x, ant.z);
          ant.targetX = ent.x;
          ant.targetZ = ent.z;
          ant.targetY = ctx.terrain.getSurfaceY(ent.x, ent.z) - 0.5;
          ant.logMessage = 'Carrying organic refuse to exterior surface perimeter.';
        }
      } else if (ant.stateTimer <= 0) {
        assignWorkerTask(ant, ctx);
      } else {
        const nextWaste = ctx.wasteItems.find((w) => !w.inCompost && w.carriedByAntId === null);
        if (nextWaste) {
          ant.targetX = nextWaste.x;
          ant.targetY = nextWaste.y;
          ant.targetZ = nextWaste.z;
        } else {
          assignWorkerTask(ant, ctx);
        }
      }
    } else {
      const carriedWaste = ctx.wasteItems.find((w) => w.carriedByAntId === ant.id);
      if (carriedWaste) {
        carriedWaste.x = ant.x + ant.dirX * 1.0;
        carriedWaste.y = ant.y + ant.dirY * 1.0;
        carriedWaste.z = ant.z + ant.dirZ * 1.0;
      }
      const reachedDest = compost
        ? dist3(ant.x, ant.y, ant.z, compost.x, compost.y, compost.z) < 5.5
        : ant.y <= ctx.terrain.getSurfaceY(ant.x, ant.z) + 0.65;
      if (reachedDest || !carriedWaste) {
        if (carriedWaste) {
          carriedWaste.carriedByAntId = null;
          carriedWaste.inCompost = true;
          if (compost) {
            carriedWaste.x = clamp(compost.x + (ctx.rng() - 0.5) * 5, 3, GRID_W - 4);
            carriedWaste.z = clamp(compost.z + (ctx.rng() - 0.5) * 5, 3, GRID_D - 4);
            carriedWaste.y = ctx.terrain.findFloorY(carriedWaste.x, compost.y, carriedWaste.z) - 0.4;
          } else {
            carriedWaste.x = clamp(ant.x + (ctx.rng() - 0.5) * 4, 4, GRID_W - 4);
            carriedWaste.z = clamp(ant.z + (ctx.rng() - 0.5) * 4, 4, GRID_D - 4);
            carriedWaste.y = ctx.terrain.getSurfaceY(carriedWaste.x, carriedWaste.z) - 0.35;
          }
        }
        ant.carrying = 'none';
        assignWorkerTask(ant, ctx);
      }
    }
  } else if (ant.task === 'carrying_brood') {
    const fallbackNursery =
      findChamberByKind(ctx.chambers, 'nursery', 1) ?? findChamberByKind(ctx.chambers, 'queen', 0)!;
    let destChamber = fallbackNursery;
    let bestD = Infinity;
    for (const c of ctx.chambers) {
      const d = dist3(ant.targetX, ant.targetY, ant.targetZ, c.x, c.y, c.z);
      if (d < bestD) {
        bestD = d;
        destChamber = c;
      }
    }
    const carried = ctx.brood.find((b) => b.carriedByAntId === ant.id);
    if (carried) {
      carried.x = ant.x + ant.dirX * 1.0;
      carried.y = ant.y + ant.dirY * 1.0;
      carried.z = ant.z + ant.dirZ * 1.0;
    }
    if (dist3(ant.x, ant.y, ant.z, destChamber.x, destChamber.y, destChamber.z) < 5.5 || !carried) {
      if (carried) {
        carried.carriedByAntId = null;
        carried.x = clamp(destChamber.x + (ctx.rng() - 0.5) * 5, 3, GRID_W - 4);
        carried.z = clamp(destChamber.z + (ctx.rng() - 0.5) * 5, 3, GRID_D - 4);
        carried.y = ctx.terrain.findFloorY(carried.x, destChamber.y, carried.z) - 0.4;
      }
      ant.carrying = 'none';
      assignWorkerTask(ant, ctx);
    }
  } else if (ant.task === 'tending_brood') {
    const nursery =
      findChamberByKind(ctx.chambers, 'nursery', 1) ?? findChamberByKind(ctx.chambers, 'queen', 0)!;
    if (ant.carrying === 'none') {
      const candidate = ctx.brood.find((b) => {
        if (b.carriedByAntId !== null || dist3(ant.x, ant.y, ant.z, b.x, b.y, b.z) >= 3.8) return false;
        const ideal = selectThermoregulationChamber(b, ctx.chambers, ctx.fields, ctx.temperatureC);
        return ideal !== null && dist3(b.x, b.y, b.z, ideal.x, ideal.y, ideal.z) > 11;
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
        ant.targetZ = ideal.z;
        ant.logMessage =
          candidate.stage === 'pupa' && ideal.y < nursery.y - 6
            ? `Thermoregulating pupa: moving to warmer upper ${ideal.name}.`
            : `Carrying ${candidate.stage} gently in mandibles to ${ideal.name}.`;
      }
    }
    if (ant.stateTimer <= 0 && ant.task === 'tending_brood') {
      assignWorkerTask(ant, ctx);
    } else if (
      dist3(ant.x, ant.y, ant.z, ant.targetX, ant.targetY, ant.targetZ) < 2.8 &&
      ant.task === 'tending_brood'
    ) {
      ant.targetX = clamp(nursery.x + (ctx.rng() - 0.5) * 6, 3, GRID_W - 4);
      ant.targetZ = clamp(nursery.z + (ctx.rng() - 0.5) * 6, 3, GRID_D - 4);
      ant.targetY = ctx.terrain.findFloorY(ant.targetX, nursery.y, ant.targetZ) - 0.8;
    }
  } else if (ant.task === 'tending_fungus') {
    const fungus =
      findChamberByKind(ctx.chambers, 'fungus') ?? findChamberByKind(ctx.chambers, 'queen', 0)!;
    if (ctx.leafMulchStock > 0 && dist3(ant.x, ant.y, ant.z, fungus.x, fungus.y, fungus.z) < 8) {
      ctx.onMulchLeaf(dt * 0.45);
      ant.mandibleOpen = 0.65;
      ant.logMessage = 'Mulching harvested leaf fragments into living Leucoagaricus mycelium.';
    }
    if (ant.stateTimer <= 0) {
      assignWorkerTask(ant, ctx);
    } else if (dist3(ant.x, ant.y, ant.z, ant.targetX, ant.targetY, ant.targetZ) < 2.8) {
      ant.targetX = clamp(fungus.x + (ctx.rng() - 0.5) * 5, 3, GRID_W - 4);
      ant.targetZ = clamp(fungus.z + (ctx.rng() - 0.5) * 5, 3, GRID_D - 4);
      ant.targetY = ctx.terrain.findFloorY(ant.targetX, fungus.y, ant.targetZ) - 0.8;
    }
  } else if (ant.task === 'alarm_response') {
    ant.mandibleOpen = 0.9;
    if (ant.stateTimer <= 0 || dist3(ant.x, ant.y, ant.z, ant.targetX, ant.targetY, ant.targetZ) < 4.0) {
      ant.task = 'patrolling';
      ant.stateTimer = 6;
      ant.logMessage = 'Threat cleared; resuming entrance perimeter patrol.';
    }
  } else if (ant.task === 'patrolling') {
    if (ant.stateTimer <= 0 || dist3(ant.x, ant.y, ant.z, ant.targetX, ant.targetY, ant.targetZ) < 4.2) {
      const ent = ctx.nav.findNearestEntrance(ant.x, ant.z);
      const queenHub = findChamberByKind(ctx.chambers, 'queen', 0);
      const nurseryHub = findChamberByKind(ctx.chambers, 'nursery', 1);
      const granaryHub = findChamberByKind(ctx.chambers, 'granary', 2);
      const hubs: Array<{ x: number; y: number; z: number }> = [
        { x: ent.x, y: ctx.terrain.getSurfaceY(ent.x, ent.z) - 0.55, z: ent.z },
      ];
      if (queenHub) hubs.push({ x: queenHub.x, y: queenHub.y, z: queenHub.z });
      if (nurseryHub) hubs.push({ x: nurseryHub.x, y: nurseryHub.y, z: nurseryHub.z });
      if (granaryHub) hubs.push({ x: granaryHub.x, y: granaryHub.y, z: granaryHub.z });
      const pick = hubs[Math.floor(ctx.rng() * hubs.length)];
      ant.targetX = clamp(pick.x + (ctx.rng() - 0.5) * 3, 3, GRID_W - 4);
      ant.targetY = pick.y + (ctx.rng() - 0.5) * 1.8;
      ant.targetZ = clamp(pick.z + (ctx.rng() - 0.5) * 3, 3, GRID_D - 4);
      ant.stateTimer = 7 + ctx.rng() * 9;
      ant.logMessage = 'Patrolling 3D gallery shafts and defending nest perimeter.';
    }
  } else if (ant.task === 'digging') {
    if (ant.stateTimer <= 0) {
      assignWorkerTask(ant, ctx);
    }
  }

  return false;
}

/** Detect nearby face-to-face workers in 3D for authentic mouth-to-mouth Trophallaxis */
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

  const queen = ants.find((a) => a.caste === 'queen');
  if (queen && queen.crop < 0.88) {
    let feeder: AntEntity | null = null;
    spatialHash.forEachInRadius(queen.x, queen.y, queen.z, 4.2, (other) => {
      if (
        other.id !== queen.id &&
        other.caste === 'minor' &&
        other.task !== 'trophallaxis' &&
        other.carrying === 'none' &&
        other.crop >= 0.48 &&
        other.crop - queen.crop > 0.08
      ) {
        feeder = other;
        return true;
      }
      return false;
    });
    if (feeder) {
      const f = feeder as AntEntity;
      const transfer = Math.min(0.28, (f.crop - 0.25) * 0.65);
      if (transfer > 0.04) {
        f.crop = Math.max(0.22, f.crop - transfer);
        queen.crop = Math.min(1, queen.crop + transfer * 1.15);
        f.task = 'trophallaxis';
        f.stateTimer = 1.6;
        f.partnerId = queen.id;
        f.targetX = queen.x;
        f.targetY = queen.y;
        f.targetZ = queen.z;
        f.logMessage = 'Feeding Royal Queen via mouth-to-mouth trophallaxis!';
        queen.logMessage = 'Receiving liquid crop nectar from attending nurse.';
        onExchange({
          x: (f.x + queen.x) * 0.5,
          y: (f.y + queen.y) * 0.5 - 0.3,
          z: (f.z + queen.z) * 0.5,
          vx: 0,
          vy: -1.8,
          vz: 0,
          life: 0,
          maxLife: 0.9,
          color: 0xf59e0b,
          size: 0.16,
          kind: 'nectar',
        });
        return;
      }
    }
  }

  for (let offset = 0; offset < 6; offset++) {
    const a = ants[(startIdx + offset) % n];
    if (a.caste === 'queen' || a.task === 'trophallaxis' || a.carrying !== 'none') continue;
    if (a.crop < 0.62) continue;

    let partner: AntEntity | null = null;
    spatialHash.forEachInRadius(a.x, a.y, a.z, 2.8, (b) => {
      if (
        b.id !== a.id &&
        b.caste !== 'queen' &&
        b.task !== 'trophallaxis' &&
        b.carrying === 'none' &&
        a.crop - b.crop >= 0.32
      ) {
        partner = b;
        return true;
      }
      return false;
    });

    if (partner) {
      const b = partner as AntEntity;
      const avgCrop = (a.crop + b.crop) * 0.5;
      a.crop = avgCrop;
      b.crop = avgCrop;
      a.task = 'trophallaxis';
      b.task = 'trophallaxis';
      a.stateTimer = 1.6;
      b.stateTimer = 1.6;
      a.partnerId = b.id;
      b.partnerId = a.id;
      a.targetX = b.x;
      a.targetY = b.y;
      a.targetZ = b.z;
      b.targetX = a.x;
      b.targetY = a.y;
      b.targetZ = a.z;
      a.logMessage = `Exchanging liquid crop nectar via trophallaxis with #${b.id}.`;
      b.logMessage = `Receiving liquid crop nectar via trophallaxis from #${a.id}.`;
      onExchange({
        x: (a.x + b.x) * 0.5,
        y: (a.y + b.y) * 0.5 - 0.3,
        z: (a.z + b.z) * 0.5,
        vx: 0,
        vy: -1.8,
        vz: 0,
        life: 0,
        maxLife: 0.85,
        color: 0xf59e0b,
        size: 0.14,
        kind: 'nectar',
      });
      break;
    }
  }
}
