import {
  AUDIO_SPATIAL_TIMING as SPATIAL,
  profileForRole,
  spatialAt,
  updateProfiles,
} from "./audio-spatial.js";
import {
  AUDIO_BUDGETS,
  priorityFor,
  isCritical,
  canRepresent,
  protectUntil,
  clusterCandidates,
} from "./audio-concurrency.js";
import { AUDIO_REFERENCE_RMS } from "./audio-reference-levels.js";

const LEGACY_HIT_GAIN = Object.freeze({
  hull_hit_01: 0.31368,
  hull_hit_02: 0.35274,
  hull_hit_03: 0.43572,
  hull_hit_04: 0.94114,
  shield_hit_01: 0.25814,
  shield_hit_02: 0.29064,
  shield_hit_03: 0.36754,
  shield_hit_04: 0.46466,
});

// Presentation-only audio. Fixed queue and source limits include UI and fading voices.
export class AudioDirector {
  constructor(budget = 128, { debug = false } = {}) {
    this.context = null;
    this.roles = {};
    this.buffers = {};
    this.muted = false;
    this.paused = false;
    this.initialBudget = AUDIO_BUDGETS[budget] ? Number(budget) : 128;
    this.budget = AUDIO_BUDGETS[this.initialBudget];
    this.debug = debug;
    this.options = {
      distance: true,
      zoom: true,
      zoomStrength: 1,
      range: true,
      pan: true,
      oneshotRepresent: true,
      loopRepresent: true,
      legacyHitGain: false,
      legacyEngineGain: false,
      legacyEngineSpatial: false,
      master: 0.8,
    };
    this.queue = Array.from({ length: 512 }, () => ({}));
    this.count = 0;
    this.voices = new Set();
    this.loops = new Map();
    this.loopGroups = new Map();
    this.loopChallenges = new Map();
    this.loopBlocked = new Map();
    this.nextLoopGroup = 1;
    this.rays = new Map();
    this.engines = new Map();
    this.listener = { x: 0, y: 0, z: 0 };
    this.observation = {
      x: 0,
      y: 0,
      z: 0,
      rx: 1,
      ry: 0,
      rz: 0,
      halfHeight: 16,
      aspect: 1,
      audioOptions: this.options,
      distance: 0,
    };
    this.spatialScratch = { gain: 1, pan: 0 };
    this.lastSpatial = -Infinity;
    updateProfiles(16);
    this.stats = {
      peakQueue: 0,
      dropped: 0,
      merged: 0,
      peakSources: 0,
      requested: 0,
      duplicates: 0,
      silent: 0,
      direct: 0,
      representedInput: 0,
      representativeVoices: 0,
      replacements: 0,
      queueFull: 0,
      budgetDropped: 0,
      queueEnergyDropped: 0,
      protectedDropped: 0,
      byRole: {},
    };
    this.jumpSeen = new Set();
    this.encounters = new Map();
    this.motions = new Map();
    this.ready = false;
    this.loading = false;
    this.lastSample = -Infinity;
    this.lastAllocation = -Infinity;
    this.lastScene = -Infinity;
    this.seed = 0x1348ab;
    this.contacts = new Map();
  }
  setOptions(values) {
    this.observation.audioOptions = this.options;
    const boolKeys = [
      "distance",
      "zoom",
      "range",
      "pan",
      "oneshotRepresent",
      "loopRepresent",
      "legacyHitGain",
      "legacyEngineGain",
      "legacyEngineSpatial",
    ];
    for (const key of boolKeys)
      if (typeof values[key] === "boolean") this.options[key] = values[key];
    if (Number.isFinite(values.zoomStrength))
      this.options.zoomStrength = Math.max(0, Math.min(1, values.zoomStrength));
    if (Number.isFinite(values.master)) {
      this.options.master = Math.max(0, Math.min(1, values.master));
      if (this.master?.gain)
        this.master.gain.setTargetAtTime(
          this.options.master,
          this.context.currentTime,
          SPATIAL.gainTau,
        );
    }
    if (AUDIO_BUDGETS[values.budget])
      this.budget = AUDIO_BUDGETS[values.budget];
    this.lastSpatial = this.lastAllocation = -Infinity;
  }
  resetOptions() {
    this.setOptions({
      distance: true,
      zoom: true,
      zoomStrength: 1,
      range: true,
      pan: true,
      oneshotRepresent: true,
      loopRepresent: true,
      legacyHitGain: false,
      legacyEngineGain: false,
      legacyEngineSpatial: false,
      master: 0.8,
      budget: this.initialBudget,
    });
  }
  trimBudget() {
    if (!this.context || this.voices.size <= this.budget.limit) return;
    const now = this.context.currentTime;
    let pending = 0;
    for (const v of this.voices) if (v.fadingOut) pending++;
    let excess = this.voices.size - this.budget.limit - pending;
    if (excess <= 0) return;
    const candidates = [...this.voices]
      .filter(
        (v) =>
          !v.fadingOut &&
          v.role !== "fleet_alert" &&
          now >= v.protectedUntil &&
          now - v.startedAt >= 0.3,
      )
      .sort(
        (a, b) =>
          Number(isCritical(a.role)) - Number(isCritical(b.role)) ||
          this.score(
            a.role,
            a.spatial
              ? a.members
                ? this.memberSpatial(a.role, a.members).gain
                : a.strength *
                  spatialAt(
                    a.profile,
                    this.observation,
                    a.x,
                    a.y,
                    a.z,
                    this.spatialScratch,
                  ).gain
              : a.strength,
          ) -
            this.score(
              b.role,
              b.spatial
                ? b.members
                  ? this.memberSpatial(b.role, b.members).gain
                  : b.strength *
                    spatialAt(
                      b.profile,
                      this.observation,
                      b.x,
                      b.y,
                      b.z,
                      this.spatialScratch,
                    ).gain
                : b.strength,
            ),
      );
    for (const v of candidates) {
      if (excess <= 0) break;
      if (v.fadingOut) continue;
      if (v.managedGroupId) {
        const group = this.loopGroups.get(v.managedGroupId);
        const count =
          group?.keys.filter((key) => {
            const voice = this.loops.get(key);
            return voice && !voice.fadingOut;
          }).length ?? 0;
        this.stopLoopGroup(v.managedGroupId);
        excess -= count;
      } else {
        this.fadeVoice(v, v.loop ? SPATIAL.fadeOut : 0.04);
        excess--;
      }
    }
  }
  diagnostics() {
    let oneShot = 0,
      loops = 0,
      direct = 0,
      represented = 0,
      fading = 0;
    for (const v of this.voices) {
      if (v.loop) loops++;
      else oneShot++;
      if (v.members?.length > 1) represented++;
      else direct++;
      if (v.fadingOut) fading++;
    }
    let peak = null,
      rms = null;
    if (this.analyser && this.meterSamples) {
      this.analyser.getFloatTimeDomainData(this.meterSamples);
      let energy = 0;
      peak = 0;
      for (const value of this.meterSamples) {
        peak = Math.max(peak, Math.abs(value));
        energy += value * value;
      }
      rms = Math.sqrt(energy / this.meterSamples.length);
    }
    return {
      budget: this.budget.limit,
      active: this.voices.size,
      oneShot,
      loops,
      direct,
      represented,
      fading,
      transitioning: this.voices.size > this.budget.limit,
      peak,
      rms,
      stats: this.stats,
    };
  }
  async resume() {
    try {
      if (!this.context) {
        const C = window.AudioContext || window.webkitAudioContext;
        if (!C) return;
        this.context = new C();
        this.master = this.context.createGain();
        this.master.gain.value = this.options.master;
        if (this.debug && this.context.createAnalyser) {
          this.analyser = this.context.createAnalyser();
          this.analyser.fftSize = 512;
          this.meterSamples = new Float32Array(this.analyser.fftSize);
          this.master.connect(this.analyser);
          this.analyser.connect(this.context.destination);
        } else this.master.connect(this.context.destination);
        this.buses = {};
        for (const [name, gain] of Object.entries({
          combat: 1,
          impact: 1,
          engine: 1,
          jump: 1,
          alert: 1,
          mechanical: 1,
          ui: 1,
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
  enqueue(
    role,
    pos,
    priority = 50,
    group = null,
    offset = 0,
    eventTime = this.context?.currentTime ?? 0,
  ) {
    if (
      !this.ready ||
      this.muted ||
      this.paused ||
      this.context?.state !== "running"
    )
      return;
    if (role === "fleet_alert") {
      for (const v of this.voices) if (v.role === role && !v.cancelled) return;
      for (let i = 0; i < this.count; i++)
        if (this.queue[i].role === role) return;
    }
    this.stats.requested++;
    priority = priorityFor(role, priority);
    const x = pos?.x ?? 0,
      y = pos?.y ?? 0,
      z = pos?.z ?? 0;
    if (group !== null)
      for (let i = 0; i < this.count; i++) {
        const q = this.queue[i];
        if (q.group === group && q.role === role) {
          this.stats.duplicates++;
          return;
        }
      }
    let slot = this.count;
    if (slot >= this.queue.length) {
      this.stats.queueFull++;
      const counts = new Map();
      for (let i = 0; i < this.count; i++) {
        const cell = this.spatialCell(this.queue[i]);
        counts.set(cell, (counts.get(cell) || 0) + 1);
      }
      const incoming = { role, x, y, z, spatial: !!pos, strength: 1 };
      const utility = (q) =>
        this.score(
          q.role,
          q.strength *
            (q.spatial
              ? spatialAt(
                  profileForRole(q.role),
                  this.observation,
                  q.x,
                  q.y,
                  q.z,
                  this.spatialScratch,
                ).gain
              : 1),
        ) -
        4 * Math.log2(1 + (counts.get(this.spatialCell(q)) || 0));
      let lowest = Infinity;
      slot = -1;
      for (let i = 0; i < this.count; i++) {
        const q = this.queue[i];
        if (isCritical(q.role) && !isCritical(role)) continue;
        const value = utility(q);
        if (value < lowest) {
          lowest = value;
          slot = i;
        }
      }
      const rejected =
        slot < 0 || (!isCritical(role) && utility(incoming) <= lowest);
      const lost = rejected ? incoming : this.queue[slot];
      const attenuation = lost.spatial
        ? spatialAt(
            profileForRole(lost.role),
            this.observation,
            lost.x,
            lost.y,
            lost.z,
            this.spatialScratch,
          ).gain
        : 1;
      const energy = (lost.strength * attenuation) ** 2;
      this.stats.queueEnergyDropped += energy;
      const roleStats = (this.stats.byRole[lost.role] ||= {
        eligibleEnergy: 0,
        representedEnergy: 0,
        dropped: 0,
      });
      roleStats.queueDropped = (roleStats.queueDropped || 0) + 1;
      roleStats.queueEstimatedEnergyDropped =
        (roleStats.queueEstimatedEnergyDropped || 0) + energy;
      this.stats.dropped++;
      this.stats.budgetDropped++;
      if (rejected) return;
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
      offset,
      eventTime,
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
    offset = 0,
    members = null,
    retained = false,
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
    if (role === "fleet_alert")
      for (const v of this.voices)
        if (v.role === role && !v.cancelled) return null;
    const profile = spatial ? profileForRole(role) : null;
    const spatialResult = spatialAt(
      profile,
      this.observation,
      x,
      y,
      z,
      this.spatialScratch,
    );
    const attenuation = spatial ? spatialResult.gain : 1,
      pan = spatial ? spatialResult.pan : 0;
    const effective = members
      ? this.memberSpatial(role, members)
      : { gain: strength * attenuation, pan };
    const spatialGain = members
      ? Math.max(
          0,
          ...members.map(
            (m) => spatialAt(profile, this.observation, m.x, m.y, m.z, {}).gain,
          ),
        )
      : attenuation;
    if (
      spatial &&
      spatialGain <=
        (loop ? (retained ? 0 : SPATIAL.enter - Number.EPSILON) : 0)
    )
      return null;
    if (!this.reserveVoice(role, effective.gain, loop)) return null;
    const source = c.createBufferSource(),
      gain = c.createGain(),
      panner = c.createStereoPanner();
    source.buffer = buffer;
    source.loop = loop;
    source.playbackRate.value = pitch;
    const targetGain = this.roleGain(role) * effective.gain;
    gain.gain.value = loop ? 0 : targetGain;
    if (loop)
      gain.gain.linearRampToValueAtTime(
        targetGain,
        c.currentTime + SPATIAL.fadeIn,
      );
    panner.pan.value = effective.pan;
    source.connect(gain);
    gain.connect(panner);
    panner.connect(this.buses[config.bus] || this.master);
    const voice = {
      source,
      gain,
      panner,
      loop,
      key,
      role,
      spatial,
      profile,
      x,
      y,
      z,
      strength,
      members,
      startedAt: c.currentTime,
      protectedUntil: c.currentTime + protectUntil(role, config, offset),
      inaudibleSince: null,
      fadingOut: false,
      fadeInUntil: loop ? c.currentTime + SPATIAL.fadeIn : 0,
    };
    this.voices.add(voice);
    this.stats.peakSources = Math.max(this.stats.peakSources, this.voices.size);
    source.onended = () => {
      this.voices.delete(voice);
      if (key !== null && this.loops.get(key) === voice) this.loops.delete(key);
      source.disconnect();
      gain.disconnect();
      panner.disconnect();
    };
    source.start(
      0,
      Math.max(0, Math.min(offset, Math.max(0, buffer.duration - 0.001))),
    );
    if (key !== null) this.loops.set(key, voice);
    return voice;
  }
  memberSpatial(role, members) {
    let energy = 0,
      pan = 0;
    const profile = profileForRole(role);
    for (const m of members) {
      const s = spatialAt(
        profile,
        this.observation,
        m.x,
        m.y,
        m.z,
        this.spatialScratch,
      );
      const e = (m.strength * s.gain) ** 2;
      energy += e;
      pan += e * s.pan;
    }
    return { gain: Math.sqrt(energy), pan: energy ? pan / energy : 0 };
  }
  score(role, strength) {
    const amplitude =
      (AUDIO_REFERENCE_RMS[role] || 0.1) * this.roleGain(role) * strength;
    return (
      20 * Math.log10(Math.max(amplitude, 1e-9)) +
      0.1 * (priorityFor(role) - 50)
    );
  }
  roleGain(role) {
    return this.options.legacyHitGain && LEGACY_HIT_GAIN[role] !== undefined
      ? LEGACY_HIT_GAIN[role]
      : (this.roles[role]?.gain ?? 0);
  }
  spatialCell(item) {
    if (!item.spatial && item.spatial !== undefined) return "nonspatial";
    const size = Math.max(8, Math.min(40, this.observation.halfHeight * 0.5));
    return `${Math.floor(item.x / size)}:${Math.floor(item.y / size)}:${Math.floor(item.z / size)}`;
  }
  reserveVoice(role, strength, loop) {
    const now = this.context.currentTime,
      b = this.budget;
    let active = 0;
    for (const v of this.voices) if (!v.fadingOut) active++;
    const limit =
      b.limit -
      b.fade -
      (role === "fleet_alert" ? 0 : isCritical(role) ? 1 : b.critical + 1);
    if (this.voices.size < b.limit && active < limit) return true;
    // Managed loops compete as complete groups in reconcileLoops.
    if (loop) return false;
    let victim = null,
      lowest = Infinity;
    const candidate = this.score(role, strength);
    for (const v of this.voices) {
      if (
        v.fadingOut ||
        now < v.protectedUntil ||
        now - v.startedAt < 0.3 ||
        v.role === "fleet_alert"
      )
        continue;
      if (!isCritical(role) && isCritical(v.role)) continue;
      const s = v.spatial
        ? v.members
          ? this.memberSpatial(v.role, v.members).gain
          : v.strength *
            spatialAt(
              v.profile,
              this.observation,
              v.x,
              v.y,
              v.z,
              this.spatialScratch,
            ).gain
        : v.strength;
      const score = this.score(v.role, s);
      if (score < lowest) {
        lowest = score;
        victim = v;
      }
    }
    if (victim && candidate >= lowest + 3 && this.voices.size < b.limit) {
      if (victim.managedGroupId) this.stopLoopGroup(victim.managedGroupId);
      else this.fadeVoice(victim, victim.loop ? 0.15 : 0.04);
      this.stats.replacements++;
      return true;
    }
    this.stats.dropped++;
    this.stats.budgetDropped++;
    if (isCritical(role)) this.stats.protectedDropped++;
    return false;
  }
  fadeVoice(v, fade) {
    if (!v || v.fadingOut) return;
    v.fadingOut = true;
    try {
      const now = this.context.currentTime;
      v.gain.gain.cancelScheduledValues(now);
      v.gain.gain.setValueAtTime(v.gain.gain.value, now);
      v.gain.gain.linearRampToValueAtTime(0, now + fade);
      v.source.stop(now + fade);
    } catch {}
  }
  stopLoopGroup(id) {
    const group = this.loopGroups.get(id);
    if (!group) return;
    for (const key of group.keys) this.stop(key, SPATIAL.fadeOut);
    this.loopGroups.delete(id);
    for (const member of group.members)
      this.loopBlocked.set(
        member.id,
        this.context.currentTime + SPATIAL.fadeOut,
      );
  }
  stop(key, fade = 0.06) {
    const v = this.loops.get(key);
    this.fadeVoice(v, fade);
  }
  moveLoop(key, x, y, z, strength = 1, pitch = 1) {
    const v = this.loops.get(key);
    if (!v) return;
    v.x = x;
    v.y = y;
    v.z = z;
    v.strength = strength;
    const now = this.context.currentTime;
    v.source.playbackRate.setTargetAtTime(pitch, now, 0.05);
  }
  updateObservation(camera, focus) {
    if (!camera?.isPerspectiveCamera || !focus) return;
    const o = this.observation,
      p = camera.position,
      m = camera.matrixWorld.elements;
    o.x = focus.x;
    o.y = focus.y;
    o.z = focus.z;
    o.rx = m[0];
    o.ry = m[1];
    o.rz = m[2];
    o.aspect = camera.aspect || 1;
    o.distance = Math.hypot(p.x - focus.x, p.y - focus.y, p.z - focus.z);
    o.halfHeight =
      o.distance * Math.tan((camera.getEffectiveFOV() * Math.PI) / 360);
    this.listener.x = o.x;
    this.listener.y = o.y;
    this.listener.z = o.z;
    updateProfiles(o.halfHeight);
  }
  updateSpatial(now) {
    if (now - this.lastSpatial < SPATIAL.interval) return;
    this.lastSpatial = now;
    for (const v of this.voices) {
      if (!v.spatial || v.fadingOut) continue;
      const s = v.members
        ? this.memberSpatial(v.role, v.members)
        : spatialAt(
            v.profile,
            this.observation,
            v.x,
            v.y,
            v.z,
            this.spatialScratch,
          );
      if (v.loop) {
        const audibility = v.members
          ? Math.max(
              ...v.members.map(
                (m) =>
                  spatialAt(v.profile, this.observation, m.x, m.y, m.z, {})
                    .gain,
              ),
            )
          : s.gain;
        if (audibility <= SPATIAL.exit) {
          if (v.inaudibleSince === null) v.inaudibleSince = now;
          else if (now - v.inaudibleSince >= SPATIAL.hold) {
            if (v.managedGroupId) this.stopLoopGroup(v.managedGroupId);
            else this.stop(v.key, SPATIAL.fadeOut);
            continue;
          }
        } else v.inaudibleSince = null;
      }
      if (now >= v.fadeInUntil)
        v.gain.gain.setTargetAtTime(
          this.roleGain(v.role) * (v.members ? s.gain : v.strength * s.gain),
          now,
          SPATIAL.gainTau,
        );
      v.panner.pan.setTargetAtTime(s.pan, now, SPATIAL.panTau);
    }
  }
  stopAll() {
    for (const v of this.voices) {
      v.cancelled = true;
      try {
        v.source.stop();
      } catch {}
    }
    this.loops.clear();
    this.loopGroups.clear();
    this.loopChallenges.clear();
    this.loopBlocked.clear();
    this.count = 0;
  }
  setMuted(value) {
    this.muted = value;
    if (value) this.stopAll();
  }
  setPaused(value, preserveTails = false) {
    if (this.paused === value) return;
    this.paused = value;
    this.count = 0;
    if (value) {
      if (preserveTails) {
        for (const key of [...this.loops.keys()]) this.stop(key);
      } else this.stopAll();
    }
  }
  flushQueue() {
    const candidates = [];
    for (let i = 0; i < this.count; i++) {
      const q = this.queue[i];
      if (!this.roles[q.role] || !this.buffers[q.role]) {
        this.stats.dropped++;
        continue;
      }
      const s = q.spatial
        ? spatialAt(
            profileForRole(q.role),
            this.observation,
            q.x,
            q.y,
            q.z,
            this.spatialScratch,
          )
        : { gain: 1, pan: 0 };
      if (s.gain <= 0) {
        this.stats.silent++;
        continue;
      }
      candidates.push({ ...q, pan: s.pan, effective: q.strength * s.gain });
    }
    this.count = 0;
    let active = 0;
    for (const v of this.voices) if (!v.fadingOut) active++;
    const available = Math.max(
      0,
      this.budget.limit - this.budget.fade - this.budget.critical - 1 - active,
    );
    let groups;
    if (candidates.length <= available) groups = candidates.map((q) => [q]);
    else {
      const representable = candidates.filter(
        (q) =>
          this.options.oneshotRepresent && q.spatial && canRepresent(q.role),
      );
      const others = candidates
        .filter(
          (q) =>
            !this.options.oneshotRepresent ||
            !q.spatial ||
            !canRepresent(q.role),
        )
        .map((q) => [q]);
      groups = others.concat(
        clusterCandidates(
          representable,
          Math.max(2, Math.min(20, this.observation.halfHeight * 0.2)),
        ),
      );
      groups.sort(
        (a, b) =>
          Number(isCritical(b[0].role)) - Number(isCritical(a[0].role)) ||
          this.score(b[0].role, Math.hypot(...b.map((q) => q.effective))) -
            this.score(a[0].role, Math.hypot(...a.map((q) => q.effective))),
      );
      const occupied = new Map();
      for (const voice of this.voices) {
        if (voice.fadingOut || !voice.spatial) continue;
        const cell = this.spatialCell(voice);
        occupied.set(cell, (occupied.get(cell) || 0) + 1);
      }
      const weighted = groups.map((group) => {
        const cell = this.spatialCell(group[0]);
        const count = occupied.get(cell) || 0;
        occupied.set(cell, count + 1);
        return {
          group,
          value:
            this.score(
              group[0].role,
              Math.hypot(...group.map((q) => q.effective)),
            ) -
            3 * Math.log2(1 + count),
        };
      });
      weighted.sort(
        (a, b) =>
          Number(isCritical(b.group[0].role)) -
            Number(isCritical(a.group[0].role)) || b.value - a.value,
      );
      groups = weighted.map((entry) => entry.group);
    }
    for (const group of groups) {
      const q = group[0],
        members =
          group.length > 1
            ? group.map(({ x, y, z, strength }) => ({ x, y, z, strength }))
            : null;
      const v = this.play(
        q.role,
        q.x,
        q.y,
        q.z,
        q.spatial,
        q.strength,
        false,
        null,
        1,
        q.offset,
        members,
      );
      const stat = (this.stats.byRole[q.role] ||= {
        eligibleEnergy: 0,
        representedEnergy: 0,
        dropped: 0,
      });
      const energy = group.reduce((sum, item) => sum + item.effective ** 2, 0);
      stat.eligibleEnergy += energy;
      if (!v) {
        stat.dropped += group.length;
        if (group.length > 1) {
          this.stats.dropped += group.length - 1;
          this.stats.budgetDropped += group.length - 1;
        }
        continue;
      }
      stat.representedEnergy += energy;
      if (members) {
        this.stats.representedInput += group.length;
        this.stats.representativeVoices++;
        this.stats.merged += group.length - 1;
      } else this.stats.direct++;
    }
  }
  update(camera, state, focus = null, useObservation = true) {
    if (!this.context) return;
    if (useObservation) this.updateObservation(camera, focus);
    this.updateSpatial(this.context.currentTime);
    if (this.debug) this.trimBudget();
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
      this.lastAllocation = -Infinity;
    }
    const ended = state.phase !== "RUNNING" && !state.simulationPaused;
    if (ended && !this.paused) this.flushQueue();
    this.setPaused(
      state.phase !== "RUNNING" || !!state.simulationPaused,
      ended,
    );
    if (this.paused || this.muted) {
      this.count = 0;
      return;
    }
    this.flushQueue();
    if (state.time - this.lastSample >= 1 / 15) {
      this.lastSample = state.time;
      const seen = new Set();
      for (const r of state.rayEffects || []) {
        const key = "ray:" + r.sessionId;
        seen.add(key);
        if (!this.rays.has(key)) {
          this.rays.set(key, { x: r.origin.x, y: r.origin.y, z: r.origin.z });
          this.enqueue("ray_start", r.origin, 70);
        } else
          Object.assign(this.rays.get(key), {
            x: r.origin.x,
            y: r.origin.y,
            z: r.origin.z,
          });
      }
      for (const [key, origin] of this.rays)
        if (!seen.has(key)) {
          this.enqueue("ray_end", origin, 70);
          this.rays.delete(key);
          this.contacts.delete(key.slice(4));
        }
      for (const [key, e] of this.engines) {
        if (state.time - e.time > 0.2 || e.stage === 0) {
          this.engines.delete(key);
        }
      }
    }
    if (this.context.currentTime - this.lastAllocation >= 0.1) {
      this.lastAllocation = this.context.currentTime;
      this.reconcileLoops(state);
    }
  }
  reconcileLoops(state) {
    const now = this.context.currentTime;
    const candidates = [];
    const retained = new Set();
    for (const group of this.loopGroups.values())
      for (const member of group.members) retained.add(member.id);
    const add = (item) => {
      const s = spatialAt(
        profileForRole(item.role),
        this.observation,
        item.x,
        item.y,
        item.z,
        this.spatialScratch,
      );
      if (s.gain < SPATIAL.enter && !retained.has(item.id)) return;
      item.pan = s.pan;
      item.spatialGain = s.gain;
      item.offset = 0;
      item.eventTime = 0;
      item.compatibility = item.weights
        ? item.role + ":" + item.pitch
        : item.role;
      candidates.push(item);
    };
    for (const [key, r] of this.rays) {
      add({ ...r, id: key, role: "ray_loop", strength: 1, pitch: 1 });
      const contact = this.contacts.get(key.slice(4));
      if (contact && state.time - contact.time < 0.35)
        add({ ...contact, id: key + ":contact", strength: 1, pitch: 1 });
    }
    for (const [key, e] of this.engines) {
      e.volume =
        (this.options.legacyEngineGain ? 0.45 : 0.9) *
        e.densityGain *
        (e.destroyer ? 1 : this.options.legacyEngineGain ? 0.35 : 0.65);
      const weights = [
        [0, 0, 0],
        [0.55, 0.2, 0],
        [0.75, 0.65, 0.15],
        [1, 1, 0.75],
      ][e.stage];
      if (!weights) continue;
      add({
        ...e,
        id: key,
        role: "engine_core_" + e.group,
        strength: weights[0] * e.volume,
        weights,
        clusterKey: "engine:" + e.group + ":" + e.stage + ":" + e.pitch,
      });
    }
    const demand = candidates.reduce(
      (n, c) => n + (c.weights ? c.weights.filter(Boolean).length : 1),
      0,
    );
    let activeOther = 0;
    for (const v of this.voices) if (!v.fadingOut && !v.loop) activeOther++;
    const capacity =
      this.budget.limit -
      this.budget.fade -
      this.budget.critical -
      1 -
      activeOther;
    const holdClusters = [...this.loopGroups.values()].some(
      (g) => g.members.length > 1 && now - g.startedAt < 0.3,
    );
    const groups =
      !this.options.loopRepresent || (demand <= capacity && !holdClusters)
        ? candidates.map((c) => [c])
        : clusterCandidates(
            candidates,
            Math.max(2, Math.min(20, this.observation.halfHeight * 0.2)),
            false,
          );

    // Match by shared logical members, not by the spatial hash cell or first member.
    const oldByMember = new Map();
    for (const old of this.loopGroups.values())
      for (const member of old.members) oldByMember.set(member.id, old);
    const used = new Set();
    const plans = groups.map((members) => {
      const overlaps = new Map();
      for (const member of members) {
        const old = oldByMember.get(member.id);
        if (
          old &&
          old.compatibility === members[0].compatibility &&
          !used.has(old.id)
        )
          overlaps.set(old, (overlaps.get(old) || 0) + 1);
      }
      let match = null,
        best = 0;
      for (const [old, count] of overlaps)
        if (count > best) {
          match = old;
          best = count;
        }
      if (match) used.add(match.id);
      return { members, old: match };
    });
    // A disappearing group fades first; its members cannot be played by another group during the fade.
    for (const old of [...this.loopGroups.values()])
      if (!used.has(old.id)) this.stopLoopGroup(old.id);
    const liveIds = new Set(candidates.map((c) => c.id));
    const candidateById = new Map(candidates.map((c) => [c.id, c]));
    for (const plan of plans)
      if (plan.old) {
        const next = new Set(plan.members.map((m) => m.id));
        for (const member of plan.old.members)
          if (!next.has(member.id) && liveIds.has(member.id))
            this.loopBlocked.set(member.id, now + SPATIAL.fadeOut);
      }
    const fading = new Set();
    for (const voice of this.voices)
      if (voice.loop && voice.fadingOut)
        for (const id of voice.logicalIds || []) fading.add(id);
    for (const [id, until] of this.loopBlocked)
      if (until <= now && !fading.has(id)) this.loopBlocked.delete(id);
    for (const plan of plans) {
      const previous = new Set(plan.old?.members.map((m) => m.id) || []);
      plan.members = plan.members.filter(
        (m) =>
          previous.has(m.id) ||
          (!fading.has(m.id) && !this.loopBlocked.has(m.id)),
      );
    }
    plans.sort((a, b) => Number(!!b.old) - Number(!!a.old));
    const challenges = new Map();
    const groupScore = (members) => {
      if (!members.length) return -Infinity;
      const first = members[0];
      const roles = first.weights
        ? first.weights
            .map((w, i) =>
              w
                ? [
                    ["engine_core_", "engine_thrust_", "engine_boost_"][i] +
                      first.group,
                    i,
                  ]
                : null,
            )
            .filter(Boolean)
        : [[first.role, 0]];
      let energy = 0;
      for (const [role, index] of roles) {
        const ref = (AUDIO_REFERENCE_RMS[role] || 0.1) * this.roleGain(role);
        for (const m of members)
          energy +=
            (ref *
              m.spatialGain *
              (m.weights ? m.weights[index] * m.volume : m.strength)) **
            2;
      }
      return (
        10 * Math.log10(Math.max(energy, 1e-18)) +
        0.1 * (priorityFor(first.role) - 50)
      );
    };
    for (const plan of plans) {
      const group = plan.members;
      if (!group.length) continue;
      const first = group[0];
      const old = plan.old && this.loopGroups.get(plan.old.id);
      const id = old?.id || "g" + this.nextLoopGroup++;
      const prefix = "managed:" + id;
      const layers = first.weights
        ? first.weights
            .map((weight, i) =>
              weight
                ? {
                    role:
                      ["engine_core_", "engine_thrust_", "engine_boost_"][i] +
                      first.group,
                    i,
                  }
                : null,
            )
            .filter(Boolean)
        : [{ role: first.role, i: 0 }];
      if (layers.some(({ role }) => !this.roles[role] || !this.buffers[role]))
        continue;
      const keys = layers.map(({ role, i }) => prefix + ":" + role + ":" + i);
      const missing = keys.filter((key) => !this.loops.has(key)).length;
      let active = 0;
      for (const v of this.voices) if (!v.fadingOut) active++;
      const available = Math.min(
        this.budget.limit - this.voices.size,
        this.budget.limit -
          this.budget.fade -
          this.budget.critical -
          1 -
          active,
      );
      if (missing && missing > available) {
        if (!old) {
          let victim = null,
            lowest = Infinity;
          for (const existing of this.loopGroups.values()) {
            if (now - existing.startedAt < 0.3) continue;
            const current = existing.members
              .map((m) => candidateById.get(m.id))
              .filter(Boolean);
            const score = groupScore(current);
            if (score < lowest) {
              lowest = score;
              victim = existing;
            }
          }
          const challengeKey = first.id + "|" + victim?.id;
          if (victim && groupScore(group) >= lowest + 3) {
            const since = this.loopChallenges.get(challengeKey) ?? now;
            challenges.set(challengeKey, since);
            if (now - since >= 0.2 - 1e-9) {
              this.stopLoopGroup(victim.id);
              this.stats.replacements++;
              challenges.delete(challengeKey);
            }
          }
        }
        continue;
      }
      const record = old || {
        id,
        startedAt: now,
        keys: [],
        members: [],
        compatibility: first.compatibility,
      };
      const made = [];
      const updates = [];
      let failed = false;
      for (let n = 0; n < layers.length; n++) {
        const { role, i } = layers[n],
          key = keys[n];
        const members = group.map((c) => ({
          id: c.id,
          x: c.x,
          y: c.y,
          z: c.z,
          strength: c.weights ? c.weights[i] * c.volume : c.strength,
        }));
        const m = members[0];
        let v = this.loops.get(key);
        if (!v) {
          v = this.play(
            role,
            m.x,
            m.y,
            m.z,
            true,
            m.strength,
            true,
            key,
            first.pitch,
            0,
            members.length > 1 ? members : null,
            !!old,
          );
          if (v) made.push(v);
        }
        if (!v || v.fadingOut) {
          failed = true;
          break;
        }
        updates.push({ v, key, members, m });
      }
      if (failed) {
        for (const v of made) this.fadeVoice(v, SPATIAL.fadeOut);
        continue;
      }
      for (const { v, key, members, m } of updates) {
        v.members = members.length > 1 ? members : null;
        v.logicalIds = group.map((c) => c.id);
        v.managedGroupId = id;
        this.moveLoop(key, m.x, m.y, m.z, m.strength, first.pitch);
      }
      for (const key of record.keys)
        if (!keys.includes(key)) this.stop(key, SPATIAL.fadeOut);
      record.keys = keys;
      record.members = group.map((c) => ({ id: c.id }));
      record.compatibility = first.compatibility;
      this.loopGroups.set(id, record);
    }
    this.loopChallenges = challenges;
    this.stats.logicalLoops = candidates.length;
    this.stats.loopGroups = this.loopGroups.size;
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
      group: count === 1 ? "single" : count <= 3 ? "cluster" : "dense",
      densityGain: count === 1 ? 0.92 : count <= 3 ? 0.96 : 1,
      destroyer: (ship.shipType || "").startsWith("D"),
      pitch: (ship.shipType || "").startsWith("D") ? 0.95 : 1,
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
            a.id ?? null,
            0,
            a.tickTime,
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
        if (item.shieldBroken && !event.destroyedThisTick)
          this.enqueue("shield_break", a.impact, 75);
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
    if (item.shieldAbsorbed > 0 && !item.shieldBroken)
      this.enqueue("shield_hit_0" + n, pos, 55, a.id ?? null, 0, a.tickTime);
    if (item.hpDamage > 0)
      this.enqueue("hull_hit_0" + n, pos, 55, a.id ?? null, 0, a.tickTime);
    if (item.shieldBroken)
      this.enqueue("shield_break", pos, 75, a.id ?? null, 0, a.tickTime);
  }
  queueJumps(state) {
    if (this.jumpSeen.size > 4096) this.jumpSeen.clear();
    for (const fleet of state.fleets) {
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
          const speed = state.simulationSpeed || 1;
          const lead = this.roles[kind]?.syncImpactSeconds || 0;
          const elapsed = (state.time - start) / speed;
          if (
            elapsed >= -lead &&
            elapsed < 0.6 / speed &&
            !this.jumpSeen.has(key)
          ) {
            this.jumpSeen.add(key);
            this.enqueue(kind, point, 85, null, Math.max(0, lead + elapsed));
          }
        }
    }
  }
  scene(state, rigs) {
    if (this.paused) return;
    this.queueJumps(state);
    if (state.time - this.lastScene < 1 / 15) return;
    this.lastScene = state.time;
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
      for (const ship of fleet.ships) {
        if (
          !ship.alive ||
          ship.fieldActive === false ||
          ship.jumpState === "CHARGING"
        )
          continue;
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
              this.enqueue("mechanical_yaw_0" + n, ship.position, 10, null);
              prev.last = state.time;
            } else if (Math.abs(pitch - prev.pitch) > 0.05) {
              this.enqueue("mechanical_pitch_0" + n, ship.position, 10, null);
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
