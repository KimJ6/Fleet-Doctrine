import * as THREE from "three";
import { COMBAT_TURN_CONFIG } from "./balance.js";
export function createNavigation({ CONFIG, BATTLEFIELD, axes, vec, facing }) {
  const NAVIGATION_CONFIG = Object.freeze({
    positionGain: 1,
    verticalGain: 1,
    arrival: 0.15,
    reverseEnterDistance: 2,
    reverseExitDistance: 2.4,
    reverseEnterDot: -0.6,
    reverseExitDot: -0.3,
    turnLimit: Math.PI * 0.48,
  });
  const RAY_TURN_SCALE = 0.5,
    DRIFT_TAU = 0.25,
    driftPrevious = vec(),
    driftDirection = vec(),
    workDelta = vec(),
    workForward = vec(),
    workReference = vec(),
    workEuler = new THREE.Euler(),
    workDesired = new THREE.Euler(),
    fixedDrift = Math.exp(-CONFIG.dt / DRIFT_TAU);
  const AUXILIARY_CONFIG = Object.freeze({
    enterDistance: 4,
    exitDistance: 6,
    exitSpeedMargin: 1.1,
  });
  function choosePropulsion(ship, target, referenceVelocity = null) {
    const speed = ship.maneuver.max_auxiliary_speed ?? ship.forwardSpeed * 0.3,
      refSq = referenceVelocity?.lengthSq() ?? 0,
      distSq = ship.position.distanceToSquared(target),
      vSq = ship.velocity.lengthSq(),
      aux = ship.propulsionMode === "AUXILIARY";
    if (aux) {
      if (
        distSq > AUXILIARY_CONFIG.exitDistance ** 2 ||
        refSq > (speed * AUXILIARY_CONFIG.exitSpeedMargin) ** 2
      )
        ship.propulsionMode = "MAIN";
    } else if (
      distSq <= AUXILIARY_CONFIG.enterDistance ** 2 &&
      vSq <= speed * speed &&
      refSq <= speed * speed
    )
      ship.propulsionMode = "AUXILIARY";
    else ship.propulsionMode = "MAIN";
    return ship.propulsionMode;
  }
  const wrapAngle = (a) => Math.atan2(Math.sin(a), Math.cos(a));
  const approach = (a, b, step) =>
    a + THREE.MathUtils.clamp(b - a, -step, step);
  function navigateShip(
    ship,
    target,
    {
      mode = "STOP",
      targetVelocity = null,
      face = null,
      aimRotation = null,
      speedLimit = ship.forwardSpeed,
      compositeLimit = ship.forwardSpeed,
      accelerationLimit = Infinity,
      brakeLimit = Infinity,
      correctionRadius = 0,
      propulsionMode = null,
      posture = null,
    } = {},
    output = null,
  ) {
    const c = ship.maneuver;
    if (!c) throw new Error("함선 기동 설정이 없습니다: " + ship.id);
    const command = output ?? {};
    Object.assign(command, {
      mode,
      posture,
      propulsionMode: null,
      forward: 0,
      lateral: 0,
      verticalReference: 0,
      yaw: 0,
      pitch: 0,
      roll: 0,
      accelerationLimit,
      brakeLimit,
      speedLimit,
      compositeLimit,
      distance: 0,
      correctionRadius,
    });
    if (mode === "BRAKE") {
      const e = workEuler.setFromQuaternion(ship.rotation, "YXZ");
      command.yaw = e.y;
      command.pitch = e.x;
      command.roll = e.z;
      return command;
    }
    if (mode === "HOLD") {
      const e = workEuler.setFromQuaternion(ship.rotation, "YXZ");
      const desired = aimRotation
        ? workDesired.setFromQuaternion(aimRotation, "YXZ")
        : face && face.lengthSq() > 1e-8
          ? workDesired.setFromQuaternion(
              facing(
                face.clone().normalize(),
                Math.abs(face.clone().normalize().y) > 0.999
                  ? vec(1, 0, 0)
                  : vec(0, 1, 0),
              ),
              "YXZ",
            )
          : e;
      return Object.assign(command, {
        mode,
        posture,
        forward: 0,
        verticalReference: 0,
        yaw: desired.y,
        pitch: THREE.MathUtils.clamp(
          desired.x,
          -(c.max_pitch_radians ?? THREE.MathUtils.degToRad(c.max_pitch_angle)),
          c.max_pitch_radians ?? THREE.MathUtils.degToRad(c.max_pitch_angle),
        ),
        roll: THREE.MathUtils.clamp(
          desired.z,
          -(c.max_roll_radians ?? THREE.MathUtils.degToRad(c.max_roll_angle)),
          c.max_roll_radians ?? THREE.MathUtils.degToRad(c.max_roll_angle),
        ),
        accelerationLimit,
        brakeLimit,
        compositeLimit,
      });
    }
    if (mode !== "TRACK" && mode !== "STOP")
      throw new Error("항법 목표 모드가 올바르지 않습니다.");
    const delta = workDelta.copy(target).sub(ship.position),
      distance = delta.length(),
      forward = workForward.set(0, 0, 1).applyQuaternion(ship.rotation),
      e = workEuler.setFromQuaternion(ship.rotation, "YXZ");
    const auxiliary =
      (propulsionMode ??
        choosePropulsion(
          ship,
          target,
          mode === "TRACK" ? targetVelocity : null,
        )) === "AUXILIARY";
    const navigation =
        ship.navigationState || (ship.navigationState = { reverse: false }),
      rearDot = distance > 1e-9 ? delta.dot(forward) / distance : 0;
    const reverse =
      mode === "STOP" &&
      (navigation.reverse
        ? distance < NAVIGATION_CONFIG.reverseExitDistance &&
          rearDot < NAVIGATION_CONFIG.reverseExitDot
        : distance < NAVIGATION_CONFIG.reverseEnterDistance &&
          rearDot < NAVIGATION_CONFIG.reverseEnterDot);
    navigation.reverse = auxiliary ? false : reverse;
    const reference = workReference
      .copy(delta)
      .multiplyScalar(
        mode === "TRACK" && correctionRadius > 0 && distance > 0
          ? Math.max(0, 1 - correctionRadius / distance) *
              NAVIGATION_CONFIG.positionGain
          : NAVIGATION_CONFIG.positionGain,
      );
    if (mode === "TRACK" && targetVelocity) reference.add(targetVelocity);
    reference.clampLength(0, speedLimit);
    if (auxiliary) {
      const maxAux = Math.min(
          c.max_auxiliary_speed ?? ship.forwardSpeed * 0.3,
          speedLimit,
          compositeLimit,
        ),
        brake = c.normal_brake_deceleration ?? c.brake_deceleration;
      if (mode === "STOP")
        reference.clampLength(
          0,
          Math.min(
            maxAux,
            Math.sqrt(
              Math.max(
                0,
                2 *
                  Math.min(brake, brakeLimit) *
                  Math.max(0, distance - NAVIGATION_CONFIG.arrival),
              ),
            ),
          ),
        );
      else reference.clampLength(0, maxAux);
      const h = Math.hypot(forward.x, forward.z),
        fx = h > 1e-8 ? forward.x / h : Math.sin(e.y),
        fz = h > 1e-8 ? forward.z / h : Math.cos(e.y),
        longitudinal =
          (reference.x * fx + reference.z * fz) / Math.max(h, 1e-6),
        lateral = reference.x * fz - reference.z * fx,
        desired = aimRotation
          ? workDesired.setFromQuaternion(aimRotation, "YXZ")
          : face && face.lengthSq() > 1e-8
            ? workDesired.setFromQuaternion(
                facing(
                  face.clone().normalize(),
                  Math.abs(face.clone().normalize().y) > 0.999
                    ? vec(1, 0, 0)
                    : vec(0, 1, 0),
                ),
                "YXZ",
              )
            : workDesired.set(0, e.y, 0, "YXZ");
      return Object.assign(command, {
        mode,
        posture,
        propulsionMode: "AUXILIARY",
        forward: THREE.MathUtils.clamp(
          longitudinal,
          -Math.min(c.max_reverse_speed, maxAux),
          maxAux,
        ),
        lateral: THREE.MathUtils.clamp(
          lateral,
          -(c.max_lateral_speed ?? ship.forwardSpeed * 0.25),
          c.max_lateral_speed ?? ship.forwardSpeed * 0.25,
        ),
        verticalReference: reference.y,
        yaw: desired.y,
        pitch: THREE.MathUtils.clamp(
          desired.x,
          -(c.max_pitch_radians ?? THREE.MathUtils.degToRad(c.max_pitch_angle)),
          c.max_pitch_radians ?? THREE.MathUtils.degToRad(c.max_pitch_angle),
        ),
        roll: THREE.MathUtils.clamp(
          desired.z,
          -(c.max_roll_radians ?? THREE.MathUtils.degToRad(c.max_roll_angle)),
          c.max_roll_radians ?? THREE.MathUtils.degToRad(c.max_roll_angle),
        ),
        accelerationLimit,
        brakeLimit,
        speedLimit,
        compositeLimit,
        distance,
        correctionRadius,
      });
    }
    const horizontal = Math.hypot(reference.x, reference.z);
    let yaw = e.y,
      pitch = 0,
      roll = 0;
    if (
      (mode === "TRACK"
        ? reference.lengthSq() > 1e-8
        : distance > NAVIGATION_CONFIG.arrival) &&
      !reverse
    ) {
      if (horizontal > 1e-6) {
        yaw = Math.atan2(reference.x, reference.z);
        pitch = THREE.MathUtils.clamp(
          -Math.atan2(reference.y, Math.max(horizontal, 0.001)),
          -(c.max_pitch_radians ?? THREE.MathUtils.degToRad(c.max_pitch_angle)),
          c.max_pitch_radians ?? THREE.MathUtils.degToRad(c.max_pitch_angle),
        );
      }
    } else if (face) {
      const desired = workDesired.setFromQuaternion(
        facing(face.clone().normalize(), vec(0, 1, 0)),
        "YXZ",
      );
      yaw = desired.y;
      pitch = THREE.MathUtils.clamp(
        desired.x,
        -(c.max_pitch_radians ?? THREE.MathUtils.degToRad(c.max_pitch_angle)),
        c.max_pitch_radians ?? THREE.MathUtils.degToRad(c.max_pitch_angle),
      );
      roll = THREE.MathUtils.clamp(
        desired.z,
        -(c.max_roll_radians ?? THREE.MathUtils.degToRad(c.max_roll_angle)),
        c.max_roll_radians ?? THREE.MathUtils.degToRad(c.max_roll_angle),
      );
    }

    const yawError = wrapAngle(yaw - e.y),
      along = delta.dot(forward),
      braking = Math.sqrt(
        Math.max(
          0,
          2 *
            Math.min(
              c.normal_brake_deceleration ?? c.brake_deceleration,
              brakeLimit,
            ) *
            Math.max(0, Math.abs(along) - NAVIGATION_CONFIG.arrival),
        ),
      );
    const horizontalForward = forward.x * forward.x + forward.z * forward.z,
      forwardRequest =
        horizontalForward > 1e-6
          ? Math.max(
              0,
              (reference.x * forward.x + reference.z * forward.z) /
                horizontalForward,
            )
          : 0;
    let request =
      mode === "TRACK"
        ? THREE.MathUtils.clamp(forwardRequest, 0, speedLimit)
        : distance < NAVIGATION_CONFIG.arrival
          ? 0
          : reverse
            ? -Math.min(c.max_reverse_speed, braking)
            : Math.min(
                speedLimit,
                braking,
                distance * NAVIGATION_CONFIG.positionGain,
                forwardRequest,
                speedLimit * Math.max(0, Math.cos(yawError)) ** 2,
              );
    if (
      !reverse &&
      (Math.abs(yawError) > NAVIGATION_CONFIG.turnLimit || horizontal < 0.01)
    )
      request = 0;
    return Object.assign(command, {
      mode,
      posture,
      forward: request,
      verticalReference: reference.y,
      yaw,
      pitch,
      roll,
      accelerationLimit,
      brakeLimit,
      speedLimit,
      compositeLimit,
      distance,
      correctionRadius,
    });
  }
  function rotateAxis(
    ship,
    command,
    dt,
    e,
    slow,
    turnScale,
    axis,
    velocityName,
    target,
    maxRate,
    accel,
    wrapped = false,
  ) {
    if (slow && axis !== "z") {
      maxRate *= COMBAT_TURN_CONFIG.rate;
      accel *= COMBAT_TURN_CONFIG.acceleration;
    }
    if (command.mode !== "BRAKE") {
      maxRate *= turnScale;
      accel *= turnScale;
    }
    const error = wrapped ? wrapAngle(target - e[axis]) : target - e[axis],
      current = ship[velocityName] || 0,
      desired =
        command.mode === "BRAKE"
          ? 0
          : Math.sign(error) *
            Math.min(maxRate, Math.sqrt(2 * accel * Math.abs(error))),
      next = approach(current, desired, accel * dt);
    let change = (current + next) * 0.5 * dt;
    if (
      command.mode !== "BRAKE" &&
      Math.abs(error) < 0.001 &&
      Math.abs(current) <= accel * dt &&
      Math.abs(next) <= accel * dt
    ) {
      change = error;
      ship[velocityName] = 0;
    } else ship[velocityName] = next;
    e[axis] += change;
  }

  function integrateManeuver(ship, command, dt) {
    const c = ship.maneuver,
      e = workEuler.setFromQuaternion(ship.rotation, "YXZ"),
      speedLimit = ship.forwardSpeed;
    if (
      command.mode === "HOLD" &&
      !ship.propulsionForward &&
      !ship.propulsionVertical &&
      !ship.propulsionLateral &&
      !ship.yawVelocity &&
      !ship.pitchVelocity &&
      !ship.rollVelocity &&
      Math.abs(wrapAngle(command.yaw - e.y)) < 1e-8 &&
      Math.abs(command.pitch - e.x) < 1e-8 &&
      Math.abs(command.roll - e.z) < 1e-8
    ) {
      ship.velocity.set(0, 0, 0);
      ship.boundaryLimited = false;
      return;
    }
    const turnScale = ship.activeRayCount > 0 ? RAY_TURN_SCALE : 1,
      previousVelocity = driftPrevious.copy(ship.velocity);
    const slow =
      command.posture === "COMBAT" || command.posture === "REFERENCE";
    rotateAxis(
      ship,
      command,
      dt,
      e,
      slow,
      turnScale,
      "y",
      "yawVelocity",
      command.yaw,
      c.max_yaw_rate,
      c.max_yaw_acceleration ?? 3.2,
      true,
    );
    rotateAxis(
      ship,
      command,
      dt,
      e,
      slow,
      turnScale,
      "x",
      "pitchVelocity",
      command.pitch,
      c.max_pitch_rate,
      c.max_pitch_acceleration ?? 2,
    );
    rotateAxis(
      ship,
      command,
      dt,
      e,
      slow,
      turnScale,
      "z",
      "rollVelocity",
      command.roll,
      c.max_roll_rate,
      c.max_roll_acceleration ?? 2,
    );
    const pitchLimit =
        c.max_pitch_radians ?? THREE.MathUtils.degToRad(c.max_pitch_angle),
      rollLimit =
        c.max_roll_radians ?? THREE.MathUtils.degToRad(c.max_roll_angle);
    e.x = THREE.MathUtils.clamp(e.x, -pitchLimit, pitchLimit);
    e.z = THREE.MathUtils.clamp(e.z, -rollLimit, rollLimit);
    if (
      Math.abs(e.x) >= pitchLimit &&
      Math.sign(e.x) === Math.sign(ship.pitchVelocity)
    )
      ship.pitchVelocity = 0;
    if (
      Math.abs(e.z) >= rollLimit &&
      Math.sign(e.z) === Math.sign(ship.rollVelocity)
    )
      ship.rollVelocity = 0;
    ship.rotation.setFromEuler(e);
    if (
      command.mode === "HOLD" &&
      !ship.propulsionForward &&
      !ship.propulsionVertical &&
      !ship.propulsionLateral &&
      ship.velocity.lengthSq() < 1e-12
    ) {
      ship.boundaryLimited = false;
      return;
    }
    const forward = workForward.set(0, 0, 1).applyQuaternion(ship.rotation),
      previousForward = ship.propulsionForward || 0,
      previousVertical = ship.propulsionVertical || 0,
      previousLateral = ship.propulsionLateral || 0;
    let requested = command.forward,
      current = previousForward;
    if (current * requested < 0) requested = 0;
    let rate =
      Math.abs(requested) < Math.abs(current)
        ? command.mode === "BRAKE"
          ? c.brake_deceleration
          : (c.normal_brake_deceleration ?? c.brake_deceleration)
        : requested < 0
          ? c.reverse_acceleration
          : c.forward_acceleration;
    if (command.mode !== "BRAKE" && requested >= 0)
      rate = Math.min(
        rate,
        Math.abs(requested) < Math.abs(current)
          ? (command.brakeLimit ?? Infinity)
          : (command.accelerationLimit ?? Infinity),
      );
    current = approach(current, requested, rate * dt);
    ship.propulsionForward = THREE.MathUtils.clamp(
      current,
      -c.max_reverse_speed,
      speedLimit,
    );
    let vertical =
      command.mode === "BRAKE" || command.mode === "HOLD"
        ? 0
        : THREE.MathUtils.clamp(
            command.verticalReference - forward.y * ship.propulsionForward,
            -c.max_vertical_speed,
            c.max_vertical_speed,
          );
    const currentVertical = ship.propulsionVertical || 0;
    if (currentVertical * vertical < 0) vertical = 0;
    const verticalBraking = Math.abs(vertical) < Math.abs(currentVertical),
      verticalRate =
        command.mode === "BRAKE"
          ? c.brake_deceleration
          : Math.min(
              verticalBraking
                ? (c.normal_brake_deceleration ?? c.brake_deceleration)
                : c.vertical_acceleration,
              verticalBraking
                ? (command.brakeLimit ?? Infinity)
                : (command.accelerationLimit ?? Infinity),
            );
    ship.propulsionVertical = approach(
      currentVertical,
      vertical,
      verticalRate * dt,
    );
    let lateral =
      command.mode === "BRAKE" || command.mode === "HOLD"
        ? 0
        : (command.lateral ?? 0);
    if (previousLateral * lateral < 0) lateral = 0;
    const lateralBraking = Math.abs(lateral) < Math.abs(previousLateral),
      lateralRate =
        command.mode === "BRAKE"
          ? c.brake_deceleration
          : lateralBraking
            ? Math.min(
                c.normal_brake_deceleration ?? c.brake_deceleration,
                command.brakeLimit ?? Infinity,
              )
            : Math.min(
                c.lateral_acceleration ?? c.forward_acceleration * 0.5,
                command.accelerationLimit ?? Infinity,
              );
    ship.propulsionLateral = approach(
      previousLateral,
      lateral,
      lateralRate * dt,
    );
    if (command.mode !== "BRAKE") {
      const dl = ship.propulsionLateral - previousLateral,
        df = ship.propulsionForward - previousForward,
        dv = ship.propulsionVertical - previousVertical,
        change = Math.hypot(df, dv, dl),
        slowing =
          Math.hypot(
            ship.propulsionForward,
            ship.propulsionVertical,
            ship.propulsionLateral,
          ) < Math.hypot(previousForward, previousVertical, previousLateral),
        limit =
          (command.propulsionMode === "AUXILIARY"
            ? Math.min(
                slowing
                  ? (c.normal_brake_deceleration ?? c.brake_deceleration)
                  : c.forward_acceleration,
                slowing
                  ? (command.brakeLimit ?? Infinity)
                  : (command.accelerationLimit ?? Infinity),
              )
            : slowing
              ? (command.brakeLimit ?? Infinity)
              : (command.accelerationLimit ?? Infinity)) * dt;
      if (change > limit) {
        ship.propulsionForward = previousForward + (df * limit) / change;
        ship.propulsionVertical = previousVertical + (dv * limit) / change;
        ship.propulsionLateral = previousLateral + (dl * limit) / change;
      }
    }
    ship.velocity.copy(forward).multiplyScalar(ship.propulsionForward);
    ship.velocity.y += ship.propulsionVertical;
    if (ship.propulsionLateral) {
      const h = Math.hypot(forward.x, forward.z),
        rx = h > 1e-8 ? forward.z / h : Math.cos(e.y),
        rz = h > 1e-8 ? -forward.x / h : -Math.sin(e.y);
      ship.velocity.x += rx * ship.propulsionLateral;
      ship.velocity.z += rz * ship.propulsionLateral;
    }
    const desiredSpeed = ship.velocity.length(),
      oldSpeed = previousVelocity.length(),
      driftEligible =
        command.propulsionMode !== "AUXILIARY" &&
        Math.abs(ship.propulsionLateral) < 1e-4 &&
        (command.mode === "TRACK" ||
          (command.mode === "STOP" && (command.distance ?? 0) > 0.3)) &&
        ship.propulsionForward > 0 &&
        !ship.collisionLimited &&
        !ship.boundaryLimited &&
        !ship.yieldState &&
        !ship.recoveryCommand &&
        desiredSpeed > 0.1 &&
        oldSpeed > 0.1;
    if (driftEligible) {
      previousVelocity.multiplyScalar(1 / oldSpeed);
      const direction = driftDirection
        .copy(ship.velocity)
        .multiplyScalar(1 / desiredSpeed);
      if (previousVelocity.dot(direction) > 0) {
        const weight =
            command.mode === "STOP"
              ? Math.min(1, Math.max(0, ((command.distance ?? 0) - 0.3) / 1.7))
              : command.correctionRadius > 0
                ? 0.25
                : 1,
          lag =
            (dt === CONFIG.dt ? fixedDrift : Math.exp(-dt / DRIFT_TAU)) *
            weight;
        ship.velocity
          .copy(
            direction
              .multiplyScalar(1 - lag)
              .addScaledVector(previousVelocity, lag)
              .normalize(),
          )
          .multiplyScalar(desiredSpeed);
      }
    }
    const normalCap = Math.min(
        speedLimit,
        command.compositeLimit ?? speedLimit,
      ),
      auxCap = Math.min(
        normalCap,
        c.max_auxiliary_speed ?? ship.forwardSpeed * 0.3,
      ),
      cap =
        command.propulsionMode === "AUXILIARY" && oldSpeed <= auxCap + 1e-6
          ? auxCap
          : normalCap,
      length = ship.velocity.length();
    if (length > cap && length > 0) {
      const scale = cap / length;
      ship.propulsionForward *= scale;
      ship.propulsionVertical *= scale;
      ship.propulsionLateral *= scale;
      ship.velocity.multiplyScalar(scale);
    }
    let fraction = 1;
    for (const axis of axes) {
      const delta = ship.velocity[axis] * dt;
      if (delta > 0)
        fraction = Math.min(
          fraction,
          Math.max(0, (BATTLEFIELD.max[axis] - ship.position[axis]) / delta),
        );
      else if (delta < 0)
        fraction = Math.min(
          fraction,
          Math.max(0, (BATTLEFIELD.min[axis] - ship.position[axis]) / delta),
        );
    }
    ship.position.addScaledVector(ship.velocity, dt * fraction);
    if (fraction < 1) {
      ship.velocity.multiplyScalar(fraction);
      ship.propulsionForward *= fraction;
      ship.propulsionVertical *= fraction;
      ship.propulsionLateral *= fraction;
    }
    ship.boundaryLimited = fraction < 1;
    const diagnostic = ship.maneuverCommand || (ship.maneuverCommand = {});
    Object.assign(diagnostic, {
      mode: command.mode,
      forward: requested,
      vertical,
      yaw: command.yaw,
      pitch: command.pitch,
      roll: command.roll,
    });
  }
  function steerShip(ship, target, dt, options = {}) {
    integrateManeuver(
      ship,
      navigateShip(ship, target, options, (ship.navigationCommand ??= {})),
      dt,
    );
  }
  // Planning uses the same step on an isolated state. The original ship and command remain unchanged.
  function cloneManeuverState(ship) {
    return {
      id: ship.id,
      position: ship.position.clone(),
      velocity: ship.velocity.clone(),
      rotation: ship.rotation.clone(),
      activeRayCount: ship.activeRayCount || 0,
      collisionLimited: ship.collisionLimited,
      boundaryLimited: ship.boundaryLimited,
      forwardSpeed: ship.forwardSpeed,
      maneuver: ship.maneuver,
      propulsionForward: ship.propulsionForward || 0,
      propulsionVertical: ship.propulsionVertical || 0,
      propulsionLateral: ship.propulsionLateral || 0,
      propulsionMode: ship.propulsionMode ?? "MAIN",
      yawVelocity: ship.yawVelocity || 0,
      pitchVelocity: ship.pitchVelocity || 0,
      rollVelocity: ship.rollVelocity || 0,
      navigationState: ship.navigationState
        ? { ...ship.navigationState }
        : undefined,
    };
  }
  function predictManeuver(ship, target, ticks, options = {}) {
    if (!Number.isSafeInteger(ticks) || ticks < 0)
      throw new Error("예측 틱이 올바르지 않습니다.");
    const predicted = cloneManeuverState(ship);
    for (let i = 0; i < ticks; i++)
      steerShip(predicted, target, CONFIG.dt, options);
    return predicted;
  }
  return {
    NAVIGATION_CONFIG,
    AUXILIARY_CONFIG,
    choosePropulsion,
    navigateShip,
    integrateManeuver,
    steerShip,
    cloneManeuverState,
    predictManeuver,
  };
}
