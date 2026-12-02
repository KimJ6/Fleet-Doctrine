import assert from "node:assert/strict";
import {
  capturePublicFleets,
  collectObservation,
  createProfiles,
  forecast,
  planEnemy,
  planInvestment,
  AI_CONFIG,
} from "./enemy-ai.js";
const profile = {
  id: "LC01",
  hp: 500,
  shield: 450,
  price: 30,
  speed: 5,
  maneuver: { max_vertical_speed: 2.5, max_pitch_angle: 25 },
  mounts: [{ kind: "turret", range: 40, dps: 30 }],
};
const vec = (x, y, z) => ({ x, y, z });
const ship = (id, team, x, z) => ({
  id,
  team,
  alive: true,
  fieldActive: true,
  shipType: "LC01",
  hp: 300,
  shield: 90,
  position: vec(x, 0, z),
  profile,
});
const fleet = (id, team, x, z) => ({
  id,
  team,
  anchor: vec(x, 0, z),
  ships: [ship(id + "-1", team, x, z)],
  tactics: { policy: "COLUMN" },
  emptyDraft: false,
  destinationIndex: null,
});
const zone = (id, x, z, owner, type = "NORMAL", affinity = null) => ({
  id,
  type,
  affinity,
  ownerFaction: owner,
  captureFaction: null,
  captureProgress: 0,
  min: vec(x - 15, -15, z - 15),
  max: vec(x + 15, 15, z + 15),
});
const state = {
  time: 0,
  scores: { ENEMY: 0, ALLY: 0 },
  zoneMaximum: { ENEMY: 0, ALLY: 0 },
  fleets: [fleet("E", "ENEMY", 0, -90), fleet("A", "ALLY", 0, 90)],
  zones: [
    zone("EH", 0, -96, "ENEMY", "HOME", "ENEMY"),
    zone("AH", 0, 96, "ALLY", "HOME", "ALLY"),
    zone("N1", -30, -40, null),
    zone("N2", 30, 40, null),
  ],
  reserves: [],
};
const balance = {
  rules: {
    victory_score: 10000,
    capture_seconds: 10,
    capture_decay: 0.1,
    zone_income: 1,
    home_base_income: 2,
    home_owned_factor: 0.5,
    home_maximum_factor: 0.5,
    shield_regen_per_sec: 5,
    home_hull_regen_per_sec: 10,
    repair_delay_sec: 5,
    max_owned: 64,
  },
};
state.enemyPublicSnapshot = capturePublicFleets(state);
const obs = collectObservation(state, balance, { LC01: profile }, 1),
  snapshot = JSON.stringify(state),
  a = planEnemy(obs, {}),
  b = planEnemy(obs, {});
assert.deepEqual(a, b);
assert.equal(JSON.stringify(state), snapshot);
assert(a.assessment && a.budget.pairs <= AI_CONFIG.maxForecastPairs);
assert.equal(obs.fleets.find((f) => f.team === "ALLY").ships[0].hp, 500);
state.fleets[1].destinationIndex = { ix: 999, iy: 0, iz: 999 };
state.fleets[1].jump = { phase: "DECLARED", destination: vec(100, 0, 100) };
state.fleets[1].ships[0].hp = 1;
state.fleets[1].ships[0].fieldActive = false;
const hidden = collectObservation(state, balance, { LC01: profile }, 1);
assert.deepEqual(hidden, obs);
assert.deepEqual(planEnemy(hidden, {}), a);
const budget = { checks: 0 },
  f = forecast(obs, {}, false, budget);
assert(Number.isFinite(f.utility));
console.log("PASS 공개 관측 격리, 입력 불변, 결정성 및 예측 예산");

const spec = {
    enabled: true,
    price: 30,
    max_hp: 500,
    max_shield: 450,
    forward_speed: 5,
    maneuver: { max_vertical_speed: 2.5, max_pitch_angle: 25 },
  },
  ray = {
    effect: "RAY",
    damage: 5,
    durationTicks: 180,
    intervalTicks: 12,
    cooldown: 10,
    range: 32,
  };
const profiles = createProfiles(
  {
    shipSpecs: new Map([["LC01", spec]]),
    mountsByShip: new Map([
      ["LC01", new Map([["W01", { kind: "turret", muzzles: 1, type: ray }]])],
    ]),
  },
  new Map(),
);
assert.equal(profiles.LC01.mounts[0].dps, 7.5);
const jumpObs = structuredClone(obs);
jumpObs.fleets = jumpObs.fleets.filter((f) => f.team === "ENEMY");
jumpObs.zones = jumpObs.zones.filter((z) => z.type === "HOME");
jumpObs.scores = { ENEMY: 0, ALLY: 0 };
const normal = forecast(jumpObs, {}, false, { checks: 0 }),
  jump = forecast(
    jumpObs,
    { E: { target: { x: 0, y: 0, z: 0 }, policy: "COLUMN", jump: true } },
    false,
    { checks: 0 },
  );
assert.equal(Math.round(normal.E - jump.E), 60);
console.log("PASS 광선 명목 DPS 및 도약 준비 턴 경제 패널티");

const blocked = structuredClone(jumpObs);
blocked.movementBounds = { min: vec(-5, -5, -5), max: vec(5, 5, 5) };
const failed = forecast(
  blocked,
  { E: { target: vec(100, 0, 100), policy: "COLUMN", jump: true } },
  false,
  { checks: 0 },
);
assert.equal(failed.jumpFailed, true);
console.log("PASS 도약 목적지 공간 실패 예측");

const rebuild = structuredClone(obs);
rebuild.scores.ENEMY = 300;
rebuild.fleets = rebuild.fleets.filter((f) => f.team === "ALLY");
rebuild.ownAssetIds = [];
const rebuildPlan = planEnemy(rebuild, {}),
  investment = planInvestment(rebuild, rebuildPlan);
assert.equal(investment.mode, "draft");
assert.equal(investment.purchases.length, 4);
console.log("PASS 무병력 신규 함대 재건 후보");
