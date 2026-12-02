import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
const balance = await import("./balance.js");
const names = ["ships", "ship_weapons", "weapon_types", "game_rules"],
  texts = {};
for (const name of names)
  texts[name] = await readFile(
    new URL("../data/balance/" + name + ".csv", import.meta.url),
    "utf8",
  );
const read = (inputs) =>
  Object.fromEntries(
    names.map((name) => [name, balance.parseBalanceCSV(inputs[name], name)]),
  );
const baseline = balance.validateBalanceTables(read(texts), 1 / 60);
assert.equal(
  baseline.ship.max_hp,
  Number(read(texts).ships.find((x) => x.ship_id === "LC01").max_hp),
);
assert.ok(baseline.mounts.size > 0);
assert.ok(baseline.maxRange > 0);
assert.equal(
  [...baseline.shipSpecs.values()].filter((s) => s.enabled).length,
  read(texts).ships.filter((s) => s.enabled.toLowerCase() === "true").length,
);
for (const spec of baseline.shipSpecs.values())
  if (spec.enabled)
    assert.ok(
      baseline.mountsByShip.get(spec.id)?.size,
      spec.id + " has weapons",
    );
assert.equal(
  baseline.ship.maneuver.max_vertical_speed,
  baseline.ship.forward_speed * 0.5,
);
assert.equal(
  baseline.ship.maneuver.brake_deceleration,
  baseline.ship.forward_speed * 2,
);
const expectBad = (name, value, pattern) =>
  assert.throws(
    () =>
      balance.validateBalanceTables(read({ ...texts, [name]: value }), 1 / 60),
    pattern,
  );
expectBad(
  "ships",
  texts.ships.replace("LC01,", "LC01X,"),
  /함선 설정 오류|참조|LC01/,
);
assert.equal(
  baseline.ship.maneuver.max_yaw_rate,
  balance.MANEUVER_CONFIG.yawRate,
);
expectBad(
  "weapon_types",
  texts.weapon_types.replace("BOLT01,", "BOLT02,"),
  /중복/,
);
expectBad(
  "game_rules",
  texts.game_rules.replace("victory_score,1000", "victory_score,-1"),
  /값 오류/,
);
const ray = texts.weapon_types.replace(
  "RAY,5,10,48,3,0.2",
  "RAY,5,10,48,3,0.21",
);
if (ray !== texts.weapon_types) expectBad("weapon_types", ray, /정수 배/);
const quoted = balance.parseBalanceCSV(
  texts.ships.replace(/(LC01,)[^,\r\n]*/, '$1"light, cruiser"'),
  "ships",
);
assert.equal(
  quoted.find((x) => x.ship_id === "LC01").display_name,
  "light, cruiser",
);
assert.throws(
  () => balance.parseBalanceCSV('ship_id,display_name\n"unclosed', "ships"),
  /따옴표/,
);
console.log(
  "PASS balance: current CSV, unique IDs, invalid rules and ray interval, quoted text, malformed quotes",
);
