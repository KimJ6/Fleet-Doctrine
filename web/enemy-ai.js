// Enemy planning uses copied public observations and never mutates the simulation.
export const AI_CONFIG = Object.freeze({
  horizon: 90,
  dt: 1,
  fireRefresh: 5,
  baseU: 0.65,
  riskOwn: 0.45,
  riskOther: 0.85,
  assetWeight: 0.6,
  riskPenalty: 0.4,
  terminalSeconds: 15,
  terminalCap: 60,
  progressFactor: 0.25,
  progressPerOperation: 15,
  progressPerPlan: 30,
  switchMargin: 15,
  jumpMargin: 30,
  maxPasses: 4,
  maxForecastPairs: 64,
  maxCandidates: 4,
  maxWeaponChecks: 1000000,
});
const point = (p) => ({ x: p.x, y: p.y, z: p.z });
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
const inside = (p, z) =>
  p.x >= z.min.x &&
  p.x <= z.max.x &&
  p.y >= z.min.y &&
  p.y <= z.max.y &&
  p.z >= z.min.z &&
  p.z <= z.max.z;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export function createProfiles(balance, radii, directions) {
  const result = {};
  if (!balance) return result;
  for (const [id, spec] of balance.shipSpecs) {
    if (!spec.enabled) continue;
    const mounts = [];
    for (const [weaponId, mount] of balance.mountsByShip.get(id) ?? []) {
      const w = mount.type,
        pulses =
          w.effect === "RAY" ? Math.ceil(w.durationTicks / w.intervalTicks) : 1;
      const direction = directions?.get(id)?.get(weaponId),
        groups = direction?.groups ?? null;
      let lookup = null;
      if (groups?.length && mount.kind !== "fixed" && !direction?.fixed) {
        lookup = [];
        for (let el = 0; el < 13; el++)
          for (let az = 0; az < 24; az++) {
            const e = ((el - 6) * Math.PI) / 12,
              a = (az * Math.PI) / 12,
              v = [
                Math.sin(a) * Math.cos(e),
                Math.sin(e),
                Math.cos(a) * Math.cos(e),
              ];
            let best = 0;
            for (const group of groups) {
              let n = 0;
              for (const d of group)
                if (
                  v[0] * d[0] + v[1] * d[1] + v[2] * d[2] >=
                  Math.cos(Math.PI / 6)
                )
                  n++;
              best = Math.max(best, n);
            }
            lookup.push(best / Math.max(1, mount.muzzles));
          }
      }
      mounts.push({
        id: weaponId,
        kind: direction?.fixed ? "fixed" : mount.kind,
        muzzles: mount.muzzles,
        range: w.range,
        dps: (mount.muzzles * w.damage * pulses) / w.cooldown,
        groups,
        lookup,
        origins: direction?.origins ?? null,
      });
    }
    result[id] = {
      id,
      price: spec.price,
      hp: spec.max_hp,
      shield: spec.max_shield,
      speed: spec.forward_speed,
      maneuver: { ...spec.maneuver },
      radius: radii?.get(id) ?? 1.1,
      mounts,
      directionalSource: mounts.every((m) => m.groups?.length)
        ? "model-samples"
        : "fallback",
      uncertain: mounts.some((m) => !m.groups?.length),
    };
  }
  return result;
}
export function capturePublicFleets(state) {
  return state.fleets
    .filter((f) => f.team === "ALLY")
    .map((f) => ({
      id: f.id,
      team: f.team,
      ships: f.ships
        .filter((s) => s.alive && s.fieldActive !== false)
        .map((s) => ({
          id: s.id,
          alive: true,
          fieldActive: true,
          shipType: s.shipType,
          position: point(s.position),
          rotation: s.rotation
            ? {
                x: s.rotation.x,
                y: s.rotation.y,
                z: s.rotation.z,
                w: s.rotation.w,
              }
            : null,
        })),
    }))
    .filter((f) => f.ships.length);
}
export function collectObservation(
  state,
  balance,
  profiles,
  turn,
  bounds,
  toWorld = null,
) {
  const fleets = [];
  const observedFleets = state.enemyPublicSnapshot
    ? [
        ...state.fleets.filter((f) => f.team === "ENEMY"),
        ...state.enemyPublicSnapshot,
      ]
    : state.fleets;
  for (const f of observedFleets) {
    const own = f.team === "ENEMY",
      ships = f.ships
        .filter((s) => s.alive && (own || s.fieldActive !== false))
        .map((s) => {
          const p = profiles[s.shipType] ?? profiles.LC01;
          return {
            id: s.id,
            type: s.shipType,
            team: f.team,
            position: point(s.position),
            rotation: s.rotation
              ? {
                  x: s.rotation.x,
                  y: s.rotation.y,
                  z: s.rotation.z,
                  w: s.rotation.w,
                }
              : null,
            hp: own ? s.hp : (p?.hp ?? s.maxHp),
            shield: own ? s.shield : (p?.shield ?? s.maxShield),
            velocity: own && s.velocity ? point(s.velocity) : null,
            active: s.fieldActive !== false,
            charging: own && s.jumpState === "CHARGING",
            lastDamageTime: own ? (s.lastDamageTime ?? -1e9) : null,
            profile: p,
          };
        });
    if (!ships.length && !(own && f.emptyDraft)) continue;
    const pos = own
      ? point(f.anchor)
      : {
          x: ships.reduce((n, s) => n + s.position.x, 0) / ships.length,
          y: ships.reduce((n, s) => n + s.position.y, 0) / ships.length,
          z: ships.reduce((n, s) => n + s.position.z, 0) / ships.length,
        };
    const previous = !own ? state.enemyAiMemory?.publicPositions?.[f.id] : null,
      observedVelocity = previous
        ? {
            x: (pos.x - previous.x) / 30,
            y: (pos.y - previous.y) / 30,
            z: (pos.z - previous.z) / 30,
          }
        : null,
      jump =
        own && f.jump && !["FAILED", "COMPLETE"].includes(f.jump.phase)
          ? {
              phase: f.jump.phase,
              turnId: f.jump.turnId,
              destination: f.jump.destination
                ? point(f.jump.destination)
                : null,
              origin: f.jump.origin ? point(f.jump.origin) : null,
              returnOnly: !!f.jump.returnOnly,
            }
          : null;
    fleets.push({
      id: f.id,
      team: f.team,
      position: pos,
      observedVelocity,
      ships,
      jump,
      locked: !!jump,
      draft: own && !!f.emptyDraft,
      policy: own ? f.tactics.policy : null,
      move: own && f.destinationIndex ? point(f.destination) : null,
      patrol:
        own && toWorld && f.movement?.policy === "PATROL"
          ? f.movement.patrolPoints.map((p) => point(toWorld(p)))
          : null,
      patrolIndex: own ? (f.movement?.activeIndex ?? 0) : 0,
    });
  }
  const zones = (state.zones ?? []).map((z) => ({
    id: z.id,
    type: z.type,
    affinity: z.affinity,
    owner: z.ownerFaction,
    captureFaction: z.captureFaction,
    progress: z.captureProgress,
    min: point(z.min),
    max: point(z.max),
    center: {
      x: (z.min.x + z.max.x) / 2,
      y: (z.min.y + z.max.y) / 2,
      z: (z.min.z + z.max.z) / 2,
    },
  }));
  const reserves = state.reserves
    .filter(
      (r) => r.team === "ENEMY" && ["OWNED", "ASSIGNED"].includes(r.status),
    )
    .map((r) => ({
      id: r.id,
      type: r.typeId,
      status: r.status,
      fleetId: r.fleetId,
    }));
  const previousScore = state.enemyAiMemory?.lastPublicScores?.ALLY,
    observedIncome =
      previousScore == null
        ? null
        : Math.max(0, (state.scores.ALLY - previousScore) / 30),
    observedOwned = zones.filter(
      (z) => z.type !== "HOME" && z.owner === "ALLY",
    ).length,
    peakFactor = balance?.rules.home_maximum_factor ?? 0.5,
    estimatedPeak =
      observedIncome == null || peakFactor <= 0
        ? observedOwned
        : Math.max(
            observedOwned,
            Math.floor(
              (observedIncome -
                (balance?.rules.home_base_income ?? 2) -
                observedOwned *
                  ((balance?.rules.zone_income ?? 1) +
                    (balance?.rules.home_owned_factor ?? 0.5))) /
                peakFactor,
            ),
          );
  const ownAssetIds = [
    ...new Set([
      ...state.fleets
        .filter((f) => f.team === "ENEMY")
        .flatMap((f) =>
          [...f.ships, ...(f.stagedShips ?? [])]
            .filter((s) => s.alive)
            .map((s) => s.id),
        ),
      ...reserves.map((r) => r.id),
    ]),
  ];
  return {
    turn,
    time: state.time,
    publicIncome: { ALLY: observedIncome },
    bounds: bounds ? { min: point(bounds.min), max: point(bounds.max) } : null,
    ownAssetIds,
    scores: { ENEMY: state.scores.ENEMY, ALLY: state.scores.ALLY },
    peaks: {
      ENEMY: state.zoneMaximum?.ENEMY ?? 0,
      ALLY: Math.max(
        state.enemyAiMemory?.opponentPeak ?? 0,
        Math.min(zones.length, estimatedPeak),
      ),
    },
    zones,
    fleets,
    reserves,
    profiles,
    rules: {
      victory: balance?.rules.victory_score ?? 10000,
      captureNormal: balance?.rules.capture_normal_sec ?? 10,
      captureEnhanced: balance?.rules.capture_enhanced_sec ?? 30,
      captureHome: balance?.rules.capture_home_sec ?? 60,
      enhancedShieldMultiplier: balance?.rules.enhanced_shield_multiplier ?? 2,
      homeShieldMultiplier: balance?.rules.home_shield_multiplier ?? 3,
      enhancedCombatEfficiency:
        balance?.rules.enhanced_combat_shield_efficiency ?? 0.5,
      homeCombatEfficiency: balance?.rules.home_combat_shield_efficiency ?? 0.5,
      zoneIncome: balance?.rules.zone_income ?? 1,
      homeBase: balance?.rules.home_base_income ?? 2,
      owned: balance?.rules.home_owned_factor ?? 0.5,
      peak: balance?.rules.home_maximum_factor ?? 0.5,
      shield: balance?.rules.shield_regen_per_sec ?? 5,
      hull: balance?.rules.home_hull_regen_per_sec ?? 10,
      repair: balance?.rules.repair_delay_sec ?? 5,
      maxOwned: balance?.rules.max_owned ?? 64,
    },
    unknown: [
      "opponent hp/shield estimated at full",
      ...(Object.values(profiles).some((p) => p.uncertain)
        ? ["some directional mounts use fallback"]
        : []),
      "self-hull and friendly occlusion approximated by spheres",
      "future purchases and orders hidden",
      "observed score change may include spending",
    ],
  };
}
function speed(f, target) {
  const d = dist(f.position, target);
  if (d < 1e-8) return 0;
  const dy = Math.abs(target.y - f.position.y) / d,
    h = Math.hypot(target.x - f.position.x, target.z - f.position.z) / d;
  const participants = f.ships.filter((s) => s.active && s.hp > 0);
  return Math.min(
    ...(participants.length ? participants : f.ships).map((s) => {
      const p = s.profile;
      if (!p) return 1;
      const m = p.maneuver ?? {},
        pitch = ((m.max_pitch_angle ?? 25) * Math.PI) / 180,
        vertical = m.max_vertical_speed ?? p.speed * 0.5;
      if (h < 0.01) return vertical * 0.8;
      const theta = Math.min(Math.atan2(dy, h), pitch),
        forward = h / Math.cos(theta),
        aux = Math.abs(dy - h * Math.tan(theta));
      return (
        0.8 *
        Math.min(
          p.speed,
          p.speed / forward,
          aux > 1e-6 ? vertical / aux : Infinity,
        )
      );
    }),
  );
}
function travelETA(f, target) {
  const d = dist(f.position, target),
    v = speed(f, target);
  if (d < 0.01) return 0;
  if (!Number.isFinite(v) || v <= 0) return Infinity;
  const ships = f.ships.filter((s) => s.active && s.hp > 0),
    turn = Math.max(
      0,
      ...ships.map((s) => {
        if (!s.rotation) return 1;
        const q = s.rotation,
          fx = 2 * (q.x * q.z + q.w * q.y),
          fy = 2 * (q.y * q.z - q.w * q.x),
          fz = 1 - 2 * (q.x * q.x + q.y * q.y),
          dx = target.x - f.position.x,
          dy = target.y - f.position.y,
          dz = target.z - f.position.z,
          desired = Math.atan2(dx, dz),
          angle = Math.abs(
            Math.atan2(
              Math.sin(desired - Math.atan2(fx, fz)),
              Math.cos(desired - Math.atan2(fx, fz)),
            ),
          ),
          m = s.profile?.maneuver ?? {},
          yawRate = Math.max(0.05, m.max_yaw_rate ?? 0.8),
          yawAccel = Math.max(0.05, m.max_yaw_acceleration ?? 0.8),
          pitchLimit =
            m.max_pitch_radians ?? ((m.max_pitch_angle ?? 25) * Math.PI) / 180,
          pitch = Math.abs(
            clamp(Math.atan2(dy, Math.hypot(dx, dz)), -pitchLimit, pitchLimit) -
              Math.asin(clamp(fy, -1, 1)),
          ),
          time = (a, r, acc) =>
            a <= (r * r) / acc ? 2 * Math.sqrt(a / acc) : a / r + r / acc;
        return Math.max(
          time(angle, yawRate, yawAccel),
          time(
            pitch,
            Math.max(0.05, m.max_pitch_rate ?? 0.5),
            Math.max(0.05, m.max_pitch_acceleration ?? 0.5),
          ),
        );
      }),
    ),
    acc = Math.max(
      0.01,
      0.8 *
        Math.min(
          ...ships.map((s) => s.profile?.maneuver?.forward_acceleration ?? 1),
        ),
    ),
    brake = Math.max(
      0.01,
      Math.min(
        ...ships.map(
          (s) => s.profile?.maneuver?.normal_brake_deceleration ?? 1,
        ),
      ),
    ),
    peak = Math.min(v, Math.sqrt((2 * d) / (1 / acc + 1 / brake)));
  return (
    turn +
    peak / acc +
    peak / brake +
    Math.max(0, d - (peak * peak) / (2 * acc) - (peak * peak) / (2 * brake)) /
      peak
  );
}
function formationDelay(f, policy) {
  if (!policy || policy === (f.oldPolicy ?? f.policy)) return 0;
  const active = f.ships.filter((s) => s.active && s.hp > 0);
  if (active.length < 2) return 0;
  const spread = Math.max(...active.map((s) => dist(s.position, f.position))),
    aux = Math.min(
      ...active.map(
        (s) =>
          s.profile?.maneuver?.max_auxiliary_speed ??
          (s.profile?.speed ?? 1) * 0.3,
      ),
    );
  return Math.min(15, spread / Math.max(0.1, aux));
}
function captureSeconds(z, r, faction = z.captureFaction) {
  return z.type === "HOME"
    ? (r.captureHome ?? 60)
    : z.type === "ENHANCED"
      ? faction && faction === z.affinity
        ? (r.captureNormal ?? r.capture ?? 10)
        : (r.captureEnhanced ?? 30)
      : (r.captureNormal ?? r.capture ?? 10);
}
function zoneAnalysis(obs) {
  return obs.zones.map((z) => {
    const own = obs.fleets.filter(
        (f) => f.team === "ENEMY" && !f.draft && f.ships.some((s) => s.active),
      ),
      other = obs.fleets.filter(
        (f) => f.team === "ALLY" && f.ships.some((s) => s.active),
      ),
      ownEta = Math.min(Infinity, ...own.map((f) => travelETA(f, z.center))),
      enemyEta = Math.min(
        Infinity,
        ...other.map((f) => travelETA(f, z.center)),
      ),
      remaining =
        (z.captureFaction === "ALLY" ? 1 - z.progress : 1) *
        captureSeconds(z, obs.rules, "ALLY");
    return {
      ...z,
      ownEta,
      enemyEta,
      deadline: enemyEta + remaining,
      threatened: enemyEta < 45 || z.captureFaction === "ALLY",
    };
  });
}
function riskAssignments(fleets, zones, commands) {
  const allies = fleets.filter(
      (f) => f.team === "ALLY" && f.ships.some((s) => s.active && s.hp > 0),
    ),
    targets = [];
  for (const z of zones) {
    const hostile = Object.values(commands).filter(
      (c) => c?.zone === z.id || (c?.target && dist(c.target, z.center) < 12),
    ).length;
    if (z.type === "HOME" && z.affinity === "ALLY" && hostile)
      targets.push({ z, priority: 0, limit: 2 });
    else if (z.owner === "ALLY" && hostile)
      targets.push({ z, priority: 1, limit: 2 });
  }
  const home = zones.find((z) => z.type === "HOME" && z.affinity === "ENEMY");
  if (home) targets.push({ z: home, priority: 2, limit: 1 });
  targets.sort(
    (a, b) => a.priority - b.priority || a.z.id.localeCompare(b.z.id),
  );
  const assigned = new Map(),
    remaining = new Set(allies);
  for (const { z, limit } of targets) {
    for (let n = 0; n < limit && remaining.size; n++) {
      const f = [...remaining].sort(
        (a, b) =>
          travelETA(a, z.center) - travelETA(b, z.center) ||
          a.id.localeCompare(b.id),
      )[0];
      if (!f || travelETA(f, z.center) > 90) break;
      assigned.set(f.id, z.center);
      remaining.delete(f);
    }
  }
  return assigned;
}
function income(zones, team, peak, rules) {
  let n = 0,
    c = 0;
  for (const z of zones)
    if (z.type !== "HOME" && z.owner === team) {
      c++;
      if (!z.incomeBlocked) n++;
    }
  return (
    n * rules.zoneIncome +
    rules.homeBase +
    rules.owned * c +
    rules.peak * Math.max(peak, c)
  );
}
function aimFraction(mount, ship, target, risk) {
  if (!mount.groups?.length || !ship.rotation)
    return mount.kind === "fixed"
      ? 0
      : risk
        ? ship.team === "ENEMY"
          ? 0.25
          : 1
        : 0.5;
  const q = ship.rotation,
    dx = target.position.x - ship.position.x,
    dy = target.position.y - ship.position.y,
    dz = target.position.z - ship.position.z,
    len = Math.hypot(dx, dy, dz);
  if (len < 1e-8) return 0;
  const x = dx / len,
    y = dy / len,
    z = dz / len,
    tx = 2 * (-q.y * z + q.z * y),
    ty = 2 * (-q.z * x + q.x * z),
    tz = 2 * (-q.x * y + q.y * x),
    local = [
      x + q.w * tx + (-q.y * tz + q.z * ty),
      y + q.w * ty + (-q.z * tx + q.x * tz),
      z + q.w * tz + (-q.x * ty + q.y * tx),
    ],
    threshold = mount.kind === "fixed" ? 0.995 : Math.cos(Math.PI / 6);
  if (mount.lookup) {
    const az =
        ((Math.round((Math.atan2(local[0], local[2]) * 12) / Math.PI) % 24) +
          24) %
        24,
      el = clamp(
        Math.round((Math.asin(clamp(local[1], -1, 1)) * 12) / Math.PI) + 6,
        0,
        12,
      );
    return mount.lookup[el * 24 + az];
  }
  let best = 0;
  for (const group of mount.groups) {
    let n = 0;
    for (const d of group)
      if (local[0] * d[0] + local[1] * d[1] + local[2] * d[2] >= threshold) n++;
    best = Math.max(best, n);
  }
  return best / Math.max(1, mount.muzzles);
}
function orientForTravel(ship, dx, dy, dz) {
  const q = ship.rotation;
  if (!q) return;
  const yaw = Math.atan2(dx, dz),
    pitch = Math.atan2(dy, Math.hypot(dx, dz)),
    sy = Math.sin(yaw / 2),
    cy = Math.cos(yaw / 2),
    sp = Math.sin(pitch / 2),
    cp = Math.cos(pitch / 2),
    target = { x: -cy * sp, y: sy * cp, z: sy * sp, w: cy * cp };
  let dot = q.x * target.x + q.y * target.y + q.z * target.z + q.w * target.w;
  if (dot < 0) {
    dot = -dot;
    for (const k of ["x", "y", "z", "w"]) target[k] = -target[k];
  }
  const angle = 2 * Math.acos(clamp(dot, -1, 1)),
    rate = Math.max(0.05, ship.profile?.maneuver?.max_yaw_rate ?? 0.8),
    t = angle < 1e-6 ? 1 : Math.min(1, rate / angle),
    v = {
      x: q.x + (target.x - q.x) * t,
      y: q.y + (target.y - q.y) * t,
      z: q.z + (target.z - q.z) * t,
      w: q.w + (target.w - q.w) * t,
    },
    length = Math.hypot(v.x, v.y, v.z, v.w) || 1;
  ship.rotation = {
    x: v.x / length,
    y: v.y / length,
    z: v.z / length,
    w: v.w / length,
  };
}
function muzzleOrigin(ship, mount, index = 0) {
  const list = mount.origins;
  if (!list?.length || !ship.rotation) return ship.position;
  const v = list[index] ?? list[0],
    q = ship.rotation,
    x = v[0],
    y = v[1],
    z = v[2],
    tx = 2 * (q.y * z - q.z * y),
    ty = 2 * (q.z * x - q.x * z),
    tz = 2 * (q.x * y - q.y * x);
  return {
    x: ship.position.x + x + q.w * tx + q.y * tz - q.z * ty,
    y: ship.position.y + y + q.w * ty + q.z * tx - q.x * tz,
    z: ship.position.z + z + q.w * tz + q.x * ty - q.y * tx,
  };
}
function selfHullBlocks(ship, start, target) {
  const r = ship.profile?.radius ?? 1.1,
    x = start.x - ship.position.x,
    y = start.y - ship.position.y,
    z = start.z - ship.position.z,
    d2 = x * x + y * y + z * z;
  if (d2 <= r * r) return false;
  const dx = target.position.x - start.x,
    dy = target.position.y - start.y,
    dz = target.position.z - start.z,
    n = dx * dx + dy * dy + dz * dz;
  if (!n) return false;
  const t = clamp(-(x * dx + y * dy + z * dz) / n, 0, 1);
  return (
    (x + dx * t) ** 2 + (y + dy * t) ** 2 + (z + dz * t) ** 2 < r * r * 0.64
  );
}
function friendlyBlocks(shooter, target, ships, start = shooter.position) {
  const dx = target.position.x - start.x,
    dy = target.position.y - start.y,
    dz = target.position.z - start.z,
    length = dx * dx + dy * dy + dz * dz;
  if (length < 1e-8) return false;
  for (const other of ships) {
    if (
      other === shooter ||
      other.team !== shooter.team ||
      !other.active ||
      other.hp <= 0
    )
      continue;
    const x = other.position.x - start.x,
      y = other.position.y - start.y,
      z = other.position.z - start.z,
      t = (x * dx + y * dy + z * dz) / length;
    if (t <= 0 || t >= 1) continue;
    const radius = other.profile?.radius ?? 1.1;
    if (
      (x - dx * t) ** 2 + (y - dy * t) ** 2 + (z - dz * t) ** 2 <
      radius * radius
    )
      return true;
  }
  return false;
}
function assets(ships) {
  let total = 0;
  for (const s of ships)
    if (s.hp > 0) {
      const p = s.profile;
      if (p)
        total +=
          p.price *
          (0.35 +
            (p.shield > 0 ? 0.5 : 0.65) * clamp(s.hp / p.hp, 0, 1) +
            (p.shield > 0 ? 0.15 * clamp(s.shield / p.shield, 0, 1) : 0));
    }
  return total;
}
// Coarse, bounded destination check; the authoritative placement still decides at arrival.
function forecastArrival(f, target, all, bounds) {
  const offsets = [
    [0, 0, 0],
    [8, 0, 0],
    [-8, 0, 0],
    [0, 0, 8],
    [0, 0, -8],
    [0, 8, 0],
    [0, -8, 0],
    [16, 0, 0],
    [-16, 0, 0],
    [0, 0, 16],
    [0, 0, -16],
  ];
  for (const [x, y, z] of offsets) {
    const center = { x: target.x + x, y: target.y + y, z: target.z + z },
      dx = center.x - f.position.x,
      dy = center.y - f.position.y,
      dz = center.z - f.position.z;
    let valid = true;
    for (const s of f.ships) {
      if (s.hp <= 0) continue;
      const p = {
          x: s.position.x + dx,
          y: s.position.y + dy,
          z: s.position.z + dz,
        },
        r = s.profile?.radius ?? 1.1;
      if (
        bounds &&
        ["x", "y", "z"].some(
          (k) => p[k] - r < bounds.min[k] || p[k] + r > bounds.max[k],
        )
      ) {
        valid = false;
        break;
      }
      if (
        all.some(
          (o) =>
            !f.ships.includes(o) &&
            o.active &&
            o.hp > 0 &&
            dist(p, o.position) < r + (o.profile?.radius ?? 1.1),
        )
      ) {
        valid = false;
        break;
      }
    }
    if (valid) return center;
  }
  return null;
}
export function forecast(obs, commands, risk = false, budget = { checks: 0 }) {
  const zones = obs.zones.map((z) => ({ ...z })),
    fleets = obs.fleets.map((f) => ({
      ...f,
      position: { ...f.position },
      ships: f.ships.map((s) => ({
        ...s,
        position: { ...s.position },
        lastHit: s.lastDamageTime == null ? -1e6 : s.lastDamageTime - obs.time,
      })),
    })),
    all = fleets.flatMap((f) => f.ships),
    scores = { ...obs.scores },
    peaks = { ...obs.peaks },
    starts = {
      ENEMY: assets(all.filter((s) => s.team === "ENEMY")),
      ALLY: assets(all.filter((s) => s.team === "ALLY")),
    };
  let result = 0,
    ended = 90,
    early = 0,
    terminated = false,
    jumpFailed = false,
    scoreAt30 = null,
    damage = new Map(),
    shots = [];
  const reactions = risk ? riskAssignments(fleets, zones, commands) : new Map();
  for (const f of fleets) {
    let cmd = commands[f.id];
    if (f.team === "ALLY") {
      const v = f.observedVelocity,
        speedSeen = v ? Math.hypot(v.x, v.y, v.z) : 0,
        candidate = zones.filter(
          (z) => z.type !== "HOME" && z.owner !== "ALLY",
        ),
        forward =
          speedSeen > 0.05
            ? candidate.filter(
                (z) =>
                  (z.center.x - f.position.x) * v.x +
                    (z.center.y - f.position.y) * v.y +
                    (z.center.z - f.position.z) * v.z >
                  0,
              )
            : candidate;
      const z = (forward.length ? forward : candidate).sort(
        (a, b) =>
          dist(f.position, a.center) - dist(f.position, b.center) ||
          a.id.localeCompare(b.id),
      )[0];
      cmd = z ? { target: z.center, policy: "COLUMN" } : null;
      if (risk && reactions.has(f.id)) {
        cmd = { target: reactions.get(f.id), policy: "LINE" };
        f.reactionUntil = 5;
      }
    }
    const publicJump = (obs.publicJumpNotices ?? []).find(
      (j) => j.fleetId === f.id && j.turn === obs.turn,
    );
    f.pendingArrival =
      f.jump &&
      [
        "IN_TRANSIT",
        "ARRIVAL_PENDING",
        "RETURN_WAIT",
        "RETURN_PENDING",
        "ARRIVING",
      ].includes(f.jump.phase);
    f.jumpCommand = !!publicJump || (f.team === "ENEMY" && !!cmd?.jump);
    f.oldPolicy = f.policy;
    f.policy = cmd?.policy ?? "COLUMN";
    f.original = f.position;
    f.goal =
      publicJump?.destination ??
      (f.pendingArrival ? f.jump?.destination : null) ??
      cmd?.target ??
      f.position;
    f.patrol = cmd?.patrol ?? null;
    f.patrolIndex = cmd?.patrolIndex ?? 0;
    f.moveSpeed = speed(f, f.goal);
    f.turnUntil = Math.min(
      30,
      Math.max(
        0,
        travelETA(f, f.goal) -
          dist(f.position, f.goal) / Math.max(0.01, f.moveSpeed),
      ) + formationDelay(f, f.policy),
    );
    const travelDistance = dist(f.position, f.goal) || 1;
    f.currentSpeed = Math.min(
      f.moveSpeed,
      Math.max(
        0,
        ...f.ships.map((s) =>
          s.velocity
            ? (s.velocity.x * (f.goal.x - f.position.x) +
                s.velocity.y * (f.goal.y - f.position.y) +
                s.velocity.z * (f.goal.z - f.position.z)) /
              travelDistance
            : 0,
        ),
      ),
    );
    f.accel = Math.max(
      0.01,
      0.8 *
        Math.min(
          ...f.ships.map((s) => s.profile?.maneuver?.forward_acceleration ?? 1),
        ),
    );
    f.brake = Math.max(
      0.01,
      Math.min(
        ...f.ships.map(
          (s) => s.profile?.maneuver?.normal_brake_deceleration ?? 1,
        ),
      ),
    );
  }
  for (let t = 0; t < 90; t++) {
    for (const f of fleets)
      for (const s of f.ships)
        if (
          s.availableAt != null &&
          !s.active &&
          s.hp > 0 &&
          t >= s.availableAt
        ) {
          s.active = true;
          s.position = { ...f.position };
          s.availableAt = null;
          f.moveSpeed = speed(f, f.goal);
        }
    for (const f of fleets) {
      if (f.jumpCommand || f.pendingArrival) {
        if (f.jumpCommand && t === 0)
          for (const s of f.ships) s.charging = true;
        if (f.jumpCommand && t === 20)
          for (const s of f.ships) {
            s.active = false;
            s.charging = false;
          }
        const arrival = f.pendingArrival ? 8 : 38;
        if (t === arrival) {
          const requested = f.jump?.returnOnly
              ? (f.jump.origin ?? f.position)
              : f.goal,
            destination = forecastArrival(
              f,
              requested,
              all,
              obs.movementBounds,
            ),
            fallback =
              destination ??
              forecastArrival(
                f,
                f.jump?.origin ?? f.position,
                all,
                obs.movementBounds,
              );
          if (!destination && f.team === "ENEMY" && f.jumpCommand)
            jumpFailed = true;
          if (fallback) {
            const dx = fallback.x - f.position.x,
              dy = fallback.y - f.position.y,
              dz = fallback.z - f.position.z;
            f.position = { ...fallback };
            for (const s of f.ships) {
              s.position.x += dx;
              s.position.y += dy;
              s.position.z += dz;
              s.active = true;
            }
            f.goal = { ...fallback };
          }
          f.locked = false;
        }
        if (t < arrival) continue;
      }
      if (
        f.locked ||
        t < (f.reactionUntil ?? 0) ||
        t < (f.turnUntil ?? 0) ||
        !f.ships.some((s) => s.active && s.hp > 0)
      )
        continue;
      let d = dist(f.position, f.goal);
      if (f.patrol && d < 0.5) {
        f.patrolIndex = 1 - f.patrolIndex;
        f.goal = f.patrol[f.patrolIndex];
        f.moveSpeed = speed(f, f.goal);
        d = dist(f.position, f.goal);
      }
      if (d > 0.001) {
        const enemies = fleets.filter(
            (other) =>
              other.team !== f.team &&
              other.ships.some((s) => s.active && s.hp > 0),
          ),
          near = enemies.some((other) => {
            const gap = dist(f.position, other.position);
            if (f.policy === "LINE") return gap < (risk ? 28 : 24);
            if (f.policy === "POINT_DEFENSE")
              return dist(f.position, f.goal) < 12;
            if (f.policy === "BREAKTHROUGH") {
              const ours = f.ships.reduce(
                  (n, s) => n + (s.active && s.hp > 0 ? s.hp + s.shield : 0),
                  0,
                ),
                theirs = other.ships.reduce(
                  (n, s) => n + (s.active && s.hp > 0 ? s.hp + s.shield : 0),
                  0,
                );
              return risk && gap < 16 && ours < theirs;
            }
            if (f.policy !== "COLUMN" || gap >= (risk ? 16 : 12)) return false;
            return (
              (other.position.x - f.position.x) * (f.goal.x - f.position.x) +
                (other.position.y - f.position.y) * (f.goal.y - f.position.y) +
                (other.position.z - f.position.z) * (f.goal.z - f.position.z) >
              0
            );
          });
        if (near) {
          f.currentSpeed = 0;
          continue;
        }
        const desired = Math.min(f.moveSpeed, Math.sqrt(2 * f.brake * d));
        f.currentSpeed = clamp(
          desired,
          f.currentSpeed - f.brake,
          f.currentSpeed + f.accel,
        );
        const amount = Math.min(d, f.currentSpeed),
          dx = ((f.goal.x - f.position.x) / d) * amount,
          dy = ((f.goal.y - f.position.y) / d) * amount,
          dz = ((f.goal.z - f.position.z) / d) * amount;
        f.position.x += dx;
        f.position.y += dy;
        f.position.z += dz;
        for (const s of f.ships)
          if (s.active) {
            orientForTravel(s, dx, dy, dz);
            s.position.x += dx;
            s.position.y += dy;
            s.position.z += dz;
          }
      }
    }
    if (t % 5 === 0) {
      damage = new Map();
      shots = [];
      for (const s of all) {
        if (!s.active || s.charging || s.hp <= 0 || !s.profile) continue;
        const maxRange = Math.max(0, ...s.profile.mounts.map((w) => w.range)),
          candidates = all
            .filter(
              (e) =>
                e.team !== s.team &&
                e.active &&
                e.hp > 0 &&
                dist(s.position, e.position) <=
                  maxRange + (s.profile.radius ?? 1.1),
            )
            .sort(
              (a, b) =>
                dist(s.position, a.position) - dist(s.position, b.position) ||
                a.id.localeCompare(b.id),
            )
            .slice(0, 3);
        for (const w of s.profile.mounts) {
          let target = null,
            arc = 0,
            originIndex = 0;
          for (const candidate of candidates) {
            if (
              (damage.get(candidate.id) ?? 0) * 5 >=
              candidate.hp + (candidate.charging ? 0 : candidate.shield)
            )
              continue;
            if (
              ++budget.checks > (budget.maxChecks ?? AI_CONFIG.maxWeaponChecks)
            )
              return null;
            const fraction = aimFraction(w, s, candidate, risk);
            if (!fraction) continue;
            const n = w.origins?.length ?? 1;
            let visible = 0,
              first = 0;
            for (let i = 0; i < n; i++) {
              const origin = muzzleOrigin(s, w, i);
              if (
                dist(origin, candidate.position) <= w.range &&
                !selfHullBlocks(s, origin, candidate) &&
                !friendlyBlocks(s, candidate, all, origin)
              ) {
                if (!visible) first = i;
                visible++;
              }
            }
            if (visible) {
              target = candidate;
              arc = (fraction * visible) / n;
              originIndex = first;
              break;
            }
          }
          if (!target) continue;
          const u = risk
            ? s.team === "ENEMY"
              ? AI_CONFIG.riskOwn
              : AI_CONFIG.riskOther
            : AI_CONFIG.baseU;
          const dps = w.dps * arc * u;
          damage.set(target.id, (damage.get(target.id) ?? 0) + dps);
          shots.push({
            shooter: s,
            target,
            weapon: w,
            originIndex,
            range: w.range,
            dps,
          });
        }
      }
    }
    const incoming = new Map();
    for (const shot of shots)
      if (
        shot.shooter.active &&
        shot.shooter.hp > 0 &&
        !shot.shooter.charging &&
        shot.target.active &&
        shot.target.hp > 0 &&
        dist(
          muzzleOrigin(shot.shooter, shot.weapon, shot.originIndex),
          shot.target.position,
        ) <= shot.range
      )
        incoming.set(
          shot.target.id,
          (incoming.get(shot.target.id) ?? 0) + shot.dps,
        );
    for (const s of all) {
      let d = incoming.get(s.id) ?? 0;
      if (!d) continue;
      s.lastHit = t;
      if (!s.charging) {
        const hit = Math.min(s.shield, d);
        s.shield -= hit;
        d -= hit;
      }
      s.hp = Math.max(0, s.hp - d);
    }
    let capturedHome = null;
    for (const z of zones) {
      const present = { ENEMY: false, ALLY: false },
        contrib = { ENEMY: false, ALLY: false };
      for (const s of all)
        if (s.hp > 0 && s.active && inside(s.position, z)) {
          present[s.team] = true;
          if (!s.charging) contrib[s.team] = true;
        }
      z.contested = present.ENEMY && present.ALLY;
      z.incomeBlocked =
        !!z.owner && present[z.owner === "ENEMY" ? "ALLY" : "ENEMY"];
      const only =
        present.ENEMY && !present.ALLY
          ? "ENEMY"
          : present.ALLY && !present.ENEMY
            ? "ALLY"
            : null;
      if (only && only !== z.owner && contrib[only]) {
        if (z.captureFaction !== only) {
          z.captureFaction = only;
          z.progress = 0;
        }
        z.progress = Math.min(1, z.progress + 1 / captureSeconds(z, obs.rules, only));
        if (z.progress >= 1 - 1e-9) {
          z.owner = only;
          z.captureFaction = null;
          z.progress = 0;
        }
      } else if (!z.contested) {
        z.progress = Math.max(0, z.progress - 1 / captureSeconds(z, obs.rules));
        if (!z.progress) z.captureFaction = null;
      }
      if (z.type === "HOME" && z.owner && z.owner !== z.affinity) {
        const winner = z.owner === "ENEMY" ? 1 : -1;
        capturedHome =
          capturedHome !== null && capturedHome !== winner ? 0 : winner;
      }
    }
    if (capturedHome !== null) {
      terminated = true;
      result = capturedHome;
      ended = t + 1;
      early = ended <= 30 ? result : 0;
      break;
    }
    if (result) {
      early = ended <= 30 ? result : 0;
      break;
    }
    for (const team of ["ENEMY", "ALLY"]) {
      peaks[team] = Math.max(
        peaks[team],
        zones.filter((z) => z.type !== "HOME" && z.owner === team).length,
      );
      scores[team] +=
        income(zones, team, peaks[team], obs.rules) -
        (t < 30 && fleets.some((f) => f.team === team && f.jumpCommand)
          ? obs.rules.homeBase +
            obs.rules.owned *
              zones.filter((z) => z.type !== "HOME" && z.owner === team)
                .length +
            obs.rules.peak * peaks[team]
          : 0);
    }
    if (t === 29)
      scoreAt30 =
        scores.ENEMY - scores.ALLY - (obs.scores.ENEMY - obs.scores.ALLY);
    if (scores.ENEMY >= obs.rules.victory || scores.ALLY >= obs.rules.victory) {
      terminated = true;
      result =
        scores.ENEMY === scores.ALLY ? 0 : scores.ENEMY > scores.ALLY ? 1 : -1;
      ended = t + 1;
      early = ended <= 30 ? result : 0;
      break;
    }
    for (const s of all)
      if (s.hp > 0 && s.active && !s.charging) {
        const z = zones.find(
          (z) => z.owner === s.team && inside(s.position, z),
        );
        if (z && s.profile) {
          const combat = z.incomeBlocked || t - s.lastHit < obs.rules.repair,
            home = z.type === "HOME" && z.affinity === s.team,
            enhanced = z.type === "ENHANCED" && z.affinity === s.team,
            factor = home
              ? (obs.rules.homeShieldMultiplier ?? 3)
              : enhanced
                ? (obs.rules.enhancedShieldMultiplier ?? 2)
                : 1,
            efficiency = combat
              ? home
                ? (obs.rules.homeCombatEfficiency ?? 0.5)
                : enhanced
                  ? (obs.rules.enhancedCombatEfficiency ?? 0.5)
                  : 0
              : 1;
          s.shield = Math.min(
            s.profile.shield,
            s.shield + obs.rules.shield * factor * efficiency,
          );
          if (home && !combat)
            s.hp = Math.min(s.profile.hp, s.hp + obs.rules.hull);
        }
      }
  }
  const E = scores.ENEMY - scores.ALLY - (obs.scores.ENEMY - obs.scores.ALLY),
    A =
      assets(all.filter((s) => s.team === "ENEMY")) -
      assets(all.filter((s) => s.team === "ALLY")) -
      starts.ENEMY +
      starts.ALLY,
    T = terminated
      ? 0
      : clamp(
          AI_CONFIG.terminalSeconds *
            (income(zones, "ENEMY", peaks.ENEMY, obs.rules) -
              income(zones, "ALLY", peaks.ALLY, obs.rules)),
          -60,
          60,
        );
  let L = 0;
  const seen = new Set();
  if (!terminated)
    for (const f of fleets) {
      const cmd = commands[f.id];
      if (f.team !== "ENEMY" || !cmd?.zone || seen.has(cmd.zone)) continue;
      const z = zones.find((z) => z.id === cmd.zone),
        initial = obs.fleets.find((x) => x.id === f.id);
      if (!z || z.owner === "ENEMY" || z.contested || !initial) continue;
      seen.add(cmd.zone);
      const velocity = Math.max(0.01, f.moveSpeed),
        progress =
          (dist(initial.position, cmd.target) - dist(f.position, cmd.target)) /
          velocity;
      const initialZone = obs.zones.find((item) => item.id === z.id),
        captured =
          z.captureFaction === "ENEMY"
            ? Math.max(
                0,
                z.progress -
                  (initialZone?.captureFaction === "ENEMY"
                    ? initialZone.progress
                    : 0),
              ) * captureSeconds(z, obs.rules)
            : 0;
      L += Math.min(
        AI_CONFIG.progressPerOperation,
        AI_CONFIG.progressFactor * (Math.max(0, progress) + captured),
      );
    }
  L = Math.min(AI_CONFIG.progressPerPlan, L);
  return {
    result,
    early,
    ended,
    E,
    A,
    T,
    L,
    scoreAt30,
    jumpFailed,
    utility: E + AI_CONFIG.assetWeight * A + T + L,
  };
}
function compare(a, b) {
  for (const k of ["early", "worst", "baseResult"])
    if (a[k] !== b[k]) return a[k] - b[k];
  if (a.worst === -1) {
    const x = Math.min(
        ...[a.base, a.risk].filter((f) => f.result === -1).map((f) => f.ended),
      ),
      y = Math.min(
        ...[b.base, b.risk].filter((f) => f.result === -1).map((f) => f.ended),
      );
    if (x !== y) return x - y;
  }
  if (a.worst === 1) {
    const x = Math.max(a.base.ended, a.risk.ended),
      y = Math.max(b.base.ended, b.risk.ended);
    if (x !== y) return y - x;
  }
  return a.utility - b.utility;
}
// One cache and one sequential BASE/RISK budget belong to a single planning request.
function createPlanEvaluator(obs, budget) {
  const cache = new Map();
  return function evaluate(commands) {
    const key = JSON.stringify(commands);
    if (cache.has(key)) return cache.get(key);
    if (budget.pairs >= budget.stageLimit) {
      budget.stageCutoffs = (budget.stageCutoffs ?? 0) + 1;
      return null;
    }
    budget.pairs++;
    const base = forecast(obs, commands, false, budget),
      risk = forecast(obs, commands, true, budget);
    if (!base || !risk) return null;
    const value = {
      base,
      risk,
      early: Math.min(base.early, risk.early),
      worst: Math.min(base.result, risk.result),
      baseResult: base.result,
      utility:
        base.utility -
        AI_CONFIG.riskPenalty * Math.max(0, base.utility - risk.utility),
    };
    cache.set(key, value);
    return value;
  };
}
// Candidate generation preserves the existing priority and stable sort order.
function operationCandidates(obs, f, analysis) {
  const homeThreat = (z) =>
    z.type === "HOME" &&
    z.affinity === "ENEMY" &&
    (z.captureFaction === "ALLY" ||
      obs.fleets.some(
        (e) =>
          e.team === "ALLY" &&
          e.ships.some((s) => s.active) &&
          dist(e.position, z.center) < 48,
      ) ||
      (obs.publicJumpNotices ?? []).some(
        (j) => j.team === "ALLY" && dist(j.destination, z.center) < 48,
      ));
  const targets = analysis
    .filter((z) => z.type !== "HOME" || z.affinity !== "ENEMY" || homeThreat(z))
    .map((z) => ({ z, d: travelETA(f, z.center) }))
    .sort((a, b) => {
      const ah = homeThreat(a.z) ? 0 : a.z.owner !== "ENEMY" ? 1 : 2,
        bh = homeThreat(b.z) ? 0 : b.z.owner !== "ENEMY" ? 1 : 2;
      const au =
          a.z.threatened && a.d <= a.z.deadline ? a.z.deadline : Infinity,
        bu = b.z.threatened && b.d <= b.z.deadline ? b.z.deadline : Infinity;
      return ah - bh || au - bu || a.d - b.d || a.z.id.localeCompare(b.z.id);
    })
    .slice(0, 2);
  const candidates = targets.map(({ z }) => {
    const threatened = z.threatened,
      eta =
        travelETA(f, z.center) +
        formationDelay(f, threatened ? "LINE" : "COLUMN"),
      damaged = f.ships.some(
        (s) =>
          s.profile &&
          (s.hp < 0.7 * s.profile.hp || s.shield < 0.5 * s.profile.shield),
      ),
      kind =
        z.type === "HOME"
          ? z.affinity === "ENEMY"
            ? "DEFEND"
            : "HOME_ASSAULT"
          : z.owner === "ENEMY"
            ? threatened
              ? "DEFEND"
              : damaged
                ? "REPAIR"
                : "HOLD"
            : z.owner === "ALLY"
              ? "INTERDICT"
              : "CAPTURE";
    return {
      target: z.center,
      policy: threatened
        ? z.owner === "ENEMY"
          ? "POINT_DEFENSE"
          : "LINE"
        : "COLUMN",
      kind,
      zone: z.id,
      eta,
      deadline: z.deadline,
      reachable: eta <= z.deadline,
    };
  });
  const nearest = obs.fleets
      .filter((e) => e.team === "ALLY" && e.ships.some((s) => s.active))
      .sort(
        (a, b) =>
          dist(f.position, a.position) - dist(f.position, b.position) ||
          a.id.localeCompare(b.id),
      )[0],
    safe = obs.zones
      .filter(
        (z) =>
          z.owner === "ENEMY" &&
          !obs.fleets.some(
            (e) => e.team === "ALLY" && dist(e.position, z.center) < 32,
          ),
      )
      .sort(
        (a, b) =>
          dist(f.position, a.center) - dist(f.position, b.center) ||
          a.id.localeCompare(b.id),
      );
  if (nearest) {
    const v = nearest.position,
      b = obs.bounds,
      where = b
        ? {
            x: clamp(v.x, b.min.x, b.max.x),
            y: clamp(v.y, b.min.y, b.max.y),
            z: clamp(v.z, b.min.z, b.max.z),
          }
        : v;
    candidates.push({
      target: where,
      policy: "LINE",
      kind: "ATTACK",
      enemy: nearest.id,
    });
    const damaged = f.ships.some(
      (s) =>
        s.profile &&
        (s.hp < 0.7 * s.profile.hp || s.shield < 0.5 * s.profile.shield),
    );
    if (safe.length && damaged)
      candidates.push({
        target: safe[0].center,
        policy: "COLUMN",
        kind: "RETREAT",
        zone: safe[0].id,
      });
    else if (f.ships.length >= 4 && f.ships.length >= nearest.ships.length)
      candidates.push({
        target: where,
        policy: "BREAKTHROUGH",
        kind: "ATTACK",
        enemy: nearest.id,
      });
  }
  if (safe.length >= 2)
    candidates.push({
      target: safe[0].center,
      patrol: [safe[0].center, safe[1].center],
      policy: "LINE",
      kind: "PATROL",
    });
  const zoneCandidates = candidates
      .filter((c) => c.zone && c.kind !== "RETREAT")
      .slice(0, 2),
    extras = candidates.filter((c) => !zoneCandidates.includes(c)),
    damaged = f.ships.some(
      (s) =>
        s.profile &&
        (s.hp < 0.7 * s.profile.hp || s.shield < 0.5 * s.profile.shield),
    );
  extras.sort((a, b) => {
    const priority = (c) =>
      c.kind === "RETREAT" && damaged
        ? 0
        : c.kind === "PATROL" &&
            (!nearest || dist(f.position, nearest.position) > 48)
          ? 1
          : c.policy === "BREAKTHROUGH" &&
              nearest &&
              dist(f.position, nearest.position) <= 48
            ? 1
            : c.kind === "PATROL"
              ? 3
              : 2;
    return priority(a) - priority(b);
  });
  return [
    ...zoneCandidates,
    ...extras.slice(
      0,
      Math.max(0, AI_CONFIG.maxCandidates - zoneCandidates.length),
    ),
    { target: null, policy: f.policy || "COLUMN", kind: "HOLD" },
  ];
}
export function planEnemy(obs, memory = {}, options = {}) {
  const analysis = zoneAnalysis(obs),
    own = obs.fleets.filter(
      (f) =>
        f.team === "ENEMY" &&
        !f.draft &&
        !f.locked &&
        f.ships.some((s) => s.active),
    ),
    budget = {
      checks: 0,
      pairs: 0,
      maxChecks: options.maxPairs <= 24 ? 300000 : AI_CONFIG.maxWeaponChecks,
      limit: options.maxPairs ?? AI_CONFIG.maxForecastPairs,
      stageLimit: Math.min(
        38,
        Math.max(1, (options.maxPairs ?? AI_CONFIG.maxForecastPairs) - 8),
      ),
    },
    evaluate = createPlanEvaluator(obs, budget);
  let commands = {};
  for (const f of own)
    commands[f.id] = {
      target: memory.lastCommittedTurnId ? f.move : null,
      patrol: f.patrol,
      patrolIndex: f.patrolIndex,
      policy: f.policy || "COLUMN",
      kind: memory.lastCommittedTurnId && f.move ? "KEEP" : "HOLD",
    };
  let best = evaluate(commands);
  if (!best) return { commands, reason: "forecast budget", budget };
  for (let pass = 0; pass < AI_CONFIG.maxPasses; pass++) {
    let chosen = null;
    for (const f of own) {
      for (const cmd of operationCandidates(obs, f, analysis)) {
        const proposal = { ...commands, [f.id]: cmd },
          assessment = evaluate(proposal);
        if (!assessment) continue;
        const prev = memory.operationsByFleet?.[f.id],
          stalled = (prev?.stallTurns ?? 0) >= 2 || prev?.failed,
          done =
            prev?.completed ||
            (prev?.zone &&
              obs.zones.some((z) => z.id === prev.zone && z.owner === "ENEMY"));
        const margin =
          commands[f.id].kind === "KEEP" && !stalled && !done
            ? AI_CONFIG.switchMargin
            : 0;
        if (
          compare(assessment, best) > 0 &&
          (assessment.early > best.early ||
            assessment.worst > best.worst ||
            assessment.baseResult > best.baseResult ||
            assessment.utility > best.utility + margin) &&
          (!chosen || compare(assessment, chosen.assessment) > 0)
        )
          chosen = { commands: proposal, assessment };
      }
    }
    if (!chosen) break;
    commands = chosen.commands;
    best = chosen.assessment;
  }

  budget.stageLimit = Math.min(40, Math.max(1, budget.limit - 6));
  // Evaluate a bounded pair operation and a single assignment exchange against the whole plan.
  if (own.length >= 2 && budget.pairs < budget.stageLimit) {
    const targets = analysis
      .filter(
        (z) =>
          (z.type !== "HOME" && z.owner !== "ENEMY") ||
          (z.type === "HOME" && z.affinity === "ENEMY" && z.threatened),
      )
      .sort(
        (a, b) =>
          a.deadline - b.deadline ||
          a.ownEta - b.ownEta ||
          a.id.localeCompare(b.id),
      )
      .slice(0, 2);
    for (const z of targets) {
      const pair = own
          .slice()
          .sort(
            (a, b) =>
              travelETA(a, z.center) - travelETA(b, z.center) ||
              a.id.localeCompare(b.id),
          )
          .slice(0, 2),
        proposal = { ...commands };
      for (const f of pair)
        proposal[f.id] = {
          target: z.center,
          policy: z.owner === "ENEMY" ? "POINT_DEFENSE" : "LINE",
          kind: "SUPPORT",
          zone: z.id,
        };
      const assessment = evaluate(proposal);
      if (
        assessment &&
        compare(assessment, best) > 0 &&
        (assessment.early > best.early ||
          assessment.worst > best.worst ||
          assessment.baseResult > best.baseResult ||
          assessment.utility > best.utility + AI_CONFIG.switchMargin)
      ) {
        commands = proposal;
        best = assessment;
      }
    }
    const pair = own
        .slice()
        .sort((a, b) => a.id.localeCompare(b.id))
        .slice(0, 2),
      [a, b] = pair,
      swap = { ...commands, [a.id]: commands[b.id], [b.id]: commands[a.id] },
      assessment = evaluate(swap);
    if (
      assessment &&
      compare(assessment, best) > 0 &&
      (assessment.early > best.early ||
        assessment.worst > best.worst ||
        assessment.baseResult > best.baseResult ||
        assessment.utility > best.utility + AI_CONFIG.switchMargin)
    ) {
      commands = swap;
      best = assessment;
    }
  }

  budget.stageLimit = Math.min(48, Math.max(1, budget.limit - 4));
  let jump = null;
  const jumps = [],
    jumpDiagnostics = [];
  for (const f of options.allowJump === false ? [] : own.slice(0, 4)) {
    if (budget.pairs >= AI_CONFIG.maxForecastPairs) break;
    const original = commands[f.id];
    if (!original?.target) {
      jumpDiagnostics.push({ fleet: f.id, reason: "목적지 없음" });
      continue;
    }
    const travel =
      dist(f.position, original.target) /
      Math.max(0.01, speed(f, original.target));
    if (travel <= 37.6) {
      jumpDiagnostics.push({
        fleet: f.id,
        reason: "일반 이동이 더 빠름",
        ordinaryETA: travel,
      });
      continue;
    }
    const occupied = obs.fleets.some(
      (e) => e.team === "ALLY" && dist(e.position, original.target) < 12,
    );
    if (occupied) {
      jumpDiagnostics.push({ fleet: f.id, reason: "목적지 주변 적 점유" });
      continue;
    }
    const candidate = { ...original, jump: true },
      proposal = { ...commands, [f.id]: candidate },
      assessment = evaluate(proposal);
    if (
      assessment &&
      !assessment.base.jumpFailed &&
      !assessment.risk.jumpFailed &&
      compare(assessment, best) > 0 &&
      (assessment.early > best.early ||
        assessment.worst > best.worst ||
        assessment.baseResult > best.baseResult ||
        assessment.utility >= best.utility + AI_CONFIG.jumpMargin)
    ) {
      commands = proposal;
      best = assessment;
      const selected = {
        fleetId: f.id,
        target: candidate.target,
        policy: candidate.policy,
        ordinaryETA: travel,
      };
      jumps.push(selected);
      jump ??= selected;
      jumpDiagnostics.push({
        fleet: f.id,
        reason: "전체 전망 개선",
        ordinaryETA: travel,
      });
    } else
      jumpDiagnostics.push({
        fleet: f.id,
        reason: assessment ? "안전 또는 효용 기준 미충족" : "평가 예산 소진",
        ordinaryETA: travel,
      });
  }
  return {
    commands,
    assessment: best,
    budget,
    uncertainty: obs.unknown,
    jump,
    jumps,
    jumpDiagnostics,
    zoneAnalysis: analysis.map((z) => ({
      id: z.id,
      ownEta: z.ownEta,
      enemyEta: z.enemyEta,
      deadline: z.deadline,
      threatened: z.threatened,
    })),
    reason: "whole-plan BASE/RISK comparison",
    budgetExhausted:
      budget.pairs >= budget.limit ||
      budget.checks >= budget.maxChecks ||
      !!budget.stageCutoffs,
  };
}
// Virtual acquisition is evaluated before the authoritative purchase API is called.
function draftPlacement(obs, home, types) {
  const spacing = Math.max(
      4,
      ...types.map((type) => (obs.profiles[type]?.radius ?? 1.1) * 2 + 0.5),
    ),
    all = obs.fleets
      .flatMap((f) => f.ships)
      .filter((s) => s.active && s.hp > 0),
    offsets = [
      [0, 0],
      [8, 0],
      [-8, 0],
      [0, 8],
      [0, -8],
      [16, 0],
      [-16, 0],
      [0, 16],
      [0, -16],
    ];
  for (const [x, y] of offsets) {
    const center = {
        x: home.center.x + x,
        y: home.center.y + y,
        z: home.center.z,
      },
      placed = [];
    let ok = true;
    for (let i = 0; i < types.length; i++) {
      const p = obs.profiles[types[i]],
        r = p?.radius ?? 1.1,
        position = {
          x: center.x + (i % 2) * spacing,
          y: center.y,
          z: center.z + Math.floor(i / 2) * spacing,
        };
      if (
        (obs.movementBounds &&
          ["x", "y", "z"].some(
            (k) =>
              position[k] - r < obs.movementBounds.min[k] ||
              position[k] + r > obs.movementBounds.max[k],
          )) ||
        all.some(
          (o) => dist(position, o.position) < r + (o.profile?.radius ?? 1.1),
        ) ||
        placed.some((o) => dist(position, o.position) < r + o.radius)
      ) {
        ok = false;
        break;
      }
      placed.push({ position, radius: r });
    }
    if (ok) return center;
  }
  return null;
}
export function planInvestment(obs, basePlan) {
  const profiles = Object.values(obs.profiles).filter(
      (p) => Number.isFinite(p.price) && p.price > 0,
    ),
    active = obs.fleets.filter(
      (f) =>
        f.team === "ENEMY" &&
        !f.draft &&
        !f.locked &&
        f.ships.some((s) => s.active),
    ),
    owned = (obs.ownAssetIds ?? []).length,
    home = obs.zones.find((z) => z.type === "HOME" && z.affinity === "ENEMY");
  if (!profiles.length || !home || !basePlan.assessment) return null;
  const dps = (p) => p.mounts.reduce((n, w) => n + w.dps, 0),
    ehp = (p) => p.hp + p.shield,
    rank = (metric) =>
      profiles
        .slice()
        .sort(
          (a, b) =>
            metric(b) - metric(a) ||
            a.price - b.price ||
            a.id.localeCompare(b.id),
        )[0],
    cheapest = profiles
      .slice()
      .sort((a, b) => a.price - b.price || a.id.localeCompare(b.id))[0],
    selected = [
      rank((p) => p.speed / p.price),
      rank((p) => dps(p) / p.price),
      rank((p) => ehp(p) / p.price),
      cheapest,
    ]
      .filter((p, i, a) => a.findIndex((q) => q.id === p.id) === i)
      .slice(0, 3);
  const draft = obs.fleets.find(
      (f) => f.team === "ENEMY" && f.draft && !f.locked,
    ),
    assigned = obs.reserves.filter(
      (r) => r.status === "ASSIGNED" && r.fleetId === draft?.id,
    ),
    free = obs.reserves.filter((r) => r.status === "OWNED"),
    used = new Set(Object.values(basePlan.commands).map((c) => c.zone));
  const destination = obs.zones
      .filter((z) => z.type !== "HOME" && z.owner !== "ENEMY")
      .sort(
        (a, b) =>
          (used.has(a.id) ? 1 : 0) - (used.has(b.id) ? 1 : 0) ||
          dist(home.center, a.center) - dist(home.center, b.center) ||
          a.id.localeCompare(b.id),
      )[0],
    candidates = [];
  function add(mode, target, types) {
    const capacity =
        mode === "draft" ? Math.max(0, 4 - assigned.length) : types.length,
      reserves = free.slice(0, capacity),
      needed =
        mode === "draft"
          ? Math.max(0, 4 - assigned.length - reserves.length)
          : Math.max(0, types.length - reserves.length),
      buys = types.slice(0, needed);
    if (mode === "draft" && buys.length < needed) return;
    const cost = buys.reduce((n, id) => n + obs.profiles[id].price, 0);
    if (cost > obs.scores.ENEMY || owned + buys.length > obs.rules.maxOwned)
      return;
    const key =
      mode +
      ":" +
      (target?.id ?? "") +
      ":" +
      buys.join(",") +
      ":" +
      reserves.map((r) => r.id).join(",");
    if (candidates.some((c) => c.key === key)) return;
    candidates.push({ key, mode, target, buys, reserves, cost });
  }
  if (destination) {
    for (const p of selected.slice(0, 2))
      add("draft", draft, Array(4).fill(p.id));
    if (selected.length > 1)
      add("draft", draft, [
        selected[0].id,
        selected[0].id,
        selected[1].id,
        selected[1].id,
      ]);
  }
  for (const f of active
    .slice()
    .sort((a, b) => a.ships.length - b.ships.length || a.id.localeCompare(b.id))
    .slice(0, 2)) {
    const same = obs.profiles[f.ships[0]?.type],
      types = [...selected.slice(0, 2), ...(same ? [same] : [])].filter(
        (p, i, a) => a.findIndex((q) => q.id === p.id) === i,
      );
    for (const p of types)
      for (const n of obs.scores.ENEMY >= p.price * 8
        ? [8, 4, 2, 1]
        : [1, 2, 4])
        add("reinforce", f, Array(n).fill(p.id));
  }
  let best = null,
    bestAssessment = basePlan.assessment,
    attempts = 0;
  for (const c of candidates) {
    if (attempts >= 7 || basePlan.budget.pairs >= basePlan.budget.limit) break;
    attempts++;
    const reserveTypes = c.reserves.map((r) => r.type),
      types =
        c.mode === "draft"
          ? [...assigned.map((r) => r.type), ...reserveTypes, ...c.buys]
          : [...reserveTypes, ...c.buys],
      spacing = Math.max(
        4,
        ...types.map((type) => (obs.profiles[type]?.radius ?? 1.1) * 2 + 0.5),
      ),
      id = c.mode === "draft" ? (draft?.id ?? "virtual-draft") : c.target.id,
      virtual = {
        ...obs,
        scores: { ...obs.scores, ENEMY: obs.scores.ENEMY - c.cost },
        fleets: obs.fleets
          .filter((f) => c.mode !== "draft" || f.id !== id)
          .map((f) => ({ ...f, ships: f.ships.slice() })),
      };
    let vf = virtual.fleets.find((f) => f.id === id);
    if (c.mode === "draft") {
      vf = {
        id,
        team: "ENEMY",
        position: { ...home.center },
        ships: [],
        draft: false,
        locked: false,
      };
      virtual.fleets.push(vf);
    }
    if (!vf) continue;
    types.forEach((type, i) => {
      const q = obs.profiles[type];
      if (!q) return;
      const ready = c.mode === "draft",
        spawn = {
          x: 0,
          y: 0,
          z:
            (obs.movementBounds?.min.z ?? home.center.z) +
            (q.radius ?? 1.1) +
            4,
        },
        position = ready
          ? {
              x: home.center.x + (i % 2) * spacing,
              y: home.center.y,
              z: home.center.z + Math.floor(i / 2) * spacing,
            }
          : spawn;
      vf.ships.push({
        id: "investment-" + id + "-" + i,
        type: q.id,
        team: "ENEMY",
        position,
        hp: q.hp,
        shield: q.shield,
        active: ready,
        availableAt: ready
          ? null
          : Math.ceil(
              dist(spawn, c.target.position) / Math.max(0.1, q.speed * 0.8),
            ),
        charging: false,
        profile: q,
      });
    });
    if (c.mode === "draft") {
      const placement = draftPlacement(obs, home, types);
      if (!placement) continue;
      const dx = placement.x - home.center.x,
        dy = placement.y - home.center.y,
        dz = placement.z - home.center.z;
      vf.position = { ...placement };
      for (const ship of vf.ships) {
        ship.position.x += dx;
        ship.position.y += dy;
        ship.position.z += dz;
      }
    }
    const commands =
      c.mode === "draft"
        ? {
            ...basePlan.commands,
            [id]: {
              target: destination.center,
              policy: "COLUMN",
              kind: "CAPTURE",
              zone: destination.id,
            },
          }
        : basePlan.commands;
    basePlan.budget.pairs++;
    const a = forecast(virtual, commands, false, basePlan.budget),
      b = a && forecast(virtual, commands, true, basePlan.budget);
    if (!a || !b) continue;
    const assessment = {
      base: a,
      risk: b,
      early: Math.min(a.early, b.early),
      worst: Math.min(a.result, b.result),
      baseResult: a.result,
      utility:
        a.utility -
        AI_CONFIG.riskPenalty * Math.max(0, a.utility - b.utility) -
        c.cost * (1 - AI_CONFIG.assetWeight),
    };
    if (compare(assessment, bestAssessment) > 0) {
      bestAssessment = assessment;
      best = {
        mode: c.mode,
        purchases: c.buys,
        reserveIds: c.reserves.map((r) => r.id),
        draftId: c.mode === "draft" ? (draft?.id ?? null) : null,
        fleetId: c.mode === "reinforce" ? (c.target?.id ?? null) : null,
        target: destination?.center ?? null,
        zone: destination?.id ?? null,
        policy: "COLUMN",
        delta: assessment.utility - basePlan.assessment.utility,
        reason: "BASE/RISK whole-plan investment comparison",
      };
    }
  }
  if (best) return best;
  if (!active.length) {
    const reserves = free.slice(0, Math.max(0, 4 - assigned.length)),
      needed = Math.max(0, 4 - assigned.length - reserves.length),
      n = Math.min(
        needed,
        Math.floor(obs.scores.ENEMY / cheapest.price),
        Math.max(0, obs.rules.maxOwned - owned),
      );
    if (n || reserves.length)
      return {
        mode: "draft",
        purchases: Array(n).fill(cheapest.id),
        reserveIds: reserves.map((r) => r.id),
        draftId: draft?.id ?? null,
        target: destination?.center ?? null,
        zone: destination?.id ?? null,
        policy: "COLUMN",
        reason: "minimum staged rebuild",
      };
  }
  return null;
}
