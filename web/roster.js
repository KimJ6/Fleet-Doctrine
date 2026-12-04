// Fleet and ship objects remain authoritative; these indexes contain references only.
export const MIN_NEW_FLEET_SIZE = 4;

export function fleetPlannedCount(state, fleet) {
  const ids = new Set();
  for (const ship of [...fleet.ships, ...(fleet.stagedShips ?? [])])
    if (ship.alive) ids.add(ship.id);
  for (const reserve of state.reserves ?? [])
    if (reserve.status === "ASSIGNED" && reserve.fleetId === fleet.id &&
        (reserve.team == null || reserve.team === fleet.team)) ids.add(reserve.id);
  return ids.size;
}

export function fleetLifecycle(state, fleet) {
  if (fleet.emptyDraft)
    return fleetPlannedCount(state, fleet) >= MIN_NEW_FLEET_SIZE ? "READY" : "FORMING";
  return fleet.ships.some((ship) => ship.alive) ? "ACTIVE" : "DESTROYED";
}

export function canFollowFleet(state, fleet) {
  const lifecycle = fleetLifecycle(state, fleet);
  return lifecycle === "ACTIVE" ||
    (lifecycle === "READY" && fleet.team === "ALLY" && state.phase === "PREPARATION");
}

export function isFieldParticipant(ship) {
  return !!(ship.alive && ship.fieldActive !== false);
}
export function canContributeOrRepair(ship) {
  return isFieldParticipant(ship) && ship.jumpState !== "CHARGING";
}
export function isFleetJumpLocked(fleet) {
  return !!(fleet?.jump && !["FAILED", "COMPLETE"].includes(fleet.jump.phase));
}
export function bumpPlanningRevision(state) {
  state.aiObservationRevision = (state.aiObservationRevision ?? 0) + 1;
}
export function invalidateRoster(state, ...fleets) {
  bumpPlanningRevision(state);
  state.rosterDirty = true;
  for (const fleet of new Set(fleets.filter(Boolean))) {
    fleet.rosterRevision = (fleet.rosterRevision ?? 0) + 1;
    fleet.formationRevision = (fleet.formationRevision ?? 0) + 1;
  }
  state.rosterVersion = (state.rosterVersion ?? 0) + 1;
}
// Death updates the live roster without reshuffling formation slots.
export function invalidateAliveChange(state, fleet) {
  bumpPlanningRevision(state);
  state.rosterDirty = true;
  if (fleet) fleet.rosterRevision = (fleet.rosterRevision ?? 0) + 1;
  state.rosterVersion = (state.rosterVersion ?? 0) + 1;
}
// Reserve assignments affect fleet queries but do not change formation slots.
export function invalidateFleetAssignment(state, ...fleets) {
  bumpPlanningRevision(state);
  state.rosterDirty = true;
  for (const fleet of new Set(fleets.filter(Boolean)))
    fleet.rosterRevision = (fleet.rosterRevision ?? 0) + 1;
  state.rosterVersion = (state.rosterVersion ?? 0) + 1;
}
export function setFleetSpacing(fleet, levels, size) {
  if (
    ["x", "y", "z"].some((axis) => fleet.spacingLevels[axis] !== levels[axis])
  )
    fleet.formationRevision = (fleet.formationRevision ?? 0) + 1;
  fleet.spacingLevels = levels;
  fleet.size.copy(size);
}
export function rebuildRoster(state) {
  const roster = (state.roster ??= {
    fleetById: new Map(),
    shipById: new Map(),
    liveShips: [],
    teamByFleet: new Map(),
  });
  roster.fleetById.clear();
  roster.shipById.clear();
  roster.teamByFleet.clear();
  roster.liveShips.length = 0;
  (roster.liveShipById ??= new Map()).clear();
  for (const fleet of state.fleets) {
    roster.fleetById.set(fleet.id, fleet);
    roster.teamByFleet.set(fleet.id, fleet.team);
    for (const ship of fleet.ships) {
      roster.shipById.set(ship.id, ship);
      if (isFieldParticipant(ship)) {
        roster.liveShips.push(ship);
        roster.liveShipById.set(ship.id, ship);
      }
    }
  }
  roster.orderedLiveShips = roster.liveShips
    .slice()
    .sort((a, b) => a.id.localeCompare(b.id));
  state.rosterDirty = false;
  return roster;
}
export function getRoster(state) {
  return !state.roster || state.rosterDirty
    ? rebuildRoster(state)
    : state.roster;
}
export function swapFleetShips(state, fleet, a, b) {
  if (state.aiPlanningLock && fleet.team === "ALLY") return false;
  if (isFleetJumpLocked(fleet)) return false;
  const from = fleet.ships.findIndex((s) => s.id === a && s.alive),
    to = fleet.ships.findIndex((s) => s.id === b && s.alive);
  if (from < 0 || to < 0 || from === to) return false;
  [fleet.ships[from], fleet.ships[to]] = [fleet.ships[to], fleet.ships[from]];
  invalidateRoster(state, fleet);
  return true;
}
export function transferFleetShip(
  state,
  source,
  target,
  id,
  { sizeForSpacing, validateSize },
) {
  if (state.aiPlanningLock && source?.team === "ALLY") return { ok: false, reason: "적 지휘 계획 중입니다." };
  if (!source || !target || source === target || !state.fleets.includes(source) ||
      !state.fleets.includes(target) || source.team !== target.team)
    return { ok: false, reason: "대상 함대를 확인하세요." };
  if (state.phase !== "PREPARATION" || state.result)
    return { ok: false, reason: "준비 단계에서만 편성을 변경할 수 있습니다." };
  if (isFleetJumpLocked(source) || isFleetJumpLocked(target))
    return {
      ok: false,
      reason: "도약이 확정된 함대는 편성을 변경할 수 없습니다.",
    };
  if (fleetLifecycle(state, target) === "DESTROYED")
    return { ok: false, reason: "전멸한 함대에는 이전할 수 없습니다." };
  const unit =
    source.ships.find((s) => s.id === id && s.alive) ||
    (source.stagedShips ?? []).find((s) => s.id === id && s.alive);
  if (!unit) return { ok: false, reason: "함선을 찾을 수 없습니다." };
  if (state.fleets.some((fleet) => fleet !== source &&
      [...fleet.ships, ...(fleet.stagedShips ?? [])].some((ship) => ship.id === id)))
    return { ok: false, reason: "함선이 다른 함대에 이미 소속되어 있습니다." };
  const remaining = source.ships.filter((s) => s.alive && s !== unit).length;
  if (
    target.emptyDraft &&
    source.ships.includes(unit) &&
    remaining > 0 &&
    remaining < 4
  )
    return {
      ok: false,
      reason: "함대 분할 후 기존 함대에도 4척 이상이 필요합니다.",
    };
  const size = sizeForSpacing(
    target.ships.length + (target.stagedShips?.length ?? 0) + 1,
    target.spacingLevels,
    target.tactics.policy,
  );
  if (!validateSize(target.ships.length + 1, size, target.tactics.policy))
    return { ok: false, reason: "대상 함대의 간격을 확인하세요." };
  const from = source.ships.includes(unit) ? source.ships : source.stagedShips;
  from.splice(from.indexOf(unit), 1);
  if (target.emptyDraft) {
    (target.stagedShips ??= []).push(unit);
    unit.fieldActive = false;
  } else {
    target.ships.push(unit);
    unit.fieldActive = true;
  }
  unit.fleetId = target.id;
  const reserve = (state.reserves ?? []).find((item) => item.id === unit.id);
  if (reserve) {
    reserve.fleetId = target.id;
    reserve.status = target.emptyDraft ? "ASSIGNED" : "ACTIVE";
    reserve.reason = "";
  }
  source.size.copy(
    sizeForSpacing(
      source.ships.length,
      source.spacingLevels,
      source.tactics.policy,
    ),
  );
  target.size.copy(size);
  invalidateRoster(state, source, target);
  return { ok: true };
}

export function fleetDisplayNumber(fleet) {
  const match = /^(?:적 )?([1-9]\d*)$/.exec(fleet.displayName ?? "");
  return match ? Number(match[1]) : null;
}
export function nextFleetDisplayName(fleets, team) {
  const used = new Set(fleets.filter((fleet) => fleet.team === team).map(fleetDisplayNumber));
  let number = 1;
  while (used.has(number)) number++;
  return (team === "ENEMY" ? "적 " : "") + number;
}
export function nextFleetInternalId(state, team) {
  let id;
  do {
    id = team + "-F" + state.nextFleetId++;
  } while (state.fleets.some((fleet) => fleet.id === id));
  return id;
}
export function nextShipDisplayName(serial, team, type) {
  const key = team + ":" + type;
  return (
    (team === "ENEMY" ? "적 " : "") +
    type +
    "-" +
    String((serial[key] = (serial[key] ?? 0) + 1)).padStart(2, "0")
  );
}

export function removeEmptyFleet(state, fleet, disposeShip = () => {}) {
  if (!state.fleets.includes(fleet)) return false;
  if (
    fleet.ships.some((ship) => ship.alive) ||
    (fleet.stagedShips ?? []).some((ship) => ship.alive)
  )
    return false;
  for (const ship of fleet.ships) disposeShip(ship);
  for (const reserve of state.reserves)
    if (reserve.status === "ASSIGNED" && reserve.fleetId === fleet.id) {
      reserve.status = "OWNED";
      reserve.fleetId = null;
      reserve.reason = "함대가 삭제되어 배정이 해제되었습니다.";
    }
  const index = state.fleets.indexOf(fleet);
  if (index >= 0) state.fleets.splice(index, 1);
  invalidateRoster(state, fleet);
  return true;
}

// Preserve staged simulation objects and purchased reserves when a destroyed fleet is retired.
export function releaseDestroyedFleetAssets(state, fleet) {
  if (fleetLifecycle(state, fleet) !== "DESTROYED") return false;
  for (const ship of fleet.stagedShips ?? []) {
    if (!ship.alive) continue;
    let reserve = state.reserves.find((item) => item.id === ship.id);
    if (!reserve) {
      reserve = { id: ship.id, team: fleet.team, typeId: ship.shipType, displayName: ship.displayName };
      state.reserves.push(reserve);
    }
    reserve.team = fleet.team;
    reserve.fleetId = null;
    reserve.status = "OWNED";
    reserve.existingShip = ship;
    reserve.reason = "함대 전멸로 배정이 해제되었습니다.";
    ship.fleetId = null;
    ship.fieldActive = false;
  }
  fleet.stagedShips = (fleet.stagedShips ?? []).filter((ship) => !ship.alive);
  for (const reserve of state.reserves)
    if (reserve.status === "ASSIGNED" && reserve.fleetId === fleet.id) {
      reserve.status = "OWNED";
      reserve.fleetId = null;
      reserve.reason = "함대 전멸로 배정이 해제되었습니다.";
    }
  invalidateRoster(state, fleet);
  return true;
}
