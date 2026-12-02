import { invalidateRoster } from "./roster.js";
import * as THREE from "three";
import { FBXLoader } from "three/addons/loaders/FBXLoader.js";
import {
  discoverRig,
  initializeWeapons,
  pitchRange,
} from "../rigging-test/rig-control.js";
import {
  captureMuzzleChain,
  muzzlePoseFromData,
  buildWeaponAimSamples,
} from "./muzzle-pose.js";
import { GameRigSafety } from "./ship-rig-adapter.js";
import { validateColliderProfile } from "./collider-profile.js";

export async function loadShipViews({ state, balance, scene, views, rigs }) {
  const manager = new THREE.LoadingManager();
  const assetRoot = "../../ship%20assets/rigged/";
  manager.setURLModifier((url) =>
    /\.(png|jpe?g)(\?.*)?$/i.test(url)
      ? `${assetRoot}Texture/${url.split("/").pop().split("\\").pop()}`
      : url,
  );
  const report = await fetch("../rigging-test/rig-analysis.json", {
    cache: "no-store",
  }).then((r) => {
    if (!r.ok) throw Error("리깅 분석 자료 없음");
    return r.json();
  });
  const colliderData = await fetch("../data/colliders/ship-colliders.json", {
    cache: "no-store",
  }).then((r) => {
    if (!r.ok) throw Error("함선 피격 프로필이 없습니다.");
    return r.json();
  });
  if (colliderData.schemaVersion !== 1 || !colliderData.profiles)
    throw Error("함선 피격 프로필 형식이 올바르지 않습니다.");
  const models = new Map(),
    aimSamplesByType = new Map(),
    muzzleChainsByType = new Map();
  state.shipSpawnRadii = new Map();
  const referenceSpec = balance.shipSpecs.get("LC01");
  if (!referenceSpec) throw Error("기준 함선 LC01이 없습니다.");
  const referenceResponse = await fetch(
    assetRoot + encodeURIComponent(referenceSpec.model_path),
  );
  if (!referenceResponse.ok) throw Error("기준 함선 FBX 로딩 실패");
  const referenceBytes = await referenceResponse.arrayBuffer(),
    referenceHash = Array.from(
      new Uint8Array(await crypto.subtle.digest("SHA-256", referenceBytes)),
      (x) => x.toString(16).padStart(2, "0"),
    ).join(""),
    referenceModel = new FBXLoader(manager).parse(referenceBytes, assetRoot),
    referenceSize = new THREE.Box3()
      .setFromObject(referenceModel)
      .getSize(new THREE.Vector3()),
    referenceMax = Math.max(referenceSize.x, referenceSize.y, referenceSize.z);
  if (!Number.isFinite(referenceMax) || referenceMax <= 0)
    throw Error("기준 함선 FBX의 크기가 올바르지 않습니다.");
  const sharedScale = 2.2 / referenceMax;
  await Promise.all(
    [...balance.shipSpecs.values()]
      .filter((spec) => spec.enabled)
      .map(async (spec) => {
        const url = assetRoot + encodeURIComponent(spec.model_path),
          response = spec.id === "LC01" ? null : await fetch(url);
        if (response && !response.ok) throw Error(spec.id + " FBX 로딩 실패");
        const bytes = response ? await response.arrayBuffer() : referenceBytes,
          digest = response
            ? Array.from(
                new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
                (x) => x.toString(16).padStart(2, "0"),
              ).join("")
            : referenceHash;
        const profile = validateColliderProfile(
          colliderData.profiles[spec.id],
          spec.id,
          digest,
          referenceHash,
        );
        const model = response
            ? new FBXLoader(manager).parse(bytes, assetRoot)
            : referenceModel,
          box = new THREE.Box3().setFromObject(model),
          size = box.getSize(new THREE.Vector3()),
          center = box.getCenter(new THREE.Vector3()),
          max = Math.max(size.x, size.y, size.z);
        if (!Number.isFinite(max) || max <= 0)
          throw Error(spec.id + " FBX의 크기가 올바르지 않습니다.");
        model.position.sub(center);
        const corrected = new THREE.Group();
        corrected.add(model);
        corrected.scale.setScalar(
          sharedScale * (spec.id.startsWith("D") ? 2 : 1),
        );
        corrected.rotation.y = Math.PI / 2;
        const analysis = report.models.find(
          (entry) => entry.file === spec.model_path && entry.sha256 === digest,
        );
        const confirmed = !!analysis && ["LC01", "D01"].includes(spec.id);
        models.set(spec.id, {
          corrected,
          digest,
          confirmed,
          profile,
          analysis: !!analysis,
          radius:
            (size.length() * sharedScale * (spec.id.startsWith("D") ? 2 : 1)) /
            2,
        });
        state.shipSpawnRadii.set(
          spec.id,
          (size.length() * sharedScale * (spec.id.startsWith("D") ? 2 : 1)) / 2,
        );
      }),
  );
  // Extract immutable muzzle directions once per enabled model, without adding evaluation ships to the scene.
  state.aiWeaponProfiles = new Map();
  for (const [type, asset] of models) {
    try {
      const view = new THREE.Group();
      view.add(asset.corrected.clone(true));
      view.updateWorldMatrix(true, true);
      const rig = discoverRig(view),
        weapons = initializeWeapons(view, rig),
        mounts = new Map();
      for (const weapon of weapons) {
        const id = weapon.key.match(/(?:^|_)(W\d{2})(?:_B\d+)?$/)?.[1];
        if (!id) continue;
        weapon.muzzleChains = weapon.muzzleNodes.map((muzzle) =>
          captureMuzzleChain(view, weapon, muzzle),
        );
        const values = (lo, hi, step) => {
            const a = [lo, hi];
            if (lo <= 0 && hi >= 0) a.push(0);
            for (let x = Math.ceil(lo / step) * step; x < hi; x += step)
              a.push(x);
            return [...new Set(a)].sort((x, y) => x - y);
          },
          yaw = weapon.pivot ? values(...weapon.settings.yaw, 45) : [0],
          groups = [];
        for (const y of yaw) {
          const [lo, hi] = pitchRange({ ...weapon, yaw: y }),
            pitches = weapon.pivot ? values(lo, hi, 15) : [0];
          for (const pitch of pitches) {
            const dirs = weapon.muzzleChains.map((chain) => {
              const d = muzzlePoseFromData(
                chain,
                weapon,
                new THREE.Vector3(),
                new THREE.Quaternion(),
                y,
                pitch,
              ).direction;
              return [d.x, d.y, d.z];
            });
            groups.push(dirs);
          }
        }
        const origins = weapon.muzzleChains.map((chain) => {
          const p = muzzlePoseFromData(
            chain,
            weapon,
            new THREE.Vector3(),
            new THREE.Quaternion(),
            0,
            0,
          ).position;
          return [p.x, p.y, p.z];
        });
        mounts.set(id, { groups, origins, fixed: !weapon.pivot });
      }
      state.aiWeaponProfiles.set(type, mounts);
    } catch (error) {
      console.warn("AI 무장 방향 프로필 사용 불가:", type, error);
    }
  }
  const neutralConfirmed = !!models.get("LC01")?.confirmed;
  const blueTexture = await new THREE.TextureLoader().loadAsync(
    assetRoot + "Texture/T_Spase_blue.png",
  );
  blueTexture.colorSpace = THREE.SRGBColorSpace;
  const blueMaterials = new Map();
  function allyMaterial(material) {
    if (blueMaterials.has(material)) return blueMaterials.get(material);
    const copy = material.clone();
    if (material.map) {
      const map = blueTexture.clone();
      for (const key of ["wrapS", "wrapT", "flipY", "channel", "rotation"])
        map[key] = material.map[key];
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
  const prepareUnitView = (s, options = {}) => {
    const shipType = s.shipType || "LC01",
      asset = models.get(shipType);
    if (!asset) throw Error(shipType + " 모델이 비활성 또는 누락되었습니다.");
    const { corrected, digest, confirmed } = asset;
    const radiusChanged = s.collisionRadius !== asset.radius;
    s.collisionRadius = asset.radius;
    s.colliderProfile = asset.profile;
    s.visualScale = shipType.startsWith("D") ? 2 : 1;
    if (radiusChanged) {
      const owner = state.fleets.find(
        (f) => f.id === s.fleetId && f.ships.includes(s),
      );
      if (owner) invalidateRoster(state, owner);
    }
    const view = new THREE.Group();
    view.userData.shipId = s.id;
    view.add(corrected.clone(true));
    if (
      (state.fleets.find((f) => f.id === s.fleetId)?.team ||
        state.reserves.find((r) => r.id === s.id)?.team) === "ALLY"
    )
      view.traverse((node) => {
        if (node.isMesh && node.material)
          node.material = Array.isArray(node.material)
            ? node.material.map(allyMaterial)
            : allyMaterial(node.material);
      });
    view.position.copy(s.position);
    view.quaternion.copy(s.rotation);
    view.updateWorldMatrix(true, true);
    const rig = discoverRig(view),
      weapons = initializeWeapons(view, rig);
    if (balance) {
      const mounts = balance.mountsByShip.get(shipType),
        found = new Set();
      if (!mounts) throw Error(shipType + " 무장 설정이 없습니다.");
      for (const weapon of weapons) {
        const id = weapon.key.match(/(?:^|_)(W\d{2})(?:_B\d+)?$/)?.[1],
          mount = id && mounts.get(id);
        if (
          !mount ||
          found.has(id) ||
          mount.muzzles !== weapon.muzzleNodes.length ||
          (weapon.pivot ? "turret" : "fixed") !== mount.kind
        )
          throw Error(shipType + " 모델과 CSV의 포 불일치: " + weapon.key);
        found.add(id);
        weapon.balance = mount.type;
      }
      if (found.size !== mounts.size) throw Error(shipType + " CSV 포 누락");
    }
    s.weapons = weapons.map((weapon, i) => ({
      id: s.id + ":" + i,
      shipId: s.id,
      yaw: weapon.yaw,
      pitch: weapon.pitch,
      cooldown: 0,
      cooldownSec: weapon.balance?.cooldown,
      range: weapon.balance?.range,
      targetId: null,
    }));
    for (let i = 0; i < weapons.length; i++) {
      const weapon = weapons[i];
      weapon.combatState = s.weapons[i];
      const chainKey = shipType + ":" + weapon.key;
      let chains = muzzleChainsByType.get(chainKey);
      if (!chains) {
        chains = weapon.muzzleNodes.map((muzzle) =>
          captureMuzzleChain(view, weapon, muzzle),
        );
        muzzleChainsByType.set(chainKey, chains);
      }
      weapon.muzzleChains = chains;
      if (weapon.muzzleChains.length) {
        const pose = muzzlePoseFromData(
            weapon.muzzleChains[0],
            weapon,
            new THREE.Vector3(),
            new THREE.Quaternion(),
            0,
            0,
          ),
          settings = weapon.settings;
        weapon.combatState.aimDirection = pose.direction;
        const aimKey = shipType + ":" + weapon.key;
        let samples = aimSamplesByType.get(aimKey);
        if (!samples) {
          samples = buildWeaponAimSamples(weapon, (yaw) =>
            pitchRange({ ...weapon, yaw }),
          );
          aimSamplesByType.set(aimKey, samples);
        }
        weapon.combatState.aimSamples = samples;
        weapon.combatState.aimTolerance = weapon.pivot ? Math.PI / 6 : 0.1;
        weapon.combatState.aimCone = weapon.pivot
          ? Math.min(
              Math.PI,
              THREE.MathUtils.degToRad(
                Math.max(...settings.yaw.map(Math.abs)) +
                  Math.max(...settings.pitch.map(Math.abs)),
              ),
            )
          : 0.1;
        weapon.combatState.damage = weapon.balance?.damage ?? 20;
      }
    }
    const safety = new GameRigSafety(view, weapons, {
      assetHash: digest,
      filterMotionCandidates: confirmed,
    });
    safety.confirmedNeutral = confirmed;
    if (confirmed) safety.captureConfirmedNeutralContacts();
    const entry = {
      view,
      weapons,
      engines: rig.engines,
      safety,
      shipType,
      assetHash: digest,
      safe: rig.muzzleCount > 0,
      analysisStatus: asset.analysis ? "matched" : "stale",
      reason: rig.muzzleCount ? "" : "포구가 없어 사격 보류",
    };
    if (!entry.safe && !options.allowUnsafe) {
      safety.dispose();
      throw Error("검증된 리깅 모델이 아닙니다.");
    }
    return {
      commit() {
        scene.add(view);
        views.set(s.id, view);
        rigs.set(s.id, entry);
      },
      rollback() {
        scene.remove(view);
        views.delete(s.id);
        rigs.delete(s.id);
        safety.dispose();
      },
    };
  };
  return { prepareUnitView, neutralConfirmed };
}
