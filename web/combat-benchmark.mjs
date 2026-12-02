// Reproducible calculation-only replay. Rendering, rig safety and targeting are excluded.
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { performance } from "node:perf_hooks";
import os from "node:os";
import * as T from "three";
import * as S from "./simulation.js";
import { ShipSpatialIndex } from "./spatial-index.js";
import { findFirstCompoundContact } from "./hit-resolution.js";
const arg = (name, fallback) => {
  const raw = process.argv.find((x) => x.startsWith("--" + name + "="));
  const n = raw ? Number(raw.split("=")[1]) : fallback;
  if (!Number.isSafeInteger(n) || n < 1) throw Error("invalid " + name);
  return n;
};
const warmup = arg("warmup", 300),
  ticks = arg("ticks", 1800),
  repeats = arg("repeats", 5);
const seed = 20261127,
  sha = (x) => createHash("sha256").update(x).digest("hex"),
  rng = (s) => () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 4294967296;
  };
const scenarios = [
  ["S16_AXIS_SPARSE", 16, 16, 32, false],
  ["S32_DIAGONAL_SPARSE", 32, 32, 32, true],
  ["S64_AXIS_DENSE", 64, 64, 12, false],
  ["S64_DIAGONAL_DENSE", 64, 64, 12, true],
  ["S128_DIAGONAL_DENSE", 128, 128, 12, true],
];
function data(q) {
  const [name, n, b, spread, diag] = q,
    r = rng(seed + n + (diag ? 100 : 0) + (spread === 12 ? 1000 : 0)),
    ships = [];
  for (let i = 0; i < n; i++) {
    const side = i % 2;
    ships.push({
      id: "S" + String(i).padStart(3, "0"),
      fleetId: side ? "E" : "A",
      position: new T.Vector3(
        (r() - 0.5) * spread,
        (r() - 0.5) * spread,
        (r() - 0.5) * spread + (side ? -14 : 14),
      ),
      collisionRadius: 1.1,
      alive: true,
      hp: 1e12,
      shield: 0,
    });
  }
  const shots = [];
  for (let i = 0; i < b; i++) {
    const owner = ships[i % n],
      sign = owner.fleetId === "A" ? -1 : 1,
      dir = (
        diag
          ? new T.Vector3((r() - 0.5) * 0.9, (r() - 0.5) * 0.9, sign)
          : new T.Vector3(0, 0, sign)
      ).normalize();
    shots.push({
      ownerShipId: owner.id,
      muzzleId: "M" + i,
      team: sign === -1 ? "ALLY" : "ENEMY",
      position: owner.position.clone().addScaledVector(dir, 1.2),
      direction: dir,
      range: diag ? 48 : 32,
      radius: 0.1,
      damage: 1,
      weapon: { id: "W" + i },
      isRayPulse: true,
    });
  }
  return { ships, shots };
}
function state(d, mode) {
  return {
    hitShape: "sphere",
    hitSearchAlgorithm: mode,
    fleets: [
      {
        id: "A",
        team: "ALLY",
        ships: d.ships.filter((s) => s.fleetId === "A"),
      },
      {
        id: "E",
        team: "ENEMY",
        ships: d.ships.filter((s) => s.fleetId === "E"),
      },
    ],
    reserves: [],
    scoreTicks: 0,
    combat: () => d.shots,
    shotEffects: [],
    attackEvents: [],
    nextAttackId: 1,
    time: 0,
    scores: { ALLY: 0, ENEMY: 0 },
  };
}
function result(q, mode) {
  const d = data(q),
    st = state(d, mode);
  for (const s of d.shots)
    s.onResolved = (p) => {
      s.resolved = p ? p.toArray() : null;
    };
  S.combatTick(st, d.ships, 1 / 60);
  return JSON.stringify({
    shots: d.shots.map((s) => [
      s.weapon.blockReason,
      s.weapon.cooldown,
      s.resolved,
    ]),
    ships: d.ships.map((s) => [s.id, s.hp, s.shield, s.alive]),
    events: st.attackEvents.map((e) => [
      e.ownerShipId,
      e.muzzleId,
      e.receiverShipId,
      e.impact.toArray(),
      e.damage,
    ]),
  });
}
const pct = (a, p) => [...a].sort((x, y) => x - y)[Math.ceil(p * a.length) - 1];
for (const q of scenarios) {
  const input = data(q),
    inputHash = sha(
      JSON.stringify({
        q,
        seed,
        ships: input.ships.map((s) => [
          s.id,
          s.fleetId,
          ...s.position.toArray(),
        ]),
        shots: input.shots.map((s) => [
          s.ownerShipId,
          ...s.position.toArray(),
          ...s.direction.toArray(),
          s.range,
        ]),
      }),
    );
  if (result(q, "A0") !== result(q, "A1") || result(q, "A0") !== result(q, "D"))
    throw Error("outcome mismatch " + q[0]);
  for (let rep = 1; rep <= repeats; rep++) {
    const order = rep % 2 ? ["A0", "A1"] : ["A1", "A0"];
    for (const mode of order) {
      const d = data(q),
        st = state(d, mode),
        run = () => {
          st.scoreTicks = 0;
          S.combatTick(st, d.ships, 1 / 60);
        };
      for (let i = 0; i < warmup; i++) run();
      const durations = [];
      let candidates = 0;
      for (let i = 0; i < ticks; i++) {
        const t = performance.now();
        run();
        durations.push(performance.now() - t);
        candidates += st.combatStats.rayCandidates;
      }
      console.log(
        JSON.stringify({
          scenario: q[0],
          mode,
          rep,
          seed,
          inputHash,
          warmup,
          ticks,
          p50: pct(durations, 0.5),
          p95: pct(durations, 0.95),
          p99: pct(durations, 0.99),
          candidatesPerTick: candidates / ticks,
          node: process.version,
          scope: "static combatTick; no targeting, rig safety or rendering",
        }),
      );
    }
  }
}

// Same fixed attacks compare legacy sphere+A1 and compound+A1. Search strategies
// and pruning are checked against an exhaustive compound reference first.
const actual = JSON.parse(
  await readFile(
    new URL("../data/colliders/ship-colliders.json", import.meta.url),
    "utf8",
  ),
).profiles.LC01;
function synthetic(k) {
  const boxes = [];
  for (let i = 0; i < k; i++) {
    const lo = -1.1 + (2.2 * i) / k,
      hi = -1.1 + (2.2 * (i + 1)) / k;
    boxes.push([-0.25, -0.2, lo, 0.25, 0.2, hi]);
  }
  const radius = Math.max(
    ...boxes.map((b) =>
      Math.hypot(
        Math.max(Math.abs(b[0]), Math.abs(b[3])),
        Math.max(Math.abs(b[1]), Math.abs(b[4])),
        Math.max(Math.abs(b[2]), Math.abs(b[5])),
      ),
    ),
  );
  return { boxes, hitBroadRadius: radius + 1e-6 };
}
const compoundScenarios = [
  ...scenarios.map((q, i) => ({
    q,
    profile: i === 1 ? synthetic(5) : i === 2 ? synthetic(9) : synthetic(3),
    profileName:
      i === 1 ? "synthetic-5" : i === 2 ? "synthetic-9" : "synthetic-3",
  })),
  {
    q: ["LC01_64_DIAGONAL", 64, 64, 12, true],
    profile: actual,
    profileName: "actual-LC01",
  },
];
function compoundData(scenario) {
  const input = data(scenario.q),
    rnd = rng(seed + 3197 + scenario.q[1]);
  for (const ship of input.ships) {
    ship.rotation = new T.Quaternion().setFromEuler(
      new T.Euler(
        (rnd() - 0.5) * Math.PI,
        (rnd() - 0.5) * Math.PI * 2,
        (rnd() - 0.5) * Math.PI,
      ),
    );
    ship.colliderProfile = scenario.profile;
  }
  return input;
}
for (const scenario of compoundScenarios) {
  const input = compoundData(scenario),
    index = new ShipSpatialIndex(input.ships, undefined, 8, 1.1, (s) =>
      Math.max(s.collisionRadius, s.colliderProfile.hitBroadRadius),
    );
  const inputHash = sha(
    JSON.stringify({
      scenario: scenario.q,
      seed,
      profile: scenario.profile.boxes,
      ships: input.ships.map((s) => [
        s.id,
        s.fleetId,
        ...s.position.toArray(),
        ...s.rotation.toArray(),
        s.collisionRadius,
      ]),
      shots: input.shots.map((s) => [
        s.ownerShipId,
        ...s.position.toArray(),
        ...s.direction.toArray(),
        s.range,
        s.radius,
      ]),
    }),
  );
  for (const shot of input.shots) {
    const end = shot.position
        .clone()
        .addScaledVector(shot.direction, shot.range),
      reference = findFirstCompoundContact(
        input.ships,
        shot,
        end,
        "A1",
        {},
        { reference: true },
      );
    for (const mode of ["A0", "A1", "D"])
      for (const prune of [false, true]) {
        const got = findFirstCompoundContact(
          index,
          shot,
          end,
          mode,
          {},
          { prune },
        );
        if (
          got?.ship.id !== reference?.ship.id ||
          (got && Math.abs(got.fraction - reference.fraction) > 1e-9)
        )
          throw Error(
            "compound reference mismatch " + scenario.q[0] + " " + mode,
          );
      }
  }
  for (let rep = 1; rep <= repeats; rep++)
    for (const shape of rep % 2
      ? ["sphere", "compound"]
      : ["compound", "sphere"]) {
      const input = compoundData(scenario),
        st = state(input, "A1");
      st.hitShape = shape;
      const run = () => {
        st.scoreTicks = 0;
        S.combatTick(st, input.ships, 1 / 60);
      };
      for (let i = 0; i < warmup; i++) run();
      const durations = [],
        totals = {
          rayCandidates: 0,
          sphereTests: 0,
          spherePasses: 0,
          prunedByLowerBound: 0,
          localTransforms: 0,
          boxTests: 0,
          compoundHits: 0,
          attackEvents: 0,
          friendlyBlocks: 0,
          noHits: 0,
        };
      for (let i = 0; i < ticks; i++) {
        const t = performance.now();
        run();
        durations.push(performance.now() - t);
        for (const key of Object.keys(totals))
          if (key in st.combatStats) totals[key] += st.combatStats[key] || 0;
        for (const shot of input.shots) {
          if (shot.weapon.blockReason === "FRIENDLY_BLOCK")
            totals.friendlyBlocks++;
          if (shot.weapon.blockReason === "NO_HIT") totals.noHits++;
        }
      }
      console.log(
        JSON.stringify({
          kind: "shape-comparison",
          scenario: scenario.q[0],
          profile: scenario.profileName,
          shape,
          mode: "A1",
          rep,
          seed,
          inputHash,
          warmup,
          ticks,
          shotsPerTick: input.shots.length,
          p50: pct(durations, 0.5),
          p95: pct(durations, 0.95),
          p99: pct(durations, 0.99),
          perTick: Object.fromEntries(
            Object.entries(totals).map(([k, v]) => [k, v / ticks]),
          ),
          node: process.version,
          cpu: os.cpus()[0]?.model,
          platform: os.platform() + " " + os.release(),
          scope:
            "static combatTick; rendering, targeting and rig safety excluded",
        }),
      );
    }
}
