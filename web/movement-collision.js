export function createMovementCollision({ vec, segmentSphere }) {
  const proposed = new Map(),
    proposedPool = new Map(),
    fractions = new Map(),
    pairs = [],
    pairPool = [];
  const startBuffer = vec(),
    moveA = vec(),
    moveB = vec(),
    relativeBuffer = vec(),
    endBuffer = vec(),
    zero = vec(),
    specialStart = vec(),
    specialMove = vec();
  // Resolve both ships against the same pre-movement snapshot, independent of fleet/team.
  // Candidate pairs are shared and use actual proposed displacement as a conservative halo.
  function resolveShipCollisions(
    ships,
    index,
    snapshot,
    priority = null,
    orderedShips = null,
  ) {
    const sorted =
      orderedShips ??
      ships
        .filter((s) => s.alive && snapshot.has(s.id))
        .slice()
        .sort((a, b) => a.id.localeCompare(b.id));
    proposed.clear();
    fractions.clear();
    pairs.length = 0;
    let maxMove = 0,
      maxRadius = 0;
    for (const ship of sorted) {
      let displacement = proposedPool.get(ship.id);
      if (!displacement) proposedPool.set(ship.id, (displacement = vec()));
      displacement.copy(ship.position).sub(snapshot.get(ship.id));
      proposed.set(ship.id, displacement);
      fractions.set(ship.id, 1);
      maxMove = Math.max(maxMove, displacement.length());
      maxRadius = Math.max(maxRadius, ship.collisionRadius ?? 1.1);
    }
    for (const id of proposedPool.keys())
      if (!proposed.has(id)) proposedPool.delete(id);
    for (const a of sorted) {
      const p = snapshot.get(a.id),
        radius =
          (a.collisionRadius ?? 1.1) +
          maxRadius +
          proposed.get(a.id).length() +
          maxMove;
      for (const b of index.near(p, radius))
        if (a.id.localeCompare(b.id) < 0 && b.alive && snapshot.has(b.id)) {
          const pair =
            pairPool[pairs.length] ?? (pairPool[pairs.length] = [null, null]);
          pair[0] = a;
          pair[1] = b;
          pairs.push(pair);
        }
    }
    for (const ship of sorted) ship.blockedBy = null;
    let converged = false;
    // Stopping one participant may create a new conflict with a third; repeat conservatively.
    for (let iteration = 0; iteration < 4; iteration++) {
      let changed = false;
      for (const [a, b] of pairs) {
        const start = startBuffer
            .copy(snapshot.get(a.id))
            .sub(snapshot.get(b.id)),
          da = moveA
            .copy(proposed.get(a.id))
            .multiplyScalar(fractions.get(a.id)),
          db = moveB
            .copy(proposed.get(b.id))
            .multiplyScalar(fractions.get(b.id)),
          relative = relativeBuffer.copy(da).sub(db),
          radius = (a.collisionRadius ?? 1.1) + (b.collisionRadius ?? 1.1),
          distanceSq = start.lengthSq();
        let hit = null;
        if (distanceSq <= radius * radius + 1e-9) {
          if (start.dot(relative) < -1e-10) hit = 0;
        } else if (relative.lengthSq() > 1e-16)
          hit = segmentSphere(
            start,
            endBuffer.copy(start).add(relative),
            zero,
            radius,
          );
        if (hit !== null && hit < 1) {
          const yielding =
            a.yieldState?.otherId === b.id
              ? a
              : b.yieldState?.otherId === a.id
                ? b
                : null;
          if (yielding && yielding.yieldState.phase === "MOVE") {
            const waiting = yielding === a ? b : a,
              relativeStart = specialStart
                .copy(snapshot.get(yielding.id))
                .sub(snapshot.get(waiting.id)),
              move = specialMove
                .copy(proposed.get(yielding.id))
                .multiplyScalar(fractions.get(yielding.id)),
              r =
                (yielding.collisionRadius ?? 1.1) +
                (waiting.collisionRadius ?? 1.1),
              safe =
                relativeStart.lengthSq() <= r * r + 1e-9
                  ? relativeStart.dot(move) >= -1e-10
                  : segmentSphere(
                      relativeStart,
                      endBuffer.copy(relativeStart).add(move),
                      zero,
                      r,
                    ) === null;
            if (safe && fractions.get(waiting.id) > 0) {
              fractions.set(waiting.id, 0);
              if (proposed.get(waiting.id).lengthSq() > 1e-10)
                waiting.blockedBy = yielding.id;
              changed = true;
              continue;
            }
          }
          if (
            priority &&
            a.fleetId === b.fleetId &&
            priority.has(a.id) &&
            priority.has(b.id) &&
            priority.get(a.id).group === priority.get(b.id).group &&
            priority.get(a.id).rank !== priority.get(b.id).rank
          ) {
            const leader =
                priority.get(a.id).rank < priority.get(b.id).rank ? a : b,
              follower = leader === a ? b : a,
              startLeader = specialStart
                .copy(snapshot.get(leader.id))
                .sub(snapshot.get(follower.id)),
              leaderMove = specialMove
                .copy(proposed.get(leader.id))
                .multiplyScalar(fractions.get(leader.id)),
              r =
                (leader.collisionRadius ?? 1.1) +
                (follower.collisionRadius ?? 1.1);
            const safe =
              startLeader.lengthSq() <= r * r + 1e-9
                ? startLeader.dot(leaderMove) >= -1e-10
                : segmentSphere(
                    startLeader,
                    endBuffer.copy(startLeader).add(leaderMove),
                    zero,
                    r,
                  ) === null;
            if (safe && fractions.get(follower.id) > 0) {
              fractions.set(follower.id, 0);
              if (proposed.get(follower.id).lengthSq() > 1e-10)
                follower.blockedBy = leader.id;
              changed = true;
              continue;
            }
          }
          const factor = Math.max(0, hit - 1e-6),
            fa = fractions.get(a.id) * factor,
            fb = fractions.get(b.id) * factor;
          if (
            fa < fractions.get(a.id) - 1e-10 ||
            fb < fractions.get(b.id) - 1e-10
          ) {
            if (
              fa < fractions.get(a.id) - 1e-10 &&
              proposed.get(a.id).lengthSq() > 1e-10
            )
              a.blockedBy = b.id;
            if (
              fb < fractions.get(b.id) - 1e-10 &&
              proposed.get(b.id).lengthSq() > 1e-10
            )
              b.blockedBy = a.id;
            fractions.set(a.id, fa);
            fractions.set(b.id, fb);
            changed = true;
          }
        }
      }
      if (!changed) {
        converged = true;
        break;
      }
    }
    const conflicts = () => {
      const result = [];
      for (const [a, b] of pairs) {
        const start = startBuffer
            .copy(snapshot.get(a.id))
            .sub(snapshot.get(b.id)),
          relative = relativeBuffer
            .copy(proposed.get(a.id))
            .multiplyScalar(fractions.get(a.id))
            .addScaledVector(proposed.get(b.id), -fractions.get(b.id)),
          radius = (a.collisionRadius ?? 1.1) + (b.collisionRadius ?? 1.1),
          inside = start.lengthSq() <= radius * radius + 1e-9,
          hit = inside
            ? start.dot(relative) < -1e-10
              ? 0
              : null
            : relative.lengthSq() > 1e-16
              ? segmentSphere(
                  start,
                  endBuffer.copy(start).add(relative),
                  zero,
                  radius,
                )
              : null;
        if (hit !== null && hit < 1) result.push([a, b]);
      }
      return result;
    };
    let unresolved = conflicts();
    converged = !unresolved.length;
    if (unresolved.length) {
      const affected = new Set(
        unresolved.flatMap(([a, b]) => {
          if (proposed.get(a.id).lengthSq() > 1e-10) a.blockedBy = b.id;
          if (proposed.get(b.id).lengthSq() > 1e-10) b.blockedBy = a.id;
          return [a.id, b.id];
        }),
      );
      let changed = true;
      while (changed) {
        changed = false;
        for (const [a, b] of pairs)
          if (affected.has(a.id) !== affected.has(b.id)) {
            affected.add(a.id);
            affected.add(b.id);
            changed = true;
          }
      }
      for (const id of affected) fractions.set(id, 0);
      unresolved = conflicts();
      if (unresolved.length)
        for (const [a, b] of pairs) {
          fractions.set(a.id, 0);
          fractions.set(b.id, 0);
        }
    }
    for (const ship of sorted) {
      const fraction = fractions.get(ship.id);
      ship.collisionLimited = fraction < 1;
      ship.collisionFraction = fraction;
      if (!ship.collisionLimited) ship.blockedBy = null;
      ship.position
        .copy(snapshot.get(ship.id))
        .addScaledVector(proposed.get(ship.id), fraction);
      if (fraction < 1) {
        ship.velocity.multiplyScalar(fraction);
        if (Number.isFinite(ship.propulsionForward))
          ship.propulsionForward *= fraction;
        if (Number.isFinite(ship.propulsionVertical))
          ship.propulsionVertical *= fraction;
        if (Number.isFinite(ship.propulsionLateral))
          ship.propulsionLateral *= fraction;
      }
    }
    return { pairs: pairs.length, converged };
  }

  return { resolveShipCollisions };
}
