import {
  createProfiles,
  collectObservation,
  capturePublicFleets,
  createPlanningInput,
  emergencyPlanningFallback,
} from "./enemy-ai.js";
import { createHyperspace, jumpSchedule } from "./hyperspace.js";
import { enrichObservationGeometry } from "../ai-native/bridge/asset-geometry.mjs";
import { createCombatManeuver } from "./combat-maneuver.js";
import { createTactics } from "./tactics.js";
import { createMovementCollision } from "./movement-collision.js";
import { createCooperation } from "./cooperation.js";
import { createCombatResolution } from "./combat-resolution.js";
import { createFormation, FORMATION_SPACING_POLICY } from "./formation.js";
import {
  selectMoveTarget,
  executeMotion,
  resolveMotion,
} from "./movement-control.js";
import { createNavigation } from "./navigation.js";
export {
  captureMuzzleChain,
  muzzlePoseFromData,
  buildWeaponAimSamples,
} from "./muzzle-pose.js";
import {
  getRoster,
  rebuildRoster,
  invalidateRoster,
  invalidateAliveChange,
  nextFleetDisplayName,
  nextFleetInternalId,
  fleetPlannedCount,
  fleetLifecycle,
  releaseDestroyedFleetAssets,
  removeEmptyFleet,
  nextShipDisplayName,
  MIN_NEW_FLEET_SIZE,
} from "./roster.js";
export { invalidateRoster, invalidateAliveChange };
import * as THREE from "three";
import { ShipSpatialIndex } from "./spatial-index.js";
export { ShipSpatialIndex };
import {
  segmentSphere,
  findFirstContact,
  findFirstCompoundContact,
} from "./hit-resolution.js";
export { segmentSphere };
import {
  ZONES,
  SCORE_CONFIG,
  zoneCounts,
  zoneCaptureSeconds,
  scoreZones,
  createZones,
  updateZones,
  calculateIncome,
} from "./scoring.js";
export { ZONES, SCORE_CONFIG, zoneCounts, zoneCaptureSeconds, scoreZones };
import { createEconomy, fleetHomePosition } from "./economy.js";

// Prototype values: finite symmetric battlefield, command grid, and movement tuning.
export const CONFIG = Object.freeze({
  dt: 1 / 60,
  duration: 30,
  maxFrame: 0.25,
  maxSteps: 12,
  spacing: 4,
  weaponRange: 45,
  arrivalDistance: 0.04,
  arrivalSpeed: 0.1,
  shipSpeed: 5,
  acceleration: 4,
  turnRate: 1.4,
});
export const FLEET_CRUISE_FACTOR = 0.8;
export const COMMAND_GRID = Object.freeze({
  origin: Object.freeze({ x: 0, y: 0, z: 0 }),
  spacing: 2,
  displaySpacing: 8,
});
export const BATTLEFIELD = Object.freeze({
  min: Object.freeze({ x: -120, y: -52, z: -120 }),
  max: Object.freeze({ x: 120, y: 52, z: 120 }),
});
// The command grid stays fixed; physical maneuvering has room around all six sides.
export const MOVEMENT_BOUNDS = Object.freeze({
  min: Object.freeze({ x: -160, y: -90, z: -160 }),
  max: Object.freeze({ x: 160, y: 90, z: 160 }),
});
const vec = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const axes = ["x", "y", "z"];
export function gridToWorld(point, grid = COMMAND_GRID) {
  if (
    !grid ||
    !Number.isFinite(grid.spacing) ||
    grid.spacing <= 0 ||
    !axes.every((a) => Number.isFinite(grid.origin[a]))
  )
    throw new Error("격자 설정이 올바르지 않습니다.");
  if (
    !point ||
    !["ix", "iy", "iz"].every((k) => Number.isSafeInteger(point[k]))
  )
    throw new Error("격자 좌표는 안전한 정수여야 합니다.");
  const p = vec(
    grid.origin.x + point.ix * grid.spacing,
    grid.origin.y + point.iy * grid.spacing,
    grid.origin.z + point.iz * grid.spacing,
  );
  if (!p.toArray().every(Number.isFinite))
    throw new Error("월드 좌표가 유효하지 않습니다.");
  return p;
}
export function worldToNearestGrid(position, grid = COMMAND_GRID) {
  if (
    !position ||
    !axes.every((a) => Number.isFinite(position[a])) ||
    !grid ||
    !Number.isFinite(grid.spacing) ||
    grid.spacing <= 0 ||
    !axes.every((a) => Number.isFinite(grid.origin[a]))
  )
    throw new Error("좌표 또는 격자 설정이 유효하지 않습니다.");
  const round = (value) => Math.sign(value) * Math.floor(Math.abs(value) + 0.5);
  const point = {
    ix: round((position.x - grid.origin.x) / grid.spacing),
    iy: round((position.y - grid.origin.y) / grid.spacing),
    iz: round((position.z - grid.origin.z) / grid.spacing),
  };
  gridToWorld(point, grid);
  return point;
}
export function insideBattlefield(p, bounds = BATTLEFIELD) {
  return (
    !!p &&
    axes.every(
      (a) =>
        Number.isFinite(p[a]) &&
        Number.isFinite(bounds.min[a]) &&
        Number.isFinite(bounds.max[a]) &&
        bounds.min[a] <= bounds.max[a] &&
        p[a] >= bounds.min[a] &&
        p[a] <= bounds.max[a],
    )
  );
}
export const PATROL_MAX_POINTS = 32;
export const ENCOUNTER_CONFIG = Object.freeze({
  enter: 38,
  exit: 48,
  grace: 2,
  minRange: 24,
  maxRange: 24,
  scanTicks: 12,
});
function resetEncounter(f, { reason = "", retryAt = 0 } = {}) {
  const e = f.encounter;
  Object.assign(e, {
    active: false,
    enemyId: null,
    policy: null,
    revision: f.tactics.revision,
    anchorRevision: f.tactics.anchorRevision,
    outside: 0,
    defensePoint: null,
    defenseSource: null,
    defenseRotation: null,
    arrived: false,
    mode: "HOLD",
    target: null,
    face: null,
    breakthrough: null,
    lineEngaged: false,
    lineOffsets: null,
    lineBoundary: false,
    lineOutOfRange: false,
    lineOutside: 0,
    lineNoShot: false,
    lineStall: 0,
    contactLost: false,
    threatEntered: false,
    defenseBestError: Infinity,
    defenseBestHeadingError: Infinity,
    defenseStallTime: 0,
    defenseReadyTime: 0,
    defenseRosterKey: null,
    reason,
    retryAt,
  });
  f.safetyStop = false;
  f.pathBlockId = null;
}
function resetColumnRoute(f) {
  f.columnGoal = null;
  f.columnGoalKey = null;
  f.columnMode = null;
  f.patrolLoop = null;
}
export function setCombatPolicy(f, policy) {
  if (!["COLUMN", "LINE", "POINT_DEFENSE", "BREAKTHROUGH"].includes(policy))
    throw Error("교전 대응이 올바르지 않습니다.");
  if (f.tactics.policy !== policy) {
    f.tactics.policy = policy;
    f.tactics.revision++;
    f.columnLeaderType = null;
    f.assembly = null;
    f.size.copy(sizeForSpacing(f.ships.length, f.spacingLevels, policy));
    resetEncounter(f);
    resetColumnRoute(f);
    f.columnPath = null;
  }
}
export function setDefenseAnchor(f, point) {
  if (point !== null) validPoint(point);
  const next = point ? copyPoint(point) : null;
  if (JSON.stringify(f.tactics.defenseAnchor) !== JSON.stringify(next)) {
    f.tactics.defenseAnchor = next;
    f.tactics.anchorRevision++;
  }
}
const copyPoint = (p) => ({ ix: p.ix, iy: p.iy, iz: p.iz });
const pointKey = (p) => p.ix + "," + p.iy + "," + p.iz;
function validPoint(point) {
  const world = gridToWorld(point);
  if (!insideBattlefield(world))
    throw new Error("전장 경계 밖의 목표는 지정할 수 없습니다.");
  return world;
}
function refreshMovementTarget(f) {
  const order = f.movement,
    point =
      order.policy === "PATROL"
        ? order.patrolPoints[order.activeIndex]
        : order.movePoint;
  if (!point) {
    f.destinationIndex = null;
    f.destination.copy(f.anchor);
    return;
  }
  f.destinationIndex = copyPoint(point);
  f.destination.copy(validPoint(point));
}
// The command corridor is independent of encounters and survives target changes.
function resetLineOperation(f) {
  if (f.encounter?.active && f.encounter.policy === "LINE") resetEncounter(f);
  const m = f.movement,
    pts = m.patrolPoints ?? [],
    a =
      m.policy === "PATROL" && pts.length > 1
        ? gridToWorld(
            pts[
              pts.length === 2
                ? 1
                : (m.activeIndex + pts.length - 1) % pts.length
            ],
          )
        : f.anchor.clone(),
    b =
      m.policy === "PATROL" && pts.length > 1
        ? gridToWorld(pts[m.activeIndex ?? 0])
        : m.movePoint
          ? gridToWorld(m.movePoint)
          : a.clone(),
    d = b.clone().sub(a);
  f.lineOperation = {
    a,
    b,
    d,
    lengthSq: d.lengthSq(),
    rosterRevision: -1,
    range: 0,
    segmentIndex: m.activeIndex ?? 0,
  };
}
function lineOperation(f) {
  if (!f.lineOperation) resetLineOperation(f);
  const op = f.lineOperation,
    m = f.movement;
  if (
    m.policy === "PATROL" &&
    m.patrolPoints.length > 2 &&
    op.segmentIndex !== m.activeIndex
  )
    resetLineOperation(f);
  const current = f.lineOperation;
  if (current.rosterRevision !== (f.rosterRevision ?? 0)) {
    current.range = 0;
    for (const ship of f.ships)
      if (ship.alive && ship.fieldActive !== false)
        for (const w of ship.weapons ?? []) {
          const range = w.range ?? w.balance?.range;
          if (Number.isFinite(range))
            current.range = Math.max(current.range, range);
        }
    current.rosterRevision = f.rosterRevision ?? 0;
  }
  return current;
}
const lineClosest = (op, p) =>
  op.a
    .clone()
    .addScaledVector(
      op.d,
      op.lengthSq > 1e-9
        ? THREE.MathUtils.clamp(
            p.clone().sub(op.a).dot(op.d) / op.lengthSq,
            0,
            1,
          )
        : 0,
    );
function lineDistanceSq(f, p) {
  return p.distanceToSquared(lineClosest(lineOperation(f), p));
}
function lineLimit(f, p) {
  const op = lineOperation(f),
    q = lineClosest(op, p),
    v = p.clone().sub(q),
    d = v.lengthSq(),
    r = op.range * 0.5;
  return d > r * r && d > 1e-9
    ? q.addScaledVector(v, r / Math.sqrt(d))
    : p.clone();
}
export function setDestination(f, point) {
  if (
    point === null &&
    f.movement.movePoint === null &&
    f.movement.policy === "MOVE" &&
    f.lineOperation
  )
    return;
  if (
    point !== null &&
    f.movement.policy === "MOVE" &&
    f.movement.movePoint &&
    pointKey(point) === pointKey(f.movement.movePoint)
  )
    return;
  if (point === null) {
    f.movement.movePoint = null;
    f.movement.policy = "MOVE";
    f.movement.revision++;
    f.destinationIndex = null;
    f.destination.copy(f.anchor);
    f.arrived = false;
    resetColumnRoute(f);
    resetLineOperation(f);
    return;
  }
  validPoint(point);
  f.movement.movePoint = copyPoint(point);
  if (f.movement.policy === "MOVE") {
    refreshMovementTarget(f);
    f.arrived = false;
    resetColumnRoute(f);
  }
  resetLineOperation(f);
}
export function setMovementPolicy(f, policy) {
  if (!["MOVE", "PATROL"].includes(policy))
    throw Error("이동 명령이 올바르지 않습니다.");
  if (
    policy === "PATROL" &&
    new Set(f.movement.patrolPoints.map(pointKey)).size < 2
  )
    throw Error("서로 다른 경유점 두 개 이상이 필요합니다.");
  if (f.movement.policy === policy) return;
  f.movement.policy = policy;
  refreshMovementTarget(f);
  f.arrived = false;
  resetColumnRoute(f);
  resetLineOperation(f);
}
export function setPatrolRoute(f, points) {
  if (
    !Array.isArray(points) ||
    points.length < 2 ||
    points.length > PATROL_MAX_POINTS
  )
    throw Error("경유점은 2개 이상 32개 이하이어야 합니다.");
  const copy = points.map((p) => {
    validPoint(p);
    return copyPoint(p);
  });
  if (new Set(copy.map(pointKey)).size < 2)
    throw Error("서로 다른 경유점 두 개 이상이 필요합니다.");
  const order = f.movement;
  if (JSON.stringify(order.patrolPoints) === JSON.stringify(copy)) return false;
  order.patrolPoints = copy;
  order.revision++;
  order.activeIndex = 0;
  if (order.policy === "PATROL") {
    refreshMovementTarget(f);
    f.arrived = false;
    resetColumnRoute(f);
    resetLineOperation(f);
  }
  return true;
}
function advancePatrol(f) {
  const order = f.movement;
  if (
    order.policy !== "PATROL" ||
    (f.tactics.policy === "COLUMN" && order.patrolPoints.length === 2)
  )
    return;
  const points = order.patrolPoints;
  if (points.length < 2) return;
  const tolerance =
    f.tactics.policy === "COLUMN" ? 0.8 : CONFIG.arrivalDistance;
  let checked = 0;
  while (
    checked < points.length &&
    (f.anchor.distanceTo(f.destination) <= tolerance ||
      (f.previousAnchor &&
        new THREE.Line3(f.previousAnchor, f.anchor)
          .closestPointToPoint(f.destination, true, vec())
          .distanceTo(f.destination) <= tolerance))
  ) {
    order.activeIndex = (order.activeIndex + 1) % points.length;
    refreshMovementTarget(f);
    checked++;
  }
  if (checked) {
    f.arrived = false;
    resetColumnRoute(f);
  }
}
// Two-point column patrol is an internal, fixed four-corner circuit.
function columnPatrolLoop(f, leader, layout) {
  if (f.movement.policy !== "PATROL" || f.movement.patrolPoints.length !== 2) {
    f.patrolLoop = null;
    return null;
  }
  const cached = f.patrolLoop;
  if (
    cached &&
    cached.movementRevision === f.movement.revision &&
    cached.layoutKey === layout.key &&
    cached.scale === layout.scale &&
    cached.maxRank === layout.maxRank &&
    cached.leaderId === leader.id
  )
    return cached;
  const key = {
    movementRevision: f.movement.revision,
    layoutKey: layout.key,
    scale: layout.scale,
    maxRank: layout.maxRank,
    leaderId: leader.id,
  };
  const A = gridToWorld(f.movement.patrolPoints[0]),
    B = gridToWorld(f.movement.patrolPoints[1]),
    axis = B.clone().sub(A),
    length = axis.length();
  if (length < 1e-8) return null;
  axis.normalize();
  const offset = layout.byId.get(leader.id),
    radius = Math.max(
      ...f.ships.filter((s) => s.alive).map((s) => s.collisionRadius ?? 1.1),
    ),
    half =
      Math.max(
        ...layout.cells.map((c) =>
          Math.hypot(
            (c.x - offset.x) * layout.scale,
            (c.y - offset.y) * layout.scale,
          ),
        ),
      ) + radius,
    margin = COOPERATION.clearance,
    gap = SPACING_LEVELS[f.spacingLevels.z] * layout.scale,
    width = Math.max(
      2 * half + margin,
      (layout.totalDistance + gap) / 2 - length + margin,
    ),
    base = vec(0, 1, 0).cross(axis);
  if (base.lengthSq() < 1e-8) base.set(1, 0, 0).cross(axis);
  base.normalize();
  let chosen = null;
  for (const normal of [base, axis.clone().cross(base).normalize()]) {
    const points = [
        A.clone().addScaledVector(normal, width / 2),
        B.clone().addScaledVector(normal, width / 2),
        B.clone().addScaledVector(normal, -width / 2),
        A.clone().addScaledVector(normal, -width / 2),
      ],
      shift = vec();
    let valid = true;
    for (const k of axes) {
      const low = Math.min(...points.map((p) => p[k])),
        high = Math.max(...points.map((p) => p[k])),
        min = MOVEMENT_BOUNDS.min[k] + half,
        max = MOVEMENT_BOUNDS.max[k] - half;
      if (high - low > max - min) {
        valid = false;
        break;
      }
      shift[k] = low < min ? min - low : high > max ? max - high : 0;
    }
    if (valid) {
      points.forEach((p) => p.add(shift));
      chosen = points;
      break;
    }
  }
  if (!chosen) {
    f.patrolLoop = {
      ...key,
      valid: false,
      reason: "전장 경계 안에 순찰 경로를 배치할 공간이 없습니다.",
    };
    f.encounter.reason = f.patrolLoop.reason;
    return f.patrolLoop;
  }
  const heading = vec(0, 0, 1).applyQuaternion(leader.rotation),
    candidates = [];
  for (const direction of [1, -1])
    for (let i = 0; i < 4; i++) {
      const previous = chosen[(i - direction + 4) % 4],
        tangent = chosen[i].clone().sub(previous).normalize(),
        to = chosen[i].clone().sub(leader.position),
        penalty = Math.max(0, -heading.dot(tangent)) * width;
      candidates.push({ i, direction, cost: to.length() + penalty });
    }
  candidates.sort(
    (a, b) => a.cost - b.cost || b.direction - a.direction || a.i - b.i,
  );
  f.slotVelocityHistory = null;
  f.patrolLoop = {
    ...key,
    valid: true,
    points: chosen,
    index: candidates[0].i,
    direction: candidates[0].direction,
    previous: leader.position.clone(),
  };
  return f.patrolLoop;
}
function advanceColumnLoop(f, leader, loop) {
  if (
    !loop?.valid ||
    f.safetyStop ||
    leader.yieldState ||
    f.columnPath?.returning
  )
    return;
  const target = loop.points[loop.index],
    next = loop.points[(loop.index + loop.direction + 4) % 4],
    previous = loop.points[(loop.index - loop.direction + 4) % 4],
    tolerance = Math.min(
      1,
      previous.distanceTo(target) / 4,
      target.distanceTo(next) / 4,
    ),
    swept = new THREE.Line3(loop.previous, leader.position)
      .closestPointToPoint(target, true, vec())
      .distanceTo(target);
  if (leader.position.distanceTo(target) <= tolerance || swept <= tolerance) {
    loop.index = (loop.index + loop.direction + 4) % 4;
    f.columnGoal = null;
    f.slotVelocityHistory = null;
  }
  loop.previous.copy(leader.position);
}

let balanceConfig = null;
let balanceRevision = 0;
let aiMatchSerial = 0;
export function configureBalance(balance) {
  balanceConfig = balance;
  balanceRevision++;
  Object.assign(SCORE_CONFIG, {
    tickCount: balance.rules.score_interval_sec / CONFIG.dt,
    zoneIncome: balance.rules.zone_income ?? 1,
    homeBase: balance.rules.home_base_income ?? 2,
    ownedFactor: balance.rules.home_owned_factor ?? 0.5,
    maximumFactor: balance.rules.home_maximum_factor ?? 0.5,
    captureNormal: balance.rules.capture_normal_sec ?? 10,
    captureEnhanced: balance.rules.capture_enhanced_sec ?? 30,
    captureHome: balance.rules.capture_home_sec ?? 60,
    enhancedShieldMultiplier: balance.rules.enhanced_shield_multiplier ?? 2,
    homeShieldMultiplier: balance.rules.home_shield_multiplier ?? 3,
    enhancedCombatEfficiency:
      balance.rules.enhanced_combat_shield_efficiency ?? 0.5,
    homeCombatEfficiency: balance.rules.home_combat_shield_efficiency ?? 0.5,
    shieldPerSecond: balance.rules.shield_regen_per_sec ?? 5,
    homeHullPerSecond: balance.rules.home_hull_regen_per_sec ?? 10,
    repairDelay: balance.rules.repair_delay_sec ?? 5,
    victory: balance.rules.victory_score,
  });
  Object.assign(ECONOMY_CONFIG, {
    price: balance.ship.price,
    maxOwned: balance.rules.max_owned ?? 64,
  });
}
export const ship = (id, fleetId, shipType = "LC01") => {
  const spec =
    balanceConfig?.shipSpecs?.get(shipType) ??
    (shipType === "LC01" ? balanceConfig?.ship : null);
  if (balanceConfig && !spec)
    throw Error("함선 기동 설정을 찾을 수 없습니다: " + shipType);
  return {
    id,
    fleetId,
    shipType,
    position: vec(),
    velocity: vec(),
    rotation: new THREE.Quaternion(),
    hp: spec?.max_hp ?? 1000,
    maxHp: spec?.max_hp ?? 1000,
    shield: spec?.max_shield ?? 0,
    maxShield: spec?.max_shield ?? 0,
    forwardSpeed: spec?.forward_speed ?? CONFIG.shipSpeed,
    maneuver: spec?.maneuver ?? null,
    propulsionForward: 0,
    propulsionVertical: 0,
    propulsionLateral: 0,
    propulsionMode: "MAIN",
    yawVelocity: 0,
    pitchVelocity: 0,
    rollVelocity: 0,
    alive: true,
    weapons: [],
  };
};
function fleet(id, team, anchor, destination, count) {
  const ships = Array.from({ length: count }, (_, i) =>
    ship(`${id}-${i + 1}`, id),
  );
  const f = {
    id,
    team,
    formationRevision: 0,
    rosterRevision: 0,
    anchor: anchor.clone(),
    velocity: vec(),
    rotation: new THREE.Quaternion(),
    destination: vec(),
    destinationIndex: null,
    movement: {
      policy: "MOVE",
      movePoint: null,
      patrolPoints: [],
      revision: 0,
      activeIndex: 0,
    },
    tactics: {
      policy: "COLUMN",
      revision: 0,
      defenseAnchor: null,
      anchorRevision: 0,
    },
    encounter: {
      active: false,
      enemyId: null,
      policy: null,
      revision: 0,
      anchorRevision: 0,
      outside: 0,
      defensePoint: null,
      defenseSource: null,
      arrived: false,
      mode: "HOLD",
    },
    size: vec(8, 8, 8),
    spacingLevels: { x: "normal", y: "normal", z: "normal" },
    ships,
    arrived: false,
    lastHorizontal: vec(0, 0, 1),
    posture: "MOVING",
    pathBlockId: null,
  };
  f.size.copy(sizeForSpacing(count, f.spacingLevels, "COLUMN"));
  setDestination(f, worldToNearestGrid(destination));
  return f;
}
const {
  dimensions,
  grid,
  SPACING_LEVELS,
  FORMATION_CONFIG,
  effectiveSpacing,
  columnDimensions,
  columnLayout,
  columnLeader,
  sizeForSpacing,
  validateSize,
  rawSlotsInOrder,
  assignSlots,
  rawSlots,
  chooseDefenseRotation,
  updateColumnPath,
  sampleColumnPath,
  columnPathSlots,
  slots,
  formationSlotVelocities,
  constrainedColumnSlots,
  beginSlotRead,
  endSlotRead,
} = createFormation({
  CONFIG,
  BATTLEFIELD: MOVEMENT_BOUNDS,
  axes,
  vec,
  pointKey,
  resetColumnRoute,
  insideBattlefield: (p) => insideBattlefield(p, MOVEMENT_BOUNDS),
});
export {
  dimensions,
  grid,
  SPACING_LEVELS,
  FORMATION_CONFIG,
  effectiveSpacing,
  columnDimensions,
  sizeForSpacing,
  validateSize,
  slots,
  formationSlotVelocities,
};
const {
  NAVIGATION_CONFIG,
  choosePropulsion,
  navigateShip,
  integrateManeuver,
  steerShip,
  cloneManeuverState,
  predictManeuver,
} = createNavigation({
  CONFIG,
  BATTLEFIELD: MOVEMENT_BOUNDS,
  axes,
  vec,
  facing,
});
export {
  NAVIGATION_CONFIG,
  navigateShip,
  integrateManeuver,
  steerShip,
  cloneManeuverState,
  predictManeuver,
};
const approach = (a, b, step) => a + THREE.MathUtils.clamp(b - a, -step, step);
const {
  declareHyperspace,
  cancelHyperspace,
  advanceFleetJumps,
  jumpFacing,
  jumpReadiness,
  prepareJumpTurn,
} = createHyperspace({
  THREE,
  COMMAND_GRID,
  MOVEMENT_BOUNDS,
  axes,
  vec,
  gridToWorld,
  worldToNearestGrid,
  insideBattlefield,
  rawSlots,
  slots,
  facing,
  setCombatPolicy,
  setDefenseAnchor,
  setDestination,
  resetLineOperation,
  invalidateRoster,
});
export { declareHyperspace, cancelHyperspace };
export function initialState(mapSeed) {
  const fleets = [
    fleet("A", "ALLY", vec(-8, 0, 96), vec(-8, 0, 0), 4),
    fleet("B", "ALLY", vec(8, 0, 96), vec(8, 0, 0), 4),
    fleet("E", "ENEMY", vec(-8, 0, -96), vec(-8, 0, 0), 4),
    fleet("F", "ENEMY", vec(8, 0, -96), vec(8, 0, 0), 4),
  ];
  const shipNames = {}, namedFleets = [];
  for (const f of fleets) {
    f.displayName = nextFleetDisplayName(namedFleets, f.team);
    namedFleets.push(f);
    for (const unit of f.ships)
      unit.displayName = nextShipDisplayName(shipNames, f.team, unit.shipType);
  }
  for (const f of fleets) {
    const forward = vec(0, 0, f.team === "ALLY" ? -1 : 1);
    f.rotation.copy(facing(forward, vec(0, 1, 0)));
    f.lastHorizontal.copy(vec(forward.x, 0, forward.z).normalize());
    const points = slots(f);
    f.ships.forEach((s, i) => {
      s.position.copy(points[i]);
      s.rotation.copy(f.rotation);
    });
    setDestination(f, null);
  }
  const initial = {
    phase: "PREPARATION",
    time: 0,
    remaining: CONFIG.duration,
    fleets,
    zones: createZones(mapSeed),
    zoneMaximum: { ALLY: 0, ENEMY: 0 },
    turnId: 0,
    shotEffects: [],
    fxRequests: [],
    attackEvents: [],
    nextAttackId: 1,
    combatStats: {},
    scores: { ALLY: 0, ENEMY: 0 },
    scoreTicks: 0,
    result: null,
    combat: null,
    reserves: [],
    purchaseResults: {},
    nextShipId: 1,
    nextFleetId: 1,
    displayShipSerial: shipNames,
    preparationId: 0,
    aiPrepared: -1,
    assetsAvailable: true,
    stalledDeployments: 0,
  };
  initial.enemyPublicSnapshot = capturePublicFleets(initial);
  return initial;
}
// User-created empty fleets are drafts until a ship or reserve is assigned.
export function createEmptyFleet(state, sourceId) {
  if (state.aiPlanningLock) return { ok: false, reason: "적 지휘 계획 중입니다." };
  return createFleetDraft(state, "ALLY", sourceId);
}
function createFleetDraft(state, team, sourceId = null) {
  if (state.phase !== "PREPARATION" || state.result)
    return { ok: false, reason: "준비 단계에서만 함대를 추가할 수 있습니다." };
  const source = state.fleets.find(
    (f) => f.id === sourceId && f.team === team,
  );
  if (
    state.fleets.some(
      (f) => f.team === team && f.emptyDraft && fleetPlannedCount(state, f) === 0,
    )
  )
    return { ok: false, reason: "먼저 빈 함대에 함선을 배치하세요." };
  const id = nextFleetInternalId(state, team);
  const created = fleetFactoryForReserve(id, team, state);
  created.displayName = nextFleetDisplayName(state.fleets, team);
  if (source) {
    created.rotation.copy(source.rotation);
    created.lastHorizontal.copy(source.lastHorizontal);
    created.spacingLevels = { ...source.spacingLevels };
  }
  created.size.copy(sizeForSpacing(0, created.spacingLevels));
  state.fleets.push(created);
  invalidateRoster(state, created);
  return { ok: true, fleet: created };
}
// Phase 3 prototype: values are tuning settings, not final game balance.
export const ECONOMY_CONFIG = {
  typeId: "light-cruiser-01",
  price: 30,
  maxOwned: 64,
  spawnSpacing: 4,
  spawnSearchDepth: 48,
  spawnRadius: 1.1,
};
const { purchaseShip, assignReserve, deployReserves } = createEconomy({
  ECONOMY_CONFIG,
  BATTLEFIELD: MOVEMENT_BOUNDS,
  ShipSpatialIndex,
  axes,
  vec,
  ship,
  fleet,
  sizeForSpacing,
  slots,
  invalidateRoster,
  worldToNearestGrid,
  gridToWorld,
  insideBattlefield,
  setPatrolRoute,
  nextShipDisplayName,
  getShipSpec: (type) => balanceConfig?.shipSpecs?.get(type),
});
export { purchaseShip, assignReserve, deployReserves };
function fleetFactoryForReserve(id, team, state) {
  const position = fleetHomePosition(state, team, vec),
    created = fleet(id, team, position, position, 0);
  const forward = vec(0, 0, team === "ALLY" ? -1 : 1);
  created.rotation.copy(facing(forward, vec(0, 1, 0)));
  created.lastHorizontal.copy(forward);
  created.emptyDraft = true;
  setDestination(created, null);
  return created;
}
const pointForAI = (p) => ({ x: p.x, y: p.y, z: p.z });
// Constructed on the authority side; contains only copyable, public or own data.
export function createAIRulesSnapshot(state, profiles, turn) {
  const score = { ...SCORE_CONFIG };
  const bounds = (b) => ({ min: pointForAI(b.min), max: pointForAI(b.max) });
  const publicIncome = Object.fromEntries(["ALLY", "ENEMY"].map((team) => {
    const latched = state.homeIncomeDisabledTurnId?.[team] === turn;
    const declared = (state.publicJumpNotices ?? []).some((n) => n.team === team && n.turn === turn);
    const ownDeclared = team === "ENEMY" && state.fleets.some((f) => f.team === team && f.jump?.phase === "DECLARED" && f.jump.turnId === turn);
    return [team, calculateIncome(state, team, { turnId: turn, homeIncomeDisabled: latched || declared || ownDeclared })];
  }));
  const rules = {
    victory: score.victory, captureNormal: score.captureNormal, captureEnhanced: score.captureEnhanced,
    captureHome: score.captureHome, enhancedShieldMultiplier: score.enhancedShieldMultiplier,
    homeShieldMultiplier: score.homeShieldMultiplier, enhancedCombatEfficiency: score.enhancedCombatEfficiency,
    homeCombatEfficiency: score.homeCombatEfficiency, zoneIncome: score.zoneIncome, homeBase: score.homeBase,
    owned: score.ownedFactor, peak: score.maximumFactor, shield: score.shieldPerSecond,
    hull: score.homeHullPerSecond, repair: score.repairDelay, maxOwned: ECONOMY_CONFIG.maxOwned,
  };
  const requiredPositive = [rules.victory, rules.captureNormal, rules.captureEnhanced, rules.captureHome, rules.maxOwned, CONFIG.dt, CONFIG.duration, score.tickCount];
  const errors = [
    ...(!balanceConfig ? ["validated balance is unavailable"] : []),
    ...(requiredPositive.some(value => !Number.isFinite(value) || value <= 0) ? ["invalid authoritative rule value"] : []),
    ...(!Object.keys(profiles).length ? ["no available ship profiles"] : []),
  ];
  return {
    rules, publicIncome, errors,
    ruleSnapshot: {
      clock: { fixedDt: CONFIG.dt, turnSeconds: CONFIG.duration, ticksPerTurn: Math.round(CONFIG.duration / CONFIG.dt), scoreIntervalTicks: score.tickCount, scoreIntervalSec: score.tickCount * CONFIG.dt, scoreTickPhase: state.scoreTicks ?? 0, time: state.time, turnId: state.turnId },
      map: { commandBounds: bounds(BATTLEFIELD), movementBounds: bounds(MOVEMENT_BOUNDS), grid: { ...COMMAND_GRID, origin: pointForAI(COMMAND_GRID.origin) }, seed: state.zones?.mapSeed ?? null },
      revision: { rules: balanceRevision, map: state.zones?.mapSeed ?? null, profiles: state.enemyAiProfileRevision ?? 0 },
      economy: { ...ECONOMY_CONFIG, minNewFleetSize: MIN_NEW_FLEET_SIZE },
      score, jump: jumpSchedule(1 / CONFIG.dt, CONFIG.duration),
      formation: { config: { ...FORMATION_CONFIG }, spacing: CONFIG.spacing, spacingLevels: structuredClone(SPACING_LEVELS), spacingPolicy: { ...FORMATION_SPACING_POLICY } },
      navigation: { ...NAVIGATION_CONFIG, fleetCruiseFactor: FLEET_CRUISE_FACTOR }, encounter: { ...ENCOUNTER_CONFIG }, columnStop: { ...COLUMN_STOP_CONFIG },
      profiles: structuredClone(profiles),
    },
  };
}
export function isNewCombatTurn(state) {
  return (
    state.phase === "PREPARATION" &&
    !state.result &&
    (state.turnId === 0 || state.remaining <= 0)
  );
}
function applyEnemyCommand(f, cmd) {
  const requested = cmd.target ?? (cmd.patrol?.length === 2 ? cmd.patrol[0] : null),
    target = requested ? worldToNearestGrid(requested) : null,
    patrol = cmd.patrol?.length === 2,
    samePatrol = patrol && f.movement.policy === "PATROL" && target &&
      f.movement.patrolPoints[0] && pointKey(target) === pointKey(f.movement.patrolPoints[0]),
    points = patrol ? (samePatrol ? f.movement.patrolPoints : [target, worldToNearestGrid(f.anchor)]) : null;
  if (
    !["COLUMN", "LINE", "POINT_DEFENSE", "BREAKTHROUGH"].includes(cmd.policy) ||
    (target && !insideBattlefield(gridToWorld(target))) ||
    (points && points.some((p) => !p || !insideBattlefield(gridToWorld(p)))) ||
    (points && pointKey(points[0]) === pointKey(points[1]))
  )
    throw Error("AI 목표 좌표가 유효하지 않습니다.");
  setCombatPolicy(f, cmd.policy);
  setDefenseAnchor(f, cmd.policy === "POINT_DEFENSE" ? target : null);
  if (points) {
    if (!samePatrol) setPatrolRoute(f, points);
    setMovementPolicy(f, "PATROL");
  } else {
    setMovementPolicy(f, "MOVE");
    setDestination(f, target);
  }
}
function boundedEnemyFallback(obs, reason, allowContest = true) {
  const fleets = obs.fleets.filter(f => f.team === "ENEMY" && !f.locked && !f.draft && f.ships.some(s => s.active && s.hp > 0));
  const orders = Object.fromEntries(fleets.map(f => [f.id,
    {kind:f.move ? "KEEP" : "HOLD", target:f.move ?? null, policy:f.policy || "COLUMN"}]));
  const home = obs.zones.find(z => z.type === "HOME" && z.affinity === "ENEMY" && z.captureFaction === "ALLY");
  if (allowContest && home && fleets.length) {
    const center = home.center ?? {x:(home.min.x+home.max.x)/2,y:(home.min.y+home.max.y)/2,z:(home.min.z+home.max.z)/2};
    const available = fleets.filter(f => f.position).sort((a,b) =>
      Math.hypot(a.position.x-center.x,a.position.y-center.y,a.position.z-center.z) -
      Math.hypot(b.position.x-center.x,b.position.y-center.y,b.position.z-center.z) || a.id.localeCompare(b.id));
    const f=available[0], speed=f && Math.min(...f.ships.filter(s=>s.active && s.hp>0).map(s=>s.profile?.speed ?? 0));
    const distance=f && Math.hypot(f.position.x-center.x,f.position.y-center.y,f.position.z-center.z);
    const deadline=(1-(home.progress??0))*(obs.rules.captureHome??0);
    if (f && speed>0 && distance/speed<=deadline) orders[f.id] = {kind:"CONTEST", target:center, policy:"COLUMN", zone:home.id};
  }
  const emergency=emergencyPlanningFallback(obs,orders,allowContest,allowContest);
  return {commands:emergency.orders, integratedPlan:{orders:emergency.orders,investments:emergency.investments,jumps:[],selection:"worker-fallback"},
    jumps:[], reason, diagnostics:{fallback:true}};
}
// Local authority fingerprint: never transmitted to the planning worker.
// It catches legal preparation mutations beyond rosterVersion, including
// orders, cash, public notices and map changes while an async request waits.
function planningAuthorityRevision(state) {
  const signature=JSON.stringify({phase:state.phase,turn:state.turnId,preparation:state.preparationId,
    scores:state.scores,zones:state.zones.map(z=>[z.id,z.ownerFaction,z.captureFaction,z.captureProgress,z.min.x,z.min.y,z.min.z,z.max.x,z.max.y,z.max.z]),
    fleets:state.fleets.filter(f=>f.team==="ENEMY").map(f=>[f.id,f.team,f.emptyDraft,f.tactics?.revision,f.movement?.revision,f.formationRevision,f.spacingLevels,f.destinationIndex,f.anchor,f.rotation,f.jump?.phase,f.jump?.destination,
      [...f.ships,...(f.stagedShips??[])].map(s=>[s.id,s.alive,s.fieldActive,s.hp,s.shield,s.position,s.rotation])]),
    reserves:state.reserves.filter(r=>r.team==="ENEMY").map(r=>[r.id,r.status,r.fleetId,r.typeId]), publicFleets:state.enemyPublicSnapshot, notices:state.publicJumpNotices});
  if(signature!==state.aiAuthoritySignature){state.aiAuthoritySignature=signature;state.aiObservationRevision=(state.aiObservationRevision??0)+1;}
  return state.aiObservationRevision;
}
// A preparation owns one shared in-flight PRE request, including stale retries.
const enemyPreRequests = new WeakMap();
export function prepareEnemyPreplan(state, { requestPlan } = {}) {
  if (!isNewCombatTurn(state)) return Promise.resolve(null);
  const turn = state.turnId + 1, preparationId = state.preparationId;
  if (state.aiPlanningSession?.turn === turn) return Promise.resolve(state.aiPlanningSession);
  const existing = enemyPreRequests.get(state);
  if (existing && existing.turn === turn && existing.preparationId === preparationId) return existing.promise;
  const entry = { turn, preparationId, promise: null };
  entry.promise = (async () => {
    while (isNewCombatTurn(state) && state.turnId + 1 === turn && state.preparationId === preparationId) {
      const result = await prepareEnemyAI(state, { revealOnly: true, requestPlan });
      if (result) return result;
    }
    return null;
  })().finally(() => { if (enemyPreRequests.get(state) === entry) enemyPreRequests.delete(state); });
  enemyPreRequests.set(state, entry);
  return entry.promise;
}
export async function prepareEnemyAI(state, { revealOnly = false, requestPlan, reusePlan = null } = {}) {
  if (!isNewCombatTurn(state)) return null;
  const turn = state.turnId + 1,
    memory = (state.enemyAiMemory ??= {
      lastCommittedTurnId: 0,
      history: [],
      opponentPeak: 0,
    });
  if (memory.lastCommittedTurnId === turn) return memory.lastDecision;
  if (!revealOnly && memory.lastPreparedTurnId === turn) return memory.lastDecision;
  if (revealOnly && state.aiPlanningSession?.turn === turn) return state.aiPlanningSession;
  if (!revealOnly && state.aiPlanningSession?.turn !== turn) return null;
  if (!revealOnly) {
    const ally = state.fleets.filter(f => f.team === "ALLY" && f.jump?.phase === "DECLARED" && f.jump.turnId === turn);
    const session = state.aiPlanningSession;
    const enemyDeclared = state.fleets.some(f => f.team === "ENEMY" && f.jump?.phase === "DECLARED" && f.jump.turnId === turn);
    planningAuthorityRevision(state);
    if (reusePlan && (reusePlan !== session?.prePlan || ally.length || enemyDeclared ||
        session.preAuthoritySignature !== state.aiAuthoritySignature ||
        session.preBalanceRevision !== balanceRevision || session.preProfileRevision !== state.enemyAiProfileRevision ||
        session.preMapRevision !== (state.zones?.mapSeed ?? null))) reusePlan = null;
    for (const f of ally) f.jump.publicLocked = true;
    state.publicJumpNotices = [...(state.publicJumpNotices ?? []).filter(n => n.team !== "ALLY"), ...ally.map(f => ({fleetId:f.id, team:f.team, destination:pointForAI(f.jump.destination), policy:f.jump.policy, turn}))];
  }
  const lastDecision = memory.lastDecision,
    actual = lastDecision?.startScores
      ? {
          scoreDelta:
            state.scores.ENEMY -
            state.scores.ALLY -
            (lastDecision.startScores.ENEMY - lastDecision.startScores.ALLY),
          expectedScoreDelta:
            lastDecision.plan?.assessment?.base?.scoreAt30 ?? null,
          ownLosses: (lastDecision.startOwnShips ?? []).filter(id => !state.fleets.some(f => f.team === "ENEMY" && f.ships.some(s => s.id === id && s.alive))),
          ownHealthChanges:state.fleets.filter(f=>f.team==="ENEMY").flatMap(f=>f.ships.filter(s=>s.alive && lastDecision.startOwnHealth?.[s.id]).map(s=>({id:s.id,hp:s.hp-lastDecision.startOwnHealth[s.id].hp,shield:s.shield-lastDecision.startOwnHealth[s.id].shield}))),
          zoneOwners: Object.fromEntries(state.zones.map(z => [z.id,z.ownerFaction])),
          scoreDeltaByTeam: {ENEMY:state.scores.ENEMY-lastDecision.startScores.ENEMY, ALLY:state.scores.ALLY-lastDecision.startScores.ALLY},
          ownGrossIncome:lastDecision.grossOwnIncome??0,
          ownRepairs:lastDecision.actualRepairs??{},
          ownJoinEvents:lastDecision.joinEvents??[],
          ownSpending:(lastDecision.actions??[]).filter(a=>a.kind==="purchase"&&a.ok).reduce((n,a)=>n+(a.price??0),0),
          turns: turn - lastDecision.turn,
        }
      : null;
  const planningStarted = performance.now();
  const inputs = state.enemyAiProfileInputs;
  if (!inputs || inputs.balanceRevision !== balanceRevision || inputs.radii !== state.shipSpawnRadii || inputs.directions !== state.aiWeaponProfiles) {
    state.enemyAiProfiles = createProfiles(balanceConfig, state.shipSpawnRadii, state.aiWeaponProfiles);
    state.enemyAiProfileInputs = { balanceRevision, radii: state.shipSpawnRadii, directions: state.aiWeaponProfiles };
    state.enemyAiProfileRevision = (state.enemyAiProfileRevision ?? 0) + 1;
  }
  const profiles = state.enemyAiProfiles,
    rulesInput = createAIRulesSnapshot(state, profiles, turn),
    collectedObservation = collectObservation(
      state,
      balanceConfig,
      profiles,
      turn,
      BATTLEFIELD,
      gridToWorld,
      rulesInput,
    );
  collectedObservation.movementBounds = { min: pointForAI(MOVEMENT_BOUNDS.min), max: pointForAI(MOVEMENT_BOUNDS.max) };
  if (state.enemyAiUseNative) {
    const enriched = enrichObservationGeometry(collectedObservation, state.aiGeometryMetadata);
    collectedObservation.profiles = enriched.profiles;
    collectedObservation.ruleSnapshot.profiles = structuredClone(enriched.profiles);
  }
  memory.opponentPeak = Math.max(memory.opponentPeak, collectedObservation.peaks.ALLY);
  const revealed =
    state.aiPlanningSession?.turn === turn &&
    state.aiPlanningSession.phase === "REVEALED";
  collectedObservation.publicJumpNotices = revealed ? structuredClone(state.publicJumpNotices ?? []) : [];
  for (const known of memory.publicJumps ?? []) {
    if (
      known.turn + 1 !== turn ||
      collectedObservation.fleets.some((f) => f.id === known.fleet.id)
    )
      continue;
    const f = structuredClone(known.fleet);
    f.ships.forEach((ship) => {
      ship.active = false;
    });
    f.locked = true;
    f.jump = {
      phase: "IN_TRANSIT",
      destination: { ...known.destination },
      origin: { ...f.position },
      turnId: known.turn,
    };
    collectedObservation.fleets.push(f);
  }
  memory.publicJumps = (memory.publicJumps ?? []).filter(
    (j) => j.turn + 1 >= turn,
  );
  state.aiMatchId ??= ++aiMatchSerial;
  const planningInput = createPlanningInput(collectedObservation, { turn, preparationId: state.preparationId, pass: revealed ? "POST" : "PRE", matchId: state.aiMatchId });
  planningInput.stamp.observationRevision = planningAuthorityRevision(state);
  const snapshotMs = performance.now() - planningStarted;
  state.enemyAiLastInputStamp = planningInput.stamp;
  const requestOwner = { turn, preparationId: state.preparationId, matchId: state.aiMatchId,
    profileRevision: state.enemyAiProfileRevision, balanceRevision, mapRevision: state.zones?.mapSeed ?? null,
    session: state.aiPlanningSession };
  state.enemyAiActiveRequest = requestOwner;
  const obs = planningInput.b0;
  const requestStillValid=()=>state.enemyAiActiveRequest===requestOwner && isNewCombatTurn(state) && state.turnId+1===turn && state.preparationId===requestOwner.preparationId && state.aiMatchId===requestOwner.matchId && state.enemyAiProfileRevision===requestOwner.profileRevision && balanceRevision===requestOwner.balanceRevision && (state.zones?.mapSeed??null)===requestOwner.mapRevision && state.aiPlanningSession===requestOwner.session && planningAuthorityRevision(state)===planningInput.stamp.observationRevision;
  const rejectStale=()=>{if(state.aiWorkerDiagnostics)state.aiWorkerDiagnostics.stale=(state.aiWorkerDiagnostics.stale??0)+1;return null;};
  let plan;
  try {
    if (rulesInput.errors.length) throw Error(rulesInput.errors.join(", "));
    if (!requestPlan) throw Error("AI Worker를 사용할 수 없습니다.");
    plan = reusePlan ?? await requestPlan(planningInput, {
      operationsByFleet: structuredClone(memory.operationsByFleet ?? {}),
      lastCommittedTurnId: memory.lastCommittedTurnId,
    }, {
      allowJump: !revealed,
      maxPairs: revealed ? 24 : 64,
      evaluateInvestment: true,
    });
    if (!requestStillValid()) return rejectStale();
    if (!plan || !plan.commands || typeof plan.commands !== "object" || !Array.isArray(plan.integratedPlan?.investments) ||
        !plan.integratedPlan?.orders || typeof plan.integratedPlan.orders !== "object" || !Array.isArray(plan.jumps ?? []))
      throw Error("잘못된 AI 계획 응답");
    const jumpIds = (plan.jumps ?? []).map(j => j.fleetId ?? j.fleetRef);
    if (new Set(jumpIds).size !== jumpIds.length || (plan.jumps ?? []).some(j =>
      !state.fleets.some(f => f.id === (j.fleetId ?? j.fleetRef) && f.team === "ENEMY" && !f.emptyDraft) ||
      !j.target || ![j.target.x,j.target.y,j.target.z].every(Number.isFinite) ||
      !["COLUMN","LINE","BREAKTHROUGH","POINT_DEFENSE"].includes(j.policy)))
      throw Error("잘못된 AI 도약 계획");
  } catch (error) {
    if (!requestStillValid()) return rejectStale();
    console.error("적 지휘 예측 실패", error);
    plan = boundedEnemyFallback(obs, String(error), rulesInput.errors.length === 0);
    plan.workerDiagnostics = {error:String(error), fallback:true, counters:{...(state.aiWorkerDiagnostics??{})}};
  }
  if (state.enemyAiActiveRequest === requestOwner) state.enemyAiActiveRequest = null;
  if (!revealed) {
    for (const jump of plan.jumps ?? (plan.jump ? [plan.jump] : [])) {
      const fleet = state.fleets.find(
        (f) => f.id === jump.fleetId && f.team === "ENEMY",
      );
      try {
        if (!fleet) throw Error("도약 함대 없음");
        declareHyperspace(
          state,
          fleet,
          worldToNearestGrid(jump.target),
          jump.policy,
        );
      } catch (error) {
        (plan.jumpFailures ??= []).push({
          fleetId: jump.fleetId,
          reason: error.message,
        });
      }
    }
    const declarations = state.fleets.filter(
      f => f.team === "ENEMY" && f.jump?.phase === "DECLARED" && f.jump.turnId === turn,
    );
    for (const f of declarations) f.jump.publicLocked = true;
    state.publicJumpNotices = declarations.map(f => ({
      fleetId: f.id, team: f.team, destination: pointForAI(f.jump.destination),
      policy: f.jump.policy, turn,
    }));
    planningAuthorityRevision(state);
    state.aiPlanningSession = { turn, phase: "REVEALED", jump: plan.jump, prePlan: plan,
      preAuthoritySignature: state.aiAuthoritySignature, preBalanceRevision: balanceRevision,
      preProfileRevision: state.enemyAiProfileRevision, preMapRevision: state.zones?.mapSeed ?? null };
    if (revealOnly) return state.aiPlanningSession;
  }
  for (const notice of (state.publicJumpNotices ?? []).filter(n => n.team === "ALLY")) {
    const fleet = obs.fleets.find(f => f.id === notice.fleetId && f.team === "ALLY");
    if (fleet) {
      memory.publicJumps ??= [];
      memory.publicJumps = memory.publicJumps.filter(j => j.fleet.id !== fleet.id);
      memory.publicJumps.push({turn, destination: {...notice.destination}, fleet: structuredClone(fleet)});
    }
  }
  const commitStarted = performance.now();
  // Reject a malformed or stale bundle set before any purchase is committed.
  const plannedBundles = plan.integratedPlan?.investments ?? [];
  const reserveIds = plannedBundles.flatMap(b => b.reserveIds ?? []);
  const refs = plannedBundles.map(b => b.targetFleetRef);
  const lines = plannedBundles.flatMap(b => b.purchaseLines ?? []);
  const total = lines.reduce((sum, line) => sum + (balanceConfig?.shipSpecs?.get(line.type)?.price ?? Infinity), 0);
  const owned = new Set([
    ...state.fleets.filter(f => f.team === "ENEMY").flatMap(f => [...f.ships, ...(f.stagedShips ?? [])]).filter(s => s.alive).map(s => s.id),
    ...state.reserves.filter(r => r.team === "ENEMY" && ["OWNED", "ASSIGNED"].includes(r.status)).map(r => r.id),
  ]);
  const impossibleDraft = plannedBundles.some(b => {
    if (b.mode !== "draft") return false;
    const target = state.fleets.find(f => f.id === b.targetFleetRef && f.team === "ENEMY");
    const ids = new Set([...(target?.stagedShips ?? []).filter(s => s.alive).map(s => s.id),
      ...state.reserves.filter(r => r.team === "ENEMY" && r.status === "ASSIGNED" && r.fleetId === target?.id).map(r => r.id),
      ...(b.reserveIds ?? [])]);
    return ids.size + (b.purchaseLines?.length ?? 0) < MIN_NEW_FLEET_SIZE;
  });
  const invalid = new Set(reserveIds).size !== reserveIds.length || new Set(refs).size !== refs.length ||
    plannedBundles.some(b => !["draft", "stage", "reinforce"].includes(b.mode) || !b.targetFleetRef) ||
    plannedBundles.some(b => {
      if (b.targetFleetRef === "virtual-draft") return !["draft", "stage"].includes(b.mode);
      const fleet = state.fleets.find(f => f.id === b.targetFleetRef && f.team === "ENEMY");
      if (!fleet) return true;
      const lifecycle = fleetLifecycle(state, fleet);
      return b.mode === "reinforce" ? lifecycle !== "ACTIVE" : !["FORMING", "READY"].includes(lifecycle);
    }) ||
    reserveIds.some(id => !state.reserves.some(r => r.id === id && r.team === "ENEMY" && ["OWNED", "ASSIGNED"].includes(r.status))) ||
    lines.some(line => !balanceConfig?.shipSpecs?.get(line.type)?.enabled) || total > state.scores.ENEMY ||
    owned.size + lines.length > ECONOMY_CONFIG.maxOwned || impossibleDraft;
  if (invalid) {
    plan = { commands: {}, integratedPlan: { investments: [], orders: {} }, jumps: [],
      reason: "invalid investment plan; existing orders retained" };
  }
  // Resolve virtual references and execute every selected bundle once.
  const investments = [], actions = [], fleetMap = {};
  for (const [bundleIndex, bundle] of (plan.integratedPlan?.investments ?? []).entries()) {
    let target = state.fleets.find(f => f.id === bundle.targetFleetRef && f.team === "ENEMY");
    if (!target && bundle.targetFleetRef === "virtual-draft" && ["draft", "stage"].includes(bundle.mode)) {
      target = createFleetDraft(state, "ENEMY").fleet ?? null;
    }
    const result = { ...bundle, actualFleetId: target?.id ?? null, failed: !target, shipIds: [] };
    investments.push(result);
    if (!target || (target.jump && !["FAILED", "COMPLETE"].includes(target.jump.phase))) {
      result.failed = true;
      actions.push({kind:"investment", bundle:bundle.bundleId, ok:false, reason:"함대 생성 또는 잠금 상태"});
      continue;
    }
    fleetMap[bundle.targetFleetRef] = target.id;
    for (const id of bundle.reserveIds ?? []) {
      const assigned = assignReserve(state, "ENEMY", id, target.id);
      actions.push({kind:"assign", bundle:bundle.bundleId, id, ok:assigned.ok, reason:assigned.reason});
      if (assigned.ok) result.shipIds.push(id); else result.failed = true;
    }
    for (const [lineIndex, line] of (bundle.purchaseLines ?? []).entries()) {
      const bought = purchaseShip(state, "ENEMY", line.type, "ai:" + state.aiMatchId + ":" + turn + ":" + bundleIndex + ":" + lineIndex);
      actions.push({kind:"purchase", bundle:bundle.bundleId, type:line.type, price:balanceConfig?.shipSpecs?.get(line.type)?.price??null, id:bought.shipId, ok:bought.ok, reason:bought.reason});
      if (!bought.ok) { result.failed = true; continue; }
      const assigned = assignReserve(state, "ENEMY", bought.shipId, target.id);
      actions.push({kind:"assign", bundle:bundle.bundleId, id:bought.shipId, ok:assigned.ok, reason:assigned.reason});
      if (assigned.ok) result.shipIds.push(bought.shipId); else result.failed = true;
    }
  }
  const investment = investments[0] ?? null;
  // Commands are applied only after the common authoritative deployment.
  plan.commands = Object.fromEntries(Object.entries(plan.integratedPlan?.orders ?? plan.commands ?? {})
    .map(([id, command]) => [fleetMap[id] ?? id, command]));
  const pendingOrders = { ...plan.commands };
  memory.operationsByFleet ??= {};
  const previousOperations = structuredClone(memory.operationsByFleet),
    operationResults = [];
  for (const f of obs.fleets.filter((f) => f.team === "ENEMY")) {
    const previous = memory.operationsByFleet[f.id],
      command = plan.commands[f.id];
    if (
      !command ||
      actions.some((a) => a.kind === "command" && a.fleet === f.id && !a.ok)
    )
      continue;
    const distance = command.target
        ? Math.hypot(
            f.position.x - command.target.x,
            f.position.y - command.target.y,
            f.position.z - command.target.z,
          )
        : 0,
      zoneId =
        command.zone ?? (command.kind === "KEEP" ? previous?.zone : null),
      zone = obs.zones.find((z) => z.id === zoneId),
      health = f.ships.reduce((n, s) => n + s.hp + s.shield, 0),
      enemies = obs.fleets
        .filter((e) => e.team === "ALLY")
        .reduce((n, e) => n + e.ships.length, 0),
      same = previous && previous.zone === zoneId && zoneId != null,
      improved =
        same &&
        (distance < previous.distance - 1 ||
          zone?.progress > previous.progress + 0.05 ||
          zone?.owner !== previous.owner ||
          health > previous.health + 1 ||
          enemies < previous.enemies);
    const completed =
        !!previous?.zone &&
        zone?.id === previous.zone &&
        zone.owner === "ENEMY" &&
        ["CAPTURE", "INTERDICT", "DEFEND"].includes(previous.kind),
      failed =
        !!previous?.zone && !obs.zones.some((z) => z.id === previous.zone),
      stalled = !!same && !improved,
      stallTurns = stalled ? (previous.stallTurns ?? 0) + 1 : 0;
    if (previous)
      operationResults.push({
        fleet: f.id,
        previous: previous.kind,
        zone: previous.zone,
        completed,
        failed,
        stalled,
        progressDistance: previous.target
          ? previous.distance -
            Math.hypot(
              f.position.x - previous.target.x,
              f.position.y - previous.target.y,
              f.position.z - previous.target.z,
            )
          : null,
        healthChange: health - previous.health,
      });
    memory.operationsByFleet[f.id] = {
      kind: command.kind === "KEEP" ? (previous?.kind ?? "KEEP") : command.kind,
      zone: command.zone ?? (command.kind === "KEEP" ? previous?.zone : null),
      target:
        command.target ?? (command.kind === "KEEP" ? previous?.target : null),
      distance,
      progress: zone?.progress ?? 0,
      owner: zone?.owner ?? null,
      health,
      enemies,
      stallTurns,
      completed,
      failed,
    };
  }
  memory.publicPositions = Object.fromEntries(
    obs.fleets
      .filter((f) => f.team === "ALLY")
      .map((f) => [f.id, { ...f.position }]),
  );
  memory.publicPositionsTime = state.time;
  if (state.aiPlanningSession?.turn === turn)
    state.aiPlanningSession.phase = "COMMITTING";
  memory.lastPreparedTurnId = turn;
  memory.lastPublicScores = { ...obs.scores };
  memory.fallbackStreak = plan.diagnostics?.fallback ? (memory.fallbackStreak??0)+1 : 0;
  memory.lastDecision = {
    turn,
    operationResults,
    previousOperations,
    startScores: { ...obs.scores },
    startOwnShips: state.fleets.filter(f=>f.team==="ENEMY").flatMap(f=>f.ships.filter(s=>s.alive).map(s=>s.id)),
    inputStamp: {matchId:planningInput.stamp.matchId,turn,preparationId:planningInput.stamp.preparationId,pass:reusePlan?"PRE":planningInput.stamp.pass,observationRevision:planningInput.stamp.observationRevision,rulesRevision:planningInput.stamp.rulesRevision,mapRevision:planningInput.stamp.mapRevision,profileRevision:planningInput.stamp.profileRevision},
    actual,
    observation: {
      scores: { ...obs.scores },
      income: obs.publicIncome,
      unknown: obs.unknown,
    },
    plan,
    investment,
    investments,
    pendingOrders,
    actions,
    planningMs: performance.now() - planningStarted,
    snapshotMs,
    mainCommitMs: performance.now() - commitStarted,
    warnings: memory.fallbackStreak>=2 ? [String(plan.reason).includes("budget")?"PERSISTENT_BUDGET_FALLBACK":"PERSISTENT_AI_FALLBACK"] : [],
  };
  memory.history.push(memory.lastDecision);
  if (memory.history.length > 10) memory.history.shift();
  return memory.lastDecision;
}

export function finalizeEnemyAI(state, deployment) {
  const decision = state.enemyAiMemory?.lastDecision;
  if (!decision) return;
  decision.deployment = deployment && { deployed: deployment.deployed, waiting: deployment.waiting,
    failures: [...(deployment.failures ?? [])] };
  for (const [id, command] of Object.entries(decision.pendingOrders ?? {})) {
    const f = state.fleets.find(x => x.id === id && x.team === "ENEMY");
    const bundle = (decision.investments ?? []).find(x => x.actualFleetId === id);
    const waiting = bundle?.shipIds.some(shipId => state.reserves.some(r => r.id === shipId && r.status === "ASSIGNED"));
    if (!f || fleetLifecycle(state, f) !== "ACTIVE" || (f.jump && !["FAILED", "COMPLETE"].includes(f.jump.phase)) || bundle?.failed || waiting) {
      if (bundle) decision.actions.push({kind:"command", fleet:id, ok:false, reason:"투자 또는 배치 실패: 기존 명령 유지"});
      const previous = decision.previousOperations?.[id];
      if (previous) state.enemyAiMemory.operationsByFleet[id] = previous;
      else delete state.enemyAiMemory.operationsByFleet[id];
      continue;
    }
    if (command.kind === "KEEP") continue;
    try {
      applyEnemyCommand(f, command);
      decision.actions.push({kind:"command", fleet:id, operation:command.kind, ok:true});
    } catch (error) {
      decision.actions.push({kind:"command", fleet:id, ok:false, reason:error.message});
      const previous = decision.previousOperations?.[id];
      if (previous) state.enemyAiMemory.operationsByFleet[id] = previous;
      else delete state.enemyAiMemory.operationsByFleet[id];
    }
  }
  decision.pendingOrders = {};
  decision.pendingJoinIds = new Set((decision.investments??[]).filter(b=>b.mode==="reinforce").flatMap(b=>b.shipIds));
  decision.joinEvents = [];
  decision.startOwnShips = state.fleets.filter(f=>f.team==="ENEMY").flatMap(f=>f.ships.filter(s=>s.alive).map(s=>s.id));
  decision.startOwnHealth = Object.fromEntries(state.fleets.filter(f=>f.team==="ENEMY").flatMap(f=>f.ships.filter(s=>s.alive).map(s=>[s.id,{hp:s.hp,shield:s.shield}])));
  if (state.profile) console.info("AI decision", decision);
}
export function checkRecovery(state) {
  if (state.result) return;
  const can = (team) =>
    state.scores[team] >= 0 ||
    state.fleets.some((f) => f.team === team && f.ships.some((s) => s.alive)) ||
    state.reserves.some(
      (r) =>
        r.team === team && (r.status === "OWNED" || r.status === "ASSIGNED"),
    ) ||
    state.scores[team] >= ECONOMY_CONFIG.price;
  const ally = can("ALLY"),
    enemy = can("ENEMY");
  if (!ally || !enemy) {
    state.result = !ally && !enemy ? "DRAW" : ally ? "ALLY" : "ENEMY";
    state.phase = "RESULT";
  }
}
function facing(forward, up) {
  const right = up.clone().cross(forward).normalize();
  return new THREE.Quaternion().setFromRotationMatrix(
    new THREE.Matrix4().makeBasis(
      right,
      forward.clone().cross(right).normalize(),
      forward,
    ),
  );
}
function updateOrientation(f, direction, dt) {
  if (direction.lengthSq() < 1e-10) return;
  const forward = direction.clone().normalize(),
    flat = vec(forward.x, 0, forward.z);
  if (flat.lengthSq() > 1e-8) f.lastHorizontal.copy(flat.normalize());
  let up = vec(0, 1, 0).applyQuaternion(f.rotation);
  up.addScaledVector(forward, -up.dot(forward));
  if (up.lengthSq() < 1e-8) {
    up = f.lastHorizontal.clone();
    up.addScaledVector(forward, -up.dot(forward));
    if (up.lengthSq() < 1e-8) {
      up = vec(1, 0, 0);
      up.addScaledVector(forward, -up.dot(forward));
    }
  }
  f.rotation.rotateTowards(
    facing(forward, up.normalize()),
    CONFIG.turnRate * dt,
  );
}
export function fleetManeuverLimits(f) {
  const revision = f.rosterRevision ?? 0;
  if (f.maneuverLimitsRevision === revision) return f.cachedManeuverLimits;
  let cruise = Infinity,
    verticalCruise = Infinity,
    acceleration = Infinity,
    verticalAcceleration = Infinity,
    brake = Infinity,
    count = 0;
  const maneuverTypes = new Map();
  for (const ship of f.ships) {
    if (!ship.alive) continue;
    count++;
    const c = ship.maneuver;
    const prior = maneuverTypes.get(c);
    if (prior === undefined || ship.forwardSpeed < prior)
      maneuverTypes.set(c, ship.forwardSpeed);
    cruise = Math.min(cruise, ship.forwardSpeed);
    verticalCruise = Math.min(verticalCruise, c.max_vertical_speed);
    acceleration = Math.min(acceleration, c.forward_acceleration);
    verticalAcceleration = Math.min(
      verticalAcceleration,
      c.vertical_acceleration,
    );
    brake = Math.min(
      brake,
      c.normal_brake_deceleration ?? c.brake_deceleration,
    );
  }
  f.maneuverLimitsRevision = revision;
  return (f.cachedManeuverLimits = count
    ? {
        cruise: FLEET_CRUISE_FACTOR * cruise,
        verticalCruise: FLEET_CRUISE_FACTOR * verticalCruise,
        acceleration: FLEET_CRUISE_FACTOR * acceleration,
        verticalAcceleration: FLEET_CRUISE_FACTOR * verticalAcceleration,
        brake,
        maneuverTypes,
      }
    : null);
}
function directionalCruise(f, direction) {
  const h = Math.hypot(direction.x, direction.z),
    y = direction.y;
  if (h < 0.01) return f.motionLimits.verticalCruise;
  let limit = Infinity;
  for (const [maneuver, speed] of f.motionLimits.maneuverTypes) {
    const pitch =
        maneuver.max_pitch_radians ??
        THREE.MathUtils.degToRad(maneuver.max_pitch_angle),
      theta = THREE.MathUtils.clamp(Math.atan2(y, h), -pitch, pitch),
      forwardFactor = h / Math.cos(theta),
      verticalFactor = Math.abs(y - h * Math.tan(theta));
    let allowed = Math.min(speed, speed / forwardFactor);
    if (verticalFactor > 1e-8)
      allowed = Math.min(allowed, maneuver.max_vertical_speed / verticalFactor);
    limit = Math.min(limit, allowed);
  }
  return FLEET_CRUISE_FACTOR * limit;
}
function moveAnchor(f, dt) {
  const alive = f.ships.filter((s) => s.alive),
    limits = fleetManeuverLimits(f);
  f.motionLimits = limits;
  if (!limits) {
    f.velocity.set(0, 0, 0);
    f.referenceArrived = false;
    return;
  }
  const e = f.encounter,
    active = e.active;
  if (f.jump?.phase === "CHARGING") {
    f.velocity.set(0, 0, 0);
    f.columnSpeed = 0;
    f.referenceArrived = true;
    return;
  }
  if (!active) advancePatrol(f);
  f.previousAnchor = f.anchor.clone();
  const lag = f.motionSlotError ?? 0,
    gap =
      SPACING_LEVELS[f.spacingLevels.z] *
      (f.tactics.policy === "COLUMN" ? columnLayout(f).scale : 1),
    requestedFeedback =
      lag > gap * 2 ? THREE.MathUtils.clamp((gap * 2) / lag, 0.5, 1) : 1;
  f.motionProgressFactor = approach(
    f.motionProgressFactor ?? 1,
    requestedFeedback,
    dt,
  );
  const feedback = f.motionProgressFactor;
  if (f.tactics.policy === "COLUMN") {
    const layout = columnLayout(f),
      leader = columnLeader(f);
    if (!leader) {
      f.velocity.set(0, 0, 0);
      f.columnSpeed = 0;
      f.motionLimits = null;
      f.encounter.reason = "동일 함종 선두 승계 함선이 없습니다.";
      return;
    }
    const offset = layout.byId.get(leader.id),
      frame = f.columnPath?.frame ?? f.rotation,
      loop = columnPatrolLoop(f, leader, layout);
    advanceColumnLoop(f, leader, loop);
    if (loop && !loop.valid) {
      f.columnSpeed = 0;
      f.columnGoalBlocked = true;
      return;
    }
    if (loop?.valid) {
      f.columnGoal = loop.points[loop.index].clone();
      f.columnGoalFinal = true;
      f.columnGoalBlocked = false;
      const direction = f.columnGoal.clone().sub(leader.position),
        speed =
          direction.lengthSq() > 1e-8
            ? directionalCruise(f, direction.normalize())
            : limits.cruise,
        desired = f.safetyStop ? 0 : speed * feedback;
      f.columnSpeed = approach(
        f.columnSpeed ?? 0,
        desired,
        (desired < (f.columnSpeed ?? 0) ? limits.brake : limits.acceleration) *
          dt,
      );
      f.referenceArrived = false;
      return;
    }
    if (!f.destinationIndex) {
      f.columnGoal = leader.position.clone();
      f.columnGoalFinal = true;
      f.columnSpeed = approach(f.columnSpeed ?? 0, 0, limits.brake * dt);
      f.referenceArrived = false;
      f.posture = "IDLE";
      return;
    }
    const key = [
      pointKey(f.destinationIndex),
      f.movement.policy,
      layout.key,
    ].join(":");
    if (!f.columnGoal || f.columnGoalKey !== key) {
      f.columnGoal = f.destination
        .clone()
        .add(
          vec(
            offset.x * layout.scale,
            offset.y * layout.scale,
            0,
          ).applyQuaternion(frame),
        );
      f.columnGoalKey = key;
      f.columnGoalFinal = layout.maxRank === 0;
      f.columnGoalBlocked = false;
    }
    if (!f.columnGoalFinal && leader.position.distanceTo(f.columnGoal) < 1.2) {
      const direction = vec(0, 0, 1).applyQuaternion(frame).normalize();
      f.columnGoal.addScaledVector(direction, layout.totalDistance / 2);
      f.columnGoalFinal = true;
      f.columnGoalBlocked = !insideBattlefield(f.columnGoal, MOVEMENT_BOUNDS);
    }
    const route = f.columnGoal.clone().sub(leader.position),
      travel =
        route.lengthSq() > 1e-8
          ? directionalCruise(f, route.normalize())
          : limits.cruise;
    const desired = f.safetyStop || f.columnGoalBlocked ? 0 : travel * feedback;
    f.columnSpeed = approach(
      f.columnSpeed ?? 0,
      desired,
      (desired < (f.columnSpeed ?? 0) ? limits.brake : limits.acceleration) *
        dt,
    );
    f.referenceArrived =
      f.columnGoalFinal &&
      leader.position.distanceTo(f.columnGoal) < 0.3 &&
      leader.velocity.length() < 0.5;
    f.posture = f.safetyStop ? "ENGAGING" : "MOVING";
    return;
  }
  const tacticalStop =
    f.assembly?.phase === "ASSEMBLE" ||
    (active &&
      ((e.policy === "LINE" && e.lineEngaged) ||
        (e.policy === "BREAKTHROUGH" &&
          e.breakthrough?.phase === "FORMATION")));
  if (tacticalStop) {
    if (!f.tacticalStopActive) {
      f.tacticalStopActive = true;
      f.tacticalAnchor = null;
      f.referenceSettled = false;
    }
    if (!f.tacticalAnchor && f.velocity.length() <= CONFIG.arrivalSpeed) {
      f.tacticalAnchor = f.anchor.clone();
      f.velocity.set(0, 0, 0);
      f.slotVelocityHistory = null;
    }
  } else {
    f.tacticalStopActive = false;
    f.tacticalAnchor = null;
  }
  if (!f.destinationIndex && !active && !tacticalStop)
    f.destination.copy(
      f.tactics.policy === "LINE" ? lineOperation(f).a : f.anchor,
    );
  const target = tacticalStop
      ? (f.tacticalAnchor ?? f.anchor)
      : active
        ? e.target
        : f.destination,
    delta = target.clone().sub(f.anchor),
    distance = delta.length(),
    fixed = !tacticalStop && !active && f.movement.policy === "MOVE",
    sameTarget =
      f.referenceTarget && f.referenceTarget.distanceTo(target) <= 0.12;
  if (!sameTarget) {
    f.referenceSettled = false;
    f.referenceTarget = target.clone();
  }
  if (f.referenceSettled && distance > 0.12) f.referenceSettled = false;
  const direction = distance > 1e-8 ? delta.clone().normalize() : vec();
  let speed =
    tacticalStop ||
    f.safetyStop ||
    f.referenceSettled ||
    (fixed && distance <= CONFIG.arrivalDistance)
      ? 0
      : Math.min(
          directionalCruise(f, direction) * feedback,
          Math.sqrt(2 * limits.brake * distance),
          distance / dt,
        );

  const desired = direction.clone().multiplyScalar(speed),
    rate =
      desired.lengthSq() < f.velocity.lengthSq()
        ? limits.brake
        : limits.acceleration,
    change = desired.sub(f.velocity);
  f.velocity.add(change.clampLength(0, rate * dt));
  f.anchor.addScaledVector(f.velocity, dt);
  if (
    fixed &&
    f.anchor.distanceTo(target) <= CONFIG.arrivalDistance &&
    f.velocity.length() <= CONFIG.arrivalSpeed
  ) {
    f.anchor.copy(target);
    f.velocity.set(0, 0, 0);
    if (!f.referenceSettled) f.slotVelocityHistory = null;
    f.referenceSettled = true;
  }
  let face = active && e.face ? e.face : distance > 0.15 ? direction : vec();
  if (face && face.lengthSq() > 1e-8) {
    const normalized = face.clone().normalize();
    if (e.policy === "LINE" && e.lineEngaged) {
      if (
        !f.lineFacing ||
        f.lineFacing.angleTo(normalized) > THREE.MathUtils.degToRad(8)
      )
        f.lineFacing = normalized.clone();
      face = f.lineFacing;
    } else f.lineFacing = null;
    const forward = face.clone().normalize();
    let up = vec(0, 1, 0).applyQuaternion(f.rotation);
    up.addScaledVector(forward, -up.dot(forward));
    if (up.lengthSq() < 1e-8) {
      up = f.lastHorizontal.clone();
      up.addScaledVector(forward, -up.dot(forward));
    }
    if (up.lengthSq() > 1e-8)
      f.rotation.rotateTowards(
        facing(forward, up.normalize()),
        alive[0].maneuver.max_yaw_rate * dt,
      );
    if (Math.hypot(forward.x, forward.z) > 1e-5)
      f.lastHorizontal.set(forward.x, 0, forward.z).normalize();
  }
  f.referenceArrived = !active && f.referenceSettled;
  f.posture = active ? "ENGAGING" : f.referenceArrived ? "IDLE" : "MOVING";
}
// Data-only target scoring; reserved damage is a per-fleet planning estimate, never HP mutation.
export function chooseCombatTarget(
  candidates,
  previousId,
  reservedDamage,
  shotDamage,
  range = 45,
) {
  let best = null,
    bestScore = Infinity;
  for (const item of candidates) {
    const enemy = item.enemy;
    if (
      !enemy?.alive ||
      !Number.isFinite(enemy.hp) ||
      enemy.hp <= 0 ||
      !Number.isFinite(item.distance)
    )
      continue;
    const reserved = reservedDamage.get(enemy.id) || 0,
      overkill = Math.max(0, (reserved + shotDamage - enemy.hp) / enemy.hp);
    const score =
      item.distance / (range * range) +
      overkill * 0.6 -
      (enemy.id === previousId ? 0.08 : 0);
    if (
      score < bestScore - 1e-9 ||
      (Math.abs(score - bestScore) <= 1e-9 &&
        (!best || enemy.id.localeCompare(best.id) < 0))
    ) {
      best = enemy;
      bestScore = score;
    }
  }
  return best;
}
// Spatial index implementation is shared with combat queries.

const {
  makeBreakthroughPlan,
  updateBreakthrough,
  updateEncounters,
  COLUMN_STOP_CONFIG,
  updateSafety,
  updateLineOffsets,
  updateBreakthroughEvasion,
} = createTactics({
  vec,
  axes,
  CONFIG,
  ENCOUNTER_CONFIG,
  BATTLEFIELD: MOVEMENT_BOUNDS,
  ShipSpatialIndex,
  insideBattlefield: (p) => insideBattlefield(p, MOVEMENT_BOUNDS),
  effectiveSpacing,
  facing,
  rawSlots,
  fleetManeuverLimits,
  validPoint,
  chooseDefenseRotation,
  slots,
  resetEncounter,
  assignSlots,
  rawSlotsInOrder,
  segmentSphere,
  SPACING_LEVELS,
  lineOperation,
  lineDistanceSq,
  lineLimit,
  getBalance: () => balanceConfig,
});
export {
  makeBreakthroughPlan,
  updateBreakthrough,
  COLUMN_STOP_CONFIG,
  updateBreakthroughEvasion,
};
const {
  updateAimTargets,
  aimFromBase,
  planCombatMoves,
  updateAimProgress,
  updateCombatMoveProgress,
} = createCombatManeuver({
  CONFIG,
  ENCOUNTER_CONFIG,
  vec,
  getRoster,
  lineOperation,
  lineDistanceSq,
  getBalance: () => balanceConfig,
});
export { aimFromBase };

const { resolveShipCollisions } = createMovementCollision({
  vec,
  segmentSphere,
});
export { resolveShipCollisions };
const { COOPERATION, updateCooperation, updateRecovery } = createCooperation({
  vec,
  axes,
  BATTLEFIELD: MOVEMENT_BOUNDS,
  CONFIG,
  segmentSphere,
  pointKey,
  getRoster,
});
export { updateCooperation };
function addProfile(state, key, start) {
  if (start !== null)
    state.profile.ms[key] =
      (state.profile.ms[key] || 0) + (performance.now() - start);
}
export const { combatTick, allocateVisualDamage } = createCombatResolution({
  ShipSpatialIndex,
  findFirstContact,
  findFirstCompoundContact,
  addProfile,
  invalidateAliveChange,
  SCORE_CONFIG,
  scoreZones,
  updateZones,
});
function finishSimulationTick(state, dt) {
  state.turnTick = (state.turnTick ?? 0) + 1;
  state.time += dt;
  state.remaining = Math.max(0, state.remaining - dt);
  if (state.phase === "RUNNING" && state.remaining <= 1e-9) {
    state.enemyPublicSnapshot = capturePublicFleets(state);
    state.remaining = 0;
    state.phase = "PREPARATION";
    state.preparationId++;
  }
}
function captureMovementSnapshot(state, ships) {
  const snapshot = (state.positionSnapshot ??= new Map());
  for (const ship of ships) {
    let point = snapshot.get(ship.id);
    if (!point) snapshot.set(ship.id, (point = vec()));
    point.copy(ship.position);
  }
  for (const id of snapshot.keys())
    if (!state.roster.shipById.get(id)?.alive) snapshot.delete(id);
  return snapshot;
}

export function step(state, dt = CONFIG.dt) {
  if (state.phase !== "RUNNING" || state.simulationPaused) return;
  // Jump transitions precede the authoritative roster and movement snapshot.
  advanceFleetJumps(state);
  const all = getRoster(state).liveShips,
    snapshot = captureMovementSnapshot(state, all);
  const profileStart = state.profile ? performance.now() : null;
  const movementIndex = state.movementIndex
    ? state.movementIndex.rebuild(all, snapshot)
    : (state.movementIndex = new ShipSpatialIndex(all, snapshot));
  movementIndex.rosterVersion = state.rosterVersion ?? 0;
  let maxSpeed = CONFIG.shipSpeed;
  for (const ship of all)
    maxSpeed = Math.max(
      maxSpeed,
      ship.velocity.length(),
      ship.forwardSpeed ?? CONFIG.shipSpeed,
    );
  movementIndex.columnMaxSpeed = maxSpeed;
  addProfile(state, "movementIndex", profileStart);
  for (const f of state.fleets) {
    if (!f.ships.some((s) => s.alive && s.fieldActive !== false)) continue;
    if (f.tactics.policy !== "BREAKTHROUGH") {
      f.assembly = null;
      continue;
    }
    const revision = f.formationRevision ?? 0;
    if (
      f.assembly?.formationRevision !== revision ||
      f.assembly?.tacticRevision !== f.tactics.revision
    ) {
      f.assembly = {
        formationRevision: revision,
        tacticRevision: f.tactics.revision,
        phase: "ASSEMBLE",
        readyTime: 0,
      };
      f.tacticalStopActive = false;
      f.tacticalAnchor = null;
      f.slotVelocityHistory = null;
    }
  }
  // Encounter and safety stages retain their existing slot-cache boundaries.
  for (const fleet of state.fleets) beginSlotRead(fleet);
  const encounterStart = state.profile ? performance.now() : null;
  updateEncounters(state, dt, movementIndex);
  addProfile(state, "encounters", encounterStart);
  const evasionStart = state.profile ? performance.now() : null;
  updateBreakthroughEvasion(state, movementIndex, snapshot);
  addProfile(state, "evasion", evasionStart);
  const aimSearchStart = state.profile ? performance.now() : null;
  updateAimTargets(state, movementIndex, snapshot);
  addProfile(state, "aimSearch", aimSearchStart);
  for (const fleet of state.fleets) beginSlotRead(fleet);
  const safetyStart = state.profile ? performance.now() : null;
  updateSafety(state, movementIndex, snapshot, dt);
  addProfile(state, "safety", safetyStart);
  for (const fleet of state.fleets) beginSlotRead(fleet);
  for (const f of state.fleets) {
    if (
      f.jump &&
      [
        "IN_TRANSIT",
        "ARRIVING",
        "ARRIVAL_PENDING",
        "ACTIVATION_PENDING",
        "RETURN_PENDING",
        "RETURN_WAIT",
      ].includes(f.jump.phase)
    ) {
      f.preparedMovement = null;
      continue;
    }
    f.motionTime = (f.motionTime || 0) + dt;
    moveAnchor(f, dt);
    if (!f.motionLimits) {
      f.preparedMovement = null;
      continue;
    }
    if (f.tactics.policy !== "COLUMN") updateColumnPath(f, false);
    const lineStart = state.profile ? performance.now() : null;
    updateLineOffsets(f, state, movementIndex, snapshot);
    addProfile(state, "lineOffsets", lineStart);
    const points =
      f.tactics.policy === "COLUMN" && f.jump?.phase !== "CHARGING"
        ? constrainedColumnSlots(f)
        : slots(f);
    const aliveIndices = f.ships
      .map((ship, i) => (ship.alive ? i : -1))
      .filter((i) => i >= 0);
    f.motionSlotError = Math.max(
      0,
      ...aliveIndices
        .filter(
          (i) =>
            f.tactics.policy !== "COLUMN" || f.ships[i].id !== f.columnLeaderId,
        )
        .map((i) =>
          f.ships[i].position.distanceTo(
            f.ships[i].motionOwner === "COMBAT" && f.ships[i].combatMove
              ? f.ships[i].combatMove.goal
              : points[i],
          ),
        ),
    );
    const basePoints =
      f.tactics.policy === "LINE" &&
      f.encounter.active &&
      f.encounter.lineOffsets?.size
        ? points.map((point, i) => {
            const offset = f.encounter.lineOffsets.get(f.ships[i].id);
            return offset ? point.clone().sub(offset) : point;
          })
        : points;
    const slotVelocities = formationSlotVelocities(f, basePoints, dt);
    f.slotReferenceVelocities = slotVelocities;
    f.preparedMovement = { points, aliveIndices, slotVelocities };
    f.ships.forEach((ship, i) => {
      if (!ship.alive) return;
      const pathAuthority =
          f.tactics.policy === "COLUMN" &&
          f.jump?.phase !== "CHARGING" &&
          ship.id === f.columnLeaderId,
        mustProgress =
          pathAuthority &&
          !!f.destinationIndex &&
          !f.referenceArrived &&
          !f.safetyStop;
      Object.assign((ship.baseIntent ??= {}), {
        reference: pathAuthority ? ship.position : points[i],
        pathAuthority,
        mustProgress,
        mustAssemble:
          f.assembly?.phase === "ASSEMBLE" || f.jump?.phase === "CHARGING",
        mainTravel:
          ship.propulsionMode === "MAIN" &&
          (ship.position.distanceToSquared(points[i]) > 16 ||
            slotVelocities[i].lengthSq() >
              (ship.maneuver?.max_auxiliary_speed ?? ship.forwardSpeed * 0.3) **
                2),
        mustFace:
          f.encounter?.breakthrough?.phase === "FORMATION" &&
          f.assembly?.phase === "READY",
        safety:
          (f.tactics.policy === "COLUMN" &&
            (f.safetyStop || f.columnGoalBlocked) &&
            f.columnMode !== "HOLD") ||
          (f.tactics.policy === "LINE" &&
            f.safetyStop &&
            !f.encounter.lineEngaged),
        pathReturning: pathAuthority && !!f.columnPath?.returning,
        pathFolded:
          f.tactics.policy === "COLUMN" && !!f.columnFoldedIds?.has(ship.id),
      });
      (ship.normalTarget ??= vec()).copy(points[i]);
    });
    if (slotVelocities) {
      const tracked = aliveIndices.filter(
        (i) =>
          f.tactics.policy !== "COLUMN" || f.ships[i].id !== f.columnLeaderId,
      );
      f.formationRatio = tracked.length
        ? tracked.filter(
            (i) =>
              f.ships[i].position.distanceTo(points[i]) <= 0.8 &&
              f.ships[i].velocity.distanceTo(slotVelocities[i]) <= 0.5 &&
              !f.ships[i].yieldState &&
              !f.columnFoldedIds?.has(f.ships[i].id),
          ).length / tracked.length
        : 1;
    }
  }
  // Resolve intents before integrating individual ship motion.
  updateCooperation(state, movementIndex, snapshot, dt);
  updateRecovery(state, movementIndex, snapshot, dt);
  planCombatMoves(state, all, movementIndex, snapshot, {
    battlefield: MOVEMENT_BOUNDS,
    spacing: CONFIG.spacing,
    segmentSphere,
  });
  for (const f of state.fleets) {
    if (!f.preparedMovement || !f.motionLimits) continue;
    const { points, aliveIndices, slotVelocities } = f.preparedMovement;
    const breakthrough = f.encounter.breakthrough;
    if (
      breakthrough?.phase === "CHARGE" &&
      f.ships.some(
        (ship) =>
          ship.alive &&
          (ship.yieldState || ship.recoveryCommand || ship.blockedBy),
      )
    ) {
      breakthrough.phase = "FORMATION";
      breakthrough.readyTime = 0;
    }
    f.ships.forEach((s, i) => {
      if (!s.alive) return;
      if (s.aimRecoveryPolicy !== f.tactics.policy) {
        s.aimRecoveryPolicy = f.tactics.policy;
        s.aimRecoveryActive = false;
        s.aimRecoveryStage = 0;
        s.aimRecoveryTarget = null;
        s.aimPlannedRevision = undefined;
      }
      const { target, recovery, separating, owner } = selectMoveTarget(
        f,
        s,
        points[i],
        snapshot,
      );
      const aimTarget = state.roster.liveShipById.get(s.aimTargetId),
        aimTargetValid =
          s.jumpState !== "CHARGING" &&
          !!aimTarget &&
          state.roster.teamByFleet.get(aimTarget.fleetId) !== f.team &&
          s.weapons.some(
            (w) =>
              s.position.distanceToSquared(aimTarget.position) <=
              (w.range ?? CONFIG.weaponRange) ** 2,
          );
      const motion = resolveMotion({
        f,
        s,
        i,
        slotVelocities,
        target,
        recovery,
        separating,
        owner,
        snapshot,
        dt,
        vec,
        choosePropulsion,
        aimTargetValid,
      });
      let face =
        f.jump?.phase === "CHARGING"
          ? jumpFacing(f, s)
          : vec(0, 0, 1).applyQuaternion(f.rotation);
      if (
        f.tactics.policy === "POINT_DEFENSE" &&
        f.jump?.phase !== "CHARGING"
      ) {
        const radial = points[i].clone().sub(f.anchor);
        radial.y = 0;
        if (radial.lengthSq() > 1e-8) face = radial.normalize();
      }
      let up = vec(0, 1, 0);
      if (Math.abs(face.clone().normalize().dot(up)) > 0.999) up = vec(1, 0, 0);
      const base = facing(face.clone().normalize(), up),
        aimStart = state.profile ? performance.now() : null,
        aimRotation = s.aimPermitted
          ? aimFromBase(s, base, snapshot.get(s.id), true, Math.PI)
          : null;
      updateAimProgress(s, aimRotation, state.time);
      addProfile(state, "aimPlan", aimStart);
      executeMotion({
        s,
        target,
        face,
        aimRotation,
        snapshot,
        dt,
        steerShip,
        motion,
      });
      s.position.clamp(
        vec(
          MOVEMENT_BOUNDS.min.x,
          MOVEMENT_BOUNDS.min.y,
          MOVEMENT_BOUNDS.min.z,
        ),
        vec(
          MOVEMENT_BOUNDS.max.x,
          MOVEMENT_BOUNDS.max.y,
          MOVEMENT_BOUNDS.max.z,
        ),
      );
    });
  }
  // Collision resolution and formation settlement follow motion integration.
  const collisionStart = state.profile ? performance.now() : null,
    priority = new Map(
      state.fleets.flatMap((f) =>
        f.ships.map((s, i) => {
          const slot =
            f.tactics.policy === "COLUMN"
              ? columnLayout(f).byId.get(s.id)
              : null;
          return [
            s.id,
            {
              group: slot ? slot.ix + "," + slot.iy : s.id,
              rank: slot ? slot.rank : i,
            },
          ];
        }),
      ),
    );
  resolveShipCollisions(
    all,
    movementIndex,
    snapshot,
    priority,
    state.roster.orderedLiveShips,
  );
  addProfile(state, "movementCollision", collisionStart);
  for (const ship of all) updateCombatMoveProgress(ship, state.time, dt);
  for (const f of state.fleets) {
    beginSlotRead(f);
    if (
      f.jump &&
      ["IN_TRANSIT", "ARRIVING", "RETURN_PENDING", "RETURN_WAIT"].includes(
        f.jump.phase,
      )
    )
      continue;
    if (f.tactics.policy === "COLUMN" && f.jump?.phase !== "CHARGING") {
      updateColumnPath(f);
      const path = f.columnPath,
        leader = columnLeader(f);
      if (path?.points.length && leader) {
        const layout = columnLayout(f),
          sample = sampleColumnPath(path, layout.totalDistance / 2),
          previous = f.anchor.clone();
        f.anchor.copy(sample.position);
        f.velocity.copy(f.anchor).sub(previous).divideScalar(dt);
        f.rotation.copy(sample.frame);
        f.referenceArrived =
          leader.motionOwner === "BASE" &&
          !!f.columnGoal &&
          leader.position.distanceTo(f.columnGoal) < 0.3 &&
          leader.velocity.length() < 0.5 &&
          f.anchor.distanceTo(f.destination) < 0.8;
      }
    }
    if (
      f.tactics.policy === "COLUMN" &&
      f.safetyStop &&
      f.columnMode === "BRAKE" &&
      f.velocity.length() <= 0.1 &&
      f.ships.filter((s) => s.alive).every((s) => s.velocity.length() <= 0.1)
    )
      f.columnMode = "HOLD";
    const goals =
        f.tactics.policy === "COLUMN"
          ? slots(f, true)
          : (f.preparedMovement?.points ?? slots(f)),
      alive = f.ships.map((s, i) => ({ s, i })).filter(({ s }) => s.alive);
    const aiDecision=state.enemyAiMemory?.lastDecision;
    if(f.team==="ENEMY" && aiDecision?.turn===state.turnId && aiDecision.pendingJoinIds?.size) {
      for(const {s,i} of alive) if(aiDecision.pendingJoinIds.has(s.id) && goals[i] && s.position.distanceTo(goals[i])<=Math.max(1,(s.collisionRadius??1.1)*2)) {
        aiDecision.pendingJoinIds.delete(s.id);
        aiDecision.joinEvents.push({shipId:s.id,fleetId:f.id,time:state.time,criterion:"slot-proximity"});
      }
    }
    if (f.assembly?.phase === "ASSEMBLE") {
      const tolerance = Math.max(
          0.8,
          0.25 *
            effectiveSpacing(f.spacingLevels.x, "BREAKTHROUGH") *
            (f.formationAssignment?.scale ?? 1),
        ),
        ready =
          !!f.tacticalAnchor &&
          alive.length > 0 &&
          alive.every(
            ({ s, i }) =>
              s.position.distanceTo(goals[i]) <= tolerance &&
              s.velocity.distanceTo(f.slotReferenceVelocities[i]) <= 0.5 &&
              !s.yieldState &&
              !s.blockedBy &&
              !s.recoveryCommand,
          );
      f.assembly.readyTime = ready ? f.assembly.readyTime + dt : 0;
      if (f.assembly.readyTime >= 0.3) {
        f.assembly.phase = "READY";
        f.tacticalStopActive = false;
        f.tacticalAnchor = null;
        f.slotVelocityHistory = null;
      }
    }
    const settled =
      f.referenceArrived &&
      f.movement.policy === "MOVE" &&
      alive.length > 0 &&
      alive.every(
        ({ s, i }) =>
          s.position.distanceTo(goals[i]) <= 0.8 && s.velocity.length() <= 0.5,
      );
    f.formationSettleTime = settled ? (f.formationSettleTime || 0) + dt : 0;
    f.arrived = settled && f.formationSettleTime >= 0.5;
  }
  for (const fleet of state.fleets) {
    if (fleet.jump?.phase === "CHARGING" && (state.turnTick ?? 0) % 30 === 0) {
      const check = jumpReadiness(fleet);
      fleet.jump.ready = check.ready;
      fleet.jump.preparationReason = check.reason;
    }
    endSlotRead(fleet);
  }
  // Combat, scoring and turn-clock updates run after formation settlement.
  const combatStart = state.profile ? performance.now() : null;
  combatTick(state, all, dt);
  addProfile(state, "combatTotal", combatStart);
  if (state.profile) state.profile.ticks++;
  if (!state.result) checkRecovery(state);
  finishSimulationTick(state, dt);
}
function removeDestroyedShips(state, onRemoveShip) {
  for (const f of state.fleets) {
    const dead = f.ships.filter((s) => !s.alive);
    if (!dead.length) continue;
    for (const ship of dead) {
      onRemoveShip(ship);
      state.positionSnapshot?.delete(ship.id);
      state.recoveryOwners?.delete(ship.id);
    }
    f.ships = f.ships.filter((s) => s.alive);
    f.size.copy(
      sizeForSpacing(f.ships.length, f.spacingLevels, f.tactics.policy),
    );
    f.formationAssignment = null;
    f.slotVelocityHistory = null;
    f.columnPath = null;
    f.preparedMovement = null;
    invalidateRoster(state, f);
  }
}
function beginCombatTurn(state) {
  if (state.remaining <= 0) state.remaining = CONFIG.duration;
  state.turnId = (state.turnId ?? 0) + 1;
  state.turnTick = 0;
  prepareJumpTurn(state);
}
export function start(state, onRemoveShip = () => {}, onRemoveFleet = () => {}) {
  if (state.phase !== "PREPARATION" || state.result) return;
  const newTurn = isNewCombatTurn(state);
  if (newTurn && state.time > 0) removeDestroyedShips(state, onRemoveShip);
  if (newTurn) {
    for (const f of [...state.fleets]) {
      const destroyed = fleetLifecycle(state, f) === "DESTROYED";
      if (destroyed) releaseDestroyedFleetAssets(state, f);
      if (!destroyed && !(f.emptyDraft && fleetPlannedCount(state, f) === 0)) continue;
      for (const ship of f.stagedShips ?? []) if (!ship.alive) onRemoveShip(ship);
      if (removeEmptyFleet(state, f, onRemoveShip)) onRemoveFleet(f);
    }
  }
  if (newTurn) beginCombatTurn(state);
  rebuildRoster(state);
  for (const f of state.fleets) f.aimCandidates = null;
  state.phase = "RUNNING";
}
