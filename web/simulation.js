import {createTactics} from './tactics.js?v=runtime-20261201b';
import {createMovementCollision} from './movement-collision.js?v=runtime-20261201b';
import {createCooperation} from './cooperation.js?v=runtime-20261201b';
import { createCombatResolution } from './combat-resolution.js?v=runtime-20261201b';
import { createFormation } from './formation.js?v=runtime-20261201b';
import { selectMoveTarget } from './movement-control.js?v=runtime-20261201b';
import { createNavigation } from './navigation.js?v=runtime-20261201b';
export { captureMuzzleChain, muzzlePoseFromData, buildWeaponAimSamples } from './muzzle-pose.js?v=runtime-20261201b';
import { getRoster, rebuildRoster, invalidateRoster, invalidateAliveChange, nextFleetDisplayName, nextShipDisplayName } from './roster.js?v=runtime-20261201b';
export { invalidateRoster, invalidateAliveChange };
import * as THREE from 'three';
import { ShipSpatialIndex } from './spatial-index.js?v=runtime-20261201b';
export { ShipSpatialIndex };
import { segmentSphere, findFirstContact, findFirstCompoundContact } from './hit-resolution.js?v=compound-20261129b';
export { segmentSphere };
import { ZONES, SCORE_CONFIG, zoneCounts, scoreZones } from './scoring.js?v=refactor-20261127c';
export { ZONES, SCORE_CONFIG, zoneCounts, scoreZones };
import { createEconomy } from './economy.js?v=runtime-20261201b';

// Prototype values: finite symmetric battlefield, command grid, and movement tuning.
export const CONFIG = Object.freeze({ dt: 1/60, duration: 30, maxFrame: 0.25, maxSteps: 12, spacing: 4, weaponRange: 45, arrivalDistance: 0.04, arrivalSpeed: 0.1, shipSpeed: 5, acceleration: 4, turnRate: 1.4 });
export const COMMAND_GRID = Object.freeze({ origin: Object.freeze({x:0,y:0,z:0}), spacing: 2 });
export const BATTLEFIELD = Object.freeze({ min: Object.freeze({x:-60,y:-60,z:-60}), max: Object.freeze({x:60,y:60,z:60}) });
const vec=(x=0,y=0,z=0)=>new THREE.Vector3(x,y,z);
const axes=['x','y','z'];
export function gridToWorld(point, grid=COMMAND_GRID){
  if(!grid || !Number.isFinite(grid.spacing) || grid.spacing<=0 || !axes.every(a=>Number.isFinite(grid.origin[a])))throw new Error('격자 설정이 올바르지 않습니다.');
  if(!point || !['ix','iy','iz'].every(k=>Number.isSafeInteger(point[k])))throw new Error('격자 좌표는 안전한 정수여야 합니다.');
  const p=vec(grid.origin.x+point.ix*grid.spacing,grid.origin.y+point.iy*grid.spacing,grid.origin.z+point.iz*grid.spacing);
  if(!p.toArray().every(Number.isFinite))throw new Error('월드 좌표가 유효하지 않습니다.');return p;
}
export function worldToNearestGrid(position,grid=COMMAND_GRID){
  if(!position || !axes.every(a=>Number.isFinite(position[a])) || !grid || !Number.isFinite(grid.spacing) || grid.spacing<=0 || !axes.every(a=>Number.isFinite(grid.origin[a])))throw new Error('좌표 또는 격자 설정이 유효하지 않습니다.');
  const round=value=>Math.sign(value)*Math.floor(Math.abs(value)+0.5);
  const point={ix:round((position.x-grid.origin.x)/grid.spacing),iy:round((position.y-grid.origin.y)/grid.spacing),iz:round((position.z-grid.origin.z)/grid.spacing)};
  gridToWorld(point,grid);return point;
}
export function insideBattlefield(p,bounds=BATTLEFIELD){return !!p && axes.every(a=>Number.isFinite(p[a]) && Number.isFinite(bounds.min[a]) && Number.isFinite(bounds.max[a]) && bounds.min[a]<=bounds.max[a] && p[a]>=bounds.min[a] && p[a]<=bounds.max[a]);}
export const PATROL_MAX_POINTS=32;
export const ENCOUNTER_CONFIG=Object.freeze({enter:38,exit:48,grace:2,minRange:24,maxRange:24,scanTicks:12});
function resetEncounter(f,{reason='',retryAt=0}={}){
  const e=f.encounter;Object.assign(e,{active:false,enemyId:null,policy:null,revision:f.tactics.revision,anchorRevision:f.tactics.anchorRevision,outside:0,defensePoint:null,defenseSource:null,defenseRotation:null,arrived:false,mode:'HOLD',target:null,face:null,breakthrough:null,lineEngaged:false,lineOffsets:null,contactLost:false,threatEntered:false,defenseBestError:Infinity,defenseBestHeadingError:Infinity,defenseStallTime:0,defenseReadyTime:0,defenseRosterKey:null,reason,retryAt});
  f.safetyStop=false;f.pathBlockId=null;
}
function resetColumnRoute(f){f.columnGoal=null;f.columnGoalKey=null;f.columnMode=null;f.patrolLoop=null;}
export function setCombatPolicy(f,policy){
  if(!['COLUMN','LINE','POINT_DEFENSE','BREAKTHROUGH'].includes(policy))throw Error('교전 대응이 올바르지 않습니다.');
  if(f.tactics.policy!==policy){f.tactics.policy=policy;f.tactics.revision++;f.columnLeaderType=null;f.assembly=null;f.size.copy(sizeForSpacing(f.ships.length,f.spacingLevels,policy));resetEncounter(f);resetColumnRoute(f);f.columnPath=null;}
}
export function setDefenseAnchor(f,point){if(point!==null)validPoint(point);const next=point?copyPoint(point):null;if(JSON.stringify(f.tactics.defenseAnchor)!==JSON.stringify(next)){f.tactics.defenseAnchor=next;f.tactics.anchorRevision++;}}
const copyPoint=p=>({ix:p.ix,iy:p.iy,iz:p.iz});
const pointKey=p=>p.ix+','+p.iy+','+p.iz;
function validPoint(point){const world=gridToWorld(point);if(!insideBattlefield(world))throw new Error('전장 경계 밖의 목표는 지정할 수 없습니다.');return world;}
function refreshMovementTarget(f){const order=f.movement,point=order.policy==='PATROL'?order.patrolPoints[order.activeIndex]:order.movePoint;if(!point){f.destinationIndex=null;f.destination.copy(f.anchor);return;}f.destinationIndex=copyPoint(point);f.destination.copy(validPoint(point));}
export function setDestination(f,point){if(point===null){f.movement.movePoint=null;f.movement.policy='MOVE';f.movement.revision++;f.destinationIndex=null;f.destination.copy(f.anchor);f.arrived=false;resetColumnRoute(f);return;}validPoint(point);f.movement.movePoint=copyPoint(point);if(f.movement.policy==='MOVE'){refreshMovementTarget(f);f.arrived=false;resetColumnRoute(f);}}
export function setMovementPolicy(f,policy){if(!['MOVE','PATROL'].includes(policy))throw Error('이동 명령이 올바르지 않습니다.');if(policy==='PATROL'&&new Set(f.movement.patrolPoints.map(pointKey)).size<2)throw Error('서로 다른 경유점 두 개 이상이 필요합니다.');if(f.movement.policy===policy)return;f.movement.policy=policy;refreshMovementTarget(f);f.arrived=false;resetColumnRoute(f);}
export function setPatrolRoute(f,points){if(!Array.isArray(points)||points.length<2||points.length>PATROL_MAX_POINTS)throw Error('경유점은 2개 이상 32개 이하이어야 합니다.');const copy=points.map(p=>{validPoint(p);return copyPoint(p)});if(new Set(copy.map(pointKey)).size<2)throw Error('서로 다른 경유점 두 개 이상이 필요합니다.');const order=f.movement;if(JSON.stringify(order.patrolPoints)===JSON.stringify(copy))return false;order.patrolPoints=copy;order.revision++;order.activeIndex=0;if(order.policy==='PATROL'){refreshMovementTarget(f);f.arrived=false;resetColumnRoute(f);}return true;}
function advancePatrol(f){const order=f.movement;if(order.policy!=='PATROL'||f.tactics.policy==='COLUMN'&&order.patrolPoints.length===2)return;const points=order.patrolPoints;if(points.length<2)return;const tolerance=f.tactics.policy==='COLUMN'?.8:CONFIG.arrivalDistance;let checked=0;while(checked<points.length&&(f.anchor.distanceTo(f.destination)<=tolerance||(f.previousAnchor&&new THREE.Line3(f.previousAnchor,f.anchor).closestPointToPoint(f.destination,true,vec()).distanceTo(f.destination)<=tolerance))){order.activeIndex=(order.activeIndex+1)%points.length;refreshMovementTarget(f);checked++;}if(checked){f.arrived=false;resetColumnRoute(f);}}
// Two-point column patrol is an internal, fixed four-corner circuit.
function columnPatrolLoop(f,leader,layout){
  if(f.movement.policy!=='PATROL'||f.movement.patrolPoints.length!==2){f.patrolLoop=null;return null;}
  const cached=f.patrolLoop;if(cached&&cached.movementRevision===f.movement.revision&&cached.layoutKey===layout.key&&cached.scale===layout.scale&&cached.maxRank===layout.maxRank&&cached.leaderId===leader.id)return cached;
  const key={movementRevision:f.movement.revision,layoutKey:layout.key,scale:layout.scale,maxRank:layout.maxRank,leaderId:leader.id};
  const A=gridToWorld(f.movement.patrolPoints[0]),B=gridToWorld(f.movement.patrolPoints[1]),axis=B.clone().sub(A),length=axis.length();if(length<1e-8)return null;axis.normalize();const offset=layout.byId.get(leader.id),radius=Math.max(...f.ships.filter(s=>s.alive).map(s=>s.collisionRadius??1.1)),half=Math.max(...layout.cells.map(c=>Math.hypot((c.x-offset.x)*layout.scale,(c.y-offset.y)*layout.scale)))+radius,margin=COOPERATION.clearance,gap=SPACING_LEVELS[f.spacingLevels.z]*layout.scale,width=Math.max(2*half+margin,(layout.maxRank*gap+gap)/2-length+margin),base=vec(0,1,0).cross(axis);if(base.lengthSq()<1e-8)base.set(1,0,0).cross(axis);base.normalize();
  let chosen=null;for(const normal of [base,axis.clone().cross(base).normalize()]){const points=[A.clone().addScaledVector(normal,width/2),B.clone().addScaledVector(normal,width/2),B.clone().addScaledVector(normal,-width/2),A.clone().addScaledVector(normal,-width/2)],shift=vec();let valid=true;for(const k of axes){const low=Math.min(...points.map(p=>p[k])),high=Math.max(...points.map(p=>p[k])),min=BATTLEFIELD.min[k]+half,max=BATTLEFIELD.max[k]-half;if(high-low>max-min){valid=false;break;}shift[k]=low<min?min-low:high>max?max-high:0;}if(valid){points.forEach(p=>p.add(shift));chosen=points;break;}}
  if(!chosen){f.patrolLoop={...key,valid:false,reason:'전장 경계 안에 순찰 경로를 배치할 공간이 없습니다.'};f.encounter.reason=f.patrolLoop.reason;return f.patrolLoop;}
  const heading=vec(0,0,1).applyQuaternion(leader.rotation),candidates=[];for(const direction of [1,-1])for(let i=0;i<4;i++){const previous=chosen[(i-direction+4)%4],tangent=chosen[i].clone().sub(previous).normalize(),to=chosen[i].clone().sub(leader.position),penalty=Math.max(0,-heading.dot(tangent))*width;candidates.push({i,direction,cost:to.length()+penalty});}candidates.sort((a,b)=>a.cost-b.cost||b.direction-a.direction||a.i-b.i);f.slotVelocityHistory=null;f.patrolLoop={...key,valid:true,points:chosen,index:candidates[0].i,direction:candidates[0].direction,previous:leader.position.clone()};return f.patrolLoop;
}
function advanceColumnLoop(f,leader,loop){if(!loop?.valid||f.safetyStop||leader.yieldState||f.columnPath?.returning)return;const target=loop.points[loop.index],next=loop.points[(loop.index+loop.direction+4)%4],previous=loop.points[(loop.index-loop.direction+4)%4],tolerance=Math.min(1,previous.distanceTo(target)/4,target.distanceTo(next)/4),swept=new THREE.Line3(loop.previous,leader.position).closestPointToPoint(target,true,vec()).distanceTo(target);if(leader.position.distanceTo(target)<=tolerance||swept<=tolerance){loop.index=(loop.index+loop.direction+4)%4;f.columnGoal=null;f.slotVelocityHistory=null;}loop.previous.copy(leader.position);}


let balanceConfig=null;
export function configureBalance(balance){balanceConfig=balance;Object.assign(SCORE_CONFIG,{tickCount:balance.rules.score_interval_sec/CONFIG.dt,base:balance.rules.score_base,cap:balance.rules.score_advantage_cap,victory:balance.rules.victory_score});Object.assign(ECONOMY_CONFIG,{price:balance.ship.price});for(const z of ZONES)z.multiplier=z.id.startsWith('Z4')||z.id==='Z5'||z.id==='Z6'?balance.rules.center_zone_multiplier:balance.rules.side_zone_multiplier;}
export const ship=(id,fleetId,shipType='LC01')=>{const spec=balanceConfig?.shipSpecs?.get(shipType)??(shipType==='LC01'?balanceConfig?.ship:null);if(balanceConfig&&!spec)throw Error('함선 기동 설정을 찾을 수 없습니다: '+shipType);return {id,fleetId,shipType,position:vec(),velocity:vec(),rotation:new THREE.Quaternion(),hp:spec?.max_hp??1000,maxHp:spec?.max_hp??1000,shield:spec?.max_shield??0,maxShield:spec?.max_shield??0,forwardSpeed:spec?.forward_speed??CONFIG.shipSpeed,maneuver:spec?.maneuver??null,propulsionForward:0,propulsionVertical:0,yawVelocity:0,pitchVelocity:0,rollVelocity:0,alive:true,weapons:[]};};
function fleet(id,team,anchor,destination,count){
  const ships=Array.from({length:count},(_,i)=>ship(`${id}-${i+1}`,id));
  const f={id,team,formationRevision:0,rosterRevision:0,anchor:anchor.clone(),velocity:vec(),rotation:new THREE.Quaternion(),destination:vec(),destinationIndex:null,movement:{policy:'MOVE',movePoint:null,patrolPoints:[],revision:0,activeIndex:0},tactics:{policy:'COLUMN',revision:0,defenseAnchor:null,anchorRevision:0},encounter:{active:false,enemyId:null,policy:null,revision:0,anchorRevision:0,outside:0,defensePoint:null,defenseSource:null,arrived:false,mode:'HOLD'},size:vec(8,8,8),spacingLevels:{x:'normal',y:'normal',z:'normal'},ships,arrived:false,lastHorizontal:vec(0,0,1),posture:'MOVING',pathBlockId:null};
  f.size.copy(sizeForSpacing(count,f.spacingLevels,'COLUMN'));setDestination(f,worldToNearestGrid(destination));return f;
}
const {dimensions,grid,SPACING_LEVELS,FORMATION_CONFIG,effectiveSpacing,columnDimensions,columnLayout,columnLeader,sizeForSpacing,validateSize,rawSlotsInOrder,assignSlots,rawSlots,chooseDefenseRotation,updateColumnPath,sampleColumnPath,columnPathSlots,slots,formationSlotVelocities,constrainedColumnSlots}=createFormation({CONFIG,BATTLEFIELD,axes,vec,pointKey,resetColumnRoute,insideBattlefield});
export {dimensions,grid,SPACING_LEVELS,FORMATION_CONFIG,effectiveSpacing,columnDimensions,sizeForSpacing,validateSize,slots,formationSlotVelocities};
const {NAVIGATION_CONFIG,navigateShip,integrateManeuver,steerShip,cloneManeuverState,predictManeuver}=createNavigation({CONFIG,BATTLEFIELD,axes,vec,facing});
export {NAVIGATION_CONFIG,navigateShip,integrateManeuver,steerShip,cloneManeuverState,predictManeuver};
const approach=(a,b,step)=>a+THREE.MathUtils.clamp(b-a,-step,step);
export function initialState(){
  const fleets=[fleet('A','ALLY',vec(-8,0,46),vec(-8,0,0),4),fleet('B','ALLY',vec(8,0,46),vec(8,0,0),4),fleet('E','ENEMY',vec(-8,0,-46),vec(-8,0,0),4),fleet('F','ENEMY',vec(8,0,-46),vec(8,0,0),4)];
  const names={ALLY:0,ENEMY:0},shipNames={};for(const f of fleets){f.displayName=nextFleetDisplayName(names,f.team);for(const unit of f.ships)unit.displayName=nextShipDisplayName(shipNames,f.team,unit.shipType);}
  for(const f of fleets){const forward=vec(0,0,f.team==='ALLY'?-1:1);f.rotation.copy(facing(forward,vec(0,1,0)));f.lastHorizontal.copy(vec(forward.x,0,forward.z).normalize());const points=slots(f);f.ships.forEach((s,i)=>{s.position.copy(points[i]);s.rotation.copy(f.rotation);});if(f.team==='ALLY')setDestination(f,null);}return {phase:'PREPARATION',time:0,remaining:CONFIG.duration,fleets,shotEffects:[],fxRequests:[],attackEvents:[],nextAttackId:1,combatStats:{},scores:{ALLY:0,ENEMY:0},scoreTicks:0,result:null,combat:null,reserves:[],purchaseResults:{},nextShipId:1,nextFleetId:1,displayFleetSerial:names,displayShipSerial:shipNames,preparationId:0,aiPrepared:-1,assetsAvailable:true,stalledDeployments:0};
}
// User-created empty fleets are drafts until a ship or reserve is assigned.
export function createEmptyFleet(state,sourceId){
  if(state.phase!=='PREPARATION'||state.result)return {ok:false,reason:'준비 단계에서만 함대를 추가할 수 있습니다.'};
  const source=state.fleets.find(f=>f.id===sourceId&&f.team==='ALLY');if(!source)return {ok:false,reason:'선택한 함대를 찾을 수 없습니다.'};
  if(state.fleets.some(f=>f.team==='ALLY'&&f.emptyDraft&&f.ships.length===0))return {ok:false,reason:'먼저 빈 함대에 함선을 배치하세요.'};
  let id;do{id='ALLY-F'+state.nextFleetId++;}while(state.fleets.some(f=>f.id===id));
  const created=fleet(id,'ALLY',source.anchor,source.anchor,0);state.displayFleetSerial??={ALLY:state.fleets.filter(f=>f.team==='ALLY').length,ENEMY:state.fleets.filter(f=>f.team==='ENEMY').length};created.displayName=nextFleetDisplayName(state.displayFleetSerial,'ALLY');setDestination(created,null);created.emptyDraft=true;created.rotation.copy(source.rotation);created.lastHorizontal.copy(source.lastHorizontal);created.spacingLevels={...source.spacingLevels};created.size.copy(sizeForSpacing(0,created.spacingLevels));state.fleets.push(created);invalidateRoster(state,created);return {ok:true,fleet:created};
}
// Phase 3 prototype: values are tuning settings, not final game balance.
export const ECONOMY_CONFIG={typeId:'light-cruiser-01',price:30,maxOwned:32,spawnSpacing:4,spawnDepth:4,spawnRadius:1.1};
const {purchaseShip,assignReserve,deployReserves}=createEconomy({ECONOMY_CONFIG,BATTLEFIELD,ShipSpatialIndex,axes,vec,ship,fleet,sizeForSpacing,invalidateRoster,nextFleetDisplayName,nextShipDisplayName,getShipSpec:type=>balanceConfig?.shipSpecs?.get(type)});
export {purchaseShip,assignReserve,deployReserves};
export function prepareEnemyAI(state){
  if(state.phase!=='PREPARATION'||state.aiPrepared===state.preparationId)return;state.aiPrepared=state.preparationId;
  const enemyFleets=state.fleets.filter(f=>f.team==='ENEMY'&&f.ships.some(s=>s.alive)),fleet=enemyFleets[0];for(const current of enemyFleets){const ranked=ZONES.map(z=>{const c=zoneCounts(state,z),center=z.min.clone().add(z.max).multiplyScalar(.5);return {z,center,score:z.multiplier*3+(c.ALLY-c.ENEMY)-current.anchor.distanceTo(center)*.05};}).sort((a,b)=>b.score-a.score||a.z.id.localeCompare(b.z.id));if(ranked.length)setDestination(current,worldToNearestGrid(ranked[0].center));}
  const pending=state.reserves.filter(r=>r.team==='ENEMY'&&(r.status==='OWNED'||r.status==='ASSIGNED'));
  if(!pending.length&&state.scores.ENEMY>=ECONOMY_CONFIG.price&&state.scores.ENEMY+ECONOMY_CONFIG.price<SCORE_CONFIG.victory){const p=purchaseShip(state,'ENEMY',ECONOMY_CONFIG.typeId,'ai-'+state.preparationId);if(p.ok)assignReserve(state,'ENEMY',p.shipId,fleet?.id??'NEW');}
}
export function checkRecovery(state){
  if(state.result)return;if(state.stalledDeployments>=3){state.result='DRAW';state.phase='RESULT';return;}const can=team=>state.fleets.some(f=>f.team===team&&f.ships.some(s=>s.alive))||state.reserves.some(r=>r.team===team&&(r.status==='OWNED'||r.status==='ASSIGNED'))||state.scores[team]>=ECONOMY_CONFIG.price;
  const ally=can('ALLY'),enemy=can('ENEMY');if(!ally||!enemy){state.result=!ally&&!enemy?'DRAW':ally?'ALLY':'ENEMY';state.phase='RESULT';}
}
function facing(forward,up){const right=up.clone().cross(forward).normalize();return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(right,forward.clone().cross(right).normalize(),forward));}
function updateOrientation(f,direction,dt){
  if(direction.lengthSq()<1e-10)return;const forward=direction.clone().normalize(),flat=vec(forward.x,0,forward.z);
  if(flat.lengthSq()>1e-8)f.lastHorizontal.copy(flat.normalize());
  let up=vec(0,1,0).applyQuaternion(f.rotation);up.addScaledVector(forward,-up.dot(forward));
  if(up.lengthSq()<1e-8){up=f.lastHorizontal.clone();up.addScaledVector(forward,-up.dot(forward));if(up.lengthSq()<1e-8){up=vec(1,0,0);up.addScaledVector(forward,-up.dot(forward));}}
  f.rotation.rotateTowards(facing(forward,up.normalize()),CONFIG.turnRate*dt);
}
export function fleetManeuverLimits(f){
  const revision=f.rosterRevision??0;if(f.maneuverLimitsRevision===revision)return f.cachedManeuverLimits;
  let cruise=Infinity,verticalCruise=Infinity,acceleration=Infinity,verticalAcceleration=Infinity,brake=Infinity,count=0;
  for(const ship of f.ships){if(!ship.alive)continue;count++;const c=ship.maneuver;cruise=Math.min(cruise,ship.forwardSpeed);verticalCruise=Math.min(verticalCruise,c.max_vertical_speed);acceleration=Math.min(acceleration,c.forward_acceleration);verticalAcceleration=Math.min(verticalAcceleration,c.vertical_acceleration);brake=Math.min(brake,c.normal_brake_deceleration??c.brake_deceleration);}
  f.maneuverLimitsRevision=revision;return f.cachedManeuverLimits=count?{cruise:.8*cruise,verticalCruise:.8*verticalCruise,acceleration:.8*acceleration,verticalAcceleration:.8*verticalAcceleration,brake}:null;
}
function directionalCruise(f,direction){
  const h=Math.hypot(direction.x,direction.z),y=direction.y;if(h<.01)return f.motionLimits.verticalCruise;let limit=Infinity;
  for(const ship of f.ships){if(!ship.alive)continue;const theta=THREE.MathUtils.clamp(Math.atan2(y,h),-THREE.MathUtils.degToRad(ship.maneuver.max_pitch_angle),THREE.MathUtils.degToRad(ship.maneuver.max_pitch_angle)),forwardFactor=h/Math.cos(theta),verticalFactor=Math.abs(y-h*Math.tan(theta));let allowed=Math.min(ship.forwardSpeed,ship.forwardSpeed/forwardFactor);if(verticalFactor>1e-8)allowed=Math.min(allowed,ship.maneuver.max_vertical_speed/verticalFactor);limit=Math.min(limit,allowed);}
  return .8*limit;
}
function moveAnchor(f,dt){
  const alive=f.ships.filter(s=>s.alive),limits=fleetManeuverLimits(f);f.motionLimits=limits;if(!limits){f.velocity.set(0,0,0);f.referenceArrived=false;return;}
  const e=f.encounter,active=e.active;if(!active)advancePatrol(f);f.previousAnchor=f.anchor.clone();
  const lag=f.motionSlotError??0,gap=SPACING_LEVELS[f.spacingLevels.z]*(f.tactics.policy==='COLUMN'?columnLayout(f).scale:1),requestedFeedback=lag>gap*2?THREE.MathUtils.clamp(gap*2/lag,.5,1):1;f.motionProgressFactor=approach(f.motionProgressFactor??1,requestedFeedback,dt);const feedback=f.motionProgressFactor;
  if(f.tactics.policy==='COLUMN'){
    const layout=columnLayout(f),leader=columnLeader(f);if(!leader){f.velocity.set(0,0,0);f.columnSpeed=0;f.motionLimits=null;f.encounter.reason='동일 함종 선두 승계 함선이 없습니다.';return;}const offset=layout.byId.get(leader.id),frame=f.columnPath?.frame??f.rotation,loop=columnPatrolLoop(f,leader,layout);advanceColumnLoop(f,leader,loop);if(loop&&!loop.valid){f.columnSpeed=0;f.columnGoalBlocked=true;return;}if(loop?.valid){f.columnGoal=loop.points[loop.index].clone();f.columnGoalFinal=true;f.columnGoalBlocked=false;const direction=f.columnGoal.clone().sub(leader.position),speed=direction.lengthSq()>1e-8?directionalCruise(f,direction.normalize()):limits.cruise,desired=f.safetyStop?0:speed*feedback;f.columnSpeed=approach(f.columnSpeed??0,desired,(desired<(f.columnSpeed??0)?limits.brake:limits.acceleration)*dt);f.referenceArrived=false;return;}if(!f.destinationIndex){f.columnGoal=leader.position.clone();f.columnGoalFinal=true;f.columnSpeed=approach(f.columnSpeed??0,0,limits.brake*dt);f.referenceArrived=false;f.posture='IDLE';return;}const key=[pointKey(f.destinationIndex),f.movement.policy,layout.key].join(':');
    if(!f.columnGoal||f.columnGoalKey!==key){f.columnGoal=f.destination.clone().add(vec(offset.x*layout.scale,offset.y*layout.scale,0).applyQuaternion(frame));f.columnGoalKey=key;f.columnGoalFinal=layout.maxRank===0;f.columnGoalBlocked=false;}
    if(!f.columnGoalFinal&&leader.position.distanceTo(f.columnGoal)<1.2){const direction=vec(0,0,1).applyQuaternion(frame).normalize();f.columnGoal.addScaledVector(direction,layout.maxRank*gap/2);f.columnGoalFinal=true;f.columnGoalBlocked=!insideBattlefield(f.columnGoal);}
    const route=f.columnGoal.clone().sub(leader.position),travel=route.lengthSq()>1e-8?directionalCruise(f,route.normalize()):limits.cruise;const desired=f.safetyStop||f.columnGoalBlocked?0:travel*feedback;f.columnSpeed=approach(f.columnSpeed??0,desired,(desired<(f.columnSpeed??0)?limits.brake:limits.acceleration)*dt);f.referenceArrived=f.columnGoalFinal&&leader.position.distanceTo(f.columnGoal)<.3&&leader.velocity.length()<.5;f.posture=f.safetyStop?'ENGAGING':'MOVING';return;
  }
  const tacticalStop=f.assembly?.phase==='ASSEMBLE'||active&&(e.policy==='LINE'&&e.lineEngaged||e.policy==='BREAKTHROUGH'&&e.breakthrough?.phase==='FORMATION');
  if(tacticalStop){if(!f.tacticalStopActive){f.tacticalStopActive=true;f.tacticalAnchor=null;f.referenceSettled=false;}if(!f.tacticalAnchor&&f.velocity.length()<=CONFIG.arrivalSpeed){f.tacticalAnchor=f.anchor.clone();f.velocity.set(0,0,0);f.slotVelocityHistory=null;}}
  else{f.tacticalStopActive=false;f.tacticalAnchor=null;}
  if(!f.destinationIndex&&!active&&!tacticalStop)f.destination.copy(f.anchor);const target=tacticalStop?(f.tacticalAnchor??f.anchor):(active?e.target:f.destination),delta=target.clone().sub(f.anchor),distance=delta.length(),fixed=!tacticalStop&&!active&&f.movement.policy==='MOVE',sameTarget=f.referenceTarget&&f.referenceTarget.distanceTo(target)<=.12;
  if(!sameTarget){f.referenceSettled=false;f.referenceTarget=target.clone();}
  if(f.referenceSettled&&distance>.12)f.referenceSettled=false;
  const direction=distance>1e-8?delta.clone().normalize():vec();let speed=tacticalStop||f.safetyStop||f.referenceSettled||fixed&&distance<=CONFIG.arrivalDistance?0:Math.min(directionalCruise(f,direction)*feedback,Math.sqrt(2*limits.brake*distance),distance/dt);

  const desired=direction.clone().multiplyScalar(speed),rate=desired.lengthSq()<f.velocity.lengthSq()?limits.brake:limits.acceleration,change=desired.sub(f.velocity);f.velocity.add(change.clampLength(0,rate*dt));f.anchor.addScaledVector(f.velocity,dt);
  if(fixed&&f.anchor.distanceTo(target)<=CONFIG.arrivalDistance&&f.velocity.length()<=CONFIG.arrivalSpeed){f.anchor.copy(target);f.velocity.set(0,0,0);if(!f.referenceSettled)f.slotVelocityHistory=null;f.referenceSettled=true;}
  let face=active&&e.face?e.face:distance>.15?direction:vec();if(face&&face.lengthSq()>1e-8){const normalized=face.clone().normalize();if(e.policy==='LINE'&&e.lineEngaged){if(!f.lineFacing||f.lineFacing.angleTo(normalized)>THREE.MathUtils.degToRad(8))f.lineFacing=normalized.clone();face=f.lineFacing;}else f.lineFacing=null;const forward=face.clone().normalize();let up=vec(0,1,0).applyQuaternion(f.rotation);up.addScaledVector(forward,-up.dot(forward));if(up.lengthSq()<1e-8){up=f.lastHorizontal.clone();up.addScaledVector(forward,-up.dot(forward));}if(up.lengthSq()>1e-8)f.rotation.rotateTowards(facing(forward,up.normalize()),alive[0].maneuver.max_yaw_rate*dt);if(Math.hypot(forward.x,forward.z)>1e-5)f.lastHorizontal.set(forward.x,0,forward.z).normalize();}
  f.referenceArrived=!active&&f.referenceSettled;f.posture=active?'ENGAGING':f.referenceArrived?'IDLE':'MOVING';
}
// Data-only target scoring; reserved damage is a per-fleet planning estimate, never HP mutation.
export function chooseCombatTarget(candidates,previousId,reservedDamage,shotDamage,range=45){
  let best=null,bestScore=Infinity;for(const item of candidates){const enemy=item.enemy;if(!enemy?.alive||!Number.isFinite(enemy.hp)||enemy.hp<=0||!Number.isFinite(item.distance))continue;
    const reserved=reservedDamage.get(enemy.id)||0,overkill=Math.max(0,(reserved+shotDamage-enemy.hp)/enemy.hp);
    const score=item.distance/(range*range)+overkill*.6-(enemy.id===previousId?.08:0);
    if(score<bestScore-1e-9||(Math.abs(score-bestScore)<=1e-9&&(!best||enemy.id.localeCompare(best.id)<0))){best=enemy;bestScore=score;}
  }return best;
}
// Spatial index implementation is shared with combat queries.

const {makeBreakthroughPlan,updateBreakthrough,updateEncounters,COLUMN_STOP_CONFIG,updateSafety,updateLineOffsets,updateBreakthroughEvasion}=createTactics({vec,axes,CONFIG,ENCOUNTER_CONFIG,BATTLEFIELD,ShipSpatialIndex,insideBattlefield,effectiveSpacing,facing,rawSlots,fleetManeuverLimits,validPoint,chooseDefenseRotation,slots,resetEncounter,assignSlots,rawSlotsInOrder,segmentSphere,SPACING_LEVELS,getBalance:()=>balanceConfig});
export {makeBreakthroughPlan,updateBreakthrough,COLUMN_STOP_CONFIG,updateBreakthroughEvasion};
// Aim is planned at scan cadence in the slot frame; actual angular speed remains limited.
function updateAimTargets(state,index,snapshot){
  const tick=Math.round(state.time/CONFIG.dt),teams=getRoster(state).teamByFleet,range=balanceConfig?.maxRange??CONFIG.weaponRange;
  const stableHash=id=>{let hash=0;for(let i=0;i<id.length;i++)hash=(Math.imul(hash,31)+id.charCodeAt(i))>>>0;return hash;};
  const activeShips=getRoster(state).liveShips,rosterKey=state.rosterVersion??0;let maxSpeed=CONFIG.shipSpeed;for(const ship of activeShips)maxSpeed=Math.max(maxSpeed,ship.forwardSpeed??CONFIG.shipSpeed);
  for(const f of state.fleets){
    const alive=f.ships.filter(ship=>ship.alive&&snapshot.has(ship.id));if(!alive.length)continue;
    if(!f.aimCandidates||f.aimRosterKey!==rosterKey||tick%ENCOUNTER_CONFIG.scanTicks===stableHash(f.id)%ENCOUNTER_CONFIG.scanTicks){
      const bounds=new THREE.Box3().setFromPoints(alive.map(ship=>snapshot.get(ship.id))),margin=range+2*maxSpeed*ENCOUNTER_CONFIG.scanTicks*CONFIG.dt;
      bounds.expandByScalar(margin);f.aimCandidates=index.query(bounds.min,bounds.max).filter(other=>other.alive&&teams.get(other.fleetId)!==f.team);f.aimRosterKey=rosterKey;
    }
    for(const ship of alive){
      if(ship.aimRevision!==undefined&&tick%ENCOUNTER_CONFIG.scanTicks!==stableHash(ship.id)%ENCOUNTER_CONFIG.scanTicks)continue;
      const origin=snapshot.get(ship.id);let best=null,bestScore=Infinity;const alternatives=[];
      for(const other of f.aimCandidates){
        if(!other.alive||!snapshot.has(other.id)||teams.get(other.fleetId)===f.team)continue;
        const distance=origin.distanceToSquared(snapshot.get(other.id));if(distance>range*range)continue;
        alternatives.push({id:other.id,position:snapshot.get(other.id),distance});const score=distance-(ship.aimTargetId===other.id?range*range*.05:0);
        if(score<bestScore||(score===bestScore&&other.id.localeCompare(best.id)<0)){best=other;bestScore=score;}
      }
      alternatives.sort((a,b)=>a.distance-b.distance||a.id.localeCompare(b.id));ship.aimAlternatives=alternatives.slice(0,3);if(ship.aimRecoveryActive){const retained=alternatives.find(item=>item.id===ship.aimRecoveryTarget);if(retained)best=f.aimCandidates.find(other=>other.id===retained.id);else{ship.aimRecoveryActive=false;ship.aimRecoveryStage=0;ship.aimRecoveryTarget=null;}}
      const nextId=best?.id??null,nextPosition=best?snapshot.get(best.id):null,relative=nextPosition?.clone().sub(origin),distance=relative?.length()??0,direction=distance>1e-8?relative.multiplyScalar(1/distance):null,rangeKey=ship.weapons.map(w=>distance<=(w.range??CONFIG.weaponRange)?'1':'0').join('');if(ship.aimTargetId!==nextId||direction&&(!ship.aimPlanDirection||!ship.combatAvailable&&ship.aimPlanDirection.dot(direction)<Math.cos(8*Math.PI/180)||ship.aimRangeKey!==rangeKey)){ship.aimPlanDirection=direction?.clone()??null;ship.aimRangeKey=rangeKey;ship.aimRevision=(ship.aimRevision||0)+1;}else if(ship.aimRevision===undefined)ship.aimRevision=0;ship.aimTargetId=nextId;ship.aimTargetPosition=nextPosition?.clone()??null;
    }
  }
}
function clampManeuverAttitude(rotation,settings){const e=new THREE.Euler().setFromQuaternion(rotation,'YXZ');e.x=THREE.MathUtils.clamp(e.x,-THREE.MathUtils.degToRad(settings.max_pitch_angle),THREE.MathUtils.degToRad(settings.max_pitch_angle));e.z=THREE.MathUtils.clamp(e.z,-THREE.MathUtils.degToRad(settings.max_roll_angle),THREE.MathUtils.degToRad(settings.max_roll_angle));return rotation.setFromEuler(e);}
export function aimFromBase(ship,base,position,constrained=false,allowedAngle=Math.PI/2){
  if(!ship.aimTargetPosition){ship.aimRecoveryActive=false;ship.aimRecoveryStage=0;return null;}if(ship.combatRecoveryRequested){const choices=ship.aimAlternatives??[],last=choices.findIndex(item=>item.id===(ship.aimRecoveryTarget??ship.aimTargetId)),next=choices.length?choices[(last+1)%choices.length]:null;if(next){ship.aimRecoveryTarget=next.id;ship.aimTargetId=next.id;ship.aimTargetPosition=next.position.clone();}ship.aimRecoveryActive=true;ship.aimRecoveryStage=Math.min(2,(ship.aimRecoveryStage||0)+1);ship.aimPlannedRevision=undefined;ship.combatRecoveryRequested=false;}if(ship.aimRecoveryActive)allowedAngle=ship.aimRecoveryStage>=2?Math.PI:Math.max(allowedAngle,Math.PI/2);
  if(ship.aimPlannedRevision===ship.aimRevision&&ship.aimConstrained===constrained&&ship.aimAllowedAngle===allowedAngle&&ship.aimRelative){const q=base.clone().multiply(ship.aimRelative);if(constrained)clampManeuverAttitude(q,ship.maneuver);if(base.angleTo(q)<=allowedAngle)return q;}
  const world=ship.aimTargetPosition.clone().sub(position),distance=world.length();if(distance<1e-8)return null;
  const target=world.clone().multiplyScalar(1/distance),local=target.clone().applyQuaternion(base.clone().invert()),limit=Math.PI/2;
  const targetYaw=ship.aimRecoveryStage>=2?Math.atan2(local.x,local.z):THREE.MathUtils.clamp(Math.atan2(local.x,local.z),-limit,limit),targetPitch=THREE.MathUtils.clamp(-Math.atan2(local.y,Math.hypot(local.x,local.z)),-limit,limit);
  const yaws=ship.aimRecoveryActive?[0,targetYaw,targetYaw-Math.PI/2,targetYaw+Math.PI/2]:[0,targetYaw,THREE.MathUtils.clamp(targetYaw-Math.PI/2,-limit,limit),THREE.MathUtils.clamp(targetYaw+Math.PI/2,-limit,limit)],pitches=[0,targetPitch],rolls=ship.aimRecoveryActive?[0]:[0,-Math.PI/4,Math.PI/4,-limit,limit];
  const weapons=ship.weapons.length?ship.weapons:[{range:balanceConfig?.maxRange??CONFIG.weaponRange,damage:1,cooldownSec:1}],candidates=[];
  for(const yaw of yaws)for(const pitch of pitches)for(const roll of rolls){
    const q=base.clone().multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(pitch,yaw,roll,'YXZ')));if(constrained)clampManeuverAttitude(q,ship.maneuver);if(base.angleTo(q)>allowedAngle)continue;const targetLocal=target.clone().applyQuaternion(q.clone().invert());let fire=0;
    for(const weapon of weapons){
      if(distance>(weapon.range??CONFIG.weaponRange))continue;
      const samples=weapon.aimSamples;let reachable=false;
      if(samples?.length){const threshold=Math.cos(weapon.aimTolerance??Math.PI/6);for(let i=0;i<samples.length;i+=3){if(samples[i]*targetLocal.x+samples[i+1]*targetLocal.y+samples[i+2]*targetLocal.z>=threshold){reachable=true;break;}}}
      else {const direction=weapon.aimDirection||vec(0,0,1);reachable=direction.dot(targetLocal)>=Math.cos(weapon.aimCone??.1);}
      if(reachable)fire+=(weapon.damage??1)/Math.max(.1,weapon.cooldownSec??1);
    }
    // Stability and propulsion compatibility break equal-fire ties.
    const stability=ship.rotation.angleTo(q),turnCost=(Math.abs(yaw)+Math.abs(pitch)+Math.abs(roll))*.025;
    const bow=vec(0,0,1).applyQuaternion(q),movement=ship.velocity.lengthSq()>1e-5?ship.velocity.clone().normalize():vec(0,0,1).applyQuaternion(base);
    const score=fire-.08*stability-turnCost-.05*(1-bow.dot(movement));
    candidates.push({q,score,fire,angles:new THREE.Vector3(pitch,yaw,roll)});
  }
  candidates.sort((a,b)=>b.score-a.score);const chosen=candidates.find(candidate=>candidate.fire>0)?.q??(base.angleTo(ship.rotation)<=allowedAngle?ship.rotation.clone():base.clone());
  ship.aimPlannedRevision=ship.aimRevision;ship.aimConstrained=constrained;ship.aimAllowedAngle=allowedAngle;ship.aimRelative=chosen?base.clone().invert().multiply(chosen):null;ship.aimDesiredAngles=candidates[0]?.angles||null;return chosen;
}

const {resolveShipCollisions}=createMovementCollision({vec,segmentSphere});
export {resolveShipCollisions};
const {COOPERATION,updateCooperation,updateRecovery}=createCooperation({vec,axes,BATTLEFIELD,CONFIG,segmentSphere,pointKey,getRoster});
export {updateCooperation};
function addProfile(state,key,start){if(start!==null)state.profile.ms[key]=(state.profile.ms[key]||0)+(performance.now()-start);}
const {combatTick,allocateVisualDamage}=createCombatResolution({ShipSpatialIndex,findFirstContact,findFirstCompoundContact,addProfile,invalidateAliveChange,SCORE_CONFIG,scoreZones});
export {allocateVisualDamage};
export function step(state,dt=CONFIG.dt){
  if(state.phase!=='RUNNING')return;
  const all=getRoster(state).liveShips,snapshot=state.positionSnapshot??=new Map();for(const ship of all){let point=snapshot.get(ship.id);if(!point)snapshot.set(ship.id,point=vec());point.copy(ship.position);}for(const id of snapshot.keys())if(!state.roster.shipById.get(id)?.alive)snapshot.delete(id);
  const profileStart=state.profile?performance.now():null;
  const movementIndex=state.movementIndex?state.movementIndex.rebuild(all,snapshot):(state.movementIndex=new ShipSpatialIndex(all,snapshot));movementIndex.rosterVersion=state.rosterVersion??0;movementIndex.columnMaxSpeed=Math.max(CONFIG.shipSpeed,...all.map(s=>Math.max(s.velocity.length(),(s.forwardSpeed??CONFIG.shipSpeed))));addProfile(state,'movementIndex',profileStart);
  for(const f of state.fleets){if(f.tactics.policy!=='BREAKTHROUGH'){f.assembly=null;continue;}const revision=f.formationRevision??0;if(f.assembly?.formationRevision!==revision||f.assembly?.tacticRevision!==f.tactics.revision){f.assembly={formationRevision:revision,tacticRevision:f.tactics.revision,phase:'ASSEMBLE',readyTime:0};f.tacticalStopActive=false;f.tacticalAnchor=null;f.slotVelocityHistory=null;}}
  const encounterStart=state.profile?performance.now():null;updateEncounters(state,dt,movementIndex);addProfile(state,'encounters',encounterStart);
  const evasionStart=state.profile?performance.now():null;updateBreakthroughEvasion(state,movementIndex,snapshot);addProfile(state,'evasion',evasionStart);
  const aimSearchStart=state.profile?performance.now():null;updateAimTargets(state,movementIndex,snapshot);addProfile(state,'aimSearch',aimSearchStart);
  const safetyStart=state.profile?performance.now():null;updateSafety(state,movementIndex,snapshot,dt);addProfile(state,'safety',safetyStart);
  for(const f of state.fleets){f.motionTime=(f.motionTime||0)+dt;moveAnchor(f,dt);if(!f.motionLimits){f.preparedMovement=null;continue;}if(f.tactics.policy!=='COLUMN')updateColumnPath(f,false);const lineStart=state.profile?performance.now():null;updateLineOffsets(f,state,movementIndex,snapshot);addProfile(state,'lineOffsets',lineStart);const points=f.tactics.policy==='COLUMN'?constrainedColumnSlots(f):slots(f);const aliveIndices=f.ships.map((ship,i)=>ship.alive?i:-1).filter(i=>i>=0);f.motionSlotError=Math.max(0,...aliveIndices.filter(i=>f.tactics.policy!=='COLUMN'||f.ships[i].id!==f.columnLeaderId).map(i=>f.ships[i].position.distanceTo(points[i])));
    const basePoints=f.tactics.policy==='LINE'&&f.encounter.active&&f.encounter.lineOffsets?.size?points.map((point,i)=>{const offset=f.encounter.lineOffsets.get(f.ships[i].id);return offset?point.clone().sub(offset):point;}):points;const slotVelocities=formationSlotVelocities(f,basePoints,dt);f.slotReferenceVelocities=slotVelocities;
    f.preparedMovement={points,aliveIndices,slotVelocities};f.ships.forEach((ship,i)=>{if(ship.alive)ship.normalTarget=points[i].clone().add(ship.evasion&&f.tactics.policy!=='COLUMN'&&f.assembly?.phase!=='ASSEMBLE'&&!ship.yieldState&&!ship.recoveryCommand?ship.evasion.offset:vec());});
    if(slotVelocities){const tracked=aliveIndices.filter(i=>f.tactics.policy!=='COLUMN'||f.ships[i].id!==f.columnLeaderId);f.formationRatio=tracked.length?tracked.filter(i=>f.ships[i].position.distanceTo(points[i])<=.8&&f.ships[i].velocity.distanceTo(slotVelocities[i])<=.5&&!f.ships[i].yieldState&&!f.columnFoldedIds?.has(f.ships[i].id)).length/tracked.length:1;}
  }
  updateCooperation(state,movementIndex,snapshot,dt);updateRecovery(state,movementIndex,snapshot,dt);
  for(const f of state.fleets){if(!f.preparedMovement||!f.motionLimits)continue;const {points,aliveIndices,slotVelocities}=f.preparedMovement;const breakthrough=f.encounter.breakthrough;if(breakthrough?.phase==='CHARGE'&&f.ships.some(ship=>ship.alive&&(ship.yieldState||ship.recoveryCommand||ship.blockedBy))){breakthrough.phase='FORMATION';breakthrough.readyTime=0;}
    f.ships.forEach((s,i)=>{
      if(!s.alive)return;if(s.aimRecoveryPolicy!==f.tactics.policy){s.aimRecoveryPolicy=f.tactics.policy;s.aimRecoveryActive=false;s.aimRecoveryStage=0;s.aimRecoveryTarget=null;s.aimPlannedRevision=undefined;}
      const {target,recovery,separating}=selectMoveTarget(f,s,points[i],snapshot);
      let face=vec(0,0,1).applyQuaternion(f.rotation);
      if(f.tactics.policy==='POINT_DEFENSE'){
        const radial=points[i].clone().sub(f.anchor);radial.y=0;
        if(radial.lengthSq()>1e-8)face=radial.normalize();
      }
      let up=vec(0,1,0);if(Math.abs(face.clone().normalize().dot(up))>.999)up=vec(1,0,0);
      const base=facing(face.clone().normalize(),up),aimStart=state.profile?performance.now():null,stable=(f.tactics.policy==='COLUMN'&&f.columnMode==='HOLD'||s.position.distanceTo(target)<=.8||s.positionSettled&&!separating&&f.assembly?.phase!=='ASSEMBLE'&&slotVelocities[i].length()<=.1)&&s.velocity.length()<=.1,allowAim=stable&&(f.tactics.policy==='COLUMN'?(f.columnMode==='HOLD'||f.arrived):f.tactics.policy==='LINE'?f.encounter.lineEngaged:f.tactics.policy==='POINT_DEFENSE'?f.encounter.active:f.tactics.policy==='BREAKTHROUGH'?f.assembly?.phase==='READY'&&!f.encounter.breakthrough:false)&&!separating&&!s.blockedBy,aimLimit=f.tactics.policy==='POINT_DEFENSE'?Math.acos(.9):f.tactics.policy==='LINE'?Math.PI/6:Math.PI/2,aimRotation=allowAim?aimFromBase(s,base,snapshot.get(s.id),true,aimLimit):null;s.combatPosture=!!aimRotation;if(!allowAim&&separating){s.aimRecoveryActive=false;s.aimRecoveryStage=0;s.aimPlannedRevision=undefined;}addProfile(state,'aimPlan',aimStart);
    const slotVelocity=slotVelocities[i],column=f.tactics.policy==='COLUMN',leader=column&&s.id===f.columnLeaderId,braking=column&&(f.safetyStop||f.columnGoalBlocked)&&f.columnMode!=='HOLD',movingSlot=slotVelocity.length()>.1,holdKey=[f.tactics.revision,f.movement.revision,f.destinationIndex&&pointKey(f.destinationIndex),separating,s.evasion?.threatId??''].join('|');if(s.settleKey!==holdKey){s.settleKey=holdKey;s.positionSettled=false;}const error=s.position.distanceTo(target),precision=separating||leader||f.assembly?.phase==='ASSEMBLE'||!!s.evasion;if(s.positionSettled&&error>.6&&!precision&&!movingSlot)s.settleOutside=(s.settleOutside||0)+dt;else s.settleOutside=0;if(s.positionSettled&&(movingSlot||separating||error>1.2||error>.6&&(precision||s.settleOutside>=.5)))s.positionSettled=false;else if(!s.positionSettled&&!movingSlot&&!separating&&error<=.3&&s.velocity.length()<=.1)s.positionSettled=true;const track=!separating&&!leader&&!s.positionSettled&&(!column||!f.safetyStop&&!f.columnFoldedIds?.has(s.id))&&(movingSlot||!column&&!f.referenceArrived&&!f.tacticalAnchor);s.displayMoveMode=braking||s.positionSettled||recovery?.mode==='HOLD'?'HOLD':'MOVE';(s.displayMoveTarget??=vec()).copy(target);steerShip(s,braking?snapshot.get(s.id):target,dt,{mode:braking?'BRAKE':recovery&&recovery.mode==='HOLD'?(s.velocity.length()>.1?'BRAKE':'HOLD'):s.positionSettled?'HOLD':track?'TRACK':'STOP',targetVelocity:track?slotVelocity:null,face:s.positionSettled||stable?face:null,aimRotation:separating?null:aimRotation,speedLimit:separating?s.forwardSpeed:Math.min(leader?f.columnSpeed:s.forwardSpeed,s.coopSpeedLimit??Infinity),compositeLimit:s.forwardSpeed,accelerationLimit:leader?f.motionLimits.acceleration:Infinity,brakeLimit:leader?f.motionLimits.brake:Infinity,correctionRadius:!separating&&f.assembly?.phase!=='ASSEMBLE'?.5:0});
      s.position.clamp(vec(BATTLEFIELD.min.x,BATTLEFIELD.min.y,BATTLEFIELD.min.z),vec(BATTLEFIELD.max.x,BATTLEFIELD.max.y,BATTLEFIELD.max.z));
    });
  }
  const collisionStart=state.profile?performance.now():null,priority=new Map(state.fleets.flatMap(f=>f.ships.map((s,i)=>{const slot=f.tactics.policy==='COLUMN'?columnLayout(f).byId.get(s.id):null;return [s.id,{group:slot?slot.ix+','+slot.iy:s.id,rank:slot?slot.rank:i}];})));resolveShipCollisions(all,movementIndex,snapshot,priority);addProfile(state,'movementCollision',collisionStart);
  for(const f of state.fleets){
    if(f.tactics.policy==='COLUMN'){updateColumnPath(f);const path=f.columnPath,leader=columnLeader(f);if(path?.points.length&&leader){const layout=columnLayout(f),sample=sampleColumnPath(path,layout.maxRank*SPACING_LEVELS[f.spacingLevels.z]*layout.scale/2),previous=f.anchor.clone();f.anchor.copy(sample.position);f.velocity.copy(f.anchor).sub(previous).divideScalar(dt);f.rotation.copy(sample.frame);f.referenceArrived=!!f.columnGoal&&leader.position.distanceTo(f.columnGoal)<.3&&leader.velocity.length()<.5&&f.anchor.distanceTo(f.destination)<.8;}}
    if(f.tactics.policy==='COLUMN'&&f.safetyStop&&f.columnMode==='BRAKE'&&f.velocity.length()<=.1&&f.ships.filter(s=>s.alive).every(s=>s.velocity.length()<=.1))f.columnMode='HOLD';
    const goals=f.tactics.policy==='COLUMN'?slots(f):(f.preparedMovement?.points??slots(f)),alive=f.ships.map((s,i)=>({s,i})).filter(({s})=>s.alive);if(f.assembly?.phase==='ASSEMBLE'){const tolerance=Math.max(.8,.25*effectiveSpacing(f.spacingLevels.x,'BREAKTHROUGH')*(f.formationAssignment?.scale??1)),ready=!!f.tacticalAnchor&&alive.length>0&&alive.every(({s,i})=>s.position.distanceTo(goals[i])<=tolerance&&s.velocity.distanceTo(f.slotReferenceVelocities[i])<=.5&&!s.yieldState&&!s.blockedBy&&!s.recoveryCommand);f.assembly.readyTime=ready?f.assembly.readyTime+dt:0;if(f.assembly.readyTime>=.3){f.assembly.phase='READY';f.tacticalStopActive=false;f.tacticalAnchor=null;f.slotVelocityHistory=null;}}const settled=f.referenceArrived&&f.movement.policy==='MOVE'&&alive.length>0&&alive.every(({s,i})=>s.position.distanceTo(goals[i])<=.8&&s.velocity.length()<=.5);
    f.formationSettleTime=settled?(f.formationSettleTime||0)+dt:0;f.arrived=settled&&f.formationSettleTime>=.5;
  }
  const combatStart=state.profile?performance.now():null;combatTick(state,all,dt);addProfile(state,'combatTotal',combatStart);if(state.profile)state.profile.ticks++;
  if(!state.result)checkRecovery(state);
  if(!state.result&&!state.fleets.some(f=>f.ships.some(s=>s.alive))){state.phase='PREPARATION';state.preparationId++;}
  state.time+=dt;state.remaining=Math.max(0,state.remaining-dt);if(state.phase==='RUNNING'&&state.remaining<=1e-9){state.remaining=0;state.phase='PREPARATION';state.preparationId++;}
}
export function start(state){if(state.phase!=='PREPARATION')return;rebuildRoster(state);if(state.remaining<=0)state.remaining=CONFIG.duration;for(const f of state.fleets)f.aimCandidates=null;state.phase='RUNNING';}
