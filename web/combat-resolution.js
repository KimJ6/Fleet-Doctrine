export function createCombatResolution({
  ShipSpatialIndex,
  findFirstContact,
  findFirstCompoundContact,
  addProfile,
  invalidateAliveChange,
  SCORE_CONFIG,
  scoreZones,
  updateZones,
}) {
  function applyCombatDamage(state, damage) {
    for (const [ship, value] of damage) {
      if (value > 0) ship.lastDamageTime = state.time;
      const absorbed =
        ship.jumpState === "CHARGING" ? 0 : Math.min(ship.shield ?? 0, value);
      ship.shield = (ship.shield ?? 0) - absorbed;
      ship.hp = Math.max(0, ship.hp - (value - absorbed));
      if (ship.hp === 0) {
        ship.alive = false;
        ship.activeRayCount = 0;
        invalidateAliveChange(
          state,
          state.roster?.fleetById.get(ship.fleetId) ??
            state.fleets.find((f) => f.id === ship.fleetId),
        );
        const record = state.reserves.find((r) => r.id === ship.id);
        if (record) record.status = "DESTROYED";
      }
    }
  }
  // Visual allocation follows the already-approved stable attack order; it never
  // applies damage and is bounded by the actual aggregate state change.
  function allocateVisualDamage(
    attacks,
    shieldLoss,
    hpLoss,
    shieldDepleted = false,
  ) {
    let shield = Math.max(0, shieldLoss),
      hp = Math.max(0, hpLoss);
    return attacks.map((attack) => {
      const absorbed = Math.min(shield, Math.max(0, attack.damage));
      shield -= absorbed;
      const hull = Math.min(hp, Math.max(0, attack.damage - absorbed));
      hp -= hull;
      return {
        attack,
        shieldAbsorbed: absorbed,
        hpDamage: hull,
        shieldBroken: shieldDepleted && absorbed > 0 && shield === 0,
      };
    });
  }
  // HITSCAN_SNAPSHOT prototype: the rendered flash is not an authoritative projectile.
  function combatHitRadius(ship) {
    if (!ship.colliderProfile)
      throw Error("함선 피격 프로필이 없습니다: " + ship.id);
    return Math.max(
      ship.collisionRadius ?? 1.1,
      ship.colliderProfile.hitBroadRadius,
    );
  }
  function combatTick(state, ships, dt) {
    const legacy = state.hitShape === "sphere";
    const indexStart = state.profile ? performance.now() : null,
      index = state.combatIndex
        ? state.combatIndex.rebuild(
            ships,
            undefined,
            legacy ? null : combatHitRadius,
          )
        : (state.combatIndex = new ShipSpatialIndex(
            ships,
            undefined,
            8,
            1.1,
            legacy ? null : combatHitRadius,
          ));
    addProfile(state, "combatIndex", indexStart);
    const weaponStart = state.profile ? performance.now() : null,
      shots = state.combat?.(state, ships, dt, index) || [],
      damage = new Map(),
      visual = typeof state.onCombatVisual === "function" ? new Map() : null;
    addProfile(state, "weapons", weaponStart);
    if (state.profile) state.profile.shots += shots.length;
    const teamByFleet = new Map(state.fleets.map((f) => [f.id, f.team]));

    state.attackEvents = [];
    const stats = {
      shotCandidates: shots.length,
      rayCandidates: 0,
      ownSafetyChecks: 0,
      attackEvents: 0,
    };
    for (const shot of shots) {
      if (
        !shot.position?.toArray().every(Number.isFinite) ||
        !shot.direction?.toArray().every(Number.isFinite) ||
        !Number.isFinite(shot.range) ||
        shot.range <= 0 ||
        !Number.isFinite(shot.radius) ||
        shot.radius < 0 ||
        Math.abs(shot.direction.lengthSq() - 1) > 1e-4
      )
        continue;
      const end = shot.position
        .clone()
        .addScaledVector(shot.direction, shot.range);
      let first = null;
      const contactStart = state.profile ? performance.now() : null;
      first = legacy
        ? findFirstContact(index, shot, end, state.hitSearchAlgorithm, stats)
        : findFirstCompoundContact(
            index,
            shot,
            end,
            state.hitSearchAlgorithm,
            stats,
          );
      addProfile(state, "contact", contactStart);
      // Friendly first contact vetoes the entire shot. No cooldown or flash is consumed.
      if (!first || teamByFleet.get(first.ship.fleetId) === shot.team) {
        if (state.compoundObservation)
          state.compoundObservation[first ? "blocks" : "noHits"]++;
        shot.onResolved?.(
          first ? shot.position.clone().lerp(end, first.fraction) : null,
          first ? "blocked" : "miss",
        );
        shot.weapon.blockReason = first ? "FRIENDLY_BLOCK" : "NO_HIT";
        shot.weapon.blockedSince ??= state.time;
        continue;
      }
      if (shot.validate) {
        stats.ownSafetyChecks++;
        const safeStart = state.profile ? performance.now() : null,
          safe = shot.validate();
        addProfile(state, "ownSafety", safeStart);
        if (!safe) {
          shot.onResolved?.(shot.position, "blocked");
          continue;
        }
      }
      damage.set(first.ship, (damage.get(first.ship) || 0) + shot.damage);
      if (!shot.isRayPulse) shot.weapon.cooldown = shot.weapon.cooldownSec ?? 2;
      shot.weapon.blockReason = "RELOADING";
      delete shot.weapon.blockedSince;
      const position = shot.position.clone().lerp(end, first.fraction),
        id = state.nextAttackId++;
      if (!shot.isRayPulse) shot.onHit?.(position);
      shot.onResolved?.(position, "hit");
      if (visual) {
        let group = visual.get(first.ship);
        if (!group) {
          group = {
            shieldBefore: first.ship.shield ?? 0,
            hpBefore: first.ship.hp,
            aliveBefore: first.ship.alive,
            attacks: [],
          };
          visual.set(first.ship, group);
        }
        group.attacks.push({
          id,
          tickTime: state.time,
          ownerShipId: shot.ownerShipId,
          weaponId: shot.weapon.id,
          muzzleId: shot.muzzleId,
          weaponType: shot.visualType ?? (shot.isRayPulse ? "RAY" : undefined),
          rayActivationId: shot.rayActivationId,
          rayInterval: shot.rayInterval,
          origin: shot.position.clone(),
          impact: position.clone(),
          direction: shot.direction.clone(),
          damage: shot.damage,
        });
      }
      state.attackEvents.push({
        id,
        tickTime: state.time,
        ownerShipId: shot.ownerShipId,
        weaponId: shot.weapon.id,
        muzzleId: shot.muzzleId,
        receiverShipId: first.ship.id,
        origin: shot.position.clone(),
        impact: position.clone(),
        damage: shot.damage,
      });
      if (!shot.isRayPulse && !shot.onHit) {
        state.fxRequests ??= [];
        const request = {
          id,
          tickTime: state.time,
          type: shot.visualType,
          team: shot.team,
          origin: shot.position.clone(),
          impact: position.clone(),
        };
        state.fxRequests.push(request);
        if (visual) visual.get(first.ship).attacks.at(-1).fxRequest = request;
      }
      stats.attackEvents++;
    }
    state.combatStats = stats;
    // Apply after every shot has been resolved against the same live-ship snapshot.
    applyCombatDamage(state, damage);
    if (visual)
      for (const [ship, group] of visual) {
        try {
          state.onCombatVisual({
            ship,
            attacks: allocateVisualDamage(
              group.attacks,
              group.shieldBefore - (ship.shield ?? 0),
              group.hpBefore - ship.hp,
              (ship.shield ?? 0) <= 0,
            ),
            destroyedThisTick: group.aliveBefore && !ship.alive,
            tickTime: state.time,
          });
        } catch (error) {
          console.error("피격 효과 전달 오류", error);
        }
      }
    updateZones?.(state, dt);
    state.scoreTicks++;
    if (state.scoreTicks >= SCORE_CONFIG.tickCount) {
      state.scoreTicks -= SCORE_CONFIG.tickCount;
      if (!state.result) scoreZones(state);
    }
  }

  return { combatTick, allocateVisualDamage };
}
