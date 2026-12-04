// Observation-centric initial profiles; distances are world units, zoom points are view half-heights.
const ZOOM = [4, 16, 40, 100, 260];
const profile = (near, far, zoom) => ({
  near,
  far,
  zoom,
  scale: 1,
  zoomGain: 1,
});
export const AUDIO_PROFILES = {
  destroyer: profile(20, 120, [1, 1, 0.95, 0.65, 0.22]),
  lightExplosion: profile(16, 100, [1, 1, 0.95, 0.65, 0.22]),
  jump: profile(20, 120, [1, 1, 0.95, 0.6, 0.18]),
  major: profile(14, 90, [1, 1, 0.85, 0.4, 0.08]),
  bolt04: profile(16, 100, [1, 1, 0.85, 0.4, 0.08]),
  bolt02: profile(10, 65, [1, 0.9, 0.65, 0.18, 0]),
  bolt01: profile(8, 50, [1, 0.9, 0.65, 0.18, 0]),
  ray: profile(14, 90, [1, 0.95, 0.75, 0.3, 0.04]),
  heavyHit: profile(10, 60, [1, 0.9, 0.6, 0.15, 0]),
  lightHit: profile(8, 40, [1, 0.8, 0.4, 0.05, 0]),
  contact: profile(8, 35, [1, 0.75, 0.3, 0, 0]),
  engine: profile(12, 50, [1, 0.95, 0.75, 0.4, 0.15]),
  engineLegacy: profile(8, 32, [1, 0.75, 0.3, 0, 0]),
  mechanical: profile(6, 20, [1, 0.5, 0.1, 0, 0]),
};
export const AUDIO_SPATIAL_TIMING = Object.freeze({
  interval: 0.05,
  gainTau: 0.05,
  panTau: 0.06,
  enter: 0.02,
  exit: 0.005,
  hold: 0.25,
  fadeIn: 0.1,
  fadeOut: 0.15,
});
const PROFILE_LIST = Object.values(AUDIO_PROFILES);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
export function profileForRole(role) {
  if (role === "explosion_destroyer") return AUDIO_PROFILES.destroyer;
  if (role === "explosion_light") return AUDIO_PROFILES.lightExplosion;
  if (role.startsWith("jump_")) return AUDIO_PROFILES.jump;
  if (role === "shield_break" || role === "bolt_03")
    return AUDIO_PROFILES.major;
  if (role === "bolt_04") return AUDIO_PROFILES.bolt04;
  if (role === "bolt_02") return AUDIO_PROFILES.bolt02;
  if (role === "bolt_01") return AUDIO_PROFILES.bolt01;
  if (role === "ray_shield_contact" || role === "ray_hull_contact")
    return AUDIO_PROFILES.contact;
  if (role.startsWith("ray_")) return AUDIO_PROFILES.ray;
  if (role.startsWith("hull_hit_") || role.startsWith("shield_hit_"))
    return Number(role.slice(-2)) >= 3
      ? AUDIO_PROFILES.heavyHit
      : AUDIO_PROFILES.lightHit;
  if (role.startsWith("engine_")) return AUDIO_PROFILES.engine;
  if (role.startsWith("mechanical_")) return AUDIO_PROFILES.mechanical;
  return null;
}
export function updateProfiles(halfHeight) {
  const h = Math.max(0, halfHeight),
    scale = clamp(h / 16, 1, 4);
  for (const p of PROFILE_LIST) {
    let i = 0;
    while (i < ZOOM.length - 2 && h > ZOOM[i + 1]) i++;
    const t = clamp((h - ZOOM[i]) / (ZOOM[i + 1] - ZOOM[i]), 0, 1);
    p.scale = scale;
    p.zoomGain = p.zoom[i] + (p.zoom[i + 1] - p.zoom[i]) * t;
  }
}
export function spatialAt(profile, observation, x, y, z, out) {
  if (
    profile === AUDIO_PROFILES.engine &&
    observation.audioOptions?.legacyEngineSpatial
  )
    profile = AUDIO_PROFILES.engineLegacy;
  if (!profile) {
    out.gain = 1;
    out.pan = 0;
    return out;
  }
  const dx = x - observation.x,
    dy = y - observation.y,
    dz = z - observation.z;
  const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
  const options = observation.audioOptions;
  if (!options) {
    const near = profile.near * profile.scale,
      far = profile.far * profile.scale;
    out.gain = clamp((far - d) / (far - near), 0, 1) * profile.zoomGain;
    out.pan =
      0.65 *
      clamp(
        (dx * observation.rx + dy * observation.ry + dz * observation.rz) /
          Math.max(8, observation.halfHeight * observation.aspect),
        -1,
        1,
      );
    return out;
  }
  const scale = options?.range === false ? 1 : profile.scale;
  const near = profile.near * scale,
    far = profile.far * scale;
  const distanceGain =
    options?.distance === false ? 1 : clamp((far - d) / (far - near), 0, 1);
  const strength = options?.zoom === false ? 0 : (options?.zoomStrength ?? 1);
  const zoomGain =
    strength === 1 ? profile.zoomGain : 1 - strength * (1 - profile.zoomGain);
  out.gain = distanceGain * zoomGain;
  out.pan =
    (options?.pan === false ? 0 : 0.65) *
    clamp(
      (dx * observation.rx + dy * observation.ry + dz * observation.rz) /
        Math.max(8, observation.halfHeight * observation.aspect),
      -1,
      1,
    );
  return out;
}
