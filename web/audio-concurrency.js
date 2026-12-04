// Playback limits are physical source counts, including voices fading out.
export const AUDIO_BUDGETS = Object.freeze({
  64: { limit: 64, fade: 4, critical: 3 },
  96: { limit: 96, fade: 6, critical: 4 },
  128: { limit: 128, fade: 8, critical: 5 },
});

export function priorityFor(role, fallback = 50) {
  if (role === "fleet_alert") return 100;
  if (role.startsWith("explosion_")) return 90;
  if (role.startsWith("jump_")) return 85;
  if (role === "shield_break") return 75;
  if (role === "ray_loop") return 65;
  if (role === "ray_start" || role === "ray_end") return 70;
  if (role.startsWith("ray_") && role.endsWith("contact")) return 44;
  if (role.startsWith("bolt_"))
    return [48, 54, 64, 74][Number(role.slice(-2)) - 1] ?? fallback;
  if (role.startsWith("hull_hit_"))
    return [42, 46, 54, 58][Number(role.slice(-2)) - 1] ?? fallback;
  if (role.startsWith("shield_hit_"))
    return [37, 41, 49, 53][Number(role.slice(-2)) - 1] ?? fallback;
  if (role.startsWith("engine_")) return 20;
  if (role.startsWith("mechanical_")) return 10;
  return fallback;
}

export const isCritical = (role) =>
  role === "fleet_alert" ||
  role === "shield_break" ||
  role.startsWith("explosion_") ||
  role.startsWith("jump_");
export const canRepresent = (role) =>
  /^(bolt|hull_hit|shield_hit)_0[1-4]$/.test(role);

export function protectUntil(role, config, offset) {
  if (role === "fleet_alert") return Infinity;
  if (role.startsWith("jump_") || role.startsWith("explosion_"))
    return Math.max(0, (config.syncImpactSeconds ?? 0.1) - offset) + 0.15;
  if (role === "shield_break") return 0.12;
  if (
    role === "bolt_03" ||
    role === "bolt_04" ||
    role === "ray_start" ||
    role === "ray_end"
  )
    return 0.1;
  return 0.06;
}

// Cell hashing bounds proximity searches to the 27 neighboring cells.
export function clusterCandidates(candidates, radius, timeLimit = true) {
  const cells = new Map(),
    groups = [];
  const cell = (n) => Math.floor(n / radius);
  const key = (role, x, y, z) => `${role}:${x}:${y}:${z}`;
  for (const item of candidates) {
    const cx = cell(item.x),
      cy = cell(item.y),
      cz = cell(item.z);
    let found = null;
    for (let dx = -1; dx <= 1 && !found; dx++)
      for (let dy = -1; dy <= 1 && !found; dy++)
        for (let dz = -1; dz <= 1 && !found; dz++) {
          const bucket = cells.get(
            key(item.clusterKey ?? item.role, cx + dx, cy + dy, cz + dz),
          );
          if (!bucket) continue;
          for (
            let index = Math.max(0, bucket.length - 16);
            index < bucket.length;
            index++
          ) {
            const group = bucket[index];
            const first = group[0];
            if (
              group.length >= 4 ||
              Math.abs(first.pan - item.pan) > 0.15 ||
              first.offset !== item.offset
            )
              continue;
            if (
              timeLimit &&
              Math.abs(first.eventTime - item.eventTime) >
                (item.role === "bolt_03" || item.role === "bolt_04"
                  ? 0.015
                  : 0.02)
            )
              continue;
            if (
              (first.x - item.x) ** 2 +
                (first.y - item.y) ** 2 +
                (first.z - item.z) ** 2 >
              radius * radius
            )
              continue;
            // At most four equal-strength inputs preserve the initial 2x amplitude ceiling.
            found = group;
            break;
          }
        }
    if (found) found.push(item);
    else {
      const group = [item];
      groups.push(group);
      const k = key(item.clusterKey ?? item.role, cx, cy, cz);
      if (!cells.has(k)) cells.set(k, []);
      cells.get(k).push(group);
    }
  }
  return groups;
}
