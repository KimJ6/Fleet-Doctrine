import * as THREE from "three";
export function createCameraInput({ camera, orbit, bounds, onManualMove }) {
  const cameraKeys = new Set();
  const cameraKeyCodes = new Set([
    "KeyW",
    "KeyA",
    "KeyS",
    "KeyD",
    "KeyR",
    "KeyF",
  ]);
  const editable = (element) =>
    element instanceof HTMLElement &&
    (element.matches(
      "input:not([type=button]):not([type=submit]):not([type=checkbox]):not([type=radio]), textarea",
    ) ||
      element.isContentEditable);
  window.addEventListener("keydown", (event) => {
    if (
      !cameraKeyCodes.has(event.code) ||
      editable(event.target) ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey
    )
      return;
    event.preventDefault();
    cameraKeys.add(event.code);
  });
  window.addEventListener("keyup", (event) => cameraKeys.delete(event.code));
  window.addEventListener("blur", () => cameraKeys.clear());
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) cameraKeys.clear();
  });
  document.addEventListener("focusin", (event) => {
    if (editable(event.target)) cameraKeys.clear();
  });
  const cameraForward = new THREE.Vector3();
  const cameraRight = new THREE.Vector3();
  const cameraMove = new THREE.Vector3();
  const worldUp = new THREE.Vector3(0, 1, 0);
  const min = new THREE.Vector3(bounds.min.x, bounds.min.y, bounds.min.z);
  const max = new THREE.Vector3(bounds.max.x, bounds.max.y, bounds.max.z);
  const radius = max.clone().sub(min).length() * 0.5;
  const delta = new THREE.Vector3(),
    previous = new THREE.Vector3(),
    boundedTarget = new THREE.Vector3(),
    overflowMove = new THREE.Vector3(),
    cameraOffset = new THREE.Vector3(),
    panStart = new THREE.Vector3(),
    alignTarget = new THREE.Vector3(),
    spherical = new THREE.Spherical();
  let follow = null,
    transition = null,
    panPointer = null,
    panMoved = false;
  orbit.rotateSpeed = 0.7;
  orbit.dampingFactor = 0.12;
  function constrainTarget() {
    boundedTarget.copy(orbit.target).clamp(min, max).sub(orbit.target);
    orbit.target.add(boundedTarget);
    camera.position.add(boundedTarget);
  }
  const element = orbit.domElement;
  element.addEventListener("pointerdown", (event) => {
    if (event.button !== 1) return;
    panPointer = event.pointerId;
    panMoved = false;
    panStart.copy(orbit.target);
  });
  function checkPan() {
    if (panPointer === null) return;
    constrainTarget();
    if (panMoved && panStart.distanceToSquared(orbit.target) > 1e-12) onManualMove();
    panStart.copy(orbit.target);
  }
  element.addEventListener("pointermove", (event) => {
    if (event.pointerId === panPointer) {
      if (event.movementX || event.movementY) panMoved = true;
      checkPan();
    }
  });
  window.addEventListener("pointerup", (event) => {
    if (event.pointerId === panPointer) { checkPan(); panPointer = null; }
  });
  element.addEventListener("pointercancel", () => { panPointer = null; });
  orbit.addEventListener("start", () => {
    transition = null;
  });
  function halfFov() {
    const v = THREE.MathUtils.degToRad(camera.getEffectiveFOV()) / 2;
    return Math.min(v, Math.atan(Math.tan(v) * camera.aspect));
  }
  function updateLimit() {
    orbit.maxDistance = Math.max(
      orbit.minDistance,
      radius / Math.sin(halfFov()),
    );
  }
  function focus(getPosition, points) {
    const position = getPosition();
    if (!position) return;
    follow = getPosition;
    previous.copy(position);
    const box = new THREE.Box3();
    for (const item of points) {
      const r = item.radius || 1;
      box.expandByPoint(item.position.clone().addScalar(r));
      box.expandByPoint(item.position.clone().addScalar(-r));
    }
    if (box.isEmpty()) box.expandByPoint(position);
    const target = box.getCenter(new THREE.Vector3()),
      r = Math.max(2, box.getSize(new THREE.Vector3()).length() / 2);
    const distance = Math.min(
      orbit.maxDistance,
      Math.max(orbit.minDistance, (r / Math.sin(halfFov())) * 1.2),
    );
    const damping = orbit.enableDamping;
    orbit.enableDamping = false;
    orbit.update();
    orbit.enableDamping = damping;
    const startSpherical = new THREE.Spherical().setFromVector3(
      camera.position.clone().sub(orbit.target),
    );
    const endSpherical = startSpherical.clone();
    endSpherical.radius = distance;
    transition = {
      elapsed: 0,
      duration: 0.4,
      startTarget: orbit.target.clone(),
      endTarget: target.clone(),
      startSpherical,
      endSpherical,
      angle: 0,
    };
  }
  function stopFollowing() {
    follow = null;
    transition = null;
  }
  function retargetFollowing() {
    if (!follow) return;
    const position = follow();
    if (!position) return;
    const shift = position.clone().sub(previous);
    previous.copy(position);
    const startSpherical = new THREE.Spherical().setFromVector3(
      camera.position.clone().sub(orbit.target),
    );
    transition = {
      elapsed: 0,
      duration: 0.4,
      startTarget: orbit.target.clone(),
      endTarget: orbit.target.clone().add(shift),
      startSpherical,
      endSpherical: startSpherical.clone(),
      angle: 0,
    };
  }
  function updateCamera(dt) {
    updateLimit();
    if (follow) {
      const position = follow();
      if (position) {
        delta.copy(position).sub(previous);
        if (transition) transition.endTarget.add(delta);
        else {
          camera.position.add(delta);
          orbit.target.add(delta);
        }
        previous.copy(position);
      } else stopFollowing();
    }
    if (transition) {
      const t = transition;
      t.elapsed = Math.min(t.duration, t.elapsed + dt);
      const progress = t.elapsed / t.duration,
        ease = progress * progress * (3 - 2 * progress);
      orbit.target.lerpVectors(t.startTarget, t.endTarget, ease);
      spherical.set(
        THREE.MathUtils.lerp(
          t.startSpherical.radius,
          t.endSpherical.radius,
          ease,
        ),
        THREE.MathUtils.lerp(t.startSpherical.phi, t.endSpherical.phi, ease),
        t.startSpherical.theta + t.angle * ease,
      );
      camera.position.setFromSpherical(spherical).add(orbit.target);
      if (progress >= 1) transition = null;
    }
    orbit.update();
    constrainTarget();
    checkPan();
    moveCamera(dt);
    const distance = camera.position.distanceTo(orbit.target);
    if (distance > orbit.maxDistance)
      camera.position
        .sub(orbit.target)
        .multiplyScalar(orbit.maxDistance / distance)
        .add(orbit.target);
    camera.updateMatrixWorld();
  }
  updateLimit();
  function moveCamera(dt) {
    const azimuth = orbit.getAzimuthalAngle();
    cameraForward.set(-Math.sin(azimuth), 0, -Math.cos(azimuth));
    cameraRight.set(Math.cos(azimuth), 0, -Math.sin(azimuth));
    cameraMove.set(0, 0, 0);
    if (cameraKeys.has("KeyW")) cameraMove.add(cameraForward);
    if (cameraKeys.has("KeyS")) cameraMove.sub(cameraForward);
    if (cameraKeys.has("KeyD")) cameraMove.add(cameraRight);
    if (cameraKeys.has("KeyA")) cameraMove.sub(cameraRight);
    if (cameraKeys.has("KeyR")) cameraMove.add(worldUp);
    if (cameraKeys.has("KeyF")) cameraMove.sub(worldUp);
    if (cameraMove.lengthSq() > 0) {
      cameraMove
        .normalize()
        .multiplyScalar(
          THREE.MathUtils.clamp(
            camera.position.distanceTo(orbit.target) * 0.65,
            2,
            200,
          ) * dt,
        );
      boundedTarget.copy(orbit.target).add(cameraMove).clamp(min, max);
      boundedTarget.sub(orbit.target);
      overflowMove.copy(cameraMove).sub(boundedTarget);
      if (overflowMove.lengthSq() > 1e-12) {
        // Clip the residual movement to the allowed orbit-distance shell.
        cameraOffset.copy(camera.position).sub(orbit.target);
        const a = overflowMove.lengthSq(),
          b = cameraOffset.dot(overflowMove),
          lengthSq = cameraOffset.lengthSq(),
          minSq = orbit.minDistance * orbit.minDistance,
          maxSq = orbit.maxDistance * orbit.maxDistance;
        let fraction = 1;
        const minDiscriminant = b * b - a * (lengthSq - minSq);
        if (b < 0 && minDiscriminant >= 0) {
          const entry = (-b - Math.sqrt(minDiscriminant)) / a;
          if (entry >= 0 && entry < fraction) fraction = entry;
        }
        if (lengthSq + 2 * b + a > maxSq) {
          const maxDiscriminant = Math.max(0, b * b - a * (lengthSq - maxSq));
          fraction = Math.min(fraction, Math.max(0, (-b + Math.sqrt(maxDiscriminant)) / a));
        }
        overflowMove.multiplyScalar(fraction);
      }
      if (boundedTarget.lengthSq() > 1e-12 || overflowMove.lengthSq() > 1e-12) {
        onManualMove();
        camera.position.add(boundedTarget).add(overflowMove);
        orbit.target.add(boundedTarget);
        if (overflowMove.lengthSq() > 1e-12) camera.lookAt(orbit.target);
      }
    }
  }
  function align(direction) {
    transition = null;
    alignTarget.copy(orbit.target);
    const distance = camera.position.distanceTo(orbit.target);
    const damping = orbit.enableDamping;
    orbit.enableDamping = false;
    orbit.update();
    orbit.enableDamping = damping;
    orbit.target.copy(alignTarget);
    camera.position.copy(orbit.target).addScaledVector(direction, distance);
    camera.up.set(0, 1, 0);
    camera.lookAt(orbit.target);
    orbit.update();
    constrainTarget();
  }
  return {
    cameraKeys,
    updateCamera,
    focus,
    stopFollowing,
    retargetFollowing,
    updateLimit,
    align,
  };
}
