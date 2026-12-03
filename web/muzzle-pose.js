import * as THREE from "three";
const axes = {
  x: new THREE.Vector3(1, 0, 0),
  y: new THREE.Vector3(0, 1, 0),
  z: new THREE.Vector3(0, 0, 1),
};
const matrix = new THREE.Matrix4(),
  local = new THREE.Matrix4(),
  rotation = new THREE.Quaternion(),
  axisRotation = new THREE.Quaternion(),
  resultRotation = new THREE.Quaternion(),
  resultScale = new THREE.Vector3();
// Capture immutable local transforms once; candidate aim evaluation never changes scene nodes.
export function captureMuzzleChain(root, weapon, muzzle) {
  const nodes = [];
  for (let node = muzzle; node && node !== root; node = node.parent)
    nodes.push(node);
  if (!nodes.length || nodes[nodes.length - 1].parent !== root)
    throw new Error("포구가 함선 계층에 속하지 않습니다.");
  return {
    rootScale: root.scale.clone(),
    parts: nodes.reverse().map((node) => ({
      position: node.position.clone(),
      scale: node.scale.clone(),
      rotation: (node === weapon.pivot
        ? weapon.restTurret
        : weapon.barrels.includes(node)
          ? weapon.restBarrels[weapon.barrels.indexOf(node)]
          : node.quaternion
      ).clone(),
      rotationKind:
        node === weapon.pivot
          ? "yaw"
          : weapon.barrels.includes(node)
            ? "pitch"
            : null,
    })),
  };
}
export function muzzlePoseFromData(
  chain,
  weapon,
  shipPosition,
  shipRotation,
  yaw = weapon.yaw,
  pitch = weapon.pitch,
  out = null,
) {
  matrix.compose(shipPosition, shipRotation, chain.rootScale);
  for (const part of chain.parts) {
    rotation.copy(part.rotation);
    if (part.rotationKind === "yaw")
      rotation.multiply(
        axisRotation.setFromAxisAngle(
          axes[weapon.settings.yawAxis],
          THREE.MathUtils.degToRad(
            yaw *
              (weapon.key === "D01_Hull_L" || weapon.key === "D01_W01"
                ? -1
                : 1),
          ),
        ),
      );
    if (part.rotationKind === "pitch")
      rotation.multiply(
        axisRotation.setFromAxisAngle(
          axes[weapon.settings.pitchAxis],
          THREE.MathUtils.degToRad(pitch * weapon.settings.pitchSign),
        ),
      );
    matrix.multiply(local.compose(part.position, rotation, part.scale));
  }
  const position = out?.position ?? new THREE.Vector3();
  matrix.decompose(position, resultRotation, resultScale);
  const direction = (out?.direction ?? new THREE.Vector3()).set(0, 0, 1)
    .applyQuaternion(resultRotation).normalize();
  if (out) return out;
  return {
    position,
    direction,
  };
}
// Cache coarse rig-local firing directions; exact firing and collision checks remain separate.
export function buildWeaponAimSamples(
  weapon,
  pitchLimits = () => weapon.settings.pitch,
) {
  const sampleRange = (lo, hi, step) => {
    const values = [lo, hi];
    if (lo <= 0 && hi >= 0) values.push(0);
    for (let v = Math.ceil(lo / step) * step; v < hi; v += step) values.push(v);
    return [...new Set(values)].sort((a, b) => a - b);
  };
  const yawValues = weapon.pivot
      ? sampleRange(weapon.settings.yaw[0], weapon.settings.yaw[1], 45)
      : [0],
    directions = [];
  for (const yaw of yawValues) {
    const [lo, hi] = pitchLimits(yaw),
      pitchValues = weapon.pivot ? sampleRange(lo, hi, 15) : [0];
    for (const pitch of pitchValues)
      for (const chain of weapon.muzzleChains) {
        const direction = muzzlePoseFromData(
          chain,
          weapon,
          new THREE.Vector3(),
          new THREE.Quaternion(),
          yaw,
          pitch,
        ).direction;
        directions.push(direction.x, direction.y, direction.z);
      }
  }
  return new Float32Array(directions);
}
