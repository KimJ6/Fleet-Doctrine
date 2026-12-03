import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { AudioDirector } from "./audio-director.js";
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
    0,
  );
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
test("alarm plays file three times and cancellation stops remaining repeats", () => {
  const { a, ctx, made } = setup();
  const cam = { position: { x: 0, y: 0, z: 0 } };
  const state = {
    phase: "RUNNING",
    simulationPaused: false,
    time: 1,
    rayEffects: [],
  };
  a.play("fleet_alert", 0, 0, 0, false);
  assert.equal(a.alarmRemaining, 3);
  for (let i = 1; i <= 2; i++) {
    made[i - 1].onended();
    ctx.currentTime += 0.151;
    state.time += 0.01;
    a.update(cam, state, null, false);
    assert.equal(made.length, i + 1);
  }
  made[2].onended();
  assert.equal(a.alarmRemaining, 0);
  a.play("fleet_alert", 0, 0, 0, false);
  made[3].onended();
  a.setMuted(true);
  ctx.currentTime += 1;
  a.setMuted(false);
  a.update(cam, state, null, false);
  assert.equal(made.length, 4);
});
test("old alarm completion cannot advance a new sequence", () => {
  const { a, made } = setup();
  a.play("fleet_alert", 0, 0, 0, false);
  const old = made[0];
  a.stopAll();
  a.play("fleet_alert", 0, 0, 0, false);
  old.onended();
  assert.equal(a.alarmRemaining, 3);
});
