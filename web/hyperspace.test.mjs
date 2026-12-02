import assert from "node:assert/strict";
import * as THREE from "three";
import { createHyperspace } from "./hyperspace.js";
import * as game from "./simulation.js";

const vec = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const bounds = { min: vec(-1, -1, -1), max: vec(1, 1, 1) };
const jump = createHyperspace({
  THREE,
  COMMAND_GRID: { displaySpacing: 8 },
  MOVEMENT_BOUNDS: bounds,
  axes: ["x", "y", "z"],
  vec,
  gridToWorld: (p) => vec(p.ix, p.iy, p.iz),
  insideBattlefield: () => true,
  rawSlots: () => [],
  slots: () => [],
  facing: () => new THREE.Quaternion(),
  setCombatPolicy: (f, p) => {
    f.tactics.policy = p;
  },
  setDestination: () => {},
  resetLineOperation: () => {},
  invalidateRoster: (state) => {
    state.rosterDirty = true;
  },
});

const ship = {
  id: "s",
  alive: true,
  fieldActive: false,
  position: vec(),
  rotation: new THREE.Quaternion(),
  collisionRadius: 1.1,
};
const f = {
  id: "f",
  team: "ALLY",
  anchor: vec(),
  destination: vec(),
  destinationIndex: null,
  rotation: new THREE.Quaternion(),
  tactics: { policy: "COLUMN" },
  movement: { policy: "MOVE" },
  ships: [ship],
  jump: {
    phase: "RETURN_PENDING",
    turnId: 1,
    origin: vec(),
    destination: vec(),
    members: [{ id: "s", offset: vec(), rotation: new THREE.Quaternion() }],
  },
};
const state = {
  phase: "PREPARATION",
  turnId: 2,
  turnTick: 0,
  time: 30,
  fleets: [f],
  zones: { mapSeed: 42 },
};
jump.prepareJumpTurn(state);
assert.equal(f.jump.phase, "RETURN_WAIT");
assert.equal(f.jump.placement, null);
assert.equal(ship.fieldActive, false);
state.turnTick = 300;
jump.advanceFleetJumps(state);
assert.equal(f.jump.phase, "RETURN_PENDING");
assert.equal(f.jump.returnOnly, true);
assert.equal(ship.fieldActive, false);

f.jump = { phase: "DECLARED", publicLocked: true };
assert.equal(jump.cancelHyperspace(state, f), false);
f.jump.publicLocked = false;
assert.equal(jump.cancelHyperspace(state, f), true);
assert.equal(f.jump, null);

const world = game.initialState(42),
  fleet = world.fleets[0];
game.declareHyperspace(world, fleet, { ix: 40, iy: 0, iz: 40 }, "COLUMN");
game.start(world);
assert.equal(fleet.jump.phase, "CHARGING");
assert.equal(world.turnId, 1);
world.phase = "PREPARATION";
world.remaining = 20;
game.start(world);
assert.equal(world.turnId, 1);
assert.equal(fleet.jump.phase, "CHARGING");
console.log(
  "PASS blocked return remains pending, public lock and pause resume preserve turn",
);
