import assert from "node:assert/strict";
import { Vector3 } from "three";
import {
  sphereInsideBounds,
  sphereOutsideBounds,
  spheresOverlap,
  spheresSeparated,
} from "./placement.js";
import {
  isFieldParticipant,
  canContributeOrRepair,
  isFleetJumpLocked,
} from "./roster.js";

const axes = ["x", "y", "z"],
  bounds = { min: { x: -5, y: -5, z: -5 }, max: { x: 5, y: 5, z: 5 } },
  origin = new Vector3(),
  edge = new Vector3(4, 0, 0);
assert(sphereInsideBounds(edge, 1, bounds, axes));
assert(!sphereOutsideBounds(edge, 1, bounds, axes));
assert(sphereOutsideBounds(new Vector3(4.01, 0, 0), 1, bounds, axes));
const tangent = new Vector3(2, 0, 0),
  near = new Vector3(2 - 1e-10, 0, 0);
assert(spheresSeparated(origin, 1, tangent, 1));
assert(!spheresOverlap(origin, 1, tangent, 1));
assert(spheresOverlap(origin, 1, near, 1));
assert(!spheresOverlap(origin, 1, near, 1, 1e-8));
for (const ship of [
  { alive: true },
  { alive: true, fieldActive: true },
  { alive: true, fieldActive: true, jumpState: "CHARGING" },
])
  assert(isFieldParticipant(ship));
assert(!isFieldParticipant({ alive: true, fieldActive: false }));
assert(!isFieldParticipant({ alive: false }));
assert(!canContributeOrRepair({ alive: true, jumpState: "CHARGING" }));
assert(canContributeOrRepair({ alive: true }));
for (const phase of ["DECLARED", "CHARGING", "IN_TRANSIT", "ARRIVING"])
  assert(isFleetJumpLocked({ jump: { phase } }));
for (const phase of ["FAILED", "COMPLETE"])
  assert(!isFleetJumpLocked({ jump: { phase } }));
assert(!isFleetJumpLocked({}));
console.log(
  "PASS placement boundaries, overlap tolerances, participation and jump locks",
);
