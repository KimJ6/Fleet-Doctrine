import assert from "node:assert/strict";
import * as THREE from "three";
import { createHyperspace } from "./hyperspace.js";
import { hasPublicJumpDestination } from "./status-ui.js";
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
assert.equal(hasPublicJumpDestination(fleet), false);
fleet.jump.publicLocked = true;
assert.equal(hasPublicJumpDestination(fleet), true);
game.start(world);
assert.equal(fleet.jump.phase, "CHARGING");
assert.equal(hasPublicJumpDestination(fleet), true);
assert.equal(world.turnId, 1);
world.phase = "PREPARATION";
world.remaining = 20;
game.start(world);
assert.equal(world.turnId, 1);
assert.equal(fleet.jump.phase, "CHARGING");
assert.equal(hasPublicJumpDestination(fleet), true);
console.log(
  "PASS blocked return remains pending, public lock and pause resume preserve turn",
);

// A later planning session must not hide an earlier, still active public jump.
const publicFleet = { team: "ENEMY", jump: { phase: "DECLARED", destination: vec(10, 0, 10), turnId: 1 } };
assert.equal(hasPublicJumpDestination(publicFleet), false);
publicFleet.jump.publicLocked = true;
for (const phase of ["DECLARED", "CHARGING", "DEPARTURE_PENDING", "IN_TRANSIT", "ARRIVAL_PENDING", "ARRIVING", "ACTIVATION_PENDING"]) {
  publicFleet.jump.phase = phase;
  assert.equal(hasPublicJumpDestination(publicFleet), true, phase);
}
const nextFleet = { team: "ALLY", jump: { phase: "DECLARED", destination: vec(20, 0, 20), turnId: 2, publicLocked: true } };
assert.equal([publicFleet, nextFleet].filter(hasPublicJumpDestination).length, 2);
publicFleet.jump.returnOnly = true;
assert.equal(hasPublicJumpDestination(publicFleet), false);
publicFleet.jump.returnOnly = false;
publicFleet.jump.result = "RETURNED";
assert.equal(hasPublicJumpDestination(publicFleet), false);
delete publicFleet.jump.result;
for (const phase of ["FAILED", "COMPLETE", "RETURN_PENDING", "RETURN_WAIT"]) {
  publicFleet.jump.phase = phase;
  assert.equal(hasPublicJumpDestination(publicFleet), false, phase);
}
assert.equal(hasPublicJumpDestination(nextFleet), true);
console.log("PASS public jump visibility through arrival and terminal states");
