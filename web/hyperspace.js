import { sphereOutsideBounds, spheresOverlap } from "./placement.js";
import { bumpPlanningRevision } from "./roster.js";
// Arrival order is visual only; IDs and simulation positions remain authoritative.
export function createArrivalSchedule(
  ships,
  random = Math.random,
  windowSeconds = 2,
) {
  const alive = ships.filter((ship) => ship.alive);
  if (!alive.length) return [];
  const destroyers = alive.filter((ship) =>
    (ship.shipType ?? "").startsWith("D"),
  );
  const leaders = destroyers.length
    ? destroyers
    : alive.filter((ship) => (ship.shipType ?? "").startsWith("LC"));
  const candidates = leaders.length ? leaders : alive,
    first = candidates[Math.floor(random() * candidates.length)];
  const rest = alive.filter((ship) => ship !== first);
  for (let i = rest.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [rest[i], rest[j]] = [rest[j], rest[i]];
  }
  if (!rest.length) return [{ id: first.id, delay: 0 }];
  const weights = rest.map(
      (_, i) => (rest.length - i) * (0.85 + random() * 0.3),
    ),
    total = weights.reduce((a, b) => a + b, 0);
  let elapsed = 0;
  return [
    { id: first.id, delay: 0 },
    ...rest.map((ship, i) => {
      elapsed += (windowSeconds * weights[i]) / total;
      return { id: ship.id, delay: elapsed };
    }),
  ];
}
// Rendering is separate from the authoritative field-active state.
export function jumpVisualState(jump, ship, time, turn) {
  if (!jump || !ship.alive) return null;
  if (jump.phase === "IN_TRANSIT") {
    if (turn !== jump.turnId) return { visible: false };
    const delay = jump.departureDelays?.get(ship.id);
    if (delay === undefined) return { visible: false };
    const t = (time - jump.departureStart - delay) / 0.6;
    if (t < 0) return { visible: true, scale: 1, offset: 0 };
    if (t >= 1) return { visible: false };
    return { visible: true, scale: Math.max(0.001, 1 - t), offset: 8 * t * t };
  }
  if (jump.phase === "ARRIVING") {
    const item = jump.placement?.placed.find((p) => p.ship.id === ship.id),
      delay = jump.schedule?.find((p) => p.id === ship.id)?.delay;
    if (!item || delay === undefined) return { visible: false };
    const t = (time - jump.visualStart - delay) / 0.6;
    if (t < 0) return { visible: false };
    const k = Math.min(1, t);
    return {
      visible: true,
      scale: Math.max(0.001, k),
      offset: -8 * (1 - k) * (1 - k),
      point: item.point,
    };
  }
  if (
    [
      "RETURN_PENDING",
      "RETURN_WAIT",
      "ARRIVAL_PENDING",
      "ACTIVATION_PENDING",
    ].includes(jump.phase)
  )
    return { visible: false };
  return null;
}
export function jumpSchedule(ticksPerSecond = 60, turnSeconds = 30) {
  return { departure: Math.round((turnSeconds - 10) * ticksPerSecond), arrival: 5 * ticksPerSecond, active: Math.round(7.6 * ticksPerSecond) };
}
// The caller invokes this once per simulation tick and owns all world mutations.
export function advanceJumpClock(
  jump,
  turn,
  tick,
  ticksPerSecond = 60,
  turnSeconds = 30,
) {
  if (!jump || !Number.isInteger(turn) || !Number.isInteger(tick)) return null;
  const { departure, arrival, active } = jumpSchedule(ticksPerSecond, turnSeconds);
  if (jump.phase === "DECLARED" && turn === jump.turnId && tick === 0) {
    jump.phase = "CHARGING";
    return "CHARGE";
  }
  if (jump.phase === "CHARGING" && turn === jump.turnId && tick >= departure) {
    jump.phase = "DEPARTURE_PENDING";
    return "DEPARTURE";
  }
  if (
    jump.phase === "IN_TRANSIT" &&
    turn >= jump.turnId + 1 &&
    tick >= arrival
  ) {
    jump.phase = "ARRIVAL_PENDING";
    return "ARRIVAL";
  }
  if (jump.phase === "ARRIVING" && turn >= jump.turnId + 1 && tick >= active) {
    jump.phase = "ACTIVATION_PENDING";
    return "ACTIVATE";
  }
  return null;
}

// Simulation supplies its authoritative state and existing policy/formation operations.
export function createHyperspace({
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
}) {
  function declareHyperspace(state, f, target, policy) {
    if (f.team === "ALLY" && (state.aiPlanningLock || (state.aiPlanningSession?.turn === (state.turnId ?? 0) + 1 && state.aiPlanningSession.phase === "REVEALED")))
      throw Error("도약 공개 이후에는 새 도약을 선언할 수 없습니다.");
    if (
      state.phase !== "PREPARATION" ||
      f.emptyDraft ||
      !target ||
      !["COLUMN", "LINE", "BREAKTHROUGH", "POINT_DEFENSE"].includes(policy)
    )
      throw Error("도약할 함대와 목적지, 진형을 확인하세요.");
    if (f.jump && !["FAILED", "COMPLETE"].includes(f.jump.phase))
      throw Error("이미 도약이 예정된 함대입니다.");
    const destination = gridToWorld(target),
      direction = destination.clone().sub(f.anchor);
    if (direction.lengthSq() < 1)
      throw Error("현재 위치와 다른 목적지를 선택하세요.");
    if (!insideBattlefield(destination))
      throw Error("도약 목적지는 명령 범위 안에 있어야 합니다.");
    f.jump = {
      phase: "DECLARED",
      turnId: (state.turnId ?? 0) + 1,
      destination,
      direction: direction.normalize(),
      policy,
      declared: true,
      previousPolicy: f.tactics.policy,
      previousMovement: structuredClone(f.movement),
      previousDestination: f.destination.clone(),
      previousIndex: f.destinationIndex ? { ...f.destinationIndex } : null,
    };
    bumpPlanningRevision(state);
    return f.jump;
  }
  function cancelHyperspace(state, f) {
    if (
      (state.aiPlanningLock && f?.team === "ALLY") ||
      state.phase !== "PREPARATION" ||
      f.jump?.phase !== "DECLARED" ||
      f.jump.publicLocked
    )
      return false;
    f.jump = null;
    bumpPlanningRevision(state);
    return true;
  }
  function changeJumpField(state, f, active) {
    for (const ship of f.ships)
      if (ship.alive) {
        ship.fieldActive = active;
        ship.jumpState = active ? null : f.jump.phase;
        if (active) {
          ship.aimRevision = undefined;
          ship.aimTargetId = null;
          ship.aimAlternatives = [];
          ship.weaponLastPlanTick = undefined;
        }
      }
    invalidateRoster(state);
    f.columnPath = null;
    f.slotVelocityHistory = null;
    f.aimCandidates = null;
  }
  function chooseJumpPreparationAnchor(state, f) {
    const original = f.anchor.clone(),
      others = state.fleets
        .filter((other) => other !== f)
        .flatMap((other) =>
          other.ships.filter((s) => s.alive && s.fieldActive !== false),
        );
    for (const offset of [
      vec(),
      vec(8, 0, 0),
      vec(-8, 0, 0),
      vec(0, 0, 8),
      vec(0, 0, -8),
      vec(0, 8, 0),
      vec(0, -8, 0),
    ]) {
      f.anchor.copy(original).add(offset);
      const points = rawSlots(f);
      if (
        f.ships.every(
          (ship, i) =>
            !ship.alive ||
            (() => {
              const p = points[i],
                r = ship.collisionRadius ?? 1.1;
              return (
                p &&
                axes.every(
                  (k) =>
                    p[k] - r >= MOVEMENT_BOUNDS.min[k] &&
                    p[k] + r <= MOVEMENT_BOUNDS.max[k],
                ) &&
                !others.some(
                  (other) =>
                    p.distanceToSquared(other.position) <
                    (r + (other.collisionRadius ?? 1.1)) ** 2,
                )
              );
            })(),
        )
      )
        return;
    }
    f.anchor.copy(original);
  }
  function startJump(state, f) {
    const j = f.jump;
    if (advanceJumpClock(j, state.turnId, 0) !== "CHARGE") return;
    state.homeIncomeDisabledTurnId ??= {};
    state.homeIncomeDisabledTurnId[f.team] = state.turnId;
    setCombatPolicy(f, j.policy);
    setDestination(f, null);
    f.encounter.active = false;
    const flat = j.direction.clone().setY(0);
    if (flat.lengthSq() > 1e-8) {
      flat.normalize();
      f.rotation.copy(facing(flat, vec(0, 1, 0)));
      f.lastHorizontal.copy(flat);
    }
    f.columnPath = null;
    f.slotVelocityHistory = null;
    f.aimCandidates = null;
    chooseJumpPreparationAnchor(state, f);
    const ids = new Set(f.ships.map((s) => s.id));
    if (state.recoveryIncidents) {
      state.recoveryIncidents = state.recoveryIncidents.filter((incident) => {
        if (![...incident.members].some((id) => ids.has(id))) return true;
        for (const id of incident.members) {
          const member = state.roster?.shipById.get(id);
          if (member) member.recoveryCommand = null;
          state.recoveryOwners?.delete(id);
        }
        return false;
      });
      state.recovery = state.recoveryIncidents[0] ?? null;
    }
    for (const ship of f.ships)
      if (ship.alive) {
        ship.jumpState = "CHARGING";
        ship.combatMove = null;
        ship.aimTargetId = null;
        ship.aimTargetPosition = null;
        ship.aimAlternatives = [];
        ship.aimRevision = undefined;
        ship.weaponLastPlanTick = undefined;
        ship.aimWorld = null;
        ship.aimPlannedRevision = null;
        ship.combatRecoveryRequested = false;
        ship.aimRecoveryActive = false;
        ship.aimRecoveryStage = 0;
        ship.yieldState = null;
        ship.recoveryCommand = null;
        ship.evasion = null;
        for (const weapon of ship.weapons ?? []) {
          weapon.targetId = null;
          weapon.aimYaw = undefined;
          weapon.aimPitch = undefined;
          for (const ray of weapon.activeRays?.values() ?? [])
            state.onRayVisualStop?.(ray.activationId);
          weapon.activeRays?.clear();
        }
        ship.activeRayCount = 0;
      }
  }
  // Shared screen-grid candidates; broader rings are evaluated only when needed.
  const JUMP_OFFSETS = (() => {
    const a = [];
    for (let x = -4; x <= 4; x++)
      for (let y = -4; y <= 4; y++)
        for (let z = -4; z <= 4; z++)
          a.push({
            x: x * COMMAND_GRID.displaySpacing,
            y: y * COMMAND_GRID.displaySpacing,
            z: z * COMMAND_GRID.displaySpacing,
            ring: Math.max(Math.abs(x), Math.abs(y), Math.abs(z)),
            d: x * x + y * y + z * z,
          });
    return a.sort((a, b) => a.d - b.d || a.x - b.x || a.y - b.y || a.z - b.z);
  })();
  function safeJumpPlacement(state, f, center, preferred = null) {
    const members = (f.jump.members ?? [])
      .map((item) => ({
        item,
        ship: f.ships.find((s) => s.id === item.id && s.alive),
      }))
      .filter((v) => v.ship)
      .sort(
        (a, b) =>
          (b.ship.collisionRadius ?? 1.1) - (a.ship.collisionRadius ?? 1.1) ||
          a.ship.id.localeCompare(b.ship.id),
      );
    if (!members.length) return null;
    const reach =
      32 + Math.max(...members.map(({ item }) => item.offset.length())) + 24;
    const others = [];
    for (const other of state.fleets) {
      if (other === f) continue;
      for (const ship of other.ships)
        if (
          ship.alive &&
          ship.fieldActive !== false &&
          ship.position.distanceToSquared(center) <= reach * reach
        )
          others.push({
            position: ship.position,
            radius: ship.collisionRadius ?? 1.1,
          });
      if (
        other.jump?.placement &&
        other.ships.some((s) => s.alive && s.fieldActive === false)
      )
        for (const item of other.jump.placement.placed)
          if (
            item.ship.alive &&
            item.point.distanceToSquared(center) <= reach * reach
          )
            others.push({ position: item.point, radius: item.radius });
    }
    const safe = (point, radius, placed) =>
      !sphereOutsideBounds(point, radius, MOVEMENT_BOUNDS, axes) &&
      !others.some((o) =>
        spheresOverlap(point, radius, o.position, o.radius),
      ) &&
      !placed.some((o) => spheresOverlap(point, radius, o.point, o.radius));
    if (preferred) {
      const placed = [];
      for (const { ship } of members) {
        const saved = preferred.placed.find((p) => p.ship.id === ship.id),
          radius = ship.collisionRadius ?? 1.1;
        if (!saved || !safe(saved.point, radius, placed)) break;
        placed.push({ ship, point: saved.point.clone(), radius });
      }
      if (placed.length === members.length)
        return { origin: preferred.origin.clone(), placed };
    }
    for (const offset of JUMP_OFFSETS) {
      if (offset.ring > 2) continue;
      const origin = center.clone().add(offset),
        placed = [];
      for (const { item, ship } of members) {
        const point = origin.clone().add(item.offset),
          radius = ship.collisionRadius ?? 1.1;
        if (!safe(point, radius, placed)) break;
        placed.push({ ship, point, radius });
      }
      if (placed.length === members.length) return { origin, placed };
    }
    // Individual correction is atomic: temporary points are committed only as a complete plan.
    for (const ring of [2, 3, 4]) {
      const placed = [];
      for (const { item, ship } of members) {
        const desired = center.clone().add(item.offset),
          radius = ship.collisionRadius ?? 1.1,
          saved = preferred?.placed.find((p) => p.ship.id === ship.id)?.point;
        let point = saved && safe(saved, radius, placed) ? saved.clone() : null;
        for (const offset of JUMP_OFFSETS) {
          if (point) break;
          if (offset.ring > ring) continue;
          const candidate = desired.clone().add(offset);
          if (safe(candidate, radius, placed)) {
            point = candidate;
            break;
          }
        }
        if (!point) break;
        placed.push({ ship, point, radius });
      }
      if (placed.length === members.length)
        return { origin: center.clone(), placed };
    }
    return null;
  }

  function jumpFacing(f, ship) {
    const direction = f.jump.direction,
      horizontal = Math.hypot(direction.x, direction.z),
      limit =
        ship.maneuver.max_pitch_radians ??
        THREE.MathUtils.degToRad(ship.maneuver.max_pitch_angle),
      pitch = THREE.MathUtils.clamp(
        Math.atan2(direction.y, horizontal),
        -limit,
        limit,
      );
    if (horizontal > 1e-8)
      return vec(
        (direction.x / horizontal) * Math.cos(pitch),
        Math.sin(pitch),
        (direction.z / horizontal) * Math.cos(pitch),
      );
    const flat = vec(0, 0, 1).applyQuaternion(f.rotation).setY(0).normalize();
    return flat.multiplyScalar(Math.cos(pitch)).setY(Math.sin(pitch));
  }
  function jumpReadiness(f) {
    const j = f.jump,
      goals = slots(f),
      alive = f.ships.filter((s) => s.alive);
    if (!alive.length) return { ready: false, reason: "준비 중 전멸" };
    for (const ship of alive) {
      const goal = goals[f.ships.indexOf(ship)];
      if (!goal) return { ready: false, reason: "진형 슬롯 없음" };
      if (ship.position.distanceTo(goal) > 3)
        return { ready: false, reason: ship.displayName + " 진형 위치 미도달" };
      if (ship.velocity.length() > 1)
        return { ready: false, reason: ship.displayName + " 감속 중" };
      const bow = vec(0, 0, 1).applyQuaternion(ship.rotation),
        reference = jumpFacing(f, ship);
      if (bow.dot(reference) < Math.SQRT1_2)
        return {
          ready: false,
          reason: ship.displayName + " 도약 방향 정렬 중",
        };
    }
    return { ready: true, reason: "" };
  }
  function departJump(state, f, j) {
    const alive = f.ships.filter((s) => s.alive),
      ready =
        alive.length > 0 &&
        f.anchor.toArray().every(Number.isFinite) &&
        j.destination.toArray().every(Number.isFinite) &&
        alive.every(
          (s) =>
            s.position.toArray().every(Number.isFinite) &&
            s.rotation.toArray().every(Number.isFinite),
        );
    if (!ready) {
      j.phase = "FAILED";
      j.reason = alive.length
        ? "함선 위치 또는 자세가 유효하지 않음"
        : "준비 중 전멸";
      for (const s of alive) {
        s.jumpState = null;
        s.aimRevision = undefined;
        s.weaponLastPlanTick = undefined;
      }
      f.aimCandidates = null;
      if (alive.length) {
        setCombatPolicy(f, j.previousPolicy);
        f.movement = structuredClone(j.previousMovement);
        f.destination.copy(j.previousDestination);
        f.destinationIndex = j.previousIndex;
        f.columnPath = null;
        f.slotVelocityHistory = null;
      }
      return;
    }
    j.origin = f.anchor.clone();
    j.members = alive.map((s) => ({
      id: s.id,
      offset: s.position.clone().sub(f.anchor),
      rotation: s.rotation.clone(),
    }));
    let seed = (state.turnId * 2654435761) >>> 0;
    for (const c of f.id) seed = (Math.imul(seed, 31) + c.charCodeAt(0)) >>> 0;
    const random = () =>
      (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
    j.departureDelays = new Map(
      createArrivalSchedule(alive, random).map((item) => [item.id, item.delay]),
    );
    j.departureStart = state.time;
    j.visualStart = state.time;
    j.phase = "IN_TRANSIT";
    changeJumpField(state, f, false);
  }
  function arriveJump(state, f, j) {
    const destinationPlacement = j.returnOnly
      ? null
      : safeJumpPlacement(state, f, j.destination, j.placement);
    const placement =
      destinationPlacement ??
      safeJumpPlacement(
        state,
        f,
        j.origin,
        j.returnOnly ? j.placement : null,
      ) ??
      safeJumpPlacement(state, f, vec(0, 0, f.team === "ALLY" ? 96 : -96));
    if (!placement) {
      j.phase = "RETURN_PENDING";
      j.returnOnly = true;
      j.reason = "목적지 및 복귀 공간 부족: 다음 준비 단계에 복귀 대기";
      return;
    }
    j.returnOnly = !destinationPlacement;
    j.placement = placement;
    j.result = j.returnOnly ? "RETURNED" : "ARRIVED";
    if (j.result === "RETURNED") j.reason = "목적지 점유로 복귀";
    let visualSeed = (state.turnId * 2654435761) >>> 0;
    for (const c of f.id)
      visualSeed = (Math.imul(visualSeed, 31) + c.charCodeAt(0)) >>> 0;
    const visualRandom = () =>
      (visualSeed = (Math.imul(visualSeed, 1664525) + 1013904223) >>> 0) /
      4294967296;
    j.schedule = createArrivalSchedule(
      placement.placed.map((x) => x.ship),
      visualRandom,
    );
    j.visualStart = state.time;
    j.phase = "ARRIVING";
  }
  function activateJump(state, f, j) {
    const destinationPlacement =
      j.result === "ARRIVED"
        ? safeJumpPlacement(state, f, j.destination, j.placement)
        : null;
    const placement =
      destinationPlacement ??
      safeJumpPlacement(
        state,
        f,
        j.origin,
        j.result === "RETURNED" ? j.placement : null,
      ) ??
      safeJumpPlacement(state, f, vec(0, 0, f.team === "ALLY" ? 96 : -96));
    if (!placement) {
      j.phase = "RETURN_PENDING";
      j.returnOnly = true;
      j.reason = "활성화 위치 차단: 다음 준비 단계에 복귀 대기";
      return;
    }
    if (!destinationPlacement) {
      j.result = "RETURNED";
      j.reason = "활성화 위치 차단으로 복귀";
    }
    j.placement = placement;
    f.anchor.copy(placement.origin);
    f.destination.copy(f.anchor);
    f.columnPath = null;
    f.slotVelocityHistory = null;
    f.formationAssignment = null;
    f.referenceSettled = false;
    f.arrived = false;
    f.aimCandidates = null;
    for (const { ship, point } of placement.placed) {
      ship.position.copy(point);
      const saved = j.members.find((m) => m.id === ship.id);
      if (saved) ship.rotation.copy(saved.rotation);
      ship.velocity.set(0, 0, 0);
      ship.propulsionForward =
        ship.propulsionVertical =
        ship.propulsionLateral =
          0;
    }
    j.phase = j.result === "RETURNED" ? "FAILED" : "COMPLETE";
    if (j.phase === "COMPLETE") j.completedTurnId = state.turnId;
    changeJumpField(state, f, true);
    if (j.result === "RETURNED") {
      setCombatPolicy(f, j.previousPolicy);
      f.movement = structuredClone(j.previousMovement);
      f.destination.copy(j.previousDestination);
      f.destinationIndex = j.previousIndex;
    } else {
      setCombatPolicy(f, j.policy);
      if (f.team === "ALLY" && j.policy === "POINT_DEFENSE")
        setDefenseAnchor(f, worldToNearestGrid(j.destination));
    }
    resetLineOperation(f);
  }
  function advanceFleetJumps(state) {
    const tick = state.turnTick ?? 0,
      seed = state.zones?.mapSeed ?? 0,
      rank = (id) => {
        let h = seed;
        for (const c of id) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
        return h >>> 0;
      },
      ordered = state.fleets
        .filter((f) => f.jump)
        .slice()
        .sort((a, b) => rank(a.id) - rank(b.id) || a.id.localeCompare(b.id));
    for (const f of ordered) {
      const j = f.jump;
      if (!j) continue;
      if (j.phase === "CHARGING" && !f.ships.some((s) => s.alive)) {
        j.phase = "FAILED";
        j.reason = "준비 중 전멸";
        continue;
      }
      const action =
        j.phase === "RETURN_WAIT" && tick >= 300
          ? ((j.phase = "ARRIVAL_PENDING"), "ARRIVAL")
          : advanceJumpClock(j, state.turnId, tick);
      if (action === "DEPARTURE") departJump(state, f, j);
      else if (action === "ARRIVAL") arriveJump(state, f, j);
      else if (action === "ACTIVATE") activateJump(state, f, j);
    }
  }
  function prepareJumpTurn(state) {
    for (const f of state.fleets) {
      if (f.jump?.phase === "DECLARED") startJump(state, f);
      else if (f.jump?.phase === "RETURN_PENDING") {
        f.jump.phase = "RETURN_WAIT";
        f.jump.returnOnly = true;
        f.jump.placement = safeJumpPlacement(state, f, f.jump.origin);
      } else if (
        f.jump?.phase === "IN_TRANSIT" &&
        state.turnId > f.jump.turnId
      ) {
        f.jump.placement = safeJumpPlacement(state, f, f.jump.destination);
      }
    }
  }
  return {
    declareHyperspace,
    cancelHyperspace,
    advanceFleetJumps,
    jumpFacing,
    jumpReadiness,
    prepareJumpTurn,
  };
}
