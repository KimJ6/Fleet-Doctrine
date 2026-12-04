import * as THREE from "three";
import {
  CONFIG,
  muzzlePoseFromData,
  chooseCombatTarget,
} from "./simulation.js";
import {
  applyPose,
  pitchRange,
  legacyWeaponKey,
} from "../rigging-test/rig-control.js";

export function attackRadiusFor(type) {
  return type === "BOLT04" ? 0.0375 : 0.1;
}
export const RAY_TRACE_MULTIPLIER = 2;

// D04's six confirmed fixed muzzles can touch the rendered projectile at exit.
// Keep centerline and subsequent own-ship checks, and all other-ship hits.
function muzzleSafetyOptions(ship, weapon, muzzle, radius, range) {
  const fixedD04 =
    ship.shipType === "D04" &&
    !weapon.pivot &&
    /^FX_Muzzle_D04_W0[1-6]_B01$/.test(muzzle.name);
  return fixedD04
    ? { radius, range, muzzleClearance: radius * 2 + 1e-6 }
    : { radius, range };
}

export function synchronizeBroadsideProposals(weapons, proposals) {
  const synchronized = [];
  for (const side of ["L", "R"]) {
    const members = weapons.filter((w) =>
      legacyWeaponKey(w.key || "").startsWith("D01_Broadside_" + side + "_"),
    );
    const leader = proposals.find((p) => members.includes(p.weapon));
    if (!leader) continue;
    synchronized.push(members.map((weapon) => ({ weapon, yaw: weapon.yaw })));
    for (const weapon of members) {
      const existing = proposals.find((p) => p.weapon === weapon);
      if (existing) existing.yaw = leader.yaw;
      else proposals.push({ weapon, yaw: leader.yaw, pitch: weapon.pitch });
    }
  }
  return synchronized;
}

export function createBattleCombat({ rigs, balance, approximateMoveBatch }) {
  const candidateOrder = new WeakMap(),
    weaponOrder = new WeakMap(),
    planPhases = new WeakMap();
  // Weapon state belongs to the ship; the rig remains the adapter for visual and safety checks.
  function teamForShip(state, ship) {
    return state.fleets.find((f) => f.id === ship.fleetId)?.team;
  }
  function battleCombat(state, ships, dt, index) {
    const shots = [],
      tick = Math.round(state.time / CONFIG.dt);
    state.rayEffects = [];
    const preparations = (state.rayPreparations ??= []);
    preparations.length = 0;
    for (const ship of ships) {
      const preparationRig = rigs.get(ship.id);
      if (preparationRig)
        for (const w of preparationRig.weapons) {
          const pending = w.combatState.rayPreparations;
          if (!pending) continue;
          for (const [index, prep] of pending) {
            if (prep.firedAt != null) {
              if (state.time - prep.firedAt >= 0.08) pending.delete(index);
              else preparations.push(prep);
            } else if (
              !ship.alive ||
              ship.fieldActive === false ||
              ship.jumpState === "CHARGING" ||
              !preparationRig.safe ||
              w.combatState.cooldown > 0 ||
              !w.target ||
              !w.target.alive ||
              w.target.id !== prep.targetId ||
              tick - prep.lastTick > 1
            ) {
              pending.delete(index);
            } else {
              prep.lastTick = tick;
              preparations.push(prep);
            }
          }
        }
      if (ship.jumpState === "CHARGING") continue;
      const rig = rigs.get(ship.id);
      if (!rig?.safe) continue;
      for (const w of rig.weapons) {
        const data = w.combatState,
          active = data.activeRays;
        if (!active) continue;
        for (const [muzzleIndex, ray] of active) {
          if (tick >= ray.endTick) {
            active.delete(muzzleIndex);
            ship.activeRayCount = Math.max(0, (ship.activeRayCount || 0) - 1);
            try {
              state.onRayVisualStop?.(ray.activationId);
            } catch (e) {
              console.error(e);
            }
            continue;
          }
          const pose = muzzlePoseFromData(
              w.muzzleChains[muzzleIndex],
              w,
              ship.position,
              ship.rotation,
              data.yaw,
              data.pitch,
            ),
            end = pose.position
              .clone()
              .addScaledVector(
                pose.direction,
                ray.displayLength ?? ray.traceRange ?? ray.length,
              );
          const fx = {
            id: data.id + ":" + muzzleIndex,
            sessionId: ray.activationId,
            origin: pose.position.clone(),
            position: end,
          };
          state.rayEffects.push(fx);
          if (tick === ray.nextTick) {
            ray.nextTick += w.balance.intervalTicks;
            rig.view.position.copy(ship.position);
            rig.view.quaternion.copy(ship.rotation);
            rig.view.updateWorldMatrix(true, true);
            const muzzle = w.muzzleNodes[muzzleIndex],
              range = ray.traceRange ?? ray.length;
            shots.push({
              ownerShipId: ship.id,
              muzzleId: muzzle.name,
              team: teamForShip(state, ship),
              position: pose.position.clone(),
              direction: pose.direction,
              range,
              radius: 0.1,
              damage: w.balance.damage,
              weapon: data,
              isRayPulse: true,
              rayActivationId: ray.activationId,
              rayInterval: w.balance.intervalTicks * CONFIG.dt,
              validate: () => {
                try {
                  return !rig.safety.muzzleBlocked(
                    muzzle,
                    muzzleSafetyOptions(ship, w, muzzle, 0.1, range),
                  );
                } catch (e) {
                  rig.safe = false;
                  rig.reason = "포구 안전 검사 오류";
                  console.error(e);
                  return false;
                }
              },
              onResolved: (hit, status) => {
                ray.displayLength = hit ? pose.position.distanceTo(hit) : range;
                fx.contactStatus = status;
                if (hit) fx.position.copy(hit);
                if (status !== "hit")
                  try {
                    state.onRayVisualStop?.(ray.activationId);
                  } catch (e) {
                    console.error(e);
                  }
              },
            });
          }
        }
      }
    }
    for (const ship of ships) {
      if (ship.jumpState === "CHARGING") continue;
      const rig = rigs.get(ship.id);
      if (!rig) continue;
      for (const w of rig.weapons) {
        const data = w.combatState;
        if (data.aimYaw === undefined) continue;
        const approach = (a, b, rate) =>
          a + THREE.MathUtils.clamp(b - a, -rate * dt, rate * dt);
        const previousYaw = data.yaw,
          previousPitch = data.pitch,
          returnRate = data.returning ? 20 : Infinity;
        data.yaw = approach(
          data.yaw,
          data.aimYaw,
          Math.min(w.settings.yawSpeed ?? 35, returnRate),
        );
        data.pitch = THREE.MathUtils.clamp(
          approach(
            data.pitch,
            data.aimPitch,
            Math.min(w.settings.pitchSpeed ?? 35, returnRate),
          ),
          ...pitchRange({ ...w, yaw: data.yaw }),
        );
        if (data.yaw !== previousYaw || data.pitch !== previousPitch) {
          w.yaw = data.yaw;
          w.pitch = data.pitch;
          applyPose(w);
        }
      }
    }
    // Invalid targets are cleared each fixed tick; full reassignment remains at 5 Hz.
    const aliveById =
        state.roster?.liveShipById ??
        new Map(
          ships
            .filter((ship) => ship.fieldActive !== false)
            .map((ship) => [ship.id, ship]),
        ),
      teamLookup =
        state.roster?.teamByFleet ??
        new Map(state.fleets.map((f) => [f.id, f.team]));
    for (const ship of ships) {
      if (ship.jumpState === "CHARGING") continue;
      const rig = rigs.get(ship.id);
      if (!rig) continue;
      for (const w of rig.weapons) {
        const target = aliveById.get(w.combatState.targetId);
        if (
          w.combatState.targetId &&
          (!target ||
            !target.alive ||
            teamLookup.get(target.fleetId) === teamLookup.get(ship.fleetId) ||
            ship.position.distanceToSquared(target.position) >
              (w.balance?.range ?? CONFIG.weaponRange) ** 2)
        ) {
          w.combatState.targetId = null;
          w.target = null;
        }
      }
    }
    const fireTick = tick % 12 === 0;
    const planDue = (ship) => {
      if (ship.weaponLastPlanTick === undefined) return true;
      let phase = planPhases.get(ship);
      if (phase === undefined) {
        let hash = 0;
        for (let i = 0; i < ship.id.length; i++)
          hash = (Math.imul(hash, 31) + ship.id.charCodeAt(i)) >>> 0;
        phase = hash % 12;
        planPhases.set(ship, phase);
      }
      return tick % 12 === phase;
    };
    const planningFleets = new Set();
    for (const ship of ships)
      if (
        ship.jumpState !== "CHARGING" &&
        ship.fieldActive !== false &&
        planDue(ship)
      )
        planningFleets.add(ship.fleetId);
    const teamByFleet =
        state.roster?.teamByFleet ??
        new Map(state.fleets.map((f) => [f.id, f.team])),
      fleetCandidates = new Map(),
      assignments = new Map();
    // Query once per fleet and share the conservative enemy set across its ships.
    for (const fleet of state.fleets) {
      if (!planningFleets.has(fleet.id)) continue;
      const alive = fleet.ships.filter((s) => s.alive);
      if (!alive.length) continue;
      let candidates = fleet.aimCandidates;
      if (!candidates) {
        const bounds = new THREE.Box3()
          .setFromPoints(alive.map((s) => s.position))
          .expandByScalar(balance?.maxRange ?? CONFIG.weaponRange);
        candidates = index
          .query(bounds.min, bounds.max)
          .filter((s) => teamByFleet.get(s.fleetId) !== fleet.team);
      }
      // Share a deterministic fallback order across the fleet.
      let ordered = candidateOrder.get(candidates);
      if (!ordered) {
        ordered = [...candidates].sort((a, b) => a.id.localeCompare(b.id));
        candidateOrder.set(candidates, ordered);
      }
      fleetCandidates.set(fleet.id, ordered);
      assignments.set(fleet.id, new Map());
    }
    for (const ship of ships) {
      if (ship.jumpState === "CHARGING") continue;
      const rig = rigs.get(ship.id);
      if (!rig?.safe) continue;
      const planning = planDue(ship);
      if (!planning && !fireTick) continue;
      const aimDt =
        dt *
        Math.max(
          1,
          Math.min(12, tick - (ship.weaponLastPlanTick ?? tick - 12)),
        );
      const fleet =
          state.roster?.fleetById.get(ship.fleetId) ??
          state.fleets.find((f) => f.id === ship.fleetId),
        nearest = [];
      rig.view.position.copy(ship.position);
      rig.view.quaternion.copy(ship.rotation);
      if (fireTick)
        for (const w of rig.weapons)
          w.combatState.cooldown = Math.max(
            0,
            (w.combatState.cooldown || 0) - dt * 12,
          );
      if (planning) {
        ship.weaponLastPlanTick = tick;
        for (const w of rig.weapons) {
          w.yaw = w.combatState.yaw;
          w.pitch = w.combatState.pitch;
        }
        // Keep the closest four ordered and rotate through the remaining fleet candidates.
        const closest = [],
          byId = new Map();
        const maxRangeSq = (balance?.maxRange ?? CONFIG.weaponRange) ** 2;
        for (const enemy of fleetCandidates.get(ship.fleetId) || []) {
          if (!enemy.alive || enemy.fieldActive === false) continue;
          const distance = ship.position.distanceToSquared(enemy.position);
          if (distance > maxRangeSq) continue;
          const item = { enemy, distance };
          nearest.push(item);
          byId.set(enemy.id, item);
          let place = 0;
          while (
            place < closest.length &&
            (closest[place].distance < distance ||
              (closest[place].distance === distance &&
                closest[place].enemy.id.localeCompare(enemy.id) < 0))
          )
            place++;
          if (place < 4) {
            closest.splice(place, 0, item);
            if (closest.length > 4) closest.pop();
          }
        }
        const closestSet = new Set(closest),
          rest = nearest.filter((item) => !closestSet.has(item));
        const rotation = rest.length
          ? Math.floor(state.time / 0.2) % Math.ceil(rest.length / 24)
          : 0;
        const window = closest.concat(
          rest.slice(rotation * 24, (rotation + 1) * 24),
        );
        if (nearest.length) {
          ship.weaponEnemyFreeSince = null;
          for (const w of rig.weapons)
            if (w.combatState.returning) {
              w.combatState.returning = false;
              w.combatState.aimYaw = w.combatState.yaw;
              w.combatState.aimPitch = w.combatState.pitch;
              w.combatState.returnRetryTick = 0;
            }
        } else ship.weaponEnemyFreeSince ??= state.time;
        const returning =
          !nearest.length && state.time - ship.weaponEnemyFreeSince >= 5;
        const loads = assignments.get(ship.fleetId);
        let orderedWeapons = weaponOrder.get(rig.weapons);
        if (!orderedWeapons) {
          orderedWeapons = [...rig.weapons].sort((a, b) =>
            a.combatState.id.localeCompare(b.combatState.id),
          );
          weaponOrder.set(rig.weapons, orderedWeapons);
        }
        for (const w of orderedWeapons) {
          const data = w.combatState;
          if (data.activeRays?.size) continue;
          if (!w.muzzleChains.length) {
            w.target = null;
            data.targetId = null;
            continue;
          }
          const poses = w.pivot
            ? []
            : w.muzzleChains.map((chain) =>
                muzzlePoseFromData(chain, w, ship.position, ship.rotation),
              );

          const reachable = (item) =>
            item.distance <= (w.balance?.range ?? CONFIG.weaponRange) ** 2 &&
            (w.pivot ||
              poses.some((pose) => {
                const toward = item.enemy.position.clone().sub(pose.position);
                if (toward.lengthSq() < 1e-12) return false;
                const dot = pose.direction.dot(toward.normalize());
                return dot >= 0.995;
              }));
          const previous = byId.get(data.targetId);
          const candidates = [];
          if (previous && reachable(previous)) candidates.push(previous);
          for (const item of window) {
            if (item !== previous && reachable(item)) {
              candidates.push(item);
              if (candidates.length >= 4) break;
            }
          }
          const damage =
              data.cooldown <= 1
                ? (w.balance?.damage ?? 20) * Math.max(1, w.muzzleNodes.length)
                : 0,
            choice = chooseCombatTarget(
              (data.blockedSince !== undefined &&
              state.time - data.blockedSince >= 1 &&
              candidates.length > 1
                ? candidates.filter((item) => item.enemy.id !== data.targetId)
                : candidates
              ).map((item) => ({
                ...item,
                distance:
                  item.distance *
                  (item.enemy.fleetId === fleet.encounter.enemyId ? 0.9 : 1),
              })),
              ship.aimRecoveryActive
                ? (ship.aimRecoveryTarget ?? data.targetId)
                : data.targetId,
              loads,
              damage,
            );
          if (choice?.id !== data.targetId) {
            delete data.blockedSince;
            delete data.combatProgressTime;
            delete data.combatAlignment;
          }
          w.target = choice;
          data.targetId = choice?.id || null;
          data.blockReason = !choice
            ? "OUT_OF_RANGE"
            : data.cooldown > 0
              ? "RELOADING"
              : "AIMING";
          if (choice)
            loads.set(choice.id, (loads.get(choice.id) || 0) + damage);
        }
        const proposals = rig.weapons
          .filter((w) => w.pivot && w.target && w.muzzleNodes.length)
          .map((w) => {
            const score = (yaw, pitch) => {
              const pose = muzzlePoseFromData(
                  w.muzzleChains[0],
                  w,
                  ship.position,
                  ship.rotation,
                  yaw,
                  pitch,
                ),
                toward = w.target.position.clone().sub(pose.position);
              return toward.lengthSq() > 1e-12
                ? pose.direction.dot(toward.normalize())
                : -1;
            };
            const oldYaw = w.yaw,
              oldPitch = w.pitch,
              delta = 35 * aimDt;
            // Estimate a local directional Jacobian from two one-degree probes.
            // It respects each mount's authored axes, rest pose and muzzle offset.
            const probe = (y, p) =>
              muzzlePoseFromData(
                w.muzzleChains[0],
                w,
                ship.position,
                ship.rotation,
                y,
                p,
              );
            const current = probe(oldYaw, oldPitch),
              target = w.target.position.clone().sub(current.position),
              initialScore =
                target.lengthSq() > 1e-12
                  ? current.direction.dot(target.normalize())
                  : -1,
              yawSlope = probe(oldYaw + 1, oldPitch).direction.sub(
                current.direction,
              ),
              pitchSlope = probe(oldYaw, oldPitch + 1).direction.sub(
                current.direction,
              ),
              error = target.sub(current.direction),
              yy = yawSlope.dot(yawSlope),
              pp = pitchSlope.dot(pitchSlope),
              yp = yawSlope.dot(pitchSlope),
              determinant = yy * pp - yp * yp;
            let best = initialScore,
              yaw = oldYaw,
              pitch = oldPitch;
            if (determinant > 1e-12) {
              const ey = error.dot(yawSlope),
                ep = error.dot(pitchSlope),
                candidateYaw = THREE.MathUtils.clamp(
                  oldYaw + (ey * pp - ep * yp) / determinant,
                  Math.max(w.settings.yaw[0], oldYaw - delta),
                  Math.min(w.settings.yaw[1], oldYaw + delta),
                ),
                pitchLimits = pitchRange({ ...w, yaw: candidateYaw }),
                pitchMin = Math.max(pitchLimits[0], oldPitch - delta),
                pitchMax = Math.min(pitchLimits[1], oldPitch + delta);
              if (pitchMin <= pitchMax) {
                const candidatePitch = THREE.MathUtils.clamp(
                  oldPitch + (ep * yy - ey * yp) / determinant,
                  pitchMin,
                  pitchMax,
                );
                const value = score(candidateYaw, candidatePitch);
                if (value > best + 1e-9) {
                  best = value;
                  yaw = candidateYaw;
                  pitch = candidatePitch;
                }
              }
            }
            for (const stepSize of determinant > 1e-12
              ? [delta / 4]
              : [delta, delta / 4])
              for (const [dy, dp] of [
                [stepSize, 0],
                [-stepSize, 0],
                [0, stepSize],
                [0, -stepSize],
              ]) {
                const candidateYaw = THREE.MathUtils.clamp(
                  yaw + dy,
                  Math.max(w.settings.yaw[0], oldYaw - delta),
                  Math.min(w.settings.yaw[1], oldYaw + delta),
                );
                const candidatePitch = THREE.MathUtils.clamp(
                  pitch + dp,
                  ...pitchRange({ ...w, yaw: candidateYaw }),
                );
                if (Math.abs(candidatePitch - oldPitch) > delta + 1e-9)
                  continue;
                const value = score(candidateYaw, candidatePitch);
                if (value > best + 1e-9) {
                  best = value;
                  yaw = candidateYaw;
                  pitch = candidatePitch;
                }
              }
            return { weapon: w, yaw, pitch };
          })
          .filter(
            (p) =>
              Math.abs(p.yaw - p.weapon.yaw) > 1e-9 ||
              Math.abs(p.pitch - p.weapon.pitch) > 1e-9,
          );
        if (returning) {
          for (const w of rig.weapons) {
            const data = w.combatState,
              side = legacyWeaponKey(w.key || "").match(
                /^D01_Broadside_([LR])_/,
              );
            const groupActive =
              side &&
              rig.weapons.some(
                (other) =>
                  legacyWeaponKey(other.key || "").startsWith(
                    "D01_Broadside_" + side[1] + "_",
                  ) && other.combatState.activeRays?.size,
              );
            if (
              !w.pivot ||
              data.activeRays?.size ||
              groupActive ||
              tick < (data.returnRetryTick ?? 0)
            ) {
              continue;
            }
            const yaw = THREE.MathUtils.clamp(0, -4 + w.yaw, 4 + w.yaw),
              pitch = THREE.MathUtils.clamp(0, ...pitchRange({ ...w, yaw })),
              nextPitch = THREE.MathUtils.clamp(
                pitch,
                w.pitch - 4,
                w.pitch + 4,
              );
            if (
              Math.abs(yaw - w.yaw) > 1e-8 ||
              Math.abs(nextPitch - w.pitch) > 1e-8
            )
              proposals.push({ weapon: w, yaw, pitch: nextPitch });
            data.returning = true;
          }
        } else for (const w of rig.weapons) w.combatState.returning = false;
        const synchronized = synchronizeBroadsideProposals(
          rig.weapons,
          proposals,
        );
        try {
          if (proposals.length) {
            const before = returning
              ? new Map(
                  proposals.map((p) => [
                    p.weapon,
                    [p.weapon.yaw, p.weapon.pitch],
                  ]),
                )
              : null;
            approximateMoveBatch(rig, proposals);
            if (before)
              for (const p of proposals) {
                const old = before.get(p.weapon);
                if (
                  old &&
                  Math.abs(p.weapon.yaw - old[0]) < 1e-8 &&
                  Math.abs(p.weapon.pitch - old[1]) < 1e-8
                )
                  p.weapon.combatState.returnRetryTick = tick + 60;
                else p.weapon.combatState.returnRetryTick = 0;
              }
            for (const group of synchronized) {
              if (
                group.some(
                  ({ weapon }) =>
                    Math.abs(weapon.yaw - group[0].weapon.yaw) > 1e-7,
                )
              )
                for (const previous of group) {
                  previous.weapon.yaw = previous.yaw;
                  applyPose(previous.weapon);
                }
            }
            for (const w of rig.weapons) {
              w.combatState.aimYaw = w.yaw;
              w.combatState.aimPitch = w.pitch;
              w.yaw = w.combatState.yaw;
              w.pitch = w.combatState.pitch;
              applyPose(w);
            }
          }
          rig.view.updateWorldMatrix(true, true);
        } catch (e) {
          rig.safe = false;
          rig.reason = "포탑 근사 검사 오류";
          console.error(e);
          continue;
        }
      } else if (fireTick) rig.view.updateWorldMatrix(true, true);
      if (fireTick)
        for (const w of rig.weapons) {
          if (
            !w.target ||
            w.combatState.cooldown > 0 ||
            w.combatState.activeRays?.size
          )
            continue;
          for (
            let muzzleIndex = 0;
            muzzleIndex < w.muzzleNodes.length;
            muzzleIndex++
          ) {
            const muzzle = w.muzzleNodes[muzzleIndex],
              pose = muzzlePoseFromData(
                w.muzzleChains[muzzleIndex],
                w,
                ship.position,
                ship.rotation,
              ),
              origin = pose.position,
              dir = pose.direction,
              toward = w.target.position.clone().sub(origin),
              range = toward.length();
            if (
              range < 1e-6 ||
              range > (w.balance?.range ?? CONFIG.weaponRange) ||
              dir.dot(toward.normalize()) < 0.995
            ) {
              const cancelled = w.combatState.rayPreparations?.get(muzzleIndex);
              if (cancelled) cancelled.cancelled = true;
              w.combatState.rayPreparations?.delete(muzzleIndex);
              continue;
            }
            // BOLT04 enters the game with the additional ships; its 0.075-wide
            // visual corresponds to a 0.0375 radius for both safety and hits.
            const radius = attackRadiusFor(w.balance?.id),
              isRay = w.balance?.effect === "RAY",
              traceRange = isRay
                ? (w.balance?.range ?? CONFIG.weaponRange) *
                  RAY_TRACE_MULTIPLIER
                : range;
            let preparation = null;
            if (isRay && w.balance?.id === "RAY01") {
              const pending = (w.combatState.rayPreparations ??= new Map());
              preparation = pending.get(muzzleIndex);
              if (!preparation) {
                const readyTick =
                  tick + Math.max(12, Math.ceil(0.3 / (12 * CONFIG.dt)) * 12);
                preparation = {
                  ship,
                  weapon: w,
                  muzzleIndex,
                  targetId: w.target.id,
                  startTime: state.time,
                  readyTick,
                  duration: (readyTick - tick) * CONFIG.dt,
                  lastTick: tick,
                  firedAt: null,
                };
                pending.set(muzzleIndex, preparation);
                preparations.push(preparation);
                continue;
              }
              if (tick < preparation.readyTick) continue;
            }
            // Defer the expensive own-mesh safety check until the broad phase finds an enemy first hit.
            const validate = () => {
              if (!rig.safe) return false;
              try {
                const clear = !rig.safety.muzzleBlocked(
                  muzzle,
                  muzzleSafetyOptions(ship, w, muzzle, radius, traceRange),
                );
                if (!clear) {
                  w.combatState.blockReason = "OWN_BLOCK";
                  w.combatState.blockedSince ??= state.time;
                }
                return clear;
              } catch (e) {
                rig.safe = false;
                rig.reason = "포구 안전 검사 오류";
                console.error(e);
                return false;
              }
            };
            const activationId = isRay
              ? `${ship.id}:${w.combatState.id}:${muzzle.name}:${(w.combatState.rayActivationCounter = (w.combatState.rayActivationCounter || 0) + 1)}`
              : undefined;
            shots.push({
              ownerShipId: ship.id,
              muzzleId: muzzle.name,
              team: fleet.team,
              visualType: w.balance?.id,
              position: origin.clone(),
              direction: dir,
              range: traceRange,
              radius,
              damage: w.balance?.damage ?? 20,
              weapon: w.combatState,
              rayActivationId: activationId,
              rayInterval: isRay
                ? w.balance.intervalTicks * CONFIG.dt
                : undefined,
              validate,
              onResolved: preparation
                ? (_hit, status) => {
                    if (status !== "hit") {
                      preparation.cancelled = true;
                      w.combatState.rayPreparations?.delete(muzzleIndex);
                    }
                  }
                : undefined,
              onHit: isRay
                ? (hit) => {
                    if (preparation) preparation.firedAt = state.time;
                    const d = w.combatState;
                    d.activeRays ??= new Map();
                    if (!d.activeRays.has(muzzleIndex))
                      ship.activeRayCount = (ship.activeRayCount || 0) + 1;
                    d.activeRays.set(muzzleIndex, {
                      endTick: tick + w.balance.durationTicks,
                      nextTick: tick + w.balance.intervalTicks,
                      traceRange,
                      activationId,
                      displayLength: hit ? origin.distanceTo(hit) : traceRange,
                    });
                  }
                : null,
            });
          }
        }
      if (planning) {
        const inRange = nearest.some((item) =>
          rig.weapons.some(
            (w) =>
              w.muzzleNodes.length &&
              item.distance <= (w.balance?.range ?? CONFIG.weaponRange) ** 2,
          ),
        );
        let available = false,
          status = "ANGLE_BLOCKED";
        for (const w of rig.weapons) {
          const d = w.combatState;
          if (d.activeRays?.size) {
            available = true;
            status = "ENGAGING";
            continue;
          }
          if (!w.target) continue;
          const blocked =
            d.blockedSince !== undefined && state.time - d.blockedSince >= 1;
          if (blocked) {
            if (!available) status = "LINE_BLOCKED";
            continue;
          }
          const pose = muzzlePoseFromData(
              w.muzzleChains[0],
              w,
              ship.position,
              ship.rotation,
              d.yaw,
              d.pitch,
            ),
            toward = w.target.position.clone().sub(pose.position),
            alignment =
              toward.lengthSq() > 1e-9
                ? pose.direction.dot(toward.normalize())
                : -1,
            changed = alignment > (d.combatAlignment ?? -1) + 0.001;
          if (changed) d.combatProgressTime = state.time;
          d.combatTarget = d.targetId;
          d.combatYaw = d.yaw;
          d.combatPitch = d.pitch;
          d.combatAlignment = alignment;
          if (alignment >= 0.995) {
            available = true;
            status = d.cooldown > 0 ? "RELOADING" : "ENGAGING";
          } else if (
            d.combatProgressTime != null &&
            state.time - d.combatProgressTime < 1
          ) {
            available = true;
            if (status !== "ENGAGING" && status !== "RELOADING")
              status = "AIMING";
          }
        }
        if (
          !available &&
          ship.combatPosture &&
          ship.aimProgressAt != null &&
          state.time - ship.aimProgressAt < 1
        ) {
          available = true;
          status = "AIMING";
        }
        ship.combatAvailable = available;
        ship.combatStatus = !inRange ? "NO_TARGET" : status;
        if (!inRange || available || ship.aimPermitted === false) {
          ship.combatUnavailableSince = null;
          ship.combatRecoveryRequested = false;
        } else {
          ship.combatUnavailableSince ??= state.time;
          if (
            state.time - ship.combatUnavailableSince >= 1 &&
            state.time >= (ship.nextCombatRecoveryAt ?? 0)
          ) {
            ship.combatRecoveryRequested = true;
            ship.nextCombatRecoveryAt = state.time + 1;
          }
        }
      }
    }
    return shots;
  }
  return battleCombat;
}
