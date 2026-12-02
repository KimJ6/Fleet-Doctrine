import * as THREE from "three";
export function createCameraInput({ camera, orbit, isPicking, bounds }) {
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
      (isPicking() && (event.code === "KeyR" || event.code === "KeyF")) ||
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
    previous = new THREE.Vector3();
  let follow = null,
    transition = null;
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
    const endSpherical = new THREE.Spherical().setFromVector3(
      new THREE.Vector3(1, 0.8, 1).normalize().multiplyScalar(distance),
    );
    const angle =
      THREE.MathUtils.euclideanModulo(
        endSpherical.theta - startSpherical.theta + Math.PI,
        2 * Math.PI,
      ) - Math.PI;
    transition = {
      elapsed: 0,
      duration: 0.85,
      startTarget: orbit.target.clone(),
      endTarget: target.clone(),
      startSpherical,
      endSpherical,
      angle,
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
      duration: 0.85,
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
    if (transition && cameraKeys.size) transition = null;
    if (transition) {
      const t = transition;
      t.elapsed = Math.min(t.duration, t.elapsed + dt);
      const progress = t.elapsed / t.duration,
        ease = progress * progress * (3 - 2 * progress);
      orbit.target.lerpVectors(t.startTarget, t.endTarget, ease);
      const spherical = new THREE.Spherical(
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
    camera.getWorldDirection(cameraForward);
    cameraRight.setFromMatrixColumn(camera.matrix, 0).normalize();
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
            camera.position.distanceTo(orbit.target) * 0.75,
            20,
            200,
          ) * dt,
        );
      camera.position.add(cameraMove);
      orbit.target.add(cameraMove);
    }
  }
  return {
    cameraKeys,
    updateCamera,
    focus,
    stopFollowing,
    retargetFollowing,
    updateLimit,
  };
}
