import { GRID_D, GRID_H, GRID_W, SPECIES_MAP, SUBSTRATE_MAP, SURFACE_BASE_Y } from './config';
import { FieldSystem } from './FieldSystem';
import { clamp, dist3 } from './math';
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

const gradScratch = { gx: 0, gy: 0, gz: 0 };
const flowScratch = { dx: 0, dy: 0, dz: 0 };
const pheroScratch = { dx: 0, dy: 0, dz: 0 };
const sepScratch = { dx: 0, dy: 0, dz: 0 };

/**
 * Smoothly updates the ant's 3D outward surface normal (normX, normY, normZ)
 * pointing from solid soil into open air, so the 3D ant mesh naturally clings
 * to floors, curved tunnel walls, vertical shafts, and vaulted ceilings in all 3D axes!
 */
export function updateSmoothSurfaceNormal3D(
  ant: AntEntity,
  dt: number,
  terrain: TerrainGrid
): void {
  const surfY = terrain.getSurfaceY(ant.x, ant.z);
  let tnx = 0;
  let tny = -1; // grid -Y is skyward (World +Y)
  let tnz = 0;

  if (ant.y <= surfY + 0.5) {
    // Topsoil outward normal from heightmap finite differences
    const dYdx = (terrain.getSurfaceY(ant.x + 1, ant.z) - terrain.getSurfaceY(ant.x - 1, ant.z)) * 0.5;
    const dYdz = (terrain.getSurfaceY(ant.x, ant.z + 1) - terrain.getSurfaceY(ant.x, ant.z - 1)) * 0.5;
    const len = Math.hypot(dYdx, -1, dYdz) || 1;
    tnx = dYdx / len;
    tny = -1 / len;
    tnz = dYdz / len;
  } else {
    const gradMag = terrain.sampleSoilGradientOut(ant.x, ant.y, ant.z, gradScratch, 1.2);
    if (gradMag > 0.04) {
      // Negative density gradient points OUT of soil into air
      tnx = -gradScratch.gx / gradMag;
      tny = -gradScratch.gy / gradMag;
      tnz = -gradScratch.gz / gradMag;
    }
  }

  const blend = Math.min(1, dt * 7.5);
  ant.normX += (tnx - ant.normX) * blend;
  ant.normY += (tny - ant.normY) * blend;
  ant.normZ += (tnz - ant.normZ) * blend;
  const nLen = Math.hypot(ant.normX, ant.normY, ant.normZ) || 1;
  ant.normX /= nLen;
  ant.normY /= nLen;
  ant.normZ /= nLen;

  // Keep legacy scalar angle synced for UI/tests
  ant.angle = Math.atan2(ant.dirY, ant.dirX);
}

/**
 * Full 3D Ant Locomotion:
 * - Walks smoothly across the 3D undulating topsoil heightmap (x, surfaceY(x,z), z)
 * - Navigates complex 3D branching & helical subterranean tunnels via 3D BFS flow fields,
 *   3D 4-channel pheromone gradients, 3D spatial-hash separation, and 3D multi-ray obstacle probing
 * - Floor/wall-hugging clinging ensures zero mid-air levitation in cavernous 3D chambers
 * - Excavators bite 3D tunnels in X, Y, AND Z, triggering cascades of fine falling sand grains!
 */
export function stepAntLocomotion(ant: AntEntity, dt: number, ctx: LocomotionContext): void {
  const spec = SPECIES_MAP[ctx.speciesId];
  const sub = SUBSTRATE_MAP[ctx.substrateId];
  const baseSpeed =
    (ant.caste === 'major' ? 4.4 : ant.task === 'alarm_response' ? 6.6 : 5.4) * spec.moveSpeed;

  // Deposit subtle 3D home pheromone trail
  ctx.fields.depositPheromone(ant.x, ant.y, ant.z, 'home', 0.14 * dt * 6);

  const stepDist = baseSpeed * dt;
  const antSurfY = ctx.terrain.getSurfaceY(ant.x, ant.z);
  const targetSurfY = ctx.terrain.getSurfaceY(ant.targetX, ant.targetZ);
  const targetOnSurface = ant.targetY <= targetSurfY + 1.6;
  const onSurface = ant.y <= antSurfY + 0.45;

  if (onSurface) {
    stepSurfaceLocomotion3D(ant, dt, stepDist, targetOnSurface, ctx);
    return;
  }

  // 1. Desired 3D unit direction from BFS flow field or direct 3D vector
  let desX = ant.targetX - ant.x;
  let desY = ant.targetY - ant.y;
  let desZ = ant.targetZ - ant.z;
  const rawLen = Math.hypot(desX, desY, desZ) || 1;
  desX /= rawLen;
  desY /= rawLen;
  desZ /= rawLen;

  const flowField = ctx.nav.getFieldForAnt(ant, targetOnSurface, spec.hasFungusGarden, ctx.chambers);
  let hasFlow = false;
  if (flowField && ctx.nav.sampleFlowDir3D(ant.x, ant.y, ant.z, flowField, flowScratch)) {
    desX = flowScratch.dx;
    desY = flowScratch.dy;
    desZ = flowScratch.dz;
    hasFlow = true;
  }

  // 1b. Emergent 3D 4-channel pheromone chemotaxis
  if (ant.task === 'foraging') {
    if (ctx.fields.sampleGradient3D(ant.x, ant.y, ant.z, 'food', pheroScratch, 2.4, 0.035)) {
      const w = hasFlow ? 0.35 : 0.75;
      desX += pheroScratch.dx * w;
      desY += pheroScratch.dy * w;
      desZ += pheroScratch.dz * w;
    }
  } else if (ant.task === 'tending_brood') {
    if (ctx.fields.sampleGradient3D(ant.x, ant.y, ant.z, 'brood', pheroScratch, 2.4, 0.035)) {
      const w = hasFlow ? 0.35 : 0.7;
      desX += pheroScratch.dx * w;
      desY += pheroScratch.dy * w;
      desZ += pheroScratch.dz * w;
    }
  } else if (ant.task === 'alarm_response') {
    if (ctx.fields.sampleGradient3D(ant.x, ant.y, ant.z, 'alarm', pheroScratch, 3.0, 0.035)) {
      desX = desX * 0.3 + pheroScratch.dx * 0.7;
      desY = desY * 0.3 + pheroScratch.dy * 0.7;
      desZ = desZ * 0.3 + pheroScratch.dz * 0.7;
    }
  } else if (
    ant.task === 'returning_food' ||
    ant.task === 'carrying_brood' ||
    ant.task === 'carrying_waste'
  ) {
    if (ctx.fields.sampleGradient3D(ant.x, ant.y, ant.z, 'home', pheroScratch, 2.4, 0.035)) {
      const w = hasFlow ? 0.25 : 0.65;
      desX += pheroScratch.dx * w;
      desY += pheroScratch.dy * w;
      desZ += pheroScratch.dz * w;
    }
  }

  // 1c. 3D ant-to-ant separation
  ctx.spatialHash.computeSeparation3D(ant, sepScratch, 1.9);
  desX += sepScratch.dx * 0.38;
  desY += sepScratch.dy * 0.25;
  desZ += sepScratch.dz * 0.38;

  // 1d. Clean emergence assist when climbing up near an entrance mouth toward a surface target
  if ((targetOnSurface || ant.task === 'carrying_soil') && ant.y <= antSurfY + 2.5) {
    const ent = ctx.nav.findNearestEntrance(ant.x, ant.z);
    if (Math.hypot(ant.x - ent.x, ant.z - ent.z) < 3.2 && ctx.terrain.isAir(ant.x, ant.y - 0.5, ant.z)) {
      desX += (ent.x - ant.x) * 0.25;
      desY = Math.min(desY, -0.75);
      desZ += (ent.z - ant.z) * 0.25;
    }
  }

  // 1e. Surface-adhesion clinging inside 3D tunnels:
  // If clinging close to ANY 3D wall/ceiling (soilDist <= 1.25), ants can climb vertical shafts & curved walls freely;
  // only when floating in open chamber air (soilDist > 1.25) apply gentle pull toward nearest surface/floor!
  const floorY = ctx.terrain.findFloorY(ant.x, ant.y, ant.z);
  const heightAboveFloor = Math.max(0, floorY - ant.y);
  const soilDist = ctx.terrain.nearestSoilDist(ant.x, ant.y, ant.z);
  const climbingSteeply = Math.abs(desY) > 0.45;
  if (soilDist > 1.25) {
    const gMag = ctx.terrain.sampleSoilGradientOut(ant.x, ant.y, ant.z, gradScratch, 1.5);
    if (gMag > 0.02) {
      desX += (gradScratch.gx / gMag) * 0.55;
      desY += (gradScratch.gy / gMag) * 0.55;
      desZ += (gradScratch.gz / gMag) * 0.55;
    } else if (!climbingSteeply && heightAboveFloor > 1.0 && heightAboveFloor < 12) {
      desY += clamp((heightAboveFloor - 0.8) * 0.55, 0.35, 1.4);
    }
  }

  const dLen = Math.hypot(desX, desY, desZ) || 1;
  desX /= dLen;
  desY /= dLen;
  desZ /= dLen;

  // 2. Bounded 3D biological turn rate toward desired direction
  const prevDirX = ant.dirX;
  const prevDirY = ant.dirY;
  const prevDirZ = ant.dirZ;

  // 3. 3D Obstacle sensing & steering along tunnel wall tangent plane
  const probeDist = 1.15;
  const px = ant.x + ant.dirX * probeDist;
  const py = ant.y + ant.dirY * probeDist;
  const pz = ant.z + ant.dirZ * probeDist;
  const blockedAhead =
    px < 1.8 ||
    px >= GRID_W - 1.8 ||
    py < 1.8 ||
    py >= GRID_H - 2.2 ||
    pz < 1.8 ||
    pz >= GRID_D - 1.8 ||
    ctx.terrain.sampleSoilSmooth(px, py, pz) > 0.46;

  if (blockedAhead) {
    const gMag = ctx.terrain.sampleSoilGradientOut(px, py, pz, gradScratch, 1.1);
    if (gMag > 0.02) {
      const nx = gradScratch.gx / gMag;
      const ny = gradScratch.gy / gMag;
      const nz = gradScratch.gz / gMag;
      const dot = desX * nx + desY * ny + desZ * nz;
      if (dot > 0) {
        desX -= nx * (dot + 0.45);
        desY -= ny * (dot + 0.45);
        desZ -= nz * (dot + 0.45);
      }
      desX += ant.wallSlideDir * nz * 0.35;
      desZ -= ant.wallSlideDir * nx * 0.35;
    } else {
      desX = ant.dirX * 0.2 + ant.wallSlideDir * ant.dirZ;
      desZ = ant.dirZ * 0.2 - ant.wallSlideDir * ant.dirX;
    }
    const sl = Math.hypot(desX, desY, desZ) || 1;
    desX /= sl;
    desY /= sl;
    desZ /= sl;
  }

  // Smoothly rotate (prevDir) toward (des) with strict biological angular rate cap (max 5.5 rad/s)
  const dotPrevDes = clamp(prevDirX * desX + prevDirY * desY + prevDirZ * desZ, -1, 1);
  const angleDiff = Math.acos(dotPrevDes);
  const maxTurn = 5.5 * dt;
  if (angleDiff > 1e-4) {
    const t = Math.min(1, maxTurn / angleDiff);
    if (dotPrevDes < -0.96) {
      ant.dirX = prevDirX + (desX + ant.wallSlideDir * 0.35 - prevDirX) * t;
      ant.dirY = prevDirY + (desY - prevDirY) * t;
      ant.dirZ = prevDirZ + (desZ + 0.25 - prevDirZ) * t;
    } else {
      ant.dirX = prevDirX + (desX - prevDirX) * t;
      ant.dirY = prevDirY + (desY - prevDirY) * t;
      ant.dirZ = prevDirZ + (desZ - prevDirZ) * t;
    }
    const fLen = Math.hypot(ant.dirX, ant.dirY, ant.dirZ) || 1;
    ant.dirX /= fLen;
    ant.dirY /= fLen;
    ant.dirZ /= fLen;
  }

  // 4. Swept 2-point collision check (midpoint + endpoint) and advance smoothly in 3D
  const midX = ant.x + ant.dirX * stepDist * 0.5;
  const midY = ant.y + ant.dirY * stepDist * 0.5;
  const midZ = ant.z + ant.dirZ * stepDist * 0.5;
  const nx = ant.x + ant.dirX * stepDist;
  let ny = ant.y + ant.dirY * stepDist;
  const nz = ant.z + ant.dirZ * stepDist;
  let movedForward = false;

  if (
    nx >= 1.5 &&
    nx < GRID_W - 1.5 &&
    ny >= 1.5 &&
    ny < GRID_H - 2.2 &&
    nz >= 1.5 &&
    nz < GRID_D - 1.5 &&
    ctx.terrain.isAir(midX, midY, midZ) &&
    ctx.terrain.isAir(nx, ny, nz)
  ) {
    const localSurf = ctx.terrain.getSurfaceY(nx, nz);
    // Allow smooth emergence onto topsoil when heading to surface (even on large 2x/4x stepDist!)
    if (targetOnSurface && ny < localSurf - 0.25) {
      ny = localSurf - 0.3;
    }
    if (ny >= localSurf - 0.45 && (targetOnSurface || ny >= localSurf + 0.65)) {
      const movedDist = dist3(ant.x, ant.y, ant.z, nx, ny, nz);
      ant.vx = (nx - ant.x) / Math.max(dt, 0.001);
      ant.vy = (ny - ant.y) / Math.max(dt, 0.001);
      ant.vz = (nz - ant.z) / Math.max(dt, 0.001);
      ant.x = nx;
      ant.y = ny;
      ant.z = nz;
      ant.legPhase += movedDist * 4.5;
      ant.speedNorm = clamp(movedDist / Math.max(stepDist, 0.001), 0.3, 1.0);
      movedForward = true;
    }
  }

  if (!movedForward) {
    // 4b. If slightly embedded in soil (e.g. after mound deposit or slump), gently nudge out into open air
    if (!ctx.terrain.isAir(ant.x, ant.y, ant.z)) {
      const gMag = ctx.terrain.sampleSoilGradientOut(ant.x, ant.y, ant.z, gradScratch, 1.0);
      if (gMag > 0.02) {
        const ex = clamp(ant.x - (gradScratch.gx / gMag) * 0.45, 1.6, GRID_W - 1.6);
        const ey = clamp(ant.y - (gradScratch.gy / gMag) * 0.45, 1.6, GRID_H - 2.3);
        const ez = clamp(ant.z - (gradScratch.gz / gMag) * 0.45, 1.6, GRID_D - 1.6);
        if (ctx.terrain.isAir(ex, ey, ez)) {
          ant.x = ex;
          ant.y = ey;
          ant.z = ez;
          movedForward = true;
        }
      }
    }

    // 4c. Wall-tangent slide fallback: glide along tunnel/shaft walls toward `des` instead of stalling
    if (!movedForward) {
      const gMag = ctx.terrain.sampleSoilGradientOut(nx, ny, nz, gradScratch, 1.0);
      let sx = desX;
      let sy = desY;
      let sz = desZ;
      if (gMag > 0.02) {
        const wnx = gradScratch.gx / gMag;
        const wny = gradScratch.gy / gMag;
        const wnz = gradScratch.gz / gMag;
        const into = sx * wnx + sy * wny + sz * wnz;
        if (into > 0) {
          sx -= wnx * (into + 0.15);
          sy -= wny * (into + 0.15);
          sz -= wnz * (into + 0.15);
        }
      }
      const sLen = Math.hypot(sx, sy, sz);
      if (sLen > 1e-3) {
        sx /= sLen;
        sy /= sLen;
        sz /= sLen;
        const slideStep = stepDist * 0.78;
        const tx = ant.x + sx * slideStep;
        let ty = ant.y + sy * slideStep;
        const tz = ant.z + sz * slideStep;
        if (
          tx >= 1.5 &&
          tx < GRID_W - 1.5 &&
          ty >= 1.5 &&
          ty < GRID_H - 2.2 &&
          tz >= 1.5 &&
          tz < GRID_D - 1.5 &&
          ctx.terrain.isAir(tx, ty, tz)
        ) {
          const localSurf = ctx.terrain.getSurfaceY(tx, tz);
          if (targetOnSurface && ty < localSurf - 0.25) {
            ty = localSurf - 0.3;
          }
          if (ty >= localSurf - 0.45 && (targetOnSurface || ty >= localSurf + 0.65)) {
            const movedDist = dist3(ant.x, ant.y, ant.z, tx, ty, tz);
            ant.vx = (tx - ant.x) / Math.max(dt, 0.001);
            ant.vy = (ty - ant.y) / Math.max(dt, 0.001);
            ant.vz = (tz - ant.z) / Math.max(dt, 0.001);
            ant.x = tx;
            ant.y = ty;
            ant.z = tz;
            const blend = Math.min(1, dt * 5.5);
            ant.dirX += (sx - ant.dirX) * blend;
            ant.dirY += (sy - ant.dirY) * blend;
            ant.dirZ += (sz - ant.dirZ) * blend;
            const dl = Math.hypot(ant.dirX, ant.dirY, ant.dirZ) || 1;
            ant.dirX /= dl;
            ant.dirY /= dl;
            ant.dirZ /= dl;
            ant.legPhase += movedDist * 4.5;
            ant.speedNorm = clamp(movedDist / Math.max(stepDist, 0.001), 0.3, 0.9);
            movedForward = true;
          }
        }
      }
    }
  }

  if (!movedForward) {
    ant.vx = 0;
    ant.vy = 0;
    ant.vz = 0;
    ant.speedNorm = 0.15;
    // Rotate smoothly around the ant's local 3D surface normal (works in vertical shafts & ceilings too!)
    const turn = ant.wallSlideDir * 2.8 * dt;
    const c = Math.cos(turn);
    const s = Math.sin(turn);
    const kx = ant.normX;
    const ky = ant.normY;
    const kz = ant.normZ;
    const cx = ky * ant.dirZ - kz * ant.dirY;
    const cy = kz * ant.dirX - kx * ant.dirZ;
    const cz = kx * ant.dirY - ky * ant.dirX;
    const dotK = kx * ant.dirX + ky * ant.dirY + kz * ant.dirZ;
    ant.dirX = ant.dirX * c + cx * s + kx * dotK * (1 - c);
    ant.dirY = ant.dirY * c + cy * s + ky * dotK * (1 - c);
    ant.dirZ = ant.dirZ * c + cz * s + kz * dotK * (1 - c);
    const rl = Math.hypot(ant.dirX, ant.dirY, ant.dirZ) || 1;
    ant.dirX /= rl;
    ant.dirY /= rl;
    ant.dirZ /= rl;
  }

  // 5. 3D Excavation bite when digging against any 3D wall face
  if (
    ant.task === 'digging' &&
    ant.y > SURFACE_BASE_Y + 3 &&
    (blockedAhead || !movedForward || dist3(ant.x, ant.y, ant.z, ant.targetX, ant.targetY, ant.targetZ) < 3.5)
  ) {
    ant.mandibleOpen = 0.85;
    const digProb = 0.55 * (spec.digSpeed / sub.hardness) * dt * 8;
    if (ctx.rng() < digProb) {
      const digX = ant.x + desX * 1.5;
      const digY = ant.y + desY * 1.5;
      const digZ = ant.z + desZ * 1.5;
      const digR =
        ctx.speciesId === 'camponotus' ? 2.25 : ctx.speciesId === 'lasius_niger' ? 1.75 : 2.0;
      const removed = ctx.terrain.carveSmoothEllipsoid3D(digX, digY, digZ, digR, digR * 0.9, digR, false);
      if (removed > 0) {
        // Spawn fine cascading sand grains at the 3D bite point!
        ctx.terrain.spawnFineGrains(digX, digY, digZ, 6, ctx.substrateId, ctx.rng, 0.9, 0.6);
        ctx.nav.markDirty(false);
        ant.carrying = 'soil';
        ant.task = 'carrying_soil';
        const ent = ctx.nav.findNearestEntrance(ant.x, ant.z);
        ant.targetX = ent.x;
        ant.targetZ = ent.z;
        ant.targetY = ctx.terrain.getSurfaceY(ent.x, ent.z) - 0.55;
        ant.logMessage = 'Hauling excavated 3D soil grains to surface crater';
      }
    }
  } else if (ant.task !== 'alarm_response') {
    ant.mandibleOpen = ant.carrying !== 'none' ? 0.52 : 0.14;
  }

  // 6. Anti-stall progress monitor
  if (dist3(ant.x, ant.y, ant.z, ant.anchorX, ant.anchorY, ant.anchorZ) > 1.8) {
    ant.anchorX = ant.x;
    ant.anchorY = ant.y;
    ant.anchorZ = ant.z;
    ant.stuckTimer = 0;
  } else {
    ant.stuckTimer += dt;
    if (ant.stuckTimer > 2.2) {
      ant.stuckTimer = 0;
      ant.wallSlideDir *= -1;

      // Rescue if trapped inside soil after a slump/fill
      if (!ctx.terrain.isAir(ant.x, ant.y, ant.z)) {
        const safe = ctx.terrain.randomGroundedPoint(ctx.rng);
        ant.x = safe.x;
        ant.y = safe.y;
        ant.z = safe.z;
      } else if (ant.caste !== 'queen') {
        ctx.onAssignWorkerTask(ant);
      }
    }
  }

  // Grounding invariant: never float above the 3D topsoil even if an avalanche lowers ground underneath
  const finalSurf = ctx.terrain.getSurfaceY(ant.x, ant.z);
  if (ant.y < finalSurf - 0.65) {
    ant.y = finalSurf - 0.3;
  }

  updateSmoothSurfaceNormal3D(ant, dt, ctx.terrain);
}

/** Smooth 3D surface walking across the undulating (x, z) topsoil & descending into 3D tunnel entrances */
function stepSurfaceLocomotion3D(
  ant: AntEntity,
  dt: number,
  stepDist: number,
  targetOnSurface: boolean,
  ctx: LocomotionContext
): void {
  let goalX = ant.targetX;
  let goalZ = ant.targetZ;

  if (!targetOnSurface) {
    const ent = ctx.nav.findNearestEntrance(ant.x, ant.z);
    goalX = ent.x;
    goalZ = ent.z;

    const dEnt = Math.hypot(ant.x - ent.x, ant.z - ent.z);
    // Descend cleanly into the open 3D tunnel mouth once close to its centroid
    if (dEnt < 2.2) {
      const pull = Math.min(1, dt * 8);
      const nextX = ant.x + (ent.x - ant.x) * pull;
      const nextZ = ant.z + (ent.z - ant.z) * pull;
      const entSurfY = ctx.terrain.getSurfaceY(nextX, nextZ);
      // Clear the `onSurface` threshold (+0.45) cleanly so subterranean BFS immediately takes over
      const targetEnterY = Math.max(ant.y + stepDist * 0.95, entSurfY + 1.35);
      const canEnterHere = ctx.terrain.isAir(nextX, targetEnterY, nextZ);
      const canEnterCenter = !canEnterHere && ctx.terrain.isAir(ent.x, targetEnterY, ent.z);
      if (canEnterHere || canEnterCenter) {
        ant.x = canEnterHere ? nextX : ent.x;
        ant.z = canEnterHere ? nextZ : ent.z;
        ant.y = targetEnterY;
        const b = Math.min(1, dt * 5.5);
        ant.dirX += (0 - ant.dirX) * b;
        ant.dirY += (1 - ant.dirY) * b;
        ant.dirZ += (0 - ant.dirZ) * b;
        const dl = Math.hypot(ant.dirX, ant.dirY, ant.dirZ) || 1;
        ant.dirX /= dl;
        ant.dirY /= dl;
        ant.dirZ /= dl;
        ant.legPhase += stepDist * 4.5;
        ant.speedNorm = 0.85;
        ant.stuckTimer = 0;
        ant.anchorX = ant.x;
        ant.anchorY = ant.y;
        ant.anchorZ = ant.z;
        updateSmoothSurfaceNormal3D(ant, dt, ctx.terrain);
        return;
      }
    }
  }

  let dx = goalX - ant.x;
  let dz = goalZ - ant.z;
  const dXZ = Math.hypot(dx, dz);

  // If a surface forager reached its random patrol point without finding food, pick a new task/spot immediately
  if (targetOnSurface && dXZ < 0.85 && ant.task === 'foraging' && ant.caste !== 'queen') {
    ctx.onAssignWorkerTask(ant);
    return;
  }

  if (dXZ > 0.35) {
    dx /= dXZ;
    dz /= dXZ;
  } else {
    dx = ant.dirX;
    dz = ant.dirZ;
    const dl = Math.hypot(dx, dz) || 1;
    dx /= dl;
    dz /= dl;
  }

  const nx = clamp(ant.x + dx * stepDist, 2.5, GRID_W - 2.5);
  const nz = clamp(ant.z + dz * stepDist, 2.5, GRID_D - 2.5);
  const ny = ctx.terrain.getSurfaceY(nx, nz) - 0.3;

  const moved = dist3(ant.x, ant.y, ant.z, nx, ny, nz);
  if (moved > 1e-4) {
    const tDirX = (nx - ant.x) / moved;
    const tDirY = (ny - ant.y) / moved;
    const tDirZ = (nz - ant.z) / moved;
    const blend = Math.min(1, dt * 8.0);
    ant.dirX += (tDirX - ant.dirX) * blend;
    ant.dirY += (tDirY - ant.dirY) * blend;
    ant.dirZ += (tDirZ - ant.dirZ) * blend;
    const l = Math.hypot(ant.dirX, ant.dirY, ant.dirZ) || 1;
    ant.dirX /= l;
    ant.dirY /= l;
    ant.dirZ /= l;
  }

  ant.vx = (nx - ant.x) / Math.max(dt, 0.001);
  ant.vy = (ny - ant.y) / Math.max(dt, 0.001);
  ant.vz = (nz - ant.z) / Math.max(dt, 0.001);
  ant.x = nx;
  ant.y = ny;
  ant.z = nz;
  ant.legPhase += moved * 4.5;
  ant.speedNorm = dXZ > 0.35 ? 0.95 : 0.25;
  ant.mandibleOpen =
    ant.task === 'alarm_response' ? 0.9 : ant.carrying !== 'none' ? 0.52 : 0.14;

  // Anti-stall monitor on surface (e.g. if an entrance was packed over by the user)
  if (dist3(ant.x, ant.y, ant.z, ant.anchorX, ant.anchorY, ant.anchorZ) > 1.8) {
    ant.anchorX = ant.x;
    ant.anchorY = ant.y;
    ant.anchorZ = ant.z;
    ant.stuckTimer = 0;
  } else {
    ant.stuckTimer += dt;
    if (ant.stuckTimer > 2.2) {
      ant.stuckTimer = 0;
      if (ant.caste !== 'queen') {
        ctx.onAssignWorkerTask(ant);
      }
    }
  }

  // Grounding invariant: never float above the 3D topsoil even if an avalanche lowers ground underneath
  const finalSurf = ctx.terrain.getSurfaceY(ant.x, ant.z);
  if (ant.y < finalSurf - 0.65) {
    ant.y = finalSurf - 0.3;
  }

  updateSmoothSurfaceNormal3D(ant, dt, ctx.terrain);
}
