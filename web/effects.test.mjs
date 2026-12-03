import assert from "node:assert/strict";
import * as T from "three";
import { createEffects } from "./effects.js";
globalThis.window = globalThis;
let handler;
window.addEventListener = (type, fn) => {
  if (type === "pagehide") handler = fn;
};
const audioEvents = [];
const scene = new T.Scene(),
  view = new T.Group(),
  node = new T.Object3D();
node.name = "engine";
view.add(node);
scene.add(view);
const ship = {
    id: "ship",
    alive: true,
    position: new T.Vector3(),
    rotation: new T.Quaternion(),
    velocity: new T.Vector3(0, 0, 5),
    forwardSpeed: 5,
  },
  state = {
    time: 0,
    fleets: [{ ships: [ship] }],
    fxRequests: [],
    rayEffects: [],
  },
  rigs = new Map([["ship", { view, engines: [node] }]]),
  camera = new T.PerspectiveCamera(),
  fx = createEffects({
    state,
    scene,
    rigs,
    CONFIG: { dt: 1 / 60 },
    getActiveCamera: () => camera,
    audio: { combat() {}, engine() {}, impact(item) { audioEvents.push(item); } },
  });
ship.colliderProfile = { hitBroadRadius: 1.2 };
const attack = {
  weaponType: "BOLT03",
  origin: new T.Vector3(0, 0, 4),
  impact: new T.Vector3(0, 0, 1),
  direction: new T.Vector3(0, 0, -1),
};
state.onCombatVisual({
  ship,
  attacks: [{ attack, shieldAbsorbed: 5, hpDamage: 2, shieldBroken: true }],
});
fx.updateVisualEffects();
assert.equal(fx.impactEffects.stats().shields, 1);
assert.equal(fx.impactEffects.stats().impacts, 1);
const meshes = scene.children.filter(
  (x) => x.isMesh && x.geometry.isInstancedBufferGeometry,
);
assert.equal(meshes.length, 3);
assert.equal(meshes[0].geometry.instanceCount, 1);
assert.equal(meshes[1].geometry.instanceCount, 1);
assert(Math.abs(meshes[0].geometry.attributes.i_shape.getX(0) - 1.2) < 1e-6);
assert(
  Math.abs(
    meshes[0].geometry.attributes.i_params.getZ(0) -
      T.MathUtils.degToRad(85),
  ) < 1e-6,
);
state.time = 1;
fx.updateVisualEffects();
assert.equal(fx.impactEffects.stats().shields, 0);
assert.equal(fx.impactEffects.stats().impacts, 0);
state.time = 0;
// Bolt damage is scheduled by attack ID and follows the moving target until arrival.
state.phase = "RUNNING";
const bolt = { ...attack, id: 7, weaponType: "BOLT01" };
state.fxRequests.push({
  id: 7,
  tickTime: 0,
  type: "BOLT01",
  team: "ALLY",
  origin: bolt.origin.clone(),
  impact: bolt.impact.clone(),
});
state.onCombatVisual({
  ship,
  attacks: [{ attack: bolt, shieldAbsorbed: 0, hpDamage: 2 }],
});
assert(Math.abs(state.fxRequests[0].flightDuration - 0.0375) < 1e-9);
fx.updateVisualEffects();
assert.equal(fx.impactEffects.stats().impacts, 0);
ship.position.x = 3;
state.time = 0.02;
fx.updateVisualEffects();
assert.equal(fx.impactEffects.stats().impacts, 0);
assert.equal(audioEvents.length, 0);
fx.updateVisualEffects(0.1);
assert.equal(audioEvents.length, 0, "paused simulation time does not advance impact audio");
state.phase = "PREPARATION";
fx.updateVisualEffects(0.02);
assert.equal(fx.impactEffects.stats().impacts, 1);
assert.equal(audioEvents.length, 1, "impact audio accompanies visual playback");
assert(Math.abs(meshes[1].geometry.attributes.i_center.getX(0) - 3) < 1e-6);
fx.updateVisualEffects();
assert.equal(fx.impactEffects.stats().impacts, 1);
fx.updateVisualEffects(0.2, false);
assert.equal(fx.impactEffects.stats().impacts, 0);
state.phase = "RUNNING";
state.time = 1;
// Repeated pulses retain a single contact slot and fade after the session ends.
const rayContact = {
  ...attack,
  weaponType: "RAY01",
  rayActivationId: "session",
  rayInterval: 0.2,
  ownerShipId: "source",
};
state.onCombatVisual({
  ship,
  attacks: [{ attack: rayContact, shieldAbsorbed: 2, hpDamage: 0 }],
});
state.rayEffects = [
  {
    id: "r",
    sessionId: "session",
    origin: rayContact.origin,
    position: rayContact.impact,
  },
];
fx.updateVisualEffects();
assert.equal(fx.impactEffects.stats().rays, 1);
state.time = 1.2;
state.onCombatVisual({
  ship,
  attacks: [{ attack: rayContact, shieldAbsorbed: 0, hpDamage: 2 }],
});
fx.updateVisualEffects();
assert.equal(fx.impactEffects.stats().shields, 0);
assert.equal(fx.impactEffects.stats().impacts, 1);
state.time = 1.3;
state.onCombatVisual({
  ship,
  attacks: [{ attack: rayContact, shieldAbsorbed: 0, hpDamage: 2 }],
});
fx.updateVisualEffects();
assert.equal(fx.impactEffects.stats().impacts, 1);
state.phase = "PREPARATION";
state.rayEffects = [];
fx.updateVisualEffects(0.11, false);
fx.updateVisualEffects(0.11, false);
assert.equal(fx.impactEffects.stats().rays, 0);
state.time = 0;
state.phase = "RUNNING";
ship.position.x = 0;
const far = {
  ...attack,
  id: 8,
  weaponType: "BOLT01",
  origin: new T.Vector3(0, 0, 13),
};
state.fxRequests.push({
  id: 8,
  tickTime: 0,
  type: "BOLT01",
  team: "ALLY",
  origin: far.origin.clone(),
  impact: far.impact.clone(),
});
state.onCombatVisual({
  ship,
  attacks: [{ attack: far, shieldAbsorbed: 0, hpDamage: 1 }],
});
assert(Math.abs(state.fxRequests[0].flightDuration - 0.15) < 1e-9);
ship.velocity.set(5, 0, 0);
ship.propulsionForward = 0;
fx.sampleEngineEffects();
fx.updateVisualEffects();
const trail = scene.children.find(
  (x) => x.type === "LineSegments" && x.material.uniforms?.trailColor,
);
assert.ok(trail);
assert.equal(
  trail.geometry.drawRange.count,
  0,
  "lateral motion does not trigger engine trail",
);
ship.propulsionForward = 5;
state.time = 0.1;
fx.sampleEngineEffects();
fx.updateVisualEffects();
assert(
  trail.geometry.drawRange.count > 0,
  "forward propulsion activates engine trail",
);
let disposed = 0;
trail.geometry.addEventListener("dispose", () => disposed++);
handler({ persisted: true });
assert.equal(disposed, 0);
assert.ok(scene.children.includes(trail));
const chargeWeapon = { muzzleChains: [{ rootScale: new T.Vector3(1, 1, 1), parts: [] }], combatState: { yaw: 0, pitch: 0 } };
state.rayPreparations = Array.from({ length: 129 }, () => ({ ship, weapon: chargeWeapon, muzzleIndex: 0, startTime: state.time, duration: 0.3, firedAt: null }));
fx.updateVisualEffects();
assert.equal(fx.stats().chargeActive, 129);
assert.equal(fx.stats().chargeCapacity, 256);
state.rayPreparations = [];
fx.updateVisualEffects();
assert.equal(fx.stats().chargeActive, 0);
ship.alive = false;
state.time = 2;
fx.sampleEngineEffects();
fx.updateVisualEffects();
assert.equal(disposed, 0);
assert.equal(trail.geometry.drawRange.count, 0);
state.rayEffects = [
  { id: "ray", origin: new T.Vector3(), position: new T.Vector3(0, 0, 1) },
];
fx.updateRays();
const ray = scene.children.find(
  (x) => x.isInstancedMesh && x.material.uniforms?.rim?.value?.getHex() === 0xffd87a && !x.material.uniforms?.uTime,
);
assert.ok(ray);
let rayDisposed = 0;
ray.geometry.addEventListener("dispose", () => rayDisposed++);
handler({ persisted: false });
assert.equal(disposed, 1);
assert.equal(rayDisposed, 1);
assert.ok(!scene.children.includes(ray));
console.log(
  "PASS effect trail lifetime, bfcache preservation and page cleanup",
);
