// Presentation-only audio. Fixed queue and source limits include UI and fading voices.
export class AudioDirector {
  constructor() {
    this.context = null;
    this.roles = {};
    this.buffers = {};
    this.muted = false;
    this.paused = false;
    this.queue = Array.from({ length: 256 }, () => ({}));
    this.count = 0;
    this.voices = new Set();
    this.loops = new Map();
    this.rays = new Map();
    this.engines = new Map();
    this.listener = { x: 0, y: 0, z: 0 };
    this.stats = { peakQueue: 0, dropped: 0, merged: 0, peakSources: 0 };
    this.jumpSeen = new Set();
    this.encounters = new Map();
    this.motions = new Map();
    this.ready = false;
    this.loading = false;
    this.lastSample = -Infinity;
    this.lastScene = -Infinity;
    this.seed = 0x1348ab;
    this.contacts = new Map();
  }
  async resume() {
    try {
      if (!this.context) {
        const C = window.AudioContext || window.webkitAudioContext;
        if (!C) return;
        this.context = new C();
        this.master = this.context.createGain();
        this.master.gain.value = 0.8;
        this.master.connect(this.context.destination);
        this.buses = {};
        for (const [name, gain] of Object.entries({
          combat: 0.8,
          impact: 0.75,
          engine: 0.35,
          jump: 0.85,
          alert: 0.85,
          mechanical: 0.25,
          ui: 0.5,
        })) {
          const node = this.context.createGain();
          node.gain.value = gain;
          node.connect(this.master);
          this.buses[name] = node;
        }
      }
      await this.context.resume();
      if (!this.loading) {
        this.loading = true;
        const response = await fetch(
          "../assets/sounds/generated/manifest.json",
        );
        if (!response.ok) throw Error("audio manifest " + response.status);
        this.roles = await response.json();
        await Promise.all(
          Object.entries(this.roles).map(async ([name, role]) => {
            try {
              const r = await fetch("../assets/sounds/" + role.files[0]);
              if (!r.ok) throw Error(r.status);
              this.buffers[name] = await this.context.decodeAudioData(
                await r.arrayBuffer(),
              );
            } catch (e) {
              console.warn("음향 로드 실패", name, e);
            }
          }),
        );
        this.ready = true;
      }
    } catch (e) {
      console.warn("음향 초기화 실패", e);
    }
  }
  random() {
    this.seed = (Math.imul(this.seed, 1664525) + 1013904223) >>> 0;
    return this.seed / 4294967296;
  }
  enqueue(role, pos, priority = 50, group = null) {
    if (
      !this.ready ||
      this.muted ||
      this.paused ||
      this.context?.state !== "running"
    )
      return;
    if (role === "fleet_alert") {
      for (const v of this.voices) if (v.role === role) return;
    }
    const x = pos?.x ?? 0,
      y = pos?.y ?? 0,
      z = pos?.z ?? 0;
    if (pos) {
      const d =
        (x - this.listener.x) ** 2 +
        (y - this.listener.y) ** 2 +
        (z - this.listener.z) ** 2;
      if (d > 6400) return;
    }
    if (group !== null)
      for (let i = 0; i < this.count; i++) {
        const q = this.queue[i];
        if (q.group === group && q.role === role) {
          q.strength = Math.min(1.45, q.strength + 0.15);
          this.stats.merged++;
          return;
        }
      }
    let slot = this.count;
    if (slot >= this.queue.length) {
      slot = -1;
      let min = priority;
      for (let i = 0; i < this.count; i++)
        if (this.queue[i].priority < min) {
          min = this.queue[i].priority;
          slot = i;
        }
      if (slot < 0) {
        this.stats.dropped++;
        return;
      }
      this.stats.dropped++;
    } else this.count++;
    Object.assign(this.queue[slot], {
      role,
      x,
      y,
      z,
      spatial: !!pos,
      priority,
      group,
      strength: 1,
    });
    this.stats.peakQueue = Math.max(this.stats.peakQueue, this.count);
  }
  play(
    role,
    x,
    y,
    z,
    spatial = true,
    strength = 1,
    loop = false,
    key = null,
    pitch = 1,
  ) {
    const c = this.context,
      config = this.roles[role],
      buffer = this.buffers[role];
    if (
      !c ||
      !config ||
      !buffer ||
      this.muted ||
      this.paused ||
      c.state !== "running"
    )
      return null;
    let ones = 0,
      loops = 0;
    for (const v of this.voices) v.loop ? loops++ : ones++;
    if (
      this.voices.size >= 64 ||
      (loop ? loops >= 24 : ones >= 40) ||
      (!loop && config.priority < 85 && ones >= 36) ||
      (!loop && role !== "fleet_alert" && ones >= 39)
    ) {
      this.stats.dropped++;
      return null;
    }
    let attenuation = 1,
      pan = 0;
    if (spatial) {
      const dx = x - this.listener.x,
        dy = y - this.listener.y,
        dz = z - this.listener.z,
        d2 = dx * dx + dy * dy + dz * dz;
      if (d2 >= 6400) return null;
      const d = Math.sqrt(d2);
      attenuation = Math.max(0, 1 - Math.max(0, d - 8) / 72);
      pan = Math.max(-1, Math.min(1, dx / Math.max(8, d)));
    }
    const source = c.createBufferSource(),
      gain = c.createGain(),
      panner = c.createStereoPanner();
    source.buffer = buffer;
    source.loop = loop;
    source.playbackRate.value =
      pitch * (loop ? 1 : 0.97 + this.random() * 0.06);
    gain.gain.value = config.gain * strength * attenuation;
    panner.pan.value = pan;
    source.connect(gain);
    gain.connect(panner);
    panner.connect(this.buses[config.bus] || this.master);
    const voice = { source, gain, panner, loop, key, role };
    this.voices.add(voice);
    this.stats.peakSources = Math.max(this.stats.peakSources, this.voices.size);
    source.onended = () => {
      this.voices.delete(voice);
      if (key !== null && this.loops.get(key) === voice) this.loops.delete(key);
      source.disconnect();
      gain.disconnect();
      panner.disconnect();
    };
    source.start();
    if (key !== null) this.loops.set(key, voice);
    return voice;
  }
  stop(key) {
    const v = this.loops.get(key);
    if (!v) return;
    this.loops.delete(key);
    try {
      const now = this.context.currentTime;
      v.gain.gain.cancelScheduledValues(now);
      v.gain.gain.setTargetAtTime(0, now, 0.015);
      v.source.stop(now + 0.06);
    } catch {}
  }
  moveLoop(key, x, y, z, strength = 1, pitch = 1) {
    const v = this.loops.get(key);
    if (!v) return;
    const dx = x - this.listener.x,
      dy = y - this.listener.y,
      dz = z - this.listener.z,
      d2 = dx * dx + dy * dy + dz * dz;
    if (d2 >= 6400) {
      this.stop(key);
      return;
    }
    const distance = Math.sqrt(d2),
      gain =
        this.roles[v.role].gain *
        strength *
        Math.max(0, 1 - Math.max(0, distance - 8) / 72),
      now = this.context.currentTime;
    v.gain.gain.setTargetAtTime(gain, now, 0.05);
    v.panner.pan.setTargetAtTime(
      Math.max(-1, Math.min(1, dx / Math.max(8, distance))),
      now,
      0.05,
    );
    v.source.playbackRate.setTargetAtTime(pitch, now, 0.05);
  }
  stopAll() {
    for (const v of this.voices) {
      try {
        v.source.stop();
      } catch {}
    }
    this.loops.clear();
    this.count = 0;
  }
  setMuted(value) {
    this.muted = value;
    if (value) this.stopAll();
  }
  setPaused(value) {
    if (this.paused === value) return;
    this.paused = value;
    this.count = 0;
    if (value) this.stopAll();
  }
  update(camera, state) {
    if (!this.context) return;
    const p = camera.position;
    this.listener.x = p.x;
    this.listener.y = p.y;
    this.listener.z = p.z;
    if (state.time < this.lastSample) {
      this.stopAll();
      this.rays.clear();
      this.contacts.clear();
      this.engines.clear();
      this.jumpSeen.clear();
      this.encounters.clear();
      this.motions.clear();
      this.lastSample = -Infinity;
      this.lastScene = -Infinity;
    }
    this.setPaused(state.phase !== "RUNNING" || !!state.simulationPaused);
    if (this.paused || this.muted) {
      this.count = 0;
      return;
    }
    for (let i = 0; i < this.count; i++) {
      const q = this.queue[i];
      this.play(q.role, q.x, q.y, q.z, q.spatial, q.strength);
    }
    this.count = 0;
    if (state.time - this.lastSample < 1 / 15) return;
    this.lastSample = state.time;
    const seen = new Set();
    for (const r of state.rayEffects || []) {
      const key = "ray:" + r.sessionId;
      seen.add(key);
      if (!this.rays.has(key)) {
        this.rays.set(key, { x: r.origin.x, y: r.origin.y, z: r.origin.z });
        this.enqueue("ray_start", r.origin, 70);
      }
      if (!this.loops.has(key))
        this.play(
          "ray_loop",
          r.origin.x,
          r.origin.y,
          r.origin.z,
          true,
          1,
          true,
          key,
        );
      else this.moveLoop(key, r.origin.x, r.origin.y, r.origin.z);
      const contact = this.contacts.get(r.sessionId),
        ckey = key + ":contact";
      if (contact && state.time - contact.time < 0.35) {
        if (!this.loops.has(ckey))
          this.play(
            contact.role,
            contact.x,
            contact.y,
            contact.z,
            true,
            1,
            true,
            ckey,
          );
        else this.moveLoop(ckey, contact.x, contact.y, contact.z);
      } else this.stop(ckey);
    }
    for (const [key, origin] of this.rays)
      if (!seen.has(key)) {
        this.stop(key);
        this.stop(key + ":contact");
        this.enqueue("ray_end", origin, 70);
        this.rays.delete(key);
        this.contacts.delete(key.slice(4));
      }
    for (const [key, e] of this.engines) {
      if (state.time - e.time > 0.2 || e.stage === 0) {
        for (let i = 0; i < 3; i++) this.stop(key + ":" + i);
        this.engines.delete(key);
        continue;
      }
      const weights = [
        [0, 0, 0],
        [0.55, 0.2, 0],
        [0.75, 0.65, 0.15],
        [1, 1, 0.75],
      ][e.stage];
      for (let i = 0; i < 3; i++) {
        const k = key + ":" + i;
        if (!weights[i]) {
          this.stop(k);
          continue;
        }
        if (!this.loops.has(k))
          this.play(
            ["engine_core", "engine_thrust", "engine_boost"][i],
            e.x,
            e.y,
            e.z,
            true,
            weights[i] * e.volume,
            true,
            k,
            e.pitch,
          );
        else this.moveLoop(k, e.x, e.y, e.z, weights[i] * e.volume, e.pitch);
      }
    }
  }
  engine(ship, count, stage, level, time) {
    if (!count) return;
    const key = "engine:" + ship.id;
    let e = this.engines.get(key);
    if (!e) {
      e = {};
      this.engines.set(key, e);
    }
    Object.assign(e, {
      x: ship.position.x,
      y: ship.position.y,
      z: ship.position.z,
      stage,
      level,
      time,
      volume: Math.min(2, Math.pow(count, 0.35)),
      pitch: Math.pow(ship.visualScale || 1, -0.7),
    });
  }
  combat(event) {
    for (const item of event.attacks) {
      const a = item.attack;
      if (!a.rayActivationId) {
        const n = Number(a.weaponType?.slice(-2));
        if (n >= 1 && n <= 4)
          this.enqueue(
            "bolt_0" + n,
            a.origin,
            30 + n * 12,
            a.ownerShipId + ":" + a.weaponId + ":" + a.tickTime,
          );
      } else {
        const role =
            item.shieldAbsorbed > 0 ? "ray_shield_contact" : "ray_hull_contact",
          prior = this.contacts.get(a.rayActivationId);
        if (prior && prior.role !== role)
          this.stop("ray:" + a.rayActivationId + ":contact");
        if (!prior && this.contacts.size >= 256)
          this.contacts.delete(this.contacts.keys().next().value);
        this.contacts.set(a.rayActivationId, {
          role,
          time: a.tickTime,
          x: a.impact.x,
          y: a.impact.y,
          z: a.impact.z,
        });
        if (item.shieldBroken && !event.destroyedThisTick) this.enqueue("shield_break", a.impact, 75);
      }
    }
    if (event.destroyedThisTick)
      this.enqueue(
        (event.ship.shipType || "").startsWith("D")
          ? "explosion_destroyer"
          : "explosion_light",
        event.ship.position,
        90,
      );
  }
  impact(item, pos) {
    const a = item.attack,
      n = Number(a.weaponType?.slice(-2)) || 1;
    if (item.shieldAbsorbed > 0) this.enqueue("shield_hit_0" + n, pos, 55);
    if (item.hpDamage > 0) this.enqueue("hull_hit_0" + n, pos, 55);
    if (item.shieldBroken) this.enqueue("shield_break", pos, 75);
  }
  scene(state, rigs) {
    if (this.paused || state.time - this.lastScene < 1 / 15) return;
    this.lastScene = state.time;
    if (this.jumpSeen.size > 4096) this.jumpSeen.clear();
    if (this.motions.size > 2048) this.motions.clear();
    for (const fleet of state.fleets) {
      const active = !!fleet.encounter?.active,
        old = this.encounters.get(fleet.id) || {
          latched: false,
          lastActive: state.time,
        };
      if (active) {
        if (!old.latched && fleet.team === "ALLY")
          this.enqueue("fleet_alert", null, 100, "fleet-alert");
        old.latched = true;
        old.lastActive = state.time;
      } else if (state.time - old.lastActive > 5) old.latched = false;
      this.encounters.set(fleet.id, old);
      const jump = fleet.jump;
      if (jump && (jump.phase === "IN_TRANSIT" || jump.phase === "ARRIVING"))
        for (const ship of fleet.ships) {
          if (!ship.alive) continue;
          let start,
            point = ship.position,
            kind;
          if (jump.phase === "IN_TRANSIT") {
            const delay = jump.departureDelays?.get(ship.id);
            if (delay === undefined || state.turnId !== jump.turnId) continue;
            start = jump.departureStart + delay;
            kind = "jump_depart";
          } else {
            const schedule = jump.schedule?.find((x) => x.id === ship.id),
              placed = jump.placement?.placed.find(
                (x) => x.ship.id === ship.id,
              );
            if (!schedule || !placed) continue;
            start = jump.visualStart + schedule.delay;
            point = placed.point;
            kind = "jump_arrive";
          }
          const key = fleet.id + ":" + jump.turnId + ":" + ship.id + ":" + kind;
          if (
            state.time >= start &&
            state.time < start + 0.6 &&
            !this.jumpSeen.has(key)
          ) {
            this.jumpSeen.add(key);
            this.enqueue(kind, point, 85);
          }
        }
      for (const ship of fleet.ships) {
        if (
          !ship.alive ||
          ship.fieldActive === false ||
          ship.jumpState === "CHARGING"
        )
          continue;
        const dx = ship.position.x - this.listener.x,
          dy = ship.position.y - this.listener.y,
          dz = ship.position.z - this.listener.z;
        if (dx * dx + dy * dy + dz * dz > 144) continue;
        const rig = rigs.get(ship.id);
        if (!rig) continue;
        for (const w of rig.weapons) {
          if (!w.pivot || !w.balance?.id?.startsWith("BOLT")) continue;
          const key = w.combatState.id,
            prev = this.motions.get(key),
            yaw = w.combatState.yaw,
            pitch = w.combatState.pitch,
            n = Number(w.balance.id.slice(-1));
          if (prev && state.time - prev.last > 0.25) {
            if (Math.abs(yaw - prev.yaw) > 0.05) {
              this.enqueue(
                "mechanical_yaw_0" + n,
                ship.position,
                10,
                ship.id + ":yaw",
              );
              prev.last = state.time;
            } else if (Math.abs(pitch - prev.pitch) > 0.05) {
              this.enqueue(
                "mechanical_pitch_0" + n,
                ship.position,
                10,
                ship.id + ":pitch",
              );
              prev.last = state.time;
            }
          }
          if (prev) {
            prev.yaw = yaw;
            prev.pitch = pitch;
          } else this.motions.set(key, { yaw, pitch, last: state.time });
        }
      }
    }
  }
  dispose() {
    this.stopAll();
    this.context?.close().catch(() => {});
    this.ready = false;
  }
}
