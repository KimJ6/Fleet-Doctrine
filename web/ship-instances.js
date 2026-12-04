import * as THREE from "three";

// Logical ship nodes remain available for aiming, markers and picking.
export function createShipInstances(scene, views) {
  const batches = new Map(),
    ships = new Map(),
    hidden = new THREE.Matrix4().makeScale(0, 0, 0);
  function batchFor(mesh) {
    let materials = batches.get(mesh.geometry);
    if (!materials) batches.set(mesh.geometry, (materials = new Map()));
    let batch = materials.get(mesh.material);
    if (!batch) {
      batch = {
        geometry: mesh.geometry,
        material: mesh.material,
        capacity: 0,
        count: 0,
        free: [],
        entries: new Set(),
        visibleCount: 0,
        mesh: null,
      };
      materials.set(mesh.material, batch);
    }
    return batch;
  }
  function grow(batch, capacity) {
    const next = new THREE.InstancedMesh(
      batch.geometry,
      batch.material,
      capacity,
    );
    next.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    next.frustumCulled = false;
    next.count = batch.count;
    if (batch.mesh) {
      const matrix = new THREE.Matrix4();
      for (let i = 0; i < batch.count; i++) {
        batch.mesh.getMatrixAt(i, matrix);
        next.setMatrixAt(i, matrix);
      }
      scene.remove(batch.mesh);
      batch.mesh.dispose();
    }
    batch.mesh = next;
    batch.capacity = capacity;
    scene.add(next);
  }
  function add(id, view) {
    const entries = [];
    let canDetach =
      view.parent === scene && scene.matrixWorld.equals(new THREE.Matrix4());
    view.traverse((node) => {
      if (
        node.isSkinnedMesh ||
        node.isLine ||
        node.isPoints ||
        node.isSprite ||
        (node.isMesh && (Array.isArray(node.material) || !node.visible))
      )
        canDetach = false;
      if (!node.isMesh || Array.isArray(node.material) || !node.visible) return;
      const batch = batchFor(node);
      const slot = batch.free.length ? batch.free.pop() : batch.count++;
      if (batch.count > batch.capacity)
        grow(batch, Math.max(4, batch.capacity * 2));
      batch.mesh.count = batch.count;
      const entry = {
        node,
        batch,
        slot,
        visible: null,
        matrix: new THREE.Matrix4(),
      };
      entries.push(entry);
      batch.entries.add(entry);
      node.userData.instanceHidden = true;
      node.visible = false;
    });
    // Fully instanced models are logical picking/rig trees, not render roots.
    if (canDetach) scene.remove(view);
    ships.set(id, { view, entries });
  }
  function remove(ship) {
    for (const entry of ship.entries) {
      const b = entry.batch;
      b.mesh.setMatrixAt(entry.slot, hidden);
      b.mesh.instanceMatrix.needsUpdate = true;
      b.free.push(entry.slot);
      b.entries.delete(entry);
    }
  }
  function update() {
    for (const [id, ship] of ships)
      if (views.get(id) !== ship.view) {
        remove(ship);
        ships.delete(id);
      }
    for (const [id, view] of views) if (!ships.has(id)) add(id, view);
    for (const materials of batches.values())
      for (const batch of materials.values()) batch.visibleCount = 0;
    for (const { view, entries } of ships.values()) {
      if (view.visible) view.updateWorldMatrix(true, true);
      for (const entry of entries) {
        const { node, batch, slot } = entry;
        let visible = view.visible;
        for (let p = node.parent; visible && p && p !== view; p = p.parent)
          visible = p.visible;
        if (visible) batch.visibleCount++;
        if (
          entry.visible !== visible ||
          (visible && !entry.matrix.equals(node.matrixWorld))
        ) {
          batch.mesh.setMatrixAt(slot, visible ? node.matrixWorld : hidden);
          batch.mesh.instanceMatrix.needsUpdate = true;
          entry.visible = visible;
          if (visible) entry.matrix.copy(node.matrixWorld);
        }
      }
    }
    for (const materials of batches.values())
      for (const batch of materials.values())
        if (batch.mesh) batch.mesh.visible = batch.visibleCount > 0;
  }
  return { update };
}
