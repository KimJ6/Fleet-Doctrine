import { isFieldParticipant, canContributeOrRepair } from "./roster.js";
import * as THREE from "three";
const vec = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
export const SCORE_CONFIG = {
  tickCount: 60,
  victory: 10000,
  captureNormal: 10,
  captureEnhanced: 30,
  captureHome: 60,
  enhancedShieldMultiplier: 2,
  homeShieldMultiplier: 3,
  enhancedCombatEfficiency: 0.5,
  homeCombatEfficiency: 0.5,
  zoneIncome: 1,
  homeBase: 2,
  ownedFactor: 0.5,
  maximumFactor: 0.5,
  shieldPerSecond: 5,
  homeHullPerSecond: 10,
  repairDelay: 5,
};
const fallback = [
  [0, 0, 96, "HOME", "ALLY"],
  [0, 0, -96, "HOME", "ENEMY"],
  [-50, -16, 82, "ENHANCED", "ALLY"],
  [50, -16, -82, "ENHANCED", "ENEMY"],
  [50, 16, 64, "ENHANCED", "ALLY"],
  [-50, 16, -64, "ENHANCED", "ENEMY"],
  [-44, 20, 30, "NORMAL", null],
  [44, 20, -30, "NORMAL", null],
  [88, -20, 0, "NORMAL", null],
  [-88, -20, 0, "NORMAL", null],
  [0, 0, 0, "NORMAL", null],
];
function validMap(rows) {
  const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  for (let i = 0; i < rows.length; i++) {
    const a = rows[i];
    if (Math.abs(a[0]) > 99 || Math.abs(a[1]) > 29 || Math.abs(a[2]) > 99)
      return false;
    for (let j = 0; j < i; j++) {
      const b = rows[j],
        gap = Math.hypot(
          ...[0, 1, 2].map((k) => Math.max(0, Math.abs(a[k] - b[k]) - 30)),
        );
      if (gap < 6) return false;
    }
  }
  for (const [home, first, second] of [
    [rows[0], rows[2], rows[4]],
    [rows[1], rows[3], rows[5]],
  ]) {
    if (
      distance(home, first) > 65 ||
      distance(home, second) > 65 ||
      distance(first, second) < 60
    )
      return false;
    const others = rows.slice(2).filter((z) => z !== first && z !== second);
    if (
      others.some(
        (z) =>
          distance(home, z) <=
          Math.max(distance(home, first), distance(home, second)),
      )
    )
      return false;
  }
  const points = rows.slice(2),
    nearest = points.map((p, i) =>
      Math.min(...points.filter((_, j) => i !== j).map((q) => distance(p, q))),
    );
  if (
    !nearest.some((d) => d >= 38 && d <= 60) ||
    !nearest.some((d) => d >= 70 && d <= 100)
  )
    return false;
  return true;
}
export function createZones(seed = (Math.random() * 4294967296) >>> 0) {
  let x = seed >>> 0;
  const random = () => {
    x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
    return x / 4294967296;
  };
  let rows = null,
    attempts = 0,
    usedFallback = false;
  for (let attempt = 0; attempt < 200; attempt++) {
    attempts = attempt + 1;
    const candidate = fallback.map((v) => v.slice());
    for (const [a, b] of [
      [2, 3],
      [4, 5],
      [6, 7],
      [8, 9],
    ]) {
      const v = candidate[a],
        j = () => Math.floor(random() * 13 - 6) * 2;
      v[0] += j();
      v[1] += j();
      v[2] += j();
      candidate[b][0] = -v[0];
      candidate[b][1] = v[1];
      candidate[b][2] = -v[2];
    }
    candidate[10][1] = Math.floor(random() * 11 - 5) * 2;
    if (validMap(candidate)) {
      rows = candidate;
      break;
    }
  }
  if (!rows) {
    usedFallback = true;
    rows = fallback.map((v) => v.slice());
    if (!validMap(rows)) throw Error("전장 거점 배치가 유효하지 않습니다.");
  }
  const zones = rows.map(([x, y, z, type, affinity], i) => ({
    id: "Z" + (i + 1),
    type,
    affinity,
    ownerFaction: type === "HOME" ? affinity : null,
    captureFaction: null,
    captureProgress: 0,
    occupancy: { ALLY: 0, ENEMY: 0 },
    incomeActive: false,
    min: vec(x - 15, y - 15, z - 15),
    max: vec(x + 15, y + 15, z + 15),
    multiplier: 1,
  }));
  zones.mapSeed = seed;
  zones.usedFallback = usedFallback;
  zones.attempts = attempts;
  return zones;
}
export const ZONES = Object.freeze(createZones(0));
export function zoneCounts(state, zone) {
  const counts = { ALLY: 0, ENEMY: 0 };
  for (const f of state.fleets)
    for (const s of f.ships)
      if (
        isFieldParticipant(s) &&
        s.position.x >= zone.min.x &&
        s.position.x <= zone.max.x &&
        s.position.y >= zone.min.y &&
        s.position.y <= zone.max.y &&
        s.position.z >= zone.min.z &&
        s.position.z <= zone.max.z
      )
        counts[f.team]++;
  return counts;
}
export function zoneCaptureSeconds(zone, faction = zone.captureFaction) {
  return zone.type === "HOME"
    ? SCORE_CONFIG.captureHome
    : zone.type === "ENHANCED"
      ? faction && faction === zone.affinity
        ? SCORE_CONFIG.captureNormal
        : SCORE_CONFIG.captureEnhanced
      : SCORE_CONFIG.captureNormal;
}
function updateZoneCapture(state, zone, dt) {
  const counts = zoneCounts(state, zone);
  zone.occupancy = counts;
  const alone =
    counts.ALLY && !counts.ENEMY
      ? "ALLY"
      : counts.ENEMY && !counts.ALLY
        ? "ENEMY"
        : null;
  const contributing =
    alone &&
    state.fleets.some(
      (f) =>
        f.team === alone &&
        f.ships.some(
          (s) =>
            canContributeOrRepair(s) &&
            s.position.x >= zone.min.x &&
            s.position.x <= zone.max.x &&
            s.position.y >= zone.min.y &&
            s.position.y <= zone.max.y &&
            s.position.z >= zone.min.z &&
            s.position.z <= zone.max.z,
        ),
    );
  zone.captureActive = !!(alone && alone !== zone.ownerFaction && contributing);
  if (zone.captureActive) {
    if (zone.captureFaction !== alone) {
      zone.captureFaction = alone;
      zone.captureProgress = 0;
    }
    zone.captureProgress = Math.min(
      1,
      zone.captureProgress + dt / zoneCaptureSeconds(zone, alone),
    );
    if (zone.captureProgress >= 1 - 1e-9) {
      zone.ownerFaction = alone;
      zone.captureFaction = null;
      zone.captureProgress = 0;
    }
  } else if (!(counts.ALLY && counts.ENEMY)) {
    zone.captureProgress = Math.max(
      0,
      zone.captureProgress - dt / zoneCaptureSeconds(zone),
    );
    if (!zone.captureProgress) zone.captureFaction = null;
  }
  zone.incomeActive =
    !!zone.ownerFaction &&
    !counts[zone.ownerFaction === "ALLY" ? "ENEMY" : "ALLY"];
}
function settleCapturedHomes(state, zones) {
  const homeCaptures = zones.filter(
    (z) => z.type === "HOME" && z.ownerFaction && z.ownerFaction !== z.affinity,
  );
  if (homeCaptures.length && !state.result) {
    const teams = new Set(homeCaptures.map((z) => z.ownerFaction));
    state.result = teams.size > 1 ? "DRAW" : [...teams][0];
    state.resultReason = "HOME_CAPTURE";
    state.phase = "RESULT";
  }
}
function updateZoneOwnershipPeak(state, zones) {
  state.zoneMaximum ??= { ALLY: 0, ENEMY: 0 };
  for (const team of ["ALLY", "ENEMY"]) {
    const owned = zones.filter(
      (z) => z.type !== "HOME" && z.ownerFaction === team,
    ).length;
    state.zoneMaximum[team] = Math.max(state.zoneMaximum[team], owned);
  }
}
function repairShipsInZones(state, zones, dt) {
  for (const f of state.fleets)
    for (const ship of f.ships) {
      if (!canContributeOrRepair(ship)) continue;
      const zone = zones.find(
        (z) =>
          z.ownerFaction === f.team &&
          ship.position.x >= z.min.x &&
          ship.position.x <= z.max.x &&
          ship.position.y >= z.min.y &&
          ship.position.y <= z.max.y &&
          ship.position.z >= z.min.z &&
          ship.position.z <= z.max.z,
      );
      if (!zone) continue;
      const combat =
          !!zone.occupancy[f.team === "ALLY" ? "ENEMY" : "ALLY"] ||
          state.time - (ship.lastDamageTime ?? -Infinity) <
            SCORE_CONFIG.repairDelay,
        home = zone.type === "HOME" && zone.affinity === f.team,
        enhanced = zone.type === "ENHANCED" && zone.affinity === f.team,
        factor = home
          ? SCORE_CONFIG.homeShieldMultiplier
          : enhanced
            ? SCORE_CONFIG.enhancedShieldMultiplier
            : 1,
        efficiency = combat
          ? home
            ? SCORE_CONFIG.homeCombatEfficiency
            : enhanced
              ? SCORE_CONFIG.enhancedCombatEfficiency
              : 0
          : 1;
      ship.shield = Math.min(
        ship.maxShield,
        ship.shield + SCORE_CONFIG.shieldPerSecond * factor * efficiency * dt,
      );
      if (home && !combat)
        ship.hp = Math.min(
          ship.maxHp,
          ship.hp + SCORE_CONFIG.homeHullPerSecond * dt,
        );
    }
}
export function updateZones(state, dt) {
  const zones = state.zones ?? ZONES;
  for (const zone of zones) updateZoneCapture(state, zone, dt);
  settleCapturedHomes(state, zones);
  updateZoneOwnershipPeak(state, zones);
  repairShipsInZones(state, zones, dt);
}
// Pure calculation shared by settlement and the HUD. Overrides are read-only forecasts.
export function calculateIncome(
  state,
  team,
  { turnId = state.turnId, homeIncomeDisabled } = {},
) {
  const zones = state.zones ?? ZONES,
    owned = zones.filter((z) => z.type !== "HOME" && z.ownerFaction === team),
    activeZoneCount = owned.filter((z) => z.incomeActive).length,
    ownedZoneCount = owned.length,
    maximumOwnedCount = state.zoneMaximum?.[team] ?? ownedZoneCount;
  const zoneIncome = SCORE_CONFIG.zoneIncome * activeZoneCount,
    homeBase = SCORE_CONFIG.homeBase,
    ownedBonus = SCORE_CONFIG.ownedFactor * ownedZoneCount,
    maximumBonus = SCORE_CONFIG.maximumFactor * maximumOwnedCount;
  const disabled =
      homeIncomeDisabled ??
      (state.homeIncomeDisabledTurnId?.[team] != null &&
        state.homeIncomeDisabledTurnId[team] === turnId),
    homeIncome = disabled ? 0 : homeBase + ownedBonus + maximumBonus;
  return {
    activeZoneCount,
    ownedZoneCount,
    maximumOwnedCount,
    zoneIncome,
    homeBase,
    ownedBonus,
    maximumBonus,
    homeIncomeDisabled: disabled,
    homeIncome,
    total: Math.round((zoneIncome + homeIncome) * 100) / 100,
  };
}
export function incomeForDisplay(state, team) {
  if (state.phase === "RESULT") return null;
  const next =
      state.phase === "PREPARATION" &&
      (state.remaining <= 0 || state.time === 0),
    turnId = (state.turnId ?? 0) + (next ? 1 : 0);
  const latched =
    state.homeIncomeDisabledTurnId?.[team] != null &&
    state.homeIncomeDisabledTurnId[team] === turnId;
  // The current UI does not expose enemy declarations before departure.
  const declared =
    next &&
    state.fleets.some(
      (f) =>
        f.team === team &&
        f.jump?.phase === "DECLARED" &&
        f.jump.turnId === turnId &&
        (team === "ALLY" || f.jump.public === true),
    );
  return {
    ...calculateIncome(state, team, {
      turnId,
      homeIncomeDisabled: latched || declared,
    }),
    turnId,
    forecast: next,
    paused: state.phase === "PREPARATION" && !next,
  };
}
export function scoreZones(state) {
  const gains = { ALLY: 0, ENEMY: 0 };
  for (const team of ["ALLY", "ENEMY"]) {
    gains[team] = calculateIncome(state, team).total;
    state.scores[team] =
      Math.round((state.scores[team] + gains[team]) * 100) / 100;
  }
  const a = state.scores.ALLY >= SCORE_CONFIG.victory,
    e = state.scores.ENEMY >= SCORE_CONFIG.victory;
  if (a || e) {
    state.result =
      a && e
        ? state.scores.ALLY === state.scores.ENEMY
          ? "DRAW"
          : state.scores.ALLY > state.scores.ENEMY
            ? "ALLY"
            : "ENEMY"
        : a
          ? "ALLY"
          : "ENEMY";
    state.phase = "RESULT";
  }
  return gains;
}
