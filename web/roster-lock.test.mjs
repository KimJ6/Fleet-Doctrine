import assert from "node:assert/strict";
import { swapFleetShips, transferFleetShip, fleetLifecycle, fleetPlannedCount, canFollowFleet, nextFleetDisplayName, nextFleetInternalId, getRoster, removeEmptyFleet } from "./roster.js";
import { createEconomy } from "./economy.js";
import { hasFleetLabel } from "./tactical-guides.js";
const a = { id: "a", alive: true },
  b = { id: "b", alive: true },
  f = { id: "f", team: "ALLY", ships: [a, b], jump: { phase: "DECLARED" } },
  g = { id: "g", team: "ALLY", ships: [], emptyDraft: true },
  state = {
    phase: "PREPARATION",
    fleets: [f, g],
    reserves: [{ id: "r", team: "ALLY", status: "ASSIGNED", fleetId: "f" }],
  };
assert.equal(swapFleetShips(state, f, "a", "b"), false);
assert.equal(f.ships[0], a);
assert.equal(transferFleetShip(state, f, g, "a", {}).ok, false);
assert.equal(transferFleetShip(state, g, f, "a", {}).ok, false);
const economy = createEconomy({ ECONOMY_CONFIG: {} });
assert.equal(economy.assignReserve(state, "ALLY", "r", "g").ok, false);
assert.equal(state.reserves[0].fleetId, "f");
const result = economy.deployReserves(state, () => {
  throw Error("must not prepare locked fleet");
});
assert.equal(result.deployed, 0);
assert.equal(result.waiting, 1);
assert.equal(state.reserves[0].status, "ASSIGNED");
f.jump.phase = "COMPLETE";
assert.equal(swapFleetShips(state, f, "a", "b"), true);
assert.equal(f.ships[0], b);
console.log(
  "PASS jump roster lock for swap, transfer, assignment and deployment",
);

const draft = { id: "draft", team: "ALLY", emptyDraft: true, ships: [], stagedShips: [
  { id: "1", alive: true }, { id: "2", alive: true }, { id: "3", alive: true },
] };
const world = { fleets: [draft], reserves: [
  { id: "1", team: "ALLY", status: "ASSIGNED", fleetId: "draft" },
] };
assert.equal(fleetPlannedCount(world, draft), 3);
assert.equal(fleetLifecycle(world, draft), "FORMING");
world.phase = "PREPARATION";
assert.equal(hasFleetLabel(world, draft), false);
assert.equal(canFollowFleet(world, draft), false);
world.reserves.push({ id: "4", team: "ALLY", status: "ASSIGNED", fleetId: "draft" });
assert.equal(fleetLifecycle(world, draft), "READY");
assert.equal(hasFleetLabel(world, draft), true);
assert.equal(canFollowFleet(world, draft), true);
world.phase = "RUNNING";
assert.equal(hasFleetLabel(world, draft), false);
assert.equal(canFollowFleet(world, draft), false);
world.phase = "PREPARATION";
world.reserves.pop();
assert.equal(fleetLifecycle(world, draft), "FORMING");
assert.equal(hasFleetLabel(world, draft), false);
draft.emptyDraft = false;
draft.ships = [{ id: "live", alive: true, fieldActive: false }];
assert.equal(fleetLifecycle(world, draft), "ACTIVE");
assert.equal(hasFleetLabel(world, draft), false);
assert.equal(canFollowFleet(world, draft), true);
draft.ships[0].alive = false;
assert.equal(fleetLifecycle(world, draft), "DESTROYED");
assert.equal(hasFleetLabel(world, draft), false);
assert.equal(canFollowFleet(world, draft), false);
const numberState = { nextFleetId: 1, reserves: [], fleets: [
  { id: "ALLY-F1", team: "ALLY", displayName: "1", ships: [] },
  { id: "ALLY-F2", team: "ALLY", displayName: "2", ships: [] },
  { id: "ALLY-F3", team: "ALLY", displayName: "3", ships: [] },
  { id: "enemy", team: "ENEMY", displayName: "적 1", ships: [] },
] };
assert.equal(nextFleetDisplayName(numberState.fleets, "ALLY"), "4");
assert.equal(nextFleetDisplayName(numberState.fleets, "ENEMY"), "적 2");
assert.equal(nextFleetInternalId(numberState, "ALLY"), "ALLY-F4");
getRoster(numberState);
assert.equal(removeEmptyFleet(numberState, numberState.fleets[1]), true);
assert.equal(getRoster(numberState).fleetById.has("ALLY-F2"), false);
assert.equal(nextFleetDisplayName(numberState.fleets, "ALLY"), "2");
assert.equal(nextFleetInternalId(numberState, "ALLY"), "ALLY-F5");
const beforeAssignment = f.rosterRevision;
assert.equal(economy.assignReserve(state, "ALLY", "r", "g").ok, true);
assert.equal(f.rosterRevision, beforeAssignment + 1);
assert.equal(g.rosterRevision, 1);
console.log("PASS lifecycle, unique roster counts, ID and number reuse, assignment invalidation");
const makeFleet = (id, emptyDraft, ships) => ({ id, team: "ALLY", emptyDraft, ships,
  size: { copy() {} }, spacingLevels: {}, tactics: { policy: "COLUMN" } });
const transferredShip = { id: "purchased", alive: true, fleetId: "source" };
const source = makeFleet("source", false, [transferredShip]);
const destination = makeFleet("destination", true, []);
const deadFleet = makeFleet("dead", false, [{ id: "dead-ship", alive: false }]);
const transferWorld = { phase: "PREPARATION", fleets: [source, destination, deadFleet], reserves: [
  { id: "purchased", team: "ALLY", status: "ACTIVE", fleetId: "source" },
] };
const ops = { sizeForSpacing: () => ({}), validateSize: () => true };
assert.equal(transferFleetShip(transferWorld, source, deadFleet, "purchased", ops).ok, false);
assert.equal(transferFleetShip(transferWorld, source, destination, "purchased", ops).ok, true);
assert.equal(transferredShip.fleetId, "destination");
assert.equal(transferWorld.reserves[0].fleetId, "destination");
assert.equal(transferWorld.reserves[0].status, "ASSIGNED");
assert.equal(fleetPlannedCount(transferWorld, destination), 1);
assert.equal(economy.assignReserve(transferWorld, "ALLY", "purchased", null).ok, false);
console.log("PASS transfer ownership synchronization and destroyed fleet guard");
