import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import * as T from "three";
import { FBXLoader } from "three/addons/loaders/FBXLoader.js";
import * as C from "../rigging-test/rig-control.js";
import * as S from "./simulation.js";
import * as Spatial from "./spatial-index.js";
import * as hitResolver from "./hit-resolution.js";
import { GameRigSafety, approximateMoveBatch } from "./ship-rig-adapter.js";
import {
  createBattleCombat,
  synchronizeBroadsideProposals,
  attackRadiusFor,
} from "./weapon-combat.js";
globalThis.window = globalThis;
T.TextureLoader.prototype.load = () => new T.Texture();
assert.equal(attackRadiusFor("BOLT04"), 0.0375);
assert.equal(attackRadiusFor("BOLT03"), 0.1);
assert.equal(attackRadiusFor("RAY01"), 0.1);
{
  const weapons = [
    "D01_W03",
    "D01_W07",
    "D01_W09",
    "D01_W04",
    "D01_W08",
    "D01_W10",
  ].map((key) => ({ key, yaw: 0, pitch: 0 }));
  const proposals = [{ weapon: weapons[1], yaw: 12, pitch: 3 }],
    groups = synchronizeBroadsideProposals(weapons, proposals);
  assert.equal(groups.length, 1);
  assert.equal(proposals.length, 3);
  assert.deepEqual(
    proposals.map((p) => p.yaw),
    [12, 12, 12],
  );
  assert(
    proposals.every((p) =>
      ["D01_W03", "D01_W07", "D01_W09"].includes(p.weapon.key),
    ),
  );
  console.log("PASS D01 broadside yaw synchronizes by side");
}
const muzzle = new T.Object3D();
muzzle.name = "muzzle";
const data = {
  id: "weapon",
  yaw: 0,
  pitch: 0,
  cooldown: 1,
  activeRays: new Map([[0, { endTick: 12, nextTick: 3, length: 20 }]]),
};
const w = {
  combatState: data,
  muzzleChains: [{ rootScale: new T.Vector3(1, 1, 1), parts: [] }],
  muzzleNodes: [muzzle],
  balance: { intervalTicks: 3, damage: 5, range: 20 },
  settings: { yaw: [-180, 180], pitch: [0, 45] },
  barrels: [],
  target: null,
};
const view = new T.Group();
view.add(muzzle);
const ship = {
    id: "ship",
    fleetId: "A",
    alive: true,
    position: new T.Vector3(),
    rotation: new T.Quaternion(),
  },
  rigs = new Map([
    [
      "ship",
      { safe: true, view, weapons: [w], safety: { muzzleBlocked: () => null } },
    ],
  ]);
const state = {
    time: 0,
    fleets: [{ id: "A", team: "ALLY", ships: [ship], encounter: {} }],
  },
  run = createBattleCombat({
    rigs,
    balance: { maxRange: 20 },
    approximateMoveBatch: () => {},
  }),
  index = { query: () => [] };
let pulses = [];
for (let tick = 0; tick <= 12; tick++) {
  state.time = tick / 60;
  const shots = run(state, [ship], 1 / 60, index);
  if (shots.length) {
    pulses.push(tick);
    assert.equal(shots[0].isRayPulse, true);
    assert.equal(shots[0].damage, 5);
    assert.equal(shots[0].validate(), true);
  }
}
assert.deepEqual(pulses, [3, 6, 9]);
assert.equal(data.activeRays.size, 0);
console.log("PASS active ray emits at ticks 3, 6, 9 and stops at 12");
{
  const enemy = {
    id: "jumped",
    fleetId: "B",
    alive: true,
    fieldActive: false,
    position: new T.Vector3(0, 0, 5),
    rotation: new T.Quaternion(),
  };
  state.fleets.push({ id: "B", team: "ENEMY", ships: [enemy], encounter: {} });
  state.roster = {
    shipById: new Map([
      [ship.id, ship],
      [enemy.id, enemy],
    ]),
    liveShipById: new Map([[ship.id, ship]]),
    teamByFleet: new Map([
      ["A", "ALLY"],
      ["B", "ENEMY"],
    ]),
  };
  data.targetId = enemy.id;
  w.target = enemy;
  state.time = 13 / 60;
  run(state, [ship], 1 / 60, { query: () => [enemy] });
  assert.equal(data.targetId, null);
  assert.equal(w.target, null);
  console.log("PASS inactive jumping ship is removed from weapon targets");
  state.fleets.pop();
  delete state.roster;
}
{
  const node = new T.Object3D();
  node.name = "ray-muzzle";
  const view = new T.Group();
  view.add(node);
  const data = { id: "ray-gun", yaw: 0, pitch: 0, cooldown: 0 },
    weapon = {
      key: "fixed",
      pivot: null,
      barrels: [],
      muzzleNodes: [node],
      muzzleChains: [{ rootScale: new T.Vector3(1, 1, 1), parts: [] }],
      combatState: data,
      settings: { yaw: [-180, 180], pitch: [0, 45] },
      balance: {
        id: "RAY01",
        effect: "RAY",
        range: 20,
        damage: 5,
        intervalTicks: 1,
        durationTicks: 20,
      },
    };
  const owner = {
      id: "ray-owner",
      fleetId: "A",
      alive: true,
      position: new T.Vector3(),
      rotation: new T.Quaternion(),
    },
    target = {
      id: "ray-target",
      fleetId: "B",
      alive: true,
      hp: 100,
      position: new T.Vector3(0, 0, 10),
      rotation: new T.Quaternion(),
    };
  const rigs = new Map([
      [
        owner.id,
        {
          safe: true,
          view,
          weapons: [weapon],
          safety: { muzzleBlocked: () => null },
        },
      ],
    ]),
    state = {
      time: 0,
      fleets: [
        { id: "A", team: "ALLY", ships: [owner], encounter: {} },
        { id: "B", team: "ENEMY", ships: [target], encounter: {} },
      ],
    },
    run = createBattleCombat({
      rigs,
      balance: { maxRange: 20 },
      approximateMoveBatch: () => {},
    }),
    index = { query: () => [target] };
  const initial = run(state, [owner, target], 1 / 60, index);
  assert.equal(initial.length, 1);
  assert.equal(initial[0].range, 40);
  initial[0].onHit(new T.Vector3(0, 0, 9));
  assert.equal(data.activeRays.get(0).traceRange, 40);
  target.position.z = 30;
  state.time = 1 / 60;
  const pulse = run(state, [owner, target], 1 / 60, index);
  assert.equal(pulse.length, 1);
  assert.equal(pulse[0].range, 40);
  assert.equal(pulse[0].rayActivationId, initial[0].rayActivationId);
  data.activeRays.clear();
  data.cooldown = 0;
  state.time = 0.2;
  assert.equal(
    run(state, [owner, target], 1 / 60, index).length,
    0,
    "outside activation range cannot start a new ray",
  );
  console.log("PASS ray activation range and doubled initial and pulse trace");
}

// Only the six D04 fixed muzzles receive the short exit allowance, for both
// initial shots and active ray pulses; projectile radius itself stays intact.
for (const shipType of ["D04", "D03"])
  for (let number = 1; number <= 6; number++)
    for (const ray of [false, true]) {
      const node = new T.Object3D();
      node.name = `FX_Muzzle_D04_W0${number}_B01`;
      const view = new T.Group();
      view.add(node);
      const data = {
        id: "fixed",
        yaw: 0,
        pitch: 0,
        cooldown: 0,
        activeRays: ray
          ? new Map([[0, { endTick: 10, nextTick: 1, length: 20 }]])
          : new Map(),
      };
      const weapon = {
        key: `Fixed_D04_W0${number}_B01`,
        pivot: null,
        barrels: [],
        muzzleNodes: [node],
        muzzleChains: [{ rootScale: new T.Vector3(1, 1, 1), parts: [] }],
        combatState: data,
        settings: { yaw: [-180, 180], pitch: [0, 45] },
        balance: {
          id: "BOLT04",
          effect: "BOLT",
          range: 20,
          damage: 5,
          intervalTicks: 2,
        },
      };
      const owner = {
          id: "owner",
          shipType,
          fleetId: "A",
          alive: true,
          position: new T.Vector3(),
          rotation: new T.Quaternion(),
        },
        target = {
          id: "enemy",
          fleetId: "B",
          alive: true,
          hp: 100,
          position: new T.Vector3(0, 0, 10),
          rotation: new T.Quaternion(),
        };
      let options;
      const rigs = new Map([
          [
            owner.id,
            {
              safe: true,
              view,
              weapons: [weapon],
              safety: {
                muzzleBlocked: (_node, value) => ((options = value), null),
              },
            },
          ],
        ]),
        world = {
          time: ray ? 1 / 60 : 0,
          fleets: [
            { id: "A", team: "ALLY", ships: [owner], encounter: {} },
            { id: "B", team: "ENEMY", ships: [target], encounter: {} },
          ],
        };
      const shots = createBattleCombat({
        rigs,
        balance: { maxRange: 20 },
        approximateMoveBatch: () => {},
      })(world, [owner, target], 1 / 60, { query: () => [target] });
      assert.equal(shots.length, 1);
      assert(shots[0].validate());
      assert.equal(options.radius, ray ? 0.1 : 0.0375);
      assert.equal(shots[0].radius, ray ? 0.1 : 0.0375);
      assert.equal(options.muzzleClearance === undefined, shipType !== "D04");
    }
console.log(
  "PASS D04 fixed muzzle allowance for bolt and ray; other ship excluded",
);

// Exercise the shipped LC01 rig, not a synthetic hierarchy, with game normalization.
{
  const { createHash } = await import("node:crypto"),
    asset = await readFile(
      new URL(
        "../../ship assets/rigged/Light_cruiser_01_rigged.fbx",
        import.meta.url,
      ),
    );
  const report = JSON.parse(
    await readFile(
      new URL("../rigging-test/rig-analysis.json", import.meta.url),
      "utf8",
    ),
  );
  const digest = createHash("sha256").update(asset).digest("hex");
  assert(
    report.models.some(
      (m) => m.file === "Light_cruiser_01_rigged.fbx" && m.sha256 === digest,
    ),
    "neutral confirmation must match actual asset hash",
  );
  const model = new FBXLoader().parse(
    asset.buffer.slice(asset.byteOffset, asset.byteOffset + asset.byteLength),
    "",
  );
  const box = new T.Box3().setFromObject(model),
    dimensions = box.getSize(new T.Vector3()),
    center = box.getCenter(new T.Vector3());
  model.position.sub(center);
  const corrected = new T.Group();
  corrected.add(model);
  corrected.scale.setScalar(2.2 / Math.max(...dimensions.toArray()));
  corrected.rotation.y = Math.PI / 2;
  const shipView = new T.Group();
  shipView.add(corrected);
  shipView.updateWorldMatrix(true, true);
  const discovered = C.discoverRig(shipView),
    weapons = C.initializeWeapons(shipView, discovered);
  assert.equal(weapons.length, 5);
  assert.equal(discovered.muzzleCount, 6);
  for (const weapon of weapons) {
    weapon.muzzleChains = weapon.muzzleNodes.map((node) =>
      S.captureMuzzleChain(shipView, weapon, node),
    );
    const samples = S.buildWeaponAimSamples(weapon, (yaw) =>
      C.pitchRange({ ...weapon, yaw }),
    );
    assert(samples.length >= 3);
    const pose = S.muzzlePoseFromData(
        weapon.muzzleChains[0],
        weapon,
        new T.Vector3(),
        new T.Quaternion(),
        0,
        0,
      ),
      d = pose.direction;
    let best = -1;
    for (let i = 0; i < samples.length; i += 3)
      best = Math.max(
        best,
        samples[i] * d.x + samples[i + 1] * d.y + samples[i + 2] * d.z,
      );
    assert(
      best > 1 - 1e-6,
      weapon.key + " neutral pose appears in rig samples",
    );
  }
  const limited = {
    position: new T.Vector3(),
    velocity: new T.Vector3(),
    rotation: new T.Quaternion(),
    weapons: [
      {
        range: 48,
        damage: 100,
        cooldownSec: 1,
        aimCone: Math.PI,
        aimSamples: new Float32Array([0, 0, 1]),
        aimTolerance: 0.1,
      },
    ],
    aimTargetPosition: new T.Vector3(-20, 0, 0),
    aimRevision: 1,
  };
  const chosen = S.aimFromBase(limited, new T.Quaternion(), limited.position),
    bow = new T.Vector3(0, 0, 1).applyQuaternion(chosen);
  assert(
    bow.x < -0.95,
    "sampled restricted firing direction must affect the chosen hull orientation",
  );
  let comparisons = 0;
  for (const [rotation, yaw, pitch] of [
    [new T.Quaternion(), 0, 0],
    [
      new T.Quaternion().setFromEuler(new T.Euler(0.25, 0.7, -0.3, "YXZ")),
      15,
      10,
    ],
    [
      new T.Quaternion().setFromEuler(new T.Euler(-0.4, -0.9, 0.2, "YXZ")),
      -15,
      15,
    ],
  ]) {
    shipView.position.set(3, -4, 6);
    shipView.quaternion.copy(rotation);
    for (const weapon of weapons) {
      weapon.yaw = yaw;
      weapon.pitch = pitch;
      C.applyPose(weapon);
    }
    shipView.updateWorldMatrix(true, true);
    for (const weapon of weapons)
      for (let i = 0; i < weapon.muzzleNodes.length; i++) {
        const node = weapon.muzzleNodes[i],
          computed = S.muzzlePoseFromData(
            weapon.muzzleChains[i],
            weapon,
            shipView.position,
            shipView.quaternion,
            weapon.yaw,
            weapon.pitch,
          ),
          actualPosition = node.getWorldPosition(new T.Vector3()),
          actualDirection = new T.Vector3(0, 0, 1)
            .applyQuaternion(node.getWorldQuaternion(new T.Quaternion()))
            .normalize();
        assert(
          computed.position.distanceTo(actualPosition) < 1e-5,
          weapon.key + " muzzle position",
        );
        assert(
          computed.direction.dot(actualDirection) > 1 - 1e-7,
          weapon.key + " muzzle direction",
        );
        comparisons++;
      }
  }
  assert.equal(comparisons, 18);
  for (const weapon of weapons) {
    weapon.yaw = 0;
    weapon.pitch = 0;
    C.applyPose(weapon);
  }
  shipView.position.set(0, 0, 0);
  shipView.quaternion.identity();
  shipView.updateWorldMatrix(true, true);
  const safety = new GameRigSafety(shipView, weapons, { assetHash: digest });
  safety.confirmedNeutral = true;
  safety.captureConfirmedNeutralContacts();
  assert.equal(safety.neutralJointData.length, 11);
  for (const joint of safety.neutralJointData) {
    assert.equal(joint.assetHash, digest);
    assert.equal(joint.status, "derived-candidate");
    assert.equal(joint.individualReview, "pending");
    assert.equal(joint.poseConfirmed, "all-joints-zero");
    assert.equal(joint.parts.length, 2);
    assert(joint.region.radius > 0);
    assert(joint.movement?.yaw && joint.movement?.pitch);
  }
  const unknown = new GameRigSafety(shipView, weapons, {
    assetHash: "unrecognized",
  });
  unknown.confirmedNeutral = true;
  unknown.captureConfirmedNeutralContacts();
  assert.equal(unknown.neutralJointData.length, 0);
  assert.equal(unknown.neutralContacts.size, safety.neutralContacts.size);
  // Explicit provenance must not change existing neutral-contact movement decisions.
  for (const weapon of weapons)
    for (const [yaw, pitch] of [
      [5, 0],
      [-5, 0],
      [0, 5],
    ]) {
      const reset = () => {
        for (const item of weapons) {
          item.yaw = 0;
          item.pitch = 0;
          C.applyPose(item);
        }
        shipView.updateWorldMatrix(true, true);
      };
      reset();
      const before = unknown.moveBatch([{ weapon, yaw, pitch }]);
      reset();
      const after = safety.moveBatch([{ weapon, yaw, pitch }]);
      assert.deepEqual(
        {
          allowed: after.allowed,
          reason: after.reason,
          fraction: after.fraction,
        },
        {
          allowed: before.allowed,
          reason: before.reason,
          fraction: before.fraction,
        },
      );
    }
  for (const weapon of weapons) {
    weapon.yaw = 0;
    weapon.pitch = 0;
    C.applyPose(weapon);
  }
  shipView.updateWorldMatrix(true, true);
  unknown.dispose();
  console.log(
    "PASS LC01 neutral contact provenance, hash scope and movement parity",
  );
  // The filtered real-asset pairs must remain separated for changing ship and
  // joint rotations; the shared firing geometry must stay intact.
  const filtered = new GameRigSafety(shipView, weapons, {
    filterMotionCandidates: true,
  });
  assert(
    filtered.motionExcludedPairs > 0,
    "LC01 should have provably separated candidates",
  );
  assert.equal(filtered.parts.length, safety.parts.length);
  const keys = (pair) =>
    pair
      .map((p) => p.mesh.name)
      .sort()
      .join("|");
  const retained = new Set(filtered.dynamicPairs.map(keys));
  const removed = safety.dynamicPairs.filter(
    (pair) => !retained.has(keys(pair)),
  );
  assert.equal(removed.length, filtered.motionExcludedPairs);
  let seed = 42;
  const random = () => (seed = (1664525 * seed + 1013904223) >>> 0) / 2 ** 32;
  for (let i = 0; i < 150; i++) {
    shipView.rotation.set(random() * 6 - 3, random() * 6 - 3, random() * 6 - 3);
    for (const weapon of weapons) {
      weapon.yaw =
        weapon.settings.yaw[0] +
        random() * (weapon.settings.yaw[1] - weapon.settings.yaw[0]);
      weapon.pitch = random() * 45;
      C.applyPose(weapon);
    }
    safety.update();
    for (const [a, b] of removed)
      assert(
        !a.box.intersectsBox(b.box),
        "removed pair overlaps at sampled pose: " + keys([a, b]),
      );
  }
  shipView.rotation.set(0, 0, 0);
  for (const weapon of weapons) {
    weapon.yaw = 0;
    weapon.pitch = 0;
    C.applyPose(weapon);
  }
  shipView.updateWorldMatrix(true, true);
  for (const weapon of weapons)
    for (const node of weapon.muzzleNodes)
      assert.deepEqual(
        filtered.muzzleBlocked(node, { radius: 0.1, range: 30 }),
        safety.muzzleBlocked(node, { radius: 0.1, range: 30 }),
      );
  const changed = weapons[0].pivot,
    prior = changed.scale.x;
  changed.scale.x = prior * 1.1;
  filtered.ensureMotionCandidates();
  assert.equal(
    filtered.motionExcludedPairs,
    0,
    "changed scale invalidates filtering",
  );
  assert.equal(
    filtered.dynamicPairs.length,
    safety.dynamicPairs.length,
    "all candidates restored",
  );
  changed.scale.x = prior;
  filtered.dispose();
  console.log(
    "PASS LC01 conservative candidate filtering, invalidation and muzzle safety",
  );
  const results = [];
  for (const weapon of weapons)
    for (const node of weapon.muzzleNodes)
      results.push({
        weapon,
        node,
        blocked: safety.muzzleBlocked(node, { radius: 0.1, range: 30 }),
      });
  assert.equal(results.length, 6);
  let selected = null;
  for (const item of results) {
    const weapon = item.weapon;
    for (const yaw of [-120, -90, -60, -30, 0, 30, 60, 90, 120]) {
      if (yaw < weapon.settings.yaw[0] || yaw > weapon.settings.yaw[1])
        continue;
      for (const pitch of [0, 15, 30, 45]) {
        if (
          pitch < weapon.settings.pitch[0] ||
          pitch > weapon.settings.pitch[1]
        )
          continue;
        weapon.yaw = yaw;
        weapon.pitch = pitch;
        C.applyPose(weapon);
        shipView.updateWorldMatrix(true, true);
        if (!safety.muzzleBlocked(item.node, { radius: 0.1, range: 30 })) {
          selected = { ...item, yaw, pitch };
          break;
        }
      }
      if (selected) break;
    }
    if (selected) break;
    weapon.yaw = 0;
    weapon.pitch = 0;
    C.applyPose(weapon);
  }
  assert(
    selected,
    "at least one sampled real muzzle pose must have an unobstructed firing path",
  );
  const weapon = selected.weapon,
    pose = S.muzzlePoseFromData(
      weapon.muzzleChains[weapon.muzzleNodes.indexOf(selected.node)],
      weapon,
      new T.Vector3(),
      new T.Quaternion(),
      selected.yaw,
      selected.pitch,
    );
  const realData = {
    id: "real-weapon",
    yaw: selected.yaw,
    pitch: selected.pitch,
    cooldown: 0,
    cooldownSec: 1,
  };
  weapon.combatState = realData;
  weapon.balance = { range: 32, damage: 5, effect: "BOLT", id: "BOLT02" };
  const source = {
      id: "real-source",
      fleetId: "R",
      alive: true,
      position: new T.Vector3(),
      rotation: new T.Quaternion(),
      hp: 100,
      shield: 0,
    },
    target = {
      id: "real-target",
      fleetId: "Q",
      alive: true,
      position: pose.position.clone().addScaledVector(pose.direction, 15),
      rotation: new T.Quaternion(),
      hp: 100,
      shield: 0,
    };
  const world = {
      time: 0,
      fleets: [
        { id: "R", team: "ALLY", ships: [source], encounter: {} },
        { id: "Q", team: "ENEMY", ships: [target], encounter: {} },
      ],
    },
    realRigs = new Map([
      [source.id, { view: shipView, weapons: [weapon], safety, safe: true }],
    ]),
    index = new Spatial.ShipSpatialIndex([source, target]);
  const fire = createBattleCombat({
      rigs: realRigs,
      balance: { maxRange: 32 },
      approximateMoveBatch,
    }),
    shots = fire(world, [source, target], 1 / 60, index);
  const clearShot = shots.find((shot) => shot.muzzleId === selected.node.name);
  assert(clearShot, "aligned actual muzzle produces shot candidate");
  assert(
    clearShot.validate(),
    "actual own-mesh safety permits a verified clear muzzle",
  );
  const end = clearShot.position
      .clone()
      .addScaledVector(clearShot.direction, clearShot.range),
    stats = { rayCandidates: 0 };
  const firstEnemy = hitResolver.findFirstContact(
    index,
    clearShot,
    end,
    "A1",
    stats,
  );
  assert.equal(
    firstEnemy?.ship.id,
    target.id,
    "real muzzle ray reaches the intended enemy first",
  );
  const ally = {
      id: "friendly-blocker",
      fleetId: "R",
      alive: true,
      position: clearShot.position
        .clone()
        .addScaledVector(clearShot.direction, 7),
      collisionRadius: 1.1,
    },
    blockedIndex = new Spatial.ShipSpatialIndex([source, ally, target]);
  assert.equal(
    hitResolver.findFirstContact(blockedIndex, clearShot, end, "A1", {
      rayCandidates: 0,
    })?.ship.id,
    ally.id,
    "friendly ship blocks the real muzzle ray",
  );
  for (const part of weapons) {
    part.yaw = 0;
    part.pitch = 0;
    C.applyPose(part);
  }
  shipView.updateWorldMatrix(true, true);
  const blocked = results.find((item) => item.blocked);
  assert(
    blocked,
    "representative neutral muzzle must have an actual blocked path",
  );
  const blockedWeapon = blocked.weapon,
    blockedData = {
      id: "blocked-real-weapon",
      yaw: 0,
      pitch: 0,
      cooldown: 0,
      cooldownSec: 1,
    };
  blockedWeapon.combatState = blockedData;
  blockedWeapon.balance = {
    range: 32,
    damage: 5,
    effect: "BOLT",
    id: "BOLT02",
  };
  const blockedPose = S.muzzlePoseFromData(
    blockedWeapon.muzzleChains[blockedWeapon.muzzleNodes.indexOf(blocked.node)],
    blockedWeapon,
    source.position,
    source.rotation,
    0,
    0,
  );
  target.position
    .copy(blockedPose.position)
    .addScaledVector(blockedPose.direction, 15);
  const blockedRig = new Map([
      [
        source.id,
        { view: shipView, weapons: [blockedWeapon], safety, safe: true },
      ],
    ]),
    blockedFire = createBattleCombat({
      rigs: blockedRig,
      balance: { maxRange: 32 },
      approximateMoveBatch,
    });
  const blockedShots = blockedFire(
      world,
      [source, target],
      1 / 60,
      new Spatial.ShipSpatialIndex([source, target]),
    ),
    selfShot = blockedShots.find((shot) => shot.muzzleId === blocked.node.name);
  assert(selfShot, "blocked muzzle still produces a broad-phase candidate");
  assert.equal(
    selfShot.validate(),
    false,
    "actual hull obstruction vetoes the shot",
  );
  safety.dispose();
  delete globalThis.__fleetDoctrineBVH;
  console.log(
    "PASS actual LC01 rig samples, muzzle transforms, own-mesh safety and friendly blocking",
  );
}

{
  const pivot = new T.Object3D(),
    barrel = new T.Object3D(),
    muzzle = new T.Object3D(),
    view = new T.Group();
  view.add(pivot);
  pivot.add(barrel);
  barrel.add(muzzle);
  const data = {
      id: "return-test",
      yaw: 24,
      pitch: 12,
      aimYaw: 24,
      aimPitch: 12,
      cooldown: 0,
    },
    weapon = {
      key: "LC01_W01",
      pivot,
      barrels: [barrel],
      restTurret: new T.Quaternion(),
      restBarrels: [new T.Quaternion()],
      yaw: 24,
      pitch: 12,
      muzzleNodes: [muzzle],
      muzzleChains: [{ rootScale: new T.Vector3(1, 1, 1), parts: [] }],
      combatState: data,
      settings: {
        yaw: [-90, 90],
        pitch: [-45, 45],
        yawAxis: "y",
        pitchAxis: "x",
        pitchSign: 1,
      },
      balance: { range: 20, damage: 1 },
    };
  const owner = {
      id: "return-owner",
      fleetId: "A",
      alive: true,
      position: new T.Vector3(),
      rotation: new T.Quaternion(),
    },
    enemy = {
      id: "return-enemy",
      fleetId: "B",
      alive: true,
      hp: 100,
      position: new T.Vector3(0, 0, 10),
      rotation: new T.Quaternion(),
    },
    world = {
      time: 0,
      fleets: [
        { id: "A", team: "ALLY", ships: [owner], encounter: {} },
        { id: "B", team: "ENEMY", ships: [enemy], encounter: {} },
      ],
    };
  let visible = false,
    checks = 0;
  const run = createBattleCombat({
    rigs: new Map([
      [
        owner.id,
        {
          safe: true,
          view,
          weapons: [weapon],
          safety: { muzzleBlocked: () => null },
        },
      ],
    ]),
    balance: { maxRange: 20 },
    approximateMoveBatch: (_rig, proposals) => {
      checks++;
      for (const p of proposals) {
        p.weapon.yaw = p.yaw;
        p.weapon.pitch = p.pitch;
      }
    },
  });
  const index = { query: () => (visible ? [enemy] : []) };
  for (let tick = 0; tick <= 288; tick++) {
    world.time = tick / 60;
    run(world, [owner, enemy], 1 / 60, index);
  }
  assert.equal(data.yaw, 24);
  assert.equal(data.pitch, 12);
  for (let tick = 289; tick <= 480; tick++) {
    world.time = tick / 60;
    run(world, [owner, enemy], 1 / 60, index);
  }
  assert(Math.abs(data.yaw) < 0.02 && Math.abs(data.pitch) < 0.02);
  const atRest = checks;
  for (let tick = 481; tick <= 540; tick++) {
    world.time = tick / 60;
    run(world, [owner, enemy], 1 / 60, index);
  }
  assert.equal(checks, atRest);
  visible = true;
  for (let tick = 541; tick <= 552; tick++) {
    world.time = tick / 60;
    run(world, [owner, enemy], 1 / 60, index);
  }
  assert.equal(data.returning, false);
  assert.equal(data.targetId, enemy.id);
  console.log("PASS noncombat turret grace, return, rest and reacquisition");
}

{
  const muzzle = new T.Object3D(),
    view = new T.Group();
  view.add(muzzle);
  const data = { id: "stalled", yaw: 0, pitch: 0, cooldown: 0 },
    weapon = {
      key: "fixed",
      pivot: null,
      barrels: [],
      muzzleNodes: [muzzle],
      muzzleChains: [{ rootScale: new T.Vector3(1, 1, 1), parts: [] }],
      combatState: data,
      settings: { yaw: [0, 0], pitch: [0, 0] },
      balance: { range: 20, damage: 1 },
    },
    owner = {
      id: "stalled-owner",
      fleetId: "A",
      alive: true,
      position: new T.Vector3(),
      rotation: new T.Quaternion(),
    },
    enemy = {
      id: "side-enemy",
      fleetId: "B",
      alive: true,
      hp: 50,
      position: new T.Vector3(10, 0, 0),
      rotation: new T.Quaternion(),
    },
    state = {
      time: 0,
      fleets: [
        { id: "A", team: "ALLY", ships: [owner], encounter: {} },
        { id: "B", team: "ENEMY", ships: [enemy], encounter: {} },
      ],
    },
    run = createBattleCombat({
      rigs: new Map([
        [
          owner.id,
          {
            safe: true,
            view,
            weapons: [weapon],
            safety: { muzzleBlocked: () => null },
          },
        ],
      ]),
      balance: { maxRange: 20 },
      approximateMoveBatch: () => {},
    }),
    index = { query: () => [enemy] };
  for (let tick = 0; tick <= 84; tick++) {
    state.time = tick / 60;
    run(state, [owner, enemy], 1 / 60, index);
  }
  assert.equal(data.targetId, null);
  assert.equal(owner.combatRecoveryRequested, true);
  console.log(
    "PASS combat recovery requested after persistent no-target state",
  );
}
