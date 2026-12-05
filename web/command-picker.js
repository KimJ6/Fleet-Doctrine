import * as THREE from "three";
import { commandReason, playerTarget } from "./command-draft.js";
import { fleetLifecycle } from "./roster.js";

// Height selection uses the same world-space segments for display and picking.
export function createCommandPicker({
  state,
  camera,
  scene,
  renderer,
  getDraft,
  getSelected,
  isMenuOpen,
  referenceGrid,
  pickMarker,
  COMMAND_GRID,
  BATTLEFIELD,
  gridToWorld,
  worldToNearestGrid,
  insideBattlefield,
  pickRay,
  pickNdc,
  pickPlane,
  pickWorld,
}) {
  const step = COMMAND_GRID.displaySpacing,
    half = step / 2;
  const normal = new THREE.Vector3(),
    horizontal = new THREE.Vector3(),
    projected = [];
  const hoverWorld = new THREE.Vector3(),
    temp = new THREE.Vector3();
  const cells = [];
  for (let low = BATTLEFIELD.min.y; low < BATTLEFIELD.max.y; low += step) {
    const high = Math.min(BATTLEFIELD.max.y, low + step);
    const center = Math.min(BATTLEFIELD.max.y, low + half);
    cells.push({
      low,
      high,
      iy: worldToNearestGrid(new THREE.Vector3(0, center, 0)).iy,
    });
  }
  // One vertical axis with small neutral tick marks at cell boundaries.
  const stripGeo = new THREE.BufferGeometry();
  const vertices = [0, BATTLEFIELD.min.y, 0, 0, BATTLEFIELD.max.y, 0];
  for (const cell of cells) vertices.push(-1.2, cell.low, 0, 1.2, cell.low, 0);
  vertices.push(-1.2, BATTLEFIELD.max.y, 0, 1.2, BATTLEFIELD.max.y, 0);
  for (let i = 0; i <= cells.length; i++) projected.push(new THREE.Vector3());
  stripGeo.setAttribute(
    "position",
    new THREE.Float32BufferAttribute(vertices, 3),
  );
  const strip = new THREE.LineSegments(
    stripGeo,
    new THREE.LineBasicMaterial({
      color: 0x999999,
      transparent: true,
      opacity: 0.65,
      depthWrite: false,
    }),
  );
  const highlight = new THREE.Mesh(
    new THREE.CylinderGeometry(0.4, 0.4, step, 8),
    new THREE.MeshBasicMaterial({
      color: 0x71d8cc,
      depthTest: false,
      depthWrite: false,
    }),
  );
  highlight.renderOrder = 4;
  highlight.visible = false;
  strip.add(highlight);
  strip.visible = false;
  scene.add(strip);
  const guideGeo = new THREE.BufferGeometry();
  guideGeo.setAttribute(
    "position",
    new THREE.BufferAttribute(new Float32Array(6), 3),
  );
  const guide = new THREE.Line(
    guideGeo,
    new THREE.LineDashedMaterial({
      color: 0xb4b4b4,
      transparent: true,
      opacity: 0.5,
      dashSize: 2,
      gapSize: 1,
      depthWrite: false,
    }),
  );
  guide.visible = false;
  scene.add(guide);
  const markers = new Map();
  function markerFor(fleet) {
    let marker = markers.get(fleet.id);
    if (marker) return marker;
    marker = document.createElement("button");
    marker.type = "button";
    marker.style.cssText =
      "position:absolute;width:32px;height:32px;min-height:0;padding:0;border:0;background:transparent;transform:translate(-50%,-50%);z-index:2";
    const ring = document.createElement("span");
    ring.style.cssText =
      "display:flex;align-items:center;justify-content:center;width:22px;height:22px;margin:auto;border:1px solid #71d8cc;border-radius:50%;background:#163d3bcc;color:#e8f4ff;font-size:11px;line-height:1";
    marker.append(ring);
    marker.ring = ring;
    marker.hidden = true;
    renderer.domElement.parentElement.append(marker);
    markers.set(fleet.id, marker);
    return marker;
  }
  let pointer = null,
    hover = null,
    preview = null,
    cachedRect = null,
    guideKey = "";
  if (typeof ResizeObserver !== "undefined")
    new ResizeObserver(() => {
      cachedRect = null;
    }).observe(renderer.domElement);
  if (typeof window !== "undefined")
    window.addEventListener("resize", () => {
      cachedRect = null;
    });
  const rect = () =>
    (cachedRect ??= renderer.domElement.getBoundingClientRect());
  const cursor = { clientX: 0, clientY: 0 };
  function setPointer(e) {
    cursor.clientX = e.clientX;
    cursor.clientY = e.clientY;
    pointer = cursor;
  }
  function clearPointer() {
    pointer = null;
    hover = null;
  }
  function reason() {
    const f = getSelected();
    return commandReason(state, f, f?.id);
  }
  function center(v, axis) {
    const lo = BATTLEFIELD.min[axis],
      hi = BATTLEFIELD.max[axis];
    const i = Math.min(
      Math.ceil((hi - lo) / step) - 1,
      Math.max(0, Math.floor((v - lo) / step)),
    );
    return Math.min(hi, lo + (i + 0.5) * step);
  }
  function sampleXZ(e) {
    const f = getSelected(),
      r = rect();
    if (
      !f ||
      reason() ||
      !r.width ||
      !r.height ||
      e.clientX < r.left ||
      e.clientX > r.right ||
      e.clientY < r.top ||
      e.clientY > r.bottom
    )
      return null;
    pickNdc.set(
      ((e.clientX - r.left) / r.width) * 2 - 1,
      1 - ((e.clientY - r.top) / r.height) * 2,
    );
    camera.updateMatrixWorld();
    pickRay.setFromCamera(pickNdc, camera);
    pickPlane.setComponents(0, 1, 0, 0);
    if (
      Math.abs(pickRay.ray.direction.y) < 1e-6 ||
      !pickRay.ray.intersectPlane(pickPlane, pickWorld) ||
      !insideBattlefield(pickWorld)
    )
      return null;
    const snapped = worldToNearestGrid(
        temp.set(center(pickWorld.x, "x"), 0, center(pickWorld.z, "z")),
      ),
      target = playerTarget(f),
      iy = target?.iy ?? worldToNearestGrid(f.anchor).iy;
    const point = { ix: snapped.ix, iy, iz: snapped.iz };
    return insideBattlefield(gridToWorld(point))
      ? { point, world: gridToWorld(point) }
      : null;
  }
  function orient(d) {
    const x = COMMAND_GRID.origin.x + d.ix * COMMAND_GRID.spacing,
      z = COMMAND_GRID.origin.z + d.iz * COMMAND_GRID.spacing;
    normal.set(camera.position.x - x, 0, camera.position.z - z);
    if (normal.lengthSq() < 1e-8) normal.set(0, 0, 1);
    normal.normalize();
    horizontal.set(normal.z, 0, -normal.x);
    strip.position.set(x, 0, z);
    strip.rotation.y = Math.atan2(-horizontal.z, horizontal.x);
    const f = getSelected(),
      pos = guideGeo.attributes.position,
      key = [f.anchor.x, f.anchor.y, f.anchor.z, x, z].join(":");
    if (key !== guideKey) {
      guideKey = key;
      pos.setXYZ(0, f.anchor.x, f.anchor.y, f.anchor.z);
      pos.setXYZ(1, x, f.anchor.y, z);
      pos.needsUpdate = true;
      guide.computeLineDistances();
    }
    guide.visible = Math.hypot(f.anchor.x - x, f.anchor.z - z) > 1e-6;
  }
  // Each visible interval is selected solely by its projected screen Y range.
  const MIN_SEGMENT_PIXELS = 2;
  function sampleY(e) {
    const d = getDraft(),
      r = rect();
    if (
      !d ||
      !r.width ||
      !r.height ||
      e.clientX < r.left ||
      e.clientX > r.right ||
      e.clientY < r.top ||
      e.clientY > r.bottom
    )
      return null;
    orient(d);
    camera.updateMatrixWorld();
    const x = strip.position.x,
      z = strip.position.z;
    for (let i = 0; i < projected.length; i++) {
      const y = i < cells.length ? cells[i].low : BATTLEFIELD.max.y;
      const p = projected[i].set(x, y, z).project(camera);
      p.valid = Number.isFinite(p.y) && p.z > -1 && p.z < 1;
      p.screenY = r.top + ((1 - p.y) * r.height) / 2;
    }
    let match = null;
    for (let i = 0; i < cells.length; i++) {
      const a = projected[i],
        b = projected[i + 1];
      if (
        !a.valid ||
        !b.valid ||
        Math.abs(b.screenY - a.screenY) < MIN_SEGMENT_PIXELS
      )
        continue;
      const t = (e.clientY - a.screenY) / (b.screenY - a.screenY);
      if (t < 0 || (t >= 1 && !(i === cells.length - 1 && t === 1))) continue;
      if (match) return null;
      match = cells[i];
    }
    if (!match) return null;
    const point = { ix: d.ix, iy: match.iy, iz: d.iz },
      world = gridToWorld(point);
    return insideBattlefield(world) ? { point, world, cell: match } : null;
  }
  let lastKey = "";
  function update() {
    const f = getSelected(),
      d = getDraft(),
      invalid = reason();
    referenceGrid.visible = !d && !invalid && !isMenuOpen();
    if (d && (d.fleetId !== f?.id || invalid)) return "invalid";
    const target = f && playerTarget(f);
    const key = [
      f?.id,
      invalid,
      state.rosterVersion,
      f?.jump?.phase,
      f?.anchor?.x,
      f?.anchor?.y,
      f?.anchor?.z,
      target?.ix,
      target?.iy,
      target?.iz,
      ...state.fleets
        .filter((x) => x.team === "ALLY")
        .map((x) => {
          const p = playerTarget(x);
          return [x.id, x.displayName, p?.ix, p?.iy, p?.iz, x.jump?.phase].join(
            ",",
          );
        }),
      d?.ix,
      d?.iy,
      d?.iz,
      pointer?.clientX,
      pointer?.clientY,
      isMenuOpen(),
      renderer.domElement.clientWidth,
      renderer.domElement.clientHeight,
      ...camera.matrixWorld.elements,
      ...camera.projectionMatrix.elements,
    ].join(":");
    if (key === lastKey) return;
    lastKey = key;
    for (const fleet of state.fleets) {
      if (fleet.team !== "ALLY") continue;
      const point = playerTarget(fleet),
        current = markers.get(fleet.id);
      if (
        !point ||
        ["FORMING", "DESTROYED"].includes(fleetLifecycle(state, fleet)) ||
        (fleet.jump && !["FAILED", "COMPLETE"].includes(fleet.jump.phase))
      ) {
        if (current) current.hidden = true;
        continue;
      }
      const marker = markerFor(fleet),
        pos = gridToWorld(point).project(camera);
      const visible =
        pos.z > -1 && pos.z < 1 && Math.abs(pos.x) <= 1 && Math.abs(pos.y) <= 1;
      marker.hidden = !visible;
      marker.style.pointerEvents = !d && fleet === f ? "auto" : "none";
      marker.ring.textContent = String(fleet.displayName);
      marker.title = fleet.displayName + " 함대 목적지";
      marker.setAttribute("aria-label", marker.title);
      if (visible) {
        marker.style.left =
          (pos.x + 1) * 0.5 * renderer.domElement.clientWidth + "px";
        marker.style.top =
          (1 - pos.y) * 0.5 * renderer.domElement.clientHeight + "px";
      }
    }
    for (const [id, marker] of markers)
      if (!state.fleets.some((fleet) => fleet.id === id)) {
        marker.remove();
        markers.delete(id);
      }
    strip.visible = !!d;
    guide.visible = false;
    if (d) orient(d);
    hover =
      !isMenuOpen() && pointer
        ? d
          ? sampleY(pointer)
          : sampleXZ(pointer)
        : null;
    pickMarker.visible = !!hover && !d;
    highlight.visible = !!hover && !!d;
    preview = null;
    if (d) {
      const p = hover?.point ?? { ix: d.ix, iy: d.iy, iz: d.iz };
      preview = hoverWorld.copy(gridToWorld(p));
    }
    if (hover) {
      pickMarker.position.copy(hover.world);
      if (d) {
        highlight.position.y = (hover.cell.low + hover.cell.high) / 2;
      } else {
        pickMarker.rotation.set(-Math.PI / 2, 0, 0);
        pickMarker.scale.set(1, 1, 1);
        pickMarker.position.y = 0.03;
      }
    }
  }
  return {
    setPointer,
    clearPointer,
    sampleXZ,
    sampleY,
    update,
    getPreview: () => preview,
    hasXZHover: () => !getDraft() && !!hover,
    isSelectedMarker: (node) => {
      const marker = markers.get(getSelected()?.id);
      return !!marker && !marker.hidden && marker.contains(node);
    },
    hide: () => {
      strip.visible =
        guide.visible =
        pickMarker.visible =
        highlight.visible =
          false;
      hover = preview = null;
      lastKey = "";
    },
  };
}
