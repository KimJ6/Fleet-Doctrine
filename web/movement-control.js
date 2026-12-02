// The simulation owns positions; these helpers select bounded requests only.

export function selectMoveTarget(fleet, ship, point, snapshot) {
  const target = (ship.motionTarget ??= point.clone()).copy(point),
    recovery = ship.recoveryCommand,
    forcedStop = !!ship.baseIntent?.safety;
  let owner = "BASE";
  if (forcedStop) owner = "SAFETY";
  else if (recovery) {
    owner = "RECOVERY";
    target.copy(recovery.target);
  } else if (ship.yieldState) {
    owner = "YIELD";
    target.copy(
      ship.yieldState.phase === "MOVE"
        ? ship.yieldState.target
        : ship.yieldState.hold,
    );
  } else if (ship.evasion && !ship.baseIntent?.mustAssemble) {
    owner = "EVADE";
    target.add(ship.evasion.offset);
  } else if (ship.baseIntent?.pathReturning) {
    owner = "RETURN";
    target.copy(fleet.columnPath.returnPoint);
  } else if (ship.baseIntent?.pathFolded) target.copy(snapshot.get(ship.id));
  else if (
    ship.combatMove &&
    !ship.baseIntent?.mustProgress &&
    !ship.baseIntent?.mustAssemble
  ) {
    owner = "COMBAT";
    target.copy(ship.combatMove.goal);
  }
  const separating =
    owner === "RECOVERY" || owner === "YIELD" || owner === "EVADE";
  if (ship.motionOwner !== owner) {
    ship.positionSettled = false;
    ship.settleOutside = 0;
    ship.motionOwner = owner;
  }
  ship.motionOwner = owner;
  return {
    target,
    recovery: owner === "RECOVERY" ? recovery : null,
    separating,
    owner,
  };
}

// Resolve the final movement mode and invoke the single existing integrator.
export function resolveMotion({
  f,
  s,
  i,
  slotVelocities,
  target,
  recovery,
  separating,
  owner,
  snapshot,
  dt,
  vec,
  choosePropulsion,
  aimTargetValid,
}) {
  const slotVelocity = slotVelocities[i],
    column = f.tactics.policy === "COLUMN",
    leader =
      column && f.jump?.phase !== "CHARGING" && s.id === f.columnLeaderId,
    braking = s.baseIntent.safety,
    movingSlot = slotVelocity.length() > 0.1,
    destination = f.destinationIndex,
    settleDestination = s.settleDestination,
    changed =
      s.settleFormationRevision !== (f.formationRevision ?? 0) ||
      s.settleTacticRevision !== f.tactics.revision ||
      s.settleMovementRevision !== f.movement.revision ||
      settleDestination?.ix !== (destination?.ix ?? null) ||
      settleDestination?.iy !== (destination?.iy ?? null) ||
      settleDestination?.iz !== (destination?.iz ?? null) ||
      s.settleSeparating !== separating ||
      s.settleThreat !== s.evasion?.threatId;
  if (changed) {
    s.settleTacticRevision = f.tactics.revision;
    s.settleMovementRevision = f.movement.revision;
    s.settleFormationRevision = f.formationRevision ?? 0;
    s.settleDestination ??= { ix: null, iy: null, iz: null };
    s.settleDestination.ix = destination?.ix ?? null;
    s.settleDestination.iy = destination?.iy ?? null;
    s.settleDestination.iz = destination?.iz ?? null;
    s.settleSeparating = separating;
    s.settleThreat = s.evasion?.threatId;
    s.positionSettled = false;
  }
  const error = s.position.distanceTo(target),
    precision =
      separating ||
      owner === "COMBAT" ||
      leader ||
      f.assembly?.phase === "ASSEMBLE" ||
      !!s.evasion;
  if (s.positionSettled && error > 0.6 && !precision && !movingSlot)
    s.settleOutside = (s.settleOutside || 0) + dt;
  else s.settleOutside = 0;
  if (
    s.positionSettled &&
    (movingSlot ||
      separating ||
      error > 1.2 ||
      (error > 0.6 && (precision || s.settleOutside >= 0.5)))
  )
    s.positionSettled = false;
  else if (
    !s.positionSettled &&
    !movingSlot &&
    !separating &&
    error <= 0.3 &&
    s.velocity.length() <= 0.1
  )
    s.positionSettled = true;
  const track =
    (owner === "BASE" || (owner === "COMBAT" && movingSlot)) &&
    !separating &&
    !leader &&
    !s.positionSettled &&
    (!column || (!f.safetyStop && !f.columnFoldedIds?.has(s.id))) &&
    (movingSlot || (!column && !f.referenceArrived && !f.tacticalAnchor));
  s.displayMoveMode =
    braking || s.positionSettled || recovery?.mode === "HOLD" ? "HOLD" : "MOVE";
  (s.displayMoveTarget ??= vec()).copy(target);
  const mode = braking
      ? "BRAKE"
      : recovery && recovery.mode === "HOLD"
        ? s.velocity.length() > 0.1
          ? "BRAKE"
          : "HOLD"
        : s.positionSettled
          ? "HOLD"
          : track
            ? "TRACK"
            : "STOP",
    targetVelocity = track ? slotVelocity : null;
  const propulsionMode =
    mode === "TRACK" || mode === "STOP"
      ? choosePropulsion(s, target, targetVelocity)
      : null;
  const mandatory =
    separating ||
    !!s.blockedBy ||
    s.baseIntent.mustFace ||
    s.jumpState === "CHARGING";
  const posture =
    mode === "BRAKE"
      ? "SAFETY"
      : mandatory || propulsionMode === "MAIN"
        ? "NAVIGATION"
        : aimTargetValid
          ? "COMBAT"
          : "REFERENCE";
  const aimPermitted = posture === "COMBAT";
  if (aimPermitted && !s.aimPermitted) s.aimPlannedRevision = null;
  s.aimPermitted = aimPermitted;
  return Object.assign((s.motionRequest ??= {}), {
    mode,
    targetVelocity,
    propulsionMode,
    posture,
    faceAllowed:
      s.positionSettled || (error <= 0.8 && s.velocity.length() <= 0.1),
    speedLimit:
      separating || owner === "COMBAT"
        ? s.forwardSpeed
        : Math.min(
            leader ? f.columnSpeed : s.forwardSpeed,
            s.coopSpeedLimit ?? Infinity,
          ),
    compositeLimit: s.forwardSpeed,
    accelerationLimit: leader ? f.motionLimits.acceleration : Infinity,
    brakeLimit: leader ? f.motionLimits.brake : Infinity,
    correctionRadius:
      owner !== "COMBAT" && !separating && f.assembly?.phase !== "ASSEMBLE"
        ? 0.5
        : 0,
  });
}
export function executeMotion({
  s,
  target,
  face,
  aimRotation,
  snapshot,
  dt,
  steerShip,
  motion,
}) {
  motion.face =
    motion.posture === "NAVIGATION" || motion.faceAllowed ? face : null;
  motion.aimRotation =
    motion.posture === "COMBAT" && s.aimValid ? aimRotation : null;
  steerShip(
    s,
    motion.mode === "BRAKE" ? snapshot.get(s.id) : target,
    dt,
    motion,
  );
}
