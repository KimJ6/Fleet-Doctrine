// Player-only order gateway. Simulation setters remain usable by AI.
import { MIN_NEW_FLEET_SIZE, bumpPlanningRevision } from "./roster.js";
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const policies = ["COLUMN", "LINE", "BREAKTHROUGH", "POINT_DEFENSE"];
export const playerTarget = (f) =>
  f.movement.policy === "PATROL"
    ? (f.movement.patrolPoints[0] ?? null)
    : f.movement.movePoint;
export function commandReason(
  state,
  f,
  selectedId,
  { jump = false, ignoreLock = false } = {},
) {
  if (state.aiPlanningLock) return "적 지휘 계획 중입니다.";
  if (
    !f ||
    f.id !== selectedId ||
    !state.fleets.includes(f) ||
    f.team !== "ALLY"
  )
    return "선택한 아군 함대를 확인하세요.";
  if (state.phase !== "PREPARATION" || state.result)
    return "준비 단계에서만 명령할 수 있습니다.";
  if (jump && state.aiPlanningSession?.turn === state.turnId + 1 && state.aiPlanningSession.phase === "REVEALED")
    return "도약 공개 후에는 새로운 도약을 선언할 수 없습니다.";
  if (!ignoreLock && f.jump && !["FAILED", "COMPLETE"].includes(f.jump.phase))
    return "도약이 확정된 함대입니다.";
  if (f.emptyDraft) {
    const ids = new Set([
      ...(f.stagedShips ?? []).filter((s) => s.alive).map((s) => s.id),
      ...state.reserves
        .filter((r) => r.status === "ASSIGNED" && r.fleetId === f.id)
        .map((r) => r.id),
    ]);
    if (ids.size < MIN_NEW_FLEET_SIZE) return `신규 함대는 ${MIN_NEW_FLEET_SIZE}척 이상 편성해야 합니다.`;
    if (jump) return "최초 배치 전에는 도약할 수 없습니다.";
  } else if (!f.ships.some((s) => s.alive)) return "생존 함선이 없습니다.";
  return "";
}
export function executePlayerCommand(state, f, selectedId, command, api) {
  const reason = commandReason(state, f, selectedId, {
    jump: command.type === "JUMP",
  });
  if (reason) throw Error(reason);
  const {
    gridToWorld,
    insideBattlefield,
    worldToNearestGrid,
    setDestination,
    setMovementPolicy,
    setPatrolRoute,
    setCombatPolicy,
    setDefenseAnchor,
    declareHyperspace,
  } = api;
  const valid = (p) => {
    if (!p || !insideBattlefield(gridToWorld(p)))
      throw Error("전장 안의 유효한 좌표를 선택하세요.");
  };
  if (command.type === "TACTIC") {
    if (!policies.includes(command.policy))
      throw Error("전술이 올바르지 않습니다.");
    if (f.tactics.policy !== command.policy) setCombatPolicy(f, command.policy);
    const defense = command.policy === "POINT_DEFENSE" ? playerTarget(f) : null;
    if (!same(f.tactics.defenseAnchor, defense)) setDefenseAnchor(f, defense);
    bumpPlanningRevision(state);
    return;
  }
  if (command.type === "JUMP") {
    if (!same(command.point, playerTarget(f)) || command.policy !== f.tactics.policy)
      throw Error("현재 목적지와 전술을 확인하세요.");
    valid(command.point);
    if (!policies.includes(command.policy))
      throw Error("도착 후 전술을 확인하세요.");
    declareHyperspace(state, f, command.point, command.policy);
    return;
  }
  if (command.type !== "MOVE") throw Error("명령이 올바르지 않습니다.");
  const target = command.point ?? null,
    mode = command.mode;
  if (!["MOVE", "PATROL"].includes(mode))
    throw Error("이동 방식이 올바르지 않습니다.");
  if (target) valid(target);
  if (!target && mode === "PATROL") throw Error("목적지를 먼저 지정하세요.");
  if (same(target, playerTarget(f)) && mode === f.movement.policy) return;
  if (!target) {
    setDestination(f, null);
    if (f.tactics.policy === "POINT_DEFENSE") setDefenseAnchor(f, null);
    bumpPlanningRevision(state);
    return;
  }
  if (mode === "PATROL") {
    const origin = worldToNearestGrid(f.anchor);
    valid(origin);
    if (same(origin, target))
      throw Error("현재 위치와 다른 목표를 선택하세요.");
    setPatrolRoute(f, [target, origin]);
    setMovementPolicy(f, "PATROL");
  } else {
    setDestination(f, target);
    setMovementPolicy(f, "MOVE");
  }
  if (f.tactics.policy === "POINT_DEFENSE") setDefenseAnchor(f, target);
  bumpPlanningRevision(state);
}
