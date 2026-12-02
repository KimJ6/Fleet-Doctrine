import * as THREE from "three";
export function createCombatManeuver({
  CONFIG,
  ENCOUNTER_CONFIG,
  vec,
  getRoster,
  lineOperation,
  lineDistanceSq,
  getBalance,
}) {
  // Aim is planned at scan cadence in the slot frame; actual angular speed remains limited.
  function updateAimTargets(state, index, snapshot) {
    const tick = Math.round(state.time / CONFIG.dt),
      teams = getRoster(state).teamByFleet,
      range = getBalance()?.maxRange ?? CONFIG.weaponRange;
    const stableHash = (id) => {
      let hash = 0;
      for (let i = 0; i < id.length; i++)
        hash = (Math.imul(hash, 31) + id.charCodeAt(i)) >>> 0;
      return hash;
    };
    const activeShips = getRoster(state).liveShips,
      rosterKey = state.rosterVersion ?? 0;
    let maxSpeed = CONFIG.shipSpeed;
    for (const ship of activeShips)
      maxSpeed = Math.max(maxSpeed, ship.forwardSpeed ?? CONFIG.shipSpeed);
    for (const f of state.fleets) {
      if (f.jump?.phase === "CHARGING") continue;
      const alive = f.ships.filter(
        (ship) =>
          ship.alive && ship.fieldActive !== false && snapshot.has(ship.id),
      );
      if (!alive.length) continue;
      if (
        !f.aimCandidates ||
        f.aimRosterKey !== rosterKey ||
        tick % ENCOUNTER_CONFIG.scanTicks ===
          stableHash(f.id) % ENCOUNTER_CONFIG.scanTicks
      ) {
        const bounds = new THREE.Box3().setFromPoints(
            alive.map((ship) => snapshot.get(ship.id)),
          ),
          margin =
            range + 2 * maxSpeed * ENCOUNTER_CONFIG.scanTicks * CONFIG.dt;
        bounds.expandByScalar(margin);
        f.aimCandidates = index
          .query(bounds.min, bounds.max)
          .filter(
            (other) => other.alive && teams.get(other.fleetId) !== f.team,
          );
        f.aimRosterKey = rosterKey;
      }
      for (const ship of alive) {
        if (
          ship.aimRevision !== undefined &&
          tick % ENCOUNTER_CONFIG.scanTicks !==
            (ship.aimScanPhase ??=
              stableHash(ship.id) % ENCOUNTER_CONFIG.scanTicks)
        )
          continue;
        const origin = snapshot.get(ship.id);
        let best = null,
          bestScore = Infinity;
        const alternatives = [];
        for (const other of f.aimCandidates) {
          if (
            !other.alive ||
            !snapshot.has(other.id) ||
            teams.get(other.fleetId) === f.team
          )
            continue;
          const distance = origin.distanceToSquared(snapshot.get(other.id));
          if (
            distance > range * range ||
            !ship.weapons.some(
              (w) => distance <= (w.range ?? CONFIG.weaponRange) ** 2,
            )
          )
            continue;
          const candidate = {
            id: other.id,
            position: snapshot.get(other.id),
            distance,
          };
          let place = 0;
          while (
            place < alternatives.length &&
            (alternatives[place].distance < distance ||
              (alternatives[place].distance === distance &&
                alternatives[place].id.localeCompare(other.id) < 0))
          )
            place++;
          if (place < 3) {
            alternatives.splice(place, 0, candidate);
            if (alternatives.length > 3) alternatives.pop();
          }
          const score =
            distance -
            (ship.aimTargetId === other.id ? range * range * 0.05 : 0);
          if (
            score < bestScore ||
            (score === bestScore && other.id.localeCompare(best.id) < 0)
          ) {
            best = other;
            bestScore = score;
          }
        }
        ship.aimAlternatives = alternatives;
        if (ship.aimRecoveryActive) {
          const retained = alternatives.find(
            (item) => item.id === ship.aimRecoveryTarget,
          );
          if (retained)
            best = f.aimCandidates.find((other) => other.id === retained.id);
          else {
            ship.aimRecoveryActive = false;
            ship.aimRecoveryStage = 0;
            ship.aimRecoveryTarget = null;
          }
        }
        const nextId = best?.id ?? null,
          nextPosition = best ? snapshot.get(best.id) : null,
          relative = nextPosition?.clone().sub(origin),
          distance = relative?.length() ?? 0,
          direction =
            distance > 1e-8 ? relative.multiplyScalar(1 / distance) : null,
          rangeKey = ship.weapons
            .map((w) =>
              distance <= (w.range ?? CONFIG.weaponRange) ? "1" : "0",
            )
            .join("");
        if (
          ship.aimTargetId !== nextId ||
          (direction &&
            (!ship.aimPlanDirection ||
              ship.aimPlanDirection.dot(direction) <
                Math.cos((8 * Math.PI) / 180) ||
              ship.aimRangeKey !== rangeKey))
        ) {
          ship.aimPlanDirection = direction?.clone() ?? null;
          ship.aimRangeKey = rangeKey;
          ship.aimRevision = (ship.aimRevision || 0) + 1;
        } else if (ship.aimRevision === undefined) ship.aimRevision = 0;
        ship.aimTargetId = nextId;
        ship.aimTargetPosition = nextPosition?.clone() ?? null;
      }
    }
  }
  function clampManeuverAttitude(rotation, settings) {
    const e = new THREE.Euler().setFromQuaternion(rotation, "YXZ");
    e.x = THREE.MathUtils.clamp(
      e.x,
      -THREE.MathUtils.degToRad(settings.max_pitch_angle),
      THREE.MathUtils.degToRad(settings.max_pitch_angle),
    );
    e.z = THREE.MathUtils.clamp(
      e.z,
      -THREE.MathUtils.degToRad(settings.max_roll_angle),
      THREE.MathUtils.degToRad(settings.max_roll_angle),
    );
    return rotation.setFromEuler(e);
  }
  function aimFromBase(
    ship,
    base,
    position,
    constrained = false,
    allowedAngle = Math.PI / 2,
  ) {
    if (!ship.aimTargetPosition) {
      ship.aimRecoveryActive = false;
      ship.aimRecoveryStage = 0;
      return null;
    }
    if (ship.combatRecoveryRequested) {
      const choices = ship.aimAlternatives ?? [],
        last = choices.findIndex(
          (item) => item.id === (ship.aimRecoveryTarget ?? ship.aimTargetId),
        ),
        next = choices.length ? choices[(last + 1) % choices.length] : null;
      if (next) {
        ship.aimRecoveryTarget = next.id;
        ship.aimTargetId = next.id;
        ship.aimTargetPosition = next.position.clone();
      }
      ship.aimRecoveryActive = true;
      ship.aimRecoveryStage = Math.min(2, (ship.aimRecoveryStage || 0) + 1);
      ship.aimPlannedRevision = undefined;
      ship.combatRecoveryRequested = false;
    }
    if (
      ship.aimPlannedRevision === ship.aimRevision &&
      ship.aimConstrained === constrained &&
      ship.aimAllowedAngle === allowedAngle &&
      ship.aimWorld
    )
      return ship.aimWorld;
    const world = ship.aimTargetPosition.clone().sub(position),
      distance = world.length();
    if (distance < 1e-8) return null;
    const target = world.clone().multiplyScalar(1 / distance),
      local = target.clone().applyQuaternion(base.clone().invert()),
      limit = Math.PI / 2,
      movement =
        ship.velocity.lengthSq() > 1e-5
          ? ship.velocity.clone().normalize()
          : vec(0, 0, 1).applyQuaternion(base);
    const targetYaw = Math.atan2(local.x, local.z),
      targetPitch = THREE.MathUtils.clamp(
        -Math.atan2(local.y, Math.hypot(local.x, local.z)),
        -limit,
        limit,
      );
    const yaws = [
        0,
        targetYaw,
        targetYaw - Math.PI / 2,
        targetYaw + Math.PI / 2,
      ],
      pitches = [0, targetPitch],
      rolls = [0, -Math.PI / 12, Math.PI / 12];
    const weapons = ship.weapons.length
      ? ship.weapons
      : [
          {
            range: getBalance()?.maxRange ?? CONFIG.weaponRange,
            damage: 1,
            cooldownSec: 1,
          },
        ];
    let best = null;
    for (const yaw of yaws)
      for (const pitch of pitches)
        for (const roll of rolls) {
          if (roll !== 0 && (pitch !== 0 || (yaw !== 0 && yaw !== targetYaw)))
            continue;
          const q = base
            .clone()
            .multiply(
              new THREE.Quaternion().setFromEuler(
                new THREE.Euler(pitch, yaw, roll, "YXZ"),
              ),
            );
          if (constrained) clampManeuverAttitude(q, ship.maneuver);
          if (base.angleTo(q) > allowedAngle) continue;
          const targetLocal = target
            .clone()
            .applyQuaternion(q.clone().invert());
          let fire = 0;
          for (const weapon of weapons) {
            if (distance > (weapon.range ?? CONFIG.weaponRange)) continue;
            const samples = weapon.aimSamples;
            let reachable = false;
            if (samples?.length) {
              const threshold = Math.cos(weapon.aimTolerance ?? Math.PI / 6);
              for (let i = 0; i < samples.length; i += 3) {
                if (
                  samples[i] * targetLocal.x +
                    samples[i + 1] * targetLocal.y +
                    samples[i + 2] * targetLocal.z >=
                  threshold
                ) {
                  reachable = true;
                  break;
                }
              }
            } else {
              const direction = weapon.aimDirection || vec(0, 0, 1);
              reachable =
                direction.dot(targetLocal) >= Math.cos(weapon.aimCone ?? 0.1);
            }
            if (reachable)
              fire +=
                (weapon.damage ?? 1) / Math.max(0.1, weapon.cooldownSec ?? 1);
          }
          // Stability and propulsion compatibility break equal-fire ties.
          const stability = ship.rotation.angleTo(q),
            turnCost =
              (Math.abs(yaw) + Math.abs(pitch) + Math.abs(roll)) * 0.025;
          const bow = vec(0, 0, 1).applyQuaternion(q);
          const score =
            fire - 0.08 * stability - turnCost - 0.05 * (1 - bow.dot(movement));
          if (fire > 0 && (!best || score > best.score))
            best = {
              q,
              score,
              fire,
              angles: new THREE.Vector3(pitch, yaw, roll),
            };
        }
    const chosen =
      best?.q ??
      (base.angleTo(ship.rotation) <= allowedAngle
        ? ship.rotation.clone()
        : base.clone());
    ship.aimValid = !!best;
    ship.aimPlannedRevision = ship.aimRevision;
    ship.aimConstrained = constrained;
    ship.aimAllowedAngle = allowedAngle;
    ship.aimWorld = chosen?.clone() ?? null;
    ship.aimPlanSerial = (ship.aimPlanSerial ?? 0) + 1;
    ship.aimDesiredAngles = best?.angles || null;
    return chosen;
  }

  function planCombatMoves(
    state,
    ships,
    index,
    snapshot,
    { battlefield, spacing, segmentSphere },
  ) {
    if (!ships.length) return;
    let budget = 4,
      visited = 0,
      cursor = state.combatPlanCursor ?? 0,
      nextCursor = null;
    while (visited < ships.length) {
      const ship = ships[cursor % ships.length];
      cursor = (cursor + 1) % ships.length;
      visited++;
      if (ship.jumpState === "CHARGING") continue;
      const fleet = state.roster.fleetById.get(ship.fleetId),
        target = state.roster.liveShipById.get(
          ship.aimRecoveryTarget ?? ship.aimTargetId,
        );
      const intent = ship.baseIntent;
      if (
        !fleet ||
        !intent ||
        !target ||
        state.roster.teamByFleet.get(target.fleetId) === fleet.team ||
        !target.alive
      ) {
        ship.combatMove = null;
        continue;
      }
      if (
        ship.combatMove &&
        !ship.weapons?.some(
          (w) =>
            ship.position.distanceToSquared(target.position) <=
            (w.range ?? 0) ** 2,
        )
      ) {
        ship.combatMove = null;
        ship.nextCombatMoveAt = state.time + 3;
      }
      if (
        ship.combatMove &&
        (ship.combatMove.targetId !== target.id ||
          ship.combatMove.revision !== fleet.movement.revision ||
          ship.combatMove.tacticRevision !== fleet.tactics.revision ||
          ship.combatMove.formationRevision !== (fleet.formationRevision ?? 0))
      ) {
        ship.combatMove = null;
      }
      if (
        ship.combatMove &&
        (intent.mustProgress ||
          intent.mustAssemble ||
          intent.mustFace ||
          intent.safety ||
          intent.mainTravel)
      ) {
        ship.combatMove = null;
        continue;
      }
      if (ship.combatMove && !intent.pathAuthority)
        ship.combatMove.goal.copy(intent.reference).add(ship.combatMove.offset);
      if (
        ship.combatMove &&
        fleet.tactics.policy === "LINE" &&
        lineDistanceSq(fleet, fleet.anchor) >=
          Math.max(0, lineOperation(fleet).range * 0.5 - 2) ** 2 &&
        lineDistanceSq(fleet, ship.combatMove.goal) >
          lineDistanceSq(fleet, intent.reference) + 0.01
      ) {
        ship.combatMove = null;
        ship.nextCombatMoveAt = state.time + 1;
      }
      if (
        ship.combatMove ||
        ship.combatAvailable ||
        ship.activeRayCount > 0 ||
        !ship.aimRecoveryActive ||
        (ship.aimRecoveryStage ?? 0) < 2 ||
        intent.mustProgress ||
        intent.mustAssemble ||
        intent.mustFace ||
        intent.mainTravel ||
        ship.yieldState ||
        ship.recoveryCommand ||
        ship.evasion ||
        intent.safety ||
        state.time < (ship.nextCombatMoveAt ?? 0)
      )
        continue;
      if (
        !ship.weapons?.some(
          (w) =>
            ship.position.distanceToSquared(target.position) <=
            (w.range ?? 0) ** 2,
        )
      )
        continue;
      if (budget <= 0) {
        nextCursor ??= (cursor - 1 + ships.length) % ships.length;
        continue;
      }
      budget--;
      ship.nextCombatMoveAt = state.time + 1;
      const reference = intent.reference.clone(),
        toward = target.position.clone().sub(reference),
        side = toward.clone().setY(0);
      if (side.lengthSq() < 1e-8) side.set(0, 0, 1);
      side.set(-side.z, 0, side.x).normalize();
      const distance = spacing * 0.5,
        sign = Math.sign(toward.y) || 1,
        up = reference.clone().set(0, sign, 0),
        away = toward.clone().setY(0).negate().normalize(),
        directions = [up, side, side.clone().negate(), away];
      const nearby = index.near(
          reference,
          distance * 2 + (ship.collisionRadius ?? 1.1) + 3,
        ),
        inverse = ship.rotation.clone().invert();
      const aimScore = (origin) => {
          const local = target.position.clone().sub(origin),
            distanceSq = local.lengthSq();
          if (distanceSq < 1e-9) return -1;
          local.normalize().applyQuaternion(inverse);
          let best = -1;
          for (const weapon of ship.weapons ?? []) {
            if (distanceSq > (weapon.range ?? CONFIG.weaponRange) ** 2)
              continue;
            const samples = weapon.aimSamples;
            if (!samples) continue;
            for (let i = 0; i < samples.length; i += 3)
              best = Math.max(
                best,
                samples[i] * local.x +
                  samples[i + 1] * local.y +
                  samples[i + 2] * local.z,
              );
          }
          return best;
        },
        currentScore = aimScore(ship.position);
      let selected = false;
      for (let j = 0; j < directions.length; j++) {
        const candidate = (j + (ship.combatAttempt ?? 0)) % directions.length,
          direction = directions[candidate],
          goal = reference.clone().addScaledVector(direction, distance);
        const radius = ship.collisionRadius ?? 1.1;
        if (
          fleet.tactics.policy === "LINE" &&
          lineDistanceSq(fleet, fleet.anchor) >=
            Math.max(0, lineOperation(fleet).range * 0.5 - 2) ** 2 &&
          lineDistanceSq(fleet, goal) > lineDistanceSq(fleet, reference) + 0.01
        )
          continue;
        if (
          ["x", "y", "z"].some(
            (a) =>
              goal[a] - radius < battlefield.min[a] ||
              goal[a] + radius > battlefield.max[a],
          )
        )
          continue;
        const remaining = target.position.clone().sub(goal);
        if (
          !ship.weapons.some(
            (w) => remaining.lengthSq() <= (w.range ?? CONFIG.weaponRange) ** 2,
          )
        )
          continue;
        const angle =
            Math.abs(toward.y) / Math.max(0.1, Math.hypot(toward.x, toward.z)),
          nextAngle =
            Math.abs(remaining.y) /
            Math.max(0.1, Math.hypot(remaining.x, remaining.z));
        if (
          ship.combatStatus !== "LINE_BLOCKED" &&
          nextAngle >= angle - 0.001 &&
          aimScore(goal) <= currentScore + 0.001
        )
          continue;
        let clear = true;
        for (const other of nearby) {
          if (other === ship || !other.alive) continue;
          const pos = snapshot.get(other.id);
          if (!pos) continue;
          const required = radius + (other.collisionRadius ?? 1.1) + 0.1;
          if (
            goal.distanceToSquared(pos) < required * required ||
            segmentSphere(ship.position, goal, pos, required) !== null
          ) {
            clear = false;
            break;
          }
        }
        if (!clear) continue;
        ship.combatMove = {
          targetId: target.id,
          goal,
          reference,
          offset: goal.clone().sub(reference),
          activeTime: 0,
          revision: fleet.movement.revision,
          tacticRevision: fleet.tactics.revision,
          formationRevision: fleet.formationRevision ?? 0,
          candidate,
          started: state.time,
          best: ship.position.distanceTo(goal),
          stalled: 0,
        };
        selected = true;
        break;
      }
      if (!selected) {
        ship.nextCombatMoveAt = state.time + 3;
        ship.combatStatus = "UNREACHABLE";
      }
    }
    state.combatPlanCursor = nextCursor ?? cursor;
  }

  function updateAimProgress(ship, rotation, time) {
    ship.combatPosture = !!rotation && !!ship.aimValid;
    if (ship.combatPosture) {
      if (ship.aimProgressRevision !== ship.aimPlanSerial) {
        ship.aimProgressRevision = ship.aimPlanSerial;
        ship.aimProgressError = undefined;
      }
      const error = ship.rotation.angleTo(rotation);
      if (
        ship.aimProgressError === undefined ||
        error < ship.aimProgressError - 0.003
      ) {
        ship.aimProgressAt = time;
        ship.aimProgressError = error;
      }
      if (error < 0.03) ship.aimProgressAt = null;
    } else {
      ship.aimProgressAt = null;
      ship.aimProgressError = undefined;
    }
  }
  function updateCombatMoveProgress(ship, time, dt) {
    const plan = ship.combatMove;
    if (!plan || ship.motionOwner !== "COMBAT") return;
    plan.activeTime += dt;
    const distance = ship.position.distanceTo(plan.goal);
    if (distance < plan.best - 0.05) {
      plan.best = distance;
      plan.stalled = 0;
    } else if (ship.collisionLimited || ship.boundaryLimited)
      plan.stalled += dt;
    if (plan.stalled > 3 || (plan.activeTime > 18 && !ship.combatAvailable)) {
      ship.combatAttempt = (plan.candidate + 1) % 4;
      ship.combatMove = null;
      ship.nextCombatMoveAt = time + 3;
    }
  }
  return {
    updateAimTargets,
    aimFromBase,
    planCombatMoves,
    updateAimProgress,
    updateCombatMoveProgress,
  };
}
