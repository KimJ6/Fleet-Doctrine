import assert from "node:assert/strict";
import * as T from "three";
import * as game from "./simulation.js";
import { createEffects } from "./effects.js";
globalThis.window = globalThis;
window.addEventListener = () => {};
const makeShip = (id, x, fleet) => ({
  id,
  fleetId: fleet,
  shipType: "LC01",
  alive: true,
  hp: 10,
  shield: 0,
  position: new T.Vector3(x, 0, 0),
  rotation: new T.Quaternion(),
  velocity: new T.Vector3(),
  collisionRadius: 1,
  colliderProfile: {
    hitBroadRadius: 1,
    boxes: [[-0.5, -0.5, -0.5, 0.5, 0.5, 0.5]],
  },
});
const owner = makeShip("owner", 0, "A"),
  target = makeShip("target", 5, "B"),
  view = new T.Group();
view.add(new T.Mesh(new T.BoxGeometry(2, 1, 1), new T.MeshBasicMaterial()));
const scene = new T.Scene();
scene.add(view);
const rigs = new Map([[target.id, { view, engines: [] }]]),
  camera = new T.PerspectiveCamera();
camera.position.set(0, 0, 20);
camera.updateMatrixWorld();
const shot = {
  ownerShipId: owner.id,
  muzzleId: "m",
  team: "ALLY",
  position: owner.position.clone(),
  direction: new T.Vector3(1, 0, 0),
  range: 10,
  radius: 0,
  damage: 10,
  weapon: { id: "gun", cooldown: 0 },
  visualType: "BOLT01",
};
const state = {
  phase: "RUNNING",
  fleets: [
    { id: "A", team: "ALLY", ships: [owner] },
    { id: "B", team: "ENEMY", ships: [target] },
  ],
  reserves: [],
  scores: { ALLY: 0, ENEMY: 0 },
  scoreTicks: 0,
  time: 0,
  shotEffects: [],
  fxRequests: [],
  rayEffects: [],
  attackEvents: [],
  nextAttackId: 1,
  combat: () => [shot],
};
const fx = createEffects({
  state,
  scene,
  rigs,
  CONFIG: { dt: 1 / 60 },
  getActiveCamera: () => camera,
});
game.combatTick(state, [owner, target], 1 / 60);
assert.equal(target.alive, false);
assert.equal(target.hp, 0);
assert.equal(fx.impactEffects.stats().deaths, 1);
assert.equal(state.fxRequests.length, 1, "lethal Bolt request is retained");
state.time = 0.1;
fx.updateVisualEffects();
assert.equal(fx.stats().restoredBeforeRender, 1, "late Bolt is restored");
assert(fx.stats().rendered >= 1, "late lethal Bolt renders");
const rayAttack = { weaponType: "RAY01", rayActivationId: "pool-ray", origin: new T.Vector3(0, 0, 4), impact: new T.Vector3(0, 0, 1), direction: new T.Vector3(0, 0, -1) };
fx.impactEffects.consume({ ship: owner, attacks: [{ attack: rayAttack, shieldAbsorbed: 1, hpDamage: 0 }] }, state.time);
const impactAttack = { ...rayAttack, weaponType: "BOLT01", rayActivationId: undefined };
for (let i = 0; i < 513; i++) fx.impactEffects.consume({ ship: owner, attacks: [{ attack: impactAttack, shieldAbsorbed: 0, hpDamage: 1 }] }, state.time);
assert.equal(fx.impactEffects.stats().impacts, 513);
assert.equal(fx.impactEffects.stats().expansions.impacts, 1);
assert.equal(fx.impactEffects.stats().rays, 1, "Ray session survives pool growth");
for (let i = 0; i < 256; i++) {
  const shieldShip = makeShip(`shield-${i}`, 0, "A");
  fx.impactEffects.consume({ ship: shieldShip, attacks: [{ attack: impactAttack, shieldAbsorbed: 1, hpDamage: 0 }] }, state.time);
}
assert.equal(fx.impactEffects.stats().expansions.shields, 1);
assert.equal(fx.impactEffects.stats().rays, 1, "Ray slot survives shield pool growth");
fx.impactEffects.update(0);
fx.impactEffects.syncShipView(target, view);
assert.equal(view.visible, true);
const meshes = scene.children.filter(
    (x) => x.isMesh && x.geometry.isInstancedBufferGeometry,
  ),
  death = meshes[2];
assert.equal(death.geometry.instanceCount, 1);
assert.match(death.material.fragmentShader, /age=u\*\.85/);
assert.equal(death.material.depthTest, true);
assert.equal(death.material.depthWrite, false);
assert(
  death.geometry.attributes.i_params.getZ(0) >= 1,
  "death uses conservative visual radius",
);
state.onCombatVisual({ ship: target, attacks: [], destroyedThisTick: true });
assert.equal(fx.impactEffects.stats().deaths, 1);
state.phase = "PREPARATION";
fx.updateVisualEffects(0.13, false);
fx.impactEffects.syncShipView(target, view);
assert.equal(view.visible, false);
assert.equal(fx.impactEffects.stats().deaths, 1);
fx.updateVisualEffects(0.73, false);
assert.equal(fx.impactEffects.stats().deaths, 0);
for (let i = 0; i < 129; i++)
  fx.impactEffects.consume({ ship: makeShip(`death-${i}`, 0, "B"), attacks: [], destroyedThisTick: true }, 1);
assert.equal(fx.impactEffects.stats().deaths, 129);
assert.equal(fx.impactEffects.stats().expansions.deaths, 1);
console.log(
  "PASS actual lethal damage, death hold, automatic tail and slot release",
);
