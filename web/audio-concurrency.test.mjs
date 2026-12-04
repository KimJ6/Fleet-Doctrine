import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { AudioDirector } from "./audio-director.js";
import { clusterCandidates } from "./audio-concurrency.js";
import { AUDIO_REFERENCE_RMS } from "./audio-reference-levels.js";

function setup(budget = 64) {
  const param = () => ({
    value: 0,
    setTargetAtTime(v) {
      this.value = v;
    },
    setValueAtTime(v) {
      this.value = v;
    },
    linearRampToValueAtTime(v) {
      this.value = v;
    },
    cancelScheduledValues() {},
  });
  const a = new AudioDirector(budget);
  a.context = {
    state: "running",
    currentTime: 0,
    createGain: () => ({ gain: param(), connect() {}, disconnect() {} }),
    createStereoPanner: () => ({ pan: param(), connect() {}, disconnect() {} }),
    createBufferSource: () => ({
      playbackRate: param(),
      connect() {},
      disconnect() {},
      start() {},
      stop() {},
    }),
  };
  a.ready = true;
  a.master = {};
  a.buses = {};
  for (const role of [
    "bolt_01",
    "bolt_04",
    "hull_hit_01",
    "explosion_destroyer",
    "fleet_alert",
    "engine_core_single",
    "engine_thrust_single",
    "engine_boost_single",
    "ray_loop",
  ]) {
    a.roles[role] = { gain: 1 };
    a.buffers[role] = { duration: 4 };
  }
  return a;
}

test("installed hit gains follow the bolt reference hierarchy", () => {
  const m = JSON.parse(
    readFileSync(
      new URL("../assets/sounds/generated/manifest.json", import.meta.url),
    ),
  );
  for (let i = 1; i <= 4; i++) {
    const id = "0" + i,
      bolt = AUDIO_REFERENCE_RMS["bolt_" + id] * m["bolt_" + id].gain;
    for (const [role, expected] of [
      ["hull_hit_", -9],
      ["shield_hit_", -14],
    ]) {
      const hit = AUDIO_REFERENCE_RMS[role + id] * m[role + id].gain;
      assert.ok(Math.abs(20 * Math.log10(hit / bolt) - expected) < 0.001);
    }
  }
});

test("debug and normal playback agree for weak loops and represented members", () => {
  for (const debug of [false, true]) {
    const a = setup();
    a.debug = debug;
    const weak = a.play(
      "engine_core_single",
      0,
      0,
      0,
      true,
      0.001,
      true,
      "weak",
    );
    assert.ok(weak);
    const represented = a.play(
      "hull_hit_01",
      1000,
      0,
      0,
      true,
      1,
      false,
      null,
      1,
      0,
      [
        { x: 1000, y: 0, z: 0, strength: 1 },
        { x: 0, y: 0, z: 0, strength: 1 },
      ],
    );
    assert.ok(represented);
  }
});

test("saturated queue uses the same spatial ranking in both modes", () => {
  const retained = [];
  for (const debug of [false, true]) {
    const a = setup();
    a.debug = debug;
    for (let i = 0; i < 512; i++)
      a.enqueue("bolt_01", { x: i % 2 ? 0 : 1000, y: 0, z: 0 }, 48, i);
    a.enqueue("bolt_01", { x: 0, y: 0, z: 0 }, 48, 1000);
    retained.push(a.queue.map((q) => q.group));
  }
  assert.deepEqual(retained[0], retained[1]);
  assert.ok(retained[0].includes(1000));
});

test("independent legacy options update active hit gain and engine state", () => {
  const a = setup();
  a.roles.hull_hit_01.gain = 0.1602;
  const hit = a.play("hull_hit_01", 0, 0, 0);
  assert.equal(hit.gain.gain.value, 0.1602 * 0.8);
  const ship = { id: "1", shipType: "LC", position: { x: 0, y: 0, z: 0 } };
  a.engine(ship, 1, 1, 1, 1);
  a.reconcileLoops({ time: 1 });
  assert.ok(
    Math.abs(a.engines.get("engine:1").volume - 0.9 * 0.92 * 0.65) < 1e-9,
  );
  a.setOptions({ legacyHitGain: true, legacyEngineGain: true });
  a.context.currentTime = 0.2;
  a.updateSpatial(0.2);
  a.reconcileLoops({ time: 1 });
  assert.equal(hit.gain.gain.value, 0.31368 * 0.8);
  assert.ok(
    Math.abs(a.engines.get("engine:1").volume - 0.45 * 0.92 * 0.35) < 1e-9,
  );
  a.resetOptions();
  assert.equal(a.options.legacyHitGain, false);
  assert.equal(a.options.legacyEngineGain, false);
  assert.equal(a.options.legacyEngineSpatial, false);
});

test("engine stages remain intact if a new layer fails", () => {
  const a = setup(),
    ship = { id: "1", shipType: "D", position: { x: 0, y: 0, z: 0 } };
  a.engine(ship, 1, 1, 1, 1);
  a.reconcileLoops({ time: 1 });
  const core = [...a.voices].find((v) => v.role === "engine_core_single"),
    before = core.strength;
  a.engine(ship, 1, 2, 1, 1);
  const play = a.play.bind(a);
  a.play = (role, ...args) =>
    role === "engine_boost_single" ? null : play(role, ...args);
  a.reconcileLoops({ time: 1 });
  assert.equal(core.strength, before);
  assert.equal(core.fadingOut, false);
  assert.equal(a.loopGroups.size, 1);
});

test("engine stages allocate full mixtures and retain ship-size hierarchy", () => {
  for (const [stage, weights] of [
    [1, [0.55, 0.2, 0]],
    [2, [0.75, 0.65, 0.15]],
    [3, [1, 1, 0.75]],
  ]) {
    const a = setup(),
      ship = { id: "1", shipType: "D", position: { x: 0, y: 0, z: 0 } };
    a.engine(ship, 1, stage, 1, 1);
    a.reconcileLoops({ time: 1 });
    const roles = [
      "engine_core_single",
      "engine_thrust_single",
      "engine_boost_single",
    ];
    for (let i = 0; i < roles.length; i++) {
      const v = [...a.voices].find((item) => item.role === roles[i]);
      if (weights[i])
        assert.ok(Math.abs(v.strength - weights[i] * 0.9 * 0.92) < 1e-9);
      else assert.equal(v, undefined);
    }
  }
  const m = JSON.parse(
    readFileSync(
      new URL("../assets/sounds/generated/manifest.json", import.meta.url),
    ),
  );
  for (const weights of [
    [0.55, 0.2, 0],
    [0.75, 0.65, 0.15],
    [1, 1, 0.75],
  ]) {
    const energy = (density) =>
      ["core", "thrust", "boost"].reduce((sum, name, i) => {
        const role = "engine_" + name + "_" + density;
        return (
          sum + (AUDIO_REFERENCE_RMS[role] * m[role].gain * weights[i]) ** 2
        );
      }, 0);
    assert.ok(energy("single") * 0.92 ** 2 > energy("dense") * 0.65 ** 2);
  }
});

test("distinct same-time attacks are direct; exact id is deduplicated", () => {
  const a = setup();
  a.enqueue("bolt_01", { x: 0, y: 0, z: 0 }, 37, 101, 0, 1);
  a.enqueue("bolt_01", { x: 0, y: 0, z: 0 }, 37, 102, 0, 1);
  a.enqueue("bolt_01", { x: 0, y: 0, z: 0 }, 37, 101, 0, 1);
  a.flushQueue();
  assert.equal(a.voices.size, 2);
  assert.equal(a.stats.duplicates, 1);
  assert.equal(a.stats.direct, 2);
  assert.equal(a.stats.representativeVoices, 0);
});

test("loop replacement requires 200ms of sustained advantage", () => {
  const a = setup();
  a.budget = { limit: 8, fade: 1, critical: 1 };
  for (let i = 0; i < 5; i++)
    a.rays.set("ray:" + i, { x: 58 + i * 5, y: 0, z: 0 });
  a.reconcileLoops({ time: 1 });
  assert.equal(a.loopGroups.size, 5);
  a.rays.set("ray:new", { x: 0, y: 0, z: 0 });
  a.context.currentTime = 0.31;
  a.reconcileLoops({ time: 1 });
  a.context.currentTime = 0.42;
  a.reconcileLoops({ time: 1 });
  assert.equal(a.stats.replacements, 0);
  a.context.currentTime = 0.52;
  a.reconcileLoops({ time: 1 });
  assert.equal(a.stats.replacements, 1);
  assert.ok([...a.voices].some((v) => v.fadingOut));
  assert.ok(a.voices.size <= 8);
});

test("interrupted advantage resets the loop competition timer", () => {
  const a = setup();
  a.budget = { limit: 8, fade: 1, critical: 1 };
  for (let i = 0; i < 5; i++)
    a.rays.set("ray:" + i, { x: 58 + i * 5, y: 0, z: 0 });
  a.reconcileLoops({ time: 1 });
  a.rays.set("ray:new", { x: 0, y: 0, z: 0 });
  a.context.currentTime = 0.31;
  a.reconcileLoops({ time: 1 });
  a.rays.get("ray:new").x = 1000;
  a.context.currentTime = 0.42;
  a.reconcileLoops({ time: 1 });
  a.rays.get("ray:new").x = 0;
  a.context.currentTime = 0.52;
  a.reconcileLoops({ time: 1 });
  a.context.currentTime = 0.71;
  a.reconcileLoops({ time: 1 });
  assert.equal(a.stats.replacements, 0);
  a.context.currentTime = 0.73;
  a.reconcileLoops({ time: 1 });
  assert.equal(a.stats.replacements, 1);
});

test("split members wait for old energy before being assigned again", () => {
  const a = setup();
  for (let i = 0; i < 40; i++)
    a.engine(
      { id: String(i), shipType: "D", position: { x: 0, y: 0, z: 0 } },
      1,
      3,
      1,
      1,
    );
  a.reconcileLoops({ time: 1 });
  a.engines.get("engine:1").x = 12;
  a.context.currentTime = 0.4;
  a.reconcileLoops({ time: 1 });
  assert.ok(a.loopBlocked.has("engine:1"));
  for (const role of [
    "engine_core_single",
    "engine_thrust_single",
    "engine_boost_single",
  ]) {
    let owners = 0;
    for (const v of a.voices)
      if (v.role === role && !v.fadingOut && v.logicalIds.includes("engine:1"))
        owners++;
    assert.ok(owners <= 1);
  }
});

test("merging loops waits for the fading source before sharing its member", () => {
  const a = setup();
  a.rays.set("ray:a", { x: 0, y: 0, z: 0 });
  a.rays.set("ray:b", { x: 10, y: 0, z: 0 });
  a.reconcileLoops({ time: 1 });
  assert.equal(a.loopGroups.size, 2);
  a.budget = { limit: 4, fade: 1, critical: 1 };
  a.rays.get("ray:b").x = 1;
  a.context.currentTime = 0.4;
  a.reconcileLoops({ time: 1 });
  const fading = [...a.voices].find((v) => v.fadingOut);
  assert.ok(fading);
  assert.equal([...a.loopGroups.values()][0].members.length, 1);
  fading.source.onended();
  a.context.currentTime = 0.6;
  a.reconcileLoops({ time: 1 });
  assert.equal(a.loopGroups.size, 1);
  assert.equal([...a.loopGroups.values()][0].members.length, 2);
  assert.equal(a.voices.size, 1);
});

test("queue saturation admits a separate battlefront and records loss", () => {
  const a = setup();
  for (let i = 0; i < 512; i++)
    a.enqueue("bolt_01", { x: 0, y: 0, z: 0 }, 37, i);
  a.enqueue("bolt_01", { x: 20, y: 0, z: 0 }, 37, 600);
  assert.equal(a.count, 512);
  assert.ok(a.queue.some((q) => q.group === 600));
  assert.equal(a.stats.queueFull, 1);
  assert.ok(a.stats.queueEnergyDropped > 0);
});

test("cluster retains sources when its first member leaves", () => {
  const a = setup();
  for (let i = 0; i < 40; i++)
    a.engine(
      { id: String(i), shipType: "D", position: { x: 0, y: 0, z: 0 } },
      1,
      3,
      1,
      1,
    );
  a.reconcileLoops({ time: 1 });
  const old = [...a.loopGroups.values()].find((g) =>
    g.members.some((m) => m.id === "engine:1"),
  );
  const keys = [...old.keys],
    sources = keys.map((key) => a.loops.get(key).source);
  a.engines.delete("engine:0");
  a.engine(
    { id: "new", shipType: "D", position: { x: 0, y: 0, z: 0 } },
    1,
    3,
    1,
    1,
  );
  a.context.currentTime = 0.4;
  a.reconcileLoops({ time: 1 });
  assert.deepEqual(
    keys.map((key) => a.loops.get(key).source),
    sources,
  );
  const ids = new Set();
  for (const group of a.loopGroups.values())
    for (const member of group.members) {
      assert.equal(ids.has(member.id), false);
      ids.add(member.id);
    }
});

test("nearby same-role events combine only under pressure with RMS energy", () => {
  const a = setup();
  for (let i = 0; i < 80; i++)
    a.enqueue("bolt_01", { x: 0, y: 0, z: 0 }, 37, i, 0, 1);
  a.flushQueue();
  assert.equal(a.stats.representedInput, 80);
  assert.equal(a.voices.size, 20);
  const v = [...a.voices][0];
  assert.equal(v.members.length, 4);
  assert.ok(Math.abs(v.gain.gain.value - 1.8) < 1e-9);
});

test("cluster preserves role, direction, location and event time", () => {
  const q = (role, x, time, pan = 0) => ({
    role,
    x,
    y: 0,
    z: 0,
    eventTime: time,
    pan,
    offset: 0,
  });
  const groups = clusterCandidates(
    [
      q("bolt_01", 0, 0),
      q("bolt_01", 1, 0.01),
      q("bolt_04", 0, 0),
      q("bolt_01", 10, 0),
      q("bolt_01", 0, 0.1),
      q("bolt_01", 0, 0, 0.5),
    ],
    3,
  );
  assert.deepEqual(
    groups.map((g) => g.length),
    [2, 1, 1, 1, 1],
  );
});

test("profiles enforce physical cap including fading voices and reserve alarm", () => {
  for (const budget of [64, 96, 128]) {
    const a = setup(budget);
    for (let i = 0; i < budget * 2; i++) a.play("bolt_01", 0, 0, 0);
    assert.ok(a.voices.size <= budget);
    assert.ok(a.play("fleet_alert", 0, 0, 0, false));
    assert.ok(a.voices.size <= budget);
    a.context.currentTime = 1;
    for (let i = 0; i < 20; i++) a.play("explosion_destroyer", 0, 0, 0);
    assert.ok(a.voices.size <= budget);
  }
});

test("engine pressure represents compatible ships with all stage layers", () => {
  const a = setup();
  for (let i = 0; i < 40; i++)
    a.engine(
      { id: String(i), shipType: "D", position: { x: 0, y: 0, z: 0 } },
      1,
      3,
      1,
      1,
    );
  a.reconcileLoops({ time: 1 });
  assert.equal(a.engines.size, 40);
  assert.equal(a.voices.size, 30);
  assert.ok([...a.voices].every((v) => v.members.length === 4));
  assert.equal(
    [...a.voices].filter((v) => v.role.startsWith("engine_core_")).length,
    10,
  );
  assert.equal(
    [...a.voices].filter((v) => v.role.startsWith("engine_thrust_")).length,
    10,
  );
  assert.equal(
    [...a.voices].filter((v) => v.role.startsWith("engine_boost_")).length,
    10,
  );
  a.reconcileLoops({ time: 1.1 });
  assert.equal(a.voices.size, 30);
});

test("representative sounds can be disabled without removing physical limits", () => {
  const a = setup();
  a.setOptions({ oneshotRepresent: false, loopRepresent: false });
  for (let i = 0; i < 100; i++)
    a.enqueue("bolt_01", { x: 0, y: 0, z: 0 }, 37, i, 0, 1);
  a.flushQueue();
  assert.equal(a.stats.representativeVoices, 0);
  assert.ok(a.voices.size <= 64);
  assert.ok(a.stats.budgetDropped > 0);
  for (let i = 0; i < 80; i++)
    a.rays.set("ray:" + i, { x: i * 0.01, y: 0, z: 0 });
  a.reconcileLoops({ time: 1 });
  assert.ok([...a.loopGroups.values()].every((g) => g.members.length === 1));
  assert.ok(a.voices.size <= 64);
});

test("budget reduction fades lower-value voices and blocks allocation until within limit", () => {
  const a = setup(128);
  a.debug = true;
  const alarm = a.play("fleet_alert", 0, 0, 0, false);
  assert.ok(alarm);
  for (let i = 0; i < 100; i++) assert.ok(a.play("bolt_01", 0, 0, 0, true));
  a.context.currentTime = 1;
  a.setOptions({ budget: 64 });
  a.trimBudget();
  assert.ok([...a.voices].filter((v) => v.fadingOut).length >= 37);
  assert.equal(alarm.fadingOut, false);
  assert.equal(a.play("bolt_04", 0, 0, 0, true), null);
  assert.ok(a.diagnostics().transitioning);
  for (const voice of [...a.voices])
    if (voice.fadingOut) voice.source.onended();
  assert.ok(a.voices.size <= 64);
  assert.equal(a.diagnostics().transitioning, false);
  a.setOptions({ budget: 128 });
  assert.equal(a.budget.limit, 128);
});

test("inspection gain is shared by admission, direct playback and represented energy", () => {
  const a = setup();
  a.debug = true;
  a.setOptions({ distance: false, zoom: false, pan: false });
  for (let i = 0; i < 80; i++)
    a.enqueue("bolt_01", { x: 1000, y: 0, z: 0 }, 37, i, 0, 1);
  a.flushQueue();
  assert.ok(a.stats.representativeVoices > 0);
  const voice = [...a.voices].find((v) => v.members?.length > 1);
  assert.ok(voice);
  assert.ok(
    Math.abs(voice.gain.gain.value - Math.sqrt(voice.members.length)) < 1e-12,
  );
  assert.equal(voice.panner.pan.value, 0);
  const direct = a.play("bolt_04", 1000, 0, 0, true);
  assert.ok(direct);
  assert.equal(direct.gain.gain.value, 1);
  a.setOptions({ distance: true });
  assert.equal(a.play("bolt_04", 1000, 0, 0, true), null);
});

test("switching loop representation preserves logical activity without start or end events", () => {
  const a = setup();
  for (let i = 0; i < 80; i++)
    a.rays.set("ray:" + i, { x: i * 0.001, y: 0, z: 0 });
  a.reconcileLoops({ time: 1 });
  assert.ok(
    [...a.loopGroups.values()].some((group) => group.members.length > 1),
  );
  const requests = a.stats.requested;
  a.context.currentTime = 1;
  a.setOptions({ loopRepresent: false });
  a.reconcileLoops({ time: 1 });
  for (const voice of [...a.voices])
    if (voice.fadingOut) voice.source.onended();
  a.context.currentTime = 1.2;
  a.reconcileLoops({ time: 1 });
  assert.equal(a.rays.size, 80);
  assert.equal(a.stats.requested, requests);
  assert.ok(
    [...a.loopGroups.values()].every((group) => group.members.length === 1),
  );
  assert.ok(a.voices.size <= a.budget.limit);
});
