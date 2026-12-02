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
run({ type: "DEFENSE", point: { ix: 2, iy: 2, iz: 2 } });
assert.deepEqual(fleet.movement.movePoint, target);
const saved = structuredClone(fleet.movement);
run({ type: "JUMP", point: { ix: 10, iy: 0, iz: 10 }, policy: "LINE" });
assert.deepEqual(fleet.movement, saved);
assert.equal(fleet.jump.phase, "DECLARED");
assert.throws(() => run({ type: "TACTIC", policy: "COLUMN" }));
assert(game.cancelHyperspace(state, fleet));
assert.deepEqual(fleet.movement, saved);
console.log(
  "PASS real simulation player command, patrol preservation and jump cancellation",
);
