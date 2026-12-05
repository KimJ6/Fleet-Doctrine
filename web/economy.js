import { isFieldParticipant, isFleetJumpLocked, fleetLifecycle, MIN_NEW_FLEET_SIZE, bumpPlanningRevision, invalidateFleetAssignment } from "./roster.js";
import {
  sphereInsideBounds,
  spheresOverlap,
  spheresSeparated,
} from "./placement.js";
export function fleetHomePosition(state, team, vec) {
  const home = state.zones?.find((z) => z.type === "HOME" && z.affinity === team);
  return home ? home.min.clone().add(home.max).multiplyScalar(0.5) : vec(0, 0, team === "ALLY" ? 96 : -96);
}

export function createEconomy({
  ECONOMY_CONFIG,
  BATTLEFIELD,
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
  getShipSpec,
}) {
  function purchaseShip(
    state,
    team,
    typeId = ECONOMY_CONFIG.typeId,
    requestId,
  ) {
    if (state.aiPlanningLock && team === "ALLY") return { ok: false, reason: "적 지휘 계획 중입니다." };
    if (typeof requestId !== "string" || !requestId)
      return { ok: false, reason: "구매 요청이 올바르지 않습니다." };
    const key = team + ":" + requestId;
    if (state.purchaseResults[key]) return state.purchaseResults[key];
    const shipType = typeId === ECONOMY_CONFIG.typeId ? "LC01" : typeId,
      spec = getShipSpec?.(shipType),
      price = spec?.price ?? (shipType === "LC01" ? ECONOMY_CONFIG.price : NaN);
    let reason = "";
    if (state.phase !== "PREPARATION" || state.result)
      reason = "준비 단계에서만 구매할 수 있습니다.";
    else if (
      !["ALLY", "ENEMY"].includes(team) ||
      (!spec && shipType !== "LC01") ||
      spec?.enabled === false ||
      !Number.isSafeInteger(price) ||
      price <= 0
    )
      reason = "구매 항목이 올바르지 않습니다.";
    else if (!state.assetsAvailable)
      reason = "사용 가능한 함선 모델이 없습니다.";
    else if (
      !Number.isFinite(state.scores[team]) ||
      !Number.isSafeInteger(Math.round(state.scores[team] * 100)) ||
      state.scores[team] < price
    )
      reason = "점수가 부족합니다.";
    else if (
      new Set([
        ...state.reserves
          .filter(
            (r) =>
              r.team === team &&
              (r.status === "OWNED" || r.status === "ASSIGNED"),
          )
          .map((r) => r.id),
        ...state.fleets
          .filter((f) => f.team === team)
          .flatMap((f) => f.ships.concat(f.stagedShips ?? []))
          .filter((s) => s.alive)
          .map((s) => s.id),
      ]).size >= ECONOMY_CONFIG.maxOwned
    )
      reason = "함선 보유 한도에 도달했습니다.";
    const result = reason
      ? { ok: false, reason }
      : (() => {
          const reserve = {
            id: team + "-R" + state.nextShipId++,
            team,
            typeId: shipType,
            status: "OWNED",
            fleetId: null,
            reason: "",
          };
          state.displayShipSerial ??= {};
          reserve.displayName = nextShipDisplayName(
            state.displayShipSerial,
            team,
            shipType,
          );
          state.scores[team] =
            Math.round((state.scores[team] - price) * 100) / 100;
          state.reserves.push(reserve);
          bumpPlanningRevision(state);
          state.stalledDeployments = 0;
          return { ok: true, shipId: reserve.id };
        })();
    state.purchaseResults[key] = result;
    return result;
  }
  function assignReserve(state, team, shipId, fleetId) {
    if (state.aiPlanningLock && team === "ALLY") return { ok: false, reason: "적 지휘 계획 중입니다." };
    if (state.phase !== "PREPARATION" || state.result)
      return { ok: false, reason: "준비 단계에서만 배정할 수 있습니다." };
    const reserve = state.reserves.find(
      (r) =>
        r.id === shipId &&
        r.team === team &&
        (r.status === "OWNED" || r.status === "ASSIGNED"),
    );
    if (!reserve) return { ok: false, reason: "예비 함선을 찾을 수 없습니다." };
    if (state.fleets.some((f) => [...f.ships, ...(f.stagedShips ?? [])].some((ship) => ship.id === shipId && ship.alive)))
      return { ok: false, reason: "편성된 함선은 함대 간 이전으로 변경하세요." };
    const source = state.fleets.find((f) => f.id === reserve.fleetId);
    if (isFleetJumpLocked(source))
      return {
        ok: false,
        reason: "도약이 확정된 함대는 편성을 변경할 수 없습니다.",
      };
    if (fleetId === "NEW")
      return { ok: false, reason: "먼저 새 함대를 생성하세요." };
    const destination = state.fleets.find((f) => f.id === fleetId);
    if (isFleetJumpLocked(destination))
      return {
        ok: false,
        reason: "도약이 확정된 함대는 편성을 변경할 수 없습니다.",
      };
    if (
      fleetId !== null &&
      !state.fleets.some((f) => f.id === fleetId && f.team === team)
    )
      return { ok: false, reason: "같은 진영의 함대를 선택하세요." };
    if (destination && fleetLifecycle(state, destination) === "DESTROYED")
      return { ok: false, reason: "전멸한 함대에는 배정할 수 없습니다." };
    reserve.fleetId = fleetId;
    reserve.status = fleetId === null ? "OWNED" : "ASSIGNED";
    if (reserve.existingShip) reserve.existingShip.fleetId = fleetId;
    reserve.reason = "";
    invalidateFleetAssignment(state, source, destination);
    state.stalledDeployments = 0;
    return { ok: true };
  }
  function spawnLocation(state, team, radius, reserved = []) {
    const occupied = state.fleets
        .flatMap((f) => f.ships)
        .filter((s) => isFieldParticipant(s)),
      index = new ShipSpatialIndex(occupied),
      center = fleetHomePosition(state, team, vec);
    for (let depth = 0; depth <= ECONOMY_CONFIG.spawnSearchDepth; depth += ECONOMY_CONFIG.spawnSpacing)
    for (let ring = 0; ring <= 10; ring++)
      for (let x = -ring; x <= ring; x++)
        for (let y = -ring; y <= ring; y++) {
          if (Math.max(Math.abs(x), Math.abs(y)) !== ring) continue;
          const p = vec(
            center.x + x * ECONOMY_CONFIG.spawnSpacing,
            center.y + y * ECONOMY_CONFIG.spawnSpacing,
            center.z + (team === "ALLY" ? -depth : depth),
          );
          if (!sphereInsideBounds(p, radius, BATTLEFIELD, axes)) continue;
          if (
            index
              .near(p, radius)
              .every((s) =>
                spheresSeparated(
                  p,
                  radius,
                  s.position,
                  s.collisionRadius ?? ECONOMY_CONFIG.spawnRadius,
                ),
              ) &&
            reserved.every((s) =>
              spheresSeparated(p, radius, s.position, s.radius),
            )
          )
            return p;
        }
    return null;
  }
  // Plan a detached fleet with the same formation code and actual collision radii.
  function planFormation(state, target, prepared) {
    const ghost = {
      ...target,
      ships: prepared.map(({ unit }) => ({
        ...unit,
        position: unit.position.clone(),
      })),
      anchor: vec(),
      size: vec(),
      rotation: target.rotation.clone(),
      encounter: { active: false },
      columnPath: null,
      columnLayout: null,
      columnLeaderId: null,
      columnLeaderType: null,
      formationAssignment: null,
      slotReadActive: false,
      slotReadCache: null,
      planarTemplate: null,
      planarTemplateKey: null,
      sphereTemplate: null,
      sphereTemplateCount: null,
    };
    const offsets = slots(ghost),
      center = fleetHomePosition(state, target.team, vec),
      occupied = state.fleets.flatMap((f) =>
        f.ships.filter((s) => isFieldParticipant(s)),
      ),
      reserved = state.fleets.flatMap((f) =>
        f.jump?.phase === "ARRIVING"
          ? (f.jump.placement?.placed ?? []).map((p) => ({
              id: "reserved:" + f.id + ":" + p.ship.id,
              position: p.point,
              collisionRadius: p.radius,
            }))
          : [],
      ),
      index = new ShipSpatialIndex(occupied.concat(reserved));
    const lower = vec(BATTLEFIELD.min.x, BATTLEFIELD.min.y, BATTLEFIELD.min.z),
      upper = vec(BATTLEFIELD.max.x, BATTLEFIELD.max.y, BATTLEFIELD.max.z);
    for (let i = 0; i < offsets.length; i++) {
      const p = offsets[i],
        radius = prepared[i].unit.collisionRadius ?? ECONOMY_CONFIG.spawnRadius;
      for (const axis of axes) {
        lower[axis] = Math.max(
          lower[axis],
          BATTLEFIELD.min[axis] + radius - p[axis],
        );
        upper[axis] = Math.min(
          upper[axis],
          BATTLEFIELD.max[axis] - radius - p[axis],
        );
      }
    }
    if (axes.some((axis) => lower[axis] > upper[axis])) return null;
    for (let depth = 0; depth <= ECONOMY_CONFIG.spawnSearchDepth; depth += ECONOMY_CONFIG.spawnSpacing)
      for (let ring = 0; ring <= 10; ring++)
        for (let x = -ring; x <= ring; x++)
          for (let y = -ring; y <= ring; y++) {
            if (Math.max(Math.abs(x), Math.abs(y)) !== ring) continue;
            const c = vec(
              center.x + x * ECONOMY_CONFIG.spawnSpacing,
              center.y + y * ECONOMY_CONFIG.spawnSpacing,
              center.z + (target.team === "ALLY" ? -depth : depth),
            );
            if (
              axes.some(
                (axis) => c[axis] < lower[axis] || c[axis] > upper[axis],
              )
            )
              continue;
            if (target.movement.policy === "PATROL" && target.movement.patrolPoints.length === 2) {
              const origin = worldToNearestGrid(c), goal = target.movement.patrolPoints[0];
              if (!insideBattlefield(gridToWorld(origin)) ||
                  (origin.ix === goal.ix && origin.iy === goal.iy && origin.iz === goal.iz)) continue;
            }
            const points = offsets.map((p) => p.clone().add(c));
            let valid = true;
            for (let i = 0; i < points.length && valid; i++) {
              const radius =
                  prepared[i].unit.collisionRadius ??
                  ECONOMY_CONFIG.spawnRadius,
                p = points[i];
              if (
                index
                  .near(p, radius)
                  .some((other) =>
                    spheresOverlap(
                      p,
                      radius,
                      other.position,
                      other.collisionRadius ?? ECONOMY_CONFIG.spawnRadius,
                      1e-8,
                    ),
                  )
              ) {
                valid = false;
                break;
              }
              for (let j = 0; j < i; j++) {
                const r =
                  prepared[j].unit.collisionRadius ??
                  ECONOMY_CONFIG.spawnRadius;
                if (spheresOverlap(p, radius, points[j], r, 1e-8)) {
                  valid = false;
                  break;
                }
              }
            }
            if (valid) return { center: c, points };
          }
    return null;
  }
  // Build and validate the whole first formation before committing any member.
  function deployReserves(state, prepareView) {
    if (state.phase !== "PREPARATION" || state.result)
      return { ok: false, reason: "준비 단계에서만 투입할 수 있습니다." };
    let deployed = 0,
      waiting = 0;
    const deployedShipIds = [];
    const failures = [], failuresByTeam = { ALLY: [], ENEMY: [] };
    const all = state.reserves
        .filter((r) => r.status === "ASSIGNED")
        .concat(
          state.fleets.flatMap((f) =>
            (f.stagedShips ?? [])
              .filter((u) => u.alive)
              .map((unit) => ({
                id: unit.id,
                team: f.team,
                status: "ASSIGNED",
                fleetId: f.id,
                typeId: unit.shipType,
                displayName: unit.displayName,
                existingShip: unit,
              })),
          ),
        ),
      unique = new Map();
    for (const r of all)
      if (!unique.has(r.id) || r.existingShip) unique.set(r.id, r);
    const groups = new Map();
    for (const r of [...unique.values()].sort((a, b) =>
      a.id.localeCompare(b.id),
    )) {
      const key = r.team + ":" + r.fleetId;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(r);
    }
    for (const group of groups.values()) {
      const target = state.fleets.find(
        (f) => f.id === group[0].fleetId && f.team === group[0].team,
      );
      if (!target || isFleetJumpLocked(target) || fleetLifecycle(state, target) === "DESTROYED") {
        const reason = target
          ? (isFleetJumpLocked(target) ? "도약이 확정된 함대는 편성을 변경할 수 없습니다." : "전멸한 함대에는 투입할 수 없습니다.")
          : "대상 함대를 찾을 수 없습니다.";
        for (const r of group) r.reason = reason;
        failures.push(reason);
        failuresByTeam[group[0].team].push(reason);
        waiting += group.length;
        continue;
      }
      const isNew = !!target.emptyDraft && !target.ships.some((s) => s.alive);
      if (isNew && group.length < MIN_NEW_FLEET_SIZE) {
        for (const r of group) r.reason = "";
        waiting += group.length;
        continue;
      }
      for (const batch of isNew ? [group] : group.map((r) => [r])) {
        const prepared = [],
          reserved = [];
        let plan = null,
          error = null;
        try {
          for (const reserve of batch) {
            const unit =
              reserve.existingShip ??
              ship(reserve.id, target.id, reserve.typeId || "LC01");
            if (!reserve.existingShip) unit.displayName = reserve.displayName;
            const view = reserve.existingShip
              ? { commit() {}, rollback() {} }
              : prepareView(unit);
            if (
              !view ||
              typeof view.commit !== "function" ||
              typeof view.rollback !== "function"
            )
              throw Error("모델을 준비할 수 없습니다.");
            prepared.push({ unit, view, reserve });
          }
          if (isNew) {
            plan = planFormation(state, target, prepared);
            if (!plan)
              throw Error(
                "시작 거점 주변에 전체 진형을 배치할 공간이 없습니다.",
              );
            prepared.forEach((item, i) => (item.position = plan.points[i]));
          } else
            for (const item of prepared) {
              const radius =
                  item.unit.collisionRadius ??
                  state.shipSpawnRadii?.get(item.reserve.typeId) ??
                  state.spawnRadius ??
                  ECONOMY_CONFIG.spawnRadius,
                itemPosition = spawnLocation(
                  state,
                  item.reserve.team,
                  radius,
                  reserved,
                );
              if (!itemPosition) throw Error("시작 거점 주변에 배치 공간이 없습니다.");
              item.position = itemPosition;
              reserved.push({ position: itemPosition, radius });
            }
          for (const item of prepared) item.view.commit();
        } catch (e) {
          error = e;
          for (const item of prepared)
            try {
              item.view.rollback();
            } catch {}
        }
        if (error) {
          for (const r of batch) {
            r.reason = error.message;
            if (r.existingShip) r.existingShip.deploymentReason = error.message;
          }
          failures.push(error.message);
          failuresByTeam[group[0].team].push(error.message);
          waiting += batch.length;
          continue;
        }
        if (isNew) {
          target.anchor.copy(plan.center);
          if (target.movement.policy === "PATROL" && target.movement.patrolPoints.length === 2)
            setPatrolRoute(target, [target.movement.patrolPoints[0], worldToNearestGrid(plan.center)]);
          target.lineOperation = null;
          target.columnPath = null;
          target.columnLayout = null;
          target.columnLeaderId = null;
          target.columnLeaderType = null;
          target.formationAssignment = null;
          target.slotVelocityHistory = null;
          target.referenceSettled = false;
          target.arrived = false;
          if (
            !target.destinationIndex &&
            !target.movement.movePoint &&
            target.movement.policy !== "PATROL"
          )
            target.destination.copy(target.anchor);
        }
        for (const { unit, reserve, position } of prepared) {
          unit.position.copy(position);
          unit.rotation.copy(target.rotation);
          unit.velocity.set(0, 0, 0);
          unit.fieldActive = true;
          unit.positionSettled = false;
          unit.deploymentReason = "";
          if (reserve.existingShip)
            target.stagedShips = (target.stagedShips ?? []).filter((s) => s !== unit);
          unit.fleetId = target.id;
          target.ships.push(unit);
          reserve.status = "ACTIVE";
          reserve.fleetId = target.id;
          reserve.reason = "";
          const existing = state.reserves.find((r) => r.id === unit.id);
          if (existing) {
            existing.status = "ACTIVE";
            existing.fleetId = target.id;
            existing.reason = "";
            delete existing.existingShip;
          }
          deployed++;
          deployedShipIds.push(unit.id);
        }
        target.emptyDraft = false;
        invalidateRoster?.(state, target);
        target.size.copy(
          sizeForSpacing(
            target.ships.length,
            target.spacingLevels,
            target.tactics.policy,
          ),
        );
      }
    }
    state.stalledDeployments = 0;
    return { ok: true, deployed, waiting, failures, failuresByTeam, deployedShipIds };
  }
  return { purchaseShip, assignReserve, deployReserves };
}
