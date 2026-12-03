import assert from "node:assert/strict";
import {
  commandReason,
  executePlayerCommand,
  playerTarget,
} from "./command-draft.js";
const pt = (ix, iy = 0, iz = 0) => ({ ix, iy, iz }),
  calls = [];
const f = {
  id: "f",
  team: "ALLY",
  ships: [{ id: "a", alive: true }],
  anchor: { x: 0, y: 0, z: 0 },
  tactics: { policy: "COLUMN", defenseAnchor: null },
  movement: {
    policy: "MOVE",
    movePoint: pt(2),
    patrolPoints: [],
    activeIndex: 0,
    revision: 0,
  },
};
const state = { phase: "PREPARATION", fleets: [f], reserves: [] };
const api = {
  gridToWorld: (p) => ({ x: p.ix, y: p.iy, z: p.iz }),
  insideBattlefield: (p) =>
    Object.values(p).every((x) => Number.isSafeInteger(x) && Math.abs(x) < 100),
  worldToNearestGrid: (p) => pt(p.x, p.y, p.z),
  setCombatPolicy: (f, p) => {
    calls.push("tactic");
    f.tactics.policy = p;
  },
  setDefenseAnchor: (f, p) => {
    calls.push("defense");
    f.tactics.defenseAnchor = p;
  },
  setDestination: (f, p) => {
    calls.push("destination");
    f.movement.movePoint = p;
    if (!p) f.movement.policy = "MOVE";
  },
  setMovementPolicy: (f, p) => {
    calls.push("mode");
    f.movement.policy = p;
  },
  setPatrolRoute: (f, p) => {
    calls.push("route");
    f.movement.patrolPoints = p;
    f.movement.activeIndex = 0;
  },
  declareHyperspace: (s, f, p, policy) => {
    calls.push("jump");
    f.jump = { phase: "DECLARED", point: p, policy };
  },
};
const run = (command) => executePlayerCommand(state, f, "f", command, api);
run({ type: "TACTIC", policy: "COLUMN" });
assert.deepEqual(calls, []);
run({ type: "MOVE", point: pt(2), mode: "PATROL" });
assert.equal(f.movement.policy, "PATROL");
f.movement.activeIndex = 1;
calls.length = 0;
run({ type: "MOVE", point: pt(2), mode: "PATROL" });
run({ type: "TACTIC", policy: "LINE" });
assert.equal(f.movement.activeIndex, 1);
assert.deepEqual(calls, ["tactic"]);
assert.deepEqual(playerTarget(f), pt(2));
const before = structuredClone(f.movement);
assert.throws(() => run({ type: "MOVE", point: pt(0), mode: "PATROL" }));
assert.deepEqual(f.movement, before);
run({ type: "MOVE", point: pt(2), mode: "MOVE" });
assert.deepEqual(f.movement.movePoint, pt(2));
run({ type: "TACTIC", policy: "POINT_DEFENSE" });
assert.deepEqual(f.tactics.defenseAnchor, pt(2));
run({ type: "MOVE", point: pt(3), mode: "MOVE" });
assert.deepEqual(f.tactics.defenseAnchor, pt(3));
run({ type: "MOVE", point: pt(2), mode: "MOVE" });
for (const phase of ["RUNNING", "RESULT"]) {
  state.phase = phase;
  assert.throws(() => run({ type: "TACTIC", policy: "COLUMN" }));
}
state.phase = "PREPARATION";
f.jump = { phase: "DECLARED" };
assert.throws(() => run({ type: "TACTIC", policy: "COLUMN" }));
f.jump = null;
f.emptyDraft = true;
f.stagedShips = [
  { id: "a", alive: true },
  { id: "b", alive: true },
  { id: "c", alive: true },
];
assert(commandReason(state, f, "f"));
f.stagedShips.push({ id: "d", alive: true });
assert.equal(commandReason(state, f, "f"), "");
const revisionBefore=state.aiObservationRevision??0;
run({type:"TACTIC",policy:"LINE"});
assert.equal(state.aiObservationRevision,revisionBefore+1);
assert(commandReason(state, f, "f", { jump: true }));
f.emptyDraft = false;
f.ships = [];
assert(commandReason(state, f, "f"));
assert(commandReason(state, f, "stale"));
f.ships = [{ id: "a", alive: true }];
f.emptyDraft = false;
f.movement = {
  policy: "MOVE",
  movePoint: null,
  patrolPoints: [],
  activeIndex: 0,
  revision: 7,
};
calls.length = 0;
run({ type: "MOVE", point: null, mode: "MOVE" });
assert.deepEqual(calls, []);
assert.throws(() => run({ type: "MOVE", point: null, mode: "PATROL" }));
assert.deepEqual(calls, []);
f.emptyDraft = true;
f.stagedShips = [
  { id: "a", alive: true },
  { id: "b", alive: true },
  { id: "c", alive: true },
];
state.reserves = [{ id: "a", status: "ASSIGNED", fleetId: "f" }];
assert(commandReason(state, f, "f"));
state.reserves.push({ id: "d", status: "ASSIGNED", fleetId: "f" });
assert.equal(commandReason(state, f, "f"), "");
assert.throws(() =>
  executePlayerCommand(
    state,
    f,
    "stale",
    { type: "TACTIC", policy: "COLUMN" },
    api,
  ),
);
console.log("PASS player order validation, patrol no-op and atomic failure");
