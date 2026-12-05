import assert from "node:assert/strict";
import * as T from "three";
import { createCommandPicker } from "./command-picker.js";
const bounds = {
  min: { x: -120, y: -52, z: -120 },
  max: { x: 120, y: 52, z: 120 },
};
const gridToWorld = (p) => new T.Vector3(p.ix * 2, p.iy * 2, p.iz * 2);
const worldToNearestGrid = (p) => ({
  ix: Math.round(p.x / 2),
  iy: Math.round(p.y / 2),
  iz: Math.round(p.z / 2),
});
const insideBattlefield = (p) =>
  ["x", "y", "z"].every(
    (a) =>
      Number.isFinite(p[a]) && p[a] >= bounds.min[a] && p[a] <= bounds.max[a],
  );
const fleet = {
  id: "f",
  team: "ALLY",
  ships: [{ alive: true }],
  anchor: new T.Vector3(),
  movement: { policy: "MOVE", movePoint: null, patrolPoints: [] },
};
const state = { phase: "PREPARATION", fleets: [fleet], reserves: [] };
const camera = new T.PerspectiveCamera(50, 1, 0.1, 1000);
let draft = null;
let selected = fleet, menuOpen = false;
const referenceGrid = new T.Object3D();
const rect = {
  left: 0,
  top: 0,
  right: 800,
  bottom: 800,
  width: 800,
  height: 800,
};
globalThis.document = {
  createElement: () => ({
    style: {},
    setAttribute() {},
    append() {},
    hidden: false,
  }),
};
const renderer = {
  domElement: {
    clientWidth: 800,
    clientHeight: 800,
    getBoundingClientRect: () => rect,
    parentElement: { append() {} },
  },
};
const picker = createCommandPicker({
  state,
  camera,
  scene: new T.Scene(),
  renderer,
  getDraft: () => draft,
  getSelected: () => selected,
  isMenuOpen: () => menuOpen,
  referenceGrid,
  pickMarker: new T.Object3D(),
  COMMAND_GRID: { origin: { x: 0, y: 0, z: 0 }, spacing: 2, displaySpacing: 8 },
  BATTLEFIELD: bounds,
  gridToWorld,
  worldToNearestGrid,
  insideBattlefield,
  pickRay: new T.Raycaster(),
  pickNdc: new T.Vector2(),
  pickPlane: new T.Plane(),
  pickWorld: new T.Vector3(),
});
const screen = (point) => {
  const p = point.clone().project(camera);
  return { clientX: (p.x + 1) * 400, clientY: (1 - p.y) * 400 };
};
camera.position.set(0, 100, 100);
camera.lookAt(0, 0, 0);
camera.updateMatrixWorld();
selected = null;
picker.update();
assert.equal(referenceGrid.visible, false);
selected = fleet;
picker.setPointer(screen(new T.Vector3(10, 0, -10)));
picker.update();
assert.equal(referenceGrid.visible, true);
assert.equal(picker.hasXZHover(), true);
menuOpen = true;
picker.update();
assert.equal(referenceGrid.visible, false);
assert.equal(picker.hasXZHover(), false);
menuOpen = false;
state.phase = "RUNNING";
picker.update();
assert.equal(referenceGrid.visible, false);
state.phase = "PREPARATION";
const xz = picker.sampleXZ(screen(new T.Vector3(10, 0, -10)));
assert.deepEqual(xz.point, { ix: 6, iy: 0, iz: -6 });
assert.equal(picker.sampleXZ({ clientX: -1, clientY: 10 }), null);
draft = { fleetId: "f", ix: 7, iy: 0, iz: -9 };
picker.update();
assert.equal(referenceGrid.visible, false);
assert.equal(picker.hasXZHover(), false);
for (const position of [
  new T.Vector3(14, 20, 100),
  new T.Vector3(-100, 20, -18),
]) {
  camera.position.copy(position);
  camera.lookAt(14, 0, -18);
  camera.updateMatrixWorld();
  const y = picker.sampleY(screen(new T.Vector3(14, 0, -18)));
  assert.deepEqual(y.point, { ix: 7, iy: 0, iz: -9 });
}
// Horizontal position is irrelevant inside the viewport; all 13 centers are selectable.
camera.position.set(14, 0, 300);
camera.lookAt(14, 0, -18);
camera.updateMatrixWorld();
for (let height = -48; height <= 48; height += 8) {
  const y = screen(new T.Vector3(14, height, -18)).clientY;
  for (const x of [1, 400, 799])
    assert.deepEqual(picker.sampleY({ clientX: x, clientY: y }).point, {
      ix: 7,
      iy: height / 2,
      iz: -9,
    });
}
assert.equal(picker.sampleY({ clientX: -1, clientY: 400 }), null);
assert.equal(picker.sampleY({ clientX: 400, clientY: -1 }), null);
camera.position.set(14, 150, -18);
camera.up.set(0, 0, -1);
camera.lookAt(14, 0, -18);
camera.updateMatrixWorld();
assert.equal(picker.sampleY(screen(new T.Vector3(14, 2, -18))), null);
console.log(
  "PASS centered height cells, screen Y selection and ambiguous camera rejection",
);
