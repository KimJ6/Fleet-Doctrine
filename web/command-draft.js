// Apply only changed player orders so existing patrol progress is not reset.
export function applyFleetDraft(state,fleet,draft,{worldToNearestGrid,setDestination,setMovementPolicy,setPatrolRoute,setCombatPolicy,setDefenseAnchor,declareHyperspace}){
  if(state.phase!=='PREPARATION'||fleet.id!==draft.fleetId)throw Error('편집할 함대가 변경되었습니다.');
  if(draft.jump){if(!draft.target)throw Error('도약 목적지를 지정하세요.');declareHyperspace(state,fleet,draft.target,draft.tactic);return;}
  const changed=JSON.stringify(draft.target)!==draft.originalTarget||draft.roundTrip!==draft.originalRoundTrip;
  if(changed){
    if(!draft.target)setDestination(fleet,null);
    else if(!draft.roundTrip){setDestination(fleet,draft.target);setMovementPolicy(fleet,'MOVE');}
    else{const origin=worldToNearestGrid(fleet.anchor);if(JSON.stringify(origin)===JSON.stringify(draft.target))throw Error('현재 위치와 다른 목표를 선택하세요.');setPatrolRoute(fleet,[draft.target,origin]);setMovementPolicy(fleet,'PATROL');}
  }
  if(draft.tactic!==fleet.tactics.policy)setCombatPolicy(fleet,draft.tactic);
  if(JSON.stringify(draft.defense)!==draft.originalDefense)setDefenseAnchor(fleet,draft.defense);
}
