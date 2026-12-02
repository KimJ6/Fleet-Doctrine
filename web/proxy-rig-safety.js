import * as THREE from "three";
import { applyPose } from "../rigging-test/rig-control.js";

const definitionBounds = new WeakMap();
const hullBounds = new WeakMap();

function sharedDefinitionBounds(definition) {
  let box = definitionBounds.get(definition);
  if (!box) {
    box = new THREE.Box3(
      new THREE.Vector3().fromArray(definition.min),
      new THREE.Vector3().fromArray(definition.max),
    );
    definitionBounds.set(definition, box);
  }
  return box;
}

function sharedHullBounds(collider) {
  let bounds = hullBounds.get(collider);
  if (bounds) return bounds;
  const hullSideInset = collider.shipTypeId === "D04" ? 0.1 : 0.25;
  bounds = collider.boxes.map((b) => ({
    source: new THREE.Box3(
      new THREE.Vector3(
        b[0] + (b[3] - b[0]) * hullSideInset,
        b[1] + (b[4] - b[1]) * 0.25,
        b[2],
      ),
      new THREE.Vector3(
        b[3] - (b[3] - b[0]) * hullSideInset,
        b[4] - (b[4] - b[1]) * 0.25,
        b[5],
      ),
    ),
    motionSource: new THREE.Box3(
      new THREE.Vector3(
        b[0] + (b[3] - b[0]) * 0.25,
        b[1] + (b[4] - b[1]) * 0.25,
        b[2],
      ),
      new THREE.Vector3(
        b[3] - (b[3] - b[0]) * 0.25,
        b[4] - (b[4] - b[1]) * 0.25,
        b[5],
      ),
    ),
  }));
  hullBounds.set(collider, bounds);
  return bounds;
}

function overlapFraction(a, b) {
  const intersection =
    Math.max(0, Math.min(a.max.x, b.max.x) - Math.max(a.min.x, b.min.x)) *
    Math.max(0, Math.min(a.max.y, b.max.y) - Math.max(a.min.y, b.min.y)) *
    Math.max(0, Math.min(a.max.z, b.max.z) - Math.max(a.min.z, b.min.z));
  const volume = (box) =>
    Math.max(0, box.max.x - box.min.x) *
    Math.max(0, box.max.y - box.min.y) *
    Math.max(0, box.max.z - box.min.z);
  const smaller = Math.min(volume(a), volume(b));
  return smaller > 1e-15 ? intersection / smaller : 0;
}
export function approximateMoveBatch(rig, proposals) {
  const safety = rig.safety;
  for (const { weapon, yaw, pitch } of proposals) {
    const pairs = [
      ...new Set(
        [weapon.pivot, ...weapon.barrels].flatMap(
          (owner) => safety.pairsByOwner.get(owner) ?? [],
        ),
      ),
    ];
    safety.update();
    const before = pairs.map(([a, b]) => overlapFraction(a.box, b.box));
    const oldYaw = weapon.yaw,
      oldPitch = weapon.pitch;
    weapon.yaw = yaw;
    weapon.pitch = pitch;
    applyPose(weapon);
    safety.update();
    if (
      pairs.some(([a, b], i) => {
        const next = overlapFraction(a.box, b.box);
        return next > 0.65 && next > before[i] + 0.2;
      })
    ) {
      weapon.yaw = oldYaw;
      weapon.pitch = oldPitch;
      applyPose(weapon);
    }
  }
}

// Bounds are shared by type; only transformed boxes belong to each ship.
export class ProxyRigSafety {
  constructor(root, weapons, definitions, nodes, hullName, collider) {
    this.root = root;
    this.weapons = weapons;
    const owners = new Set(
      weapons.flatMap((w) => [w.pivot, ...w.barrels]).filter(Boolean),
    );
    this.parts = definitions.flatMap((def) => {
      const node = nodes.get(def.partId);
      if (!node) throw Error("프록시 부품 누락: " + def.partId);
      if (node.name === hullName) return [];
      let owner = node;
      while (owner && !owners.has(owner)) owner = owner.parent;
      return [
        {
          node,
          owner,
          source: sharedDefinitionBounds(def),
          box: new THREE.Box3(),
        },
      ];
    });
    // D04 has broad forward shoulders that intersect the neutral firing line;
    // keep more of their width than the generic central-hull approximation.
    for (const bounds of sharedHullBounds(collider))
      this.parts.push({
        node: root,
        owner: null,
        hull: true,
        source: bounds.source,
        motionSource: bounds.motionSource,
        box: new THREE.Box3(),
      });
    this.fixedPairs = [];
    this.dynamicPairs = [];
    for (let i = 0; i < this.parts.length; i++)
      for (let j = i + 1; j < this.parts.length; j++) {
        const a = this.parts[i],
          b = this.parts[j];
        if (a.owner === b.owner || (!a.owner && !b.owner)) continue;
        (a.owner && b.owner ? this.dynamicPairs : this.fixedPairs).push([a, b]);
      }
    this.pairsByOwner = new Map();
    for (const pair of [...this.fixedPairs, ...this.dynamicPairs]) {
      for (const owner of new Set(
        pair.map((part) => part.owner).filter(Boolean),
      )) {
        if (!this.pairsByOwner.has(owner)) this.pairsByOwner.set(owner, []);
        this.pairsByOwner.get(owner).push(pair);
      }
    }
    this.motionInvariant = false;
    this.inverse = new THREE.Matrix4();
    this.matrix = new THREE.Matrix4();
    this.ray = new THREE.Ray();
    this.hit = new THREE.Vector3();
    this.expanded = new THREE.Box3();
    this.direction = new THREE.Vector3();
    this.origin = new THREE.Vector3();
    this.rotation = new THREE.Quaternion();
    this.poseCache = new Float64Array(weapons.length * 2).fill(NaN);
    this.localRay = new THREE.Ray();
    this.localHit = new THREE.Vector3();
    this.localOrigin = new THREE.Vector3();
    this.localDirection = new THREE.Vector3();
    this.partScale = new THREE.Vector3();
  }
  ensureMotionCandidates() {}
  update() {
    this.root.updateWorldMatrix(true, false);
    this.inverse.copy(this.root.matrixWorld).invert();
    let changed = false;
    for (let i = 0; i < this.weapons.length; i++) {
      const weapon = this.weapons[i];
      if (
        this.poseCache[i * 2] !== weapon.yaw ||
        this.poseCache[i * 2 + 1] !== weapon.pitch
      )
        changed = true;
      this.poseCache[i * 2] = weapon.yaw;
      this.poseCache[i * 2 + 1] = weapon.pitch;
    }
    if (!changed && this.weapons.length) return;
    this.root.updateWorldMatrix(false, true);
    for (const part of this.parts) {
      this.matrix.multiplyMatrices(this.inverse, part.node.matrixWorld);
      part.box.copy(part.motionSource ?? part.source).applyMatrix4(this.matrix);
      (part.toRoot ??= new THREE.Matrix4()).copy(this.matrix);
      (part.fromRoot ??= new THREE.Matrix4()).copy(this.matrix).invert();
      this.partScale.setFromMatrixScale(this.matrix);
      part.minScale = Math.max(
        1e-9,
        Math.min(this.partScale.x, this.partScale.y, this.partScale.z),
      );
    }
  }
  muzzleBlocked(node, { radius = 0, range = 0, muzzleClearance = 0 } = {}) {
    this.update();
    node.getWorldPosition(this.origin);
    node.getWorldQuaternion(this.rotation);
    this.direction.set(0, 0, 1).applyQuaternion(this.rotation);
    this.origin.applyMatrix4(this.inverse);
    this.direction.transformDirection(this.inverse);
    this.ray.set(this.origin, this.direction);
    for (const part of this.parts) {
      this.localOrigin.copy(this.origin).applyMatrix4(part.fromRoot);
      this.localDirection
        .copy(this.direction)
        .transformDirection(part.fromRoot);
      this.localRay.set(this.localOrigin, this.localDirection);
      this.expanded
        .copy(part.source)
        .expandByScalar(part.hull ? 0 : radius / part.minScale);
      const hit = this.localRay.intersectBox(this.expanded, this.localHit);
      if (!hit) continue;
      const distance = this.hit
        .copy(hit)
        .applyMatrix4(part.toRoot)
        .distanceTo(this.origin);
      if (distance > range) continue;
      // A short exit from the immediate mounting surface is allowed.
      if (
        this.expanded.containsPoint(this.localOrigin) &&
        distance <= Math.max(muzzleClearance, radius * 2 + 0.05)
      )
        continue;
      if (distance <= muzzleClearance) continue;
      return true;
    }
    return false;
  }
  dispose() {}
}
