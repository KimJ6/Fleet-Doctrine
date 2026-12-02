// Earliest segment / sphere hit, including initial overlap. Relative motion handles moving targets.
export function segmentSphere(start, end, center, radius) {
  const dx = end.x - start.x,
    dy = end.y - start.y,
    dz = end.z - start.z,
    mx = start.x - center.x,
    my = start.y - center.y,
    mz = start.z - center.z,
    c = mx * mx + my * my + mz * mz - radius * radius;
  if (c <= 0) return 0;
  const a = dx * dx + dy * dy + dz * dz;
  if (a < 1e-12) return null;
  const b = mx * dx + my * dy + mz * dz,
    disc = b * b - a * c;
  if (disc < 0) return null;
  const t = (-b - Math.sqrt(disc)) / a;
  return t >= 0 && t <= 1 ? t : null;
}
// Compare-only A0/D are retained; A1 is the default. Sort actual hits by ID to preserve A0's tolerance rule.
export function findFirstContact(index, shot, end, algorithm, stats) {
  const candidates =
    algorithm === "A0"
      ? index.segment(shot.position, end, shot.radius)
      : algorithm === "D"
        ? index.segmentDDA(shot.position, end, shot.radius)
        : index.segmentUnsorted(shot.position, end, shot.radius);
  let first = null;
  const hits = algorithm === "A0" ? null : [];
  for (const receiver of candidates) {
    stats.rayCandidates++;
    if (receiver.id === shot.ownerShipId) continue;
    stats.sphereTests = (stats.sphereTests || 0) + 1;
    const fraction = segmentSphere(
      shot.position,
      end,
      receiver.position,
      shot.radius + (receiver.collisionRadius ?? 1.1),
    );
    if (fraction === null) continue;
    stats.spherePasses = (stats.spherePasses || 0) + 1;
    const hit = { fraction, ship: receiver };
    if (hits) hits.push(hit);
    else if (
      !first ||
      fraction < first.fraction - 1e-9 ||
      (Math.abs(fraction - first.fraction) <= 1e-9 &&
        receiver.id.localeCompare(first.ship.id) < 0)
    )
      first = hit;
  }
  if (hits) {
    if (hits.length > 1)
      hits.sort((a, b) => a.ship.id.localeCompare(b.ship.id));
    for (const hit of hits)
      if (
        !first ||
        hit.fraction < first.fraction - 1e-9 ||
        (Math.abs(hit.fraction - first.fraction) <= 1e-9 &&
          hit.ship.id.localeCompare(first.ship.id) < 0)
      )
        first = hit;
  }
  return first;
}

// Finite segment vs axis-expanded local box; the reciprocal is shared across boxes.
export function segmentExpandedBox(
  ox,
  oy,
  oz,
  dx,
  dy,
  dz,
  ix,
  iy,
  iz,
  box,
  r,
  limit = 1,
) {
  let lo = 0,
    hi = Math.min(1, limit),
    a,
    b,
    mn,
    mx;
  mn = box[0] - r;
  mx = box[3] + r;
  if (dx === 0) {
    if (ox < mn || ox > mx) return null;
  } else {
    a = Number.isFinite(ix) ? (mn - ox) * ix : (mn - ox) / dx;
    b = Number.isFinite(ix) ? (mx - ox) * ix : (mx - ox) / dx;
    if (a > b) {
      const t = a;
      a = b;
      b = t;
    }
    lo = Math.max(lo, a);
    hi = Math.min(hi, b);
    if (lo > hi) return null;
  }
  mn = box[1] - r;
  mx = box[4] + r;
  if (dy === 0) {
    if (oy < mn || oy > mx) return null;
  } else {
    a = Number.isFinite(iy) ? (mn - oy) * iy : (mn - oy) / dy;
    b = Number.isFinite(iy) ? (mx - oy) * iy : (mx - oy) / dy;
    if (a > b) {
      const t = a;
      a = b;
      b = t;
    }
    lo = Math.max(lo, a);
    hi = Math.min(hi, b);
    if (lo > hi) return null;
  }
  mn = box[2] - r;
  mx = box[5] + r;
  if (dz === 0) {
    if (oz < mn || oz > mx) return null;
  } else {
    a = Number.isFinite(iz) ? (mn - oz) * iz : (mn - oz) / dz;
    b = Number.isFinite(iz) ? (mx - oz) * iz : (mx - oz) / dz;
    if (a > b) {
      const t = a;
      a = b;
      b = t;
    }
    lo = Math.max(lo, a);
    hi = Math.min(hi, b);
    if (lo > hi) return null;
  }
  return lo;
}

const scratchShips = [],
  scratchFractions = [],
  TIE_EPS = 1e-9;
// A0/A1/D only choose the broad phase; all use the same compound geometry.
export function findFirstCompoundContact(
  index,
  shot,
  end,
  algorithm,
  stats,
  options,
) {
  const prune = options?.prune !== false,
    reference = options?.reference === true;
  const r = shot.radius;
  if (
    !Number.isFinite(r) ||
    r < 0 ||
    !Number.isFinite(shot.range) ||
    shot.range <= 0
  )
    throw Error("공격 반경 또는 사거리가 올바르지 않습니다.");
  const start = shot.position,
    dx = end.x - start.x,
    dy = end.y - start.y,
    dz = end.z - start.z;
  if (
    !Number.isFinite(start.x) ||
    !Number.isFinite(start.y) ||
    !Number.isFinite(start.z) ||
    !Number.isFinite(dx) ||
    !Number.isFinite(dy) ||
    !Number.isFinite(dz)
  )
    throw Error("공격 선분이 올바르지 않습니다.");
  const q = Math.sqrt(3) * r + 1e-6 * Math.max(1, r);
  const candidates = reference
    ? index
    : algorithm === "A0"
      ? index.segment(start, end, q)
      : algorithm === "D"
        ? index.segmentDDA(start, end, q)
        : index.segmentUnsorted(start, end, q);
  let min = Infinity;
  scratchShips.length = 0;
  scratchFractions.length = 0;
  for (const ship of candidates) {
    stats.rayCandidates = (stats.rayCandidates || 0) + 1;
    if (ship.id === shot.ownerShipId || ship.alive === false) continue;
    const profile = ship.colliderProfile;
    if (!profile) throw Error("함선 피격 프로필이 없습니다: " + ship.id);
    if (!reference) {
      stats.sphereTests = (stats.sphereTests || 0) + 1;
      // Very short valid segments cannot safely use segmentSphere's movement epsilon.
      const u =
        dx * dx + dy * dy + dz * dz < 1e-12
          ? 0
          : segmentSphere(
              start,
              end,
              ship.position,
              profile.hitBroadRadius + q,
            );
      if (u === null) continue;
      stats.spherePasses = (stats.spherePasses || 0) + 1;
      if (prune && u > min + TIE_EPS) {
        stats.prunedByLowerBound = (stats.prunedByLowerBound || 0) + 1;
        continue;
      }
    }
    stats.localTransforms = (stats.localTransforms || 0) + 1;
    const qx = ship.rotation.x,
      qy = ship.rotation.y,
      qz = ship.rotation.z,
      qw = ship.rotation.w;
    const x = start.x - ship.position.x,
      y = start.y - ship.position.y,
      z = start.z - ship.position.z;
    let ax = qw * x - qy * z + qz * y,
      ay = qw * y - qz * x + qx * z,
      az = qw * z - qx * y + qy * x,
      aw = qx * x + qy * y + qz * z;
    const ox = ax * qw + aw * qx + ay * qz - az * qy,
      oy = ay * qw + aw * qy + az * qx - ax * qz,
      oz = az * qw + aw * qz + ax * qy - ay * qx;
    ax = qw * dx - qy * dz + qz * dy;
    ay = qw * dy - qz * dx + qx * dz;
    az = qw * dz - qx * dy + qy * dx;
    aw = qx * dx + qy * dy + qz * dz;
    const lx = ax * qw + aw * qx + ay * qz - az * qy,
      ly = ay * qw + aw * qy + az * qx - ax * qz,
      lz = az * qw + aw * qz + ax * qy - ay * qx;
    const ix = 1 / lx,
      iy = 1 / ly,
      iz = 1 / lz;
    let hit = Infinity;
    for (const box of profile.boxes) {
      stats.boxTests = (stats.boxTests || 0) + 1;
      const u = segmentExpandedBox(
        ox,
        oy,
        oz,
        lx,
        ly,
        lz,
        ix,
        iy,
        iz,
        box,
        r,
        reference || !prune
          ? Math.min(1, hit)
          : Math.min(1, hit, min + TIE_EPS),
      );
      if (u !== null) {
        hit = Math.min(hit, u);
        if (hit === 0) break;
      }
    }
    if (Number.isFinite(hit)) {
      stats.compoundHits = (stats.compoundHits || 0) + 1;
      min = Math.min(min, hit);
      scratchShips.push(ship);
      scratchFractions.push(hit);
    }
  }
  let firstShip = null,
    firstFraction = 0;
  for (let i = 0; i < scratchShips.length; i++)
    if (
      scratchFractions[i] <= min + TIE_EPS &&
      (!firstShip || scratchShips[i].id.localeCompare(firstShip.id) < 0)
    ) {
      firstShip = scratchShips[i];
      firstFraction = scratchFractions[i];
    }
  scratchShips.length = 0;
  scratchFractions.length = 0;
  return firstShip ? { ship: firstShip, fraction: firstFraction } : null;
}
