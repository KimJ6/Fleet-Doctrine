import * as THREE from "three";
export function createCooperation({
  vec,
  axes,
  BATTLEFIELD,
  CONFIG,
  segmentSphere,
  pointKey,
  getRoster,
}) {
  // A yield remains associated with the same right-of-way while its target is retried.
  const COOPERATION = Object.freeze({
    delay: 0.4,
    clearance: 0.8,
    release: 0.3,
    retry: 1,
    stall: 3,
    progress: 0.3,
  });
  function chooseYieldTarget(
    ship,
    other,
    index,
    snapshot,
    failed,
    multiplier = 1,
    reservations = [],
    budget = null,
    onFailed = null,
  ) {
    const origin = snapshot.get(ship.id),
      otherOrigin = snapshot.get(other.id);
    if (!origin || !otherOrigin) return null;
    const distance =
        ((ship.collisionRadius ?? 1.1) +
          (other.collisionRadius ?? 1.1) +
          COOPERATION.clearance) *
        multiplier,
      up = vec(0, 1, 0),
      forward = vec(0, 0, 1).applyQuaternion(ship.rotation),
      side = vec(forward.z, 0, -forward.x).normalize(),
      away = origin.clone().sub(otherOrigin).normalize(),
      directions = [up, up.clone().negate(), side, side.clone().negate(), away];
    const nearbyCandidates = index.near(
      origin,
      distance * 3 + (ship.collisionRadius ?? 1.1) + 3,
    );
    for (let i = 0; i < directions.length; i++) {
      const direction = directions[i];
      if (failed.has(i) || direction.lengthSq() < 1e-8) continue;
      if (budget && budget.remaining <= 0) return { deferred: true };
      if (budget) budget.remaining--;
      if (onFailed) onFailed(i);
      const target = origin.clone().addScaledVector(direction, distance),
        radius = ship.collisionRadius ?? 1.1;
      if (
        axes.some(
          (a) =>
            target[a] - radius < BATTLEFIELD.min[a] ||
            target[a] + radius > BATTLEFIELD.max[a],
        )
      )
        continue;
      let clear = true;
      for (const reservation of reservations) {
        if (
          reservation.members?.has(ship.id) ||
          !reservation.mover ||
          !reservation.target
        )
          continue;
        const from = snapshot.get(reservation.mover),
          to = reservation.target;
        if (!from) continue;
        const margin = radius + 1.1,
          overlap = axes.every(
            (axis) =>
              Math.min(origin[axis], target[axis]) - margin <=
                Math.max(from[axis], to[axis]) + margin &&
              Math.max(origin[axis], target[axis]) + margin >=
                Math.min(from[axis], to[axis]) - margin,
          );
        if (overlap) {
          clear = false;
          break;
        }
      }
      if (!clear) continue;
      for (const nearby of nearbyCandidates) {
        if (nearby === ship || !nearby.alive) continue;
        const point = snapshot.get(nearby.id);
        if (!point) continue;
        const required = radius + (nearby.collisionRadius ?? 1.1) + 0.1;
        if (target.distanceTo(point) < required) {
          clear = false;
          break;
        }
        const start = origin.distanceTo(point);
        if (start <= required && target.distanceTo(point) > start) continue;
        if (segmentSphere(origin, target, point, required) !== null) {
          clear = false;
          break;
        }
      }
      if (clear) {
        const intent = other.normalTarget
          ? other.normalTarget.clone().sub(otherOrigin)
          : other.velocity.clone();
        if (intent.lengthSq() > 1e-8) {
          intent.setLength(Math.min(intent.length(), distance * 2));
          const passing = new THREE.Line3(
              otherOrigin,
              otherOrigin.clone().add(intent),
            ).closestPointToPoint(target, true, vec()),
            required = radius + (other.collisionRadius ?? 1.1) + 0.1;
          if (target.distanceTo(passing) < required) clear = false;
        }
        for (const nearby of nearbyCandidates) {
          if (
            nearby === ship ||
            !(nearby.yieldState?.target || nearby.recoveryCommand?.target)
          )
            continue;
          if (
            target.distanceTo(
              nearby.yieldState?.target ?? nearby.recoveryCommand.target,
            ) <
            radius + (nearby.collisionRadius ?? 1.1) + 0.1
          ) {
            clear = false;
            break;
          }
        }
      }
      if (clear) return { target, index: i };
    }
    return null;
  }
  function retryYield(ship, other, index, snapshot, y) {
    const selected = chooseYieldTarget(ship, other, index, snapshot, y.failed);
    if (selected) {
      y.phase = "MOVE";
      y.target = selected.target;
      y.candidate = selected.index;
      y.bestDistance = ship.position.distanceTo(y.target);
      y.stalled = 0;
      y.actionTime = 0;
    } else {
      y.phase = "RETRY";
      y.hold = ship.position.clone();
      y.retryTime = 0;
      if (y.failed.size >= 5) y.failed.clear();
    }
  }
  function updateCooperation(state, index, snapshot, dt) {
    const roster = getRoster(state),
      teams = roster.teamByFleet,
      ships = roster.liveShipById,
      blockedBy = new Map();
    for (const ship of ships.values()) {
      const blocker = ships.get(ship.blockedBy);
      if (
        blocker &&
        teams.get(blocker.fleetId) === teams.get(ship.fleetId) &&
        !blockedBy.has(blocker.id)
      )
        blockedBy.set(blocker.id, ship);
    }
    for (const ship of ships.values()) {
      const actualBlocker = ships.get(ship.blockedBy);
      if (
        actualBlocker &&
        teams.get(actualBlocker.fleetId) === teams.get(ship.fleetId) &&
        ship.collisionLimited
      ) {
        const incident =
          ship.coopIncident ??
          (ship.coopIncident = { origin: ship.position.clone(), time: 0 });
        if (ship.position.distanceTo(incident.origin) > 0.3) {
          incident.origin.copy(ship.position);
          incident.time = 0;
        } else incident.time += dt;
        if (incident.time >= 3) {
          state.recoveryRequests ??= [];
          if (
            !state.recoveryRequests.some(
              (r) => r.a === ship.id && r.b === actualBlocker.id,
            )
          )
            state.recoveryRequests.push({ a: ship.id, b: actualBlocker.id });
          incident.time = 0;
        }
      } else ship.coopIncident = null;
      ship.coopSpeedLimit = Infinity;
      const origin = snapshot.get(ship.id),
        velocity = ship.velocity;
      if (origin && velocity.lengthSq() > 0.01)
        for (const other of index.near(origin, 12)) {
          if (
            other === ship ||
            !other.alive ||
            teams.get(ship.fleetId) !== teams.get(other.fleetId) ||
            !snapshot.has(other.id) ||
            other.velocity.dot(velocity) <= 0
          )
            continue;
          const delta = snapshot.get(other.id).clone().sub(origin),
            forward = velocity.clone().normalize(),
            along = delta.dot(forward),
            radius =
              (ship.collisionRadius ?? 1.1) +
              (other.collisionRadius ?? 1.1) +
              COOPERATION.clearance;
          if (
            along <= 0 ||
            delta.clone().addScaledVector(forward, -along).length() > radius
          )
            continue;
          const closing = velocity.clone().sub(other.velocity).dot(forward),
            brake =
              ship.maneuver?.normal_brake_deceleration ??
              ship.maneuver?.brake_deceleration ??
              CONFIG.acceleration;
          if (
            closing > 0 &&
            along < radius + (closing * closing) / (2 * brake) + closing * 0.4
          )
            ship.coopSpeedLimit = Math.min(
              ship.coopSpeedLimit,
              Math.max(0, other.velocity.dot(forward)),
            );
        }
      const y = ship.yieldState;
      if (!y || ship.recoveryCommand || ship.motionOwner === "SAFETY") continue;
      let other = ships.get(y.otherId);
      if (!other || teams.get(ship.fleetId) !== teams.get(other.fleetId)) {
        ship.yieldState = null;
        continue;
      }
      if (y.phase === "PASS") {
        y.passTime += dt;
        const distance = ship.position.distanceTo(other.position),
          required =
            (ship.collisionRadius ?? 1.1) +
            (other.collisionRadius ?? 1.1) +
            COOPERATION.clearance;
        if (
          distance > required &&
          other.position.distanceTo(y.otherStart) > required * 0.5
        ) {
          ship.yieldState = null;
          ship.blockedTime = 0;
          continue;
        }
        if (y.passTime >= COOPERATION.delay)
          retryYield(ship, other, index, snapshot, y);
      }
      if (y.phase === "MOVE") {
        y.actionTime = (y.actionTime || 0) + dt;
        if (y.actionTime >= 18) {
          state.recoveryRequests ??= [];
          if (
            !state.recoveryRequests.some(
              (r) => r.a === ship.id && r.b === other.id,
            )
          )
            state.recoveryRequests.push({ a: ship.id, b: other.id });
          y.phase = "BLOCKED";
          y.hold = ship.position.clone();
          continue;
        }
        const distance = ship.position.distanceTo(y.target);
        if (distance < 0.5) {
          y.phase = "WAIT";
          y.hold = ship.position.clone();
          y.clearTime = 0;
        } else {
          const turning =
            Math.max(
              Math.abs(ship.yawVelocity || 0),
              Math.abs(ship.pitchVelocity || 0),
              Math.abs(ship.rollVelocity || 0),
            ) > 0.05;
          if (distance < y.bestDistance - 0.05) {
            y.bestDistance = distance;
            y.stalled = 0;
          } else if (!turning) y.stalled += dt;
          if (
            y.stalled >= COOPERATION.retry &&
            (ship.collisionLimited || ship.boundaryLimited)
          ) {
            y.failed.add(y.candidate);
            retryYield(ship, other, index, snapshot, y);
          }
        }
      }
      if (y.phase === "RETRY") {
        y.retryTime += dt;
        if (y.retryTime >= COOPERATION.retry) {
          const alternative = chooseYieldTarget(
            other,
            ship,
            index,
            snapshot,
            new Set(),
          );
          if (alternative && !other.yieldState) {
            ship.yieldState = null;
            other.yieldState = {
              otherId: ship.id,
              otherStart: ship.position.clone(),
              failed: new Set(),
              phase: "MOVE",
              target: alternative.target,
              candidate: alternative.index,
              bestDistance: other.position.distanceTo(alternative.target),
              stalled: 0,
              swapped: true,
            };
            continue;
          }
          state.recoveryRequests ??= [];
          if (
            !state.recoveryRequests.some(
              (r) => r.a === ship.id && r.b === other.id,
            )
          )
            state.recoveryRequests.push({ a: ship.id, b: other.id });
          y.phase = "BLOCKED";
          y.hold = ship.position.clone();
        }
      }
      if (y.phase === "WAIT") {
        const blocked = blockedBy.get(ship.id),
          obstructed =
            blocked && teams.get(blocked.fleetId) === teams.get(ship.fleetId)
              ? blocked
              : null;
        if (obstructed) {
          y.reblocked = (y.reblocked || 0) + dt;
          if (y.reblocked >= COOPERATION.delay) {
            y.failed.add(y.candidate);
            y.reblocked = 0;
            if (obstructed !== other) {
              other = obstructed;
              y.otherId = other.id;
              y.otherStart = other.position.clone();
            }
            retryYield(ship, other, index, snapshot, y);
            continue;
          }
        } else y.reblocked = 0;
        const distance = ship.position.distanceTo(other.position),
          clear =
            (ship.collisionRadius ?? 1.1) +
            (other.collisionRadius ?? 1.1) +
            COOPERATION.clearance;
        const away = other.position.clone().sub(y.otherStart),
          goal = ship.normalTarget,
          segment = goal ? goal.clone().sub(ship.position) : vec();
        if (segment.length() > clear) segment.setLength(clear);
        const corridor =
          segment.lengthSq() > 1e-8
            ? index
                .segment(
                  ship.position,
                  ship.position.clone().add(segment),
                  clear,
                )
                .every((candidate) => {
                  if (
                    candidate === ship ||
                    !candidate.alive ||
                    !snapshot.has(candidate.id)
                  )
                    return true;
                  const point = snapshot.get(candidate.id),
                    radius =
                      (ship.collisionRadius ?? 1.1) +
                      (candidate.collisionRadius ?? 1.1) +
                      0.1;
                  return (
                    segmentSphere(
                      ship.position,
                      ship.position.clone().add(segment),
                      point,
                      radius,
                    ) === null
                  );
                })
            : false;
        if (
          ((goal && ship.position.distanceTo(goal) <= 0.3) || corridor) &&
          !ship.collisionLimited
        )
          y.clearTime += dt;
        else y.clearTime = 0;
        if (y.clearTime >= COOPERATION.release) {
          ship.yieldState = null;
          ship.blockedTime = 0;
        }
      }
    }
    const ordered = [...ships.values()].sort((a, b) =>
      a.id.localeCompare(b.id),
    );
    for (const ship of ordered) {
      const other = ships.get(ship.blockedBy);
      if (!other || teams.get(ship.fleetId) !== teams.get(other.fleetId)) {
        ship.blockedTime = 0;
        ship.blockedPartner = null;
        continue;
      }
      if (ship.blockedPartner !== other.id) {
        ship.blockedPartner = other.id;
        ship.blockedTime = 0;
      }
      ship.blockedTime = (ship.blockedTime || 0) + dt;
      if (
        ship.blockedTime >= COOPERATION.stall &&
        (ship.yieldState || other.yieldState)
      ) {
        state.recoveryRequests ??= [];
        if (
          !state.recoveryRequests.some(
            (r) => r.a === ship.id && r.b === other.id,
          )
        )
          state.recoveryRequests.push({ a: ship.id, b: other.id });
      }
      if (
        ship.blockedTime < COOPERATION.delay ||
        ship.yieldState ||
        other.yieldState ||
        ship.recoveryCommand ||
        other.recoveryCommand
      )
        continue;
      const fleet = roster.fleetById.get(ship.fleetId),
        otherFleet = roster.fleetById.get(other.fleetId);
      const shipLeader =
          fleet?.tactics.policy === "COLUMN" &&
          fleet.columnLeaderId === ship.id,
        otherLeader =
          otherFleet?.tactics.policy === "COLUMN" &&
          otherFleet.columnLeaderId === other.id;
      const yielder =
        shipLeader !== otherLeader
          ? shipLeader
            ? other
            : ship
          : ship.velocity.length() < 0.1 && other.velocity.length() > 0.1
            ? ship
            : other.velocity.length() < 0.1 && ship.velocity.length() > 0.1
              ? other
              : ship.id.localeCompare(other.id) > 0
                ? ship
                : other;
      const priority = yielder === ship ? other : ship;
      if (yielder.yieldState || priority.yieldState) continue;
      const y = {
        otherId: priority.id,
        otherStart: priority.position.clone(),
        failed: new Set(),
        phase: priority.velocity.length() > 0.1 ? "PASS" : "RETRY",
        hold: yielder.position.clone(),
        retryTime: 0,
        passTime: 0,
      };
      yielder.yieldState = y;
      yielder.blockedTime = 0;
      if (y.phase === "RETRY")
        retryYield(yielder, priority, index, snapshot, y);
    }
  }
  // A single bounded recovery owns only the ships in an actual friendly obstruction.
  const RECOVERY_CONFIG = Object.freeze({
    stall: 3,
    progress: 0.3,
    maximum: 60,
    actionMaximum: 18,
  });
  function recoveryVersion(f) {
    return [
      f?.tactics.revision,
      f?.movement.revision,
      f?.movement.policy,
      f?.destinationIndex && pointKey(f.destinationIndex),
      f?.spacingLevels.x,
      f?.spacingLevels.y,
      f?.spacingLevels.z,
    ].join("|");
  }
  function recoverySignature(a, b) {
    if (a.id > b.id) [a, b] = [b, a];
    return [
      a.id,
      b.id,
      ...[a, b].flatMap((s) => [
        s.fleetId,
        Math.round(s.position.x * 2),
        Math.round(s.position.y * 2),
        Math.round(s.position.z * 2),
        s.normalTarget ? Math.round(s.normalTarget.x) : "",
        s.normalTarget ? Math.round(s.normalTarget.y) : "",
        s.normalTarget ? Math.round(s.normalTarget.z) : "",
      ]),
    ].join("|");
  }
  function updateRecoveryOne(
    state,
    index,
    snapshot,
    dt,
    incident = null,
    request = null,
    budget = null,
  ) {
    let r = incident;
    const execute = () => {
      const roster = getRoster(state),
        live = roster.liveShipById,
        team = roster.teamByFleet;
      state.recoveryBlocked ??= new Map();
      state.recoveryRequests ??= [];

      if (!r) {
        const requests = request ? [request] : [];
        while (requests.length) {
          const request = requests.shift(),
            a = live.get(request.a),
            b = live.get(request.b);
          if (!a || !b || team.get(a.fleetId) !== team.get(b.fleetId)) continue;
          if (
            a.blockedBy !== b.id &&
            b.blockedBy !== a.id &&
            a.yieldState?.otherId !== b.id &&
            b.yieldState?.otherId !== a.id
          )
            continue;
          const signature = recoverySignature(a, b),
            pair = [a.id, b.id].sort().join("|");
          const blocked = state.recoveryBlocked.get(pair);
          if (blocked?.signature === signature && blocked.until > state.time)
            continue;
          const members = new Set(request.members ?? [a.id, b.id]),
            pending = [...members].map((id) => live.get(id)).filter(Boolean);
          while (pending.length) {
            const ship = pending.shift();
            for (const id of [ship.blockedBy, ship.yieldState?.otherId]) {
              const next = live.get(id);
              if (
                next &&
                team.get(next.fleetId) === team.get(a.fleetId) &&
                !members.has(id)
              ) {
                members.add(id);
                pending.push(next);
              }
            }
          }
          state.recoveryResult = null;
          r = {
            requester: a.id,
            other: b.id,
            members,
            phase: "STOP",
            holds: new Map(),
            tried: new Set(),
            elapsed: 0,
            actionTime: 0,
            pair,
            signature,
            revision: new Map(
              [...members].map((id) => {
                const ship = live.get(id),
                  fleet = roster.fleetById.get(ship.fleetId);
                return [id, recoveryVersion(fleet)];
              }),
            ),
          };
          for (const id of members) live.get(id).yieldState = null;
          break;
        }
      }
      if (!r) return;
      r.elapsed += dt;
      const requester = live.get(r.requester),
        other = live.get(r.other);
      const finish = (result) => {
        state.recoveryResult = {
          result,
          requester: r.requester,
          other: r.other,
        };
        if (result === "BLOCKED" && requester && other)
          state.recoveryBlocked.set(r.pair, {
            signature: recoverySignature(requester, other),
            until: state.time + 3,
          });
        for (const id of r.members) {
          const ship = live.get(id);
          if (ship) {
            ship.recoveryCommand = null;
            ship.yieldState = null;
            ship.coopStall = 0;
          }
        }
        r = null;
      };
      if (
        !requester ||
        !other ||
        team.get(requester.fleetId) !== team.get(other.fleetId)
      ) {
        finish("INVALIDATED");
        return;
      }
      for (const id of r.members) {
        const ship = live.get(id),
          fleet = ship && roster.fleetById.get(ship.fleetId);
        if (!ship || r.revision.get(id) !== recoveryVersion(fleet)) {
          finish("INVALIDATED");
          return;
        }
      }
      if (r.elapsed > RECOVERY_CONFIG.maximum) {
        finish("BLOCKED");
        return;
      }
      for (const id of r.members) {
        const ship = live.get(id);
        if (!r.holds.has(id)) r.holds.set(id, ship.position.clone());
        ship.recoveryCommand = { mode: "HOLD", target: r.holds.get(id) };
      }
      if (r.phase === "STOP") {
        if (
          [...r.members].every((id) => live.get(id).velocity.length() < 0.15)
        ) {
          for (const id of r.members)
            r.holds.set(id, live.get(id).position.clone());
          r.phase = "SELECT";
        }
        return;
      }
      if (r.phase === "SELECT") {
        for (const id of [...r.members]
          .filter((id) => id !== r.requester)
          .concat(r.requester)) {
          const ship = live.get(id),
            partner = id === r.requester ? other : requester;
          for (const multiplier of [1, 2, 3]) {
            const failed = new Set();
            for (let direction = 0; direction < 5; direction++)
              if (r.tried.has(id + ":" + multiplier + ":" + direction))
                failed.add(direction);
            const candidate = chooseYieldTarget(
              ship,
              partner,
              index,
              snapshot,
              failed,
              multiplier,
              state.recoveryIncidents ?? [],
              budget,
              (direction) =>
                r.tried.add(id + ":" + multiplier + ":" + direction),
            );
            if (candidate?.deferred) return;
            if (!candidate) continue;
            r.tried.delete(id + ":" + multiplier + ":" + candidate.index);
            r.phase = "MOVE";
            r.mover = id;
            r.target = candidate.target;
            r.candidate = id + ":" + multiplier + ":" + candidate.index;
            r.actionTime = 0;
            r.best = ship.position.distanceTo(r.target);
            r.progressTime = 0;
            return;
          }
        }
        finish("BLOCKED");
        return;
      }
      if (r.phase === "MOVE") {
        const ship = live.get(r.mover);
        if (ship.motionOwner === "SAFETY") return;
        r.actionTime += dt;
        ship.recoveryCommand = { mode: "MOVE", target: r.target };
        const distance = ship.position.distanceTo(r.target);
        if (distance < r.best - RECOVERY_CONFIG.progress) {
          r.best = distance;
          r.progressTime = 0;
        } else if (ship.collisionLimited || ship.boundaryLimited)
          r.progressTime += dt;
        const blocker = live.get(ship.blockedBy);
        if (
          blocker &&
          !r.members.has(blocker.id) &&
          team.get(blocker.fleetId) === team.get(ship.fleetId)
        ) {
          if (state.recoveryOwners?.has(blocker.id)) {
            finish("INVALIDATED");
            return;
          }
          r.members.add(blocker.id);
          state.recoveryOwners?.set(blocker.id, r);
          r.holds.set(blocker.id, blocker.position.clone());
          const fleet = roster.fleetById.get(blocker.fleetId);
          r.revision.set(blocker.id, recoveryVersion(fleet));
          blocker.yieldState = null;
          r.tried.add(r.candidate);
          r.phase = "STOP";
          return;
        }
        if (distance < 0.5 && ship.velocity.length() < 0.3) {
          r.holds.set(ship.id, ship.position.clone());
          r.phase = "PASS";
          r.passOrigin = requester.position.clone();
          r.passTarget = requester.normalTarget.clone();
          r.actionTime = 0;
          return;
        }
        if (
          r.progressTime >= RECOVERY_CONFIG.stall ||
          r.actionTime >= RECOVERY_CONFIG.actionMaximum
        ) {
          r.tried.add(r.candidate);
          r.phase = "STOP";
          r.actionTime = 0;
        }
        return;
      }
      if (r.phase === "PASS") {
        if (requester.motionOwner === "SAFETY") return;
        r.actionTime += dt;
        requester.recoveryCommand = {
          mode: "MOVE",
          target: requester.normalTarget.clone(),
        };
        if (
          r.passOrigin.distanceTo(r.passTarget) -
            requester.position.distanceTo(r.passTarget) >=
            0.8 &&
          !requester.collisionLimited
        ) {
          finish("RESOLVED");
          return;
        }
        if (r.actionTime >= RECOVERY_CONFIG.actionMaximum) {
          r.tried.add(r.candidate);
          r.phase = "STOP";
        }
      }
    };
    execute();
    return r;
  }

  function updateRecovery(state, index, snapshot, dt) {
    const roster = getRoster(state),
      live = roster.liveShipById,
      team = roster.teamByFleet;
    state.recoveryBlocked ??= new Map();
    state.recoveryRequests ??= [];
    state.recoveryIncidents ??= [];
    state.recoveryOwners ??= new Map();
    for (const ship of live.values()) {
      if (!ship.yieldState || ship.yieldState.phase === "MOVE") continue;
      const other = live.get(ship.yieldState.otherId);
      if (!other) continue;
      ship.coopStall = (ship.coopStall || 0) + dt;
      if (ship.coopStall >= RECOVERY_CONFIG.stall) {
        if (
          !state.recoveryRequests.some(
            (r) => r.a === ship.id && r.b === other.id,
          )
        )
          state.recoveryRequests.push({ a: ship.id, b: other.id });
        ship.coopStall = 0;
      }
    }
    const unique = new Set();
    state.recoveryRequests = state.recoveryRequests.filter((request) => {
      const a = live.get(request.a),
        b = live.get(request.b);
      if (!a || !b) return false;
      request.createdAt ??= state.time;
      if (state.time - request.createdAt > 10) return false;
      const key =
        request.a < request.b
          ? request.a + "|" + request.b
          : request.b + "|" + request.a;
      if (unique.has(key)) return false;
      unique.add(key);
      return true;
    });
    const incidents = state.recoveryIncidents,
      owners = state.recoveryOwners;
    const budget = { remaining: 8 },
      ordered = incidents.length
        ? [
            ...incidents.slice((state.recoveryCursor ?? 0) % incidents.length),
            ...incidents.slice(
              0,
              (state.recoveryCursor ?? 0) % incidents.length,
            ),
          ]
        : [];
    state.recoveryCursor = (state.recoveryCursor ?? 0) + 1;
    for (const incident of ordered) {
      const updated = updateRecoveryOne(
        state,
        index,
        snapshot,
        dt,
        incident,
        null,
        budget,
      );
      if (!updated) {
        for (const id of incident.members)
          if (owners.get(id) === incident) owners.delete(id);
        const i = incidents.indexOf(incident);
        if (i >= 0) incidents.splice(i, 1);
      }
    }
    const attempts = state.recoveryRequests.length;
    for (let i = 0; i < attempts && incidents.length < 4; i++) {
      const request = state.recoveryRequests.shift(),
        a = live.get(request.a),
        b = live.get(request.b);
      if (!a || !b || team.get(a.fleetId) !== team.get(b.fleetId)) continue;
      const members = new Set([a.id, b.id]),
        pending = [a, b],
        reverse = new Map();
      for (const ship of live.values())
        for (const id of [ship.blockedBy, ship.yieldState?.otherId])
          if (id) {
            let list = reverse.get(id);
            if (!list) reverse.set(id, (list = []));
            list.push(ship);
          }
      while (pending.length) {
        const current = pending.shift(),
          related = [
            live.get(current.blockedBy),
            live.get(current.yieldState?.otherId),
            ...(reverse.get(current.id) ?? []),
          ];
        for (const other of related) {
          if (
            !other ||
            team.get(other.fleetId) !== team.get(a.fleetId) ||
            members.has(other.id)
          )
            continue;
          members.add(other.id);
          pending.push(other);
        }
      }
      if ([...members].some((id) => owners.has(id))) {
        state.recoveryRequests.push(request);
        continue;
      }
      const overlapping = incidents.some((other) =>
        [...other.members].some((id) => {
          const existing = live.get(id);
          return (
            existing &&
            [...members].some(
              (member) =>
                existing.position.distanceToSquared(live.get(member).position) <
                144,
            )
          );
        }),
      );
      if (overlapping) {
        state.recoveryRequests.push(request);
        continue;
      }
      request.members = [...members];
      const incident = updateRecoveryOne(
        state,
        index,
        snapshot,
        dt,
        null,
        request,
        budget,
      );
      if (incident) {
        incidents.push(incident);
        for (const id of incident.members) owners.set(id, incident);
      }
    }
    state.recovery = incidents[0] ?? null;
  }

  return { COOPERATION, updateCooperation, updateRecovery };
}
