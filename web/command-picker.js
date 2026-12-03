import * as THREE from "three";
import { commandReason, playerTarget } from "./command-draft.js";

// The displayed height cells and their hit regions share the same world geometry.
export function createCommandPicker({
  state,
  camera,
  scene,
  renderer,
  getDraft,
  getSelected,
  isMenuOpen,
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
    projected = Array.from({ length: 4 }, () => new THREE.Vector3());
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
  const stripGeo = new THREE.BufferGeometry();
  const vertices = [];
  for (const cell of cells)
    vertices.push(-half, cell.low, 0, half, cell.low, 0);
  vertices.push(
    -half,
    BATTLEFIELD.max.y,
    0,
    half,
    BATTLEFIELD.max.y,
    0,
    -half,
    BATTLEFIELD.min.y,
    0,
    -half,
    BATTLEFIELD.max.y,
    0,
    half,
    BATTLEFIELD.min.y,
    0,
    half,
    BATTLEFIELD.max.y,
    0,
  );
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
    let marker=markers.get(fleet.id);
    if(marker)return marker;
    marker=document.createElement("button"); marker.type="button";
    marker.style.cssText="position:absolute;width:32px;height:32px;min-height:0;padding:0;border:0;background:transparent;transform:translate(-50%,-50%);z-index:2";
    const ring=document.createElement("span");
    ring.style.cssText="display:flex;align-items:center;justify-content:center;width:22px;height:22px;margin:auto;border:1px solid #71d8cc;border-radius:50%;background:#163d3bcc;color:#e8f4ff;font-size:11px;line-height:1";
    marker.append(ring); marker.ring=ring; marker.hidden=true;
    renderer.domElement.parentElement.append(marker);markers.set(fleet.id,marker);return marker;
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
  function sampleY(e) {
    const d = getDraft(),
      r = rect();
    if (!d || !r.width || !r.height) return null;
    orient(d);
    camera.updateMatrixWorld();
    const mx = ((e.clientX - r.left) / r.width) * 2 - 1,
      my = 1 - ((e.clientY - r.top) / r.height) * 2;
    let match = null;
    for (const cell of cells) {
      const x = strip.position.x,
        z = strip.position.z;
      const pts = [
        [-half, cell.low],
        [half, cell.low],
        [half, cell.high],
        [-half, cell.high],
      ];
      let valid = true;
      for (let i = 0; i < 4; i++) {
        projected[i]
          .set(
            x + horizontal.x * pts[i][0],
            pts[i][1],
            z + horizontal.z * pts[i][0],
          )
          .project(camera);
        if (
          !Number.isFinite(projected[i].x) ||
          projected[i].z <= -1 ||
          projected[i].z >= 1
        )
          valid = false;
      }
      if (!valid) continue;
      let sign = 0,
        area = 0,
        inside = true;
      for (let i = 0; i < 4; i++) {
        const a = projected[i],
          b = projected[(i + 1) % 4],
          cross = (b.x - a.x) * (my - a.y) - (b.y - a.y) * (mx - a.x);
        area += a.x * b.y - b.x * a.y;
        if (Math.abs(cross) > 1e-10) {
          const v = Math.sign(cross);
          if (sign && sign !== v) inside = false;
          sign = v;
        }
      }
      if ((Math.abs(area) * r.width * r.height) / 8 < 4 || !inside) continue;
      if (!match) match = cell;
    }
    if (!match) return null;
    const point = { ix: d.ix, iy: match.iy, iz: d.iz },
      world = gridToWorld(point);
    return insideBattlefield(world) ? { point, world, cell: match } : null;
  }
  let lastKey = "";
  function update() {
    const f = getSelected(), d = getDraft(), invalid = reason();
    if (d && (d.fleetId !== f?.id || invalid)) return "invalid";
    const target = f && playerTarget(f);
    const key = [f?.id, invalid, f?.jump?.phase, f?.anchor?.x, f?.anchor?.y, f?.anchor?.z,
      target?.ix, target?.iy, target?.iz, ...state.fleets.filter(x=>x.team==="ALLY").map(x=>{const p=playerTarget(x);return [x.id,x.displayName,p?.ix,p?.iy,p?.iz,x.jump?.phase].join(",")}), d?.ix, d?.iy, d?.iz,
      pointer?.clientX, pointer?.clientY, isMenuOpen(), renderer.domElement.clientWidth,
      renderer.domElement.clientHeight, ...camera.matrixWorld.elements, ...camera.projectionMatrix.elements].join(":");
    if (key === lastKey) return;
    lastKey = key;
    for (const fleet of state.fleets) {
      if(fleet.team!=="ALLY")continue;
      const point=playerTarget(fleet), current=markers.get(fleet.id);
      if(!point || (fleet.jump && !["FAILED","COMPLETE"].includes(fleet.jump.phase))) { if(current)current.hidden=true; continue; }
      const marker=markerFor(fleet), pos=gridToWorld(point).project(camera);
      const visible=pos.z>-1 && pos.z<1 && Math.abs(pos.x)<=1 && Math.abs(pos.y)<=1;
      marker.hidden=!visible;
      marker.style.pointerEvents=!d && fleet===f ? "auto" : "none";
      marker.ring.textContent=String(fleet.displayName);
      marker.title=fleet.displayName+" 함대 목적지";
      marker.setAttribute("aria-label", marker.title);
      if(visible){marker.style.left=((pos.x+1)*.5*renderer.domElement.clientWidth)+"px"; marker.style.top=((1-pos.y)*.5*renderer.domElement.clientHeight)+"px";}
    }
    for(const [id, marker] of markers) if(!state.fleets.some(fleet=>fleet.id===id)){marker.remove();markers.delete(id);}
    strip.visible = !!d;
    guide.visible = false;
    if (d) orient(d);
    hover =
      !isMenuOpen() && pointer
        ? d
          ? sampleY(pointer)
          : sampleXZ(pointer)
        : null;
    pickMarker.visible = !!hover;
    preview = null;
    if (d) {
      const p = hover?.point ?? { ix: d.ix, iy: d.iy, iz: d.iz };
      preview = hoverWorld.copy(gridToWorld(p));
    } else if (hover) preview = hoverWorld.copy(hover.world);
    if (hover) {
      pickMarker.position.copy(hover.world);
      if (d) {
        pickMarker.rotation.set(0, strip.rotation.y, 0);
        pickMarker.scale.set(1, (hover.cell.high - hover.cell.low) / step, 1);
        pickMarker.position.y = (hover.cell.low + hover.cell.high) / 2;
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
    isSelectedMarker: (node) => {const marker=markers.get(getSelected()?.id);return !!marker && !marker.hidden && marker.contains(node);},
    hide: () => {
      strip.visible = guide.visible = pickMarker.visible = false;
      hover = preview = null;
      lastKey = "";
    },
  };
}
