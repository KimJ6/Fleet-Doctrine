import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { AudioDirector } from "./audio-director.js";
import { jumpVisualState } from "./hyperspace.js";
import { profileForRole, spatialAt, updateProfiles } from "./audio-spatial.js";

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
test("default and invalid audio budgets use 128; explicit profiles remain selectable", () => {
  assert.equal(new AudioDirector().budget.limit, 128);
  assert.equal(new AudioDirector(999).budget.limit, 128);
  const comparison = new AudioDirector(64);
  comparison.setOptions({ budget: 96 });
  comparison.resetOptions();
  assert.equal(comparison.budget.limit, 64);
});
function setup() {
  const made = [];
  const ctx = {
    state: "running",
    currentTime: 0,
    createGain: () => ({ gain: param(), connect() {}, disconnect() {} }),
    createStereoPanner: () => ({ pan: param(), connect() {}, disconnect() {} }),
    createBufferSource: () => {
      const s = {
        playbackRate: param(),
        connect() {},
        disconnect() {},
        start() {},
        stop() {
          this.stopped = true;
        },
      };
      made.push(s);
      return s;
    },
  };
  const a = new AudioDirector();
  a.context = ctx;
  a.ready = true;
  a.master = {};
  a.buses = { engine: {}, alert: {}, combat: {} };
  for (const role of ["engine_core_single", "fleet_alert", "ray_loop"]) {
    a.roles[role] = { gain: 0.5, priority: 100 };
    a.buffers[role] = { duration: 1 };
  }
  return { a, ctx, made };
}
test("departure impact aligns with visual movement start at each simulation speed", () => {
  for (const [speed, time] of [
    [0.5, 10.78],
    [1, 10.55],
    [2, 10.1],
  ]) {
    const { a } = setup();
    a.roles.jump_depart = { gain: 1, syncImpactSeconds: 0.46 };
    const ship = { id: "s", alive: true, position: { x: 0, y: 0, z: 0 } };
    const jump = {
      phase: "IN_TRANSIT",
      turnId: 1,
      departureStart: 10,
      departureDelays: new Map([["s", 1]]),
    };
    const state = {
      time,
      turnId: 1,
      simulationSpeed: speed,
      fleets: [{ id: "f", team: "ALLY", ships: [ship], jump }],
    };
    a.scene(state, new Map());
    assert.equal(a.count, 1);
    assert.ok(Math.abs(0.46 - a.queue[0].offset - (11 - time) / speed) < 1e-9);
    assert.equal(jumpVisualState(jump, ship, 11, 1).scale, 1);
    assert.ok(jumpVisualState(jump, ship, 11.01, 1).scale < 1);
    a.scene({ ...state, time: time + 0.1 }, new Map());
    assert.equal(a.count, 1);
  }
});
test("first departure is queued without the 15Hz scene delay", () => {
  const { a } = setup();
  a.roles.jump_depart = { gain: 1, syncImpactSeconds: 0.46 };
  a.lastScene = 10;
  const ship = { id: "s", alive: true, position: { x: 0, y: 0, z: 0 } };
  const jump = {
    phase: "IN_TRANSIT",
    turnId: 1,
    departureStart: 10,
    departureDelays: new Map([["s", 0]]),
  };
  a.scene(
    {
      time: 10.016,
      turnId: 1,
      simulationSpeed: 1,
      fleets: [{ id: "f", ships: [ship], jump }],
    },
    new Map(),
  );
  assert.equal(a.count, 1);
  assert.ok(Math.abs(a.queue[0].offset - 0.476) < 1e-9);
});
test("profiles use focus distance, zoom and camera-right pan", () => {
  updateProfiles(16);
  const o = {
    x: 0,
    y: 0,
    z: 0,
    rx: 1,
    ry: 0,
    rz: 0,
    halfHeight: 16,
    aspect: 1,
  };
  const p = profileForRole("bolt_01"),
    a = spatialAt(p, o, 24, 0, 0, {});
  assert.ok(Math.abs(a.gain - (26 / 42) * 0.9) < 1e-9);
  assert.equal(a.pan, 0.65);
  const b = spatialAt(p, { ...o, rx: 0, rz: 1 }, 24, 0, 0, {});
  assert.equal(a.gain, b.gain);
  assert.equal(b.pan, 0);
  updateProfiles(100);
  assert.equal(
    spatialAt(profileForRole("engine_core_single"), o, 0, 0, 0, {}).gain,
    0.4,
  );
});
test("engine zoom profiles support independent old and new settings", () => {
  const p = profileForRole("engine_core_single");
  const o = {
    x: 0,
    y: 0,
    z: 0,
    rx: 1,
    ry: 0,
    rz: 0,
    halfHeight: 16,
    aspect: 1,
    audioOptions: {},
  };
  for (const [h, gain] of [
    [40, 0.75],
    [100, 0.4],
    [260, 0.15],
  ]) {
    updateProfiles(h);
    assert.ok(Math.abs(spatialAt(p, o, 0, 0, 0, {}).gain - gain) < 1e-9);
  }
  o.audioOptions.legacyEngineSpatial = true;
  updateProfiles(100);
  assert.equal(spatialAt(p, o, 0, 0, 0, {}).gain, 0);
});
test("all installed spatial roles have a profile", () => {
  const manifest = JSON.parse(
    readFileSync(
      new URL("../assets/sounds/generated/manifest.json", import.meta.url),
    ),
  );
  for (const [role, config] of Object.entries(manifest))
    if (!config.ui) assert.ok(profileForRole(role), role);
});
test("loop is kept through hysteresis then faded and cannot duplicate", () => {
  const { a, ctx, made } = setup();
  updateProfiles(16);
  const v = a.play("engine_core_single", 0, 0, 0, true, 1, true, "engine");
  assert.ok(v);
  v.x = 1000;
  ctx.currentTime = 0.2;
  a.updateSpatial(0.2);
  ctx.currentTime = 0.46;
  a.updateSpatial(0.46);
  assert.equal(v.fadingOut, true);
  assert.equal(made.length, 1);
  assert.equal(a.loops.get("engine"), v);
  v.source.onended();
  assert.equal(a.loops.has("engine"), false);
});
test("alarm plays one sequence, suppresses duplicates and does not repeat", () => {
  const { a, ctx, made } = setup();
  const cam = { position: { x: 0, y: 0, z: 0 } };
  const state = {
    phase: "RUNNING",
    simulationPaused: false,
    time: 1,
    rayEffects: [],
  };
  a.enqueue("fleet_alert", null, 100);
  a.enqueue("fleet_alert", null, 100);
  assert.equal(a.count, 1);
  a.update(cam, state, null, false);
  assert.equal(made.length, 1);
  a.enqueue("fleet_alert", null, 100);
  assert.equal(a.count, 0);
  made[0].onended();
  ctx.currentTime += 1;
  a.update(cam, state, null, false);
  assert.equal(made.length, 1);
  a.enqueue("fleet_alert", null, 100);
  a.update(cam, state, null, false);
  assert.equal(made.length, 2);
});
test("muted or reset alarm completion cannot disturb a new sequence", () => {
  const { a, made } = setup();
  a.play("fleet_alert", 0, 0, 0, false);
  const old = made[0];
  a.setMuted(true);
  assert.equal(old.stopped, true);
  a.setMuted(false);
  a.play("fleet_alert", 0, 0, 0, false);
  old.onended();
  assert.equal(made.length, 2);
  assert.equal(a.voices.size, 1);
  a.setPaused(true);
  assert.equal(made[1].stopped, true);
});

test("inspection options independently control distance, zoom, range and pan", () => {
  updateProfiles(40);
  const profile = profileForRole("bolt_01"),
    options = {
      distance: true,
      zoom: true,
      zoomStrength: 1,
      range: true,
      pan: true,
    };
  const o = {
    x: 0,
    y: 0,
    z: 0,
    rx: 1,
    ry: 0,
    rz: 0,
    halfHeight: 40,
    aspect: 1,
    audioOptions: options,
  };
  const sample = () => ({ ...spatialAt(profile, o, 45, 0, 0, {}) });
  const original = sample();
  assert.equal(
    original.gain,
    spatialAt(profile, { ...o, audioOptions: undefined }, 45, 0, 0, {}).gain,
  );
  options.distance = false;
  assert.equal(sample().gain, profile.zoomGain);
  assert.equal(sample().pan, original.pan);
  options.zoom = false;
  assert.equal(sample().gain, 1);
  options.pan = false;
  assert.equal(sample().pan, 0);
  options.distance = true;
  options.range = false;
  const noRange = sample().gain;
  options.range = true;
  assert.ok(sample().gain > noRange);
  options.distance = false;
  options.zoom = true;
  options.zoomStrength = 0;
  assert.equal(sample().gain, 1);
  options.zoomStrength = 0.25;
  assert.ok(
    Math.abs(sample().gain - (1 - 0.25 * (1 - profile.zoomGain))) < 1e-12,
  );
  options.zoomStrength = 1;
  assert.equal(sample().gain, profile.zoomGain);
});

test("live options update direct and representative spatial gain and reset", () => {
  const { a, ctx } = setup();
  updateProfiles(40);
  a.observation.halfHeight = 40;
  const direct = a.play("ray_loop", 35, 0, 0, true, 1, false);
  assert.ok(direct);
  const before = direct.gain.gain.value;
  a.setOptions({ distance: false, zoom: false, pan: false });
  ctx.currentTime = 0.1;
  a.updateSpatial(0.1);
  assert.equal(direct.gain.gain.value, 0.5);
  assert.ok(before < 0.5);
  assert.equal(direct.panner.pan.value, 0);
  const m = a.memberSpatial("ray_loop", [
    { x: 35, y: 0, z: 0, strength: 1 },
    { x: 36, y: 0, z: 0, strength: 1 },
  ]);
  assert.ok(Math.abs(m.gain - Math.SQRT2) < 1e-12);
  a.setOptions({ budget: 128, master: 0.3, zoomStrength: 0.25 });
  a.resetOptions();
  assert.equal(a.budget.limit, 128);
  assert.equal(a.options.master, 0.8);
  assert.equal(a.options.zoomStrength, 1);
  assert.equal(a.options.distance, true);
});
