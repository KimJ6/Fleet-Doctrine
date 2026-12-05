// Enemy planning uses copied public observations and never mutates the simulation.
import { captureStep, zoneCaptureSeconds, repairRates, incomeBreakdown } from "./scoring.js";
import { previewFormationOffsets } from "./formation.js";
import { fleetLifecycle } from "./roster.js";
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
// Copy only the already-filtered observation; never pass an engine object to planning.
export function createPlanningInput(observation, { turn, preparationId, pass, matchId = null } = {}) {
  const b0 = structuredClone(observation);
  const rulesSignature = JSON.stringify(b0.ruleSnapshot ?? b0.rules);
  const observationSignature = JSON.stringify({ scores: b0.scores, fleets: b0.fleets, zones: b0.zones, reserves: b0.reserves, staged: b0.staged, publicJumpNotices: b0.publicJumpNotices, publicIncome: b0.publicIncome });
  return { b0, stamp: { matchId, turn, preparationId, pass, rulesRevision: b0.ruleSnapshot?.revision?.rules ?? null, profileRevision: b0.ruleSnapshot?.revision?.profiles ?? null, mapRevision: b0.ruleSnapshot?.revision?.map ?? null, rulesSignature, observationSignature } };
}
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
  snapshot = null,
) {
  const fleets = [];
  const observedFleets = [
    ...state.fleets.filter((f) => f.team === "ENEMY"),
    ...(state.enemyPublicSnapshot ?? []),
  ];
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
      observedElapsed = state.time - (state.enemyAiMemory?.publicPositionsTime ?? state.time),
      observedVelocity = previous && observedElapsed > 0
        ? {
            x: (pos.x - previous.x) / observedElapsed,
            y: (pos.y - previous.y) / observedElapsed,
            z: (pos.z - previous.z) / observedElapsed,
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
              policy: f.jump.policy ?? null,
              previousPolicy: f.jump.previousPolicy ?? null,
              previousMoveWorld: f.jump.previousIndex && f.jump.previousDestination ? point(f.jump.previousDestination) : null,
              previousDefenseWorld: toWorld && f.tactics?.defenseAnchor ? point(toWorld(f.tactics.defenseAnchor)) : null,
              previousPatrolWorld: toWorld && f.jump.previousMovement?.policy === "PATROL" ? (f.jump.previousMovement.patrolPoints ?? []).map(p => point(toWorld(p))) : [],
              previousPatrolIndex: f.jump.previousMovement?.activeIndex ?? 0,
            }
          : null;
    fleets.push({
      id: f.id,
      team: f.team,
      position: pos,
      rotation: own && f.rotation ? { x: f.rotation.x, y: f.rotation.y, z: f.rotation.z, w: f.rotation.w } : null,
      velocity: own && f.velocity ? point(f.velocity) : null,
      spacingLevels: own && f.spacingLevels ? { ...f.spacingLevels } : null,
      observedVelocity,
      ships,
      jump,
      locked: !!jump,
      draft: own && !!f.emptyDraft,
      lifecycle: own ? fleetLifecycle(state, f) : null,
      policy: own ? f.tactics.policy : null,
      defensePoint: own && f.encounter?.active && f.encounter.defensePoint ? point(f.encounter.defensePoint) : own && toWorld && f.tactics?.defenseAnchor ? point(toWorld(f.tactics.defenseAnchor)) : null,
      encounter: own && f.encounter?.active ? {active:true,policy:f.encounter.policy,enemyId:f.encounter.enemyId,lineEngaged:!!f.encounter.lineEngaged,breakthroughPhase:f.encounter.breakthrough?.phase??null,breakthroughExit:f.encounter.breakthrough?.exit?point(f.encounter.breakthrough.exit):null} : null,
      lineOperation: own && f.lineOperation?.a && f.lineOperation?.b ? { a: point(f.lineOperation.a), b: point(f.lineOperation.b) } : null,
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
    captureActive: !!z.captureActive,
    occupancy: { ...(z.occupancy ?? { ALLY: 0, ENEMY: 0 }) },
    incomeActive: !!z.incomeActive,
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
  const observedOwned = zones.filter(
      (z) => z.type !== "HOME" && z.owner === "ALLY",
    ).length;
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
    publicIncome: snapshot?.publicIncome ?? { ALLY: null },
    bounds: bounds ? { min: point(bounds.min), max: point(bounds.max) } : null,
    ownAssetIds,
    scores: { ENEMY: state.scores.ENEMY, ALLY: state.scores.ALLY },
    peaks: {
      ENEMY: state.zoneMaximum?.ENEMY ?? 0,
      ALLY: snapshot?.publicIncome?.ALLY?.maximumOwnedCount ?? Math.max(
        state.enemyAiMemory?.opponentPeak ?? 0,
        observedOwned,
      ),
    },
    zones,
    fleets,
    reserves,
    profiles,
    rules: snapshot?.rules ?? {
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
    ruleSnapshot: snapshot?.ruleSnapshot ?? null,
    staged: state.fleets.filter((f) => f.team === "ENEMY").flatMap((f) =>
      (f.stagedShips ?? []).filter((s) => s.alive).map((s) => ({
        id: s.id, fleetId: f.id, type: s.shipType, hp: s.hp, shield: s.shield,
        position: point(s.position),
      }))),
    unknown: [
      "opponent hp/shield estimated at full",
      ...(Object.values(profiles).some((p) => p.uncertain)
        ? ["some directional mounts use fallback"]
        : []),
      "self-hull and friendly occlusion approximated by spheres",
      "future purchases and orders hidden",
      ...(!state.enemyPublicSnapshot ? ["opponent field snapshot unavailable"] : []),
    ],
  };
}
function speed(f, target, cruiseFactor = 0.8) {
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
      if (h < 0.01) return vertical * cruiseFactor;
      const theta = Math.min(Math.atan2(dy, h), pitch),
        forward = h / Math.cos(theta),
        aux = Math.abs(dy - h * Math.tan(theta));
      return (
        cruiseFactor *
        Math.min(
          p.speed,
          p.speed / forward,
          aux > 1e-6 ? vertical / aux : Infinity,
        )
      );
    }),
  );
}
function travelETA(f, target, cruiseFactor = 0.8) {
  const d = dist(f.position, target),
    v = speed(f, target, cruiseFactor);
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
      cruiseFactor *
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
  return zoneCaptureSeconds(z, faction, r);
}
const nearestBoxPoint = (p, z) => ({ x: clamp(p.x, z.min.x, z.max.x), y: clamp(p.y, z.min.y, z.max.y), z: clamp(p.z, z.min.z, z.max.z) });
const boxDistance = (a, b) => Math.hypot(...["x", "y", "z"].map(k => Math.max(0, a.min[k] - b.max[k], b.min[k] - a.max[k])));

// A ship ID can be reserved by at most one operation in an overlapping interval.
export function reserveForceInterval(ledger, operationId, shipIds, start, end) {
  if (!(Number.isFinite(start) && end > start) || new Set(shipIds).size !== shipIds.length) return false;
  if (ledger.some(x => shipIds.includes(x.shipId) && x.start < end && start < x.end)) return false;
  for (const shipId of shipIds) ledger.push({ shipId, operationId, start, end });
  return true;
}

export function analyzeBattlefield(obs, meter = null, stage = "generation") {
  const charge = n => { if(meter)chargeWork(meter,stage,n); };
  const fleetCount=obs.fleets.length, shipCount=obs.fleets.reduce((n,f)=>n+f.ships.length,0), zoneCount=obs.zones.length;
  const profileCount=Object.keys(obs.profiles).length;
  // Fleet summaries repeatedly scan each zone's per-ship records; graph and
  // income summaries scan zones again. Charge their bounded aggregate first.
  charge(zoneCount*(shipCount+fleetCount+zoneCount*zoneCount+zoneCount)+shipCount+fleetCount+profileCount*Math.max(1,Math.ceil(Math.log2(profileCount+1))));
  const teams = ["ENEMY", "ALLY"], factor = obs.ruleSnapshot?.navigation?.fleetCruiseFactor ?? 0.8;
  const turnSeconds = obs.ruleSnapshot?.clock?.turnSeconds ?? AI_CONFIG.horizon / 3;
  const byTeam = Object.fromEntries(teams.map(team => [team, obs.fleets.filter(f => f.team === team && !f.draft && f.ships.some(s => s.active && s.hp > 0))]));
  const profiles = Object.values(obs.profiles).filter(p => p.speed > 0).sort((a,b) => a.speed - b.speed);
  const vRef = profiles.length ? factor * (profiles[Math.floor((profiles.length - 1) / 2)].speed + profiles[Math.floor(profiles.length / 2)].speed) / 2 : null;
  const homes = teams.map(team => obs.zones.find(z => z.type === "HOME" && z.affinity === team));
  const dHome = homes.every(Boolean) ? dist(homes[0].center, homes[1].center) : null;
  charge(obs.zones.length * Math.max(0,obs.zones.length-1)/2);
  const graph = obs.zones.flatMap((z, i) => obs.zones.slice(i + 1).map(other => ({ a: z.id, b: other.id, distance: boxDistance(z, other), eta: vRef ? boxDistance(z, other) / vRef : null })));
  const zones = obs.zones.map(z => {
    const records = [];
    for (const team of teams) for (const f of byTeam[team]) {
      if (!f.position) continue;
      const fleetTarget=nearestBoxPoint(f.position,z), fleetEta=travelETA(f,fleetTarget,factor);
      const fleetDistance=dist(f.position,fleetTarget), cruise=speed(f,fleetTarget,factor);
      charge(1+4*f.ships.length);
      for (const s of f.ships) {
      if (!s.active || s.hp <= 0) continue;
      charge(1); const target = nearestBoxPoint(s.position, z), already = inside(s.position, z);
      const etaPresence = already ? 0 : Number.isFinite(fleetEta) && cruise>0 ? Math.max(0,fleetEta+(dist(s.position,target)-fleetDistance)/cruise) : Infinity;
      records.push({ shipId: s.id, fleetId: f.id, team, etaPresence, etaCapture: s.charging ? Infinity : etaPresence, etaFire: null, charging: !!s.charging, ship: s, target });
      }
    }
    // Detailed contact screening is meaningful only within the operational horizon.
    // Keep all records for reachability and fleet summaries.
    const horizon = 2 * turnSeconds;
    const groups=new Map();
    for(const r of records)if(r.etaPresence<=horizon){const key=`${r.team}:${r.fleetId}:${r.ship.type}`;const previous=groups.get(key);if(!previous||r.etaPresence<previous.etaPresence)groups.set(key,r);}
    const localRecords = [...groups.values()];
    for (const r of localRecords) {
      const opponents = localRecords.filter(o => o.team !== r.team);
      charge(localRecords.length + opponents.length*(r.ship.profile?.mounts?.length??0));
      if (r.charging || !opponents.length) continue;
      const shooter = { ...r.ship, position: r.etaPresence ? r.target : r.ship.position };
      const feasible = opponents.filter(o => {
        const target = { ...o.ship, position: o.etaPresence ? o.target : o.ship.position };
        return (shooter.profile?.mounts ?? []).some(m => dist(muzzleOrigin(shooter, m), target.position) <= m.range && aimFraction(m, shooter, target, false) > 0);
      });
      if (feasible.length) r.etaFire = Math.min(...feasible.map(o => Math.max(r.etaPresence, o.etaPresence)));
    }
    const earliest = team => Math.min(Infinity, ...records.filter(r => r.team === team).map(r => r.etaPresence));
    const captureEntry = team => Math.min(Infinity, ...records.filter(r => r.team === team).map(r => r.etaCapture));
    const remaining = Object.fromEntries(teams.map(team => [team, z.owner === team ? 0 : (z.captureFaction === team ? 1 - z.progress : 1) * captureSeconds(z, obs.rules, team)]));
    const finish = Object.fromEntries(teams.map(team => [team, captureEntry(team) + remaining[team]]));
    const ownEta = earliest("ENEMY"), enemyEta = earliest("ALLY"), deadline = finish.ALLY;
    const contested = !!z.occupancy?.ALLY && !!z.occupancy?.ENEMY;
    const safe = !obs.unknown?.includes("opponent field snapshot unavailable") && z.owner !== "ENEMY" && Number.isFinite(finish.ENEMY) && finish.ENEMY + Math.min(5, turnSeconds / 6) < enemyEta && !contested;
    const economicDelta = Object.fromEntries(teams.map(team => {
      if (z.type === "HOME" || z.owner === team) return [team, 0];
      const owned = obs.zones.filter(v => v.type !== "HOME" && v.owner === team).length;
      return [team, obs.rules.zoneIncome + obs.rules.owned + (owned + 1 > obs.peaks[team] ? obs.rules.peak : 0)];
    }));
    const presence = Object.fromEntries(teams.map(team => [team, records.filter(r => r.team === team && r.etaPresence === 0).map(r => r.shipId)]));
    const contributors = Object.fromEntries(teams.map(team => [team, records.filter(r => r.team === team && r.etaCapture === 0).map(r => r.shipId)]));
    const earliestFire = Object.fromEntries(teams.map(team => [team, Math.min(Infinity, ...records.filter(r => r.team === team && r.etaFire != null).map(r => r.etaFire))]));
    const repairProfile = Object.fromEntries(teams.map(team => {
      const shared = { ...obs.rules, shieldPerSecond: obs.rules.shield, homeHullPerSecond: obs.rules.hull };
      const ownedZone = { ...z, ownerFaction: team };
      return [team, { peace: repairRates(team, ownedZone, false, false, shared), combat: repairRates(team, ownedZone, true, false, shared), conditionalOnOwnership: z.owner !== team }];
    }));
    return { ...z, records, ownEta, enemyEta, presence, contributors, earliestFire, repairProfile, earliestEntry: { ENEMY: ownEta, ALLY: enemyEta }, captureEntry: { ENEMY: captureEntry("ENEMY"), ALLY: captureEntry("ALLY") }, remaining, conditionalCaptureFinish: finish, contested, deadline, threatened: z.captureFaction === "ALLY" || (z.owner === "ENEMY" && enemyEta < Infinity && enemyEta <= ownEta + remaining.ALLY), safe, economicDelta, supportRelations: graph.filter(e => e.a === z.id || e.b === z.id), candidateTags: [safe ? "SAFE_EXPAND" : "CONTESTED", ...(z.type === "HOME" ? ["HOME"] : []), ...(z.owner === "ENEMY" ? ["OWNED", "REPAIR"] : [])] };
  });
  const summaries = Object.fromEntries(teams.map(team => {
    const ships = byTeam[team].flatMap(f => f.ships.filter(s => s.active && s.hp > 0));
    const inc = obs.publicIncome?.[team];
    const incomeRate = inc?.total == null ? null : inc.total / (obs.ruleSnapshot?.clock?.scoreIntervalSec ?? 1);
    return [team, { cash: obs.scores[team], income: inc ?? null, incomeRate, economicWinETA: incomeRate > 0 ? Math.max(0, obs.rules.victory - obs.scores[team]) / incomeRate : Infinity, owned: team === "ENEMY" ? obs.ownAssetIds.length : null, observedLowerBound: new Set(ships.map(s => s.id)).size, maxOwned: obs.rules.maxOwned, active: ships.length, ready: ships.filter(s => !s.charging).length, fleets: byTeam[team].map(f => f.id) }];
  }));
  const fleetETAs=new Map();
  for(const z of zones) for(const r of z.records) {if(!fleetETAs.has(r.fleetId))fleetETAs.set(r.fleetId,{});const eta=fleetETAs.get(r.fleetId);eta[z.id]=Math.min(eta[z.id]??Infinity,r.etaPresence);}
  const fleetSummaries = obs.fleets.map(f => ({ id: f.id, team: f.team, active: f.ships.filter(s => s.active && s.hp > 0).length, ready: f.ships.filter(s => s.active && s.hp > 0 && !s.charging).length, shipIds: f.ships.map(s => s.id), hp: f.ships.reduce((n,s) => n + (s.hp ?? 0),0), shield: f.ships.reduce((n,s) => n + (s.shield ?? 0),0), maxRange: Math.max(0, ...f.ships.flatMap(s => (s.profile?.mounts ?? []).map(m => m.range))), policy: f.policy, draft: f.draft, locked: f.locked, targetETAs: Object.fromEntries(zones.map(z => [z.id, fleetETAs.get(f.id)?.[z.id]??Infinity])) }));
  return { zones, graph, fleetSummaries, dimensions: obs.bounds ? Object.fromEntries(["x", "y", "z"].map(k => [k, obs.bounds.max[k] - obs.bounds.min[k]])) : null, dHome, vRef, mapTravelTurns: dHome != null && vRef ? dHome / (vRef * turnSeconds) : null, summaries, uncertainties: ["ETA assumes unobstructed approach and approximate steering", ...(obs.unknown ?? [])] };
}

export function localForceAt(zone, time, scenario = "BASE") {
  const chosen = Object.fromEntries(["ENEMY", "ALLY"].map(team => [team, zone.records.filter(r => r.team === team && Number.isFinite(r.etaPresence) && r.etaPresence <= time)]));
  const force = {};
  for (const team of ["ENEMY", "ALLY"]) {
    const opponents = chosen[team === "ENEMY" ? "ALLY" : "ENEMY"];
    let D = 0, E = 0;
    for (const r of chosen[team]) {
      E += (r.ship.hp + (r.charging ? 0 : r.ship.shield)) * (r.weight??1);
      if (r.charging || !opponents.length) continue;
      const shooter = { ...r.ship, position: r.etaPresence ? (r.target ?? r.ship.position) : r.ship.position };
      let target = null;
      for (const o of opponents) {
        const candidate = { ...o.ship, position: o.etaPresence ? (o.target ?? o.ship.position) : o.ship.position };
        if (!target || (candidate.hp + candidate.shield) - (target.hp + target.shield) < 0 ||
            ((candidate.hp + candidate.shield) === (target.hp + target.shield) && (dist(shooter.position,candidate.position) - dist(shooter.position,target.position) || candidate.id.localeCompare(target.id)) < 0)) target = candidate;
      }
      for (const mount of r.ship.profile?.mounts ?? []) {
        if (dist(muzzleOrigin(shooter, mount), target.position) > mount.range) continue;
        const risk = scenario === "RISK", u = risk ? (team === "ENEMY" ? AI_CONFIG.riskOwn : AI_CONFIG.riskOther) : AI_CONFIG.baseU;
        D += mount.dps * aimFraction(mount, shooter, target, risk) * u * (r.weight??1);
      }
    }
    force[team] = { D, E, ids: chosen[team].map(r => r.shipId), captureIds: chosen[team].filter(r => r.etaCapture <= time).map(r => r.shipId) };
  }
  const a = force.ENEMY, b = force.ALLY;
  const ratio = a.D > 0 && a.E > 0 && b.D > 0 && b.E > 0 ? a.D * a.E / (b.D * b.E) : null;
  return { ...force, Q: ratio, state: !a.ids.length || !b.ids.length ? "EMPTY" : !a.D && !b.D ? "NO_FIRE" : !a.D || !b.D ? "UNANSWERED_FIRE" : "CONTACT", uncertain: true };
}

// Bounded local screening only; full plan evaluation remains the forecast's responsibility.
export function estimateEngagement(zone, start, duration, turnSeconds, scenario = "BASE", meter = null, stage = "generation") {
  if (!Number.isFinite(start) || !Number.isFinite(duration) || duration < 0 || !(turnSeconds > 0)) return { status: "UNRESOLVED", reason: "invalid or unreachable time window" };
  const limit = Math.min(duration, 2 * turnSeconds), interval = Math.min(5, turnSeconds / 6);
    const local = { ...zone, records: zone.records.filter(r => r.etaPresence <= start + limit).map(r => ({ ...r, ship: { ...r.ship } })) };
  for (let elapsed = 0; elapsed < limit;) {
    const t = start + elapsed, dt = Math.min(interval, limit - elapsed);
    if(meter){const n=local.records.length, mounts=local.records.reduce((sum,r)=>sum+(r.ship.profile?.mounts?.length??0),0);chargeWork(meter,stage,n*(n+1)+mounts*n);}
    const force = localForceAt(local, t, scenario);
    const damage = { ENEMY: force.ALLY.D * dt, ALLY: force.ENEMY.D * dt };
    // Damage is computed for both teams from the same pre-step state.
    for (const team of ["ENEMY", "ALLY"]) {
      const targets = local.records.filter(r => r.team === team && r.etaPresence <= t && r.ship.hp > 0).sort((a,b) => (a.ship.hp + a.ship.shield) - (b.ship.hp + b.ship.shield) || a.shipId.localeCompare(b.shipId));
      for (const target of targets.slice(0, 1)) {
        if (!(damage[team] > 0)) break;
        const shield = target.charging ? 0 : Math.min(target.ship.shield, damage[team]);
        target.ship.shield -= shield; damage[team] -= shield;
        const hit = Math.min(target.ship.hp, damage[team]);
        target.ship.hp -= hit; damage[team] -= hit;
      }
    }
    local.records = local.records.filter(r => r.ship.hp > 0);
    elapsed += dt;
  }
  const survivors = Object.fromEntries(["ENEMY", "ALLY"].map(team => [team, local.records.filter(r => r.team === team && r.etaPresence <= start + limit).map(r => r.shipId)]));
  return { status: duration > limit ? "UNRESOLVED" : "ESTIMATED", survivors, evaluatedSeconds: limit, uncertain: true, reason: "aggregate local screening, not a full combat forecast" };
}

export function buildStrategicNeeds(obs, analysis, meter = null, stage = "generation") {
  if(meter){const f=obs.fleets.length,z=analysis.zones.length,n=obs.fleets.reduce((sum,fleet)=>sum+fleet.ships.length,0),p=Object.keys(obs.profiles).length;chargeWork(meter,stage,f*z*(n+1)+z*p*Math.max(1,Math.ceil(Math.log2(p+1))));}
  const operations = analysis.zones.map(z => {
    const kind = z.type === "HOME" ? (z.affinity === "ENEMY" ? "DEFEND" : "HOME_ASSAULT") : z.owner === "ENEMY" ? "DEFEND" : z.safe ? "SAFE_EXPAND" : "CONTEST";
    const at = Math.min(Number.isFinite(z.deadline) ? z.deadline : z.ownEta, 2 * (obs.ruleSnapshot?.clock?.turnSeconds ?? AI_CONFIG.horizon / 3));
    const grouped=new Map();
    for(const r of z.records)if(r.etaPresence<=at){const key=`${r.team}:${r.fleetId}:${r.ship.type}:${r.charging}`;const g=grouped.get(key);if(g)g.weight++;else grouped.set(key,{...r,weight:1});}
    const screeningZone={...z,records:[...grouped.values()]};
    if(meter){const n=screeningZone.records.length,mounts=screeningZone.records.reduce((sum,r)=>sum+(r.ship.profile?.mounts?.length??0),0);chargeWork(meter,stage,2*(z.records.length+n*(n+1)+mounts*n));}
    const base = localForceAt(screeningZone, at, "BASE"), risk = localForceAt(screeningZone, at, "RISK");
    // Reachability is not an order: identify friendly fleets already committed
    // to this zone separately from potential participants in a new candidate.
    const committed=new Set(obs.fleets.filter(f=>f.team==="ENEMY"&&f.position&&(!f.move||inside(f.move,z)||inside(f.position,z))).map(f=>f.id));
    const participants={reachable:[...new Set(z.records.filter(r=>r.etaPresence<=at).map(r=>r.fleetId))],committed:[...new Set(z.records.filter(r=>r.team==="ENEMY"&&r.etaPresence<=at&&committed.has(r.fleetId)).map(r=>r.fleetId))]};
    const reference = Object.values(obs.profiles).filter(p => p.hp > 0 && p.price > 0).sort((a,b) => a.price - b.price)[0];
    const refD = (reference?.mounts ?? []).reduce((n,m) => n + m.dps, 0) * AI_CONFIG.baseU, refE = (reference?.hp ?? 0) + (reference?.shield ?? 0);
    const A = base.ENEMY, B = base.ALLY, target = B.D * B.E;
    let missing = 0;
    if (target > A.D * A.E && refD > 0 && refE > 0) missing = Math.max(0, Math.ceil((-(A.D * refE + A.E * refD) + Math.sqrt((A.D * refE + A.E * refD) ** 2 - 4 * refD * refE * (A.D * A.E - target))) / (2 * refD * refE)));
    const timeWindow = Number.isFinite(z.conditionalCaptureFinish.ENEMY) && Number.isFinite(z.ownEta) ? Math.max(0, z.conditionalCaptureFinish.ENEMY - z.ownEta) : Infinity;
    const screening = Number.isFinite(z.ownEta) ? estimateEngagement(screeningZone, z.ownEta, timeWindow, obs.ruleSnapshot?.clock?.turnSeconds ?? AI_CONFIG.horizon / 3,"BASE",meter,stage) : { status: "UNRESOLVED", reason: "no reachable fleet" };
    return { id: `${kind}:${z.id}`, kind, targetId: z.id, deadline: z.deadline, minimumPresence: 1, eligibleFleetIds: [...new Set(z.records.filter(r => r.team === "ENEMY" && Number.isFinite(r.etaPresence)).map(r => r.fleetId))], participants, localForce: { BASE: base, RISK: risk }, screening, missingEstimate: missing, economicDelta: z.economicDelta.ENEMY, expectedCompletion: z.conditionalCaptureFinish.ENEMY, uncertainty: ["force and arrival estimates are conditional", "engagement outcome requires forecast"] };
  });
  const enemyLower = analysis.summaries.ALLY.observedLowerBound;
  if (!analysis.summaries.ENEMY.active) operations.push({ id: "REBUILD", kind: "REBUILD", targetId: null, minimumPresence: obs.ruleSnapshot?.economy?.minNewFleetSize ?? null, eligibleFleetIds: [], uncertainty: ["actual draft capacity, funds and deployment must be checked"] });
  for (const fleet of obs.fleets.filter(f => f.team === "ENEMY" && f.ships.some(s => s.active && s.profile && (s.hp < s.profile.hp || s.shield < s.profile.shield)))) {
    const repair = analysis.zones.filter(z => z.owner === "ENEMY").sort((a,b) => (fleetSummarizedETA(a, fleet.id) - fleetSummarizedETA(b, fleet.id)) || a.id.localeCompare(b.id))[0];
    if (repair) operations.push({ id: `REPAIR:${fleet.id}:${repair.id}`, kind: "REPAIR", targetId: repair.id, minimumPresence: 1, eligibleFleetIds: [fleet.id], deadline: Infinity, uncertainty: ["repair eligibility and opposition may change before arrival"] });
  }
  return { policyVersion: "v2.1-analysis", operations, safeExpansion: operations.filter(o => o.kind === "SAFE_EXPAND").map(o => o.targetId), contestedTargets: operations.filter(o => o.kind === "CONTEST").map(o => o.targetId), homeThreats: operations.filter(o => o.kind === "DEFEND" && analysis.zones.find(z => z.id === o.targetId)?.type === "HOME"), forceGaps: operations.filter(o => o.missingEstimate > 0).map(o => ({ operationId: o.id, count: o.missingEstimate })), economicRace: analysis.summaries, growth: { freeSlots: Math.max(0, obs.rules.maxOwned - (obs.ownAssetIds ?? []).length), minFleet: obs.ruleSnapshot?.economy?.minNewFleetSize ?? null }, opponentGrowthEnvelope: { observedLowerBound: enemyLower, maxOwned: obs.rules.maxOwned, unobserved: "UNKNOWN", publicCash: obs.scores.ALLY, publicIncome: obs.publicIncome?.ALLY ?? null }, uncertainties: analysis.uncertainties };
}
function fleetSummarizedETA(zone, fleetId) { return Math.min(Infinity, ...zone.records.filter(r => r.fleetId === fleetId).map(r => r.etaPresence)); }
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
  return incomeBreakdown(n, c, Math.max(peak, c), false, {
    ...rules, ownedFactor: rules.owned, maximumFactor: rules.peak,
  }).total;
}
function aimFraction(mount, ship, target, risk) {
  if (!mount.groups?.length || !ship.rotation)
    return mount.kind === "fixed"
      ? (risk && ship.team !== "ENEMY" ? 1 : 0)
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
function orientForTravel(ship, dx, dy, dz, dt = 1) {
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
    t = angle < 1e-6 ? 1 : Math.min(1, rate * dt / angle),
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
// Conservative AABB broad phase: every friendly sphere touching a shot
// segment is included; the existing exact sphere check remains authoritative.
function buildFriendlyShotIndex(ships, meter, stage) {
  const size=40, cells=new Map(), radius=Math.max(1.1,...ships.map(s=>s.profile?.radius??1.1));
  for(const s of ships){const p=s.position,key=`${s.team}:${Math.floor(p.x/size)}:${Math.floor(p.y/size)}:${Math.floor(p.z/size)}`;if(!cells.has(key))cells.set(key,[]);cells.get(key).push(s);}
  chargeWork(meter,stage,ships.length);
  return (team,a,b)=>{
    const lo=["x","y","z"].map(k=>Math.floor((Math.min(a[k],b[k])-radius)/size));
    const hi=["x","y","z"].map(k=>Math.floor((Math.max(a[k],b[k])+radius)/size));
    const result=[];
    for(let x=lo[0];x<=hi[0];x++)for(let y=lo[1];y<=hi[1];y++)for(let z=lo[2];z<=hi[2];z++){const bucket=cells.get(`${team}:${x}:${y}:${z}`)??[];chargeWork(meter,stage,1+bucket.length);result.push(...bucket);}
    return result;
  };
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
      const capture = captureStep({ ...z, ownerFaction: z.owner, captureProgress: z.progress }, present, contrib, 1, obs.rules);
      z.owner = capture.owner;
      z.captureFaction = capture.claimant;
      z.progress = capture.progress;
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
          const rates = repairRates(s.team, { ...z, ownerFaction: z.owner }, z.incomeBlocked, t - s.lastHit < obs.rules.repair, {
            ...obs.rules, shieldPerSecond: obs.rules.shield, homeHullPerSecond: obs.rules.hull,
          });
          s.shield = Math.min(
            s.profile.shield,
            s.shield + rates.shield,
          );
          if (rates.hull) s.hp = Math.min(s.profile.hp, s.hp + rates.hull);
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
      const ah = homeThreat(a.z) ? 0 : a.z.safe ? 1 : a.z.owner !== "ENEMY" ? 2 : 3,
        bh = homeThreat(b.z) ? 0 : b.z.safe ? 1 : b.z.owner !== "ENEMY" ? 2 : 3;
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
  const battlefield = analyzeBattlefield(obs),
    analysis = battlefield.zones,
    strategicNeeds = buildStrategicNeeds(obs, battlefield),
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
  if (!best) return { commands, reason: "forecast budget", budget, strategicNeeds };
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
  const allocationLedger = [];
  for (const f of own) {
    const cmd = commands[f.id], z = analysis.find(item => item.id === cmd?.zone);
    if (!z) continue;
    const end = Number.isFinite(z.conditionalCaptureFinish.ENEMY) ? Math.max(1, z.conditionalCaptureFinish.ENEMY) : (obs.ruleSnapshot?.clock?.turnSeconds ?? 30);
    reserveForceInterval(allocationLedger, `${cmd.kind}:${z.id}`, f.ships.filter(s => s.active && s.hp > 0).map(s => s.id), 0, end);
  }
  const integratedCandidates = createIntegratedCandidates(obs, { commands, strategicNeeds, battlefield, allocationLedger });
  return {
    commands,
    strategicNeeds,
    allocationLedger,
    integratedCandidates,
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
function draftPlacement(obs, home, types, meter = null, stage = "generation", team = "ENEMY") {
  const all = obs.fleets
      .flatMap((f) => f.ships)
      .filter((s) => s.active && s.hp > 0),
    bounds = obs.movementBounds ?? obs.ruleSnapshot?.map?.movementBounds,
    config = obs.ruleSnapshot?.economy ?? { spawnSpacing: 4, spawnRadius: 1.1 },
    draft = obs.fleets.find(f => f.team === team && f.draft && !f.locked),
    rotation = draft?.rotation ?? { x: 0, y: 0, z: 0, w: 1 },
    levels = draft?.spacingLevels ?? { x: "normal", y: "normal", z: "normal" };
  if (!bounds) return null;
  if(meter)chargeWork(meter,stage,types.length*types.length);
  const offsets = previewFormationOffsets(types.map((type, i) => ({ id: String(i).padStart(8, "0"), radius: obs.profiles[type]?.radius ?? config.spawnRadius })), rotation, levels, bounds, obs.ruleSnapshot?.formation?.spacing ?? 4, draft?.policy ?? "COLUMN");
  for (let depth = 0; depth <= (config.spawnSearchDepth ?? 48); depth += config.spawnSpacing)
    for (let ring = 0; ring <= 10; ring++)
      for (let x = -ring; x <= ring; x++)
        for (let y = -ring; y <= ring; y++) {
    if (Math.max(Math.abs(x), Math.abs(y)) !== ring) continue;
    if(meter)chargeWork(meter,stage,1+types.length*(all.length+types.length));
    const center = { x: home.center.x + x * config.spawnSpacing, y: home.center.y + y * config.spawnSpacing, z: home.center.z + (team === "ALLY" ? -depth : depth) }, placed = [];
    let ok = true;
    for (let i = 0; i < types.length; i++) {
      const p = obs.profiles[types[i]],
        r = p?.radius ?? 1.1,
        position = { x: center.x + offsets[i].x, y: center.y + offsets[i].y, z: center.z + offsets[i].z };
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
    if (ok) return { center, points: placed.map(p => p.position), rotation };
  }
  return null;
}
// Mirrors the authority's HOME-centered search using only detached positions.
function virtualReinforcementSpawns(obs, types, meter = null, stage = "generation", team = "ENEMY") {
  const bounds = obs.movementBounds ?? obs.ruleSnapshot?.map?.movementBounds;
  const home = obs.zones.find(z => z.type === "HOME" && z.affinity === team);
  if (!bounds || !home) return null;
  const config = obs.ruleSnapshot?.economy ?? { spawnSpacing: 4, spawnSearchDepth: 48, spawnRadius: 1.1 };
  const occupied = obs.fleets.flatMap(f => f.ships).filter(s => s.active && s.hp > 0).map(s => ({ position: s.position, radius: s.profile?.radius ?? config.spawnRadius }));
  const result = [];
  for (const type of types) {
    const radius = obs.profiles[type]?.radius ?? config.spawnRadius;
    let position = null;
    for (let depth = 0; depth <= (config.spawnSearchDepth ?? 48) && !position; depth += config.spawnSpacing) for (let ring = 0; ring <= 10 && !position; ring++) for (let x = -ring; x <= ring && !position; x++) for (let y = -ring; y <= ring; y++) {
      if (Math.max(Math.abs(x), Math.abs(y)) !== ring) continue;
      if(meter)chargeWork(meter,stage,1+occupied.length+result.length);
      const p = { x: home.center.x + x * config.spawnSpacing, y: home.center.y + y * config.spawnSpacing, z: home.center.z + (team === "ALLY" ? -depth : depth) };
      if (["x", "y", "z"].some(k => p[k] - radius < bounds.min[k] || p[k] + radius > bounds.max[k])) continue;
      if ([...occupied, ...result].some(o => dist(p, o.position) < radius + o.radius)) continue;
      position = p; break;
    }
    if (!position) return null;
    result.push({ position, radius });
  }
  return result;
}
// Sample a moving formation reference without changing either B0 or the fleet.
function estimateJoinWindow(obs, targetFleet, spawn, type, command, meter = null) {
  const p = obs.profiles[type];
  if (!targetFleet || !p || !spawn || !targetFleet.rotation) return { status: "UNKNOWN", seconds: null };
  const factor = obs.ruleSnapshot?.navigation?.fleetCruiseFactor ?? 0.8,
    turn = obs.ruleSnapshot?.clock?.turnSeconds ?? 30,
    step = Math.min(5, turn / 6), horizon = 8 * turn,
    ship = { id: "virtual-join", team: "ENEMY", position: spawn, rotation: { ...targetFleet.rotation }, profile: p, active: true, hp: p.hp, shield: p.shield },
    reinforcement = { position: spawn, ships: [ship] },
    slowedFleet = { ...targetFleet, ships: [...targetFleet.ships, ship] },
    goal = command?.target,
    routeLength = goal ? dist(targetFleet.position, goal) : 0,
    routeSpeed = goal ? speed(slowedFleet, goal, factor) : 0;
  for (let t = 0; t <= horizon; t += step) {
    if(meter)chargeWork(meter,"generation",1+targetFleet.ships.length);
    const fraction = routeLength > 0 ? Math.min(1, Math.max(0, routeSpeed * t / routeLength)) : 0;
    const reference = goal ? { x: targetFleet.position.x + (goal.x - targetFleet.position.x) * fraction, y: targetFleet.position.y + (goal.y - targetFleet.position.y) * fraction, z: targetFleet.position.z + (goal.z - targetFleet.position.z) * fraction } : targetFleet.position;
    if (travelETA(reinforcement, reference, factor) <= t) return { status: "ESTIMATED", seconds: t, reference };
  }
  return { status: "UNKNOWN", seconds: null, reason: "no intercept within preview horizon" };
}

// These plans are candidate data only. The v2.1 common evaluator owns final selection.
export function createIntegratedCandidates(obs, basePlan, meter = null) {
  const charge = n => { if(meter)chargeWork(meter,"generation",n); };
  const profiles = Object.values(obs.profiles).filter(p => Number.isFinite(p.price) && p.price > 0 && p.speed > 0),
    available = obs.fleets.filter(f => f.team === "ENEMY" && !f.draft && !f.locked && f.ships.some(s => s.active && s.hp > 0)),
    draft = obs.fleets.find(f => f.team === "ENEMY" && f.draft && !f.locked),
    canCreateDraft = !obs.fleets.some(f => f.team === "ENEMY" && f.draft),
    minFleet = obs.ruleSnapshot?.economy?.minNewFleetSize ?? 4,
    freeSlots = Math.max(0, obs.rules.maxOwned - (obs.ownAssetIds ?? []).length),
    cash = obs.scores.ENEMY,
    free = obs.reserves.filter(r => r.status === "OWNED"),
    assigned = obs.reserves.filter(r => r.status === "ASSIGNED" && r.fleetId === draft?.id),
    staged = (obs.staged ?? []).filter(s => s.fleetId === draft?.id),
    existingIds = new Set([...assigned, ...staged].map(s => s.id)),
    needDraft = Math.max(0, minFleet - existingIds.size),
    home = obs.zones.find(z => z.type === "HOME" && z.affinity === "ENEMY");
  const baselineOrders = structuredClone(basePlan.commands ?? {}),
    demands = (basePlan.strategicNeeds?.operations ?? []).filter(d => d.targetId),
    zoneById = new Map(obs.zones.map(z => [z.id,z]));
  const ids = new Set(), plans = [];
  function addPlan(investments, orders, operations, tags) {
    charge(1 + investments.length + Object.keys(orders).length + investments.reduce((n,b)=>n+(b.reserveIds?.length??0)+(b.purchaseLines?.length??0),0));
    const reserves = investments.flatMap(b => b.reserveIds), lines = investments.flatMap(b => b.purchaseLines);
    if (new Set(reserves).size !== reserves.length || lines.length > freeSlots || lines.reduce((s,l) => s + l.price,0) > cash) return;
    if (investments.filter(b => b.mode === "draft").length > 1) return;
    if (new Set(investments.map(b => b.targetFleetRef)).size !== investments.length) return;
    const key = JSON.stringify({ investments: investments.map(b => [b.mode,b.targetFleetRef,b.reserveIds,b.purchaseLines.map(l=>l.type)]), orders });
    if (ids.has(key)) return;
    ids.add(key);
    plans.push({ baseRevision: obs.planningStamp?.observationSignature ?? null, ruleRevision: obs.ruleSnapshot?.revision?.rules ?? null, turnId: obs.turn, canonicalKey: key, investments, orders, operations, jumps: [], ledger: [], seedTags: tags, policyVersion: "v2.1-candidates", assessment: null, diagnostics: ["candidate not evaluated by v2.1 comparator"] });
  }
  addPlan([], baselineOrders, [], ["SAVE", "AUTO_DEPLOY_EXISTING"]);
  const countDps = p => p.mounts.reduce((s,m) => s + m.dps,0);
  const roles = ["expand", "attack", "defend", "support", "rebuild"];
  const roleProfiles = Object.fromEntries(roles.map(role => {
    charge(profiles.length * (1+3*Math.ceil(Math.log2(profiles.length+1))));
    const ranked = profiles.map(p => ({ id:p.id, price:p.price, speed:p.speed, dps:countDps(p), ehp:p.hp+p.shield, radius:p.radius, role }));
    const metrics = role === "expand" || role === "rebuild" ? [x => x.price, x => -x.speed, x => -(x.dps+x.ehp/30)] : [x => x.price, x => -(x.dps+x.ehp/30), x => -x.speed];
    const chosen = [];
    for (const metric of metrics) {
      const p = ranked.reduce((best,item)=>!best||metric(item)<metric(best)||(metric(item)===metric(best)&&(item.price-best.price||item.id.localeCompare(best.id))<0)?item:best,null);
      if (p && !chosen.some(x => x.id === p.id)) chosen.push(p);
    }
    return [role, { assessed: ranked, representatives: chosen }];
  }));
  const bundles = [];
  const bundleKeys = new Set();
  const bucketCounts = new Map();
  const demandCounts = new Map(), modeCounts=new Map(), demandLimit=Math.max(4,Math.floor(96/Math.max(1,demands.length)));
  function addBundle(mode, targetFleetRef, demand, types, reserveIds = []) {
    charge(1 + types.length + reserveIds.length*(1+free.length));
    const modeKey=`${demand?.id}:${mode}`;
    if (bundles.length >= 96 || (demandCounts.get(demand?.id)??0)>=demandLimit || (modeCounts.get(modeKey)??0)>=Math.ceil(demandLimit/2) || (mode === "draft" && !draft && !canCreateDraft)) return;
    const bucket = `${demand?.id}:${mode}:${targetFleetRef}`;
    if ((bucketCounts.get(bucket) ?? 0) >= 4) return;
    const bundleKey = JSON.stringify([mode,targetFleetRef,demand?.id,types,reserveIds]);
    if (bundleKeys.has(bundleKey)) return;
    const reserved = reserveIds.map(id => free.find(r => r.id === id));
    if (reserved.some(r => !r)) return;
    const purchaseTypes = types.slice(reserveIds.length),
      purchaseLines = purchaseTypes.map((type,i) => ({ virtualShipId:`virtual:${mode}:${targetFleetRef}:${i}:${type}`, type, price:obs.profiles[type].price })),
      existingTypes = mode === "draft" ? [...new Map([...assigned,...staged].map(r=>[r.id,r.type])).values()] : [],
      allTypes = [...existingTypes,...reserved.map(r=>r.type),...purchaseTypes],
      total = purchaseLines.reduce((s,l)=>s+l.price,0);
    if (total > cash || purchaseLines.length > freeSlots || (mode === "draft" && allTypes.length < minFleet)) return;
    bundleKeys.add(bundleKey);
    bucketCounts.set(bucket, (bucketCounts.get(bucket) ?? 0) + 1);
    let preview = null;
    charge(Math.max(1,allTypes.length*allTypes.length));
    if (mode === "draft") {
      if (!home) return;
      try { preview = draftPlacement(obs, home, allTypes, meter); } catch (error) { if(String(error).includes("WORK_BUDGET:"))throw error; preview = null; }
    } else {
      const placed = virtualReinforcementSpawns(obs, [...reserved.map(r=>r.type), ...purchaseTypes], meter);
      const fleet = available.find(f => f.id === targetFleetRef),
        join = placed?.map((p,i) => estimateJoinWindow(obs, fleet, p.position, [...reserved.map(r=>r.type), ...purchaseTypes][i], baselineOrders[targetFleetRef],meter));
      preview = placed ? { points: placed.map(p=>p.position), joinForecast: join } : null;
    }
    const bundle = { bundleId:`${mode}:${targetFleetRef}:${bundles.length}`, mode, targetFleetRef, reserveIds, assignedExistingIds: mode === "draft" ? [...existingIds] : [], purchaseLines, estimatedCost:total, intendedOperationId:demand?.id ?? null, placementStatus:preview ? "UNKNOWN" : "UNKNOWN_NO_PLACEMENT", placementPreview:preview, failureFallback:"KEEP" };
    bundles.push(bundle);
    demandCounts.set(demand?.id,(demandCounts.get(demand?.id)??0)+1);
    modeCounts.set(modeKey,(modeCounts.get(modeKey)??0)+1);
  }
  for (const demand of demands) {
    const role = demand.kind === "SAFE_EXPAND" ? "expand" : demand.kind === "DEFEND" ? "defend" : demand.kind === "REPAIR" ? "support" : "attack";
    const zone=zoneById.get(demand.targetId), from=home?.center??zone?.center;
    const enemyForce=demand.localForce?.BASE?.ALLY, ownForce=demand.localForce?.BASE?.ENEMY;
    const value=p=>{
      const travel=from&&zone?dist(from,zone.center)/Math.max(.01,p.speed):0;
      const dps=countDps(p), range=Math.max(0,...p.mounts.map(m=>m.range)), ehp=p.hp+p.shield;
      const combat=(dps*(1+range/100)+ehp/30)/p.price;
      const response=Number.isFinite(demand.deadline)?1/(1+Math.max(0,travel-demand.deadline)/30):1;
      const need=1+Math.max(0,(enemyForce?.D??0)-(ownForce?.D??0))/Math.max(1,enemyForce?.D??0);
      return role==="expand" ? (1+(demand.economicDelta??0))/(p.price*(1+travel/30)) : role==="support" ? combat*response/(1+travel/30) : combat*response*need;
    };
    charge(profiles.length*Math.max(1,Math.ceil(Math.log2(profiles.length+1))));
    const representatives=profiles.slice().sort((a,b)=>value(b)-value(a)||a.price-b.price||a.id.localeCompare(b.id)).slice(0,3);
    for (const p of representatives) {
      const compatible = free.filter(r=>r.type === p.id), missing = Math.max(1, demand.missingEstimate ?? 0),
        maximum = Math.min(freeSlots + compatible.length, compatible.length + Math.floor(cash / p.price)),
        quantities = [...new Set([1, missing, Math.ceil(missing*1.25), maximum])].filter(n=>n>0 && n<=maximum);
      for (const f of available) for (const n of quantities) {
        addBundle("reinforce", f.id, demand, Array(n).fill(p.id), []);
        if (compatible.length) addBundle("reinforce", f.id, demand, Array(n).fill(p.id), compatible.slice(0,n).map(r=>r.id));
      }
      const draftCount = Math.max(needDraft, missing);
      if (draftCount <= maximum && (needDraft > 0 || draft)) {
        addBundle("draft", draft?.id ?? "virtual-draft", demand, Array(draftCount).fill(p.id), []);
        if (compatible.length) addBundle("draft", draft?.id ?? "virtual-draft", demand, Array(draftCount).fill(p.id), compatible.slice(0,draftCount).map(r=>r.id));
      }
    }
    if (representatives.length > 1 && needDraft > 1) {
      const first = Math.floor(needDraft / 2), mixed = [...Array(first).fill(representatives[0].id), ...Array(needDraft - first).fill(representatives[1].id)];
      addBundle("draft", draft?.id ?? "virtual-draft", demand, mixed);
    }
  }
  const turnSeconds = obs.ruleSnapshot?.clock?.turnSeconds ?? 30;
  function demandOrders(demand, fleet, policy) {
    const z = zoneById.get(demand.targetId); if (!z) return null;
    const grid = obs.ruleSnapshot?.map?.grid, bounds = obs.bounds;
    const target = Object.fromEntries(["x","y","z"].map(k => {
      const raw = z.center[k], origin = grid?.origin?.[k] ?? 0, spacing = grid?.spacing ?? 2;
      return [k, Math.max(bounds?.min[k] ?? -Infinity, Math.min(bounds?.max[k] ?? Infinity, origin + Math.round((raw-origin)/spacing)*spacing))];
    }));
    return { ...baselineOrders, [fleet]: { kind:demand.kind, target, policy, zone:z.id } };
  }
  // Build one complete independent expansion plan before beam combinations.
  if (available.length >= 2) {
    const options=[];
    for(const d of demands.filter(d=>d.kind==="SAFE_EXPAND"||d.kind==="CONTEST")) {
      const z=basePlan.battlefield?.zones.find(z=>z.id===d.targetId);if(!z)continue;
      for(const f of available) {
        const eta=fleetSummarizedETA(z,f.id), finish=eta+z.remaining.ENEMY;
        if(!Number.isFinite(finish))continue;
        const competitive=Number.isFinite(z.enemyEta)?Math.max(-2,Math.min(2,(z.enemyEta-finish)/turnSeconds)):2;
        const value=(z.economicDelta.ENEMY??0)/(1+finish/turnSeconds)+competitive;
        options.push({d,f,finish,value});
      }
    }
    charge(options.length*Math.max(1,Math.ceil(Math.log2(options.length+1))));
    options.sort((a,b)=>b.value-a.value||a.finish-b.finish||a.f.id.localeCompare(b.f.id)||a.d.targetId.localeCompare(b.d.targetId));
    const fleetIds=new Set(),targets=new Set(), operations=[], orders={...baselineOrders};
    for(const choice of options) {
      if(fleetIds.has(choice.f.id)||targets.has(choice.d.targetId))continue;
      const order=demandOrders(choice.d,choice.f.id,"COLUMN");if(!order)continue;
      orders[choice.f.id]=order[choice.f.id];fleetIds.add(choice.f.id);targets.add(choice.d.targetId);
      operations.push({operationId:choice.d.id,fleetRefs:[choice.f.id],targetId:choice.d.targetId,deadline:choice.d.deadline});
    }
    if(operations.length>=2)addPlan([],orders,operations,["INDEPENDENT_EXPAND"]);
  }
  for (const demand of demands) {
    const eligible = available.filter(f=>demand.eligibleFleetIds?.includes(f.id));
    for (const f of eligible.slice(0,3)) for (const policy of demand.kind === "DEFEND" ? ["POINT_DEFENSE", "LINE"] : ["COLUMN", "LINE", "BREAKTHROUGH"]) {
      const orders = demandOrders(demand,f.id,policy); if (orders) addPlan([],orders,[{operationId:demand.id, fleetRefs:[f.id], targetId:demand.targetId, deadline:demand.deadline}], ["OPERATION",policy]);
    }
    if (eligible.length >= 2) {
      const z=basePlan.battlefield?.zones.find(z=>z.id===demand.targetId);
      const pair = eligible.slice().sort((a,b)=>(z?fleetSummarizedETA(z,a.id)-fleetSummarizedETA(z,b.id):0)||a.id.localeCompare(b.id)).slice(0,2), orders = demandOrders(demand,pair[0].id,"LINE");
      if (orders) { orders[pair[1].id] = { ...orders[pair[0].id], kind:"SUPPORT" }; addPlan([],orders,[{operationId:demand.id, fleetRefs:pair.map(f=>f.id), targetId:demand.targetId, deadline:demand.deadline}], ["JOINT"]); }
    }
  }
  if (available.length >= 2) {
    const [a,b] = available;
    if (baselineOrders[a.id] && baselineOrders[b.id]) addPlan([], { ...baselineOrders, [a.id]: baselineOrders[b.id], [b.id]: baselineOrders[a.id] }, [], ["ORDER_EXCHANGE"]);
  }
  const diverseBundles = [], bundleGroups = new Map();
  for (const b of bundles) {const group=`${b.intendedOperationId}:${b.mode}:${b.targetFleetRef}`;if(!bundleGroups.has(group))bundleGroups.set(group,[]);if(bundleGroups.get(group).length<3)bundleGroups.get(group).push(b);}
  while(bundleGroups.size) for(const [key,group] of bundleGroups) {diverseBundles.push(group.shift());if(!group.length)bundleGroups.delete(key);}
  for (const b of diverseBundles.slice(0,48)) {
    const demand = demands.find(d=>d.id === b.intendedOperationId), orders = demand ? demandOrders(demand,b.targetFleetRef,"COLUMN") : baselineOrders;
    addPlan([b],orders ?? baselineOrders,demand ? [{operationId:demand.id,fleetRefs:[b.targetFleetRef],targetId:demand.targetId,deadline:demand.deadline}] : [],[b.purchaseLines.length === 0 ? "DEPLOY_EXISTING" : b.mode === "draft" ? (available.length ? "EXPAND" : "REBUILD") : "REINFORCE"]);
  }
  if (!available.length && needDraft > 0 && (draft || canCreateDraft) && profiles.length) {
    const cheapest = profiles.slice().sort((a,b) => a.price-b.price || a.id.localeCompare(b.id))[0],
      count = Math.min(freeSlots, needDraft - 1, Math.floor(cash / cheapest.price));
    if (count > 0 && count < needDraft) {
      const b = { bundleId:"stage:rebuild", mode:"stage", targetFleetRef:draft?.id ?? "virtual-draft", reserveIds:[], assignedExistingIds:[...existingIds], purchaseLines:Array.from({length:count},(_,i)=>({virtualShipId:`virtual:stage:${i}:${cheapest.id}`,type:cheapest.id,price:cheapest.price})), estimatedCost:count*cheapest.price, intendedOperationId:null, placementStatus:"NOT_DEPLOYABLE", placementPreview:null, failureFallback:"KEEP" };
      addPlan([b],baselineOrders,[],["STAGE","REBUILD"]);
    }
  }
  for (let i=0; i<Math.min(diverseBundles.length,24); i++) for (let j=i+1; j<Math.min(diverseBundles.length,24); j++) {
    const a=diverseBundles[i], b=diverseBundles[j];
    if (a.intendedOperationId === b.intendedOperationId || a.targetFleetRef === b.targetFleetRef || (a.mode === "draft" && b.mode === "draft")) continue;
    const first = demands.find(d=>d.id === a.intendedOperationId), second = demands.find(d=>d.id === b.intendedOperationId);
    const firstOrder = first ? demandOrders(first,a.targetFleetRef,"COLUMN") : null;
    const secondOrder = second ? demandOrders(second,b.targetFleetRef,"COLUMN") : null;
    const orders = { ...baselineOrders, ...(firstOrder?.[a.targetFleetRef] ? { [a.targetFleetRef]: firstOrder[a.targetFleetRef] } : {}), ...(secondOrder?.[b.targetFleetRef] ? { [b.targetFleetRef]: secondOrder[b.targetFleetRef] } : {}) };
    const operations = [first,second].filter(Boolean).map((d,i)=>({operationId:d.id,fleetRefs:[i === 0 ? a.targetFleetRef : b.targetFleetRef],targetId:d.targetId,deadline:d.deadline}));
    addPlan([a,b],orders,operations,["COMPOUND"]);
  }
  return { plans, roleProfiles, assumptions: ["candidate generation only", "placement UNKNOWN until authoritative deployment", "common forecast and comparator pending"], turnSeconds };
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
    home = obs.zones.find((z) => z.type === "HOME" && z.affinity === "ENEMY"),
    minFleet = obs.ruleSnapshot?.economy?.minNewFleetSize ?? 4;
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
        mode === "draft" ? Math.max(0, minFleet - assigned.length) : types.length,
      reserves = free.slice(0, capacity),
      needed =
        mode === "draft"
          ? Math.max(0, minFleet - assigned.length - reserves.length)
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
      add("draft", draft, Array(minFleet).fill(p.id));
    if (selected.length > 1)
      add("draft", draft, Array.from({ length: minFleet }, (_, i) => i < Math.floor(minFleet / 2) ? selected[0].id : selected[1].id));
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
    const spawns = c.mode === "reinforce" ? virtualReinforcementSpawns(obs, types) : null;
    if (c.mode === "reinforce" && !spawns) continue;
    types.forEach((type, i) => {
      const q = obs.profiles[type];
      if (!q) return;
      const ready = c.mode === "draft",
        spawn = spawns?.[i]?.position,
        position = ready
          ? {
              x: home.center.x + (i % 2) * spacing,
              y: home.center.y,
              z: home.center.z + Math.floor(i / 2) * spacing,
            }
          : { ...spawn };
      vf.ships.push({
        id: "investment-" + id + "-" + i,
        type: q.id,
        team: "ENEMY",
        position,
        rotation: { ...(vf.rotation ?? c.target?.rotation ?? { x: 0, y: 0, z: 0, w: 1 }) },
        hp: q.hp,
        shield: q.shield,
        active: ready,
        availableAt: ready
          ? null
          : Math.ceil(
              dist(spawn, c.target.position) / Math.max(0.1, q.speed * (obs.ruleSnapshot?.navigation?.fleetCruiseFactor ?? 0.8)),
            ),
        charging: false,
        profile: q,
      });
    });
    if (c.mode === "draft") {
      const placement = draftPlacement(obs, home, types);
      if (!placement) continue;
      vf.position = { ...placement.center };
      for (let i = 0; i < vf.ships.length; i++) {
        vf.ships[i].position = { ...placement.points[i] };
        vf.ships[i].rotation = { ...placement.rotation };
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
    const reserves = free.slice(0, Math.max(0, minFleet - assigned.length)),
      needed = Math.max(0, minFleet - assigned.length - reserves.length),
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

// Deterministic work accounting is independent of wall-clock execution.
export function createWorkMeter(revealed = false) {
  const stages = revealed ? { generation: 200000, coarse: 960000, detail: 1100000 } : { generation: 400000, coarse: 1920000, detail: 2200000 };
  return { stages, used: { generation: 0, coarse: 0, detail: 0 }, pairs: { coarse: 0, detail: 0 }, completed:{coarse:0,detail:0}, limits: revealed ? { coarse: 12, detail: 5 } : { coarse: 24, detail: 10 }, exhausted: { generation:false, coarse:false, detail:false }, pairUsed: 0, pairLimit: 0, incomplete: [], cache:new Map(), cacheHits:0, softOverruns:[], steps:0 };
}
function stageWorkLimit(meter, stage) {
  const generationLimit=Math.floor(meter.stages.generation*.9);
  const unusedGeneration=Math.max(0,generationLimit-meter.used.generation);
  if(stage==="generation") return generationLimit;
  const coarseLimit=meter.stages.coarse+unusedGeneration;
  return stage==="coarse" ? coarseLimit : meter.stages.detail+Math.max(0,coarseLimit-meter.used.coarse);
}
function chargeWork(meter, stage, count = 1) {
  const limit=stageWorkLimit(meter,stage);
  if (meter.used[stage] + count > limit) { meter.exhausted[stage] = true; throw Error("WORK_BUDGET:" + stage); }
  if (stage !== "generation" && meter.pairUsed + count > meter.pairLimit) throw Error("WORK_BUDGET:" + stage);
  meter.used[stage] += count;
  if (stage !== "generation") meter.pairUsed += count;
  if(meter.workPhase){meter.workBreakdown??={};meter.workBreakdown[meter.workPhase]=(meter.workBreakdown[meter.workPhase]??0)+count;}
}
// Search bookkeeping is outside an individual BASE/RISK pair, but still
// belongs to the same deterministic stage limit and its reserved work.
function chargeStageOverhead(meter,stage,count,reserved=0) {
  if(meter.used[stage]+count>stageWorkLimit(meter,stage)-reserved)return false;
  meter.used[stage]+=count;return true;
}
function forecastAsset(ship) {
  if (!ship.profile || ship.hp <= 0) return 0;
  const p = ship.profile;
  return p.price * (0.35 + (p.shield > 0 ? 0.5 : 0.65) * clamp(ship.hp / p.hp, 0, 1) + (p.shield > 0 ? 0.15 * clamp(ship.shield / p.shield, 0, 1) : 0));
}
function valueDiff(state) {
  let enemy = 0, ally = 0;
  for (const s of state.ships) if (s.team === "ENEMY") enemy += forecastAsset(s); else ally += forecastAsset(s);
  return { cash: state.cash.ENEMY - state.cash.ALLY, asset: enemy - ally };
}
function segmentBoxCrossings(start,end,zone) {
  let lo=0,hi=1;
  for(const k of ["x","y","z"]) {
    const delta=end[k]-start[k];
    if(Math.abs(delta)<1e-9) { if(start[k]<zone.min[k]||start[k]>zone.max[k])return null;continue; }
    let a=(zone.min[k]-start[k])/delta,b=(zone.max[k]-start[k])/delta;
    if(a>b)[a,b]=[b,a];lo=Math.max(lo,a);hi=Math.min(hi,b);if(lo>hi)return null;
  }
  return {entry:lo,exit:hi};
}
function buildForecastZoneIndex(zones,meter,stage) {
  chargeWork(meter,stage,3*zones.length*Math.max(1,Math.ceil(Math.log2(3*zones.length+1))));
  const lengths=zones.flatMap(z=>["x","y","z"].map(k=>z.max[k]-z.min[k])).filter(n=>n>0).sort((a,b)=>a-b);
  const size=lengths[Math.floor(lengths.length/2)]??1, buckets=new Map();
  const cells=(a,b)=>{
    const result=[];const lo=["x","y","z"].map(k=>Math.floor(Math.min(a[k],b[k])/size)),hi=["x","y","z"].map(k=>Math.floor(Math.max(a[k],b[k])/size));
    for(let x=lo[0];x<=hi[0];x++)for(let y=lo[1];y<=hi[1];y++)for(let z=lo[2];z<=hi[2];z++){chargeWork(meter,stage,1);result.push(`${x},${y},${z}`);}
    return result;
  };
  for(const z of zones)for(const key of cells(z.min,z.max)){chargeWork(meter,stage,1);if(!buckets.has(key))buckets.set(key,[]);buckets.get(key).push(z);}
  return (a,b=a)=>{
    const result=new Set();
    for(const key of cells(a,b)){const list=buckets.get(key)??[];chargeWork(meter,stage,1+list.length);for(const z of list)result.add(z);}
    return result;
  };
}
function createForecastState(obs, meter = null, stage = "coarse") {
  if(meter){const ships=obs.fleets.reduce((n,f)=>n+f.ships.length,0),profileNodes=Object.values(obs.profiles).reduce((n,p)=>n+1+(p.mounts??[]).reduce((sum,m)=>sum+1+(m.lookup?.length??0)+(m.groups??[]).reduce((count,g)=>count+g.length,0),0),0);chargeWork(meter,stage,obs.fleets.length+obs.zones.length+(obs.reserves?.length??0)+(obs.staged?.length??0)+ships+profileNodes);}
  const fleets = structuredClone(obs.fleets), ships = fleets.flatMap(f => f.ships.map(s => ({ ...s, fleetId:f.id, lastHit:s.lastDamageTime ?? -Infinity })));
  const ids = new Set(ships.map(s => s.id));
  for (const r of [...(obs.reserves ?? []), ...(obs.staged ?? [])]) {
    if (ids.has(r.id)) continue;
    const p = obs.profiles[r.type]; if (!p) continue;
    ships.push({ id:r.id, type:r.type, team:"ENEMY", fleetId:r.fleetId, position:null, rotation:null, profile:p, hp:r.hp ?? p.hp, shield:r.shield ?? p.shield, active:false, lifecycle:r.status ?? "STAGED" }); ids.add(r.id);
  }
  return { time:0, fleets, ships, zones:structuredClone(obs.zones), cash:{...obs.scores}, peaks:{...obs.peaks}, disabled:{ ENEMY:new Set(), ALLY:new Set() }, terminal:null, checkpoints:[], ledger:[], nextScore:(obs.ruleSnapshot?.clock?.scoreIntervalTicks - obs.ruleSnapshot?.clock?.scoreTickPhase) * obs.ruleSnapshot?.clock?.fixedDt };
}
function setForecastOrders(state, orders) {
  for (const fleet of state.fleets) {
    const order = orders[fleet.id];
    if (order && order.kind !== "KEEP" && !fleet.locked) { fleet.goal = order.target ? {...order.target} : null; fleet.policy = order.policy ?? fleet.policy; fleet.patrol=order.kind==="PATROL"&&order.patrol?.length ? order.patrol.map(point) : null; fleet.patrolIndex=order.patrolIndex??0; fleet.encounter=null; }
    else if (fleet.goal === undefined) fleet.goal = fleet.move ? {...fleet.move} : null;
    if(fleet.policy==="POINT_DEFENSE"&&fleet.defensePoint)fleet.goal={...fleet.defensePoint};
  }
}
function applyForecastAutomaticDeployments(state, obs, meter, stage) {
  const groups = new Map();
  for (const s of state.ships) {
    if (s.active || !s.fleetId || !["ASSIGNED", "STAGED"].includes(s.lifecycle)) continue;
    if (!groups.has(s.fleetId)) groups.set(s.fleetId, []);
    groups.get(s.fleetId).push(s);
  }
  chargeWork(meter,stage,groups.size*Math.max(1,Math.ceil(Math.log2(groups.size+1))));
  for (const [id, members] of [...groups].sort(([a],[b])=>a.localeCompare(b))) {
    chargeWork(meter, stage, members.length);
    const fleet=state.fleets.find(f=>f.id===id); if (!fleet || fleet.locked) continue;
    const min=obs.ruleSnapshot.economy.minNewFleetSize;
    if(fleet.draft && members.length<min)continue;
    const home=obs.zones.find(z=>z.type==="HOME"&&z.affinity===fleet.team);
    const types=members.map(s=>s.type);
    chargeWork(meter,stage,state.fleets.length*state.ships.length);
    const occupancyObs={...obs,fleets:state.fleets.map(f=>({...f,ships:state.ships.filter(s=>s.fleetId===f.id)}))};
    const preview=fleet.draft ? (home ? draftPlacement(occupancyObs,home,types,meter,stage,fleet.team) : null) : virtualReinforcementSpawns(occupancyObs,types,meter,stage,fleet.team);
    const points=fleet.draft ? preview?.points : preview?.map(p=>p.position);
    if(!points || points.length!==members.length)continue;
    for(let i=0;i<members.length;i++) {const s=members[i];s.position={...points[i]};s.rotation={...(fleet.rotation??{x:0,y:0,z:0,w:1})};s.active=true;s.lifecycle="ACTIVE";s.joinAt=fleet.draft?null:Infinity;if(!fleet.ships.some(x=>x.id===s.id))fleet.ships.push({id:s.id});}
    if(fleet.draft){fleet.position={...preview.center};fleet.draft=false;}
  }
}
function applyForecastInvestments(state, obs, plan, scenario, turnIndex, meter, stage) {
  for (const bundle of plan.investments ?? []) {
    const lines = bundle.purchaseLines ?? [], existing = bundle.reserveIds ?? [];
    const membersBound=lines.length+existing.length+(bundle.assignedExistingIds?.length??0),shipsBound=state.ships.length+lines.length;
    chargeWork(meter, stage, 1+state.fleets.length+lines.length*shipsBound+membersBound*(2*shipsBound+membersBound+1));
    let fleet = state.fleets.find(f=>f.id === bundle.targetFleetRef);
    if (!fleet && bundle.mode === "draft") { fleet = { id:bundle.targetFleetRef, team:"ENEMY", ships:[], position:bundle.placementPreview?.center ?? null, rotation:bundle.placementPreview?.rotation ?? {x:0,y:0,z:0,w:1}, draft:true }; state.fleets.push(fleet); }
    const purchased = [];
    for (const line of lines) {
      const p = obs.profiles[line.type];
      if (!p || state.cash.ENEMY < p.price || state.ships.filter(s=>s.team === "ENEMY" && s.hp > 0).length >= obs.rules.maxOwned) continue;
      const id = `${scenario}:${turnIndex}:${bundle.bundleId}:${line.virtualShipId}`;
      state.cash.ENEMY -= p.price;
      const s = { id, type:p.id, team:"ENEMY", hp:p.hp, shield:p.shield, profile:p, active:false, position:null, rotation:null, fleetId:fleet?.id, lifecycle:"OWNED" };
      state.ships.push(s); purchased.push(s); state.ledger.push({time:state.time,kind:"purchase",id,price:p.price});
    }
    const memberIds = [...new Set([...(bundle.assignedExistingIds ?? []), ...existing])];
    const members = [...memberIds.map(id=>state.ships.find(s=>s.id === id && !s.active && s.team === "ENEMY")).filter(Boolean), ...purchased];
    if (!fleet || bundle.mode === "stage") continue;
    let points = bundle.placementPreview?.points;
    const occupied=state.ships.filter(s=>s.active&&s.hp>0&&s.position&&!members.some(m=>m.id===s.id)), bounds=obs.ruleSnapshot.map.movementBounds;
    if(points && bundle.mode === "draft") {
      const legal=members.every((s,i)=>{const p=points[i],r=s.profile?.radius??obs.ruleSnapshot.economy.spawnRadius;return p&&["x","y","z"].every(k=>p[k]-r>=bounds.min[k]&&p[k]+r<=bounds.max[k])&&occupied.every(o=>dist(p,o.position)>=r+(o.profile?.radius??obs.ruleSnapshot.economy.spawnRadius))&&members.slice(0,i).every((other,j)=>dist(p,points[j])>=r+(other.profile?.radius??obs.ruleSnapshot.economy.spawnRadius));});
      if(!legal)points=null;
    }
    for (let i=0;i<members.length;i++) {
      const s = members[i], candidate=points?.[i], radius=s.profile?.radius??obs.ruleSnapshot.economy.spawnRadius;
      const pos = candidate && ["x","y","z"].every(k=>candidate[k]-radius>=bounds.min[k]&&candidate[k]+radius<=bounds.max[k]) && occupied.every(o=>dist(candidate,o.position)>=radius+(o.profile?.radius??obs.ruleSnapshot.economy.spawnRadius)) ? candidate : null;
      if (!pos) { s.lifecycle = "ASSIGNED"; s.fleetId=fleet.id; continue; }
      s.position = {...pos}; s.rotation = {...(fleet.rotation ?? {x:0,y:0,z:0,w:1})}; s.active=true; s.lifecycle="ACTIVE"; s.fleetId=fleet.id;
      s.joinAt = bundle.mode === "reinforce" ? (bundle.placementPreview?.joinForecast?.[i]?.seconds ?? Infinity) : null;
      occupied.push(s);
      if (!fleet.ships.some(x=>x.id === s.id)) fleet.ships.push({id:s.id});
    }
    if (bundle.mode === "draft" && points) { fleet.position={...(bundle.placementPreview.center ?? points[0])}; fleet.draft=false; }
  }
}
// Representative policy runs only at future preparation boundaries and never recurses.
export function futurePolicy(state, team, obs, scenario, meter, stage, remaining = Infinity) {
  // Charge the repeated eligibility, local-strength and ETA scans before
  // constructing any of the bounded representative intents.
  chargeWork(meter,stage,state.ships.length*(4+state.fleets.length)+state.zones.length*(1+state.fleets.length));
  const fleets = state.fleets.filter(f=>f.team===team && !f.locked && state.ships.some(s=>s.fleetId===f.id && s.active && s.hp>0));
  const T=obs.ruleSnapshot.clock.turnSeconds, free=obs.rules.maxOwned-state.ships.filter(s=>s.team===team && s.hp>0).length;
  const profiles=Object.values(obs.profiles).filter(p=>p.price>0 && p.speed>0);
  chargeWork(meter,stage,Math.max(1,2*profiles.length*Math.ceil(Math.log2(profiles.length+1))));
  const cheapest=profiles.slice().sort((a,b)=>a.price-b.price||a.id.localeCompare(b.id))[0];
  const strongest=profiles.slice().sort((a,b)=>((b.hp+b.shield)/b.price+(b.mounts??[]).reduce((n,m)=>n+m.dps,0)/b.price)-((a.hp+a.shield)/a.price+(a.mounts??[]).reduce((n,m)=>n+m.dps,0)/a.price)||a.id.localeCompare(b.id))[0];
  const fast=profiles.slice().sort((a,b)=>(b.speed/b.price)-(a.speed/a.price)||a.id.localeCompare(b.id))[0];
  const enemies=state.fleets.filter(f=>f.team!==team && f.position && state.ships.some(s=>s.fleetId===f.id&&s.active&&s.hp>0));
  const expansion=state.zones.filter(z=>z.type!=="HOME"&&z.owner!==team), home=state.zones.find(z=>z.type==="HOME"&&z.affinity===team);
  const opponentHome=state.zones.find(z=>z.type==="HOME"&&z.affinity!==team);
  const longestObjective=expansion.reduce((m,z)=>{
    const arrivals=fleets.map(f=>travelETA({...f,ships:state.ships.filter(s=>s.fleetId===f.id&&s.active&&s.hp>0)},z.center,obs.ruleSnapshot.navigation.fleetCruiseFactor)).filter(Number.isFinite);
    return arrivals.length ? Math.max(m,Math.min(...arrivals)+captureSeconds(z,obs.rules,team)) : m;
  },0);
  const W=Math.min(remaining,3*T,Math.max(2*T,longestObjective));
  function representative(mode,p,growth=1) {
    const orders={}, used=new Set(), timeline=[]; let gain=0, danger=0, assetChange=0, avoidsLoss=false, directWin=false;
    for(const f of fleets) {
      const targets=mode==="DEFEND" ? state.zones.filter(z=>z.owner===team&&enemies.some(e=>dist(e.position,z.center)<T*(p?.speed??1))) : [...expansion.filter(z=>!used.has(z.id)),...(opponentHome&&!used.has(opponentHome.id)?[opponentHome]:[])];
      chargeWork(meter,stage,Math.max(1,targets.length*Math.ceil(Math.log2(targets.length+1))));
      const ongoing=f.goal&&targets.find(z=>inside(f.goal,z));
      targets.sort((a,b)=>(a===ongoing?0:1)-(b===ongoing?0:1)||dist(f.position,a.center)-dist(f.position,b.center)||a.id.localeCompare(b.id));
      const z=targets[0];if(!z)continue;used.add(z.id);
      const eta=travelETA({...f,ships:state.ships.filter(s=>s.fleetId===f.id&&s.active&&s.hp>0)},z.center,obs.ruleSnapshot.navigation.fleetCruiseFactor), capture=captureSeconds(z,obs.rules,team);
      const nearest=Math.min(Infinity,...enemies.map(e=>dist(e.position,z.center)/Math.max(0.01,p?.speed??1)));
      const safe=eta+capture<nearest;
      if(Number.isFinite(nearest) && nearest<=W) timeline.push({time:nearest,zone:z.id,kind:"OPPONENT_RESPONSE"});
      if(!safe && eta<=W) timeline.push({time:eta,zone:z.id,kind:"CONTEST_BEGIN"});
      if(mode==="DEFEND"&&z.type==="HOME"&&z.captureFaction&&z.captureFaction!==team&&eta<=(1-z.progress)*captureSeconds(z,obs.rules,z.captureFaction))avoidsLoss=true;
      if(mode!=="DEFEND"&&z.type==="HOME"&&safe&&eta+capture<=W)directWin=true;
      if(mode!=="DEFEND" && safe && eta+capture<=W)timeline.push({time:eta+capture,zone:z.id,kind:"CAPTURE"});
      if(!safe)danger+=Math.max(0,W-eta)*0.1;
      orders[f.id]={kind:mode==="DEFEND"?"DEFEND":"CAPTURE",target:{...z.center},policy:mode==="DEFEND"?"POINT_DEFENSE":"COLUMN",zone:z.id};
      if (safe && eta+capture<W) {
        chargeWork(meter,stage,expansion.length*Math.max(1,Math.ceil(Math.log2(expansion.length+1))));
        const next=expansion.filter(other=>other.id!==z.id&&!used.has(other.id))
          .sort((a,b)=>dist(z.center,a.center)-dist(z.center,b.center)||a.id.localeCompare(b.id))[0];
        if(next) {
          const finish=eta+capture+dist(z.center,next.center)/Math.max(.01,p?.speed??1)+captureSeconds(next,obs.rules,team);
          if(finish<=W && enemies.every(e=>dist(e.position,next.center)/Math.max(.01,p?.speed??1)>finish)) {
            used.add(next.id); timeline.push({time:finish,zone:next.id,kind:"CAPTURE"});
          }
        }
      }
    }
    const existingDraft=state.fleets.find(f=>f.team===team&&f.draft&&!f.locked),
      pending=existingDraft?state.ships.filter(s=>s.fleetId===existingDraft.id&&!s.active&&s.hp>0).length:0;
    const spare=state.ships.filter(s=>s.team===team&&!s.active&&s.hp>0&&!s.fleetId&&s.lifecycle==="OWNED");
    const focus=orders[fleets[0]?.id]?.target ?? fleets[0]?.position ?? home?.center;
    const localFleets=new Set(state.fleets.filter(f=>f.position&&focus&&dist(f.position,focus)<=T*Math.max(.01,p?.speed??1)).map(f=>f.id));
    chargeWork(meter,stage,state.fleets.length+state.ships.length);
    const ownPower=state.ships.filter(s=>s.team===team&&s.active&&s.hp>0&&localFleets.has(s.fleetId)).reduce((n,s)=>n+s.hp+s.shield,0);
    const hostilePower=state.ships.filter(s=>s.team!==team&&s.active&&s.hp>0&&localFleets.has(s.fleetId)).reduce((n,s)=>n+s.hp+s.shield,0);
    const gap=Math.max(0,hostilePower-ownPower);
    const operationNeed=mode==="EXPAND"&&expansion.length>fleets.length ? Math.min(2,expansion.length-fleets.length) : 0;
    const requested=fleets.length?Math.max(1,Math.ceil(gap/Math.max(1,(p?.hp??0)+(p?.shield??0))),operationNeed)*growth:Math.max(0,obs.ruleSnapshot.economy.minNewFleetSize-pending);
    const capacity=spare.length+Math.min(Math.max(0,free),p?Math.floor(state.cash[team]/p.price):0);
    const required=fleets.length?Math.min(requested,capacity):requested;
    const reserveIds=spare.slice(0,required).map(s=>s.id);
    const count=Math.max(0,required-reserveIds.length),cost=count?(p?.price??Infinity)*count:0;
    const affordable=p&&required>0&&free>=count&&state.cash[team]>=cost;
    const buy=mode!=="SAVE"&&affordable?{type:p.id,count,cost,reserveIds,targetFleetId:fleets[0]?.id??existingDraft?.id??null,createDraft:!fleets.length}:null;
    const buys=buy?[buy]:[];
    if(mode==="DEFEND"&&buy&&count>0&&fleets.length>1&&free>=2*count&&state.cash[team]>=2*cost&&enemies.some(e=>dist(e.position,fleets[1].position)<=T*p.speed)) {
      buys.push({type:p.id,count,cost,reserveIds:[],targetFleetId:fleets[1].id});
    }
    if(mode==="EXPAND"&&buy&&fleets.length&&home&&expansion.length) {
      chargeWork(meter,stage,expansion.length*Math.max(1,Math.ceil(Math.log2(expansion.length+1))));
      const size=Math.max(0,obs.ruleSnapshot.economy.minNewFleetSize-pending), remainingSpare=spare.filter(s=>!reserveIds.includes(s.id)).slice(0,size), draftCount=size-remainingSpare.length, draftCost=draftCount*p.price;
      const z=expansion.filter(z=>!used.has(z.id)).sort((a,b)=>dist(home.center,a.center)-dist(home.center,b.center)||a.id.localeCompare(b.id))[0];
      if(z && free>=count+draftCount && state.cash[team]>=cost+draftCost) {
        buys.push({type:p.id,count:draftCount,cost:draftCost,reserveIds:remainingSpare.map(s=>s.id),targetFleetId:existingDraft?.id??null,createDraft:!existingDraft,target:{...z.center}});
        const finish=dist(home.center,z.center)/Math.max(.01,p.speed*obs.ruleSnapshot.navigation.fleetCruiseFactor)+captureSeconds(z,obs.rules,team);
        if(finish<=W && enemies.every(e=>dist(e.position,z.center)/Math.max(.01,p.speed)>finish)) {
          used.add(z.id); timeline.push({time:finish,zone:z.id,kind:"CAPTURE"});
        }
      }
    }
    if(buy&&!fleets.length&&home&&expansion.length) {
      chargeWork(meter,stage,expansion.length*Math.max(1,Math.ceil(Math.log2(expansion.length+1))));
      const z=expansion.slice().sort((a,b)=>dist(home.center,a.center)-dist(home.center,b.center)||a.id.localeCompare(b.id))[0], eta=dist(home.center,z.center)/(p.speed*obs.ruleSnapshot.navigation.fleetCruiseFactor);
      buy.target={...z.center};
      const finish=eta+captureSeconds(z,obs.rules,team);if(finish<=W)timeline.push({time:finish,zone:z.id,kind:"CAPTURE"});
    }
    chargeWork(meter,stage,buys.reduce((n,b)=>n+(b.reserveIds?.length??0),0)*state.ships.length+fleets.length*enemies.length);
    // One exposure per actual ship: simultaneous coarse contact losses, not a second forecast.
    const exposed=new Set(), committed=new Set();
    for(const f of fleets) {
      const goal=orders[f.id]?.target;if(!goal||committed.has(f.id))continue;
      chargeWork(meter,stage,enemies.length*Math.max(1,Math.ceil(Math.log2(enemies.length+1))));
      const opponent=enemies.filter(e=>!exposed.has(e.id)).sort((a,b)=>dist(a.position,goal)-dist(b.position,goal)||a.id.localeCompare(b.id))[0];
      if(!opponent)continue;
      const friendlyGroup=fleets.filter(g=>!committed.has(g.id)&&orders[g.id]?.target&&dist(orders[g.id].target,goal)<=obs.ruleSnapshot.formation.spacing);
      const hostileGroup=enemies.filter(g=>!exposed.has(g.id)&&dist(g.position,goal)<=W*Math.max(.01,p?.speed??1));
      const friendlyIds=new Set(friendlyGroup.map(g=>g.id)),hostileIds=new Set(hostileGroup.map(g=>g.id));
      const own=state.ships.filter(s=>friendlyIds.has(s.fleetId)&&s.active&&s.hp>0), other=state.ships.filter(s=>hostileIds.has(s.fleetId)&&s.active&&s.hp>0);
      chargeWork(meter,stage,own.length+other.length+enemies.length);
      const contact=Math.max(0,W-Math.max(dist(f.position,goal),dist(opponent.position,goal))/Math.max(.01,p?.speed??1));
      if(contact<=0)continue;
      for(const g of friendlyGroup)committed.add(g.id);for(const g of hostileGroup)exposed.add(g.id);
      const dps=ships=>ships.reduce((n,s)=>n+(s.profile?.mounts??[]).reduce((v,m)=>v+(m.dps??0),0),0);
      const availableDuration=s=>{const fleet=state.fleets.find(g=>g.id===s.fleetId);return Math.max(0,W-(fleet?.position?dist(fleet.position,goal)/Math.max(.01,s.profile?.speed??p?.speed??1):W));};
      const effective=(ships,targets)=>ships.reduce((sum,s)=>{
        const target=targets.find(t=>t.position&&s.position);if(!target)return sum;
        const fire=(s.profile?.mounts??[]).reduce((n,m)=>n+(m.dps??0)*aimFraction(m,s,target,scenario==="RISK"),0);
        return sum+fire*Math.min(contact,availableDuration(s));
      },0);
      const loss=(ships,damage)=>{let value=0;const casualties=[];for(const s of ships){
        const shield=s.charging?0:s.shield, ehp=s.hp+shield;if(ehp<=0)continue;
        const hit=Math.min(ehp,damage),shieldHit=Math.min(shield,hit),hp=Math.max(0,s.hp-(hit-shieldHit));
        const after={...s,hp,shield:Math.max(0,s.shield-shieldHit)};
        value+=forecastAsset(s)-forecastAsset(after);if(!hp)casualties.push(s.id);
        damage-=hit;if(damage<=0)break;
      }return {value,casualties};};
      const factor=scenario==="RISK"?(team==="ENEMY"?AI_CONFIG.riskOwn:AI_CONFIG.riskOther):AI_CONFIG.baseU;
      const opposingFactor=scenario==="RISK"?(team==="ENEMY"?AI_CONFIG.riskOther:AI_CONFIG.riskOwn):AI_CONFIG.baseU;
      const purchased=buys.filter(b=>friendlyIds.has(b.targetFleetId)).reduce((n,b)=>{
        const join=home?dist(home.center,f.position)/Math.max(.01,p.speed):0;
        const reserveDps=(b.reserveIds??[]).reduce((sum,id)=>sum+(state.ships.find(s=>s.id===id)?.profile?.mounts??[]).reduce((v,m)=>v+m.dps,0),0);
        return n+(b.count*(p.mounts??[]).reduce((v,m)=>v+m.dps,0)+reserveDps)*Math.max(0,contact-join);
      },0);
      const ownLoss=loss(own,effective(other,own)*opposingFactor), enemyLoss=loss(other,(effective(own,other)+purchased)*factor);
      timeline.push({time:W,zone:"",kind:"CONTACT_LOSS",ownLoss:ownLoss.value,enemyLoss:enemyLoss.value,ownCasualties:ownLoss.casualties,enemyCasualties:enemyLoss.casualties});
      const targetZone=state.zones.find(z=>z.id===orders[f.id]?.zone);
      const ownHealth=own.reduce((n,s)=>n+s.hp+(s.charging?0:s.shield),0), enemyHealth=other.reduce((n,s)=>n+s.hp+(s.charging?0:s.shield),0);
      const friendlyDps=dps(own)*factor, hostileDps=dps(other)*opposingFactor;
      const resolve=friendlyDps>0 ? W-contact+enemyHealth/friendlyDps : Infinity;
      if(targetZone && resolve<=W && hostileDps*Math.max(0,resolve-(W-contact))<ownHealth) {
        timeline.push({time:resolve,zone:targetZone.id,kind:"CONTEST_END"});
        const finish=resolve+captureSeconds(targetZone,obs.rules,team);
        if(targetZone.owner!==team && finish<=W)timeline.push({time:finish,zone:targetZone.id,kind:"CAPTURE"});
      }
    }
    for(const s of state.ships.filter(s=>s.team===team&&s.active&&s.hp>0&&!s.charging&&s.position&&s.profile)) {
      chargeWork(meter,stage,state.zones.length+enemies.length);
      const z=state.zones.find(z=>z.owner===team&&inside(s.position,z));
      if(!z || enemies.some(e=>dist(e.position,s.position)<W*Math.max(.01,p?.speed??1)))continue;
      const delay=Math.max(0,(obs.rules.repair??0)-(obs.time+state.time-(s.lastHit??-Infinity)));
      const duration=Math.max(0,Math.min(W,delay+T)-delay);if(!duration)continue;
      const rates=repairRates(team,{...z,ownerFaction:z.owner},false,false,{...obs.rules,shieldPerSecond:obs.rules.shield,homeHullPerSecond:obs.rules.hull});
      const after={...s,hp:Math.min(s.profile.hp,s.hp+rates.hull*duration),shield:Math.min(s.profile.shield,s.shield+rates.shield*duration)};
      const repaired=Math.max(0,forecastAsset(after)-forecastAsset(s));
      if(repaired){timeline.push({time:delay,zone:z.id,kind:"REPAIR_START",shipId:s.id});timeline.push({time:delay+duration,zone:z.id,kind:"REPAIR_END",shipId:s.id,assetGain:repaired});}
    }
    for(const b of buys) {
      timeline.push({time:0,kind:"PURCHASE",zone:"",cost:b.cost,targetFleetId:b.targetFleetId});
      const fleet=fleets.find(f=>f.id===b.targetFleetId);
      const join=fleet && home ? dist(home.center,fleet.position)/Math.max(0.01,p.speed*obs.ruleSnapshot.navigation.fleetCruiseFactor) : 0;
      if(join<=W) timeline.push({time:join,kind:"DEPLOY_JOIN",zone:"",targetFleetId:b.targetFleetId});
    }
    chargeWork(meter,stage,Math.max(1,timeline.length*Math.ceil(Math.log2(timeline.length+1)))+timeline.length*state.zones.length);
    timeline.sort((a,b)=>a.time-b.time||a.zone.localeCompare(b.zone));
    const projected=state.zones.map(z=>({...z}));let peak=state.peaks[team], terminal=null;
    const interval=obs.ruleSnapshot.clock.scoreIntervalSec;
    const otherTeam=team==="ENEMY"?"ALLY":"ENEMY",otherPeak=state.peaks[otherTeam];
    const baseRate=income(projected,team,peak,obs.rules),baseOtherRate=income(projected,otherTeam,otherPeak,obs.rules);
    let rate=baseRate,otherRate=baseOtherRate;
    const totalCost=buys.reduce((n,b)=>n+b.cost,0);
    let projectedCash=state.cash[team]-totalCost, projectedOtherCash=state.cash[otherTeam];
    let nextTick=Number.isFinite(state.nextScore)?Math.max(0,state.nextScore-state.time):interval;
    const settleUntil=(end,inclusive=false)=>{
      while(!terminal && (inclusive?nextTick<=end+1e-9:nextTick<end-1e-9)) {
        chargeWork(meter,stage,projected.length+1);
        projectedCash=Math.round((projectedCash+rate)*100)/100;
        projectedOtherCash=Math.round((projectedOtherCash+otherRate)*100)/100;
        gain+=(rate-baseRate)-(otherRate-baseOtherRate);
        if(projectedCash>=obs.rules.victory || projectedOtherCash>=obs.rules.victory)
          terminal={kind:"SCORE",time:nextTick,winner:projectedCash===projectedOtherCash?null:projectedCash>projectedOtherCash?team:otherTeam};
        nextTick+=interval;
      }
    };
    for(const event of timeline) {
      settleUntil(event.time);if(terminal)break;
      const z=projected.find(z=>z.id===event.zone);
      if(event.kind==="CONTACT_LOSS")assetChange+=event.enemyLoss-event.ownLoss;
      if(event.kind==="REPAIR_END")assetChange+=event.assetGain;
      if((event.kind==="OPPONENT_RESPONSE"||event.kind==="CONTEST_BEGIN") && z?.owner===team) {
        z.incomeBlocked=true;
        rate=income(projected,team,peak,obs.rules);
        continue;
      }
      if(event.kind==="CONTEST_END" && z?.owner===team) {
        z.incomeBlocked=false;
        rate=income(projected,team,peak,obs.rules);
        continue;
      }
      if(event.kind!=="CAPTURE" || !z || z.owner===team) continue;
      z.owner=team;z.incomeBlocked=false;peak=Math.max(peak,projected.filter(z=>z.type!=="HOME"&&z.owner===team).length);
      if(z.type==="HOME" && z.affinity!==team){terminal={kind:"HOME",time:event.time,winner:team};directWin=true;break;}
      rate=income(projected,team,peak,obs.rules);
      otherRate=income(projected,otherTeam,otherPeak,obs.rules);
    }
    if(!terminal)settleUntil(W,true);
    if(terminal?.winner===team)directWin=true;
    const cashDelta=gain-totalCost, assetDelta=totalCost+assetChange;
    const score=cashDelta+AI_CONFIG.assetWeight*assetDelta;
    return {orders,buy,buys,scenario,score,mode,window:W,timeline,policyEstimate:{cashDelta,assetDelta,risk:danger,utility:score,terminal},avoidsLoss,directWin,predictedLoss:terminal?.winner===otherTeam,uncertainty:["representative nonrecursive policy"]};
  }
  const candidates=[representative("SAVE",cheapest),representative("EXPAND",fast??cheapest),representative("EXPAND",fast??cheapest,2),representative("DEFEND",strongest??cheapest)];
  candidates.sort((a,b)=>Number(a.predictedLoss)-Number(b.predictedLoss)||Number(b.avoidsLoss)-Number(a.avoidsLoss)||Number(b.directWin)-Number(a.directWin)||b.score-a.score||(a.buy?.cost??0)-(b.buy?.cost??0)||a.mode.localeCompare(b.mode));
  return {...candidates[0],alternatives:candidates.map(c=>({mode:c.mode,score:c.score,cost:c.buy?.cost??0}))};
}
function applyFuturePolicy(state, obs, team, intent, turnIndex, meter, stage) {
  setForecastOrders(state,intent.orders);
  for(const [bundleIndex,buy] of (intent.buys??(intent.buy?[intent.buy]:[])).entries()) {
  const reserveCount=buy.reserveIds?.length??0;
  chargeWork(meter,stage,state.fleets.length+(reserveCount+2)*state.ships.length+state.ships.length*Math.max(1,Math.ceil(Math.log2(state.ships.length+1))));
  const home = state.zones.find(z=>z.type === "HOME" && z.affinity === team), p=obs.profiles[buy.type];
  if (!home || !p || state.cash[team] < buy.cost) continue;
  const prior=state.fleets.find(f=>f.id===buy.targetFleetId), existing=prior&&!prior.draft?prior:null,
    id=prior?.id ?? `future:${team}:${turnIndex}:${bundleIndex}`, position={...home.center}, f=prior ?? {id,team,position,goal:buy.target?{...buy.target}:null,rotation:{x:0,y:0,z:0,w:1},ships:[],policy:"COLUMN",draft:true};
  for(const reserveId of buy.reserveIds??[]) {
    const s=state.ships.find(s=>s.id===reserveId&&s.team===team&&!s.active&&!s.fleetId&&s.hp>0);
    if(s){s.fleetId=id;s.lifecycle="ASSIGNED";}
  }
  const pending=state.ships.filter(s=>s.fleetId===id&&!s.active&&s.hp>0).sort((a,b)=>a.id.localeCompare(b.id));
  const bounds=obs.ruleSnapshot.map.movementBounds, economy=obs.ruleSnapshot.economy, radius=p.radius??economy.spawnRadius, occupied=state.ships.filter(s=>s.active&&s.hp>0&&s.position);
  let points=[];
  if(existing) {
    const radii=[...pending.map(s=>s.profile?.radius??economy.spawnRadius),...Array(buy.count).fill(radius)];
    for(let i=0;i<pending.length+buy.count;i++) {
      const candidateRadius=radii[i];
      let found=null;
      for(let depth=0;depth<=(economy.spawnSearchDepth??48)&&!found;depth+=economy.spawnSpacing)for(let ring=0;ring<=10&&!found;ring++)for(let x=-ring;x<=ring&&!found;x++)for(let y=-ring;y<=ring;y++){
        if(Math.max(Math.abs(x),Math.abs(y))!==ring)continue;
        chargeWork(meter,stage,1+occupied.length+points.length);
        const c={x:home.center.x+x*economy.spawnSpacing,y:home.center.y+y*economy.spawnSpacing,z:home.center.z+(team==="ALLY"?-depth:depth)};
        if(["x","y","z"].some(k=>c[k]-candidateRadius<bounds.min[k]||c[k]+candidateRadius>bounds.max[k]))continue;
        if(occupied.some(s=>dist(c,s.position)<candidateRadius+(s.profile?.radius??economy.spawnRadius))||points.some((v,j)=>v&&dist(c,v)<candidateRadius+radii[j]))continue;
        found=c;break;
      }
      points.push(found);
    }
    for(let i=0;i<pending.length;i++)if(points[i]){const s=pending[i];s.position={...points[i]};s.rotation={...f.rotation};s.active=true;s.lifecycle="ACTIVE";s.joinAt=state.time+dist(points[i],existing.position)/Math.max(.01,s.profile.speed*obs.ruleSnapshot.navigation.fleetCruiseFactor);if(!f.ships.some(x=>x.id===s.id))f.ships.push({id:s.id});}
  } else {
    const types=[...pending.map(s=>({id:s.id,radius:s.profile?.radius??economy.spawnRadius})),...Array.from({length:buy.count},(_,i)=>({id:`new:${String(i).padStart(8,"0")}`,radius}))];
    chargeWork(meter,stage,types.length*types.length+types.length*occupied.length);
    const offsets=previewFormationOffsets(types,f.rotation,f.spacingLevels??{x:"normal",y:"normal",z:"normal"},bounds,obs.ruleSnapshot.formation.spacing,f.policy??"COLUMN");
    let anchor=null;
    for(let depth=0;depth<=(economy.spawnSearchDepth??48)&&!anchor;depth+=economy.spawnSpacing)for(let ring=0;ring<=10&&!anchor;ring++)for(let x=-ring;x<=ring&&!anchor;x++)for(let y=-ring;y<=ring;y++){
      if(Math.max(Math.abs(x),Math.abs(y))!==ring)continue;
      const candidate={x:home.center.x+x*economy.spawnSpacing,y:home.center.y+y*economy.spawnSpacing,z:home.center.z+(team==="ALLY"?-depth:depth)};
      const proposed=offsets.map(o=>({x:candidate.x+o.x,y:candidate.y+o.y,z:candidate.z+o.z}));
      const valid=proposed.every((c,i)=>["x","y","z"].every(k=>c[k]-types[i].radius>=bounds.min[k]&&c[k]+types[i].radius<=bounds.max[k])&&occupied.every(s=>dist(c,s.position)>=types[i].radius+(s.profile?.radius??economy.spawnRadius))&&proposed.slice(0,i).every((other,j)=>dist(c,other)>=types[i].radius+types[j].radius));
      if(valid){anchor=candidate;points=proposed;break;}
    }
    for(let i=0;i<pending.length;i++)if(points[i]){const s=pending[i];s.position={...points[i]};s.rotation={...f.rotation};s.active=true;s.lifecycle="ACTIVE";if(!f.ships.some(x=>x.id===s.id))f.ships.push({id:s.id});}
    if(buy.target)f.goal={...buy.target};f.draft=!points.length;if(points.length)f.position=anchor;
  }
  state.cash[team]-=buy.cost;
  for (let i=0;i<buy.count;i++) {
    const point=points[pending.length+i], s={id:`${id}:${turnIndex}:${i}`,fleetId:id,team,type:p.id,profile:p,hp:p.hp,shield:p.shield,position:point?{...point}:null,rotation:{...f.rotation},active:!!point,lifecycle:point?"ACTIVE":"ASSIGNED",lastHit:-Infinity,joinAt:existing&&point?state.time+dist(point,existing.position)/Math.max(0.01,p.speed*obs.ruleSnapshot.navigation.fleetCruiseFactor):null};
    state.ships.push(s); f.ships.push({id:s.id});
  }
  if(!prior)state.fleets.push(f); state.ledger.push({time:state.time,kind:"future-purchase",team,count:buy.count,cost:buy.cost});
  }
}
export function forecastIntegrated(obs, plan, scenario, resolution, meter) {
  meter.workPhase="initialization";
  const stage = resolution === "DETAIL" ? "detail" : "coarse", rules=obs.rules, clock=obs.ruleSnapshot?.clock;
  if (!clock || !(clock.turnSeconds>0) || !(clock.scoreIntervalSec>0)) throw Error("invalid forecast clock");
  const state=createForecastState(obs,meter,stage), T=clock.turnSeconds, factor=obs.ruleSnapshot.navigation.fleetCruiseFactor,
    maxCapture=Math.max(...obs.zones.flatMap(z=>[captureSeconds(z,rules,"ALLY"),captureSeconds(z,rules,"ENEMY")])),
    battlefield=meter.commonBattlefield ?? analyzeBattlefield(obs,meter,stage), travelTurns=battlefield.mapTravelTurns ?? 0,
    K=clamp(Math.ceil(travelTurns+maxCapture/T+2),4,8), H=K*T, detailEnd=3*T;
  const candidateZones=buildForecastZoneIndex(state.zones,meter,stage);
  if (!(state.nextScore>0)) state.nextScore=clock.scoreIntervalSec;
  const initial=valueDiff(state); let previous=initial, flow=0, firstOutcome=0;
  applyForecastAutomaticDeployments(state,obs,meter,stage);
  applyForecastInvestments(state,obs,plan,scenario,0,meter,stage);
  setForecastOrders(state,plan.orders ?? {});
  // Opponent initial intents depend on the common observation, never on this candidate.
  const opposing=meter.commonOpposing?.[scenario] ?? futurePolicy(createForecastState(obs,meter,stage),"ALLY",obs,scenario,meter,stage);
  if(meter.commonOpposing)meter.commonOpposing[scenario]=opposing;
  setForecastOrders(state,opposing.orders);
  const jumpEvents=(plan.jumps ?? []).map(j=>({fleetId:j.fleetRef ?? j.fleetId,team:"ENEMY",destination:j.targetGrid ?? j.target,depart:obs.ruleSnapshot.jump.departure*clock.fixedDt,arrive:T+obs.ruleSnapshot.jump.active*clock.fixedDt,phase:"CHARGING"}));
  for (const notice of obs.publicJumpNotices ?? []) if(!jumpEvents.some(j=>j.fleetId===notice.fleetId)) jumpEvents.push({fleetId:notice.fleetId,team:notice.team,destination:notice.destination,depart:obs.ruleSnapshot.jump.departure*clock.fixedDt,arrive:T+obs.ruleSnapshot.jump.active*clock.fixedDt,phase:"CHARGING"});
  for (const f of state.fleets) if(f.jump && !jumpEvents.some(j=>j.fleetId===f.id)) {
    const transit=["IN_TRANSIT","ARRIVAL_PENDING","ARRIVING","ACTIVATION_PENDING","RETURN_PENDING","RETURN_WAIT"].includes(f.jump.phase);
    jumpEvents.push({fleetId:f.id,team:f.team,origin:f.jump.origin??f.position,destination:f.jump.returnOnly?f.jump.origin:f.jump.destination,depart:transit?0:obs.ruleSnapshot.jump.departure*clock.fixedDt,arrive:(transit?0:T)+obs.ruleSnapshot.jump.active*clock.fixedDt,phase:transit?"TRANSIT":"CHARGING"});
  }
  for (const j of jumpEvents) if(j.phase==="CHARGING")state.disabled[j.team].add(0);
  const boundaries=new Set([H,...Array.from({length:K},(_,i)=>(i+1)*T),...jumpEvents.flatMap(j=>[j.depart,j.arrive])]);
  let shots=[], nextFireRefresh=0;
  while(state.time < H-1e-9 && !state.terminal) {
    meter.workPhase="event_boundaries";
    meter.steps++;
    // Bound the event-boundary search, ship-to-fleet lookups and each
    // jump's member scan before any per-tick iteration takes place.
    chargeWork(meter,stage,boundaries.size+state.ships.length*(1+jumpEvents.length)+state.fleets.length+jumpEvents.length*state.fleets.length);
    const fleetIndex=new Map(state.fleets.map(f=>[f.id,f]));
    const turnIndex=Math.floor((state.time+1e-7)/T), maxStep=resolution === "DETAIL" && state.time<detailEnd ? Math.min(1,T/30) : Math.min(5,T/6);
    // Score ticks can be batched while zone ownership, occupancy and victory
    // are guaranteed not to change before the next physical event.
    const live=state.ships.filter(s=>s.active&&s.hp>0&&s.position);
    const initialOccupants=new Map();
    for(const s of live)for(const z of candidateZones(s.position))if(inside(s.position,z)){if(!initialOccupants.has(z.id))initialOccupants.set(z.id,[]);initialOccupants.get(z.id).push(s);}
    let captureDeadline=Infinity;
    if(resolution==="COARSE")for(const z of state.zones){
      const insideZone=initialOccupants.get(z.id)??[], present={ALLY:false,ENEMY:false}, contributes={ALLY:false,ENEMY:false};
      for(const s of insideZone){present[s.team]=true;if(!s.charging)contributes[s.team]=true;}
      const alone=present.ALLY&&!present.ENEMY?"ALLY":present.ENEMY&&!present.ALLY?"ENEMY":null;
      if(!alone||alone===z.owner||!contributes[alone])continue;
      const remaining=(z.captureFaction===alone?1-z.progress:1)*captureSeconds(z,rules,alone);
      captureDeadline=Math.min(captureDeadline,remaining);
    }
    // A loss during the interval can change contest or income before a tick.
    const combatGroups=new Map();
    for(const s of live){const key=`${s.team}:${s.fleetId}`;let g=combatGroups.get(key);if(!g){g={team:s.team,center:s.position,radius:0,range:0,speed:0,dps:0};combatGroups.set(key,g);}g.radius=Math.max(g.radius,dist(g.center,s.position));g.range=Math.max(g.range,...(s.profile?.mounts??[]).map(m=>m.range));g.speed=Math.max(g.speed,s.profile?.speed??0);if(!s.charging)g.dps+=(s.profile?.mounts??[]).reduce((n,m)=>n+Math.max(0,m.dps??0),0);}
    const combatBounds=[...combatGroups.values()];
    if(resolution==="COARSE")chargeWork(meter,stage,live.length+combatBounds.length*combatBounds.length);
    const noCombat=combatBounds.every(a=>combatBounds.every(b=>a.team===b.team||dist(a.center,b.center)>a.radius+b.radius+Math.max(a.range,b.range)+maxStep*(a.speed+b.speed)));
    chargeWork(meter,stage,live.length*combatBounds.length);
    const lethalDeadline=noCombat?Infinity:Math.min(...live.map(s=>{
      const incoming=combatBounds.reduce((n,g)=>n+(g.team!==s.team&&dist(s.position,g.center)<=g.radius+g.range+maxStep*(g.speed+(s.profile?.speed??0))?g.dps:0),0);
      return (s.hp+(s.charging?0:s.shield))/Math.max(1e-9,incoming);
    }));
    const maxTicks=Math.ceil(maxStep/clock.scoreIntervalSec);
    const maxIncome=(rules.zoneIncome*state.zones.length+rules.homeBase+(rules.owned+rules.peak)*state.zones.length)*maxTicks;
    const safeEvent=Math.min(captureDeadline,lethalDeadline);
    const canBatch=resolution==="COARSE"&&safeEvent>clock.scoreIntervalSec&&live.every(s=>s.joinAt==null)&&["ENEMY","ALLY"].every(team=>state.cash[team]+maxIncome<rules.victory);
    let dt=Math.min(maxStep,H-state.time,canBatch?safeEvent:state.nextScore-state.time);
    for(const b of boundaries) if(b>state.time+1e-8) dt=Math.min(dt,b-state.time);
    // Split known eligibility and approximate entry/exit boundaries before advancing.
    for(const s of state.ships) {
      if(!s.active||s.hp<=0||!s.position)continue;
      if(Number.isFinite(s.lastHit)) { const remaining=rules.repair-(obs.time+state.time-s.lastHit);if(remaining>1e-8)dt=Math.min(dt,remaining); }
      if(s.joinAt!=null&&s.joinAt>state.time+1e-8)dt=Math.min(dt,s.joinAt-state.time);
      const f=fleetIndex.get(s.fleetId);
      if(!f?.goal||f.locked||f.forecastBlocked)continue;
      const direction={x:f.goal.x-f.position.x,y:f.goal.y-f.position.y,z:f.goal.z-f.position.z}, route=Math.hypot(direction.x,direction.y,direction.z), maxSpeed=(s.profile?.speed??0)*factor;
      if(!(route>1e-8&&maxSpeed>0))continue;
      const segment=Math.min(route,maxSpeed*dt), end={x:s.position.x+direction.x*segment/route,y:s.position.y+direction.y*segment/route,z:s.position.z+direction.z*segment/route};
      for(const z of candidateZones(s.position,end)) {
        chargeWork(meter,stage,1);
        const crossing=segmentBoxCrossings(s.position,end,z);if(!crossing)continue;
        const fraction=inside(s.position,z)?crossing.exit:crossing.entry, distance=segment*fraction;
        const current=Math.min(maxSpeed,Math.max(0,f.forecastSpeed??0)), acceleration=(s.profile?.maneuver?.forward_acceleration??1)*factor;
        const accelerationTime=Math.max(0,(maxSpeed-current)/Math.max(0.001,acceleration)), accelerationDistance=(current+maxSpeed)*accelerationTime/2;
        const event=distance<=accelerationDistance?(Math.sqrt(current*current+2*acceleration*distance)-current)/Math.max(0.001,acceleration):accelerationTime+(distance-accelerationDistance)/maxSpeed;
        if(event>clock.fixedDt && event<dt)dt=event;
      }
    }
    if (!(dt>1e-9)) dt=Math.min(clock.fixedDt,H-state.time);
    // Settle ticks strictly before the physical event against the pre-event
    // occupancy. The tick at the boundary is settled after the event below.
    if(canBatch)while(state.nextScore<state.time+dt-1e-7){
      const scoreZones=state.zones.map(z=>{const occupants=initialOccupants.get(z.id)??[];return {...z,incomeBlocked:!!z.owner&&occupants.some(s=>s.team!==z.owner)};});
      for(const team of ["ENEMY","ALLY"]){const owned=scoreZones.filter(z=>z.type!=="HOME"&&z.owner===team).length,amount=income(scoreZones,team,state.peaks[team],rules),disabled=state.disabled[team].has(turnIndex);state.cash[team]=Math.round((state.cash[team]+amount-(disabled?rules.homeBase+rules.owned*owned+rules.peak*state.peaks[team]:0))*100)/100;}
      state.nextScore+=clock.scoreIntervalSec;
    }
    chargeWork(meter,stage,state.ships.length+state.fleets.length+state.zones.length);
    for(const j of jumpEvents) {
      const members=state.ships.filter(s=>s.fleetId===j.fleetId && s.hp>0);
      if(state.time<j.depart) { for(const s of members)s.charging=true; }
      else if(state.time<j.arrive) { const f=state.fleets.find(f=>f.id===j.fleetId);if(!j.origin&&f)j.origin={...f.position};for(const s of members){s.active=false;s.charging=false;} }
      else if(j.phase!=="ARRIVED" && j.destination && state.time>=(j.retryAt??0)) {
        const f=state.fleets.find(f=>f.id===j.fleetId);
        if(f && members.every(s=>s.position)) {
          chargeWork(meter,stage,Math.max(1,33*members.length*state.ships.length));
          const view={...f,ships:members};
          const requested=forecastArrival(view,j.destination,state.ships,obs.ruleSnapshot.map.movementBounds), home=state.zones.find(z=>z.type==="HOME"&&z.affinity===j.team);
          const destination=requested ?? (j.origin ? forecastArrival(view,j.origin,state.ships,obs.ruleSnapshot.map.movementBounds) : null) ?? (home ? forecastArrival(view,home.center,state.ships,obs.ruleSnapshot.map.movementBounds) : null);
          if(destination) {const dx=destination.x-f.position.x,dy=destination.y-f.position.y,dz=destination.z-f.position.z;f.position={...destination};for(const s of members){s.position.x+=dx;s.position.y+=dy;s.position.z+=dz;s.active=true;}f.locked=false;j.phase="ARRIVED";state.ledger.push({time:state.time,kind:requested?"jump-arrival":"jump-return",fleetId:j.fleetId,position:{...destination}});}
          else {j.phase="RETURN_PENDING";j.retryAt=(Math.floor(state.time/T)+1)*T;}
        }
      }
    }
    meter.workPhase="movement";
    chargeWork(meter,stage,state.ships.length*2);
    const intervalStart=new Map(state.ships.filter(s=>s.active&&s.position).map(s=>[s.id,{...s.position}])), shipsByFleet=new Map();
    for(const s of state.ships){if(!shipsByFleet.has(s.fleetId))shipsByFleet.set(s.fleetId,[]);shipsByFleet.get(s.fleetId).push(s);}
    for(const f of state.fleets) {
      if(!f.position || f.locked) continue;
      const activeMembers=(shipsByFleet.get(f.id)??[]).filter(s=>s.active && s.hp>0 && !s.charging && s.position);
      for(const s of activeMembers) if(s.joinAt != null) {
        const gap=dist(s.position,f.position), move=Math.min(gap,(s.profile?.speed??0)*factor*dt);
        if(gap>obs.ruleSnapshot.formation.spacing){s.position.x+=(f.position.x-s.position.x)*move/gap;s.position.y+=(f.position.y-s.position.y)*move/gap;s.position.z+=(f.position.z-s.position.z)*move/gap;orientForTravel(s,f.position.x-s.position.x,f.position.y-s.position.y,f.position.z-s.position.z,dt);}else s.joinAt=null;
      }
      const members=activeMembers.filter(s=>s.joinAt==null);
      if(!members.length)continue;
      if(!f.goal) continue;
      chargeWork(meter,stage,state.ships.length+state.fleets.length*Math.max(1,Math.ceil(Math.log2(state.fleets.length+1))));
      const proxy={...f,ships:members}, enemy=state.fleets.filter(other=>other.team!==f.team&&other.position&&(shipsByFleet.get(other.id)??[]).some(s=>s.active&&s.hp>0)).sort((a,b)=>dist(a.position,f.position)-dist(b.position,f.position))[0];
      const gap=enemy?dist(f.position,enemy.position):Infinity, encounter=obs.ruleSnapshot.encounter, stop=obs.ruleSnapshot.columnStop;
      if(f.policy==="BREAKTHROUGH"&&!f.encounter&&enemy&&gap>1e-6&&gap<=encounter.enter) {
        const forward={x:(enemy.position.x-f.position.x)/gap,y:(enemy.position.y-f.position.y)/gap,z:(enemy.position.z-f.position.z)/gap}, bounds=obs.ruleSnapshot.map.movementBounds;
        const enemyMembers=(shipsByFleet.get(enemy.id)??[]).filter(s=>s.active&&s.hp>0&&s.position), extent=Math.max(obs.ruleSnapshot.formation.spacing,...enemyMembers.map(s=>dist(s.position,enemy.position)+(s.profile?.radius??1.1)));
        const exit=Object.fromEntries(["x","y","z"].map(k=>[k,clamp(enemy.position[k]+forward[k]*(extent+obs.ruleSnapshot.formation.spacing),bounds.min[k],bounds.max[k])]));
        f.encounter={active:true,policy:"BREAKTHROUGH",enemyId:enemy.id,breakthroughPhase:"FORMATION",breakthroughExit:exit};f.forecastFormationTime=0;
      }
      let goal=f.goal;
      let formingBreakthrough=false;
      if(f.policy==="BREAKTHROUGH" && f.encounter?.breakthroughExit && f.encounter.breakthroughPhase==="FORMATION") {
        formingBreakthrough=true;goal=f.encounter.breakthroughExit;
        f.forecastFormationTime=(f.forecastFormationTime??0)+dt;
        if(f.forecastFormationTime>=1)f.encounter.breakthroughPhase="CHARGE";
      }
      if(f.policy==="BREAKTHROUGH" && f.encounter?.breakthroughExit && ["CHARGE","TRANSIT"].includes(f.encounter.breakthroughPhase)) {
        if(dist(f.position,f.encounter.breakthroughExit)<=obs.ruleSnapshot.formation.spacing/2) f.encounter=null;
        else goal=f.encounter.breakthroughExit;
      }
      if(f.policy==="LINE" && enemy && gap<=encounter.enter)goal=enemy.position;
      const d=dist(f.position,goal), v=d>0?speed(proxy,goal,factor):0;
      if(!(d>1e-6 && v>0 && Number.isFinite(v)))continue;
      const ahead=enemy&&((enemy.position.x-f.position.x)*(goal.x-f.position.x)+(enemy.position.y-f.position.y)*(goal.y-f.position.y)+(enemy.position.z-f.position.z)*(goal.z-f.position.z)>0);
      const blocked=formingBreakthrough||(f.policy==="COLUMN"&&ahead&&gap<=stop.distance)||(f.policy==="LINE"&&enemy&&gap<=encounter.minRange)||(f.policy==="POINT_DEFENSE"&&d<=obs.ruleSnapshot.formation.spacing);
      f.forecastBlocked=!!blocked;
      const acc=factor*Math.min(...members.map(s=>s.profile?.maneuver?.forward_acceleration??1)), brake=Math.min(...members.map(s=>s.profile?.maneuver?.normal_brake_deceleration??s.profile?.maneuver?.brake_deceleration??1));
      const desired=blocked?0:Math.min(v,Math.sqrt(Math.max(0,2*brake*d))), previousSpeed=f.forecastSpeed??0;
      f.forecastSpeed=clamp(desired,Math.max(0,previousSpeed-brake*dt),previousSpeed+acc*dt);
      const amount=Math.min(d,(previousSpeed+f.forecastSpeed)*0.5*dt), delta={x:(goal.x-f.position.x)*amount/d,y:(goal.y-f.position.y)*amount/d,z:(goal.z-f.position.z)*amount/d};
      f.position.x+=delta.x;f.position.y+=delta.y;f.position.z+=delta.z;
      if(f.patrol?.length>1 && dist(f.position,f.goal)<=obs.ruleSnapshot.formation.spacing/2) {f.patrolIndex=((f.patrolIndex??0)+1)%f.patrol.length;f.goal={...f.patrol[f.patrolIndex]};}
      const detailedFormation=resolution==="DETAIL"&&state.time<detailEnd;
      if(detailedFormation) {
        const formationKey=`${f.policy}:${members.map(s=>s.id).join(",")}`;
        if(f.forecastFormationKey!==formationKey) {
          chargeWork(meter,stage,members.length*members.length);
          const offsets=previewFormationOffsets(members.map(s=>({id:s.id,radius:s.profile?.radius??obs.ruleSnapshot.economy.spawnRadius})),{x:0,y:0,z:0,w:1},f.spacingLevels??{x:"normal",y:"normal",z:"normal"},obs.ruleSnapshot.map.movementBounds,obs.ruleSnapshot.formation.spacing,f.policy??"COLUMN");
          f.forecastOffsets=Object.fromEntries(members.map((s,i)=>[s.id,offsets[i]]));f.forecastFormationKey=formationKey;
        }
      }
      for(const s of members) {
        if(amount>0)orientForTravel(s,delta.x,delta.y,delta.z,dt);
        s.position.x+=delta.x;s.position.y+=delta.y;s.position.z+=delta.z;
        const offset=detailedFormation&&f.forecastOffsets?.[s.id];
        if(offset&&s.rotation) {
          const relative=muzzleOrigin({position:{x:0,y:0,z:0},rotation:s.rotation},{origins:[[offset.x,offset.y,offset.z]]});
          const target={x:f.position.x+relative.x,y:f.position.y+relative.y,z:f.position.z+relative.z}, gap=dist(s.position,target), aux=s.profile?.maneuver?.max_auxiliary_speed??0;
          if(gap>obs.ruleSnapshot.formation.spacing/4 && aux>0) {
            const step=Math.min(gap,aux*dt), proposed={x:s.position.x+(target.x-s.position.x)*step/gap,y:s.position.y+(target.y-s.position.y)*step/gap,z:s.position.z+(target.z-s.position.z)*step/gap}, radius=s.profile?.radius??obs.ruleSnapshot.economy.spawnRadius;
            chargeWork(meter,stage,state.ships.length);
            if(!state.ships.some(o=>o.id!==s.id&&o.active&&o.hp>0&&o.position&&dist(proposed,o.position)<radius+(o.profile?.radius??obs.ruleSnapshot.economy.spawnRadius)))s.position=proposed;
          }
        }
      }
    }
    meter.workPhase="combat";
    const active=state.ships.filter(s=>s.active && s.hp>0 && s.position), damage=new Map();
    if(state.time+1e-8>=nextFireRefresh) {
    shots=[];
    const friendlyCandidates=buildFriendlyShotIndex(active,meter,stage);
    const aggregate = resolution === "COARSE" || state.time >= detailEnd;
    if(aggregate) {
      const groups=new Map();
      for(const s of active) {
        if(s.charging||!s.profile)continue;
        const q=s.rotation, forward=q?Math.atan2(2*(q.x*q.z+q.w*q.y),1-2*(q.x*q.x+q.y*q.y)):0;
        const key=`${s.team}:${s.fleetId}:${s.type}:${Math.round(forward*12/Math.PI)}`;
        if(!groups.has(key))groups.set(key,[]);groups.get(key).push(s);
      }
      for(const group of groups.values()) {
        const lead=group[0], maxRange=Math.max(0,...lead.profile.mounts.map(w=>w.range));
        const extent=Math.max(0,...group.map(s=>dist(s.position,lead.position)));
        chargeWork(meter,stage,active.length*Math.max(1,Math.ceil(Math.log2(active.length+1)))+group.length);
        const targets=active.filter(e=>e.team!==lead.team&&dist(lead.position,e.position)<=maxRange+extent).sort((a,b)=>(a.hp+a.shield)-(b.hp+b.shield)||dist(lead.position,a.position)-dist(lead.position,b.position)||a.id.localeCompare(b.id)).slice(0,3);
        for(const m of lead.profile.mounts) {
         const assigned=new Set();
         for(const target of targets) {
          chargeWork(meter,stage,active.length+group.length);
          if(dist(lead.position,target.position)>m.range+extent)continue;
          const u=scenario==="RISK"?(lead.team==="ENEMY"?AI_CONFIG.riskOwn:AI_CONFIG.riskOther):AI_CONFIG.baseU;
          chargeWork(meter,stage,group.length);
          for(const s of group) {
            const origin=muzzleOrigin(s,m),arc=aimFraction(m,s,target,scenario==="RISK");
            if(!assigned.has(s.id)&&arc&&dist(origin,target.position)<=m.range&&!selfHullBlocks(s,origin,target)&&!friendlyBlocks(s,target,friendlyCandidates(s.team,origin,target.position),origin)){shots.push({shooter:s,target,mount:m,dps:m.dps*arc*u});assigned.add(s.id);}
          }
          if(assigned.size===group.length)break;
         }
        }
      }
    } else {
    for(const s of active) {
      if(s.charging || !s.profile)continue;
      const maxRange=Math.max(0,...s.profile.mounts.map(w=>w.range));
      chargeWork(meter,stage,active.length*Math.max(1,Math.ceil(Math.log2(active.length+1))));
      const targets=active.filter(e=>e.team!==s.team && dist(s.position,e.position)<=maxRange).sort((a,b)=>(a.hp+a.shield)-(b.hp+b.shield)||dist(s.position,a.position)-dist(s.position,b.position)||a.id.localeCompare(b.id)).slice(0,3);
      for(const m of s.profile.mounts) for(const target of targets) {
        chargeWork(meter,stage,1);
        const origin=muzzleOrigin(s,m), arc=aimFraction(m,s,target,scenario==="RISK");
        if(!arc || dist(origin,target.position)>m.range || selfHullBlocks(s,origin,target) || friendlyBlocks(s,target,friendlyCandidates(s.team,origin,target.position),origin))continue;
        const u=scenario==="RISK"?(s.team==="ENEMY"?AI_CONFIG.riskOwn:AI_CONFIG.riskOther):AI_CONFIG.baseU;
        shots.push({shooter:s,target,mount:m,dps:m.dps*arc*u});break;
      }
    }
    }
    nextFireRefresh=state.time+Math.min(5,T/6);
    }
    for(const shot of shots) {
      chargeWork(meter,stage,1);
      const {shooter,target,mount,dps}=shot;
      if(shooter.hp<=0||target.hp<=0||!shooter.active||!target.active||shooter.charging||!shooter.position||!target.position||dist(muzzleOrigin(shooter,mount),target.position)>mount.range||!aimFraction(mount,shooter,target,scenario==="RISK")) {nextFireRefresh=Math.min(nextFireRefresh,state.time+dt);continue;}
      damage.set(target.id,(damage.get(target.id)??0)+dps*dt);
    }
    for(const s of active) { let hit=damage.get(s.id)??0; if(!hit)continue; s.lastHit=obs.time+state.time; if(!s.charging){const shield=Math.min(s.shield,hit);s.shield-=shield;hit-=shield;}s.hp=Math.max(0,s.hp-hit);if(s.hp<=0)nextFireRefresh=Math.min(nextFireRefresh,state.time+dt); }
    meter.workPhase="capture_repair";
    const zoneOccupants=new Map();
    for(const s of active) if(s.hp>0) for(const z of candidateZones(intervalStart.get(s.id)??s.position)) {
      chargeWork(meter,stage,1);
      if(inside(intervalStart.get(s.id)??s.position,z)){if(!zoneOccupants.has(z.id))zoneOccupants.set(z.id,[]);zoneOccupants.get(z.id).push(s);}
    }
    let homeResult=null;
    const repaired=new Set();
    for(const z of state.zones) {
      const occupants=zoneOccupants.get(z.id)??[];
      chargeWork(meter,stage,occupants.length);
      const present={ALLY:0,ENEMY:0}, contrib={ALLY:false,ENEMY:false};
      for(const s of occupants){present[s.team]++;if(!s.charging)contrib[s.team]=true;}
      const c=captureStep({...z,ownerFaction:z.owner,captureProgress:z.progress},present,contrib,dt,rules);
      z.owner=c.owner;z.captureFaction=c.claimant;z.progress=c.progress;z.incomeBlocked=!!z.owner&&!!present[z.owner==="ENEMY"?"ALLY":"ENEMY"];
      if(z.type==="HOME" && z.owner && z.owner!==z.affinity) homeResult=homeResult && homeResult!==z.owner ? "DRAW" : z.owner;
      for(const s of occupants) if(!s.charging && !repaired.has(s.id) && s.team===z.owner) {
        const rr=repairRates(s.team,{...z,ownerFaction:z.owner},!!present[s.team==="ALLY"?"ENEMY":"ALLY"],obs.time+state.time-(s.lastHit??-Infinity)<rules.repair,{...rules,shieldPerSecond:rules.shield,homeHullPerSecond:rules.hull});
        s.shield=Math.min(s.profile.shield,s.shield+rr.shield*dt);s.hp=Math.min(s.profile.hp,s.hp+rr.hull*dt);
        repaired.add(s.id);
      }
    }
    for(const team of ["ENEMY","ALLY"]) state.peaks[team]=Math.max(state.peaks[team],state.zones.filter(z=>z.type!=="HOME"&&z.owner===team).length);
    state.time+=dt;
    if(homeResult) state.terminal={result:homeResult,at:state.time,reason:"HOME",confidence:"UNCERTAIN"};
    while(!state.terminal && state.time+1e-7>=state.nextScore) {
      for(const team of ["ENEMY","ALLY"]) {
        const amount=income(state.zones,team,state.peaks[team],rules), owned=state.zones.filter(z=>z.type!=="HOME"&&z.owner===team).length;
        const disabled=state.disabled[team].has(turnIndex);
        state.cash[team]=Math.round((state.cash[team]+amount-(disabled?rules.homeBase+rules.owned*owned+rules.peak*state.peaks[team]:0))*100)/100;
      }
      state.nextScore+=clock.scoreIntervalSec;
      if(state.cash.ENEMY>=rules.victory || state.cash.ALLY>=rules.victory) state.terminal={result:state.cash.ENEMY===state.cash.ALLY?"DRAW":state.cash.ENEMY>state.cash.ALLY?"ENEMY":"ALLY",at:state.nextScore-clock.scoreIntervalSec,reason:"SCORE",confidence:"DIRECT"};
    }
    const boundary=Math.round(state.time/T);
    if(state.terminal || (boundary>0 && Math.abs(state.time-boundary*T)<1e-7)) {
      chargeWork(meter,stage,state.ships.length+state.zones.length);
      const now=valueDiff(state), discount=boundary<=3?1:Math.pow(0.9,boundary-3);
      flow+=discount*((now.cash-previous.cash)+AI_CONFIG.assetWeight*(now.asset-previous.asset)); previous=now;
      state.checkpoints.push({time:state.time,cash:{...state.cash},assets:now.asset,zones:state.zones.map(z=>({id:z.id,owner:z.owner,progress:z.progress}))});
      if(state.terminal && state.time<=T+1e-7)firstOutcome=state.terminal.result==="ENEMY" ? (state.terminal.confidence==="DIRECT"?1:0) : state.terminal.result==="ALLY" ? -1 : 0;
      if(!state.terminal && state.time<H-1e-7) {
        const deploymentObs={...obs,zones:state.zones,fleets:state.fleets.map(f=>({...f,ships:state.ships.filter(s=>s.fleetId===f.id)}))};
        applyForecastAutomaticDeployments(state,deploymentObs,meter,stage);
        meter.workPhase="future_policy";
        const intents=["ENEMY","ALLY"].map(team=>[team,futurePolicy(state,team,obs,scenario,meter,stage,H-state.time)]);
        for(const [team,intent] of intents)applyFuturePolicy(state,obs,team,intent,boundary,meter,stage);
      }
    }
  }
  const nonHome=state.zones.filter(z=>z.type!=="HOME").length, cheapest=Math.min(...Object.values(obs.profiles).map(p=>p.price).filter(v=>v>0));
  const rmax=(rules.zoneIncome*nonHome+rules.homeBase+(rules.owned+rules.peak)*nonHome)/clock.scoreIntervalSec;
  const cap=Math.min(rules.victory,Math.max(obs.ruleSnapshot.economy.minNewFleetSize*cheapest,T*rmax));
  meter.workPhase="residual";
  const residualMembers=new Map();
  for(const s of state.ships)if(s.active&&s.hp>0){if(!residualMembers.has(s.fleetId))residualMembers.set(s.fleetId,[]);residualMembers.get(s.fleetId).push(s);}
  chargeWork(meter,stage,state.ships.length);
  const stableIncome=team=>{
    chargeWork(meter,stage,state.fleets.length+state.zones.length);
    const opponents=state.fleets.filter(f=>f.team!==team&&f.position&&residualMembers.has(f.id));
    const zones=state.zones.map(z=>{
      if(z.type==="HOME"||z.owner!==team)return z;
      const threatened=opponents.some(f=>{const ships=residualMembers.get(f.id);chargeWork(meter,stage,1+ships.length*4);return travelETA({...f,ships},z.center,factor)<=T;});
      return {...z,incomeBlocked:z.incomeBlocked||threatened};
    });
    return income(zones,team,state.peaks[team],rules)/clock.scoreIntervalSec;
  };
  const residual=state.terminal?0:0.5*clamp(T*(stableIncome("ENEMY")-stableIncome("ALLY")),-cap,cap);
  const result=state.terminal?.result === "ENEMY"?1:state.terminal?.result === "ALLY"?-1:0;
  const terminalBonus=state.terminal && state.terminal.at>T && result ? cap*Math.pow(0.9,Math.max(0,Math.ceil(state.terminal.at/T)-3))*result*(result>0&&state.terminal.confidence!=="DIRECT"?0.5:1) : 0;
  return {result,early:firstOutcome,ended:state.terminal?.at??H,terminal:state.terminal,utility:flow+Math.pow(0.9,Math.max(0,K-3))*residual+terminalBonus,flow,residual,terminalBonus,checkpoints:state.checkpoints,ledger:state.ledger,horizon:H,detailedEnd:detailEnd,resolution,scoreAt30:state.checkpoints[0] ? (state.checkpoints[0].cash.ENEMY-state.checkpoints[0].cash.ALLY)-(obs.scores.ENEMY-obs.scores.ALLY) : null};
}
function assessmentFor(plan, base, risk, T, memory) {
  const detailed = 3*T;
  const consensus = base.result===risk.result && base.result!==0 && base.ended<=detailed && risk.ended<=detailed && (base.result<0 || (base.terminal?.confidence==="DIRECT" && risk.terminal?.confidence==="DIRECT")) ? base.result : 0;
  const baseU=base.utility-(consensus ? base.terminalBonus : 0), riskU=risk.utility-(consensus ? risk.terminalBonus : 0);
  let released=0, releasedByJump=0;
  for(const [id,old] of Object.entries(memory.operationsByFleet ?? {})) {
    const order=plan.orders?.[id];
    if(old && !old.completed && !old.failed && (old.stallTurns??0)<2 && old.zone && order && order.kind!=="KEEP" && order.zone!==old.zone) {
      released++;
      if ((plan.jumps??[]).some(j => (j.fleetRef??j.fleetId)===id)) releasedByJump++;
    }
  }
  const jumps=(plan.jumps??[]).length, margin=released*AI_CONFIG.switchMargin+(jumps?AI_CONFIG.jumpMargin:0)-(releasedByJump ? AI_CONFIG.switchMargin:0);
  const utility=baseU-AI_CONFIG.riskPenalty*Math.max(0,baseU-riskU)-margin;
  return {base,risk,early:Math.min(base.early,risk.early),baseEarly:base.early,consensus,utility,quantized:Math.round(utility*100),timeBin:Math.min(1,T/30),released,cost:(plan.investments??[]).reduce((n,b)=>n+(b.estimatedCost??0),0),key:plan.canonicalKey};
}
export function compareIntegrated(a,b) {
  for(const k of ["early","baseEarly"]) if(a[k]!==b[k])return a[k]-b[k];
  if(a.early && a.early===b.early) {
    const time=(x)=>{const times=[x.base,x.risk].filter(r=>r.early===x.early).map(r=>r.ended);return Math.ceil((x.early>0?Math.max(...times):Math.min(...times))/x.timeBin);};
    const x=time(a),y=time(b);if(x!==y)return a.early>0?y-x:x-y;
  }
  if(a.consensus!==b.consensus)return a.consensus-b.consensus;
  if(a.consensus && a.consensus===b.consensus) { const fn=a.consensus>0?Math.max:Math.min,x=Math.ceil(fn(a.base.ended,a.risk.ended)/a.timeBin),y=Math.ceil(fn(b.base.ended,b.risk.ended)/b.timeBin);if(x!==y)return a.consensus>0?y-x:x-y; }
  return a.quantized-b.quantized || b.released-a.released || b.cost-a.cost || b.key.localeCompare(a.key);
}
export function evaluateIntegrated(obs, plan, resolution, meter, memory={}) {
  const stage=resolution==="DETAIL"?"detail":"coarse";
  if(!chargeStageOverhead(meter,stage,1+Math.ceil(plan.canonicalKey.length/32),stage==="coarse"?(meter.searchReserve??0):0))return null;
  const cacheKey=`${resolution}:${plan.canonicalKey}`;
  if(meter.cache.has(cacheKey)){meter.cacheHits++;return meter.cache.get(cacheKey);}
  if(meter.pairs[stage]>=meter.limits[stage] || meter.exhausted[stage])return null;
  const remaining=stageWorkLimit(meter,stage)-meter.used[stage]-(stage==="coarse"?(meter.searchReserve??0):0);
  if(remaining<=0)return null;
  meter.pairs[stage]++;meter.pairUsed=0;meter.pairLimit=Math.min(remaining,Math.floor(meter.stages[stage]/3));
  try {
    const base=forecastIntegrated(obs,plan,"BASE",resolution,meter), risk=forecastIntegrated(obs,plan,"RISK",resolution,meter);
    const assessment=assessmentFor(plan,base,risk,obs.ruleSnapshot.clock.turnSeconds,memory);
    meter.completed[stage]++;
    if(meter.pairUsed>(stage==="coarse"?80000:220000))meter.softOverruns.push({key:plan.canonicalKey,resolution,work:meter.pairUsed});
    meter.cache.set(cacheKey,assessment);
    return assessment;
  } catch(error) { if(!String(error).includes("WORK_BUDGET:")) throw error;meter.incomplete.push({key:plan.canonicalKey,resolution,reason:String(error),pairWork:meter.pairUsed,stageWork:meter.used[stage]});return null; }
}
// A bounded emergency policy shared by budget exhaustion and Worker failure.
// It uses only the observation and leaves final legality to the authority.
export function emergencyPlanningFallback(obs, commands = {}, allowInvestment = true, allowOperations = true) {
  const orders = {...commands};
  const fleets = obs.fleets.filter(f=>f.team==="ENEMY"&&!f.draft&&!f.locked&&f.position&&f.ships.some(s=>s.active&&s.hp>0));
  const opponents = obs.fleets.filter(f=>f.team==="ALLY"&&f.position&&f.ships.some(s=>s.active&&s.hp>0));
  const home = obs.zones.find(z=>z.type==="HOME"&&z.affinity==="ENEMY");
  const available = fleets.filter(f=>orders[f.id]?.kind!=="KEEP");
  const used = new Set();
  if (allowOperations && home?.captureFaction === "ALLY" && fleets.length) {
    const ranked=fleets.slice().sort((a,b)=>travelETA(a,home.center)-travelETA(b,home.center)||a.id.localeCompare(b.id));
    const deadline=(1-(home.progress??0))*captureSeconds(home,obs.rules,"ALLY");
    if(travelETA(ranked[0],home.center)<=deadline) { const f=ranked[0]; orders[f.id]={kind:"CONTEST",target:{...home.center},policy:"COLUMN",zone:home.id}; used.add(f.id); }
  }
  if (allowOperations && !(obs.unknown??[]).includes("opponent field snapshot unavailable")) {
    const claimed=new Set();
    for(const f of available) {
      if(used.has(f.id))continue;
      const choices=obs.zones.filter(z=>z.type!=="HOME"&&z.owner!=="ENEMY"&&!claimed.has(z.id)).map(z=>{
        const arrival=travelETA(f,z.center), rival=Math.min(Infinity,...opponents.map(e=>travelETA(e,z.center)));
        return {z,arrival,rival,finish:arrival+captureSeconds(z,obs.rules,"ENEMY")*(z.captureFaction==="ENEMY"?1-z.progress:1)};
      }).filter(x=>Number.isFinite(x.finish)&&x.finish+5<x.rival).sort((a,b)=>a.finish-b.finish||a.z.id.localeCompare(b.z.id));
      if(choices.length){const z=choices[0].z;orders[f.id]={kind:"CAPTURE",target:{...z.center},policy:"COLUMN",zone:z.id};claimed.add(z.id);}
    }
  }
  const investments=[];
  if (allowInvestment) {
    const draft=obs.fleets.find(f=>f.team==="ENEMY"&&f.draft&&!f.locked);
    const hasDraft=obs.fleets.some(f=>f.team==="ENEMY"&&f.draft);
    const free=(obs.reserves??[]).filter(r=>r.status==="OWNED"&&obs.profiles[r.type]);
    const assigned=[...(obs.reserves??[]).filter(r=>r.status==="ASSIGNED"&&r.fleetId===draft?.id),...(obs.staged??[]).filter(s=>s.fleetId===draft?.id)];
    const existing=new Set(assigned.map(r=>r.id)), min=obs.ruleSnapshot?.economy?.minNewFleetSize??4;
    const need=Math.max(0,min-existing.size), rebuild=!obs.fleets.some(f=>f.team==="ENEMY" && (f.lifecycle==="ACTIVE" || (!f.draft && f.ships.some(s=>s.hp>0))));
    const threatened=home?.captureFaction==="ALLY";
    // Save remains the default when there is no urgent defensive or rebuilding need.
    if (rebuild && (draft||!hasDraft) && home) {
      const reserveIds=free.slice(0,need).map(r=>r.id), remaining=need-reserveIds.length;
      const profiles=Object.values(obs.profiles).filter(p=>p.price>0&&p.speed>0).sort((a,b)=>a.price-b.price||a.id.localeCompare(b.id));
      const p=profiles[0], slots=Math.max(0,obs.rules.maxOwned-(obs.ownAssetIds??[]).length);
      if ((remaining===0||p) && remaining<=slots && remaining*(p?.price??0)<=obs.scores.ENEMY && (need>0 || draft)) {
        const purchaseLines=Array.from({length:remaining},(_,i)=>({virtualShipId:`emergency:${i}:${p.id}`,type:p.id,price:p.price}));
        investments.push({bundleId:"emergency-rebuild",mode:"draft",targetFleetRef:draft?.id??"virtual-draft",reserveIds,assignedExistingIds:[...existing],purchaseLines,estimatedCost:remaining*(p?.price??0),placementStatus:"UNKNOWN",failureFallback:"KEEP"});
      } else if (need>0 && (reserveIds.length || (p && slots>0 && obs.scores.ENEMY>=2*p.price))) {
        // Preserve a cash reserve while incrementally forming a fleet.
        const count=p?Math.min(remaining,slots,Math.floor(obs.scores.ENEMY/(2*p.price))):0;
        const purchaseLines=Array.from({length:count},(_,i)=>({virtualShipId:`emergency-stage:${i}:${p.id}`,type:p.id,price:p.price}));
        investments.push({bundleId:"emergency-stage",mode:"stage",targetFleetRef:draft?.id??"virtual-draft",reserveIds,assignedExistingIds:[...existing],purchaseLines,estimatedCost:count*(p?.price??0),placementStatus:"NOT_DEPLOYABLE",failureFallback:"KEEP"});
      }
    } else if (fleets.length && (threatened || free.length)) {
      const p=Object.values(obs.profiles).filter(p=>p.price>0&&p.speed>0).sort((a,b)=>a.price-b.price||a.id.localeCompare(b.id))[0];
      const canBuy=p && obs.scores.ENEMY>=2*p.price && (obs.ownAssetIds??[]).length<obs.rules.maxOwned;
      if(free.length||canBuy) {
        const purchaseLines=free.length?[]:[{virtualShipId:`emergency:0:${p.id}`,type:p.id,price:p.price}];
        investments.push({bundleId:"emergency-reinforce",mode:"reinforce",targetFleetRef:fleets[0].id,reserveIds:free.length?[free[0].id]:[],purchaseLines,estimatedCost:purchaseLines[0]?.price??0,placementStatus:"UNKNOWN",failureFallback:"KEEP"});
      }
    }
  }
  return {orders,investments};
}
function legalPlanningFallback(obs, battlefield, commands, meter, reason) {
  const result={...commands}, fleetCount=obs.fleets.length,zoneCount=battlefield?.zones?.length??0;
  const shipCount=obs.fleets.reduce((n,f)=>n+f.ships.length,0);
  const fallbackCost=fleetCount+shipCount+fleetCount*Math.max(1,Math.ceil(Math.log2(fleetCount+1)))+
    zoneCount*(fleetCount+1)*(1+Math.max(1,Math.ceil(Math.log2(zoneCount+1))));
  const canInspect=meter.used.generation+fallbackCost<=meter.stages.generation;
  if(canInspect)meter.used.generation+=fallbackCost;
  const available=canInspect?obs.fleets.filter(f=>f.team==="ENEMY"&&!f.draft&&!f.locked&&f.ships.some(s=>s.active&&s.hp>0)):[];
  const threats=canInspect?(battlefield?.zones??[]).filter(z=>z.type==="HOME"&&z.affinity==="ENEMY"&&z.captureFaction==="ALLY").sort((a,b)=>a.deadline-b.deadline||a.id.localeCompare(b.id)):[];
  const used=new Set(), targets=new Set();
  if(threats.length&&available.length) {
    const z=threats[0], ranked=available.slice().sort((a,b)=>travelETA(a,z.center)-travelETA(b,z.center)||a.id.localeCompare(b.id)), f=ranked[0];
    if(travelETA(f,z.center)<=z.deadline){result[f.id]={kind:"CONTEST",target:{...z.center},policy:"COLUMN",zone:z.id};used.add(f.id);targets.add(z.id);}
  }
  if(canInspect)for(const f of available) {
    if(used.has(f.id)||result[f.id]?.kind==="KEEP")continue;
    const zones=(battlefield?.zones??[]).filter(z=>z.safe&&!targets.has(z.id));
    zones.sort((a,b)=>travelETA(f,a.center)-travelETA(f,b.center)||(b.economicDelta?.ENEMY??0)-(a.economicDelta?.ENEMY??0)||a.id.localeCompare(b.id));
    const z=zones[0];if(z){result[f.id]={kind:"CAPTURE",target:{...z.center},policy:"COLUMN",zone:z.id};targets.add(z.id);}
  }
  const notice=(meter.incomplete??[]).slice(-5);
  const emergency=emergencyPlanningFallback(obs,result);
  return {commands:emergency.orders,integratedPlan:{orders:emergency.orders,investments:emergency.investments,jumps:[],selection:"budget-fallback"},budget:meter,reason,diagnostics:{fallback:true,incomplete:notice},investmentsDeferred:false};
}
export function planCurrentTurn(obs, memory={}, options={}) {
  const meter=createWorkMeter(options.allowJump===false), commands={};
  for(const f of obs.fleets.filter(f=>f.team==="ENEMY"&&!f.draft&&!f.locked&&f.ships.some(s=>s.active&&s.hp>0))) commands[f.id]={target:f.move??null,patrol:f.patrol,patrolIndex:f.patrolIndex,policy:f.policy||"COLUMN",kind:f.move?"KEEP":"HOLD"};
  let battlefield, strategicNeeds, generated;
  try {
    const profileWork=Object.values(obs.profiles).reduce((n,p)=>n+1+(p.mounts??[]).reduce((m,w)=>m+1+(w.lookup?.length??0)+(w.groups??[]).reduce((g,group)=>g+group.length,0),0),0);
    chargeWork(meter,"generation",profileWork);
    battlefield=analyzeBattlefield(obs,meter);Object.defineProperty(meter,"commonBattlefield",{value:battlefield});Object.defineProperty(meter,"commonOpposing",{value:{}});strategicNeeds=buildStrategicNeeds(obs,battlefield,meter);
    chargeWork(meter,"generation",obs.fleets.length+obs.zones.length+Object.keys(obs.profiles).length);
    generated=createIntegratedCandidates(obs,{commands,strategicNeeds,battlefield,allocationLedger:[]},meter);
  } catch(error) {
    if(!String(error).includes("WORK_BUDGET:"))throw error;
    return legalPlanningFallback(obs,battlefield,commands,meter,"generation budget exhausted");
  }
  try { if(options.allowJump!==false) {
    const eligible=obs.fleets.filter(f=>f.team==="ENEMY"&&!f.draft&&!f.locked&&f.ships.some(s=>s.active&&s.hp>0));
    const alternatives=generated.plans.filter(p=>p.investments.length===0).slice(0,12);
    for(const ordinary of alternatives) for(const f of eligible) {
      chargeWork(meter,"generation",1);
      const order=ordinary.orders[f.id];
      if(!order?.target || dist(f.position,order.target)<(obs.ruleSnapshot?.map?.grid?.spacing??2))continue;
      const jump={fleetId:f.id,fleetRef:f.id,target:{...order.target},policy:order.policy??"COLUMN"};
      generated.plans.push({...ordinary,canonicalKey:ordinary.canonicalKey+":jump:"+f.id,ordinaryKey:ordinary.canonicalKey,jumps:[jump],seedTags:["JUMP"]});
    }
    const cooperative=alternatives.find(p=>eligible.filter(f=>p.orders[f.id]?.target).length>=2);
    if(cooperative) {
      const pair=eligible.filter(f=>cooperative.orders[f.id]?.target).slice(0,2);
      const jumps=pair.map(f=>({fleetId:f.id,fleetRef:f.id,target:{...cooperative.orders[f.id].target},policy:cooperative.orders[f.id].policy??"COLUMN"}));
      chargeWork(meter,"generation",pair.length);
      generated.plans.push({...cooperative,canonicalKey:cooperative.canonicalKey+":jumps:"+pair.map(f=>f.id).join(","),ordinaryKey:cooperative.canonicalKey,jumps,seedTags:["JUMP","JOINT"]});
    }
  }
  chargeWork(meter,"generation",generated.plans.reduce((n,p)=>n+1+p.investments.length+Object.keys(p.orders).length,0)+generated.plans.length*Math.max(1,Math.ceil(Math.log2(generated.plans.length+1))));
  } catch(error) {
    if(!String(error).includes("WORK_BUDGET:"))throw error;
    return legalPlanningFallback(obs,battlefield,commands,meter,"candidate budget exhausted");
  }
  const groups=new Map();
  const familyOf=p=>p.seedTags?.[0]==="OPERATION"?`OPERATION:${p.operations?.[0]?.operationId?.split(":")[0]??"OTHER"}`:(p.seedTags?.[0]??"OTHER");
  for(const p of generated.plans) {const group=familyOf(p);if(!groups.has(group))groups.set(group,[]);groups.get(group).push(p);}
  const familyCount=groups.size;
  const ordered=[], seen=new Set();
  while(groups.size)for(const [key,items] of groups){const p=items.shift();if(p&&!seen.has(p.canonicalKey)){ordered.push(p);seen.add(p.canonicalKey);}if(!items.length)groups.delete(key);}
  const coarse=[], evaluated=new Set();
  const rankingReserve=ordered.length+meter.limits.coarse*(meter.limits.coarse+Math.max(1,Math.ceil(Math.log2(meter.limits.coarse+1))));
  if (!chargeStageOverhead(meter,"coarse",rankingReserve)) return {...legalPlanningFallback(obs,battlefield,commands,meter,"coarse ranking budget unavailable"),strategicNeeds};
  const evaluateCoarse = p => {
    if(evaluated.has(p.canonicalKey)||meter.pairs.coarse>=meter.limits.coarse||meter.exhausted.coarse)return;
    evaluated.add(p.canonicalKey);const a=evaluateIntegrated(obs,p,"COARSE",meter,memory);if(a)coarse.push({plan:p,assessment:a});
  };
  const seedCount=Math.min(ordered.length,familyCount,meter.limits.coarse-(options.allowJump===false?2:4));
  for(const p of ordered.slice(0,seedCount))evaluateCoarse(p);
  const reservedPairs=options.allowJump===false?2:4, searchLimit=meter.limits.coarse-reservedPairs;
  // Keep a bounded amount of work as well as pair slots for jump/ordinary
  // comparisons and families that have not yet reached the shortlist.
  meter.searchReserve=Math.min(reservedPairs*80000,Math.max(0,stageWorkLimit(meter,"coarse")-meter.used.coarse));
  function chargeSearch(count) {
    return chargeStageOverhead(meter,"coarse",count,meter.searchReserve??0);
  }
  function combine(parent, edit) {
    if(!chargeSearch(1+2*(parent.investments.length+(edit.investments?.length??0))+2*Object.keys(edit.orders??{}).length+Object.keys(parent.orders??{}).length))return null;
    const investments=[...parent.investments];
    for(const b of edit.investments??[]) {
      const i=investments.findIndex(x=>x.targetFleetRef===b.targetFleetRef);
      if(i>=0)investments[i]=b;else investments.push(b);
    }
    const lines=investments.flatMap(b=>b.purchaseLines??[]), reserves=investments.flatMap(b=>b.reserveIds??[]);
    if(investments.filter(b=>b.mode==="draft").length>1 || new Set(reserves).size!==reserves.length || lines.length>Math.max(0,obs.rules.maxOwned-(obs.ownAssetIds??[]).length) || lines.reduce((n,l)=>n+l.price,0)>obs.scores.ENEMY)return null;
    const changes=Object.fromEntries(Object.entries(edit.orders??{}).filter(([id,o])=>JSON.stringify(o)!==JSON.stringify(commands[id])));
    const orders={...parent.orders,...changes}, key=JSON.stringify({investments:investments.map(b=>[b.mode,b.targetFleetRef,b.reserveIds,b.purchaseLines.map(l=>l.type)]),orders});
    return {...parent,orders,investments,operations:[...(parent.operations??[]),...(edit.operations??[])],canonicalKey:key,seedTags:["BEAM",...(edit.seedTags??[])],parentKey:parent.canonicalKey};
  }
  for(let round=0;round<4 && meter.pairs.coarse<searchLimit && !meter.exhausted.coarse;round++) {
    if(!chargeSearch(ordered.length+coarse.length*Math.max(1,Math.ceil(Math.log2(coarse.length+1)))))break;
    coarse.sort((a,b)=>-compareIntegrated(a.assessment,b.assessment));
    const parents=coarse.slice(0,2), before=meter.pairs.coarse;
    const family=p=>JSON.stringify([(p.operations??[]).map(o=>o.targetId).sort(),(p.investments??[]).map(b=>[b.mode,b.targetFleetRef])]);
    const diverse=coarse.slice(2).find(x=>parents.every(y=>family(y.plan)!==family(x.plan)))??coarse[2];
    if(diverse)parents.push(diverse);
    for(const parent of parents) for(const removed of parent.plan.investments??[]) {
      if(meter.pairs.coarse>=searchLimit||meter.exhausted.coarse)break;
      if(!chargeSearch(parent.plan.investments.length+Object.keys(parent.plan.orders).length))break;
      const investments=parent.plan.investments.filter(b=>b!==removed), orders={...parent.plan.orders};
      if(commands[removed.targetFleetRef])orders[removed.targetFleetRef]=commands[removed.targetFleetRef];else delete orders[removed.targetFleetRef];
      const key=JSON.stringify({investments:investments.map(b=>[b.mode,b.targetFleetRef,b.reserveIds,b.purchaseLines.map(l=>l.type)]),orders});
      evaluateCoarse({...parent.plan,investments,orders,canonicalKey:key,seedTags:["REMOVE"],parentKey:parent.plan.canonicalKey});
    }
    const seenFamilies=new Map();
    for(let i=seedCount;i<ordered.length && meter.pairs.coarse<searchLimit && !meter.exhausted.coarse;i++) {
      const edit=ordered[i], familyKey=familyOf(edit);
      if(familyKey==="JUMP")continue;
      const familyIndex=seenFamilies.get(familyKey)??0;seenFamilies.set(familyKey,familyIndex+1);
      if(familyIndex!==round)continue;
      const parent=parents.length?parents[(i-seedCount)%parents.length]?.plan:null;
      const proposal=parent?combine(parent,edit):edit;
      if(proposal)evaluateCoarse(proposal);
    }
    if(meter.pairs.coarse===before)break;
  }
  meter.searchReserve=0;
  const reservedOrder=options.allowJump===false?ordered:ordered.filter(p=>p.jumps?.length);
  for(const p of [...reservedOrder,...ordered]) {
    if(meter.pairs.coarse>=meter.limits.coarse||meter.exhausted.coarse)break;
    if(p.ordinaryKey&&!evaluated.has(p.ordinaryKey)) {const ordinary=ordered.find(x=>x.canonicalKey===p.ordinaryKey);if(ordinary)evaluateCoarse(ordinary);}
    evaluateCoarse(p);
  }
  coarse.sort((a,b)=>-compareIntegrated(a.assessment,b.assessment));
  if(!coarse.length) return {...legalPlanningFallback(obs,battlefield,commands,meter,"no complete v2 forecast"),strategicNeeds};
  const baseline=coarse.find(x=>x.plan.seedTags?.includes("SAVE")), best=coarse[0], shortlist=[baseline,best,...coarse].filter((x,i,a)=>x&&a.findIndex(y=>y?.plan.canonicalKey===x.plan.canonicalKey)===i).slice(0,meter.limits.detail), detail=[];
  for(const x of shortlist){const a=evaluateIntegrated(obs,x.plan,"DETAIL",meter,memory);if(a)detail.push({plan:x.plan,assessment:a});}
  const detailRankWork=detail.length*(detail.length+Math.max(1,Math.ceil(Math.log2(detail.length+1))));
  const useDetail=baseline && detail.length>=2 && detail.some(x=>x.plan.canonicalKey===baseline.plan.canonicalKey) && detail.some(x=>x.plan.canonicalKey===best.plan.canonicalKey) && chargeStageOverhead(meter,"detail",detailRankWork);
  const pool=useDetail?detail:coarse;pool.sort((a,b)=>-compareIntegrated(a.assessment,b.assessment));
  const selected=pool.find(x=>!x.plan.jumps?.length || pool.some(y=>y.plan.canonicalKey===x.plan.ordinaryKey)) ?? pool.find(x=>!x.plan.jumps?.length) ?? pool[0];
  const summaries=pool.slice(0,5).map(x=>({key:x.plan.canonicalKey,tags:x.plan.seedTags,
    cost:x.assessment.cost,utility:x.assessment.utility,early:x.assessment.early,consensus:x.assessment.consensus,
    base:{result:x.assessment.base.result,ended:x.assessment.base.ended},risk:{result:x.assessment.risk.result,ended:x.assessment.risk.ended}}));
  const families={};
  for(const p of generated.plans){const key=familyOf(p);(families[key]??={generated:0,coarse:0,detail:0}).generated++;}
  for(const x of coarse){const key=familyOf(x.plan);(families[key]??={generated:0,coarse:0,detail:0}).coarse++;}
  for(const x of detail){const key=familyOf(x.plan);(families[key]??={generated:0,coarse:0,detail:0}).detail++;}
  return {commands:{...selected.plan.orders},integratedPlan:{...selected.plan,selection:"v2-integrated",assessment:selected.assessment},assessment:{...selected.assessment,worst:selected.assessment.early,baseResult:selected.assessment.base.result},budget:{...meter,checks:meter.used.coarse+meter.used.detail},strategicNeeds,integratedCandidates:generated,diagnostics:{generated:generated.plans.length,unique:ordered.length,coarseCompleted:coarse.length,detailCompleted:detail.length,families,alternatives:summaries},reason:useDetail?"DETAIL":"COARSE",jumps:selected.plan.jumps??[],investmentsDeferred:false};
}
