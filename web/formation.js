import * as THREE from "three";
export const FORMATION_SPACING_POLICY = Object.freeze({
  referenceRadius: 1.5,
  minimumClearance: 0.5,
});
export function requiredFormationSpacing(baseSpacing, radiusA, radiusB) {
  if (
    !Number.isFinite(baseSpacing) ||
    baseSpacing < 0 ||
    !Number.isFinite(radiusA) ||
    radiusA < 0 ||
    !Number.isFinite(radiusB) ||
    radiusB < 0
  )
    throw Error("진형 간격 또는 함선 충돌 반경이 올바르지 않습니다.");
  const clearance = Math.max(
    FORMATION_SPACING_POLICY.minimumClearance,
    baseSpacing - 2 * FORMATION_SPACING_POLICY.referenceRadius,
  );
  return Math.max(baseSpacing, radiusA + radiusB + clearance);
}
// Detached first-deployment geometry uses the same slot and radius rules as the game.
export function previewFormationOffsets(ships, rotation, spacingLevels, bounds, spacing, policy = "COLUMN") {
  const vec = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
  const system = createFormation({ CONFIG: { spacing }, BATTLEFIELD: bounds, axes: ["x", "y", "z"], vec, pointKey: p => `${p.x},${p.y},${p.z}`, resetColumnRoute() {}, insideBattlefield: () => true });
  const ghost = {
    ships: ships.map(s => ({ id: s.id, alive: true, collisionRadius: s.radius, position: s.position ? vec(s.position.x, s.position.y, s.position.z) : vec() })),
    anchor: vec(), size: vec(), rotation: new THREE.Quaternion(rotation.x, rotation.y, rotation.z, rotation.w).normalize(),
    tactics: { policy, revision: 0 }, spacingLevels: { ...spacingLevels },
    encounter: { active: false }, columnPath: null, columnLayout: null, formationRevision: 0, rosterRevision: 0,
  };
  return system.slots(ghost).map(p => ({ x: p.x, y: p.y, z: p.z }));
}
export function createFormation({
  CONFIG,
  BATTLEFIELD,
  axes,
  vec,
  pointKey,
  resetColumnRoute,
  insideBattlefield,
}) {
  const dimensionCache = new Map();
  function dimensions(n) {
    if (n < 1) return [0, 0, 0];
    const cached = dimensionCache.get(n);
    if (cached) return cached.slice();
    let best,
      score = Infinity;
    for (let x = 1; x <= n; x++)
      for (let y = 1; y <= n; y++)
        for (let z = 1; z <= n; z++) {
          if (x * y * z < n) continue;
          const value =
            (x * y * z - n) * 4 +
            (Math.max(x, y, z) - Math.min(x, y, z)) * 2 +
            (x < y ? 0.01 : 0) +
            (y < z ? 0.01 : 0);
          if (value < score) {
            score = value;
            best = [x, y, z];
          }
        }
    dimensionCache.set(n, best);
    return best.slice();
  }
  function grid(n, size) {
    const [nx, ny, nz] = dimensions(n);
    if (!nx) return [];
    const offsets = [];
    for (let z = 0; z < nz; z++)
      for (let y = 0; y < ny; y++)
        for (let x = 0; x < nx; x++) {
          const coord = (i, count, extent) =>
            count === 1 ? 0 : (i / (count - 1) - 0.5) * extent;
          offsets.push(
            vec(
              coord(x, nx, size.x),
              coord(y, ny, size.y),
              coord(z, nz, size.z),
            ),
          );
        }
    const chosen = offsets.slice(0, n);
    const box = new THREE.Box3().setFromPoints(chosen);
    const center = box.getCenter(vec());
    return chosen.map((p) => p.sub(center));
  }
  const SPACING_LEVELS = Object.freeze({ tight: 4, normal: 8, wide: 12 });
  const FORMATION_CONFIG = Object.freeze({
    compactRatio: 0.7,
    minColumnRanks: 4,
    minAspect: 2.5,
  });
  function effectiveSpacing(level, policy) {
    const value = SPACING_LEVELS[level];
    if (!Number.isFinite(value))
      throw Error("함선 간격 단계가 올바르지 않습니다.");
    return (
      value *
      (["BREAKTHROUGH", "POINT_DEFENSE"].includes(policy)
        ? FORMATION_CONFIG.compactRatio
        : 1)
    );
  }
  function columnDimensions(n, levels) {
    const gx = SPACING_LEVELS[levels.x],
      gy = SPACING_LEVELS[levels.y],
      gz = SPACING_LEVELS[levels.z];
    let x = 1,
      y = 1,
      best = [1, 1];
    while (true) {
      if (x === y) y++;
      else x++;
      const c = x * y;
      if (c > Math.floor(n / FORMATION_CONFIG.minColumnRanks)) break;
      const ranks = Math.floor(n / c),
        width = (x - 1) * gx,
        height = (y - 1) * gy,
        length = (ranks - 1) * gz;
      if (length >= FORMATION_CONFIG.minAspect * Math.max(width, height))
        best = [x, y];
    }
    return best;
  }
  function columnLayout(f) {
    const previous = f.columnLayout,
      revision = f.formationRevision ?? 0,
      rosterRevision = f.rosterRevision ?? 0,
      levels = f.spacingLevels;
    const structureChanged =
      !previous ||
      previous.formationRevision !== revision ||
      previous.tacticRevision !== f.tactics.revision ||
      previous.count !== f.ships.length ||
      previous.shipsRef !== f.ships ||
      previous.spacingX !== levels.x ||
      previous.spacingY !== levels.y ||
      previous.spacingZ !== levels.z;
    const missing =
      !structureChanged &&
      previous.rosterRevision !== rosterRevision &&
      f.ships.some((ship) => ship.alive && !previous.byId.has(ship.id));
    if (structureChanged || missing) {
      const key = (f.columnLayoutGeneration =
        (f.columnLayoutGeneration ?? 0) + 1);
      const alive = f.ships.filter((s) => s.alive),
        [x, y] = columnDimensions(alive.length, f.spacingLevels),
        cells = [];
      for (let iy = 0; iy < y; iy++)
        for (let ix = 0; ix < x; ix++)
          cells.push({
            ix,
            iy,
            x: (ix - (x - 1) / 2) * SPACING_LEVELS[f.spacingLevels.x],
            y: (iy - (y - 1) / 2) * SPACING_LEVELS[f.spacingLevels.y],
          });
      cells.sort(
        (a, b) =>
          a.x * a.x + a.y * a.y - (b.x * b.x + b.y * b.y) ||
          a.iy - b.iy ||
          a.ix - b.ix,
      );
      const maxRank = Math.max(0, Math.ceil(alive.length / cells.length) - 1),
        candidates = [],
        byId = new Map(),
        used = new Set();
      for (let i = 0; i < alive.length; i++) {
        const cell = cells[i % cells.length],
          rank = Math.floor(i / cells.length),
          target = vec(
            cell.x,
            cell.y,
            (maxRank / 2 - rank) * SPACING_LEVELS[f.spacingLevels.z],
          )
            .applyQuaternion(f.rotation)
            .add(f.anchor);
        for (const ship of alive)
          candidates.push({
            ship,
            i,
            cell,
            rank,
            cost: ship.position.distanceToSquared(target),
          });
      }
      candidates.sort(
        (a, b) =>
          a.cost - b.cost || a.ship.id.localeCompare(b.ship.id) || a.i - b.i,
      );
      for (const c of candidates)
        if (!byId.has(c.ship.id) && !used.has(c.i)) {
          byId.set(c.ship.id, { ...c.cell, rank: c.rank });
          used.add(c.i);
        }
      f.columnLayout = {
        key,
        x,
        y,
        cells,
        byId,
        maxRank,
        formationRevision: revision,
        tacticRevision: f.tactics.revision,
        count: f.ships.length,
        shipsRef: f.ships,
        spacingX: levels.x,
        spacingY: levels.y,
        spacingZ: levels.z,
      };
      if (!alive.some((ship) => ship.id === f.columnLeaderId))
        f.columnLeaderId = null;
      f.slotVelocityHistory = null;
    }
    if (f.columnLayout.rosterRevision !== rosterRevision) {
      const counts = new Map();
      for (const ship of f.ships)
        if (ship.alive) {
          const slot = f.columnLayout.byId.get(ship.id);
          if (slot) {
            const k = slot.ix + "," + slot.iy;
            counts.set(k, (counts.get(k) || 0) + 1);
          }
        }
      for (const cell of f.columnLayout.cells) {
        const members = f.ships
          .filter(
            (s) =>
              s.alive &&
              f.columnLayout.byId.get(s.id)?.ix === cell.ix &&
              f.columnLayout.byId.get(s.id)?.iy === cell.iy,
          )
          .sort(
            (a, b) =>
              f.columnLayout.byId.get(a.id).rank -
                f.columnLayout.byId.get(b.id).rank || a.id.localeCompare(b.id),
          );
        members.forEach((ship, rank) => {
          f.columnLayout.byId.get(ship.id).rank = rank;
        });
      }
      f.columnLayout.maxRank = Math.max(
        0,
        ...[...counts.values()].map((n) => n - 1),
      );
      const layout = f.columnLayout,
        rankR = Array(layout.maxRank + 1).fill(0),
        colR = Array(layout.x).fill(0),
        rowR = Array(layout.y).fill(0);
      for (const ship of f.ships)
        if (ship.alive) {
          const slot = layout.byId.get(ship.id);
          if (!slot) continue;
          const r = ship.collisionRadius ?? 1.1;
          if (!Number.isFinite(r) || r < 0)
            throw Error("함선 충돌 반경이 올바르지 않습니다.");
          rankR[slot.rank] = Math.max(rankR[slot.rank], r);
          colR[slot.ix] = Math.max(colR[slot.ix], r);
          rowR[slot.iy] = Math.max(rowR[slot.iy], r);
        }
      const accumulate = (r, base) => {
        const a = [0];
        for (let i = 1; i < r.length; i++)
          a.push(a[i - 1] + requiredFormationSpacing(base, r[i - 1], r[i]));
        return a;
      };
      const xs = accumulate(colR, SPACING_LEVELS[levels.x]),
        ys = accumulate(rowR, SPACING_LEVELS[levels.y]),
        rankDistance = accumulate(rankR, SPACING_LEVELS[levels.z]);
      // A casualty does not compact a formation during its current operation.
      if (!structureChanged && previous?.rankDistance) {
        for (let i = 1; i < rankDistance.length; i++)
          rankDistance[i] = Math.max(
            rankDistance[i],
            previous.rankDistance[i] ?? 0,
            rankDistance[i - 1],
          );
        const oldX = Array(layout.x),
          oldY = Array(layout.y);
        for (const cell of layout.cells) {
          oldX[cell.ix] = cell.x;
          oldY[cell.iy] = cell.y;
        }
        for (let i = 1; i < xs.length; i++)
          xs[i] = Math.max(xs[i], xs[i - 1] + oldX[i] - oldX[i - 1]);
        for (let i = 1; i < ys.length; i++)
          ys[i] = Math.max(ys[i], ys[i - 1] + oldY[i] - oldY[i - 1]);
      }
      const cx = (xs[0] + xs.at(-1)) / 2,
        cy = (ys[0] + ys.at(-1)) / 2;
      for (const cell of layout.cells) {
        cell.x = xs[cell.ix] - cx;
        cell.y = ys[cell.iy] - cy;
      }
      for (const slot of layout.byId.values()) {
        slot.x = xs[slot.ix] - cx;
        slot.y = ys[slot.iy] - cy;
      }
      layout.rankDistance = rankDistance;
      layout.totalDistance = rankDistance.at(-1);
      layout.scale = 1;
      f.size.set(xs.at(-1) - xs[0], ys.at(-1) - ys[0], layout.totalDistance);
      f.slotVelocityHistory = null;
      f.columnLayout.rosterRevision = rosterRevision;
    }
    if (!f.ships.some((s) => s.alive && s.id === f.columnLeaderId)) {
      const candidates = f.ships.filter(
        (s) =>
          s.alive &&
          f.columnLayout.byId.has(s.id) &&
          (!f.columnLeaderType || s.shipType === f.columnLeaderType),
      );
      candidates.sort((a, b) => {
        const x = f.columnLayout.byId.get(a.id),
          y = f.columnLayout.byId.get(b.id);
        return (
          x.rank - y.rank ||
          x.x * x.x + x.y * x.y - (y.x * y.x + y.y * y.y) ||
          a.id.localeCompare(b.id)
        );
      });
      f.columnLeaderId = candidates[0]?.id ?? null;
      if (candidates[0] && !f.columnLeaderType)
        f.columnLeaderType = candidates[0].shipType;
    }
    return f.columnLayout;
  }
  function columnLeader(f) {
    columnLayout(f);
    return f.ships.find((s) => s.alive && s.id === f.columnLeaderId);
  }
  function sizeForSpacing(n, levels, policy = null) {
    if (policy === "COLUMN") {
      const [x, y] = columnDimensions(n, levels),
        ranks = Math.ceil(n / (x * y));
      return vec(
        (x - 1) * SPACING_LEVELS[levels.x],
        (y - 1) * SPACING_LEVELS[levels.y],
        Math.max(0, ranks - 1) * SPACING_LEVELS[levels.z],
      );
    }
    if (!n) return vec();
    if (["LINE", "BREAKTHROUGH", "POINT_DEFENSE"].includes(policy)) {
      const fake = {
        ships: Array.from({ length: n }, (_, i) => ({
          id: String(i),
          alive: true,
        })),
        tactics: { policy },
        spacingLevels: levels,
        encounter: { active: false },
        rotation: new THREE.Quaternion(),
        anchor: vec(),
        size: vec(),
      };
      return new THREE.Box3()
        .setFromPoints(rawSlotsInOrder(fake))
        .getSize(vec());
    }
    const counts = dimensions(n),
      size = vec();
    axes.forEach((axis, i) => {
      size[axis] =
        Math.max(0, counts[i] - 1) * effectiveSpacing(levels[axis], policy);
    });
    return size;
  }
  function validateSize(n, size, policy = null) {
    const counts = dimensions(n);
    return axes.every(
      (axis, i) =>
        Number.isFinite(size[axis]) &&
        size[axis] >= 0 &&
        (policy != null ||
          counts[i] <= 1 ||
          size[axis] / (counts[i] - 1) >= CONFIG.spacing),
    );
  }
  // Local XY is transverse to the bow; local YZ is the longitudinal plane.
  function planarSlots(f, longitudinal) {
    const n = f.ships.length;
    if (!n) return [];
    const key = [
      n,
      longitudinal,
      f.spacingLevels.x,
      f.spacingLevels.y,
      f.spacingLevels.z,
    ].join("|");
    if (f.planarTemplateKey === key && f.planarTemplateRows)
      return f.planarTemplate.map((point) => point.clone());
    const columns = Math.ceil(Math.sqrt(n)),
      rows = Math.ceil(n / columns),
      horizontal = SPACING_LEVELS[f.spacingLevels[longitudinal ? "z" : "x"]],
      vertical = SPACING_LEVELS[f.spacingLevels.y],
      points = [], counts = Array(rows).fill(columns), rowLayout = [];
    let empty = columns * rows - n;
    // Remove paired outer slots first, keeping every row nonempty. An odd
    // remainder uses the lower-indexed row for a deterministic one-slot bias.
    for (let outer = 0; outer < Math.ceil(rows / 2) && empty; outer++) {
      const opposite = rows - 1 - outer;
      while (empty && counts[outer] > 1 && counts[opposite] > 1) {
        if (outer === opposite) { counts[outer]--; empty--; }
        else if (empty >= 2) { counts[outer]--; counts[opposite]--; empty -= 2; }
        else { counts[outer]--; empty--; }
      }
    }
    for (let row = 0; row < rows; row++) {
      const count = counts[row], start = points.length,
        b = (row - (rows - 1) / 2) * vertical;
      rowLayout.push({ start, count });
      for (let column = 0; column < count; column++) {
        const a = (column - (count - 1) / 2) * horizontal;
        points.push(longitudinal ? vec(0, b, a) : vec(a, b, 0));
      }
    }
    const center = new THREE.Box3().setFromPoints(points).getCenter(vec());
    for (const point of points) point.sub(center);
    f.planarTemplateKey = key;
    f.planarTemplate = points;
    f.planarTemplateRows = rowLayout;
    return points.map((point) => point.clone());
  }
  // Formation geometry is available before contact. Existing positions are never teleported.
  function rawSlotsInOrder(f) {
    const n = f.ships.length;
    if (!n) return [];
    const policy = f.tactics.policy,
      spacing = effectiveSpacing(f.spacingLevels.x, policy),
      offsets = [];
    if (policy === "COLUMN") {
      const layout = columnLayout(f),
        gap = SPACING_LEVELS[f.spacingLevels.z] * layout.scale;
      for (let i = 0; i < n; i++) {
        const s = layout.byId.get(f.ships[i].id);
        offsets.push(
          s
            ? vec(
                s.x,
                s.y,
                layout.totalDistance / 2 - layout.rankDistance[s.rank],
              )
            : vec(),
        );
      }
    } else if (policy === "LINE") {
      return planarSlots(f, false).map((p) =>
        p.applyQuaternion(f.rotation).add(f.anchor),
      );
    } else if (policy === "BREAKTHROUGH") {
      for (let i = 0; i < n; i++) {
        const layer = Math.floor((Math.sqrt(8 * i + 1) - 1) / 2),
          first = (layer * (layer + 1)) / 2,
          k = i - first;
        const count = layer + 1,
          angle = (k / count) * Math.PI * 2 + Math.PI / 4;
        offsets.push(
          layer === 0
            ? vec()
            : vec(
                Math.cos(angle) * layer * spacing,
                Math.sin(angle) * layer * spacing,
                -layer * spacing,
              ),
        );
      }
    } else if (policy === "POINT_DEFENSE") {
      if (n === 1) offsets.push(vec());
      else {
        if (
          f.sphereTemplateCount !== n ||
          f.sphereTemplateSpacing !== spacing
        ) {
          const golden = Math.PI * (3 - Math.sqrt(5)),
            unit = [];
          for (let i = 0; i < n; i++) {
            const y = 1 - (2 * (i + 0.5)) / n,
              r = Math.sqrt(1 - y * y),
              a = i * golden;
            unit.push(vec(Math.cos(a) * r, y, Math.sin(a) * r));
          }
          let radius = spacing;
          for (let i = 0; i < n; i++)
            for (let j = i + 1; j < n; j++)
              radius = Math.max(radius, spacing / unit[i].distanceTo(unit[j]));
          f.sphereTemplateCount = n;
          f.sphereTemplateSpacing = spacing;
          f.sphereTemplate = unit.map((p) => p.multiplyScalar(radius));
        }
        offsets.push(...f.sphereTemplate.map((p) => p.clone()));
      }
    } else
      return grid(n, f.size).map((p) =>
        p.applyQuaternion(f.rotation).add(f.anchor),
      );
    const rotation =
      policy === "POINT_DEFENSE" && f.encounter.active
        ? f.encounter.defenseRotation || f.rotation
        : f.rotation;
    return offsets.map((p) => p.applyQuaternion(rotation).add(f.anchor));
  }
  // Formation identity remains stable until the roster, policy or spacing changes.
  function assignSlots(f, points, includeOffsets = true) {
    const previous = f.formationAssignment,
      levels = f.spacingLevels,
      revision = f.formationRevision ?? 0,
      rosterRevision = f.rosterRevision ?? 0;
    const changed =
      !previous ||
      previous.formationRevision !== revision ||
      previous.tacticRevision !== f.tactics.revision ||
      previous.count !== f.ships.length ||
      previous.shipsRef !== f.ships ||
      previous.spacingX !== levels.x ||
      previous.spacingY !== levels.y ||
      previous.spacingZ !== levels.z;
    const missing =
      !changed &&
      previous.rosterRevision !== rosterRevision &&
      f.ships.some((ship) => ship.alive && !previous.byId.has(ship.id));
    if (changed || missing) {
      const candidates = [];
      for (const ship of f.ships)
        if (ship.alive)
          for (let i = 0; i < points.length; i++)
            candidates.push({
              ship,
              i,
              cost: ship.position.distanceToSquared(points[i]),
            });
      candidates.sort(
        (a, b) =>
          a.cost - b.cost || a.ship.id.localeCompare(b.ship.id) || a.i - b.i,
      );
      const byId = new Map(),
        used = new Set();
      for (const candidate of candidates)
        if (!byId.has(candidate.ship.id) && !used.has(candidate.i)) {
          byId.set(candidate.ship.id, candidate.i);
          used.add(candidate.i);
        }
      const policy = f.tactics.policy,
        rotation =
          policy === "POINT_DEFENSE" && f.encounter.active
            ? f.encounter.defenseRotation || f.rotation
            : f.rotation,
        inverse = rotation.clone().invert(),
        local = points.map((p) =>
          p.clone().sub(f.anchor).applyQuaternion(inverse),
        ),
        alive = f.ships.filter((ship) => ship.alive && byId.has(ship.id)),
        base = effectiveSpacing(levels.x, policy);
      if (policy === "LINE") {
        const rows = f.planarTemplateRows,
          radii = Array(local.length).fill(1.1),
          rowRadii = Array(rows.length).fill(0);
        for (const s of alive) {
          const i = byId.get(s.id),
            r = s.collisionRadius ?? 1.1;
          radii[i] = r;
        }
        const coords = (a, g) => {
            const v = [0];
            for (let i = 1; i < a.length; i++)
              v.push(v[i - 1] + requiredFormationSpacing(g, a[i - 1], a[i]));
            const center = (v[0] + v.at(-1)) / 2;
            return v.map((x) => x - center);
          },
          y = (() => {
            for (let row = 0; row < rows.length; row++) {
              const { start, count } = rows[row];
              rowRadii[row] = Math.max(...radii.slice(start, start + count));
            }
            return coords(rowRadii, SPACING_LEVELS[levels.y]);
          })();
        for (let row = 0; row < rows.length; row++) {
          const { start, count } = rows[row],
            x = coords(radii.slice(start, start + count), SPACING_LEVELS[levels.x]);
          for (let column = 0; column < count; column++)
            local[start + column].set(x[column], y[row], 0);
        }
      } else if (policy === "BREAKTHROUGH") {
        const layers = [];
        for (const s of alive) {
          const i = byId.get(s.id),
            layer = Math.floor((Math.sqrt(8 * i + 1) - 1) / 2);
          layers[layer] = Math.max(
            layers[layer] ?? 0,
            s.collisionRadius ?? 1.1,
          );
        }
        let depth = 0,
          previousRadius = 0;
        for (let layer = 0; layer < layers.length; layer++) {
          if (layer)
            depth += requiredFormationSpacing(
              base,
              layers[layer - 1] ?? 0,
              layers[layer] ?? 0,
            );
          const first = (layer * (layer + 1)) / 2,
            count = Math.min(layer + 1, local.length - first),
            ring =
              count > 1
                ? Math.max(
                    layer * base,
                    requiredFormationSpacing(
                      base,
                      layers[layer],
                      layers[layer],
                    ) /
                      (2 * Math.sin(Math.PI / count)),
                    previousRadius,
                  )
                : layer
                  ? Math.max(layer * base, previousRadius)
                  : 0;
          for (let k = 0; k < count; k++) {
            const angle = (k / count) * Math.PI * 2 + Math.PI / 4;
            local[first + k].set(
              Math.cos(angle) * ring,
              Math.sin(angle) * ring,
              -depth,
            );
          }
          previousRadius = ring;
        }
      } else if (policy === "POINT_DEFENSE" && local.length > 1) {
        const radii = Array(local.length).fill(1.1);
        for (const s of alive) radii[byId.get(s.id)] = s.collisionRadius ?? 1.1;
        const sphereRadius = local[0].length();
        for (let pass = 0; pass < 3; pass++) {
          let changed = false;
          for (let i = 0; i < local.length; i++)
            for (let j = 0; j < i; j++) {
              const need = requiredFormationSpacing(base, radii[i], radii[j]),
                delta = local[i].clone().sub(local[j]),
                d = delta.length();
              if (d >= need) continue;
              changed = true;
              if (d < 1e-9) delta.set(1, 0, 0);
              else delta.multiplyScalar(1 / d);
              const shift = (need - d) / 2;
              local[i]
                .addScaledVector(delta, shift)
                .normalize()
                .multiplyScalar(sphereRadius);
              local[j]
                .addScaledVector(delta, -shift)
                .normalize()
                .multiplyScalar(sphereRadius);
            }
          if (!changed) break;
        }
        let scale = 1;
        for (let i = 0; i < local.length; i++)
          for (let j = 0; j < i; j++) {
            const d = local[i].distanceTo(local[j]),
              need = requiredFormationSpacing(base, radii[i], radii[j]);
            if (d > 1e-9) scale = Math.max(scale, need / d);
          }
        for (const p of local) p.multiplyScalar(scale);
      }
      f.formationAssignment = {
        byId,
        local,
        scale: 1,
        formationRevision: revision,
        tacticRevision: f.tactics.revision,
        count: f.ships.length,
        shipsRef: f.ships,
        spacingX: levels.x,
        spacingY: levels.y,
        spacingZ: levels.z,
        rosterRevision,
      };
      if (local.length)
        f.size.copy(new THREE.Box3().setFromPoints(local).getSize(vec()));
      f.slotVelocityHistory = null;
    }
    f.formationAssignment.rosterRevision = rosterRevision;
    const rotation =
      f.tactics.policy === "POINT_DEFENSE" && f.encounter.active
        ? f.encounter.defenseRotation || f.rotation
        : f.rotation;
    return f.ships.map((ship, i) => {
      if (!ship.alive) return ship.position.clone();
      const index = f.formationAssignment.byId.get(ship.id);
      if (index === undefined || !points[index])
        throw Error("생존 함선의 진형 슬롯이 없습니다: " + ship.id);
      const point = f.formationAssignment.local[index]
        .clone()
        .applyQuaternion(rotation)
        .add(f.anchor);
      if (includeOffsets && f.tactics.policy === "LINE" && f.encounter.active)
        point.add(f.encounter.lineOffsets?.get(ship.id) || vec());
      return point;
    });
  }
  function rawSlots(f) {
    const points = rawSlotsInOrder(f);
    return f.tactics.policy === "COLUMN"
      ? points.map((point, i) =>
          f.ships[i].alive ? point : f.ships[i].position.clone(),
        )
      : assignSlots(f, points);
  }
  // Preserve the chosen center; try a bounded set of sphere orientations without clamping slots.
  function chooseDefenseRotation(f, center) {
    const e = f.encounter,
      initial = e.defenseRotation.clone(),
      angles = [0, Math.PI / 2, Math.PI, (3 * Math.PI) / 2];
    for (const tilt of [0, Math.PI / 2, -Math.PI / 2])
      for (const yaw of angles) {
        const rotation = new THREE.Quaternion()
          .setFromEuler(new THREE.Euler(tilt, yaw, 0, "YXZ"))
          .multiply(initial);
        e.defenseRotation.copy(rotation);
        const points = rawSlots(f).map((point) =>
          point.sub(f.anchor).add(center),
        );
        let valid = true;
        for (let i = 0; i < f.ships.length && valid; i++) {
          const ship = f.ships[i];
          if (!ship.alive) continue;
          const radius = ship.collisionRadius ?? 1.1,
            p = points[i];
          if (
            axes.some(
              (axis) =>
                p[axis] - radius < BATTLEFIELD.min[axis] ||
                p[axis] + radius > BATTLEFIELD.max[axis],
            )
          ) {
            valid = false;
            break;
          }
          for (let j = 0; j < i; j++) {
            const other = f.ships[j];
            if (
              other.alive &&
              p.distanceTo(points[j]) < radius + (other.collisionRadius ?? 1.1)
            ) {
              valid = false;
              break;
            }
          }
        }
        if (valid) return true;
      }
    e.defenseRotation.copy(initial);
    return false;
  }
  // The frame follows resolved travel, never the leader's stationary attitude.
  function updateColumnPath(f) {
    if (f.tactics.policy !== "COLUMN") {
      f.columnPath = null;
      return;
    }
    const layout = columnLayout(f),
      gap = SPACING_LEVELS[f.spacingLevels.z] * layout.scale,
      leader = columnLeader(f);
    if (!leader) {
      f.columnPath = null;
      return;
    }
    const offset = layout.byId.get(leader.id);
    if (!offset) return;
    if (!f.columnPath) {
      const frame = f.rotation.clone(),
        forward = vec(0, 0, 1).applyQuaternion(frame),
        forming =
          !!f.destinationIndex &&
          f.anchor.distanceTo(f.destination) < 0.8 &&
          layout.maxRank > 0,
        center = forming
          ? f.anchor.clone().addScaledVector(forward, layout.totalDistance / 2)
          : leader.position
              .clone()
              .sub(
                vec(
                  offset.x * layout.scale,
                  offset.y * layout.scale,
                  0,
                ).applyQuaternion(frame),
              ),
        points = [],
        frames = [];
      for (let i = 0; i < Math.max(2, layout.maxRank + 3); i++) {
        points.push(center.clone().addScaledVector(forward, -gap * i));
        frames.push(frame.clone());
      }
      f.columnPath = {
        points,
        frames,
        leaderId: leader.id,
        lastLeader: leader.position.clone(),
        frame,
        forming,
        previousDistances: new Map(
          [...layout.byId].map(([id, slot]) => [
            id,
            layout.rankDistance[slot.rank],
          ]),
        ),
      };
      if (forming) {
        f.columnGoal = center
          .clone()
          .add(
            vec(
              offset.x * layout.scale,
              offset.y * layout.scale,
              0,
            ).applyQuaternion(frame),
          );
        f.columnGoalFinal = true;
        f.columnGoalBlocked = !insideBattlefield(f.columnGoal);
      }
      return;
    }
    const path = f.columnPath;
    if (path.leaderId !== leader.id) {
      const expected =
          path.previousDistances?.get(leader.id) ??
          layout.rankDistance[offset.rank],
        lo = Math.max(0, expected - gap),
        hi = expected + gap;
      let travelled = 0,
        best = Infinity,
        bestIndex = 0,
        bestPoint = path.points[0].clone(),
        bestFrame = path.frames[0].clone();
      for (let i = 1; i < path.points.length; i++) {
        const segment = new THREE.Line3(path.points[i - 1], path.points[i]),
          length = segment.distance();
        if (travelled + length < lo) {
          travelled += length;
          continue;
        }
        if (travelled > hi) break;
        const candidate = leader.position
            .clone()
            .sub(
              vec(
                offset.x * layout.scale,
                offset.y * layout.scale,
                0,
              ).applyQuaternion(path.frames[i - 1]),
            ),
          min = length
            ? THREE.MathUtils.clamp((lo - travelled) / length, 0, 1)
            : 0,
          max = length
            ? THREE.MathUtils.clamp((hi - travelled) / length, 0, 1)
            : 1,
          t = THREE.MathUtils.clamp(
            segment.closestPointToPointParameter(candidate, true),
            min,
            max,
          ),
          point = segment.at(t, vec()),
          distance = point.distanceToSquared(candidate);
        if (distance < best) {
          best = distance;
          bestIndex = i;
          bestPoint = point;
          bestFrame = path.frames[i - 1].clone().slerp(path.frames[i], t);
        }
        travelled += length;
      }
      if (bestIndex) {
        path.points = [bestPoint, ...path.points.slice(bestIndex)];
        path.frames = [bestFrame, ...path.frames.slice(bestIndex)];
        path.frame.copy(bestFrame);
      }
      path.leaderId = leader.id;
      path.lastLeader.copy(leader.position);
      path.previousDistances = new Map(
        [...layout.byId].map(([id, slot]) => [
          id,
          layout.rankDistance[slot.rank],
        ]),
      );
      path.ranksRevision = layout.rosterRevision;
      f.slotVelocityHistory = null;
      const loop = f.patrolLoop;
      resetColumnRoute(f);
      f.patrolLoop = loop;
      return;
    }
    if (path.ranksRevision !== layout.rosterRevision) {
      path.previousDistances = new Map(
        [...layout.byId].map(([id, slot]) => [
          id,
          layout.rankDistance[slot.rank],
        ]),
      );
      path.ranksRevision = layout.rosterRevision;
    }
    if (path.forming) {
      path.lastLeader.copy(leader.position);
      if (leader.position.distanceTo(f.columnGoal) < 0.3) path.forming = false;
      return;
    }
    if (
      leader.yieldState ||
      leader.motionOwner === "COMBAT" ||
      leader.motionOwner === "RECOVERY" ||
      leader.motionOwner === "EVADE"
    ) {
      if (!path.yielding) {
        path.returnPoint = path.lastLeader.clone();
        path.yielding = true;
      }
      path.lastLeader.copy(leader.position);
      return;
    }
    if (path.yielding) {
      path.yielding = false;
      path.returning = true;
      f.slotVelocityHistory = null;
    }
    if (path.returning) {
      path.lastLeader.copy(leader.position);
      if (leader.position.distanceTo(path.returnPoint) > 0.6) return;
      path.returning = false;
      path.lastLeader.copy(leader.position);
      f.slotVelocityHistory = null;
      return;
    }
    const delta = leader.position.clone().sub(path.lastLeader);
    if (delta.lengthSq() < 1e-10) return;
    const oldFrame = path.frame.clone(),
      oldForward = vec(0, 0, 1).applyQuaternion(oldFrame),
      nextForward = delta.clone().normalize(),
      angle = oldForward.angleTo(nextForward);
    // Only limit a bend when its estimated inner offset would reverse.
    const width = Math.max(
        0,
        ...layout.cells.map(
          (cell) => Math.hypot(cell.x, cell.y) * layout.scale,
        ),
      ),
      limit = width > 0 ? Math.min(Math.PI, delta.length() / width) : Math.PI;
    const rotation = new THREE.Quaternion().setFromUnitVectors(
      oldForward,
      nextForward,
    );
    path.frame
      .premultiply(
        new THREE.Quaternion()
          .identity()
          .slerp(rotation, angle > limit ? limit / angle : 1),
      )
      .normalize();
    const oldOffset = vec(
        offset.x * layout.scale,
        offset.y * layout.scale,
        0,
      ).applyQuaternion(oldFrame),
      newOffset = vec(
        offset.x * layout.scale,
        offset.y * layout.scale,
        0,
      ).applyQuaternion(path.frame),
      center = path.points[0].clone().add(delta).add(oldOffset).sub(newOffset);
    path.lastLeader.copy(leader.position);
    if (!path.points[1] || path.points[1].distanceToSquared(center) > 0.0025) {
      path.points.unshift(center);
      path.frames.unshift(path.frame.clone());
    } else {
      path.points[0].copy(center);
      path.frames[0].copy(path.frame);
    }
    let length = 0;
    for (let i = 1; i < path.points.length; i++) {
      length += path.points[i - 1].distanceTo(path.points[i]);
      if (length > layout.totalDistance + 3 * gap) {
        path.points.splice(i + 1);
        path.frames.splice(i + 1);
        break;
      }
    }
  }
  function sampleColumnPath(path, distance) {
    let remaining = distance;
    for (let i = 1; i < path.points.length; i++) {
      const a = path.points[i - 1],
        b = path.points[i],
        length = a.distanceTo(b);
      if (length > 1e-9 && remaining <= length)
        return {
          position: a.clone().lerp(b, remaining / length),
          frame: path.frames[i - 1]
            .clone()
            .slerp(path.frames[i], remaining / length),
        };
      remaining -= length;
    }
    const last = path.points.length - 1,
      frame = path.frames[last].clone(),
      back = vec(0, 0, -1).applyQuaternion(frame);
    return {
      position: path.points[last]
        .clone()
        .addScaledVector(back, Math.max(0, remaining)),
      frame,
    };
  }
  function columnPathSlots(f, commitFold = false, metadata = null) {
    const path = f.columnPath;
    if (!path?.points.length) return null;
    const layout = columnLayout(f),
      gap = SPACING_LEVELS[f.spacingLevels.z] * layout.scale,
      leader = columnLeader(f),
      rows = new Map();
    let segment = 1,
      traversed = 0,
      length =
        path.points.length > 1 ? path.points[0].distanceTo(path.points[1]) : 0;
    for (let rank = 0; rank <= layout.maxRank; rank++) {
      const distance = layout.rankDistance[rank];
      while (segment < path.points.length) {
        if (traversed + length >= distance && length > 1e-9) break;
        traversed += length;
        segment++;
        if (segment < path.points.length)
          length = path.points[segment - 1].distanceTo(path.points[segment]);
      }
      if (segment < path.points.length) {
        const t = length > 0 ? (distance - traversed) / length : 0;
        rows.set(rank, {
          position: path.points[segment - 1]
            .clone()
            .lerp(path.points[segment], t),
          frame: path.frames[segment - 1]
            .clone()
            .slerp(path.frames[segment], t),
        });
      } else {
        const last = path.points.length - 1,
          frame = path.frames[last].clone();
        rows.set(rank, {
          position: path.points[last]
            .clone()
            .addScaledVector(
              vec(0, 0, -1).applyQuaternion(frame),
              Math.max(0, distance - traversed),
            ),
          frame,
        });
      }
    }
    // A folded offset lane is temporarily held; the actual leader remains free to turn.
    const proposed = new Map(),
      folded = new Set(),
      alive = f.ships.filter((ship) => ship.alive && layout.byId.has(ship.id));
    for (const ship of alive) {
      const slot = layout.byId.get(ship.id),
        row = rows.get(slot.rank);
      proposed.set(
        ship.id,
        row.position
          .clone()
          .add(
            vec(
              slot.x * layout.scale,
              slot.y * layout.scale,
              0,
            ).applyQuaternion(row.frame),
          ),
      );
    }
    // Same-lane order and spatial overlap are independent: folded paths can bring
    // distant ranks together, so spatial candidates use their own virtual-slot grid.
    const laneMembers = new Map(),
      laneNeighbors = new Map(),
      cells = new Map(),
      cellSize = Math.max(
        1,
        ...alive.map((ship) => (ship.collisionRadius ?? 1.1) * 2),
      );
    for (let i = 0; i < alive.length; i++) {
      const slot = layout.byId.get(alive[i].id),
        key = slot.ix + "," + slot.iy,
        list = laneMembers.get(key) ?? [];
      list.push(i);
      laneMembers.set(key, list);
    }
    for (const list of laneMembers.values()) {
      list.sort(
        (a, b) =>
          layout.byId.get(alive[a].id).rank - layout.byId.get(alive[b].id).rank,
      );
      for (let i = 1; i < list.length; i++) {
        const later = Math.max(list[i], list[i - 1]),
          earlier = Math.min(list[i], list[i - 1]),
          neighbors = laneNeighbors.get(later) ?? [];
        neighbors.push(earlier);
        laneNeighbors.set(later, neighbors);
      }
    }
    for (let i = 0; i < alive.length; i++) {
      const a = alive[i],
        sa = layout.byId.get(a.id),
        pa = proposed.get(a.id),
        candidates = new Set(laneNeighbors.get(i) ?? []);
      const x = Math.floor(pa.x / cellSize),
        y = Math.floor(pa.y / cellSize),
        z = Math.floor(pa.z / cellSize);
      if (alive.length <= 12) {
        for (let j = 0; j < i; j++) candidates.add(j);
      } else
        for (let dx = -1; dx <= 1; dx++)
          for (let dy = -1; dy <= 1; dy++)
            for (let dz = -1; dz <= 1; dz++) {
              const list = cells.get(x + dx + "," + (y + dy) + "," + (z + dz));
              if (list) for (const j of list) candidates.add(j);
            }
      for (const j of candidates) {
        const b = alive[j],
          sb = layout.byId.get(b.id),
          pb = proposed.get(b.id),
          same = sa.ix === sb.ix && sa.iy === sb.iy,
          front = sa.rank < sb.rank ? a : b,
          back = front === a ? b : a,
          sf = layout.byId.get(front.id),
          required = (a.collisionRadius ?? 1.1) + (b.collisionRadius ?? 1.1);
        let reverse = false;
        if (same && sa.rank !== sb.rank) {
          const direction = vec(0, 0, 1).applyQuaternion(
            rows.get(sf.rank).frame,
          );
          reverse =
            proposed
              .get(front.id)
              .clone()
              .sub(proposed.get(back.id))
              .dot(direction) <= 0;
        }
        if (reverse || pa.distanceToSquared(pb) < (required - 1e-7) ** 2) {
          const hold = back === leader ? front : back;
          if (hold !== leader) folded.add(hold.id);
        }
      }
      const key = x + "," + y + "," + z,
        list = cells.get(key) ?? [];
      list.push(i);
      cells.set(key, list);
    }
    if (metadata) metadata.folded = folded;
    if (commitFold) commitColumnFold(f, folded);
    return f.ships.map((ship) => {
      if (!ship.alive) return ship.position.clone();
      const slot = layout.byId.get(ship.id);
      if (!slot) throw Error("생존 함선의 단종진 슬롯이 없습니다: " + ship.id);
      if (ship === leader)
        return f.columnGoal?.clone() ?? ship.position.clone();
      return proposed.get(ship.id);
    });
  }
  // Goals are available immediately; movement, not interpolation of goals, forms the fleet.
  function commitColumnFold(f, folded) {
    const key = [...folded].sort().join("|");
    if (key !== (f.columnFoldKey ?? "")) {
      f.columnFoldKey = key;
      f.slotVelocityHistory = null;
    }
    f.columnFoldedIds = folded;
  }
  // A phase owns its read-only result. Callers start a new phase after references change.
  function beginSlotRead(f) {
    f.slotReadCache = null;
    f.slotReadActive = true;
  }
  function endSlotRead(f) {
    f.slotReadActive = false;
    f.slotReadCache = null;
  }
  function slots(f, commitFold = false) {
    let cache = f.slotReadActive ? f.slotReadCache : null;
    if (!cache) {
      const metadata = { folded: null },
        points =
          f.tactics.policy === "COLUMN" && f.jump?.phase !== "CHARGING"
            ? columnPathSlots(f, false, metadata) || rawSlots(f)
            : rawSlots(f);
      cache = { points, folded: metadata.folded };
      if (f.slotReadActive) f.slotReadCache = cache;
    }
    if (commitFold && cache.folded) commitColumnFold(f, cache.folded);
    return cache.points;
  }
  // Consecutive slots of the same formation are differentiated; revisions must
  // never turn reassignment into an artificial high-speed goal.
  function formationSlotVelocities(f, points, dt) {
    if (
      points.length !== f.ships.length ||
      points.some((point) => !point?.isVector3)
    )
      throw Error("함선별 진형 슬롯이 올바르지 않습니다: " + f.id);
    const previous = f.slotVelocityHistory,
      d = f.destinationIndex;
    let continuous =
      !!previous &&
      previous.tacticRevision === f.tactics.revision &&
      previous.formationRevision === (f.formationRevision ?? 0) &&
      previous.rosterRevision === (f.rosterRevision ?? 0) &&
      previous.movementRevision === f.movement.revision &&
      previous.policy === f.movement.policy &&
      previous.destX === (d?.ix ?? null) &&
      previous.destY === (d?.iy ?? null) &&
      previous.destZ === (d?.iz ?? null) &&
      previous.columnGoalFinal === f.columnGoalFinal &&
      previous.leaderId === f.columnPath?.leaderId &&
      previous.points.length === points.length;
    if (continuous)
      for (let i = 0; i < f.ships.length; i++)
        if (previous.threats[i] !== f.ships[i].evasion?.threatId) {
          continuous = false;
          break;
        }
    const velocities = points.map((point, i) =>
      continuous
        ? point.clone().sub(previous.points[i]).divideScalar(dt)
        : f.velocity.clone(),
    );
    const history = previous ?? { points: [], threats: [] };
    history.tacticRevision = f.tactics.revision;
    history.formationRevision = f.formationRevision ?? 0;
    history.rosterRevision = f.rosterRevision ?? 0;
    history.movementRevision = f.movement.revision;
    history.policy = f.movement.policy;
    history.destX = d?.ix ?? null;
    history.destY = d?.iy ?? null;
    history.destZ = d?.iz ?? null;
    history.columnGoalFinal = f.columnGoalFinal;
    history.leaderId = f.columnPath?.leaderId;
    history.points.length = points.length;
    history.threats.length = f.ships.length;
    for (let i = 0; i < points.length; i++) {
      if (history.points[i]) history.points[i].copy(points[i]);
      else history.points[i] = points[i].clone();
      history.threats[i] = f.ships[i].evasion?.threatId;
    }
    f.slotVelocityHistory = history;
    return velocities;
  }
  // During constrained movement, history describes the last resolved positions. Only
  // the leader's virtual goal may change before the next collision resolution.
  function constrainedColumnSlots(f) {
    if (!f.columnPath) updateColumnPath(f);
    return slots(f, true);
  }
  // TRACK follows a moving reference; STOP brakes against a fixed destination.

  return {
    dimensions,
    grid,
    SPACING_LEVELS,
    FORMATION_CONFIG,
    effectiveSpacing,
    columnDimensions,
    columnLayout,
    columnLeader,
    sizeForSpacing,
    validateSize,
    rawSlotsInOrder,
    assignSlots,
    rawSlots,
    chooseDefenseRotation,
    updateColumnPath,
    sampleColumnPath,
    columnPathSlots,
    slots,
    beginSlotRead,
    endSlotRead,
    formationSlotVelocities,
    constrainedColumnSlots,
  };
}
