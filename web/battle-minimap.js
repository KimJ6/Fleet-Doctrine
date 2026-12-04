import { zoneColors, zoneFactionColor, hasPublicJumpDestination } from "./status-ui.js";
import { fleetLifecycle, isFieldParticipant } from "./roster.js";
import * as THREE from "three";
export function createBattleMinimap({
  state,
  mapCanvas,
  mapContext,
  planeDefinitions,
  BATTLEFIELD,
  ZONES,
  gridToWorld,
  $,
  panel,
  getSelected,
  getPlane,
}) {
  function drawMinimap() {
    if (!panel.open) return;
    const selected = getSelected(),
      mapPlane = getPlane();
    const info = $("map-info"),
      alive = selected?.ships.some((s) => s.alive),
      visible = selected?.ships.some((s) => s.alive && s.fieldActive !== false);
    const exception = !selected ? "" : selected.emptyDraft
      ? "최초 배치 대기"
      : !alive
        ? "생존 함선 없음"
        : !visible
          ? "전장 비활성"
          : "";
    info.hidden = !exception;
    info.textContent = exception;
    const width = mapCanvas.clientWidth,
      height = mapCanvas.clientHeight;
    if (!width || !height) return;
    const ratio = Math.min(devicePixelRatio || 1, 2);
    if (
      mapCanvas.width !== Math.round(width * ratio) ||
      mapCanvas.height !== Math.round(height * ratio)
    ) {
      mapCanvas.width = Math.round(width * ratio);
      mapCanvas.height = Math.round(height * ratio);
    }
    const ctx = mapContext;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.fillStyle = "#091523";
    ctx.fillRect(0, 0, width, height);
    const def = planeDefinitions[mapPlane];
    const coords = (pos) => [pos[def.horizontal], pos[def.vertical] * def.sign];
    const samples = state.fleets.map((f) => coords(f.anchor));
    if (selected) samples.push(coords(selected.destination));
    samples.push(
      coords(BATTLEFIELD.min),
      coords(BATTLEFIELD.max),
    );
    const xs = samples.map((p) => p[0]),
      ys = samples.map((p) => p[1]);
    const centerX = (Math.min(...xs) + Math.max(...xs)) / 2,
      centerY = (Math.min(...ys) + Math.max(...ys)) / 2;
    const spanX = Math.max(30, Math.max(...xs) - Math.min(...xs) + 16),
      spanY = Math.max(30, Math.max(...ys) - Math.min(...ys) + 16);
    const scale = Math.min((width - 30) / spanX, (height - 30) / spanY);
    const project = (pos) => {
      const [x, y] = coords(pos);
      return [
        width / 2 + (x - centerX) * scale,
        height / 2 - (y - centerY) * scale,
      ];
    };
    {
      const a = project(BATTLEFIELD.min),
        b = project(BATTLEFIELD.max);
      ctx.strokeStyle = "#777777";
      ctx.lineWidth = 1;
      ctx.strokeRect(
        Math.min(a[0], b[0]),
        Math.min(a[1], b[1]),
        Math.abs(a[0] - b[0]),
        Math.abs(a[1] - b[1]),
      );
    }
    ctx.strokeStyle = "#444444";
    ctx.lineWidth = 1;
    const [ox, oy] = project(new THREE.Vector3());
    ctx.beginPath();
    if (ox >= 0 && ox <= width) {
      ctx.moveTo(ox, 0);
      ctx.lineTo(ox, height);
    }
    if (oy >= 0 && oy <= height) {
      ctx.moveTo(0, oy);
      ctx.lineTo(width, oy);
    }
    ctx.stroke();
    for (const zone of state.zones ?? ZONES) {
      const a = project(zone.min),
        b = project(zone.max),
        x = Math.min(a[0], b[0]),
        y = Math.min(a[1], b[1]),
        w = Math.abs(a[0] - b[0]),
        h = Math.abs(a[1] - b[1]),
        contested = zone.occupancy.ALLY > 0 && zone.occupancy.ENEMY > 0,
        css = (color) => "#" + color.toString(16).padStart(6, "0");
      ctx.lineJoin = "round";
      ctx.strokeStyle = css(zoneFactionColor(zone.ownerFaction));
      ctx.lineWidth = zone.type === "NORMAL" ? 1.5 : 3.5;
      ctx.strokeRect(x, y, w, h);
      if (zone.type === "ENHANCED") {
        ctx.strokeStyle = css(zoneFactionColor(zone.affinity));
        ctx.lineWidth = 2.4;
        ctx.strokeRect(x, y, w, h);
      }
      if (zone.type !== "NORMAL") {
        ctx.strokeStyle = css(zoneColors[zone.type]);
        ctx.lineWidth = zone.type === "HOME" ? 2 : 1.4;
        ctx.strokeRect(x, y, w, h);
      }
      if (zone.captureFaction) {
        ctx.fillStyle = css(zoneFactionColor(zone.captureFaction));
        ctx.fillRect(x, y + h - 3, w * zone.captureProgress, 2);
      }
      if (contested) {
        ctx.fillStyle = "#ffd46a";
        ctx.font = "9px system-ui";
        ctx.fillText("!", x + w - 5, y + 9);
      } else if (
        zone.ownerFaction &&
        (zone.type === "HOME"
          ? state.homeIncomeDisabledTurnId?.[zone.ownerFaction] === state.turnId
          : !zone.incomeActive)
      ) {
        ctx.fillStyle = "#ffd46a";
        ctx.font = "9px system-ui";
        ctx.fillText("×", x + w - 7, y + 9);
      }
    }
    for (const fleet of state.fleets) {
      if (hasPublicJumpDestination(fleet)) {
        const [x, y] = project(fleet.jump.destination);
        ctx.strokeStyle = fleet.team === "ALLY" ? "#59c8ff" : "#ff7777";
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(x, y - 5);
        ctx.lineTo(x + 5, y);
        ctx.lineTo(x, y + 5);
        ctx.lineTo(x - 5, y);
        ctx.closePath();
        ctx.stroke();
        ctx.fillStyle = ctx.strokeStyle;
        ctx.font = "10px system-ui";
        ctx.fillText(fleet.displayName + " · 도약", x + 7, y - 6);
      }
    }
    if (selected && (fleetLifecycle(state, selected) === "READY" ||
        (fleetLifecycle(state, selected) === "ACTIVE" && selected.ships.some(isFieldParticipant)))) {
    const defense =
      selected.encounter.active && selected.encounter.policy === "POINT_DEFENSE"
        ? selected.encounter.defensePoint
        : selected.tactics.policy === "POINT_DEFENSE"
          ? selected.tactics.defenseAnchor
            ? gridToWorld(selected.tactics.defenseAnchor)
            : selected.destination
          : null;
    if (defense) {
      const [dx, dy] = project(defense);
      ctx.strokeStyle = "#b8ff91";
      ctx.lineWidth = 2;
      ctx.strokeRect(dx - 5, dy - 5, 10, 10);
    }
    const tactical = selected.encounter.active
      ? selected.encounter.breakthrough
        ? [
            selected.encounter.breakthrough.entry,
            selected.encounter.breakthrough.exit,
          ]
        : []
      : [];
    for (const point of tactical) {
      const [x, y] = project(point);
      ctx.strokeStyle = "#ff9af1";
      ctx.beginPath();
      ctx.moveTo(x, y - 5);
      ctx.lineTo(x + 5, y);
      ctx.lineTo(x, y + 5);
      ctx.lineTo(x - 5, y);
      ctx.closePath();
      ctx.stroke();
    }
    const [ax, ay] = project(selected.anchor),
      [tx, ty] = project(selected.destination);
    if (selected.movement.policy === "PATROL" || selected.movement.movePoint) {
      const path =
        selected.movement.policy === "PATROL"
          ? selected.movement.patrolPoints
          : [];
      ctx.strokeStyle = "#51b7a2";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      if (path.length === 2) {
        const [x0, y0] = project(gridToWorld(path[0])),
          [x1, y1] = project(gridToWorld(path[1]));
        ctx.moveTo(x0, y0);
        ctx.lineTo(x1, y1);
      } else {
        ctx.moveTo(ax, ay);
        ctx.lineTo(tx, ty);
      }
      ctx.stroke();
      const tip = (x, y, fromX, fromY) => {
        const angle = Math.atan2(y - fromY, x - fromX);
        ctx.beginPath();
        ctx.moveTo(
          x - 5 * Math.cos(angle - 0.5),
          y - 5 * Math.sin(angle - 0.5),
        );
        ctx.lineTo(x, y);
        ctx.lineTo(
          x - 5 * Math.cos(angle + 0.5),
          y - 5 * Math.sin(angle + 0.5),
        );
        ctx.stroke();
      };
      if (path.length === 2) {
        const [x0, y0] = project(gridToWorld(path[0])),
          [x1, y1] = project(gridToWorld(path[1]));
        tip(x0, y0, x1, y1);
        tip(x1, y1, x0, y0);
      } else tip(tx, ty, ax, ay);
    }

    }
    for (const f of state.fleets) {
      if (!f.ships.some((s) => s.alive && s.fieldActive !== false)) continue;
      const [x, y] = project(f.anchor);
      const ally = f.team === "ALLY";
      ctx.fillStyle = ally ? "#59c8ff" : "#ff7777";
      ctx.strokeStyle = f === selected ? "#ffffff" : "#0c1a27";
      ctx.lineWidth = f === selected ? 2.5 : 1;
      ctx.beginPath();
      if (ally) ctx.arc(x, y, 5, 0, Math.PI * 2);
      else {
        ctx.moveTo(x, y - 6);
        ctx.lineTo(x + 6, y);
        ctx.lineTo(x, y + 6);
        ctx.lineTo(x - 6, y);
        ctx.closePath();
      }
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = "#e8f4ff";
      ctx.font = "11px system-ui";
      ctx.fillText(f.displayName, x + 8, y - 5);
    }
  }
  return drawMinimap;
}
