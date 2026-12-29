import { GRID_H, GRID_W, SPECIES_MAP, SUBSTRATE_MAP, SURFACE_BASE_Y } from './config';
import { FieldSystem } from './FieldSystem';
import { clamp, dist, normalizeAngle, turnToward } from './math';
import { NavFlowFields } from './NavFlowFields';
import { RngFn } from './prng';
import { SpatialHash } from './SpatialHash';
import { TerrainGrid } from './TerrainGrid';
import { AntEntity, Chamber, SpeciesId, SubstrateId } from './types';

export interface LocomotionContext {
  speciesId: SpeciesId;
  substrateId: SubstrateId;
  chambers: Chamber[];
  terrain: TerrainGrid;
  fields: FieldSystem;
  nav: NavFlowFields;
  spatialHash: SpatialHash;
  rng: RngFn;
  onAssignWorkerTask: (ant: AntEntity) => void;
}

const gradScratch = { gx: 0, gy: 0 };

/**
 * Smooth hysteresis roll & soil-normal surface alignment so ants walking on floors,
 * sloped tunnel walls, domed ceilings, or clinging to the back wall orient naturally
 * without 180° flip snaps.
 */
export function updateSmoothRenderFlip(ant: AntEntity, dt: number, terrain?: TerrainGrid): void {
  let soilSideDot = Math.cos(ant.angle);

  if (terrain) {
    const surfY = terrain.getSurfaceY(ant.x);
    if (ant.y <= surfY + 0.35) {
      // Surface contour outward normal pointing skyward (-Y in grid)
      const dy = terrain.getSurfaceY(ant.x + 1) - terrain.getSurfaceY(ant.x - 1);
      const len = Math.hypot(dy, 2);
      const sx = -dy / len; // unit vector into soil (downward)
      const sy = 2 / len;
      const targetNormal = Math.atan2(-sy, -sx);
      ant.surfaceNormalAngle = turnToward(ant.surfaceNormalAngle, targetNormal, 6.5 * dt);
      soilSideDot = sx * -Math.sin(ant.angle) + sy * Math.cos(ant.angle);
    } else {
      const gradMag = terrain.sampleSoilGradientOut(ant.x, ant.y, gradScratch, 1.25);
      if (gradMag > 0.05) {
        const sx = gradScratch.gx / gradMag;
        const sy = gradScratch.gy / gradMag;
        const targetNormal = Math.atan2(-sy, -sx);
        ant.surfaceNormalAngle = turnToward(ant.surfaceNormalAngle, targetNormal, 6.5 * dt);
        soilSideDot = sx * -Math.sin(ant.angle) + sy * Math.cos(ant.angle);
      }
    }
  }

  const targetFlip =
    soilSideDot < -0.22 ? -1 : soilSideDot > 0.22 ? 1 : ant.renderFlip >= 0 ? 1 : -1;
  ant.renderFlip += (targetFlip - ant.renderFlip) * Math.min(1, dt * 6.5);

  const flipT = (ant.renderFlip + 1) * 0.5;
  const surfaceRoll = (1 - flipT) * (Math.PI - 0.35) + flipT * 0.35;
  const backWallBlend = clamp((-ant.z - 0.44) / 0.12, 0, 1);
  const targetWallRoll = surfaceRoll + (Math.PI * 0.5 - surfaceRoll) * backWallBlend;
  ant.wallRoll += (targetWallRoll - ant.wallRoll) * Math.min(1, dt * 8.0);
}

/**
 * Continuous 3-whisker steering, bounded turn-rate locomotion, surface walking,
 * floor-hugging gravity, back-wall clinging, excavation biting, and anti-stall recovery.
 */
export function stepAntLocomotion(ant: AntEntity, dt: number, ctx: LocomotionContext): void {
  const spec = SPECIES_MAP[ctx.speciesId];
  const sub = SUBSTRATE_MAP[ctx.substrateId];
  const baseSpeed =
    (ant.caste === 'major' ? 6.4 : ant.task === 'alarm_response' ? 9.6 : 7.8) * spec.moveSpeed;

  // Deposit subtle home pheromone for nest navigation
  ctx.fields.depositPheromone(ant.x, ant.y, 'home', 0.14 * dt * 6);

  const stepDist = baseSpeed * dt;
  const antSurfY = ctx.terrain.getSurfaceY(ant.x);
  const targetSurfY = ctx.terrain.getSurfaceY(ant.targetX);
  const targetOnSurface = ant.targetY <= targetSurfY + 1.8;
  const onSurface = ant.y <= antSurfY + 0.35;

  if (onSurface) {
    stepSurfaceLocomotion(ant, dt, stepDist, targetOnSurface, ctx);
    return;
  }

  // --- FLOOR-HUGGING GRAVITY & BACK-WALL CLINGING (ZERO MID-AIR LEVITATION) ---
  const soilDist = ctx.terrain.nearestSoilDist(ant.x, ant.y);
  const floorY = ctx.terrain.findFloorY(ant.x, ant.y);
  const heightAboveFloor = Math.max(0, floorY - ant.y);

  if (soilDist > 1.35) {
    ant.z += (-0.58 - ant.z) * Math.min(1, dt * 16.0);
    ant.vz = 0;
  } else {
    ant.vz += (ctx.rng() - 0.5) * 0.36 * dt;
    ant.vz *= Math.exp(-3.2 * dt);
    ant.z += ant.vz * dt;
    if (ant.z > 0.32) {
      ant.z = 0.32;
      ant.vz = -Math.abs(ant.vz) * 0.5;
    } else if (ant.z < -0.46) {
      ant.z = -0.46;
      ant.vz = Math.abs(ant.vz) * 0.5;
    }
  }

  // 1. Pick continuous BFS flow field for destination
  const flowField = ctx.nav.getFieldForAnt(ant, targetOnSurface, spec.hasFungusGarden, ctx.chambers);

  let desiredAngle = Math.atan2(ant.targetY - ant.y, ant.targetX - ant.x);
  let hasFlowDirection = false;
  if (flowField) {
    const flowAngle = ctx.nav.sampleFlowAngle(ant.x, ant.y, flowField);
    if (flowAngle !== null) {
      desiredAngle = flowAngle;
      hasFlowDirection = true;
    }
  }

  // 1b. Emergent 4-channel pheromone chemotaxis (food, brood, alarm, home)
  if (ant.task === 'foraging') {
    const foodSteer = ctx.fields.samplePheromoneSteer(ant.x, ant.y, ant.angle, 'food', 2.6, 0.04);
    if (foodSteer !== 0) {
      desiredAngle += foodSteer * (hasFlowDirection ? 0.45 : 1.0);
    }
  } else if (ant.task === 'tending_brood') {
    const broodSteer = ctx.fields.samplePheromoneSteer(ant.x, ant.y, ant.angle, 'brood', 2.8, 0.04);
    if (broodSteer !== 0) {
      desiredAngle += broodSteer * (hasFlowDirection ? 0.45 : 0.9);
    }
  } else if (ant.task === 'alarm_response') {
    const alarmGrad = ctx.fields.sampleGradientAngle(ant.x, ant.y, 'alarm', 3.5, 0.04);
    if (alarmGrad !== null) {
      desiredAngle = turnToward(desiredAngle, alarmGrad, 0.85);
    }
  } else if (
    ant.task === 'returning_food' ||
    ant.task === 'carrying_brood' ||
    ant.task === 'carrying_waste'
  ) {
    const homeSteer = ctx.fields.samplePheromoneSteer(ant.x, ant.y, ant.angle, 'home', 2.6, 0.04);
    if (homeSteer !== 0) {
      desiredAngle += homeSteer * (hasFlowDirection ? 0.35 : 0.85);
    }
  }

  // 1c. Gentle lateral separation & oncoming tunnel traffic yielding via O(1) spatial hash
  const separationBias = ctx.spatialHash.computeSeparationSteer(ant, 2.6);

  // Floor-hugging gravity bias when walking horizontally across an open chamber
  const climbingSteeply = Math.sin(desiredAngle) < -0.58;
  if (!climbingSteeply && heightAboveFloor > 1.25 && heightAboveFloor < 18) {
    const pull = clamp((heightAboveFloor - 1.0) * 0.45, 0.28, 1.4);
    const gx = Math.cos(desiredAngle);
    const gy = Math.sin(desiredAngle) + pull;
    desiredAngle = Math.atan2(gy, gx);
  }

  // 2. Continuous 3-whisker obstacle sensing (Left -38°, Center 0°, Right +38°)
  const sampleWall = (a: number, dProbe: number): number => {
    const px = ant.x + Math.cos(a) * dProbe;
    const py = ant.y + Math.sin(a) * dProbe;
    if (px < 4 || px >= GRID_W - 4 || py < 4 || py >= GRID_H - 4) return 1;
    const surf = ctx.terrain.getSurfaceY(px);
    if (!targetOnSurface && py < surf - 0.15) return 1;
    if (py < surf - 0.55) return 1;
    return ctx.terrain.sampleSoilSmooth(px, py);
  };

  const wCenter = Math.max(sampleWall(ant.angle, 0.85), sampleWall(ant.angle, 1.65));
  const wLeft = Math.max(sampleWall(ant.angle - 0.65, 1.0), sampleWall(ant.angle - 0.65, 1.75));
  const wRight = Math.max(sampleWall(ant.angle + 0.65, 1.0), sampleWall(ant.angle + 0.65, 1.75));

  // Bounded biological turn rate (max ~4.8 rad/s)
  const maxTurn = 4.8 * dt;

  if (wCenter > 0.42) {
    let turnDir = ant.wallSlideDir;
    if (Math.abs(wLeft - wRight) > 0.14) {
      turnDir = wLeft < wRight ? -1 : 1;
      ant.wallSlideDir = turnDir;
    }
    ant.angle = normalizeAngle(ant.angle + turnDir * maxTurn * 1.25);
  } else {
    const centerBias = (wLeft - wRight) * 0.55;
    const goalSteer = desiredAngle + centerBias + separationBias;
    ant.angle = turnToward(ant.angle, goalSteer, maxTurn);
  }

  // 3. Advance smoothly strictly along ant.angle
  const nx = ant.x + Math.cos(ant.angle) * stepDist;
  let ny = ant.y + Math.sin(ant.angle) * stepDist;
  let movedForward = false;

  if (
    nx >= 4 &&
    nx < GRID_W - 4 &&
    ny >= 4 &&
    ny < GRID_H - 4 &&
    ctx.terrain.isAir(nx, ny)
  ) {
    const localSurf = ctx.terrain.getSurfaceY(nx);
    if (ny >= localSurf - 0.55 && (targetOnSurface || ny >= localSurf - 0.15)) {
      if (ny < localSurf - 0.35 && targetOnSurface) {
        ny = localSurf - 0.45;
      }
      const movedDist = Math.hypot(nx - ant.x, ny - ant.y);
      ant.vx = (nx - ant.x) / Math.max(dt, 0.001);
      ant.vy = (ny - ant.y) / Math.max(dt, 0.001);
      ant.x = nx;
      ant.y = ny;
      ant.legPhase += movedDist * 3.1;
      ant.speedNorm = clamp(movedDist / Math.max(stepDist, 0.001), 0.3, 1.0);
      movedForward = true;
    }
  }

  if (!movedForward) {
    ant.vx = 0;
    ant.vy = 0;
    ant.speedNorm = 0.15;
    ant.angle = normalizeAngle(ant.angle + ant.wallSlideDir * maxTurn * 1.35);
  }

  // 4. Excavation bite when digging against a wall face
  if (
    ant.task === 'digging' &&
    ant.y > SURFACE_BASE_Y + 5 &&
    (wCenter > 0.42 || !movedForward || dist(ant.x, ant.y, ant.targetX, ant.targetY) < 4.5)
  ) {
    ant.mandibleOpen = 0.85;
    const digProb = 0.48 * (spec.digSpeed / sub.hardness) * dt * 8;
    if (ctx.rng() < digProb) {
      const digX = ant.x + Math.cos(desiredAngle) * 2.2;
      const digY = ant.y + Math.sin(desiredAngle) * 2.2;
      const digRx =
        ctx.speciesId === 'camponotus' ? 3.35 : ctx.speciesId === 'lasius_niger' ? 2.35 : 2.85;
      const digRy =
        ctx.speciesId === 'camponotus' ? 2.95 : ctx.speciesId === 'lasius_niger' ? 2.25 : 2.65;
      const removed = ctx.terrain.carveSmoothOval(digX, digY, digRx, digRy, false);
      if (removed > 0) {
        ctx.nav.markDirty(false);
        ant.carrying = 'soil';
        ant.task = 'carrying_soil';
        ant.targetX = ctx.nav.findNearestEntranceX(ant.x);
        ant.targetY = ctx.terrain.getSurfaceY(ant.targetX) - 0.75;
        ant.logMessage = `Hauling excavated ${sub.name.toLowerCase()} grains to surface crater.`;
      } else {
        const altChamber = ctx.chambers[Math.floor(ctx.rng() * ctx.chambers.length)];
        ant.targetX = clamp(altChamber.x + (ctx.rng() - 0.5) * 30, 14, GRID_W - 14);
        ant.targetY = clamp(
          altChamber.y + (ctx.rng() - 0.3) * 20,
          SURFACE_BASE_Y + 10,
          GRID_H - 12
        );
      }
    }
  }

  // 5. Anti-stall safeguard: if an ant fails to progress 2.2 cells in 1.4s, recover cleanly
  ant.stuckTimer += dt;
  if (ant.stuckTimer >= 1.4) {
    const progressed = dist(ant.x, ant.y, ant.anchorX, ant.anchorY);
    ant.anchorX = ant.x;
    ant.anchorY = ant.y;
    ant.stuckTimer = 0;

    if (progressed < 2.2) {
      ant.wallSlideDir *= -1;
      if (ant.task === 'digging' && ant.y > SURFACE_BASE_Y + 6) {
        const digX = ant.x + Math.cos(desiredAngle) * 2.1;
        const digY = ant.y + Math.sin(desiredAngle) * 2.1;
        const removed = ctx.terrain.carveSmoothOval(digX, digY, 2.7, 2.5, false);
        if (removed > 0) {
          ctx.nav.markDirty(false);
          ant.carrying = 'soil';
          ant.task = 'carrying_soil';
          ant.targetX = ctx.nav.findNearestEntranceX(ant.x);
          ant.targetY = ctx.terrain.getSurfaceY(ant.targetX) - 0.75;
        } else {
          ctx.onAssignWorkerTask(ant);
        }
      } else if (ant.task === 'carrying_soil') {
        ctx.terrain.carveSmoothOval(ant.x, ant.y, 2.6, 2.4, true);
        ctx.nav.markDirty(false);
      } else if (ant.caste === 'minor' && ant.carrying === 'none') {
        ctx.onAssignWorkerTask(ant);
      } else if (ant.caste === 'major') {
        ant.stateTimer = 0;
      }
    }
  }

  updateSmoothRenderFlip(ant, dt, ctx.terrain);
}

function stepSurfaceLocomotion(
  ant: AntEntity,
  dt: number,
  stepDist: number,
  targetOnSurface: boolean,
  ctx: LocomotionContext
): void {
  ant.vz += (ctx.rng() - 0.5) * 0.4 * dt;
  ant.vz *= Math.exp(-3.0 * dt);
  ant.z = clamp(ant.z + ant.vz * dt, -0.34, 0.34);

  let goalX = ant.targetX;
  let wantsToEnterTunnel = false;

  if (!targetOnSurface) {
    goalX = ctx.nav.findNearestEntranceX(ant.x);
    wantsToEnterTunnel = true;
  } else if (ant.task === 'foraging') {
    // Surface food pheromone chemotaxis: steer toward stronger adjacent food plume along contour
    const leftX = clamp(ant.x - 3.5, 4, GRID_W - 5);
    const rightX = clamp(ant.x + 3.5, 4, GRID_W - 5);
    const pLeft = ctx.fields.samplePheromone(leftX, ctx.terrain.getSurfaceY(leftX) - 0.45, 'food');
    const pRight = ctx.fields.samplePheromone(
      rightX,
      ctx.terrain.getSurfaceY(rightX) - 0.45,
      'food'
    );
    if (Math.max(pLeft, pRight) > 0.06 && Math.abs(pRight - pLeft) > 0.025) {
      goalX = pRight > pLeft ? Math.min(GRID_W - 8, ant.x + 10) : Math.max(8, ant.x - 10);
    }
  }

  if (wantsToEnterTunnel && Math.abs(ant.x - goalX) < 3.0 && ctx.terrain.isOverTunnelMouth(ant.x)) {
    const downAngle = Math.atan2(1.0, clamp(goalX - ant.x, -1, 1) * 0.5);
    ant.angle = turnToward(ant.angle, downAngle, 5.5 * dt);
    const ny = ant.y + stepDist;
    const nx = ant.x + clamp(goalX - ant.x, -stepDist * 0.5, stepDist * 0.5);
    if (ctx.terrain.isAir(nx, ny)) {
      const movedDist = Math.hypot(nx - ant.x, ny - ant.y);
      ant.vx = (nx - ant.x) / Math.max(dt, 0.001);
      ant.vy = (ny - ant.y) / Math.max(dt, 0.001);
      ant.x = nx;
      ant.y = ny;
      ant.legPhase += movedDist * 3.1;
      ant.speedNorm = 1.0;
      updateSmoothRenderFlip(ant, dt, ctx.terrain);
      return;
    }
  }

  const dx = goalX - ant.x;
  if (Math.abs(dx) < 2.2 && targetOnSurface) {
    if (ant.task === 'foraging') {
      const sx = clamp(ant.x + (ctx.rng() - 0.5) * 46, 12, GRID_W - 12);
      ant.targetX = sx;
      ant.targetY = ctx.terrain.getSurfaceY(sx) - 0.45;
    } else {
      ctx.onAssignWorkerTask(ant);
    }
    ant.vx = 0;
    ant.vy = 0;
    ant.speedNorm = 0.12;
  } else {
    const dir = dx >= 0 ? 1 : -1;
    const nx = clamp(ant.x + dir * stepDist, 5, GRID_W - 6);
    const ny = ctx.terrain.getSurfaceY(nx) - 0.45;
    const slopeAngle = Math.atan2(ny - ant.y, nx - ant.x);
    ant.angle = turnToward(ant.angle, slopeAngle, 5.8 * dt);
    const movedDist = Math.hypot(nx - ant.x, ny - ant.y);
    ant.vx = (nx - ant.x) / Math.max(dt, 0.001);
    ant.vy = (ny - ant.y) / Math.max(dt, 0.001);
    ant.x = nx;
    ant.y = ny;
    ant.legPhase += movedDist * 3.1;
    ant.speedNorm = 1.0;
  }
  updateSmoothRenderFlip(ant, dt, ctx.terrain);
}
