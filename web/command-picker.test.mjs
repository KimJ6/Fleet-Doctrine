import assert from "node:assert/strict";
import * as T from "three";
import { createCommandPicker } from "./command-picker.js";
const camera = new T.OrthographicCamera(-75, 75, 75, -75, 0.1, 1000),
  draft = {
    kind: "MOVE",
    phase: "PICK_Y",
    heightPlane: "YZ",
    ix: 7,
    iz: -9,
    target: null,
  },
  fleet = { displayName: "1", anchor: new T.Vector3() };
const grid = new T.Group();
grid.add(new T.Group(), new T.Group());
const marker = new T.Object3D(),
  column = new T.Object3D(),
  row = new T.Object3D(),
  guide = new T.Line(new T.BufferGeometry(), new T.LineBasicMaterial());
const nodes = new Map();
const $ = (id) => {
  if (!nodes.has(id)) nodes.set(id, { textContent: "", hidden: false });
  return nodes.get(id);
};
globalThis.document = { querySelectorAll: () => [] };
const bounds = {
    min: { x: -120, y: -50, z: -120 },
    max: { x: 120, y: 50, z: 120 },
  },
  spacing = 2,
  gridToWorld = (p) =>
    new T.Vector3(p.ix * spacing, p.iy * spacing, p.iz * spacing),
  worldToNearestGrid = (p) => ({
    ix: Math.round(p.x / spacing),
    iy: Math.round(p.y / spacing),
    iz: Math.round(p.z / spacing),
  }),
  insideBattlefield = (p) =>
    ["x", "y", "z"].every(
      (a) =>
        Number.isFinite(p[a]) && p[a] >= bounds.min[a] && p[a] <= bounds.max[a],
    );
const picker = createCommandPicker({
  viewportSize: () => ({ width: 800, height: 800 }),
  pickingCamera: camera,
  getDraft: () => draft,
  getSelected: () => fleet,
  pickGrid: grid,
  pickMarker: marker,
  pickGuide: guide,
  pickColumn: column,
  pickRow: row,
  $,
  COMMAND_GRID: { origin: { x: 0, y: 0, z: 0 }, spacing, displaySpacing: 8 },
  BATTLEFIELD: bounds,
  gridToWorld,
  worldToNearestGrid,
  insideBattlefield,
  renderer: {
    domElement: {
      getBoundingClientRect: () => ({
        left: 0,
        top: 0,
        right: 800,
        bottom: 800,
        width: 800,
        height: 800,
      }),
    },
  },
  pickNdc: new T.Vector2(),
  pickRay: new T.Raycaster(),
  pickPlane: new T.Plane(),
  pickWorld: new T.Vector3(),
});
picker.setPickingView();
const yz = picker.samplePick({ clientX: 400, clientY: 360 });
draft.heightPlane = "XY";
picker.setPickingView();
const xy = picker.samplePick({ clientX: 400, clientY: 360 });
assert.deepEqual(xy.point, yz.point);
assert.equal(xy.point.ix, 7);
assert.equal(xy.point.iz, -9);
assert.equal(picker.samplePick({ clientX: -1, clientY: 360 }), null);
console.log("PASS XY and YZ pick the same fixed XZ and height");
