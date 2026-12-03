import assert from "node:assert/strict";
import * as game from "./simulation.js";
import * as cmd from "./command-draft.js";
const state = game.initialState(),
  fleet = state.fleets[0],
  target = { ix: 0, iy: 0, iz: 0 },
  run = (c) => cmd.executePlayerCommand(state, fleet, fleet.id, c, game);
run({ type: "MOVE", point: target, mode: "PATROL" });
fleet.movement.activeIndex = 1;
const before = structuredClone(fleet.movement),
  destination = fleet.destination.clone(),
  index = { ...fleet.destinationIndex };
run({ type: "TACTIC", policy: "LINE" });
run({ type: "MOVE", point: target, mode: "PATROL" });
assert.deepEqual(fleet.movement, before);
assert(fleet.destination.equals(destination));
assert.deepEqual(fleet.destinationIndex, index);
assert.throws(() =>
  run({
    type: "MOVE",
    point: game.worldToNearestGrid(fleet.anchor),
    mode: "PATROL",
  }),
);
assert.deepEqual(fleet.movement, before);
run({ type: "MOVE", point: target, mode: "MOVE" });
assert.deepEqual(fleet.movement.movePoint, target);
run({ type: "TACTIC", policy: "POINT_DEFENSE" });
assert.deepEqual(fleet.tactics.defenseAnchor, target);
assert.deepEqual(fleet.movement.movePoint, target);
const saved = structuredClone(fleet.movement);
run({ type: "JUMP", point: target, policy: "POINT_DEFENSE" });
assert.deepEqual(fleet.movement, saved);
assert.equal(fleet.jump.phase, "DECLARED");
assert.throws(() => run({ type: "TACTIC", policy: "COLUMN" }));
assert(game.cancelHyperspace(state, fleet));
assert.deepEqual(fleet.movement, saved);
console.log(
  "PASS real simulation player command, patrol preservation and jump cancellation",
);

const aiState = game.initialState(42);
const revealed = game.prepareEnemyAI(aiState, { revealOnly: true });
assert.equal(revealed.phase, "REVEALED");
assert.equal(game.prepareEnemyAI(aiState, { revealOnly: true }), revealed);
const ally = aiState.fleets.find(f => f.team === "ALLY");
const jumpTarget = { ix: 0, iy: 0, iz: 0 };
game.declareHyperspace(aiState, ally, jumpTarget, ally.tactics.policy);
assert(game.cancelHyperspace(aiState, ally));
game.declareHyperspace(aiState, ally, jumpTarget, ally.tactics.policy);
const committed = game.prepareEnemyAI(aiState);
assert.equal(aiState.aiPlanningSession.phase, "COMMITTED");
assert.equal(ally.jump.publicLocked, true);
assert(!committed.awaitResponse);
console.log("PASS enemy-first reveal, ally cancellation and single start commit");
