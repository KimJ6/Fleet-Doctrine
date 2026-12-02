import assert from "node:assert/strict";
import fs from "node:fs";
import * as T from "three";
import * as game from "./simulation.js";
import { ShipSpatialIndex } from "./spatial-index.js";
import {
  segmentSphere,
  segmentExpandedBox,
  findFirstCompoundContact,
  findFirstContact,
} from "./hit-resolution.js";
import { validateColliderProfile } from "./collider-profile.js";
const V = (x = 0, y = 0, z = 0) => new T.Vector3(x, y, z),
  box = [-1, -1, -1, 1, 1, 1];
const profile = (boxes) => {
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
};
const unit = profile([box]),
  ship = (
    id,
    pos = V(),
    p = unit,
    q = new T.Quaternion(),
    collisionRadius = 1.1,
  ) => ({
    id,
    position: pos,
    rotation: q,
    colliderProfile: p,
    collisionRadius,
    alive: true,
  });
const slab = (o, d, b = box, r = 0, limit = 1) =>
  segmentExpandedBox(
    o.x,
    o.y,
    o.z,
    d.x,
    d.y,
    d.z,
    1 / d.x,
    1 / d.y,
    1 / d.z,
    b,
    r,
    limit,
  );
const shot = (start, end, r = 0) => ({
  position: start,
  radius: r,
  ownerShipId: "owner",
  direction: end.clone().sub(start).normalize(),
  range: start.distanceTo(end),
});
const idx = (ships) =>
  new ShipSpatialIndex(ships, undefined, 8, 1.1, (s) =>
    Math.max(s.collisionRadius, s.colliderProfile.hitBroadRadius),
  );
const find = (ships, start, end, r = 0, algorithm = "A1", options = {}) =>
  findFirstCompoundContact(
    idx(ships),
    shot(start, end, r),
    end,
    algorithm,
    {},
    options,
  );
const near = (x, y, epsilon = 1e-9) =>
  assert.ok(Math.abs(x - y) <= epsilon, `${x} != ${y}`);
// Independent full scan: Three quaternion transformation and independently written slab loop.
function oracle(ships, start, end, r = 0) {
  let hits = [];
  for (const s of ships) {
    if (!s.alive || s.id === "owner") continue;
    const inverse = s.rotation.clone().invert(),
      o = start.clone().sub(s.position).applyQuaternion(inverse),
      v = end.clone().sub(start).applyQuaternion(inverse);
    let best = Infinity;
    for (const b of s.colliderProfile.boxes) {
      let low = 0,
        high = 1;
      for (let a = 0; a < 3; a++) {
        const p = o.getComponent(a),
          delta = v.getComponent(a),
          mn = b[a] - r,
          mx = b[a + 3] + r;
        if (delta === 0) {
          if (p < mn || p > mx) {
            low = Infinity;
            break;
          }
        } else {
          const t1 = (mn - p) / delta,
            t2 = (mx - p) / delta;
          low = Math.max(low, Math.min(t1, t2));
          high = Math.min(high, Math.max(t1, t2));
          if (low > high) {
            low = Infinity;
            break;
          }
        }
      }
      best = Math.min(best, low);
    }
    if (Number.isFinite(best)) hits.push({ ship: s, fraction: best });
  }
  if (!hits.length) return null;
  const min = Math.min(...hits.map((h) => h.fraction));
  return hits
    .filter((h) => h.fraction <= min + 1e-9)
    .sort((a, b) => a.ship.id.localeCompare(b.ship.id))[0];
}
const equal = (a, b) => {
  assert.equal(a?.ship.id, b?.ship.id);
  if (a) near(a.fraction, b.fraction, 1e-9);
};
near(slab(V(-2, 0, 0), V(4, 0, 0)), 0.25);
console.log("PASS G01");
assert.equal(find([ship("a")], V(-2, 1.5, 0), V(2, 1.5, 0)), null);
console.log("PASS G02");
assert.equal(slab(V(-2, 0, 0), V(0.5, 0, 0)), null);
console.log("PASS G03");
assert.equal(slab(V(-2, 1.1, 0), V(4, 0, 0)), null);
near(slab(V(-2, 1, 0), V(4, -1e-300, 0)), 0.25);
console.log("PASS G04");
assert.equal(slab(V(), V(1, 0, 0)), 0);
assert.equal(slab(V(-1, 0, 0), V(-1, 0, 0)), 0);
near(slab(V(-2, 0, 0), V(1, 0, 0)), 1);
console.log("PASS G05");
assert.equal(slab(V(-2, 1.1, 1.1), V(4, 0, 0)), null);
near(slab(V(-2, 1.1, 1.1), V(4, 0, 0), box, 0.2), 0.2);
console.log("PASS G06");
const overlap = profile([box, [-0.5, -0.5, -0.5, 1.2, 1.2, 1.2]]);
near(find([ship("a", V(), overlap)], V(-2, 0, 0), V(2, 0, 0)).fraction, 0.25);
near(
  find(
    [ship("a", V(), profile([...overlap.boxes].reverse()))],
    V(-2, 0, 0),
    V(2, 0, 0),
  ).fraction,
  0.25,
);
console.log("PASS G07");
for (const q of [
  new T.Quaternion().setFromEuler(new T.Euler(0.7, 0.8, -0.5)),
  new T.Quaternion().setFromEuler(new T.Euler(0, Math.PI / 2, 0)),
  new T.Quaternion().setFromEuler(new T.Euler(0.8, 0, 0)),
  new T.Quaternion().setFromEuler(new T.Euler(0, 0, 0.8)),
]) {
  const s = ship("a", V(3, 2, -5), unit, q),
    a = V(-2, 0, 0).applyQuaternion(q).add(s.position),
    b = V(2, 0, 0).applyQuaternion(q).add(s.position);
  near(find([s], a, b).fraction, 0.25);
}
console.log("PASS G08 G09");
near(slab(V(-3, 0, 0), V(4, 0, 0)), 0.5);
const tiny = ship("tiny", V(), unit);
near(
  find([tiny], V(-1 - 2e-13, 0, 0), V(-1 + 2e-13, 0, 0)).fraction,
  0.5,
  5e-4,
);
console.log("PASS G10");
const corner = V(1.1, 1.1, 1.1),
  q = new T.Quaternion().setFromEuler(new T.Euler(0.3, 0.6, 0.9)),
  cw = corner.clone().applyQuaternion(q),
  cornerShot = shot(cw, cw.clone().add(V(1e-8, 0, 0)), 0.1);
assert.ok(corner.length() > unit.hitBroadRadius + 0.1);
assert.equal(
  segmentSphere(
    cw,
    cw.clone().add(V(1e-8, 0, 0)),
    V(),
    unit.hitBroadRadius + 0.1,
  ),
  null,
);
assert.ok(
  findFirstCompoundContact(
    idx([ship("a", V(), unit, q)]),
    cornerShot,
    cw.clone().add(V(1e-8, 0, 0)),
    "A1",
    {},
  ),
);
console.log("PASS B01");
for (const x of [-16, -8, 0, 8]) {
  const s = ship("a", V(x, -8, -8));
  for (const mode of ["A0", "A1", "D"])
    assert.ok(find([s], V(x - 3, -8, -8), V(x + 3, -8, -8), 0, mode));
}
console.log("PASS B02");
const huge = ship("a", V(), profile([[-12, -1, -1, 12, 1, 1]]));
assert.equal(
  idx([huge]).segmentUnsorted(V(-20, 0, 0), V(20, 0, 0), 0).length,
  1,
);
console.log("PASS B03");
let seed = 0x1299beef;
const random = () =>
  (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32;
let samples = 0,
  hitCandidates = 0;
for (let n = 0; n < 1000; n++) {
  const ships = Array.from({ length: 12 }, (_, i) => {
      const p = V(
          (random() - 0.5) * 30,
          (random() - 0.5) * 30,
          (random() - 0.5) * 30,
        ),
        q = new T.Quaternion().setFromEuler(
          new T.Euler(random() * 6, random() * 6, random() * 6),
        ),
        boxes = Array.from({ length: 1 + Math.floor(random() * 5) }, () => {
          const x = (random() - 0.5) * 2,
            y = (random() - 0.5) * 2,
            z = (random() - 0.5) * 2;
          return [x - 0.2, y - 0.3, z - 0.4, x + 0.2, y + 0.3, z + 0.4];
        });
      return ship(
        "S" + String(i).padStart(2, "0"),
        p,
        profile(boxes),
        q,
        0.2 + random() * 3,
      );
    }),
    a = V((random() - 0.5) * 30, (random() - 0.5) * 30, (random() - 0.5) * 30),
    b =
      n % 2 === 0
        ? ships[n % ships.length].position.clone()
        : V(
            (random() - 0.5) * 30,
            (random() - 0.5) * 30,
            (random() - 0.5) * 30,
          ),
    r = random() * 0.5,
    expected = oracle(ships, a, b, r),
    index = idx(ships),
    query = Math.sqrt(3) * r + 1e-6 * Math.max(1, r),
    sets = [
      index.segment(a, b, query),
      index.segmentUnsorted(a, b, query),
      index.segmentDDA(a, b, query),
    ].map((found) => new Set(found.map((s) => s.id)));
  for (const target of ships) {
    if (!oracle([target], a, b, r)) continue;
    hitCandidates++;
    for (const set of sets)
      assert(set.has(target.id), "spatial candidate omitted: " + target.id);
    assert.notEqual(
      segmentSphere(
        a,
        b,
        target.position,
        target.colliderProfile.hitBroadRadius + query,
      ),
      null,
      "sphere omitted a true box hit",
    );
  }
  for (const mode of ["A0", "A1", "D"])
    for (const prune of [true, false]) {
      equal(find(ships, a, b, r, mode, { prune }), expected);
      samples++;
    }
}
console.log(
  "PASS B04 B06",
  samples,
  "comparisons and",
  hitCandidates,
  "individual hit candidates; seed=0x1299beef",
);
const small = profile([[-0.1, -0.1, -0.1, 0.1, 0.1, 0.1]]),
  first = ship(
    "z",
    V(4, 0, 0),
    profile([
      [0.8, -0.1, -0.1, 1.2, 0.1, 0.1],
      [-0.1, 2.9, -0.1, 0.1, 3.1, 0.1],
    ]),
  ),
  second = ship("a", V(3, 0, 0), small);
assert.ok(
  segmentSphere(
    V(),
    V(10, 0, 0),
    first.position,
    first.colliderProfile.hitBroadRadius,
  ) <
    segmentSphere(
      V(),
      V(10, 0, 0),
      second.position,
      second.colliderProfile.hitBroadRadius,
    ),
);
assert.equal(find([first, second], V(), V(10, 0, 0)).ship.id, "a");
console.log("PASS B05");
const tie = [
  ship("z", V(4, 0, 0), small),
  ship("a", V(4 + 0.75e-8, 0, 0), small),
  ship("0", V(4 + 1.5e-8, 0, 0), small),
];
for (const list of [tie, [...tie].reverse()])
  assert.equal(find(list, V(), V(10, 0, 0)).ship.id, "a");
console.log("PASS B07");
for (const r of [0.1, 4]) {
  const s = ship("b", V(4, 0, 0), unit, new T.Quaternion(), r);
  equal(find([s], V(), V(10, 0, 0)), oracle([s], V(), V(10, 0, 0)));
  assert.ok(new ShipSpatialIndex([s]).near(V(4, 0, 0), 0).includes(s));
}
const wide = ship(
  "wide",
  V(3, 4, 4),
  profile([[-10, -1, -1, 10, 1, 1]]),
  new T.Quaternion(),
  0.1,
);
assert.equal(new ShipSpatialIndex([wide]).cells.has("1,0,0"), false);
assert.equal(idx([wide]).cells.has("1,0,0"), true);
console.log("PASS B08");
const raw = JSON.parse(
    fs.readFileSync(
      new URL("../data/colliders/ship-colliders.json", import.meta.url),
    ),
  ).profiles.LC01,
  valid = validateColliderProfile(raw, "LC01", raw.assetHash);
assert.equal(valid.boxes.length, 3);
assert(Object.isFrozen(valid.boxes));
assert.throws(() => validateColliderProfile(raw, "LC01", "wrong"));
assert.throws(() =>
  validateColliderProfile(
    { ...raw, coordinateVersion: "wrong" },
    "LC01",
    raw.assetHash,
  ),
);
assert.throws(() =>
  validateColliderProfile(
    { ...raw, hitBroadRadius: 0.01 },
    "LC01",
    raw.assetHash,
  ),
);
console.log("PASS C08");
for (const rotation of [
  new T.Quaternion(),
  new T.Quaternion().setFromEuler(new T.Euler(0.4, 0.8, -0.3)),
])
  for (const [a, b] of [
    [V(0, 0, -3), V(0, 0, 3)],
    [V(-3, 0, 0), V(3, 0, 0)],
    [V(0, -3, 0), V(0, 3, 0)],
    [V(-3, -3, -3), V(3, 3, 3)],
  ]) {
    const s = ship("LC01", V(), valid, rotation),
      expected = oracle([s], a, b);
    assert.ok(expected, "LC01 representative ray must intersect");
    equal(find([s], a, b), expected);
  }
assert.ok(
  fs.existsSync(
    new URL("../data/colliders/LC01-hull-review.png", import.meta.url),
  ),
);
console.log(
  "PASS C09 actual profile representative rays and saved visual review",
);
const attack = (owner, target, extra = {}) => ({
  ownerShipId: owner.id,
  muzzleId: "M",
  team: owner.team,
  position: owner.position.clone(),
  direction: target.position.clone().sub(owner.position).normalize(),
  range: 20,
  radius: 0,
  damage: 10,
  weapon: { id: owner.id + "-gun", cooldown: 0 },
  ...extra,
});
function combat(ships, shots, compoundObservation) {
  const state = {
    compoundObservation,
    fleets: [
      { id: "A", team: "ALLY", ships: ships.filter((x) => x.team === "ALLY") },
      {
        id: "E",
        team: "ENEMY",
        ships: ships.filter((x) => x.team === "ENEMY"),
      },
    ],
    reserves: [],
    scores: { ALLY: 0, ENEMY: 0 },
    scoreTicks: 0,
    time: 0,
    shotEffects: [],
    attackEvents: [],
    nextAttackId: 1,
    combat: () => shots,
  };
  game.combatTick(state, ships, 1 / 60);
  return state;
}
const actor = (id, x, y, team) =>
  Object.assign(
    ship(
      id,
      V(x, y, 0),
      profile([[-0.2, -0.2, -0.2, 0.2, 0.2, 0.2]]),
      new T.Quaternion(),
      1.1,
    ),
    { team, fleetId: team === "ALLY" ? "A" : "E", hp: 100, shield: 0 },
  );
{
  const a = actor("a", 0, 0, "ALLY"),
    f = actor("f", 3, 0.9, "ALLY"),
    e = actor("e", 6, 0, "ENEMY"),
    s = attack(a, e),
    end = s.position.clone().addScaledVector(s.direction, s.range),
    old = findFirstContact(new ShipSpatialIndex([a, f, e]), s, end, "A1", {}),
    result = combat([a, f, e], [s]);
  assert.equal(old.ship.id, "f");
  assert.equal(e.hp, 90);
  assert.equal(result.attackEvents[0].receiverShipId, "e");
  console.log("PASS C01");
}
{
  const a = actor("a", 0, 0, "ALLY"),
    f = actor("f", 3, 0, "ALLY"),
    e = actor("e", 6, 0, "ENEMY"),
    s = attack(a, e),
    result = combat([a, f, e], [s], { blocks: 0, noHits: 0 });
  assert.equal(s.weapon.blockReason, "FRIENDLY_BLOCK");
  assert.equal(s.weapon.cooldown, 0);
  assert.equal(result.attackEvents.length, 0);
  assert.equal(e.hp, 100);
  assert.equal(result.compoundObservation.blocks, 1);
  assert.equal(result.compoundObservation.noHits, 0);
  console.log("PASS C02");
}
{
  const a = actor("a", 0, 0, "ALLY"),
    e = actor("e", 6, 0, "ENEMY"),
    s = attack(a, e, { direction: V(0, 1, 0) }),
    result = combat([a, e], [s], { blocks: 0, noHits: 0 });
  assert.equal(result.compoundObservation.noHits, 1);
  assert.equal(result.compoundObservation.blocks, 0);
  assert.equal(s.weapon.blockReason, "NO_HIT");
}
{
  const a = actor("a", 0, 0, "ALLY"),
    e = actor("e", 6, 0, "ENEMY"),
    s = attack(a, e, { validate: () => false });
  const result = combat([a, e], [s]);
  assert.equal(result.attackEvents.length, 0);
  assert.equal(e.hp, 100);
  console.log("PASS C03");
}
{
  const a = actor("a", 0, 0, "ALLY"),
    e = actor("e", 6, 0, "ENEMY");
  a.hp = e.hp = 10;
  e.colliderProfile = profile([
    [-0.2, -0.2, -0.2, 0.2, 0.2, 0.2],
    [-0.1, -0.1, -0.1, 0.3, 0.3, 0.3],
  ]);
  const result = combat([a, e], [attack(a, e), attack(e, a)]);
  assert.equal(a.hp, 0);
  assert.equal(e.hp, 0);
  assert.equal(result.attackEvents.length, 2);
  console.log("PASS C04");
}
{
  const a = actor("a", 0, 0, "ALLY"),
    e = actor("e", 6, 0, "ENEMY");
  e.shield = 7;
  combat([a, e], [attack(a, e)]);
  assert.equal(e.shield, 0);
  assert.equal(e.hp, 97);
  console.log("PASS C05");
}
{
  const a = actor("a", 0, 0, "ALLY"),
    e = actor("e", 6, 0, "ENEMY"),
    s = attack(a, e, { isRayPulse: true });
  let resolved = null;
  s.onResolved = (p) => (resolved = p);
  let state = combat([a, e], [s]);
  assert.equal(s.weapon.cooldown, 0);
  assert.equal(state.shotEffects.length, 0);
  assert.ok(resolved);
  const bolt = attack(a, e, { visualType: "BOLT01" }),
    after = combat([a, e], [bolt]);
  assert.equal(bolt.weapon.cooldown, 2);
  assert.equal(after.shotEffects.length, 0);
  assert.equal(after.fxRequests.length, 1);
  console.log("PASS C06");
}
{
  const p = validateColliderProfile(raw, "LC01", raw.assetHash),
    a = ship("a", V(), p),
    b = ship("b", V(5, 0, 0), p);
  assert.equal(a.colliderProfile, b.colliderProfile);
  b.alive = false;
  assert.equal(find([b], V(), V(10, 0, 0)), null);
  const restarted = ship("new", V(5, 0, 0), p);
  assert.equal(find([b, restarted], V(), V(10, 0, 0)).ship.id, "new");
  assert.equal(restarted.colliderProfile, a.colliderProfile);
  assert.throws(
    () =>
      combat(
        [Object.assign(ship("bad", V(), null), { team: "ALLY", fleetId: "A" })],
        [],
      ),
    /프로필/,
  );
  console.log("PASS C07");
}
console.log(
  "PASS C10 movement-radius default index; full regression reported separately",
);
{
  const allocations = game.allocateVisualDamage(
    [{ damage: 20 }, { damage: 20 }, { damage: 20 }],
    30,
    30,
    true,
  );
  assert.deepEqual(
    allocations.map((x) => [x.shieldAbsorbed, x.hpDamage, x.shieldBroken]),
    [
      [20, 0, false],
      [10, 10, true],
      [0, 20, false],
    ],
  );
  assert.equal(
    game.allocateVisualDamage([{ damage: 20 }], 20, 0, false)[0].shieldBroken,
    false,
  );
  const a = actor("visual-source", 0, 0, "ALLY"),
    e = actor("visual-target", 6, 0, "ENEMY");
  e.shield = 30;
  e.hp = 25;
  const events = [],
    state = {
      fleets: [
        { id: "A", team: "ALLY", ships: [a] },
        { id: "E", team: "ENEMY", ships: [e] },
      ],
      reserves: [],
      scores: { ALLY: 0, ENEMY: 0 },
      scoreTicks: 0,
      time: 0,
      shotEffects: [],
      attackEvents: [],
      nextAttackId: 1,
      combat: () => [
        attack(a, e, { damage: 20 }),
        attack(a, e, { damage: 20 }),
        attack(a, e, { damage: 20 }),
      ],
      onCombatVisual: (event) => events.push(event),
    };
  game.combatTick(state, [a, e], 1 / 60);
  assert.equal(e.hp, 0);
  assert.equal(e.shield, 0);
  assert.equal(events.length, 1);
  assert.equal(events[0].destroyedThisTick, true);
  assert.deepEqual(
    events[0].attacks.map((x) => [x.shieldAbsorbed, x.hpDamage]),
    [
      [20, 0],
      [10, 10],
      [0, 15],
    ],
  );
  assert.deepEqual(
    events[0].attacks.map((x) => x.attack.id),
    [1, 2, 3],
  );
  console.log("PASS visual damage allocation and post-aggregate event");
}
