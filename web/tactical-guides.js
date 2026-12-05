import * as THREE from "three";
import { getRoster, fleetLifecycle, isFieldParticipant } from "./roster.js";
import { fleetActivity, fleetOrderSummary } from "./status-ui.js";
export function hasFleetLabel(state, fleet) {
  return fleet.ships.some(isFieldParticipant) ||
    (fleet.team === "ALLY" && state.phase === "PREPARATION" && fleetLifecycle(state, fleet) === "READY");
}
export function createTacticalGuides({
  state,
  scene,
  viewport,
  $,
  tacticLabels,
  isEditing,
  getPreview,
  hasXZHover,
  getSelected,
  getCamera,
  getChosenShip,
  getHoveredFleet,
  onFleetLabel,
  onFleetLabelHover,
  gridToWorld,
}) {
  const guideBuffer = (color, capacity) => {
    const geo = new THREE.BufferGeometry(),
      array = new Float32Array(capacity * 6);
    geo.setAttribute(
      "position",
      new THREE.BufferAttribute(array, 3).setUsage(THREE.DynamicDrawUsage),
    );
    const lines = new THREE.LineSegments(
      geo,
      new THREE.LineBasicMaterial({
        color,
        transparent: true,
        opacity: 0.7,
        depthTest: false,
      }),
    );
    lines.frustumCulled = false;
    scene.add(lines);
    return { geo, array, lines };
  };
  const brackets = guideBuffer(0xb7c7d5, 1024),
    selectedBrackets = guideBuffer(0x91cce8, 64),
    moveLines = guideBuffer(0x51b7a2, 4096),
    targetLines = guideBuffer(0xdba85e, 4096);
  moveLines.lines.material.depthTest = true;
  targetLines.lines.material.depthTest = true;
  let guideTargets = new Map(),
    guideShips = new Map(),
    guideAt = -Infinity;
  const guideFrom = new THREE.Vector3(),
    guideTo = new THREE.Vector3(),
    guideDelta = new THREE.Vector3();
  const coneDirection = new THREE.Vector3(),
    coneSide = new THREE.Vector3(),
    coneUp = new THREE.Vector3(),
    coneBase = new THREE.Vector3(),
    conePoint = new THREE.Vector3(),
    conePrevious = new THREE.Vector3(),
    coneFirst = new THREE.Vector3(),
    coneAxis = new THREE.Vector3();
  function addArrow(add, origin, goal, maxSize) {
    coneDirection.subVectors(goal, origin);
    const distance = coneDirection.length();
    if (distance <= 0.5) return;
    coneDirection.multiplyScalar(1 / distance);
    coneAxis.set(
      0,
      Math.abs(coneDirection.y) < 0.9 ? 1 : 0,
      Math.abs(coneDirection.y) < 0.9 ? 0 : 1,
    );
    coneSide.crossVectors(coneDirection, coneAxis).normalize();
    coneUp.crossVectors(coneDirection, coneSide).normalize();
    const size = Math.min(maxSize, distance * 0.2),
      radius = size * 0.45;
    coneBase.copy(goal).addScaledVector(coneDirection, -size);
    add(moveLines, origin, goal);
    for (let i = 0; i < 8; i++) {
      const angle = (i * Math.PI) / 4;
      conePoint
        .copy(coneBase)
        .addScaledVector(coneSide, Math.cos(angle) * radius)
        .addScaledVector(coneUp, Math.sin(angle) * radius);
      add(moveLines, goal, conePoint);
      if (i) add(moveLines, conePrevious, conePoint);
      else coneFirst.copy(conePoint);
      conePrevious.copy(conePoint);
    }
    add(moveLines, conePrevious, coneFirst);
  }
  function updateShipGuides() {
    const draft = isEditing(),
      selected = getSelected(),
      activeCamera = getCamera(),
      chosenShip = getChosenShip();
    for (const b of [brackets, selectedBrackets, moveLines, targetLines])
      b.count = 0;
    const now = performance.now(),
      showTargets = $("show-targets").checked,
      showShipBrackets = $("show-ship-brackets").checked;
    if (showTargets && now - guideAt >= 200) {
      guideAt = now;
      guideShips = getRoster(state).liveShipById;
      guideTargets = new Map();
      for (const ship of selected?.ships ?? []) {
        const counts = new Map();
        for (const w of ship.weapons ?? [])
          if (w.targetId && guideShips.get(w.targetId)?.alive)
            counts.set(w.targetId, (counts.get(w.targetId) || 0) + 1);
        guideTargets.set(
          ship.id,
          [...counts]
            .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
            .map((x) => x[0]),
        );
      }
    }
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(
        activeCamera.quaternion,
      ),
      up = new THREE.Vector3(0, 1, 0).applyQuaternion(activeCamera.quaternion);
    const add = (b, a, c) => {
      if ((b.count + 1) * 6 > b.array.length) return;
      const k = b.count++ * 6;
      b.array[k] = a.x;
      b.array[k + 1] = a.y;
      b.array[k + 2] = a.z;
      b.array[k + 3] = c.x;
      b.array[k + 4] = c.y;
      b.array[k + 5] = c.z;
    };
    if (state.phase === "PREPARATION") {
      for (const fleet of state.fleets) {
        if (
          fleet.team !== "ALLY" ||
          (fleet.emptyDraft && fleetLifecycle(state, fleet) !== "READY") ||
          (!fleet.emptyDraft && !fleet.ships.some(
            (ship) => ship.alive && ship.fieldActive !== false,
          )) ||
          (fleet.jump && !["FAILED", "COMPLETE"].includes(fleet.jump.phase))
        )
          continue;
        const movement = fleet.movement,
          point =
            movement.policy === "PATROL"
              ? movement.patrolPoints?.[movement.activeIndex ?? 0]
              : movement.movePoint;
        const preview = fleet === selected ? getPreview() : null;
        if (preview) addArrow(add, fleet.anchor, preview, 3);
        else if (point && $("show-movement").checked && !(fleet === selected && hasXZHover())) addArrow(add, fleet.anchor, gridToWorld(point), 3);
      }
    }
    for (const ship of selected?.ships ?? []) {
      if (!ship.alive || ship.fieldActive === false) continue;
      const center = ship.position,
        r = Math.max(1.5, (ship.collisionRadius ?? 1.1) * 1.4),
        box = chosenShip === ship.id ? selectedBrackets : brackets;
      if (showShipBrackets)
        for (const x of [-1, 1])
          for (const y of [-1, 1]) {
            const p = center
              .clone()
              .addScaledVector(right, x * r)
              .addScaledVector(up, y * r);
            add(box, p, p.clone().addScaledVector(right, -x * r * 0.35));
            add(box, p, p.clone().addScaledVector(up, -y * r * 0.35));
          }
      if (
        $("show-movement").checked &&
        state.phase === "RUNNING" &&
        ship.displayMoveMode === "MOVE" &&
        ship.displayMoveTarget?.distanceToSquared(center) > 0.25
      )
        addArrow(add, center, ship.displayMoveTarget, 1);
      if (showTargets) {
        const ids = guideTargets.get(ship.id) ?? [];
        for (const id of chosenShip === ship.id ? ids : ids.slice(0, 1)) {
          const target = guideShips.get(id);
          if (!target?.alive) continue;
          guideDelta.subVectors(target.position, center);
          const segments = Math.max(
            4,
            Math.min(48, Math.ceil(guideDelta.length() / 2) * 2),
          );
          for (let i = 0; i < segments; i += 2) {
            guideFrom.copy(center).addScaledVector(guideDelta, i / segments);
            guideTo
              .copy(center)
              .addScaledVector(guideDelta, (i + 1) / segments);
            add(targetLines, guideFrom, guideTo);
          }
        }
      }
    }
    for (const b of [brackets, selectedBrackets, moveLines, targetLines]) {
      b.geo.setDrawRange(0, b.count * 2);
      b.geo.attributes.position.needsUpdate = true;
      b.lines.visible = true;
    }
  }
  const fleetLabels = new Map();
  let labelTextAt = -Infinity;
  function updateFleetLabels() {
    const draft = isEditing(),
      activeCamera = getCamera(),
      now = performance.now(),
      updateText = now - labelTextAt >= 200;
    if (updateText) labelTextAt = now;
    if (!$("show-formations").checked) {
      for (const el of fleetLabels.values()) el.hidden = true;
      return;
    }
    for (const f of state.fleets) {
      let el = fleetLabels.get(f.id);
      if (!el) {
        el = document.createElement("button");
        el.type = "button";
        el.dataset.fleetId = f.id;
        el.style.cssText =
          "position:absolute;pointer-events:auto;color:#a8d8dc;background:#101e2dbb;font:11px system-ui;padding:2px 4px;border:1px solid transparent;min-height:26px;border-radius:3px;text-align:left;z-index:2";
        el.addEventListener("pointerdown", (event) => {
          if (event.button === 0) event.stopPropagation();
        });
        el.addEventListener("click", (event) => {
          event.stopPropagation();
          if (event.detail < 2) onFleetLabel(f.id, false);
        });
        el.addEventListener("dblclick", (event) => {
          event.stopPropagation();
          onFleetLabel(f.id, true);
        });
        el.addEventListener("pointerenter", () => onFleetLabelHover(f.id));
        el.addEventListener("pointerleave", () => onFleetLabelHover(null));
        viewport.append(el);
        fleetLabels.set(f.id, el);
      }
      const p = f.anchor.clone().project(activeCamera);
      if (updateText || !el.textContent) {
        const stateLabel = fleetActivity(f, state);
        el.textContent =
          f.displayName +
          " · " +
          tacticLabels[f.tactics.policy] +
          " / " +
          stateLabel +
          (state.phase === "PREPARATION" && f.team === "ALLY"
            ? " · " + fleetOrderSummary(f, gridToWorld)
            : "");
        el.style.color = f.team === "ALLY" ? "#a8d8dc" : "#f09f9b";
      }
      el.hidden =
        !$("show-formations").checked ||
        !hasFleetLabel(state, f) ||
        p.z < -1 ||
        p.z > 1 ||
        Math.abs(p.x) > 1 ||
        Math.abs(p.y) > 1;
      el.style.pointerEvents = draft ? "none" : "auto";
      el.style.left = (p.x * 0.5 + 0.5) * viewport.clientWidth + "px";
      el.style.top = (-p.y * 0.5 + 0.5) * viewport.clientHeight - 18 + "px";
      el.style.borderColor = getHoveredFleet() === f.id ? "#71d8cc" : "transparent";
    }
    for (const [id, el] of fleetLabels)
      if (!state.fleets.some((f) => f.id === id)) {
        el.remove();
        fleetLabels.delete(id);
      }
  }

  return {
    updateShipGuides,
    updateFleetLabels,
    invalidate() {
      guideAt = -Infinity;
    },
  };
}
