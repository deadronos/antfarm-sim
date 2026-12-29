import { GRID_H, GRID_W, SPECIES_MAP, SURFACE_BASE_Y } from './config';
import { updateSmoothRenderFlip } from './AntLocomotion';
import { FieldSystem } from './FieldSystem';
import { clamp, dist, turnToward } from './math';
import { NavFlowFields } from './NavFlowFields';
import { RngFn } from './prng';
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
} from './types';

export interface BehaviorContext {
  speciesId: SpeciesId;
  focus: ColonyFocus;
  chambers: Chamber[];
  foodDrops: FoodDrop[];
  brood: BroodItem[];
  terrain: TerrainGrid;
  fields: FieldSystem;
  nav: NavFlowFields;
  rng: RngFn;
  onDeliverFood: (kind: FoodKind) => void;
  onDepositSoilMound: (entranceX: number) => void;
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
  const r = ctx.rng();
  const forageProb = ctx.focus === 'forage' ? 0.65 : ctx.focus === 'excavate' ? 0.2 : 0.44;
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
    if (strayEgg && ctx.rng() < 0.55) {
      ant.task = 'tending_brood';
      ant.targetX = strayEgg.x;
      ant.targetY = strayEgg.y;
      ant.logMessage = 'Moving to Royal Chamber to carry newly laid egg to Brood Nursery.';
    } else if (spec.hasFungusGarden && ctx.rng() < 0.35) {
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

  // Aging & callow chitin darkening (sclerotization)
  ant.ageHours += dt * 0.063;
  if (ant.sclerotization < 1) {
    ant.sclerotization = Math.min(1, ant.sclerotization + dt * 0.015);
  }
  ant.crop = Math.max(0.08, ant.crop - dt * 0.004);
  ant.antennaPhase += dt * (ant.task === 'trophallaxis' ? 18 : 7.5);
  ant.mandibleOpen = Math.max(0, ant.mandibleOpen - dt * 1.2);

  // Trophallaxis pause (nose-to-nose liquid food sharing with smooth face-turning)
  if (ant.task === 'trophallaxis') {
    ant.stateTimer -= dt;
    ant.vx = 0;
    ant.vy = 0;
    ant.speedNorm = 0.04;
    ant.mandibleOpen = 0.65 + Math.sin(ant.antennaPhase) * 0.2;
    const desiredFace = Math.atan2(ant.targetY - ant.y, ant.targetX - ant.x);
    ant.angle = turnToward(ant.angle, desiredFace, 5.0 * dt);
    updateSmoothRenderFlip(ant, dt);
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
    updateSmoothRenderFlip(ant, dt);
    return true;
  }

  ant.stateTimer -= dt;

  // --- TASK STATE MACHINE ---
  if (ant.task === 'foraging') {
    for (const drop of ctx.foodDrops) {
      if (drop.amount > 0 && dist(ant.x, ant.y, drop.x, drop.y) < 4.5) {
        drop.amount = Math.max(0, drop.amount - 2);
        ant.carrying = drop.kind;
        ant.crop = Math.min(1, ant.crop + 0.55);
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
  } else if (ant.task === 'carrying_brood') {
    const nursery = ctx.chambers[1] || ctx.chambers[0];
    const carried = ctx.brood.find((b) => b.carriedByAntId === ant.id);
    if (carried) {
      carried.x = ant.x + Math.cos(ant.angle) * 1.4;
      carried.y = ant.y + Math.sin(ant.angle) * 1.4;
      carried.z = ant.z;
    }
    if (dist(ant.x, ant.y, nursery.x, nursery.y) < 7.5 || !carried) {
      if (carried) {
        carried.carriedByAntId = null;
        carried.x = nursery.x + (ctx.rng() - 0.5) * 10;
        carried.y = ctx.terrain.findFloorY(carried.x, nursery.y) - 0.55;
      }
      ant.carrying = 'none';
      assignWorkerTask(ant, ctx);
    }
  } else if (ant.task === 'tending_brood') {
    const nursery = ctx.chambers[1] || ctx.chambers[0];
    if (ant.carrying === 'none') {
      const egg = ctx.brood.find(
        (b) =>
          b.carriedByAntId === null &&
          dist(ant.x, ant.y, b.x, b.y) < 4.5 &&
          dist(b.x, b.y, nursery.x, nursery.y) > 16
      );
      if (egg) {
        egg.carriedByAntId = ant.id;
        ant.carrying = 'brood';
        ant.task = 'carrying_brood';
        ant.targetX = nursery.x;
        ant.targetY = nursery.y;
        ant.logMessage = `Carrying newly laid ${egg.stage} gently in mandibles to ${nursery.name}.`;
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

/** Detect nearby face-to-face workers for authentic mouth-to-mouth Trophallaxis */
export function checkTrophallaxisEncounters(
  ants: AntEntity[],
  elapsedSimSeconds: number,
  onExchange: (particle: SoilParticle) => void
): void {
  const n = ants.length;
  if (n < 4) return;
  const rawIdx = Math.floor(Math.max(0, elapsedSimSeconds) * 30);
  const startIdx = ((rawIdx % n) + n) % n;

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

    for (let j = 0; j < n; j++) {
      const b = ants[j];
      if (b.id === a.id || b.task === 'trophallaxis') continue;
      if (b.crop > 0.42 && b.caste !== 'queen') continue;
      if (b.caste === 'queen' && b.crop > 0.85) continue;

      const d = dist(a.x, a.y, b.x, b.y);
      if (d < 4.5 && d > 1.2) {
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
        break;
      }
    }
  }
}
