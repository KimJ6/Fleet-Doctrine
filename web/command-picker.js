import { formatWorld } from "./status-ui.js";
import * as THREE from "three";
export function createCommandPicker({
  viewportSize,
  pickingCamera,
  getDraft,
  getSelected,
  pickGrid,
  pickMarker,
  pickGuide,
  pickColumn,
  pickRow,
  $,
  COMMAND_GRID,
  BATTLEFIELD,
  gridToWorld,
  worldToNearestGrid,
  insideBattlefield,
  renderer,
  pickNdc,
  pickRay,
  pickPlane,
  pickWorld,
}) {
  function resizePickingCamera() {
    const aspect = viewportSize().width / viewportSize().height;
    pickingCamera.left = -75 * aspect;
    pickingCamera.right = 75 * aspect;
    pickingCamera.top = 75;
    pickingCamera.bottom = -75;
    pickingCamera.updateProjectionMatrix();
  }
  function setPickingView() {
    const d = getDraft(),
      f = getSelected();
    if (!d) return;
    resizePickingCamera();
    const xy = d.heightPlane === "XY";
    $("pick-title").textContent =
      f.displayName +
      " 함대 · " +
      { MOVE: "목적지", DEFENSE: "방어 거점", JUMP: "도약 목적지" }[d.kind] +
      (d.phase === "PICK_XZ" ? " · ① 수평 위치" : " · ② 높이");
    $("pick-back").hidden = d.phase === "PICK_XZ";
    document.querySelectorAll("[data-pick-plane]").forEach((b) => {
      b.hidden = d.phase !== "PICK_Y";
      b.setAttribute(
        "aria-pressed",
        String(b.dataset.pickPlane === d.heightPlane),
      );
    });
    $("pick-info").textContent =
      d.phase === "PICK_XZ"
        ? "수평 위치를 클릭하세요. WASD·드래그로 이동합니다."
        : "고정된 열에서 높이를 클릭하세요.";
    if (d.phase === "PICK_XZ") {
      const c = d.xzCenter || f.anchor;
      pickingCamera.position.set(c.x, 300, c.z);
      pickingCamera.up.set(0, 0, -1);
      pickingCamera.lookAt(c.x, 0, c.z);
      pickGrid.children[0].visible = true;
      pickGrid.children[1].visible = false;
      pickGrid.position.set(0, 0, 0);
      pickGrid.rotation.set(0, 0, 0);
      pickMarker.rotation.set(-Math.PI / 2, 0, 0);
      pickGuide.visible = pickColumn.visible = pickRow.visible = false;
    } else {
      const x = COMMAND_GRID.origin.x + d.ix * COMMAND_GRID.spacing,
        z = COMMAND_GRID.origin.z + d.iz * COMMAND_GRID.spacing,
        y = d.heightY ?? (d.target ? gridToWorld(d.target).y : f.anchor.y);
      pickingCamera.position.set(x + (xy ? 0 : -300), y, z + (xy ? 300 : 0));
      pickingCamera.up.set(0, 1, 0);
      pickingCamera.lookAt(x, y, z);
      pickGrid.children[0].visible = false;
      pickGrid.children[1].visible = true;
      pickGrid.rotation.set(0, xy ? Math.PI / 2 : 0, 0);
      pickGrid.position.set(xy ? 0 : x, 0, xy ? z : 0);
      pickMarker.rotation.set(0, xy ? 0 : Math.PI / 2, 0);
      pickColumn.rotation.y = pickRow.rotation.y = xy ? 0 : Math.PI / 2;
      pickGuide.geometry.setFromPoints([
        new THREE.Vector3(x, BATTLEFIELD.min.y, z),
        new THREE.Vector3(x, BATTLEFIELD.max.y, z),
      ]);
      pickGuide.visible = true;
      pickColumn.position.set(
        x,
        (BATTLEFIELD.min.y + BATTLEFIELD.max.y) / 2,
        z,
      );
      pickColumn.visible = true;
      pickRow.visible = false;
    }
    pickMarker.visible = false;
    pickingCamera.updateMatrixWorld(true);
  }
  function samplePick(e) {
    const d = getDraft(),
      f = getSelected();
    if (!d) return null;
    const rect = renderer.domElement.getBoundingClientRect();
    if (
      rect.width <= 0 ||
      rect.height <= 0 ||
      e.clientX < rect.left ||
      e.clientX > rect.right ||
      e.clientY < rect.top ||
      e.clientY > rect.bottom
    )
      return null;
    pickNdc.set(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      (-(e.clientY - rect.top) / rect.height) * 2 + 1,
    );
    pickRay.setFromCamera(pickNdc, pickingCamera);
    const xy = d.heightPlane === "XY";
    if (d.phase === "PICK_XZ")
      pickPlane.setFromNormalAndCoplanarPoint(
        new THREE.Vector3(0, 1, 0),
        new THREE.Vector3(),
      );
    else if (xy)
      pickPlane.setFromNormalAndCoplanarPoint(
        new THREE.Vector3(0, 0, 1),
        new THREE.Vector3(
          0,
          0,
          COMMAND_GRID.origin.z + d.iz * COMMAND_GRID.spacing,
        ),
      );
    else
      pickPlane.setFromNormalAndCoplanarPoint(
        new THREE.Vector3(1, 0, 0),
        new THREE.Vector3(
          COMMAND_GRID.origin.x + d.ix * COMMAND_GRID.spacing,
          0,
          0,
        ),
      );
    if (
      !pickRay.ray.intersectPlane(pickPlane, pickWorld) ||
      !insideBattlefield(pickWorld)
    )
      return null;
    const center = (v, a) => {
      const min = BATTLEFIELD.min[a],
        max = BATTLEFIELD.max[a],
        i = Math.min(
          Math.ceil((max - min) / COMMAND_GRID.displaySpacing) - 1,
          Math.max(0, Math.floor((v - min) / COMMAND_GRID.displaySpacing)),
        );
      return Math.min(max, min + (i + 0.5) * COMMAND_GRID.displaySpacing);
    };
    const snapped = worldToNearestGrid(
        new THREE.Vector3(
          center(pickWorld.x, "x"),
          center(pickWorld.y, "y"),
          center(pickWorld.z, "z"),
        ),
      ),
      point =
        d.phase === "PICK_XZ"
          ? {
              ix: snapped.ix,
              iy: d.target?.iy ?? worldToNearestGrid(f.anchor).iy,
              iz: snapped.iz,
            }
          : { ix: d.ix, iy: snapped.iy, iz: d.iz },
      world = gridToWorld(point);
    return insideBattlefield(world) ? { point, world } : null;
  }
  function showPick(e) {
    const d = getDraft();
    if (!d) return;
    let sample;
    try {
      sample = samplePick(e);
    } catch {
      sample = null;
    }
    d.hover = sample;
    pickMarker.visible = !!sample;
    if (!sample) {
      pickRow.visible = false;
      return;
    }
    pickMarker.position.copy(sample.world);
    if (d.phase === "PICK_XZ") pickMarker.position.y = 0;
    else {
      pickRow.visible = true;
      pickRow.position.set(
        d.heightPlane === "XY" ? 0 : sample.world.x,
        sample.world.y,
        d.heightPlane === "XY" ? sample.world.z : 0,
      );
    }
    $("pick-info").textContent = formatWorld(sample.world);
  }
  return { resizePickingCamera, setPickingView, samplePick, showPick };
}
