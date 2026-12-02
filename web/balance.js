export const COMBAT_TURN_CONFIG = Object.freeze({
  rate: 0.3,
  acceleration: 0.5,
});
export const MANEUVER_CONFIG = Object.freeze({
  yawRate: 0.8,
  pitchRate: 0.5,
  rollRate: 0.5,
  yawAcceleration: 0.8,
  pitchAcceleration: 0.5,
  rollAcceleration: 0.5,
  verticalRatio: 0.5,
  lateralRatio: 0.25,
  lateralAccelRatio: 0.5,
  auxiliaryRatio: 0.3,
  pitchAngle: 25,
  rollAngle: 15,
  accelerationTime: 2,
  brakeTime: 0.5,
  normalBrakeTime: 1,
  reverseTime: 2,
});
export function deriveManeuver(speed, reverse) {
  const c = MANEUVER_CONFIG;
  return Object.freeze({
    max_reverse_speed: reverse,
    max_lateral_speed: speed * c.lateralRatio,
    lateral_acceleration: (speed / c.accelerationTime) * c.lateralAccelRatio,
    max_auxiliary_speed: speed * c.auxiliaryRatio,
    max_vertical_speed: speed * c.verticalRatio,
    forward_acceleration: speed / c.accelerationTime,
    reverse_acceleration: reverse / c.reverseTime,
    brake_deceleration: speed / c.brakeTime,
    normal_brake_deceleration: speed / c.normalBrakeTime,
    vertical_acceleration: (speed * c.verticalRatio) / c.accelerationTime,
    max_yaw_rate: c.yawRate,
    max_yaw_acceleration: c.yawAcceleration,
    max_pitch_acceleration: c.pitchAcceleration,
    max_roll_acceleration: c.rollAcceleration,
    max_pitch_rate: c.pitchRate,
    max_roll_rate: c.rollRate,
    max_pitch_angle: c.pitchAngle,
    max_roll_angle: c.rollAngle,
    max_pitch_radians: (c.pitchAngle * Math.PI) / 180,
    max_roll_radians: (c.rollAngle * Math.PI) / 180,
    attitude_recovery_rate: c.pitchRate,
  });
}
export function parseBalanceCSV(text, file) {
  const rows = [];
  let row = [],
    field = "",
    quoted = false,
    closed = false;
  for (let i = 0, input = text.replace(/^\uFEFF/, ""); i < input.length; i++) {
    const c = input[i];
    if (quoted) {
      if (c === '"') {
        if (input[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          quoted = false;
          closed = true;
        }
      } else field += c;
      continue;
    }
    if (closed && !",\r\n".includes(c)) throw Error(file + ": 따옴표 오류");
    if (c === '"') {
      if (field || closed) throw Error(file + ": 따옴표 오류");
      quoted = true;
    } else if (c === ",") {
      row.push(field);
      field = "";
      closed = false;
    } else if (c === "\r" || c === "\n") {
      if (c === "\r" && input[i + 1] === "\n") i++;
      row.push(field);
      if (row.some(Boolean)) rows.push(row);
      row = [];
      field = "";
      closed = false;
    } else field += c;
  }
  if (quoted) throw Error(file + ": 따옴표 미종료");
  if (field || row.length) {
    row.push(field);
    rows.push(row);
  }
  const header = rows.shift(),
    required = {
      ships: [
        "ship_id",
        "display_name",
        "model_path",
        "max_hp",
        "max_shield",
        "forward_speed",
        "price",
        "enabled",
        "max_reverse_speed",
      ],
      ship_weapons: [
        "ship_id",
        "weapon_id",
        "weapon_type_id",
        "mount_kind",
        "muzzle_count",
      ],
      weapon_types: [
        "weapon_type_id",
        "display_name",
        "effect_type",
        "damage_per_round",
        "cooldown_sec",
        "range",
        "ray_duration_sec",
        "ray_interval_sec",
      ],
      game_rules: ["rule_id", "value", "description"],
    }[file];
  if (
    !header ||
    new Set(header).size !== header.length ||
    required.some((x) => !header.includes(x))
  )
    throw Error(file + ": 필수 헤더 누락 또는 중복");
  return rows.map((r, i) => {
    if (r.length !== header.length)
      throw Error(file + ": " + (i + 2) + "행 열 수 오류");
    return Object.fromEntries(header.map((h, j) => [h, r[j]]));
  });
}
export function validateBalanceTables(tables, fixedDt) {
  const unique = (rows, key) => {
    let ids = new Set();
    for (const r of rows) {
      const id = key(r);
      if (!id || ids.has(id)) throw Error("식별자 누락 또는 중복: " + id);
      ids.add(id);
    }
    return ids;
  };
  const ships = unique(tables.ships, (r) => r.ship_id),
    typeids = unique(tables.weapon_types, (r) => r.weapon_type_id);
  unique(tables.ship_weapons, (r) =>
    r.ship_id && r.weapon_id ? r.ship_id + ":" + r.weapon_id : "",
  );
  unique(tables.game_rules, (r) => r.rule_id);
  const number = (r, k, zero = false, int = false) => {
    const t = r[k],
      v = Number(t);
    if (
      t === undefined ||
      t.trim() === "" ||
      !Number.isFinite(v) ||
      (zero ? v < 0 : v <= 0) ||
      (int && !Number.isSafeInteger(v))
    )
      throw Error(
        (r.ship_id || r.weapon_type_id || r.rule_id) + ": " + k + " 값 오류",
      );
    return v;
  };
  for (const r of tables.ships)
    if (
      !/^(D|LC)\d{2}$/.test(r.ship_id) ||
      !["true", "false"].includes((r.enabled || "").toLowerCase()) ||
      !r.model_path ||
      r.model_path.includes("..") ||
      /[\\/:]/.test(r.model_path)
    )
      throw Error("함선 설정 오류: " + r.ship_id);
  for (const r of tables.ship_weapons) {
    if (
      !ships.has(r.ship_id) ||
      !/^W\d{2}$/.test(r.weapon_id) ||
      !["turret", "fixed", "barrel_only"].includes(r.mount_kind)
    )
      throw Error("포 설정 오류: " + r.ship_id + "/" + r.weapon_id);
    number(r, "muzzle_count", false, true);
    if (r.weapon_type_id && !typeids.has(r.weapon_type_id))
      throw Error("미등록 포 유형: " + r.weapon_type_id);
  }
  const types = new Map(
    tables.weapon_types.map((r) => {
      if (!/^[A-Z0-9_]+$/.test(r.weapon_type_id))
        throw Error("포 유형 ID 오류");
      const effect = (r.effect_type || "").trim().toUpperCase();
      if (!["BOLT", "RAY"].includes(effect))
        throw Error(
          r.weapon_type_id + ": effect_type은 BOLT 또는 RAY여야 합니다.",
        );
      const damage = number(r, "damage_per_round", false, true),
        cooldown = number(r, "cooldown_sec"),
        range = number(r, "range");
      let durationTicks = 0,
        intervalTicks = 0;
      if (effect === "RAY") {
        const duration = number(r, "ray_duration_sec"),
          interval = number(r, "ray_interval_sec"),
          ticks = (x) => {
            const value = x / fixedDt,
              rounded = Math.round(value);
            if (
              rounded < 1 ||
              !Number.isSafeInteger(rounded) ||
              Math.abs(value - rounded) > 1e-8
            )
              throw Error(
                r.weapon_type_id +
                  ": 광선 시간은 고정 틱의 정수 배여야 합니다.",
              );
            return rounded;
          };
        durationTicks = ticks(duration);
        intervalTicks = ticks(interval);
        if (cooldown + 1e-9 < duration)
          throw Error(
            r.weapon_type_id +
              ": 재사용 시간은 광선 지속 시간 이상이어야 합니다.",
          );
      } else if (
        (r.ray_duration_sec || "").trim() ||
        (r.ray_interval_sec || "").trim()
      )
        throw Error(r.weapon_type_id + ": BOLT에 광선 시간은 비워야 합니다.");
      return [
        r.weapon_type_id,
        Object.freeze({
          id: r.weapon_type_id,
          effect,
          damage,
          cooldown,
          range,
          durationTicks,
          intervalTicks,
        }),
      ];
    }),
  );
  const enabled = tables.ships.filter(
    (r) => (r.enabled || "").toLowerCase() === "true",
  );
  if (!enabled.length)
    throw Error(
      "활성 함선이 없습니다. CSV에서 함선 능력치와 포 유형을 지정하세요.",
    );
  const r = enabled.find((r) => r.ship_id === "LC01");
  if (!r) throw Error("시작 함선 LC01이 비활성입니다.");
  const shipSpecs = new Map();
  for (const row of tables.ships) {
    const keys = [
      "max_hp",
      "max_shield",
      "forward_speed",
      "price",
      "max_reverse_speed",
    ];
    if (!keys.every((k) => String(row[k] ?? "").trim() !== "")) {
      if (enabled.includes(row))
        throw Error(row.ship_id + ": 함선 능력치가 누락되었습니다.");
      continue;
    }
    const speed = number(row, "forward_speed"),
      spec = {
        id: row.ship_id,
        display_name: row.display_name || row.ship_id,
        enabled: enabled.includes(row),
        max_hp: number(row, "max_hp", false, true),
        max_shield: number(row, "max_shield", true, true),
        forward_speed: speed,
        price: number(row, "price", false, true),
        model_path: row.model_path,
        maneuver: deriveManeuver(speed, number(row, "max_reverse_speed")),
      };
    shipSpecs.set(row.ship_id, Object.freeze(spec));
  }
  const ship = shipSpecs.get("LC01"),
    mountsByShip = new Map();
  for (const row of enabled) mountsByShip.set(row.ship_id, new Map());
  for (const mount of tables.ship_weapons) {
    const target = mountsByShip.get(mount.ship_id);
    if (!target) continue;
    if (!mount.weapon_type_id || !types.has(mount.weapon_type_id))
      throw Error(
        mount.ship_id + "/" + mount.weapon_id + ": 포 유형을 지정하세요.",
      );
    target.set(
      mount.weapon_id,
      Object.freeze({
        type: types.get(mount.weapon_type_id),
        kind: mount.mount_kind,
        muzzles: number(mount, "muzzle_count", false, true),
      }),
    );
  }
  for (const [id, entries] of mountsByShip)
    if (!entries.size) throw Error(id + " 포가 없습니다.");
  const mounts = mountsByShip.get("LC01");
  const ruleRows = new Map(tables.game_rules.map((r) => [r.rule_id, r])),
    rules = {};
  for (const k of [
    "score_interval_sec",
    "zone_income",
    "home_base_income",
    "home_owned_factor",
    "home_maximum_factor",
    "capture_normal_sec",
    "capture_enhanced_sec",
    "capture_home_sec",
    "shield_regen_per_sec",
    "enhanced_shield_multiplier",
    "home_shield_multiplier",
    "enhanced_combat_shield_efficiency",
    "home_combat_shield_efficiency",
    "home_hull_regen_per_sec",
    "repair_delay_sec",
    "max_owned",
    "victory_score",
  ]) {
    const r = ruleRows.get(k);
    if (!r) throw Error("득점 규칙 누락: " + k);
    rules[k] = number(
      r,
      "value",
      [
        "enhanced_combat_shield_efficiency",
        "home_combat_shield_efficiency",
      ].includes(k),
      ["max_owned", "victory_score"].includes(k),
    );
  }
  if (
    rules.enhanced_combat_shield_efficiency > 1 ||
    rules.home_combat_shield_efficiency > 1
  )
    throw Error("전투 중 회복 효율은 1 이하여야 합니다.");
  if (
    Math.abs(
      rules.score_interval_sec / fixedDt -
        Math.round(rules.score_interval_sec / fixedDt),
    ) > 1e-8
  )
    throw Error("득점 주기는 고정 틱의 정수 배여야 합니다.");
  return Object.freeze({
    ship,
    shipSpecs,
    mounts,
    mountsByShip,
    rules: Object.freeze(rules),
    maxRange: Math.max(
      ...[...mountsByShip.values()].flatMap((entries) =>
        [...entries.values()].map((m) => m.type.range),
      ),
    ),
  });
}
export async function loadBalance(fixedDt) {
  const tables = {};
  await Promise.all(
    ["ships", "ship_weapons", "weapon_types", "game_rules"].map(async (n) => {
      const r = await fetch("../data/balance/" + n + ".csv", {
        cache: "no-store",
      });
      if (!r.ok) throw Error(n + ".csv 로딩 실패");
      tables[n] = parseBalanceCSV(await r.text(), n);
    }),
  );
  return validateBalanceTables(tables, fixedDt);
}
