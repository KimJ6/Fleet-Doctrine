import { invalidateRoster } from "./roster.js";
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { muzzlePoseFromData } from "./muzzle-pose.js";
import { ProxyRigSafety } from "./proxy-rig-safety.js";
import { validateColliderProfile } from "./collider-profile.js";

const assetRoot = new URL("../generated/ship-assets/", window.location.href);
async function getAsset(url, binary = false) {
  const response = await fetch(url, { cache: "no-store" });
  if (!response.ok)
    throw Error(
      "생성 에셋을 읽을 수 없습니다. npm run build:assets를 실행하세요: " + url,
    );
  return binary ? response.arrayBuffer() : response.json();
}
async function hash(bytes) {
  return Array.from(
    new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
    (b) => b.toString(16).padStart(2, "0"),
  ).join("");
}
function vector(value) {
  return new THREE.Vector3(value.x, value.y, value.z);
}
function hydrateChain(chain) {
  return {
    rootScale: vector(chain.rootScale),
    parts: chain.parts.map((p) => ({
      position: vector(p.position),
      scale: vector(p.scale),
      rotation: new THREE.Quaternion().fromArray(p.rotation),
      rotationKind: p.rotationKind,
    })),
  };
}

export async function loadShipViews({ state, balance, scene, views, rigs }) {
  const manifest = await getAsset(new URL("manifest.json", assetRoot));
  if (
    manifest.schemaVersion !== 1 ||
    manifest.coordinateVersion !== "center-shared-lc01-destroyer2-rotateY90-v4"
  )
    throw Error(
      "생성 에셋 버전이 맞지 않습니다. npm run build:assets를 실행하세요.",
    );
  for (const name of ["ships", "ship_weapons", "weapon_types", "game_rules"]) {
    const response = await fetch(
      new URL(`../data/balance/${name}.csv`, import.meta.url),
      { cache: "no-store" },
    );
    if (
      !response.ok ||
      (await hash(await response.arrayBuffer())) !== manifest.inputs[name]
    )
      throw Error(
        `생성 에셋과 ${name}.csv가 다릅니다. npm run build:assets를 실행하세요.`,
      );
  }
  const loader = new GLTFLoader(),
    models = new Map();
  state.shipSpawnRadii = new Map();
  state.aiWeaponProfiles = new Map();
  state.aiGeometryMetadata = new Map();
  await Promise.all(
    [...balance.shipSpecs.values()]
      .filter((s) => s.enabled)
      .map(async (spec) => {
        const item = manifest.ships[spec.id];
        if (!item)
          throw Error(
            spec.id + " 생성 에셋 누락. npm run build:assets를 실행하세요.",
          );
        const [metadataBytes, glb] = await Promise.all([
          getAsset(new URL(item.metadata, assetRoot), true),
          getAsset(new URL(item.glb, assetRoot), true),
        ]);
        if (
          !item.glbHash ||
          !item.metadataHash ||
          (await hash(glb)) !== item.glbHash ||
          (await hash(metadataBytes)) !== item.metadataHash
        )
          throw Error(
            spec.id +
              " 생성 에셋 해시 불일치. npm run build:assets를 실행하세요.",
          );
        const metadata = JSON.parse(new TextDecoder().decode(metadataBytes));
        if (
          metadata.id !== spec.id ||
          metadata.sourceHash !== item.sourceHash ||
          metadata.referenceHash !== manifest.referenceHash ||
          !Number.isFinite(metadata.spawnRadius) ||
          metadata.spawnRadius <= 0
        )
          throw Error(
            spec.id +
              " 생성 메타데이터 불일치. npm run build:assets를 실행하세요.",
          );
        const profile = validateColliderProfile(
          metadata.collider,
          spec.id,
          item.sourceHash,
          manifest.referenceHash,
        );
        const gltf = await loader.parseAsync(glb, assetRoot.href);
        const present = new Set();
        gltf.scene.traverse((node) => {
          if (node.userData.partId !== undefined)
            present.add(node.userData.partId);
        });
        for (const weapon of metadata.weapons)
          for (const part of [
            weapon.pivot,
            ...weapon.barrels,
            ...weapon.muzzles,
          ])
            if (part !== null && !present.has(part))
              throw Error(spec.id + " GLB 무장 부품 누락: " + part);
        for (const part of metadata.engines)
          if (!present.has(part))
            throw Error(spec.id + " GLB 엔진 부품 누락: " + part);
        const mounts = balance.mountsByShip.get(spec.id);
        if (
          !mounts ||
          metadata.weapons.length !== mounts.size ||
          metadata.weapons.some(
            (w) =>
              !mounts.has(w.id) ||
              mounts.get(w.id).muzzles !== w.muzzles.length ||
              mounts.get(w.id).kind !== (w.pivot === null ? "fixed" : "turret"),
          )
        )
          throw Error(
            spec.id +
              " 무장 설정과 생성 에셋 불일치. npm run build:assets를 실행하세요.",
          );
        for (const weapon of metadata.weapons) {
          weapon.hydratedChains = weapon.chains.map(hydrateChain);
          weapon.samples = new Float32Array(weapon.aimDirections);
        }
        models.set(spec.id, {
          template: gltf.scene,
          metadata,
          profile,
          radius: metadata.spawnRadius,
        });
        state.shipSpawnRadii.set(spec.id, metadata.spawnRadius);
        state.aiGeometryMetadata.set(spec.id, metadata);
        state.aiWeaponProfiles.set(
          spec.id,
          new Map(metadata.weapons.map((w) => [w.id, w.aiProfile])),
        );
      }),
  );
  const blueTexture = await new THREE.TextureLoader().loadAsync(
    new URL(manifest.allyTexture.path, assetRoot).href,
  );
  blueTexture.colorSpace = THREE.SRGBColorSpace;
  const allyTextures = new Map();
  for (const [type, texture] of Object.entries(
    manifest.allyTexturesByShip ?? {},
  )) {
    const loaded = await new THREE.TextureLoader().loadAsync(
      new URL(texture.path, assetRoot).href,
    );
    loaded.colorSpace = THREE.SRGBColorSpace;
    allyTextures.set(type, loaded);
  }
  const blueMaterials = new Map();
  function allyMaterial(material, shipType) {
    if (blueMaterials.has(material)) return blueMaterials.get(material);
    const copy = material.clone();
    if (material.map) {
      const map = (allyTextures.get(shipType) ?? blueTexture).clone();
      for (const key of ["wrapS", "wrapT", "channel", "rotation"])
        map[key] = material.map[key];
      // Faction palette and GLB use the same UV-to-image row convention.
      map.flipY = false;
      map.offset.copy(material.map.offset);
      map.repeat.copy(material.map.repeat);
      map.center.copy(material.map.center);
      map.needsUpdate = true;
      copy.map = map;
    }
    copy.needsUpdate = true;
    blueMaterials.set(material, copy);
    return copy;
  }
  state.spawnRadius = models.get("LC01")?.radius;
  const prepareUnitView = (ship, options = {}) => {
    const type = ship.shipType || "LC01",
      asset = models.get(type);
    if (!asset) throw Error(type + " 생성 에셋 누락");
    const radiusChanged = ship.collisionRadius !== asset.radius;
    ship.collisionRadius = asset.radius;
    ship.colliderProfile = asset.profile;
    ship.visualScale = type.startsWith("D") ? 2 : 1;
    if (radiusChanged) {
      const owner = state.fleets.find(
        (f) => f.id === ship.fleetId && f.ships.includes(ship),
      );
      if (owner) invalidateRoster(state, owner);
    }
    const view = new THREE.Group();
    view.userData.shipId = ship.id;
    view.add(asset.template.clone(true));
    if (
      (state.fleets.find((f) => f.id === ship.fleetId)?.team ||
        state.reserves.find((r) => r.id === ship.id)?.team) === "ALLY"
    )
      view.traverse((node) => {
        if (node.isMesh && node.material)
          node.material = Array.isArray(node.material)
            ? node.material.map((material) => allyMaterial(material, type))
            : allyMaterial(node.material, type);
      });
    view.position.copy(ship.position);
    view.quaternion.copy(ship.rotation);
    view.updateWorldMatrix(true, true);
    const nodes = new Map();
    view.traverse((node) => {
      if (node.userData.partId !== undefined)
        nodes.set(node.userData.partId, node);
    });
    const weapons = asset.metadata.weapons.map((definition) => {
      const pivot =
          definition.pivot === null ? null : nodes.get(definition.pivot),
        barrels = definition.barrels.map((id) => nodes.get(id)),
        muzzleNodes = definition.muzzles.map((id) => nodes.get(id));
      return {
        key: definition.key,
        label: definition.key,
        pivot,
        barrels,
        muzzleNodes,
        settings: definition.settings,
        yaw: 0,
        pitch: 0,
        restTurret: pivot?.quaternion.clone(),
        restBarrels: barrels.map((b) => b.quaternion.clone()),
        inference: definition.inference,
        muzzleChains: definition.hydratedChains,
        balance: balance.mountsByShip.get(type).get(definition.id).type,
        samples: definition.samples,
      };
    });
    ship.weapons = weapons.map((w, i) => ({
      id: ship.id + ":" + i,
      shipId: ship.id,
      yaw: 0,
      pitch: 0,
      cooldown: 0,
      cooldownSec: w.balance?.cooldown,
      range: w.balance?.range,
      targetId: null,
    }));
    for (let i = 0; i < weapons.length; i++) {
      const w = weapons[i],
        combat = (w.combatState = ship.weapons[i]);
      if (w.muzzleChains.length) {
        const pose = muzzlePoseFromData(
          w.muzzleChains[0],
          w,
          new THREE.Vector3(),
          new THREE.Quaternion(),
          0,
          0,
        );
        combat.aimDirection = pose.direction;
        combat.aimSamples = w.samples;
        combat.aimTolerance = w.pivot ? Math.PI / 6 : 0.1;
        combat.aimCone = w.pivot
          ? Math.min(
              Math.PI,
              THREE.MathUtils.degToRad(
                Math.max(...w.settings.yaw.map(Math.abs)) +
                  Math.max(...w.settings.pitch.map(Math.abs)),
              ),
            )
          : 0.1;
        combat.damage = w.balance?.damage ?? 20;
      }
    }
    const safety = new ProxyRigSafety(
      view,
      weapons,
      asset.metadata.proxies,
      nodes,
      asset.profile.hullMesh,
      asset.profile,
    );
    const entry = {
      view,
      weapons,
      engines: asset.metadata.engines.map((id) => nodes.get(id)),
      safety,
      shipType: type,
      assetHash: asset.metadata.sourceHash,
      safe: weapons.some((w) => w.muzzleNodes.length),
      analysisStatus: "matched",
      reason: "",
    };
    if (!entry.safe && !options.allowUnsafe)
      throw Error(type + " 포구가 없어 사격 보류");
    return {
      commit() {
        scene.add(view);
        views.set(ship.id, view);
        rigs.set(ship.id, entry);
      },
      rollback() {
        scene.remove(view);
        views.delete(ship.id);
        rigs.delete(ship.id);
        safety.dispose();
      },
    };
  };
  return {
    prepareUnitView,
    neutralConfirmed:
      !!models.get("LC01")?.metadata.analysisStatus.neutralConfirmed,
  };
}
