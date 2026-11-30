// The simulation owns positions; these helpers select bounded requests only.
export function planCombatMoves(state,ships,index,snapshot,{battlefield,spacing,segmentSphere}){
  if(!ships.length)return;
  let budget=4,visited=0,cursor=state.combatPlanCursor??0;
  while(visited<ships.length&&budget>0){
    const ship=ships[cursor%ships.length];cursor=(cursor+1)%ships.length;visited++;
    const fleet=state.roster.fleetById.get(ship.fleetId),target=state.roster.liveShipById.get(ship.combatMove?.targetId??ship.aimRecoveryTarget??ship.aimTargetId);
    const intent=ship.baseIntent;if(!fleet||!intent||!target||state.roster.teamByFleet.get(target.fleetId)===fleet.team||!target.alive){ship.combatMove=null;continue;}
    if(ship.combatMove&&!ship.weapons?.some(w=>ship.position.distanceToSquared(target.position)<=(w.range??0)**2)){ship.combatMove=null;ship.nextCombatMoveAt=state.time+3;}
    if(ship.combatMove&&(ship.combatMove.targetId!==target.id||ship.combatMove.revision!==fleet.movement.revision||ship.combatMove.tacticRevision!==fleet.tactics.revision)){ship.combatMove=null;}
    if(ship.combatMove&&(intent.mustProgress||intent.mustAssemble||state.time-ship.combatMove.started>60)){ship.combatMove=null;continue;}if(ship.combatMove&&!intent.pathAuthority)ship.combatMove.goal.copy(intent.reference).add(ship.combatMove.offset);
    if(ship.combatMove||ship.combatAvailable||ship.activeRayCount>0||!ship.aimRecoveryActive||(ship.aimRecoveryStage??0)<2||intent.mustProgress||intent.mustAssemble||ship.yieldState||ship.recoveryCommand||ship.evasion||intent.safety||state.time<(ship.nextCombatMoveAt??0))continue;
    if(!ship.weapons?.some(w=>ship.position.distanceToSquared(target.position)<=(w.range??0)**2))continue;
    budget--;ship.nextCombatMoveAt=state.time+1;
    const reference=intent.reference.clone(),toward=target.position.clone().sub(reference),side=toward.clone().setY(0);if(side.lengthSq()<1e-8)side.set(0,0,1);side.set(-side.z,0,side.x).normalize();
    const distance=spacing*.5,sign=Math.sign(toward.y)||1,up=reference.clone().set(0,sign,0),away=toward.clone().setY(0).negate().normalize(),directions=[up,side,side.clone().negate(),away];
    const nearby=index.near(reference,distance*2+(ship.collisionRadius??1.1)+3),inverse=ship.rotation.clone().invert();
    const aimScore=origin=>{const local=target.position.clone().sub(origin);if(local.lengthSq()<1e-9)return -1;local.normalize().applyQuaternion(inverse);let best=-1;for(const weapon of ship.weapons??[]){const samples=weapon.aimSamples;if(!samples)continue;for(let i=0;i<samples.length;i+=3)best=Math.max(best,samples[i]*local.x+samples[i+1]*local.y+samples[i+2]*local.z);}return best;},currentScore=aimScore(ship.position);
    let selected=false;for(let j=0;j<directions.length;j++){const candidate=(j+(ship.combatAttempt??0))%directions.length,direction=directions[candidate],goal=reference.clone().addScaledVector(direction,distance);const radius=ship.collisionRadius??1.1;if(['x','y','z'].some(a=>goal[a]-radius<battlefield.min[a]||goal[a]+radius>battlefield.max[a]))continue;const remaining=target.position.clone().sub(goal),angle=Math.abs(toward.y)/Math.max(.1,Math.hypot(toward.x,toward.z)),nextAngle=Math.abs(remaining.y)/Math.max(.1,Math.hypot(remaining.x,remaining.z));if(ship.combatStatus!=='LINE_BLOCKED'&&nextAngle>=angle-.001&&aimScore(goal)<=currentScore+.001)continue;
      let clear=true;for(const other of nearby){if(other===ship||!other.alive)continue;const pos=snapshot.get(other.id);if(!pos)continue;const required=radius+(other.collisionRadius??1.1)+.1;if(goal.distanceToSquared(pos)<required*required||segmentSphere(ship.position,goal,pos,required)!==null){clear=false;break;}}
      if(!clear)continue;ship.combatMove={targetId:target.id,goal,reference,offset:goal.clone().sub(reference),activeTime:0,revision:fleet.movement.revision,tacticRevision:fleet.tactics.revision,candidate,started:state.time,best:ship.position.distanceTo(goal),stalled:0};selected=true;break;
    }
    if(!selected){ship.nextCombatMoveAt=state.time+3;ship.combatStatus='UNREACHABLE';}
  }
  state.combatPlanCursor=cursor;
}

export function selectMoveTarget(fleet,ship,point,snapshot){
  const target=point.clone(),recovery=ship.recoveryCommand,forcedStop=!!ship.baseIntent?.safety;
  let owner='BASE';
  if(forcedStop)owner='SAFETY';
  else if(recovery){owner='RECOVERY';target.copy(recovery.target);}
  else if(ship.yieldState){owner='YIELD';target.copy(ship.yieldState.phase==='MOVE'?ship.yieldState.target:ship.yieldState.hold);}
  else if(ship.evasion&&!ship.baseIntent?.mustAssemble){owner='EVADE';target.add(ship.evasion.offset);}
  else if(ship.baseIntent?.pathReturning){owner='RETURN';target.copy(fleet.columnPath.returnPoint);}
  else if(ship.baseIntent?.pathFolded)target.copy(snapshot.get(ship.id));
  else if(ship.combatMove&&!ship.baseIntent?.mustProgress&&!ship.baseIntent?.mustAssemble){owner='COMBAT';target.copy(ship.combatMove.goal);}
  const separating=owner==='RECOVERY'||owner==='YIELD'||owner==='EVADE';
  if(ship.motionOwner!==owner){ship.positionSettled=false;ship.settleOutside=0;ship.motionOwner=owner;}
  ship.motionOwner=owner;return {target,recovery:owner==='RECOVERY'?recovery:null,separating,owner};
}

// Resolve the final movement mode and invoke the single existing integrator.
export function resolveMotion({f,s,i,slotVelocities,target,recovery,separating,owner,snapshot,dt,vec,choosePropulsion,aimTargetValid}){
    const slotVelocity=slotVelocities[i],column=f.tactics.policy==='COLUMN',leader=column&&s.id===f.columnLeaderId,braking=s.baseIntent.safety,movingSlot=slotVelocity.length()>.1,destination=f.destinationIndex,changed=s.settleTacticRevision!==f.tactics.revision||s.settleMovementRevision!==f.movement.revision||s.settleDestX!==(destination?.ix??null)||s.settleDestY!==(destination?.iy??null)||s.settleDestZ!==(destination?.iz??null)||s.settleSeparating!==separating||s.settleThreat!==s.evasion?.threatId;if(changed){s.settleTacticRevision=f.tactics.revision;s.settleMovementRevision=f.movement.revision;s.settleDestX=destination?.ix??null;s.settleDestY=destination?.iy??null;s.settleDestZ=destination?.iz??null;s.settleSeparating=separating;s.settleThreat=s.evasion?.threatId;s.positionSettled=false;}const error=s.position.distanceTo(target),precision=separating||owner==='COMBAT'||leader||f.assembly?.phase==='ASSEMBLE'||!!s.evasion;if(s.positionSettled&&error>.6&&!precision&&!movingSlot)s.settleOutside=(s.settleOutside||0)+dt;else s.settleOutside=0;if(s.positionSettled&&(movingSlot||separating||error>1.2||error>.6&&(precision||s.settleOutside>=.5)))s.positionSettled=false;else if(!s.positionSettled&&!movingSlot&&!separating&&error<=.3&&s.velocity.length()<=.1)s.positionSettled=true;const track=(owner==='BASE'||owner==='COMBAT'&&movingSlot)&&!separating&&!leader&&!s.positionSettled&&(!column||!f.safetyStop&&!f.columnFoldedIds?.has(s.id))&&(movingSlot||!column&&!f.referenceArrived&&!f.tacticalAnchor);s.displayMoveMode=braking||s.positionSettled||recovery?.mode==='HOLD'?'HOLD':'MOVE';(s.displayMoveTarget??=vec()).copy(target);
    const mode=braking?'BRAKE':recovery&&recovery.mode==='HOLD'?(s.velocity.length()>.1?'BRAKE':'HOLD'):s.positionSettled?'HOLD':track?'TRACK':'STOP',targetVelocity=track?slotVelocity:null;
    const propulsionMode=mode==='TRACK'||mode==='STOP'?choosePropulsion(s,target,targetVelocity):null;
    const mandatory=separating||!!s.blockedBy||s.baseIntent.mustFace;
    const posture=mode==='BRAKE'?'SAFETY':mandatory||propulsionMode==='MAIN'?'NAVIGATION':aimTargetValid?'COMBAT':'REFERENCE';
    s.aimPermitted=posture==='COMBAT';
    return {mode,targetVelocity,propulsionMode,posture,faceAllowed:s.positionSettled||error<=.8&&s.velocity.length()<=.1,speedLimit:separating||owner==='COMBAT'?s.forwardSpeed:Math.min(leader?f.columnSpeed:s.forwardSpeed,s.coopSpeedLimit??Infinity),compositeLimit:s.forwardSpeed,accelerationLimit:leader?f.motionLimits.acceleration:Infinity,brakeLimit:leader?f.motionLimits.brake:Infinity,correctionRadius:owner!=='COMBAT'&&!separating&&f.assembly?.phase!=='ASSEMBLE'?.5:0};
}
export function executeMotion({s,target,face,aimRotation,snapshot,dt,steerShip,motion}){
    steerShip(s,motion.mode==='BRAKE'?snapshot.get(s.id):target,dt,{...motion,face:motion.posture==='NAVIGATION'||motion.faceAllowed?face:null,aimRotation:motion.posture==='COMBAT'&&s.aimValid?aimRotation:null});
}
