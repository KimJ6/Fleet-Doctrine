import * as THREE from "three";
export function createTactics({
  vec,
  axes,
  CONFIG,
  ENCOUNTER_CONFIG,
  BATTLEFIELD,
  ShipSpatialIndex,
  insideBattlefield,
  effectiveSpacing,
  facing,
  rawSlots,
  fleetManeuverLimits,
  validPoint,
  chooseDefenseRotation,
  slots,
  resetEncounter,
  assignSlots,
  rawSlotsInOrder,
  segmentSphere,
  SPACING_LEVELS,
  lineOperation,
  lineDistanceSq,
  lineLimit,
  getBalance,
}) {
  function fleetBounds(f) {
    const box = new THREE.Box3().makeEmpty();
    let count = 0;
    for (const ship of f.ships)
      if (ship.alive && ship.fieldActive !== false) {
        box.expandByPoint(ship.position);
        count++;
      }
    if (!count) return null;
    const center = box.getCenter(vec());
    let radius = 0;
    for (const s of f.ships)
      if (s.alive && s.fieldActive !== false)
        radius = Math.max(
          radius,
          center.distanceTo(s.position) + (s.collisionRadius ?? 1.1),
        );
    return { center, radius, box };
  }
  const TACTICAL_CONFIG = Object.freeze({
    rearDot: 0.5,
    rearSamples: 3,
    rearDelay: 1,
    routeTimeout: 45,
    exitMargin: 3,
    groupRadius: 18,
  });
  function segmentBoxInterval(a, b, box) {
    let lo = 0,
      hi = 1;
    for (const axis of axes) {
      const d = b[axis] - a[axis];
      if (Math.abs(d) < 1e-12) {
        if (a[axis] < box.min[axis] || a[axis] > box.max[axis]) return null;
        continue;
      }
      let t1 = (box.min[axis] - a[axis]) / d,
        t2 = (box.max[axis] - a[axis]) / d;
      if (t1 > t2) [t1, t2] = [t2, t1];
      lo = Math.max(lo, t1);
      hi = Math.min(hi, t2);
      if (lo > hi) return null;
    }
    return [lo, hi];
  }
  function segmentIntersectsBox(a, b, box) {
    return segmentBoxInterval(a, b, box) !== null;
  }
  // Select a bounded local group ahead of the fleet; enemy hull orientation is irrelevant.
  function makeBreakthroughPlan(f, enemy) {
    const e = f.encounter,
      forward = vec(0, 0, 1).applyQuaternion(f.rotation).normalize(),
      spacing = effectiveSpacing(f.spacingLevels.x, "BREAKTHROUGH");
    const candidates = enemy.ships
      .filter((ship) => ship.alive)
      .map((ship) => ({ ship, delta: ship.position.clone().sub(f.anchor) }))
      .filter(
        (item) => item.delta.lengthSq() > 1e-10 && item.delta.dot(forward) >= 0,
      )
      .sort(
        (a, b) =>
          a.delta.lengthSq() - b.delta.lengthSq() ||
          a.ship.id.localeCompare(b.ship.id),
      );
    if (!candidates.length) {
      e.reason = "전방에서 돌파 대상을 찾지 못했습니다.";
      return false;
    }
    const groupRadius = Math.max(12, spacing * 1.5);
    let lastReason = "전장 안에 돌파 경로가 없습니다.";
    for (const { ship: seed } of candidates) {
      const members = candidates
        .filter(
          (item) =>
            item.ship.position.distanceToSquared(seed.position) <=
            groupRadius * groupRadius,
        )
        .map((item) => item.ship);
      const regionMargin = Math.max(1.1, spacing * 0.5),
        box = new THREE.Box3()
          .setFromPoints(members.map((ship) => ship.position))
          .expandByScalar(regionMargin),
        center = box.getCenter(vec()),
        axis = center.clone().sub(f.anchor);
      if (axis.lengthSq() < 1e-10) {
        lastReason = "돌파 방향을 정할 수 없습니다.";
        continue;
      }
      axis.normalize();
      if (axis.dot(forward) < -1e-9) {
        lastReason = "전방에 유효한 돌파 방향이 없습니다.";
        continue;
      }
      const half = box.getSize(vec()).multiplyScalar(0.5),
        extent =
          Math.abs(axis.x) * half.x +
          Math.abs(axis.y) * half.y +
          Math.abs(axis.z) * half.z;
      const entry = center.clone().addScaledVector(axis, -extent),
        layers = Math.floor(
          (Math.sqrt(8 * Math.max(0, f.ships.length - 1) + 1) - 1) / 2,
        ),
        tail = Math.max(4, layers * spacing),
        exit = center.clone().addScaledVector(axis, extent + tail + 3);
      if (
        !insideBattlefield(exit) ||
        !segmentIntersectsBox(f.anchor, exit, box)
      ) {
        lastReason = "전장 안에 돌파 경로가 없습니다.";
        continue;
      }
      // At the exit every allocated slot must fit; never clamp individual slots.
      let up = vec(0, 1, 0);
      if (Math.abs(axis.dot(up)) > 0.999) up = vec(1, 0, 0);
      const targetRotation = facing(axis, up),
        inverse = f.rotation.clone().invert(),
        current = rawSlots(f);
      let fits = true;
      for (let i = 0; i < f.ships.length; i++) {
        if (!f.ships[i].alive) continue;
        const point = current[i]
            .clone()
            .sub(f.anchor)
            .applyQuaternion(inverse)
            .applyQuaternion(targetRotation)
            .add(exit),
          radius = f.ships[i].collisionRadius ?? 1.1;
        if (
          axes.some(
            (a) =>
              point[a] - radius < BATTLEFIELD.min[a] ||
              point[a] + radius > BATTLEFIELD.max[a],
          )
        ) {
          fits = false;
          break;
        }
      }
      if (!fits) {
        lastReason = "전장 안에 진형이 통과할 공간이 없습니다.";
        continue;
      }
      const timeLimit = Math.max(
        20,
        8 +
          (1.5 * f.anchor.distanceTo(exit)) /
            Math.max(
              0.1,
              (fleetManeuverLimits(f)?.cruise ?? CONFIG.shipSpeed) * 0.5,
            ),
      );
      e.breakthrough = {
        phase: "FORMATION",
        axis,
        entry,
        exit,
        box,
        targetIds: members.map((ship) => ship.id),
        groupRadius,
        regionMargin,
        previous: f.anchor.clone(),
        entered: false,
        time: 0,
        timeLimit,
        readyTime: 0,
        targetOrigin: center.clone(),
        targetMissTime: 0,
        shipPrevious: new Map(),
        shipStart: new Map(),
        traversed: new Set(),
      };
      return true;
    }
    e.reason = lastReason;
    return false;
  }
  function localBreakthroughBounds(enemy, plan, fallback) {
    if (!plan.targetIds) return fallback;
    const ids = new Set(plan.targetIds),
      members = enemy.ships.filter((ship) => ship.alive && ids.has(ship.id));
    if (!members.length) return null;
    return {
      box: new THREE.Box3().setFromPoints(members.map((ship) => ship.position)),
    };
  }
  function updateBreakthrough(
    f,
    enemy,
    enemyBounds,
    dt,
    scan,
    constrained = false,
  ) {
    const e = f.encounter,
      b = e.breakthrough;
    if (b.phase !== "FORMATION") b.time += dt;
    const localBounds = localBreakthroughBounds(enemy, b, enemyBounds);
    if (!localBounds) {
      e.reason = "돌파 대상이 소멸했습니다.";
      return false;
    }
    enemyBounds = localBounds;
    if (b.time > b.timeLimit) {
      e.reason = "돌파 준비 또는 이동이 지연되었습니다.";
      return false;
    }
    if (b.phase === "FORMATION") {
      e.target = f.tacticalAnchor ?? f.anchor;
      e.face = b.axis;
      const reachable = (ship) => {
        const axis = b.axis.clone(),
          h = Math.hypot(axis.x, axis.z),
          limit = THREE.MathUtils.degToRad(ship.maneuver.max_pitch_angle),
          pitch = THREE.MathUtils.clamp(Math.atan2(axis.y, h), -limit, limit);
        if (h < 1e-8) {
          axis.copy(f.lastHorizontal);
          axis.multiplyScalar(Math.cos(pitch));
          axis.y = Math.sin(pitch);
        } else {
          axis.x = (axis.x / h) * Math.cos(pitch);
          axis.z = (axis.z / h) * Math.cos(pitch);
          axis.y = Math.sin(pitch);
        }
        return axis;
      };
      const aligned =
        !constrained ||
        f.ships
          .filter((s) => s.alive)
          .every(
            (s) =>
              vec(0, 0, 1).applyQuaternion(s.rotation).dot(reachable(s)) >=
                Math.cos(THREE.MathUtils.degToRad(20)) &&
              Math.max(
                Math.abs(s.yawVelocity || 0),
                Math.abs(s.pitchVelocity || 0),
                Math.abs(s.rollVelocity || 0),
              ) <= 0.05,
          );
      const safe = f.ships
        .filter((s) => s.alive)
        .every((s) => !s.yieldState && !s.blockedBy && !s.recoveryCommand);
      b.readyTime =
        f.assembly?.phase === "READY" && safe && aligned ? b.readyTime + dt : 0;
      if (b.readyTime >= 0.3) {
        b.phase = "CHARGE";
        b.previous.copy(f.anchor);
        for (const ship of f.ships)
          if (ship.alive) {
            b.shipPrevious.set(ship.id, ship.position.clone());
            b.shipStart.set(ship.id, ship.position.clone());
          }
      }
    }
    if (b.phase === "CHARGE" || b.phase === "TRANSIT") {
      e.target = b.exit;
      e.face = b.axis;
      if (scan && !b.entered) {
        const targetCenter = enemyBounds.box.getCenter(vec()),
          origin = b.targetOrigin || b.box.getCenter(vec()),
          shift = targetCenter.sub(origin);
        shift.addScaledVector(b.axis, -shift.dot(b.axis));
        const half = b.box.getSize(vec()).multiplyScalar(0.5),
          threshold = Math.max(10, half.length());
        b.targetMissTime =
          shift.length() > threshold
            ? (b.targetMissTime || 0) + dt * ENCOUNTER_CONFIG.scanTicks
            : 0;
        if (b.targetMissTime >= 1) {
          e.reason = "적이 돌파 경로에서 이탈했습니다.";
          return false;
        }
      }
      b.previous.copy(f.anchor);
      const alive = f.ships.filter((s) => s.alive),
        liveBox = enemyBounds.box
          .clone()
          .expandByScalar(2 * (b.regionMargin ?? 1.1));
      const targetNow = enemyBounds.box.getCenter(vec()),
        targetOrigin = b.targetOrigin || b.box.getCenter(vec()),
        halfOriginal = b.box.getSize(vec()).multiplyScalar(0.5);
      const axialExtent =
        Math.abs(b.axis.x) * halfOriginal.x +
        Math.abs(b.axis.y) * halfOriginal.y +
        Math.abs(b.axis.z) * halfOriginal.z;
      // A planned region is useful for small evasive motion, but cannot prove passage once
      // the target has moved far along the charge axis; then only its live region counts.
      const targetShift = targetNow.sub(targetOrigin),
        axialShift = targetShift.dot(b.axis),
        lateralShift = targetShift
          .clone()
          .addScaledVector(b.axis, -axialShift)
          .length();
      const plannedRegionValid =
        Math.abs(axialShift) <= Math.max(6, axialExtent + 2) &&
        lateralShift <= Math.max(10, halfOriginal.length());
      for (const ship of alive) {
        const previous = b.shipPrevious.get(ship.id) || ship.position,
          start = b.shipStart.get(ship.id) || ship.position;
        if (!b.shipStart.has(ship.id)) b.shipStart.set(ship.id, start.clone());
        const progress = ship.position.clone().sub(start).dot(b.axis),
          step = ship.position.clone().sub(previous).dot(b.axis);
        if (
          progress >= 0.5 &&
          step > 1e-8 &&
          ((plannedRegionValid &&
            segmentIntersectsBox(previous, ship.position, b.box)) ||
            segmentIntersectsBox(previous, ship.position, liveBox))
        )
          b.traversed.add(ship.id);
        b.shipPrevious.set(ship.id, ship.position.clone());
      }
      b.entered = alive.some((ship) => b.traversed.has(ship.id));
      if (b.entered) b.phase = "TRANSIT";
      const center = b.box.getCenter(vec()),
        half = b.box.getSize(vec()).multiplyScalar(0.5),
        extent =
          Math.abs(b.axis.x) * half.x +
          Math.abs(b.axis.y) * half.y +
          Math.abs(b.axis.z) * half.z;
      if (
        b.entered &&
        alive.length &&
        alive.every(
          (ship) =>
            ship.position.clone().sub(center).dot(b.axis) > extent &&
            ship.position.clone().sub(b.shipStart.get(ship.id)).dot(b.axis) >=
              0.5,
        )
      ) {
        e.reason = "돌파 완료";
        return false;
      }
      if (f.anchor.distanceTo(b.exit) < 0.2 && f.velocity.length() < 0.2) {
        e.reason = b.entered
          ? "돌파 완료 조건을 충족하지 못했습니다."
          : "적 영역에 진입하지 못했습니다.";
        return false;
      }
    }
    return true;
  }
  function shipWeaponRange(ship) {
    if (ship.weapons?.length) {
      let maximum = 0;
      for (const weapon of ship.weapons) {
        const range = weapon.range ?? weapon.balance?.range;
        if (Number.isFinite(range) && range > maximum) maximum = range;
      }
      return maximum;
    }
    return getBalance()?.maxRange ?? CONFIG.weaponRange;
  }
  function recognitionRange(f) {
    const duration = Math.max(4, f.size.length() / (CONFIG.shipSpeed * 0.5)),
      t = duration + 0.2 + CONFIG.dt;
    return (
      (getBalance()?.maxRange ?? CONFIG.weaponRange) +
      2 * (fleetManeuverLimits(f)?.cruise ?? 0) * t +
      4
    );
  }
  function updateEncounters(state, dt, movementIndex) {
    if (
      state.fleets.every(
        (f) => !f.encounter.active && f.tactics.policy === "COLUMN",
      )
    )
      return;
    const bounds = new Map(state.fleets.map((f) => [f.id, fleetBounds(f)])),
      byId = new Map(state.fleets.map((f) => [f.id, f]));
    const scan =
      Math.round(state.time / CONFIG.dt) % ENCOUNTER_CONFIG.scanTicks === 0;
    const fleetIndex =
      scan &&
      state.fleets.some(
        (f) => !f.encounter.active && f.tactics.policy !== "COLUMN",
      )
        ? new ShipSpatialIndex(
            state.fleets
              .filter((f) => bounds.get(f.id))
              .map((f) => ({
                id: f.id,
                position: bounds.get(f.id).center,
                collisionRadius: bounds.get(f.id).radius,
              })),
          )
        : null;
    const distance = (a, b) =>
      Math.max(0, a.center.distanceTo(b.center) - a.radius - b.radius);
    for (const f of state.fleets) {
      if (f.jump?.phase === "CHARGING") continue;
      const e = f.encounter,
        own = bounds.get(f.id);
      if (f.assembly?.phase === "ASSEMBLE") continue;
      if (!own) {
        if (e.active) resetEncounter(f);
        continue;
      }
      if (e.active && e.revision !== f.tactics.revision) {
        resetEncounter(f);
        continue;
      }
      if (!e.active) {
        if (state.time < (e.retryAt || 0)) continue;
        if (f.tactics.policy === "COLUMN" || !fleetIndex) continue;
        const recognition = recognitionRange(f),
          box = own.box.clone().expandByScalar(recognition + own.radius),
          forward =
            f.tactics.policy === "BREAKTHROUGH"
              ? vec(0, 0, 1).applyQuaternion(f.rotation)
              : null,
          lineRange = f.tactics.policy === "LINE" ? lineOperation(f).range : 0;
        let selected = null,
          selectedDistance = Infinity;
        for (const item of fleetIndex.query(box.min, box.max)) {
          const other = byId.get(item.id),
            otherBounds = bounds.get(item.id);
          if (!other || other.team === f.team || !otherBounds) continue;
          const d = distance(own, otherBounds);
          if (
            d > recognition ||
            d > selectedDistance ||
            (d === selectedDistance &&
              selected &&
              other.id.localeCompare(selected.id) >= 0)
          )
            continue;
          if (
            f.tactics.policy === "LINE" &&
            (lineRange <= 0 ||
              !other.ships.some(
                (ship) =>
                  ship.alive &&
                  ship.fieldActive !== false &&
                  lineDistanceSq(f, ship.position) <= (lineRange * 1.5) ** 2,
              ))
          )
            continue;
          if (
            forward &&
            !other.ships.some(
              (ship) =>
                ship.alive &&
                (ship.position.x - own.center.x) * forward.x +
                  (ship.position.y - own.center.y) * forward.y +
                  (ship.position.z - own.center.z) * forward.z >=
                  0,
            )
          )
            continue;
          selected = other;
          selectedDistance = d;
        }
        if (!selected) continue;
        e.active = true;
        e.enemyId = selected.id;
        e.policy = f.tactics.policy;
        e.revision = f.tactics.revision;
        e.anchorRevision = f.tactics.anchorRevision;
        e.outside = 0;
        e.arrived = false;
        e.mode = "HOLD";
        e.reason = "";
        e.retryAt = 0;
        e.breakthrough = null;
        e.lineEngaged = false;
        e.lineOffsets = null;
        e.contactLost = false;
        e.recognizedAt = state.time;
        e.recognizedRange = recognition;
        e.entryRadii = own.radius + bounds.get(e.enemyId).radius;
        e.threatEntered = false;
        e.defenseRotation = f.rotation.clone();
        if (e.policy === "POINT_DEFENSE") {
          const point = f.tactics.defenseAnchor || f.destinationIndex;
          e.defensePoint = point ? validPoint(point) : f.anchor.clone();
          e.defenseSource = f.tactics.defenseAnchor
            ? "USER"
            : point
              ? "AUTO"
              : "CURRENT";
          if (!chooseDefenseRotation(f, e.defensePoint)) {
            resetEncounter(f, {
              reason:
                "현재 배치 후보로는 선택한 거점에 원형 진형을 배치할 수 없습니다.",
              retryAt: state.time + 2,
            });
            continue;
          }
        }
      }
      if (
        e.policy === "POINT_DEFENSE" &&
        e.anchorRevision !== f.tactics.anchorRevision
      ) {
        const point = f.tactics.defenseAnchor || f.destinationIndex;
        e.defensePoint = point ? validPoint(point) : f.anchor.clone();
        e.defenseSource = f.tactics.defenseAnchor
          ? "USER"
          : point
            ? "AUTO"
            : "CURRENT";
        e.anchorRevision = f.tactics.anchorRevision;
        e.arrived = false;
        e.defenseReadyTime = 0;
        e.defenseBestError = Infinity;
        e.defenseBestHeadingError = Infinity;
        e.defenseStallTime = 0;
        e.defenseRosterKey = null;
        if (!chooseDefenseRotation(f, e.defensePoint)) {
          resetEncounter(f, {
            reason:
              "현재 배치 후보로는 선택한 거점에 원형 진형을 배치할 수 없습니다.",
            retryAt: state.time + 2,
          });
          continue;
        }
      }
      let enemy = bounds.get(e.enemyId),
        enemyFleet = byId.get(e.enemyId),
        gone = !enemy;
      if (!gone && scan) {
        let nearestSq = Infinity;
        const weaponRange = getBalance()?.maxRange ?? CONFIG.weaponRange,
          searchRadius = weaponRange + 10;
        // The enemy fleet is already known. Scan its live ships directly
        // instead of querying every spatial cell in a large fleet-sized box.
        const cell = movementIndex.cellSize,
          lo = own.box.min,
          hi = own.box.max,
          minX = Math.floor((lo.x - searchRadius) / cell),
          maxX = Math.floor((hi.x + searchRadius) / cell),
          minY = Math.floor((lo.y - searchRadius) / cell),
          maxY = Math.floor((hi.y + searchRadius) / cell),
          minZ = Math.floor((lo.z - searchRadius) / cell),
          maxZ = Math.floor((hi.z + searchRadius) / cell),
          candidates = [];
        for (const candidate of enemyFleet.ships) {
          if (!candidate.alive || candidate.fieldActive === false) continue;
          const p = candidate.position,
            r = candidate.collisionRadius ?? movementIndex.radius;
          if (
            Math.floor((p.x + r) / cell) >= minX &&
            Math.floor((p.x - r) / cell) <= maxX &&
            Math.floor((p.y + r) / cell) >= minY &&
            Math.floor((p.y - r) / cell) <= maxY &&
            Math.floor((p.z + r) / cell) >= minZ &&
            Math.floor((p.z - r) / cell) <= maxZ
          )
            candidates.push(candidate);
        }
        scanPairs: for (const ship of f.ships)
          if (ship.alive)
            for (const candidate of candidates) {
              nearestSq = Math.min(
                nearestSq,
                ship.position.distanceToSquared(candidate.position),
              );
              if (nearestSq <= weaponRange * weaponRange) break scanPairs;
            }
        if (nearestSq <= weaponRange * weaponRange && !e.threatEntered) {
          e.threatEntered = true;
          e.outside = 0;
        }
        e.contactLost = e.threatEntered
          ? nearestSq > searchRadius * searchRadius
          : own.center.distanceTo(enemy.center) - e.entryRadii >
            e.recognizedRange + 10;
      }
      if (!gone && e.contactLost) e.outside += dt;
      else if (!gone) e.outside = 0;
      if (e.policy === "POINT_DEFENSE") {
        e.target = e.defensePoint.clone();
        e.face = null;
        if (!e.arrived) {
          const goals = slots(f),
            living = f.ships
              .map((ship, i) => ({ ship, i }))
              .filter((x) => x.ship.alive);
          const headingError = Math.max(
            0,
            ...living.map(({ ship, i }) => {
              if (ship.combatPosture) return 0;
              const radial = goals[i].clone().sub(f.anchor);
              radial.y = 0;
              if (radial.lengthSq() < 1e-8) return 0;
              const bow = vec(0, 0, 1).applyQuaternion(ship.rotation);
              bow.y = 0;
              return bow.lengthSq() < 1e-8 ? Math.PI : bow.angleTo(radial);
            }),
          );
          const positionReady =
            f.anchor.distanceTo(e.defensePoint) <= CONFIG.arrivalDistance &&
            f.velocity.length() <= CONFIG.arrivalSpeed &&
            living.length > 0 &&
            living.every(
              ({ ship, i }) =>
                ship.position.distanceTo(goals[i]) <= 0.8 &&
                ship.velocity.length() <= 0.5,
            );
          {
            const ready = positionReady && headingError <= Math.acos(0.9);
            e.defenseReadyTime = ready ? (e.defenseReadyTime || 0) + dt : 0;
            e.arrived = ready && e.defenseReadyTime >= 0.3;
          }
          if (!e.arrived && living.length) {
            const key = living.map(({ ship }) => ship.id).join("|");
            const error =
              f.anchor.distanceTo(e.defensePoint) +
              living.reduce(
                (sum, { ship, i }) => sum + ship.position.distanceTo(goals[i]),
                0,
              ) /
                living.length;
            if (e.defenseRosterKey !== key) {
              e.defenseRosterKey = key;
              e.defenseBestError = Infinity;
              e.defenseBestHeadingError = Infinity;
              e.defenseStallTime = 0;
            }
            if (
              error < (e.defenseBestError ?? Infinity) - 1e-4 ||
              headingError < (e.defenseBestHeadingError ?? Infinity) - 1e-4
            ) {
              e.defenseBestError = Math.min(
                e.defenseBestError ?? Infinity,
                error,
              );
              e.defenseBestHeadingError = Math.min(
                e.defenseBestHeadingError ?? Infinity,
                headingError,
              );
              e.defenseStallTime = 0;
            } else e.defenseStallTime = (e.defenseStallTime || 0) + dt;
            if (e.defenseStallTime >= 15) {
              resetEncounter(f, {
                reason: "방어 거점 구축이 장시간 정체되었습니다.",
                retryAt: state.time + 2,
              });
              continue;
            }
          }
        }
      }
      if (
        e.policy === "POINT_DEFENSE" &&
        (gone || e.outside >= ENCOUNTER_CONFIG.grace)
      ) {
        // A single target disappearing must not release a defended point while another threat remains.
        const radius = (getBalance()?.maxRange ?? CONFIG.weaponRange) + 10,
          center = e.defensePoint;
        const alternatives = movementIndex
          .near(center, radius)
          .filter(
            (ship) =>
              ship.alive &&
              byId.get(ship.fleetId)?.team !== f.team &&
              ship.position.distanceToSquared(center) <= radius * radius,
          )
          .sort(
            (a, b) =>
              a.position.distanceToSquared(center) -
                b.position.distanceToSquared(center) ||
              a.id.localeCompare(b.id),
          );
        if (alternatives.length) {
          const chosen = alternatives[0];
          e.enemyId = chosen.fleetId;
          enemy = bounds.get(e.enemyId);
          enemyFleet = byId.get(e.enemyId);
          gone = !enemy;
          e.contactLost = false;
          e.outside = 0;
          e.threatEntered = true;
        }
      }
      if (e.policy === "LINE" && !gone && scan) {
        const op = lineOperation(f),
          reachable =
            op.range > 0 &&
            enemyFleet.ships.some(
              (ship) =>
                ship.alive &&
                ship.fieldActive !== false &&
                lineDistanceSq(f, ship.position) <= (op.range * 1.5 + 2) ** 2,
            );
        e.lineOutOfRange = !reachable;
      }
      if (e.policy === "LINE" && e.lineOutOfRange)
        e.lineOutside = (e.lineOutside ?? 0) + dt;
      else e.lineOutside = 0;
      if (e.policy === "LINE" && e.lineOutside >= ENCOUNTER_CONFIG.grace) {
        resetEncounter(f, { reason: "작전 범위 밖", retryAt: state.time + 2 });
        continue;
      }
      if (
        (gone || e.outside >= ENCOUNTER_CONFIG.grace) &&
        (e.policy !== "POINT_DEFENSE" || e.arrived)
      ) {
        resetEncounter(f, { reason: gone ? "조우 대상 소멸" : "조우 종료" });
        continue;
      }
      if (e.policy === "BREAKTHROUGH" && enemy) {
        if (!e.breakthrough && !makeBreakthroughPlan(f, enemyFleet)) {
          resetEncounter(f, { reason: e.reason, retryAt: state.time + 2 });
          continue;
        }
        if (!updateBreakthrough(f, enemyFleet, enemy, dt, scan, true)) {
          resetEncounter(f, { reason: e.reason, retryAt: state.time + 2 });
          continue;
        }
      }
      if (e.policy === "LINE" && enemy) {
        const toward = enemy.center.clone().sub(f.anchor);
        if (toward.lengthSq() > 1e-9) toward.normalize();
        else toward.copy(f.lastHorizontal);
        if (f.safetyStop) e.lineEngaged = true;
        if (e.lineEngaged && scan) {
          const any = f.ships.some((ship) => {
            const range = shipWeaponRange(ship);
            return (
              ship.alive &&
              range > 0 &&
              enemyFleet.ships.some(
                (other) =>
                  other.alive &&
                  ship.position.distanceToSquared(other.position) <=
                    (range + 2) ** 2,
              )
            );
          });
          if (!any) {
            e.lineEngaged = false;
            e.lineOffsets = null;
          }
        }
        e.target = e.lineEngaged
          ? (f.tacticalAnchor ?? f.anchor)
          : lineLimit(f, enemy.center);
        e.lineBoundary =
          !e.lineEngaged &&
          lineDistanceSq(f, enemy.center) >
            lineOperation(f).range ** 2 * 0.25 &&
          f.anchor.distanceToSquared(e.target) < 1;
        e.face = toward;
        if (scan && e.lineBoundary)
          e.lineNoShot = !f.ships.some(
            (ship) =>
              ship.alive &&
              ship.weapons?.some((w) =>
                enemyFleet.ships.some(
                  (other) =>
                    other.alive &&
                    other.fieldActive !== false &&
                    ship.position.distanceToSquared(other.position) <=
                      (w.range ?? 0) ** 2,
                ),
              ),
          );
        else if (!e.lineBoundary) e.lineNoShot = false;
        e.lineStall =
          e.lineBoundary && e.lineNoShot ? (e.lineStall ?? 0) + dt : 0;
        if (e.lineStall >= ENCOUNTER_CONFIG.grace) {
          resetEncounter(f, {
            reason: "작전 범위에서 사격 불가",
            retryAt: state.time + 2,
          });
          continue;
        }
        e.mode = e.lineEngaged ? "ENGAGE" : "APPROACH";
      }
    }
  }
  // Proximity uses the shared pre-movement snapshot and actual ship positions.
  const SAFETY_SEARCH = 36;
  // A local braking envelope is a tactical approximation, not a future safety proof.
  const COLUMN_STOP_CONFIG = Object.freeze({
    distance: 12,
    releaseMargin: 0.5,
    resumeScans: 3,
  });
  function updateColumnStop(f, index, snapshot, teams, scan) {
    const alive = f.ships.filter((s) => s.alive && snapshot.has(s.id));
    if (!alive.length) {
      f.safetyStop = false;
      f.columnMode = "TRAVEL";
      f.pathBlockId = null;
      return;
    }
    const reaction = ENCOUNTER_CONFIG.scanTicks * CONFIG.dt,
      maxEnemy = index.columnMaxSpeed ?? CONFIG.shipSpeed,
      maxOwn = Math.max(
        ...alive.map((s) =>
          Math.max(s.velocity.length(), s.forwardSpeed ?? CONFIG.shipSpeed),
        ),
      );
    const cruise =
        f.motionLimits?.cruise ??
        Math.min(...alive.map((s) => s.forwardSpeed)) * 0.8,
      maxTime =
        Math.max(
          ...alive.map(
            (s) =>
              Math.max(s.velocity.length(), cruise) /
              Math.max(
                0.001,
                s.maneuver?.brake_deceleration ?? CONFIG.acceleration,
              ),
          ),
        ) + reaction;
    if (
      scan ||
      !f.columnSafetyCandidates ||
      f.columnSafetyRosterVersion !== index.rosterVersion
    ) {
      const margin =
        COLUMN_STOP_CONFIG.distance +
        COLUMN_STOP_CONFIG.releaseMargin +
        (maxEnemy + maxOwn) * (maxTime + reaction) +
        2;
      const bounds = new THREE.Box3()
        .setFromPoints(alive.map((s) => snapshot.get(s.id)))
        .expandByScalar(margin);
      f.columnSafetyCandidates = index
        .query(bounds.min, bounds.max)
        .filter((s) => s.alive && teams.get(s.fleetId) !== f.team);
      f.columnSafetyRosterVersion = index.rosterVersion;
    }
    const enemies = f.columnSafetyCandidates;
    const route = f.destination.clone().sub(f.anchor),
      hasRoute = route.lengthSq() > CONFIG.arrivalDistance ** 2;
    if (hasRoute) route.normalize();
    let blocker = null;
    const goals = slots(f);
    for (const ship of alive) {
      const origin = snapshot.get(ship.id),
        speed = ship.velocity.length(),
        brake = Math.max(
          0.001,
          ship.maneuver?.brake_deceleration ?? CONFIG.acceleration,
        ),
        time = reaction + Math.max(speed, cruise) / brake;
      const shipIndex = f.ships.indexOf(ship),
        target = goals[shipIndex],
        intended = target.clone().sub(origin);
      if (ship.id === f.columnLeaderId) {
        if (intended.lengthSq() > 1e-6)
          intended.normalize().multiplyScalar(f.columnSpeed ?? cruise);
        else if (hasRoute) intended.copy(route).multiplyScalar(cruise);
      } else {
        const slotVelocity = f.slotReferenceVelocities?.[shipIndex];
        if (slotVelocity) intended.add(slotVelocity);
        intended.clampLength(0, ship.forwardSpeed ?? cruise);
      }
      for (const enemy of enemies) {
        if (!enemy.alive || teams.get(enemy.fleetId) === f.team) continue;
        const other = snapshot.get(enemy.id);
        if (!other) continue;
        const relative = other.clone().sub(origin),
          distance = relative.length();
        if (distance < 1e-8) {
          blocker = enemy.id;
          break;
        }
        const toward = relative.clone().multiplyScalar(1 / distance),
          actualClosing = ship.velocity.clone().sub(enemy.velocity).dot(toward),
          intentClosing = intended.clone().sub(enemy.velocity).dot(toward),
          closing = Math.max(actualClosing, intentClosing),
          limit =
            COLUMN_STOP_CONFIG.distance +
            (f.safetyStop ? COLUMN_STOP_CONFIG.releaseMargin : 0);
        const brakingClosing = enemy.velocity.clone().negate().dot(toward);
        if (
          closing <= 0.01 ||
          (intended.dot(toward) < 0 && intentClosing <= brakingClosing)
        )
          continue;
        const relativeVelocity = enemy.velocity.clone().sub(intended),
          denom = relativeVelocity.lengthSq(),
          closest =
            denom > 1e-9
              ? THREE.MathUtils.clamp(
                  -relative.dot(relativeVelocity) / denom,
                  0,
                  time,
                )
              : 0;
        const corridor = relative
          .clone()
          .addScaledVector(relativeVelocity, closest)
          .length();
        const ownToward = Math.max(0, ship.velocity.dot(toward)),
          enemyToward = Math.max(0, -enemy.velocity.dot(toward)),
          brakingTime = speed / brake,
          margin =
            ownToward * brakingTime * 0.5 +
            enemyToward * brakingTime +
            (ownToward + enemyToward) * reaction;
        if (
          (distance <= limit + margin || corridor <= limit) &&
          closest <= time
        ) {
          blocker = enemy.id;
          break;
        }
      }
      if (blocker) break;
    }
    if (blocker) {
      f.safetyStop = true;
      f.pathBlockId = blocker;
      f.columnSafetyReason = "BLOCKED";
      f.columnClearScans = 0;
      if (f.columnMode !== "HOLD") f.columnMode = "BRAKE";
    } else if (f.safetyStop) {
      if (scan) f.columnClearScans = (f.columnClearScans || 0) + 1;
      if (f.columnClearScans >= COLUMN_STOP_CONFIG.resumeScans) {
        f.safetyStop = false;
        f.pathBlockId = null;
        f.columnSafetyReason = "CLEAR";
        f.columnMode = "TRAVEL";
      }
    } else {
      f.pathBlockId = null;
      f.columnSafetyReason = "CLEAR";
      f.columnMode = "TRAVEL";
    }
  }
  const lineSafetyFleetCache = new WeakMap();
  function updateSafety(state, index, snapshot, dt) {
    const teams = state.roster.teamByFleet;
    const scan =
      Math.round(state.time / CONFIG.dt) % ENCOUNTER_CONFIG.scanTicks === 0;
    for (const f of state.fleets) {
      if (
        f.jump &&
        ["IN_TRANSIT", "ARRIVING", "RETURN_PENDING", "RETURN_WAIT"].includes(
          f.jump.phase,
        )
      )
        continue;
      if (f.jump?.phase === "CHARGING") {
        f.safetyStop = false;
        f.pathBlockId = null;
        continue;
      }
      if (f.tactics.policy === "COLUMN") {
        updateColumnStop(f, index, snapshot, teams, scan);
        continue;
      }
      if (f.tactics.policy !== "LINE") {
        f.safetyStop = false;
        f.pathBlockId = null;
        continue;
      }
      if (f.encounter.active && f.encounter.lineEngaged) {
        f.safetyStop = true;
        continue;
      }
      // Query the index once per fleet and scan; each ship then selects the
      // same intersecting spatial cells it would have queried on its own.
      const safetyTick = Math.round(state.time / CONFIG.dt);
      let shared = lineSafetyFleetCache.get(f);
      if (
        !shared ||
        scan ||
        safetyTick < shared.tick ||
        safetyTick - shared.tick >= ENCOUNTER_CONFIG.scanTicks ||
        shared.rosterVersion !== index.rosterVersion
      ) {
        const radius =
          SAFETY_SEARCH +
          2 *
            (index.columnMaxSpeed ?? CONFIG.shipSpeed) *
            ENCOUNTER_CONFIG.scanTicks *
            CONFIG.dt;
        const box = new THREE.Box3().makeEmpty();
        for (const s of f.ships)
          if (s.alive && s.fieldActive !== false && snapshot.has(s.id))
            box.expandByPoint(snapshot.get(s.id));
        const candidates = box.isEmpty()
          ? []
          : index.query(
              box.min.clone().addScalar(-radius),
              box.max.clone().addScalar(radius),
            );
        const n = index.cellSize;
        const records = [];
        for (const enemy of candidates) {
          if (teams.get(enemy.fleetId) === f.team) continue;
          const p = snapshot.get(enemy.id);
          if (!p) continue;
          const r = enemy.collisionRadius ?? index.radius;
          records.push({
            enemy,
            minX: Math.floor((p.x - r) / n),
            maxX: Math.floor((p.x + r) / n),
            minY: Math.floor((p.y - r) / n),
            maxY: Math.floor((p.y + r) / n),
            minZ: Math.floor((p.z - r) / n),
            maxZ: Math.floor((p.z + r) / n),
          });
        }
        shared = {
          radius,
          records,
          tick: safetyTick,
          rosterVersion: index.rosterVersion,
          generation: (shared?.generation ?? 0) + 1,
        };
        lineSafetyFleetCache.set(f, shared);
      }
      const separation = 24;
      const target = f.encounter.active ? f.encounter.target : f.destination,
        dir = target ? target.clone().sub(f.anchor) : vec();
      if (dir.lengthSq() > 1e-9) dir.normalize();
      let stop = false,
        blocking = null;
      for (const ship of f.ships) {
        if (!ship.alive || ship.fieldActive === false || !snapshot.has(ship.id))
          continue;
        const origin = snapshot.get(ship.id);
        if (
          !ship.safetyCandidates ||
          ship.safetyFleetGeneration !== shared.generation ||
          ship.safetyRosterVersion !== index.rosterVersion
        ) {
          const n = index.cellSize,
            r = shared.radius,
            minX = Math.floor((origin.x - r) / n),
            maxX = Math.floor((origin.x + r) / n),
            minY = Math.floor((origin.y - r) / n),
            maxY = Math.floor((origin.y + r) / n),
            minZ = Math.floor((origin.z - r) / n),
            maxZ = Math.floor((origin.z + r) / n);
          const list = ship.safetyCandidates ?? [];
          list.length = 0;
          for (const item of shared.records)
            if (
              item.maxX >= minX &&
              item.minX <= maxX &&
              item.maxY >= minY &&
              item.minY <= maxY &&
              item.maxZ >= minZ &&
              item.minZ <= maxZ
            )
              list.push(item.enemy);
          ship.safetyCandidates = list;
          ship.safetyFleetGeneration = shared.generation;
          ship.safetyRosterVersion = index.rosterVersion;
        }
        for (const enemy of ship.safetyCandidates) {
          if (
            !enemy.alive ||
            enemy.fieldActive === false ||
            !snapshot.has(enemy.id)
          )
            continue;
          if (teams.get(enemy.fleetId) === f.team) continue;
          const delta = snapshot
              .get(enemy.id)
              .clone()
              .sub(snapshot.get(ship.id)),
            distance = delta.length();
          if (distance < 1e-8) continue;
          const toward = delta.multiplyScalar(1 / distance),
            approach = dir.dot(toward);
          if (approach <= 0.02) continue;
          const ownClose = Math.max(0, ship.velocity.dot(toward)),
            enemyClose = Math.max(0, -enemy.velocity.dot(toward)),
            deceleration =
              ship.maneuver?.normal_brake_deceleration ??
              ship.maneuver?.brake_deceleration ??
              CONFIG.acceleration,
            brakingTime = ownClose / Math.max(0.001, deceleration),
            brake =
              (ownClose * ownClose) / (2 * deceleration) +
              enemyClose * brakingTime +
              (ownClose + enemyClose) * ENCOUNTER_CONFIG.scanTicks * CONFIG.dt;
          const limit = separation + (f.safetyStop ? 1 : 0) + brake;
          if (distance <= limit) {
            stop = true;
            blocking = enemy.id;
            break;
          }
        }
        if (stop) break;
      }
      f.safetyStop = stop;
      f.pathBlockId = f.tactics.policy === "COLUMN" && stop ? blocking : null;
    }
    return teams;
  }
  function updateLineOffsets(f, state, index, snapshot) {
    const e = f.encounter;
    if (!e.active || e.policy !== "LINE" || !e.lineEngaged) return;
    if (Math.round(state.time / CONFIG.dt) % ENCOUNTER_CONFIG.scanTicks !== 0)
      return;
    const enemy = state.roster.fleetById.get(e.enemyId);
    if (!enemy) return;
    e.lineOffsets ??= new Map();
    const forward = vec(0, 0, 1).applyQuaternion(f.rotation).normalize(),
      base = assignSlots(f, rawSlotsInOrder(f), false),
      inverse = f.rotation.clone().invert(),
      localBases = base.map((point) =>
        point.clone().sub(f.anchor).applyQuaternion(inverse),
      ),
      adjusted = base.map((point, i) =>
        point.clone().add(e.lineOffsets.get(f.ships[i].id) || vec()),
      ),
      localAdjusted = adjusted.map((point) =>
        point.clone().sub(f.anchor).applyQuaternion(inverse),
      );
    const ranges = getBalance()?.mounts
      ? [...getBalance().mounts.values()].map((m) => m.type.range)
      : [];
    const fallbackRange = ranges.length
      ? Math.max(...ranges)
      : (getBalance()?.maxRange ?? CONFIG.weaponRange);
    const pathClear = (ship, candidate) => {
      const from = snapshot.get(ship.id),
        duration = Math.min(
          4,
          from.distanceTo(candidate) /
            Math.max(0.1, (ship.forwardSpeed ?? CONFIG.shipSpeed) * 0.5),
        );
      for (const other of index.segment(from, candidate, CONFIG.spacing)) {
        if (other.id === ship.id || !other.alive || !snapshot.has(other.id))
          continue;
        const relative = from.clone().sub(snapshot.get(other.id)),
          end = candidate
            .clone()
            .sub(snapshot.get(other.id))
            .addScaledVector(other.velocity, -duration),
          radius =
            (ship.collisionRadius ?? 1.1) +
            (other.collisionRadius ?? 1.1) +
            0.2;
        if (relative.lengthSq() < radius * radius) {
          if (relative.dot(end.clone().sub(relative)) < 0) return false;
        } else if (segmentSphere(relative, end, vec(), radius) !== null)
          return false;
      }
      return true;
    };
    f.ships.forEach((ship, i) => {
      if (!ship.alive) return;
      let range = 0;
      for (const w of ship.weapons)
        range = Math.max(range, w.range ?? w.balance?.range ?? 0);
      if (!range) range = fallbackRange;
      const rangeSq = range * range;
      let current = e.lineOffsets.get(ship.id) || vec();
      const actual = ship.position;
      if (
        current.lengthSq() > 1e-10 &&
        (!pathClear(ship, base[i].clone().add(current)) ||
          (lineDistanceSq(f, f.anchor) >=
            Math.max(0, lineOperation(f).range * 0.5 - 2) ** 2 &&
            lineDistanceSq(f, base[i].clone().add(current)) >
              lineDistanceSq(f, base[i]) + 0.01))
      ) {
        e.lineOffsets.delete(ship.id);
        current = vec();
        adjusted[i].copy(base[i]);
        localAdjusted[i].copy(localBases[i]);
        f.slotVelocityHistory = null;
      }
      if (
        enemy.ships.some(
          (o) => o.alive && actual.distanceToSquared(o.position) <= rangeSq,
        )
      )
        return;
      const inward = f.anchor.clone().sub(base[i]);
      inward.addScaledVector(forward, -inward.dot(forward));
      if (inward.lengthSq() > 1e-8) inward.normalize();
      let best = null,
        bestCost = Infinity;
      for (const other of enemy.ships) {
        if (!other.alive) continue;
        for (const shift of [
          0,
          SPACING_LEVELS[f.spacingLevels.x] * 0.25,
          SPACING_LEVELS[f.spacingLevels.x] * 0.5,
        ]) {
          const lateral = inward.clone().multiplyScalar(shift),
            v = other.position.clone().sub(base[i]).sub(lateral),
            along = v.dot(forward),
            side = v.clone().addScaledVector(forward, -along),
            sideSq = side.lengthSq();
          if (along <= 0 || sideSq >= rangeSq) continue;
          const advance = Math.max(
            0,
            along - Math.sqrt(rangeSq - sideSq) + 0.25,
          );
          if (advance > 10) continue;
          const offset = lateral.addScaledVector(forward, advance),
            cost = offset.lengthSq() + offset.distanceToSquared(current) * 0.1;
          if (cost >= bestCost) continue;
          const candidate = base[i].clone().add(offset);
          if (!insideBattlefield(candidate)) continue;
          if (
            lineDistanceSq(f, f.anchor) >=
              Math.max(0, lineOperation(f).range * 0.5 - 2) ** 2 &&
            lineDistanceSq(f, candidate) > lineDistanceSq(f, base[i]) + 0.01
          )
            continue;
          let valid = true;
          const localBase = localBases[i],
            localCandidate = candidate
              .clone()
              .sub(f.anchor)
              .applyQuaternion(inverse);
          for (let j = 0; j < f.ships.length; j++) {
            if (i === j || !f.ships[j].alive) continue;
            const neighbor = adjusted[j],
              neighborBase = localBases[j],
              neighborLocal = localAdjusted[j];
            if (
              candidate.distanceToSquared(neighbor) <
              CONFIG.spacing * CONFIG.spacing
            ) {
              valid = false;
              break;
            }
            for (const axis of ["x", "y"]) {
              const delta = localBase[axis] - neighborBase[axis];
              if (
                Math.abs(delta) > 1e-5 &&
                (localCandidate[axis] - neighborLocal[axis]) * delta < 0
              ) {
                valid = false;
                break;
              }
            }
            if (!valid) break;
          }
          if (!valid) continue;
          if (!pathClear(ship, candidate)) continue;
          if (cost < bestCost) {
            bestCost = cost;
            best = offset;
          }
        }
      }
      if (best && best.distanceTo(current) > 0.25) {
        e.lineOffsets.set(ship.id, best);
        adjusted[i].copy(base[i]).add(best);
        localAdjusted[i]
          .copy(adjusted[i])
          .sub(f.anchor)
          .applyQuaternion(inverse);
      }
    });
  }

  // Predict intrusion into a charging ship's forward corridor from one shared snapshot.
  // The offset is temporary: it never mutates formation slots or player commands.
  function updateBreakthroughEvasion(state, index, snapshot) {
    const scan =
      Math.round(state.time / CONFIG.dt) % ENCOUNTER_CONFIG.scanTicks === 0;
    if (!scan) return;
    const fleetById = state.roster.fleetById;
    if (
      !state.fleets.some(
        (f) =>
          f.encounter.active &&
          ["CHARGE", "TRANSIT"].includes(f.encounter.breakthrough?.phase),
      )
    ) {
      for (const f of state.fleets)
        for (const ship of f.ships) ship.evasion = null;
      return;
    }
    const horizon = 24,
      clearance = 5;
    for (const fleet of state.fleets)
      for (const ship of fleet.ships) {
        if (!ship.alive || ship.fieldActive === false || !snapshot.has(ship.id))
          continue;
        const p = snapshot.get(ship.id),
          threats = [];
        for (const other of index.near(p, horizon)) {
          const source = fleetById.get(other.fleetId),
            otherCharge = source?.encounter?.breakthrough,
            ownCharge = fleet.encounter.breakthrough;
          if (!other.alive || !source || source.team === fleet.team) continue;
          const otherCharging =
            source.encounter.active &&
            otherCharge &&
            ["CHARGE", "TRANSIT"].includes(otherCharge.phase);
          const ownCharging =
            fleet.encounter.active &&
            ownCharge &&
            ["CHARGE", "TRANSIT"].includes(ownCharge.phase);
          if (!otherCharging && !ownCharging) continue;
          const origin = snapshot.get(other.id);
          if (!origin) continue;
          const axis = otherCharging ? otherCharge.axis : ownCharge.axis;
          const relative = otherCharging
            ? p.clone().sub(origin)
            : origin.clone().sub(p);
          const along = relative.dot(axis),
            lateral = p
              .clone()
              .sub(origin)
              .addScaledVector(axis, -p.clone().sub(origin).dot(axis));
          if (along < -4 || along > horizon) continue;
          const relativeVelocity = otherCharging
            ? ship.velocity
                .clone()
                .sub(
                  axis
                    .clone()
                    .multiplyScalar(fleetManeuverLimits(source)?.cruise ?? 0),
                )
            : other.velocity
                .clone()
                .sub(
                  axis
                    .clone()
                    .multiplyScalar(fleetManeuverLimits(fleet)?.cruise ?? 0),
                );
          const speedSq = relativeVelocity.lengthSq(),
            time =
              speedSq > 1e-8
                ? THREE.MathUtils.clamp(
                    -relative.dot(relativeVelocity) / speedSq,
                    0,
                    8,
                  )
                : 0;
          const closest = relative
            .clone()
            .addScaledVector(relativeVelocity, time);
          const alreadyAvoiding = ship.evasion?.threatId === other.id;
          if (
            !alreadyAvoiding &&
            closest.length() > clearance + (other.collisionRadius ?? 1.1)
          )
            continue;
          threats.push({ other, axis, along, lateral });
        }
        threats.sort(
          (a, b) => a.along - b.along || a.other.id.localeCompare(b.other.id),
        );
        const threat = threats[0];
        if (!threat) {
          ship.evasion = null;
          continue;
        }
        let direction =
          ship.evasion?.threatId === threat.other.id
            ? ship.evasion.direction.clone()
            : null;
        if (!direction) {
          direction = threat.lateral.clone();
          if (direction.lengthSq() < 0.04) {
            const canonical = threat.axis.clone();
            const first =
              [canonical.x, canonical.y, canonical.z].find(
                (v) => Math.abs(v) > 1e-8,
              ) || 1;
            if (first < 0) canonical.negate();
            direction = vec(0, 1, 0).cross(canonical);
            if (direction.lengthSq() < 1e-8)
              direction = vec(1, 0, 0).cross(canonical);
            if (ship.id.localeCompare(threat.other.id) < 0) direction.negate();
          }
          direction
            .addScaledVector(threat.axis, -direction.dot(threat.axis))
            .normalize();
          const cross = threat.axis.clone().cross(direction).normalize();
          const options = [
            direction,
            cross,
            direction.clone().negate(),
            cross.clone().negate(),
          ];
          let best = null,
            bestScore = -Infinity;
          for (let i = 0; i < options.length; i++) {
            const candidate = options[i],
              sample = p.clone().addScaledVector(candidate, clearance + 1);
            if (!insideBattlefield(sample)) continue;
            let safe = true,
              nearest = Infinity;
            for (const neighbor of index.near(sample, 4)) {
              if (
                neighbor.id === ship.id ||
                !neighbor.alive ||
                !snapshot.has(neighbor.id)
              )
                continue;
              const distance = sample.distanceTo(snapshot.get(neighbor.id));
              if (
                distance <
                (ship.collisionRadius ?? 1.1) +
                  (neighbor.collisionRadius ?? 1.1) +
                  0.2
              ) {
                safe = false;
                break;
              }
              nearest = Math.min(nearest, distance);
            }
            if (!safe) continue;
            const score =
              candidate.dot(direction) * 2 +
              Math.min(nearest, 12) * 0.05 -
              i * 1e-4;
            if (score > bestScore) {
              bestScore = score;
              best = candidate;
            }
          }
          if (!best) {
            ship.evasion = null;
            continue;
          }
          direction = best.clone();
        }
        const ownCharge =
          fleet.encounter.active &&
          ["CHARGE", "TRANSIT"].includes(fleet.encounter.breakthrough?.phase);
        const amount = ownCharge ? 3 : 6;
        ship.evasion = {
          threatId: threat.other.id,
          direction,
          offset: direction.clone().multiplyScalar(amount),
        };
      }
  }

  return {
    makeBreakthroughPlan,
    updateBreakthrough,
    updateEncounters,
    COLUMN_STOP_CONFIG,
    updateSafety,
    updateLineOffsets,
    updateBreakthroughEvasion,
  };
}
