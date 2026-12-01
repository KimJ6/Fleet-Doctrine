export function createEconomy({ECONOMY_CONFIG,BATTLEFIELD,ShipSpatialIndex,axes,vec,ship,fleet,sizeForSpacing,invalidateRoster,nextFleetDisplayName,nextShipDisplayName,getShipSpec}){
function purchaseShip(state,team,typeId=ECONOMY_CONFIG.typeId,requestId){
  if(typeof requestId!=='string'||!requestId)return {ok:false,reason:'구매 요청이 올바르지 않습니다.'};
  const key=team+':'+requestId;if(state.purchaseResults[key])return state.purchaseResults[key];
  const shipType=typeId===ECONOMY_CONFIG.typeId?'LC01':typeId,spec=getShipSpec?.(shipType),price=spec?.price??(shipType==='LC01'?ECONOMY_CONFIG.price:NaN);let reason='';
  if(state.phase!=='PREPARATION'||state.result)reason='준비 단계에서만 구매할 수 있습니다.';
  else if(!['ALLY','ENEMY'].includes(team)||(!spec&&shipType!=='LC01')||spec?.enabled===false||!Number.isSafeInteger(price)||price<=0)reason='구매 항목이 올바르지 않습니다.';
  else if(!state.assetsAvailable)reason='사용 가능한 함선 모델이 없습니다.';
  else if(!Number.isFinite(state.scores[team])||!Number.isSafeInteger(Math.round(state.scores[team]*100))||state.scores[team]<price)reason='점수가 부족합니다.';
  else if(state.reserves.filter(r=>r.team===team&&(r.status==='OWNED'||r.status==='ASSIGNED')).length+state.fleets.filter(f=>f.team===team).flatMap(f=>f.ships.concat(f.stagedShips??[])).filter(s=>s.alive).length>=ECONOMY_CONFIG.maxOwned)reason='함선 보유 한도에 도달했습니다.';
  const result=reason?{ok:false,reason}:(()=>{const reserve={id:team+'-R'+state.nextShipId++,team,typeId:shipType,status:'OWNED',fleetId:null,reason:''};state.displayShipSerial??={};reserve.displayName=nextShipDisplayName(state.displayShipSerial,team,shipType);state.scores[team]=Math.round((state.scores[team]-price)*100)/100;state.reserves.push(reserve);state.stalledDeployments=0;return {ok:true,shipId:reserve.id};})();
  state.purchaseResults[key]=result;return result;
}
function assignReserve(state,team,shipId,fleetId){
  if(state.phase!=='PREPARATION'||state.result)return {ok:false,reason:'준비 단계에서만 배정할 수 있습니다.'};
  const reserve=state.reserves.find(r=>r.id===shipId&&r.team===team&&(r.status==='OWNED'||r.status==='ASSIGNED'));if(!reserve)return {ok:false,reason:'예비 함선을 찾을 수 없습니다.'};
  const source=state.fleets.find(f=>f.id===reserve.fleetId);if(source?.jump&&!['FAILED','COMPLETE'].includes(source.jump.phase))return {ok:false,reason:'도약이 확정된 함대는 편성을 변경할 수 없습니다.'};
  if(fleetId==='NEW')return {ok:false,reason:'먼저 새 함대를 생성하세요.'};const destination=state.fleets.find(f=>f.id===fleetId);if(destination?.jump&&!['FAILED','COMPLETE'].includes(destination.jump.phase))return {ok:false,reason:'도약이 확정된 함대는 편성을 변경할 수 없습니다.'};
  if(fleetId!==null&&!state.fleets.some(f=>f.id===fleetId&&f.team===team))return {ok:false,reason:'같은 진영의 함대를 선택하세요.'};
  reserve.fleetId=fleetId;reserve.status=fleetId===null?'OWNED':'ASSIGNED';reserve.reason='';state.stalledDeployments=0;return {ok:true};
}
function spawnLocation(state,team,radius,reserved=[]){
  const occupied=state.fleets.flatMap(f=>f.ships).filter(s=>s.alive),index=new ShipSpatialIndex(occupied),z=team==='ALLY'?BATTLEFIELD.max.z-radius-ECONOMY_CONFIG.spawnDepth:BATTLEFIELD.min.z+radius+ECONOMY_CONFIG.spawnDepth;
  for(let ring=0;ring<=10;ring++)for(let x=-ring;x<=ring;x++)for(let y=-ring;y<=ring;y++){
    if(Math.max(Math.abs(x),Math.abs(y))!==ring)continue;const p=vec(x*ECONOMY_CONFIG.spawnSpacing,y*ECONOMY_CONFIG.spawnSpacing,z);
    if(!axes.every(axis=>p[axis]-radius>=BATTLEFIELD.min[axis]&&p[axis]+radius<=BATTLEFIELD.max[axis]))continue;
    if(index.near(p,radius).every(s=>p.distanceToSquared(s.position)>=Math.pow(radius+(s.collisionRadius??ECONOMY_CONFIG.spawnRadius),2))&&reserved.every(s=>p.distanceToSquared(s.position)>=Math.pow(radius+s.radius,2)))return p;
  }return null;
}
// prepareView builds detached visual state and exposes commit/rollback; game state is changed only after success.
function deployReserves(state,prepareView){
  if(state.phase!=='PREPARATION'||state.result)return {ok:false,reason:'준비 단계에서만 투입할 수 있습니다.'};
  let deployed=0,waiting=0;
  const assigned=state.reserves.filter(r=>r.status==='ASSIGNED').concat(state.fleets.flatMap(f=>(f.stagedShips??[]).map(unit=>({id:unit.id,team:f.team,status:'ASSIGNED',fleetId:f.id,typeId:unit.shipType,displayName:unit.displayName,existingShip:unit})))).sort((a,b)=>a.id.localeCompare(b.id)),groups=new Map();
  for(const reserve of assigned){const key=reserve.team+':'+reserve.fleetId;let group=groups.get(key);if(!group)groups.set(key,group=[]);group.push(reserve);}
  for(const group of groups.values()){
    const first=group[0],target=state.fleets.find(f=>f.id===first.fleetId&&f.team===first.team);if(!target){for(const r of group)r.reason='대상 함대를 찾을 수 없습니다.';waiting+=group.length;continue;}
    if(target.jump&&!['FAILED','COMPLETE'].includes(target.jump.phase)){for(const r of group)r.reason='도약이 확정된 함대는 편성을 변경할 수 없습니다.';waiting+=group.length;continue;}
    const isNew=!!target.emptyDraft&&!target.ships.some(s=>s.alive);if(isNew&&group.length<4){for(const r of group)r.reason='최초 투입에는 함선 4척이 필요합니다.';waiting+=group.length;continue;}
    const batches=isNew?[group]:group.map(r=>[r]);
    for(const batch of batches){const reserved=[],prepared=[];let error=null;
      try{for(const reserve of batch){const radius=state.shipSpawnRadii?.get(reserve.typeId)??state.spawnRadius??ECONOMY_CONFIG.spawnRadius,position=spawnLocation(state,reserve.team,radius,reserved);if(!position)throw Error('시작 면에 배치 공간이 없습니다.');const unit=reserve.existingShip??ship(reserve.id,target.id,reserve.typeId||'LC01');unit.displayName=reserve.displayName;if(!reserve.existingShip){unit.position.copy(position);if(reserve.team==='ALLY')unit.rotation.setFromAxisAngle(vec(0,1,0),Math.PI);}const view=reserve.existingShip?{commit(){},rollback(){}}:prepareView(unit);if(!view||typeof view.commit!=='function'||typeof view.rollback!=='function')throw Error('모델을 준비할 수 없습니다.');prepared.push({unit,view,reserve,position});reserved.push({position,radius});}for(const item of prepared)item.view.commit();}
      catch(e){error=e;for(const item of prepared)try{item.view.rollback();}catch{}}
      if(error){for(const reserve of batch)reserve.reason=error.message;waiting+=batch.length;continue;}
      if(!target.ships.some(s=>s.alive)){target.anchor.copy(prepared[0].position);if(!target.movement.movePoint){target.destination.copy(target.anchor);target.destinationIndex=null;}}
      for(const {unit,reserve,position} of prepared){if(reserve.existingShip){unit.position.copy(position);unit.fieldActive=true;target.stagedShips=target.stagedShips.filter(s=>s!==unit);}target.ships.push(unit);reserve.status='ACTIVE';reserve.fleetId=target.id;reserve.reason='';if(reserve.existingShip){const existing=state.reserves.find(r=>r.id===unit.id);if(existing){existing.status='ACTIVE';existing.fleetId=target.id;existing.reason='';}}deployed++;}target.emptyDraft=false;invalidateRoster?.(state,target);target.size.copy(sizeForSpacing(target.ships.length,target.spacingLevels,target.tactics.policy));
    }
  }
  const pending=state.reserves.filter(r=>r.status==='ASSIGNED');
  if(deployed)state.stalledDeployments=0;else if(waiting&&!state.fleets.some(f=>f.ships.some(s=>s.alive))&&pending.length&&pending.every(r=>r.reason==='시작 면에 배치 공간이 없습니다.'))state.stalledDeployments++;else state.stalledDeployments=0;
  return {ok:true,deployed,waiting};
}
return {purchaseShip,assignReserve,deployReserves};
}
