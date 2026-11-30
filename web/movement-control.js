// Resolve tactical, cooperative and formation targets before navigation integrates motion.
export function selectMoveTarget(fleet,ship,point,snapshot){
  const target=point.clone();
  if(ship.evasion&&fleet.tactics.policy!=='COLUMN'&&fleet.assembly?.phase!=='ASSEMBLE'&&!ship.yieldState)target.add(ship.evasion.offset);
  const recovery=ship.recoveryCommand,forcedStop=fleet.tactics.policy==='COLUMN'&&fleet.safetyStop,separating=(!!ship.yieldState||!!recovery)&&!forcedStop;
  if(separating)target.copy(recovery?recovery.target:ship.yieldState.phase==='MOVE'?ship.yieldState.target:ship.yieldState.hold);
  else if(fleet.tactics.policy==='COLUMN'&&ship.id===fleet.columnLeaderId&&fleet.columnPath?.returning)target.copy(fleet.columnPath.returnPoint);
  else if(fleet.tactics.policy==='COLUMN'&&fleet.columnFoldedIds?.has(ship.id))target.copy(snapshot.get(ship.id));
  return {target,recovery,separating};
}
