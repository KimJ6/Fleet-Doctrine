import {advanceJumpClock,createArrivalSchedule} from './hyperspace.js?v=jumpvisual-20261201a';
import { createCombatManeuver } from './combat-maneuver.js?v=line-ui-20261201a';
import {createTactics} from './tactics.js?v=line-ui-20261201a';
import {createMovementCollision} from './movement-collision.js?v=movement-20261201d';
import {createCooperation} from './cooperation.js?v=movement-20261201d';
import { createCombatResolution } from './combat-resolution.js?v=base-20261201a';
import { createFormation } from './formation.js?v=movement-20261201d';
import { selectMoveTarget, executeMotion, resolveMotion } from './movement-control.js?v=movement-20261201d';
import { createNavigation } from './navigation.js?v=movement-20261201d';
export { captureMuzzleChain, muzzlePoseFromData, buildWeaponAimSamples } from './muzzle-pose.js?v=runtime-20261201g';
import { getRoster, rebuildRoster, invalidateRoster, invalidateAliveChange, nextFleetDisplayName, nextShipDisplayName } from './roster.js?v=jump-20261201f';
export { invalidateRoster, invalidateAliveChange };
import * as THREE from 'three';
import { ShipSpatialIndex } from './spatial-index.js?v=runtime-20261201g';
export { ShipSpatialIndex };
import { segmentSphere, findFirstContact, findFirstCompoundContact } from './hit-resolution.js?v=compound-20261129b';
export { segmentSphere };
import { ZONES, SCORE_CONFIG, zoneCounts, scoreZones, createZones, updateZones } from './scoring.js?v=base-20261201a';
export { ZONES, SCORE_CONFIG, zoneCounts, scoreZones };
import { createEconomy } from './economy.js?v=base-20261201a';

// Prototype values: finite symmetric battlefield, command grid, and movement tuning.
export const CONFIG = Object.freeze({ dt: 1/60, duration: 30, maxFrame: 0.25, maxSteps: 12, spacing: 4, weaponRange: 45, arrivalDistance: 0.04, arrivalSpeed: 0.1, shipSpeed: 5, acceleration: 4, turnRate: 1.4 });
export const COMMAND_GRID = Object.freeze({ origin: Object.freeze({x:0,y:0,z:0}), spacing: 2 });
export const BATTLEFIELD = Object.freeze({ min: Object.freeze({x:-120,y:-50,z:-120}), max: Object.freeze({x:120,y:50,z:120}) });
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
  const e=f.encounter;Object.assign(e,{active:false,enemyId:null,policy:null,revision:f.tactics.revision,anchorRevision:f.tactics.anchorRevision,outside:0,defensePoint:null,defenseSource:null,defenseRotation:null,arrived:false,mode:'HOLD',target:null,face:null,breakthrough:null,lineEngaged:false,lineOffsets:null,lineBoundary:false,lineOutOfRange:false,lineOutside:0,lineNoShot:false,lineStall:0,contactLost:false,threatEntered:false,defenseBestError:Infinity,defenseBestHeadingError:Infinity,defenseStallTime:0,defenseReadyTime:0,defenseRosterKey:null,reason,retryAt});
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
// The command corridor is independent of encounters and survives target changes.
function resetLineOperation(f){if(f.encounter?.active&&f.encounter.policy==='LINE')resetEncounter(f);const m=f.movement,pts=m.patrolPoints??[],a=m.policy==='PATROL'&&pts.length>1?gridToWorld(pts[pts.length===2?1:(m.activeIndex+pts.length-1)%pts.length]):f.anchor.clone(),b=m.policy==='PATROL'&&pts.length>1?gridToWorld(pts[m.activeIndex??0]):m.movePoint?gridToWorld(m.movePoint):a.clone(),d=b.clone().sub(a);f.lineOperation={a,b,d,lengthSq:d.lengthSq(),rosterRevision:-1,range:0,segmentIndex:m.activeIndex??0};}
function lineOperation(f){if(!f.lineOperation)resetLineOperation(f);const op=f.lineOperation,m=f.movement;if(m.policy==='PATROL'&&m.patrolPoints.length>2&&op.segmentIndex!==m.activeIndex)resetLineOperation(f);const current=f.lineOperation;if(current.rosterRevision!==(f.rosterRevision??0)){current.range=0;for(const ship of f.ships)if(ship.alive&&ship.fieldActive!==false)for(const w of ship.weapons??[]){const range=w.range??w.balance?.range;if(Number.isFinite(range))current.range=Math.max(current.range,range);}current.rosterRevision=f.rosterRevision??0;}return current;}
const lineClosest=(op,p)=>op.a.clone().addScaledVector(op.d,op.lengthSq>1e-9?THREE.MathUtils.clamp(p.clone().sub(op.a).dot(op.d)/op.lengthSq,0,1):0);
function lineDistanceSq(f,p){return p.distanceToSquared(lineClosest(lineOperation(f),p));}
function lineLimit(f,p){const op=lineOperation(f),q=lineClosest(op,p),v=p.clone().sub(q),d=v.lengthSq(),r=op.range*.5;return d>r*r&&d>1e-9?q.addScaledVector(v,r/Math.sqrt(d)):p.clone();}
export function setDestination(f,point){if(point===null&&f.movement.movePoint===null&&f.movement.policy==='MOVE'&&f.lineOperation)return;if(point!==null&&f.movement.policy==='MOVE'&&f.movement.movePoint&&pointKey(point)===pointKey(f.movement.movePoint))return;if(point===null){f.movement.movePoint=null;f.movement.policy='MOVE';f.movement.revision++;f.destinationIndex=null;f.destination.copy(f.anchor);f.arrived=false;resetColumnRoute(f);resetLineOperation(f);return;}validPoint(point);f.movement.movePoint=copyPoint(point);if(f.movement.policy==='MOVE'){refreshMovementTarget(f);f.arrived=false;resetColumnRoute(f);}resetLineOperation(f);}
export function setMovementPolicy(f,policy){if(!['MOVE','PATROL'].includes(policy))throw Error('이동 명령이 올바르지 않습니다.');if(policy==='PATROL'&&new Set(f.movement.patrolPoints.map(pointKey)).size<2)throw Error('서로 다른 경유점 두 개 이상이 필요합니다.');if(f.movement.policy===policy)return;f.movement.policy=policy;refreshMovementTarget(f);f.arrived=false;resetColumnRoute(f);resetLineOperation(f);}
export function setPatrolRoute(f,points){if(!Array.isArray(points)||points.length<2||points.length>PATROL_MAX_POINTS)throw Error('경유점은 2개 이상 32개 이하이어야 합니다.');const copy=points.map(p=>{validPoint(p);return copyPoint(p)});if(new Set(copy.map(pointKey)).size<2)throw Error('서로 다른 경유점 두 개 이상이 필요합니다.');const order=f.movement;if(JSON.stringify(order.patrolPoints)===JSON.stringify(copy))return false;order.patrolPoints=copy;order.revision++;order.activeIndex=0;if(order.policy==='PATROL'){refreshMovementTarget(f);f.arrived=false;resetColumnRoute(f);resetLineOperation(f);}return true;}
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
export function configureBalance(balance){balanceConfig=balance;Object.assign(SCORE_CONFIG,{tickCount:balance.rules.score_interval_sec/CONFIG.dt,zoneIncome:balance.rules.zone_income??1,homeBase:balance.rules.home_base_income??2,ownedFactor:balance.rules.home_owned_factor??.5,maximumFactor:balance.rules.home_maximum_factor??.5,captureSeconds:balance.rules.capture_seconds??10,captureDecay:balance.rules.capture_decay??.1,shieldPerSecond:balance.rules.shield_regen_per_sec??5,homeHullPerSecond:balance.rules.home_hull_regen_per_sec??10,repairDelay:balance.rules.repair_delay_sec??5,victory:balance.rules.victory_score});Object.assign(ECONOMY_CONFIG,{price:balance.ship.price,maxOwned:balance.rules.max_owned??32});}
export const ship=(id,fleetId,shipType='LC01')=>{const spec=balanceConfig?.shipSpecs?.get(shipType)??(shipType==='LC01'?balanceConfig?.ship:null);if(balanceConfig&&!spec)throw Error('함선 기동 설정을 찾을 수 없습니다: '+shipType);return {id,fleetId,shipType,position:vec(),velocity:vec(),rotation:new THREE.Quaternion(),hp:spec?.max_hp??1000,maxHp:spec?.max_hp??1000,shield:spec?.max_shield??0,maxShield:spec?.max_shield??0,forwardSpeed:spec?.forward_speed??CONFIG.shipSpeed,maneuver:spec?.maneuver??null,propulsionForward:0,propulsionVertical:0,propulsionLateral:0,propulsionMode:'MAIN',yawVelocity:0,pitchVelocity:0,rollVelocity:0,alive:true,weapons:[]};};
function fleet(id,team,anchor,destination,count){
  const ships=Array.from({length:count},(_,i)=>ship(`${id}-${i+1}`,id));
  const f={id,team,formationRevision:0,rosterRevision:0,anchor:anchor.clone(),velocity:vec(),rotation:new THREE.Quaternion(),destination:vec(),destinationIndex:null,movement:{policy:'MOVE',movePoint:null,patrolPoints:[],revision:0,activeIndex:0},tactics:{policy:'COLUMN',revision:0,defenseAnchor:null,anchorRevision:0},encounter:{active:false,enemyId:null,policy:null,revision:0,anchorRevision:0,outside:0,defensePoint:null,defenseSource:null,arrived:false,mode:'HOLD'},size:vec(8,8,8),spacingLevels:{x:'normal',y:'normal',z:'normal'},ships,arrived:false,lastHorizontal:vec(0,0,1),posture:'MOVING',pathBlockId:null};
  f.size.copy(sizeForSpacing(count,f.spacingLevels,'COLUMN'));setDestination(f,worldToNearestGrid(destination));return f;
}
const {dimensions,grid,SPACING_LEVELS,FORMATION_CONFIG,effectiveSpacing,columnDimensions,columnLayout,columnLeader,sizeForSpacing,validateSize,rawSlotsInOrder,assignSlots,rawSlots,chooseDefenseRotation,updateColumnPath,sampleColumnPath,columnPathSlots,slots,formationSlotVelocities,constrainedColumnSlots,beginSlotRead,endSlotRead}=createFormation({CONFIG,BATTLEFIELD,axes,vec,pointKey,resetColumnRoute,insideBattlefield});
export {dimensions,grid,SPACING_LEVELS,FORMATION_CONFIG,effectiveSpacing,columnDimensions,sizeForSpacing,validateSize,slots,formationSlotVelocities};
const {NAVIGATION_CONFIG,choosePropulsion,navigateShip,integrateManeuver,steerShip,cloneManeuverState,predictManeuver}=createNavigation({CONFIG,BATTLEFIELD,axes,vec,facing});
export {NAVIGATION_CONFIG,navigateShip,integrateManeuver,steerShip,cloneManeuverState,predictManeuver};
const approach=(a,b,step)=>a+THREE.MathUtils.clamp(b-a,-step,step);
export function declareHyperspace(state,f,target,policy){
  if(state.phase!=='PREPARATION'||f.emptyDraft||!target||!['COLUMN','LINE','BREAKTHROUGH','POINT_DEFENSE'].includes(policy))throw Error('도약할 함대와 목적지, 진형을 확인하세요.');
  if(f.jump&& !['FAILED','COMPLETE'].includes(f.jump.phase))throw Error('이미 도약이 예정된 함대입니다.');
  const destination=gridToWorld(target),direction=destination.clone().sub(f.anchor);if(direction.lengthSq()<1)throw Error('현재 위치와 다른 목적지를 선택하세요.');
  const extent=sizeForSpacing(f.ships.filter(s=>s.alive).length,f.spacingLevels,policy).multiplyScalar(.5).addScalar(1.2);if(axes.some(k=>destination[k]-extent[k]<BATTLEFIELD.min[k]||destination[k]+extent[k]>BATTLEFIELD.max[k]))throw Error('도착 진형이 전장 경계를 벗어납니다.');
  f.jump={phase:'DECLARED',turnId:(state.turnId??0)+1,destination,direction:direction.normalize(),policy,declared:true,previousPolicy:f.tactics.policy,previousMovement:structuredClone(f.movement),previousDestination:f.destination.clone(),previousIndex:f.destinationIndex?{...f.destinationIndex}:null};return f.jump;
}
export function cancelHyperspace(state,f){if(state.phase!=='PREPARATION'||f.jump?.phase!=='DECLARED')return false;f.jump=null;return true;}
function changeJumpField(state,f,active){for(const ship of f.ships)if(ship.alive){ship.fieldActive=active;ship.jumpState=active?null:f.jump.phase;}invalidateRoster(state);f.columnPath=null;f.slotVelocityHistory=null;f.aimCandidates=null;}
function startJump(state,f){const j=f.jump;if(advanceJumpClock(j,state.turnId,0)!=='CHARGE')return;state.homeIncomeDisabledTurnId??={};state.homeIncomeDisabledTurnId[f.team]=state.turnId;setCombatPolicy(f,j.policy);setDestination(f,null);f.encounter.active=false;const flat=j.direction.clone().setY(0);if(flat.lengthSq()>1e-8){flat.normalize();f.rotation.copy(facing(flat,vec(0,1,0)));f.lastHorizontal.copy(flat);}f.columnPath=null;f.slotVelocityHistory=null;const ids=new Set(f.ships.map(s=>s.id));if(state.recoveryIncidents){state.recoveryIncidents=state.recoveryIncidents.filter(incident=>{if(![...incident.members].some(id=>ids.has(id)))return true;for(const id of incident.members){const member=state.roster?.shipById.get(id);if(member)member.recoveryCommand=null;state.recoveryOwners?.delete(id);}return false;});state.recovery=state.recoveryIncidents[0]??null;}for(const ship of f.ships)if(ship.alive){ship.jumpState='CHARGING';ship.combatMove=null;ship.aimTargetId=null;ship.aimTargetPosition=null;ship.aimWorld=null;ship.aimPlannedRevision=null;ship.combatRecoveryRequested=false;ship.aimRecoveryActive=false;ship.aimRecoveryStage=0;ship.yieldState=null;ship.recoveryCommand=null;ship.evasion=null;for(const weapon of ship.weapons??[]){for(const ray of weapon.activeRays?.values()??[])state.onRayVisualStop?.(ray.activationId);weapon.activeRays?.clear();}ship.activeRayCount=0;}}
function safeJumpPlacement(state,f,center){const j=f.jump,others=state.fleets.flatMap(other=>other===f?[]:other.ships.filter(s=>s.alive&&s.fieldActive!==false).concat(other.jump?.phase==='ARRIVING'?(other.jump.placement?.placed??[]).map(p=>({position:p.point,collisionRadius:p.radius})):[]));for(const offset of [vec(),vec(2,0,0),vec(-2,0,0),vec(0,2,0),vec(0,-2,0),vec(0,0,2),vec(0,0,-2),vec(4,0,0),vec(-4,0,0),vec(0,0,4),vec(0,0,-4),vec(6,0,0),vec(-6,0,0)]){const origin=center.clone().add(offset),placed=[];let valid=true;for(const item of j.members){const ship=f.ships.find(s=>s.id===item.id&&s.alive);if(!ship)continue;const point=origin.clone().add(item.offset),radius=ship.collisionRadius??1.1;if(axes.some(k=>point[k]-radius<BATTLEFIELD.min[k]||point[k]+radius>BATTLEFIELD.max[k])||others.some(other=>point.distanceToSquared(other.position)<(radius+(other.collisionRadius??1.1))**2)||placed.some(other=>point.distanceToSquared(other.point)<(radius+other.radius)**2)){valid=false;break;}placed.push({ship,point,radius});}if(valid&&placed.length)return {origin,placed};}return null;}
function jumpFacing(f,ship){const direction=f.jump.direction,horizontal=Math.hypot(direction.x,direction.z),limit=ship.maneuver.max_pitch_radians??THREE.MathUtils.degToRad(ship.maneuver.max_pitch_angle),pitch=THREE.MathUtils.clamp(Math.atan2(direction.y,horizontal),-limit,limit);if(horizontal>1e-8)return vec(direction.x/horizontal*Math.cos(pitch),Math.sin(pitch),direction.z/horizontal*Math.cos(pitch));const flat=vec(0,0,1).applyQuaternion(f.rotation).setY(0).normalize();return flat.multiplyScalar(Math.cos(pitch)).setY(Math.sin(pitch));}
function jumpReadiness(f){
  const j=f.jump,goals=slots(f),alive=f.ships.filter(s=>s.alive);if(!alive.length)return {ready:false,reason:'준비 중 전멸'};
  for(const ship of alive){const goal=goals[f.ships.indexOf(ship)];if(!goal)return {ready:false,reason:'진형 슬롯 없음'};if(ship.position.distanceTo(goal)>1.5)return {ready:false,reason:ship.displayName+' 진형 위치 미도달'};if(ship.velocity.length()>.5)return {ready:false,reason:ship.displayName+' 감속 중'};if(ship.blockedBy||ship.yieldState||ship.recoveryCommand)return {ready:false,reason:ship.displayName+' 충돌 회피 중'};const bow=vec(0,0,1).applyQuaternion(ship.rotation),reference=jumpFacing(f,ship);if(bow.dot(reference)<Math.cos(Math.PI/9))return {ready:false,reason:ship.displayName+' 도약 방향 정렬 중'};}
  return {ready:true,reason:''};
}
function advanceFleetJumps(state){const tick=state.turnTick??0,seed=state.zones?.mapSeed??0,rank=id=>{let h=seed;for(const c of id)h=Math.imul(h^c.charCodeAt(0),16777619);return h>>>0;},ordered=state.fleets.filter(f=>f.jump).slice().sort((a,b)=>rank(a.id)-rank(b.id)||a.id.localeCompare(b.id));for(const f of ordered){const j=f.jump;if(!j)continue;if(j.phase==='CHARGING'&&!f.ships.some(s=>s.alive)){j.phase='FAILED';j.reason='준비 중 전멸';continue;}const action=j.phase==='RETURN_WAIT'&&tick>=300?(j.phase='ARRIVAL_PENDING','ARRIVAL'):advanceJumpClock(j,state.turnId,tick);if(action==='DEPARTURE'){const alive=f.ships.filter(s=>s.alive),check=jumpReadiness(f),ready=check.ready;if(!ready){j.phase='FAILED';j.reason=check.reason;for(const s of alive)s.jumpState=null;if(alive.length){setCombatPolicy(f,j.previousPolicy);f.movement=structuredClone(j.previousMovement);f.destination.copy(j.previousDestination);f.destinationIndex=j.previousIndex;f.columnPath=null;f.slotVelocityHistory=null;}continue;}j.origin=f.anchor.clone();j.members=alive.map(s=>({id:s.id,offset:s.position.clone().sub(f.anchor),rotation:s.rotation.clone()}));let seed=(state.turnId*2654435761)>>>0;for(const c of f.id)seed=(Math.imul(seed,31)+c.charCodeAt(0))>>>0;const random=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);j.departureDelays=new Map(createArrivalSchedule(alive,random).map(item=>[item.id,item.delay]));j.departureStart=state.time;j.visualStart=state.time;j.phase='IN_TRANSIT';changeJumpField(state,f,false);}else if(action==='ARRIVAL'){const destinationPlacement=j.returnOnly?null:safeJumpPlacement(state,f,j.destination);const placement=destinationPlacement??safeJumpPlacement(state,f,j.origin)??safeJumpPlacement(state,f,vec(0,0,f.team==='ALLY'?96:-96));if(!placement){j.phase='RETURN_PENDING';j.returnOnly=true;j.reason='목적지 및 복귀 공간 부족: 다음 준비 단계에 복귀 대기';continue;}j.returnOnly=!destinationPlacement;j.placement=placement;j.result=j.returnOnly?'RETURNED':'ARRIVED';if(j.result==='RETURNED')j.reason='목적지 점유로 복귀';let visualSeed=(state.turnId*2654435761)>>>0;for(const c of f.id)visualSeed=(Math.imul(visualSeed,31)+c.charCodeAt(0))>>>0;const visualRandom=()=>((visualSeed=(Math.imul(visualSeed,1664525)+1013904223)>>>0)/4294967296);j.schedule=createArrivalSchedule(placement.placed.map(x=>x.ship),visualRandom);j.visualStart=state.time;j.phase='ARRIVING';}else if(action==='ACTIVATE'){const destinationPlacement=j.result==='ARRIVED'?safeJumpPlacement(state,f,j.destination):null;const placement=destinationPlacement??safeJumpPlacement(state,f,j.origin)??safeJumpPlacement(state,f,vec(0,0,f.team==='ALLY'?96:-96));if(!placement){j.phase='RETURN_PENDING';j.returnOnly=true;j.reason='활성화 위치 차단: 다음 준비 단계에 복귀 대기';continue;}if(!destinationPlacement){j.result='RETURNED';j.reason='활성화 위치 차단으로 복귀';}f.anchor.copy(placement.origin);f.destination.copy(f.anchor);for(const {ship,point} of placement.placed){ship.position.copy(point);const saved=j.members.find(m=>m.id===ship.id);if(saved)ship.rotation.copy(saved.rotation);ship.velocity.set(0,0,0);ship.propulsionForward=ship.propulsionVertical=ship.propulsionLateral=0;}j.phase=j.result==='RETURNED'?'FAILED':'COMPLETE';if(j.phase==='COMPLETE')j.completedTurnId=state.turnId;changeJumpField(state,f,true);if(j.result==='RETURNED'){setCombatPolicy(f,j.previousPolicy);f.movement=structuredClone(j.previousMovement);f.destination.copy(j.previousDestination);f.destinationIndex=j.previousIndex;}else setCombatPolicy(f,j.policy);resetLineOperation(f);}}
}
export function initialState(){
  const fleets=[fleet('A','ALLY',vec(-8,0,96),vec(-8,0,0),4),fleet('B','ALLY',vec(8,0,96),vec(8,0,0),4),fleet('E','ENEMY',vec(-8,0,-96),vec(-8,0,0),4),fleet('F','ENEMY',vec(8,0,-96),vec(8,0,0),4)];
  const names={ALLY:0,ENEMY:0},shipNames={};for(const f of fleets){f.displayName=nextFleetDisplayName(names,f.team);for(const unit of f.ships)unit.displayName=nextShipDisplayName(shipNames,f.team,unit.shipType);}
  for(const f of fleets){const forward=vec(0,0,f.team==='ALLY'?-1:1);f.rotation.copy(facing(forward,vec(0,1,0)));f.lastHorizontal.copy(vec(forward.x,0,forward.z).normalize());const points=slots(f);f.ships.forEach((s,i)=>{s.position.copy(points[i]);s.rotation.copy(f.rotation);});if(f.team==='ALLY')setDestination(f,null);}return {phase:'PREPARATION',time:0,remaining:CONFIG.duration,fleets,zones:createZones(),zoneMaximum:{ALLY:0,ENEMY:0},turnId:0,shotEffects:[],fxRequests:[],attackEvents:[],nextAttackId:1,combatStats:{},scores:{ALLY:0,ENEMY:0},scoreTicks:0,result:null,combat:null,reserves:[],purchaseResults:{},nextShipId:1,nextFleetId:1,displayFleetSerial:names,displayShipSerial:shipNames,preparationId:0,aiPrepared:-1,assetsAvailable:true,stalledDeployments:0};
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
const {purchaseShip,assignReserve,deployReserves}=createEconomy({ECONOMY_CONFIG,BATTLEFIELD,ShipSpatialIndex,axes,vec,ship,fleet,sizeForSpacing,slots,invalidateRoster,nextFleetDisplayName,nextShipDisplayName,getShipSpec:type=>balanceConfig?.shipSpecs?.get(type)});
export {purchaseShip,assignReserve,deployReserves};
function fleetFactoryForReserve(id,team){const position=vec(0,0,team==='ALLY'?96:-96),created=fleet(id,team,position,position,0);created.emptyDraft=true;setDestination(created,null);return created;}
export function prepareEnemyAI(state){
  if(state.phase!=='PREPARATION'||state.aiPrepared===state.preparationId)return;state.aiPrepared=state.preparationId;
  const enemyFleets=state.fleets.filter(f=>f.team==='ENEMY'&&f.ships.some(s=>s.alive)),fleet=enemyFleets[0];for(const current of enemyFleets){const ranked=(state.zones??ZONES).filter(z=>z.type!=='HOME').map(z=>{const center=z.min.clone().add(z.max).multiplyScalar(.5);return {z,center,score:(z.ownerFaction==='ENEMY'?0:3)-current.anchor.distanceTo(center)*.05};}).sort((a,b)=>b.score-a.score||a.z.id.localeCompare(b.z.id));if(ranked.length)setDestination(current,worldToNearestGrid(ranked[0].center));}
  const pending=state.reserves.filter(r=>r.team==='ENEMY'&&(r.status==='OWNED'||r.status==='ASSIGNED'));
  if((!pending.length||!fleet&&pending.length<4)&&state.scores.ENEMY>=ECONOMY_CONFIG.price&&state.scores.ENEMY+ECONOMY_CONFIG.price<SCORE_CONFIG.victory){const p=purchaseShip(state,'ENEMY',ECONOMY_CONFIG.typeId,'ai-'+state.preparationId);if(p.ok){let destination=fleet??state.fleets.find(f=>f.team==='ENEMY'&&f.emptyDraft);if(!destination){const id='ENEMY-F'+state.nextFleetId++;destination=fleetFactoryForReserve(id,'ENEMY');destination.displayName=nextFleetDisplayName(state.displayFleetSerial,'ENEMY');state.fleets.push(destination);invalidateRoster(state,destination);}assignReserve(state,'ENEMY',p.shipId,destination.id);}}
}
export function checkRecovery(state){
  if(state.result)return;const can=team=>state.scores[team]>=0||state.fleets.some(f=>f.team===team&&f.ships.some(s=>s.alive))||state.reserves.some(r=>r.team===team&&(r.status==='OWNED'||r.status==='ASSIGNED'))||state.scores[team]>=ECONOMY_CONFIG.price;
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
  let cruise=Infinity,verticalCruise=Infinity,acceleration=Infinity,verticalAcceleration=Infinity,brake=Infinity,count=0;const maneuverTypes=new Map();
  for(const ship of f.ships){if(!ship.alive)continue;count++;const c=ship.maneuver;const prior=maneuverTypes.get(c);if(prior===undefined||ship.forwardSpeed<prior)maneuverTypes.set(c,ship.forwardSpeed);cruise=Math.min(cruise,ship.forwardSpeed);verticalCruise=Math.min(verticalCruise,c.max_vertical_speed);acceleration=Math.min(acceleration,c.forward_acceleration);verticalAcceleration=Math.min(verticalAcceleration,c.vertical_acceleration);brake=Math.min(brake,c.normal_brake_deceleration??c.brake_deceleration);}
  f.maneuverLimitsRevision=revision;return f.cachedManeuverLimits=count?{cruise:.8*cruise,verticalCruise:.8*verticalCruise,acceleration:.8*acceleration,verticalAcceleration:.8*verticalAcceleration,brake,maneuverTypes}:null;
}
function directionalCruise(f,direction){
  const h=Math.hypot(direction.x,direction.z),y=direction.y;if(h<.01)return f.motionLimits.verticalCruise;let limit=Infinity;
  for(const [maneuver,speed] of f.motionLimits.maneuverTypes){const pitch=maneuver.max_pitch_radians??THREE.MathUtils.degToRad(maneuver.max_pitch_angle),theta=THREE.MathUtils.clamp(Math.atan2(y,h),-pitch,pitch),forwardFactor=h/Math.cos(theta),verticalFactor=Math.abs(y-h*Math.tan(theta));let allowed=Math.min(speed,speed/forwardFactor);if(verticalFactor>1e-8)allowed=Math.min(allowed,maneuver.max_vertical_speed/verticalFactor);limit=Math.min(limit,allowed);}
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
  if(!f.destinationIndex&&!active&&!tacticalStop)f.destination.copy(f.tactics.policy==='LINE'?lineOperation(f).a:f.anchor);const target=tacticalStop?(f.tacticalAnchor??f.anchor):(active?e.target:f.destination),delta=target.clone().sub(f.anchor),distance=delta.length(),fixed=!tacticalStop&&!active&&f.movement.policy==='MOVE',sameTarget=f.referenceTarget&&f.referenceTarget.distanceTo(target)<=.12;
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

const {makeBreakthroughPlan,updateBreakthrough,updateEncounters,COLUMN_STOP_CONFIG,updateSafety,updateLineOffsets,updateBreakthroughEvasion}=createTactics({vec,axes,CONFIG,ENCOUNTER_CONFIG,BATTLEFIELD,ShipSpatialIndex,insideBattlefield,effectiveSpacing,facing,rawSlots,fleetManeuverLimits,validPoint,chooseDefenseRotation,slots,resetEncounter,assignSlots,rawSlotsInOrder,segmentSphere,SPACING_LEVELS,lineOperation,lineDistanceSq,lineLimit,getBalance:()=>balanceConfig});
export {makeBreakthroughPlan,updateBreakthrough,COLUMN_STOP_CONFIG,updateBreakthroughEvasion};
const {updateAimTargets,aimFromBase,planCombatMoves,updateAimProgress,updateCombatMoveProgress}=createCombatManeuver({CONFIG,ENCOUNTER_CONFIG,vec,getRoster,lineOperation,lineDistanceSq,getBalance:()=>balanceConfig});
export {aimFromBase};

const {resolveShipCollisions}=createMovementCollision({vec,segmentSphere});
export {resolveShipCollisions};
const {COOPERATION,updateCooperation,updateRecovery}=createCooperation({vec,axes,BATTLEFIELD,CONFIG,segmentSphere,pointKey,getRoster});
export {updateCooperation};
function addProfile(state,key,start){if(start!==null)state.profile.ms[key]=(state.profile.ms[key]||0)+(performance.now()-start);}
const {combatTick,allocateVisualDamage}=createCombatResolution({ShipSpatialIndex,findFirstContact,findFirstCompoundContact,addProfile,invalidateAliveChange,SCORE_CONFIG,scoreZones,updateZones});
export {allocateVisualDamage};
export function step(state,dt=CONFIG.dt){
  if(state.phase!=='RUNNING')return;
  advanceFleetJumps(state);const all=getRoster(state).liveShips,snapshot=state.positionSnapshot??=new Map();for(const ship of all){let point=snapshot.get(ship.id);if(!point)snapshot.set(ship.id,point=vec());point.copy(ship.position);}for(const id of snapshot.keys())if(!state.roster.shipById.get(id)?.alive)snapshot.delete(id);
  const profileStart=state.profile?performance.now():null;
  const movementIndex=state.movementIndex?state.movementIndex.rebuild(all,snapshot):(state.movementIndex=new ShipSpatialIndex(all,snapshot));movementIndex.rosterVersion=state.rosterVersion??0;movementIndex.columnMaxSpeed=Math.max(CONFIG.shipSpeed,...all.map(s=>Math.max(s.velocity.length(),(s.forwardSpeed??CONFIG.shipSpeed))));addProfile(state,'movementIndex',profileStart);
  for(const f of state.fleets){if(f.tactics.policy!=='BREAKTHROUGH'){f.assembly=null;continue;}const revision=f.formationRevision??0;if(f.assembly?.formationRevision!==revision||f.assembly?.tacticRevision!==f.tactics.revision){f.assembly={formationRevision:revision,tacticRevision:f.tactics.revision,phase:'ASSEMBLE',readyTime:0};f.tacticalStopActive=false;f.tacticalAnchor=null;f.slotVelocityHistory=null;}}
  for(const fleet of state.fleets)beginSlotRead(fleet);
  const encounterStart=state.profile?performance.now():null;updateEncounters(state,dt,movementIndex);addProfile(state,'encounters',encounterStart);
  const evasionStart=state.profile?performance.now():null;updateBreakthroughEvasion(state,movementIndex,snapshot);addProfile(state,'evasion',evasionStart);
  const aimSearchStart=state.profile?performance.now():null;updateAimTargets(state,movementIndex,snapshot);addProfile(state,'aimSearch',aimSearchStart);
  for(const fleet of state.fleets)beginSlotRead(fleet);
  const safetyStart=state.profile?performance.now():null;updateSafety(state,movementIndex,snapshot,dt);addProfile(state,'safety',safetyStart);
  for(const fleet of state.fleets)beginSlotRead(fleet);
  for(const f of state.fleets){if(f.jump&&['IN_TRANSIT','ARRIVING','ARRIVAL_PENDING','ACTIVATION_PENDING','RETURN_PENDING','RETURN_WAIT'].includes(f.jump.phase)){f.preparedMovement=null;continue;}f.motionTime=(f.motionTime||0)+dt;moveAnchor(f,dt);if(!f.motionLimits){f.preparedMovement=null;continue;}if(f.tactics.policy!=='COLUMN')updateColumnPath(f,false);const lineStart=state.profile?performance.now():null;updateLineOffsets(f,state,movementIndex,snapshot);addProfile(state,'lineOffsets',lineStart);const points=f.tactics.policy==='COLUMN'?constrainedColumnSlots(f):slots(f);const aliveIndices=f.ships.map((ship,i)=>ship.alive?i:-1).filter(i=>i>=0);f.motionSlotError=Math.max(0,...aliveIndices.filter(i=>f.tactics.policy!=='COLUMN'||f.ships[i].id!==f.columnLeaderId).map(i=>f.ships[i].position.distanceTo(f.ships[i].motionOwner==='COMBAT'&&f.ships[i].combatMove?f.ships[i].combatMove.goal:points[i])));
    const basePoints=f.tactics.policy==='LINE'&&f.encounter.active&&f.encounter.lineOffsets?.size?points.map((point,i)=>{const offset=f.encounter.lineOffsets.get(f.ships[i].id);return offset?point.clone().sub(offset):point;}):points;const slotVelocities=formationSlotVelocities(f,basePoints,dt);f.slotReferenceVelocities=slotVelocities;
    f.preparedMovement={points,aliveIndices,slotVelocities};f.ships.forEach((ship,i)=>{if(!ship.alive)return;const pathAuthority=f.tactics.policy==='COLUMN'&&ship.id===f.columnLeaderId,mustProgress=pathAuthority&&!!f.destinationIndex&&!f.referenceArrived&&!f.safetyStop;Object.assign(ship.baseIntent??={}, {reference:pathAuthority?ship.position:points[i],pathAuthority,mustProgress,mustAssemble:f.assembly?.phase==='ASSEMBLE'||f.jump?.phase==='CHARGING',mainTravel:ship.propulsionMode==='MAIN'&&(ship.position.distanceToSquared(points[i])>16||slotVelocities[i].lengthSq()>(ship.maneuver?.max_auxiliary_speed??ship.forwardSpeed*.3)**2),mustFace:f.encounter?.breakthrough?.phase==='FORMATION'&&f.assembly?.phase==='READY',safety:f.tactics.policy==='COLUMN'&&(f.safetyStop||f.columnGoalBlocked)&&f.columnMode!=='HOLD'||f.tactics.policy==='LINE'&&f.safetyStop&&!f.encounter.lineEngaged,pathReturning:pathAuthority&&!!f.columnPath?.returning,pathFolded:f.tactics.policy==='COLUMN'&&!!f.columnFoldedIds?.has(ship.id)});(ship.normalTarget??=vec()).copy(points[i]);});
    if(slotVelocities){const tracked=aliveIndices.filter(i=>f.tactics.policy!=='COLUMN'||f.ships[i].id!==f.columnLeaderId);f.formationRatio=tracked.length?tracked.filter(i=>f.ships[i].position.distanceTo(points[i])<=.8&&f.ships[i].velocity.distanceTo(slotVelocities[i])<=.5&&!f.ships[i].yieldState&&!f.columnFoldedIds?.has(f.ships[i].id)).length/tracked.length:1;}
  }
  updateCooperation(state,movementIndex,snapshot,dt);updateRecovery(state,movementIndex,snapshot,dt);planCombatMoves(state,all,movementIndex,snapshot,{battlefield:BATTLEFIELD,spacing:CONFIG.spacing,segmentSphere});
  for(const f of state.fleets){if(!f.preparedMovement||!f.motionLimits)continue;const {points,aliveIndices,slotVelocities}=f.preparedMovement;const breakthrough=f.encounter.breakthrough;if(breakthrough?.phase==='CHARGE'&&f.ships.some(ship=>ship.alive&&(ship.yieldState||ship.recoveryCommand||ship.blockedBy))){breakthrough.phase='FORMATION';breakthrough.readyTime=0;}
    f.ships.forEach((s,i)=>{
      if(!s.alive)return;if(s.aimRecoveryPolicy!==f.tactics.policy){s.aimRecoveryPolicy=f.tactics.policy;s.aimRecoveryActive=false;s.aimRecoveryStage=0;s.aimRecoveryTarget=null;s.aimPlannedRevision=undefined;}
      const {target,recovery,separating,owner}=selectMoveTarget(f,s,points[i],snapshot);const aimTarget=state.roster.liveShipById.get(s.aimTargetId),aimTargetValid=s.jumpState!=='CHARGING'&&!!aimTarget&&state.roster.teamByFleet.get(aimTarget.fleetId)!==f.team&&s.weapons.some(w=>s.position.distanceToSquared(aimTarget.position)<=(w.range??CONFIG.weaponRange)**2);const motion=resolveMotion({f,s,i,slotVelocities,target,recovery,separating,owner,snapshot,dt,vec,choosePropulsion,aimTargetValid});
      let face=f.jump?.phase==='CHARGING'?jumpFacing(f,s):vec(0,0,1).applyQuaternion(f.rotation);
      if(f.tactics.policy==='POINT_DEFENSE'&&f.jump?.phase!=='CHARGING'){
        const radial=points[i].clone().sub(f.anchor);radial.y=0;
        if(radial.lengthSq()>1e-8)face=radial.normalize();
      }
      let up=vec(0,1,0);if(Math.abs(face.clone().normalize().dot(up))>.999)up=vec(1,0,0);
      const base=facing(face.clone().normalize(),up),aimStart=state.profile?performance.now():null,aimRotation=s.aimPermitted?aimFromBase(s,base,snapshot.get(s.id),true,Math.PI):null;updateAimProgress(s,aimRotation,state.time);addProfile(state,'aimPlan',aimStart);
    executeMotion({s,target,face,aimRotation,snapshot,dt,steerShip,motion});
      s.position.clamp(vec(BATTLEFIELD.min.x,BATTLEFIELD.min.y,BATTLEFIELD.min.z),vec(BATTLEFIELD.max.x,BATTLEFIELD.max.y,BATTLEFIELD.max.z));
    });
  }
  const collisionStart=state.profile?performance.now():null,priority=new Map(state.fleets.flatMap(f=>f.ships.map((s,i)=>{const slot=f.tactics.policy==='COLUMN'?columnLayout(f).byId.get(s.id):null;return [s.id,{group:slot?slot.ix+','+slot.iy:s.id,rank:slot?slot.rank:i}];})));resolveShipCollisions(all,movementIndex,snapshot,priority,state.roster.orderedLiveShips);addProfile(state,'movementCollision',collisionStart);
  for(const ship of all)updateCombatMoveProgress(ship,state.time,dt);
  for(const f of state.fleets){
    beginSlotRead(f);if(f.jump&&['IN_TRANSIT','ARRIVING','RETURN_PENDING','RETURN_WAIT'].includes(f.jump.phase))continue;if(f.tactics.policy==='COLUMN'){updateColumnPath(f);const path=f.columnPath,leader=columnLeader(f);if(path?.points.length&&leader){const layout=columnLayout(f),sample=sampleColumnPath(path,layout.maxRank*SPACING_LEVELS[f.spacingLevels.z]*layout.scale/2),previous=f.anchor.clone();f.anchor.copy(sample.position);f.velocity.copy(f.anchor).sub(previous).divideScalar(dt);f.rotation.copy(sample.frame);f.referenceArrived=leader.motionOwner==='BASE'&&!!f.columnGoal&&leader.position.distanceTo(f.columnGoal)<.3&&leader.velocity.length()<.5&&f.anchor.distanceTo(f.destination)<.8;}}
    if(f.tactics.policy==='COLUMN'&&f.safetyStop&&f.columnMode==='BRAKE'&&f.velocity.length()<=.1&&f.ships.filter(s=>s.alive).every(s=>s.velocity.length()<=.1))f.columnMode='HOLD';
    const goals=f.tactics.policy==='COLUMN'?slots(f,true):(f.preparedMovement?.points??slots(f)),alive=f.ships.map((s,i)=>({s,i})).filter(({s})=>s.alive);if(f.assembly?.phase==='ASSEMBLE'){const tolerance=Math.max(.8,.25*effectiveSpacing(f.spacingLevels.x,'BREAKTHROUGH')*(f.formationAssignment?.scale??1)),ready=!!f.tacticalAnchor&&alive.length>0&&alive.every(({s,i})=>s.position.distanceTo(goals[i])<=tolerance&&s.velocity.distanceTo(f.slotReferenceVelocities[i])<=.5&&!s.yieldState&&!s.blockedBy&&!s.recoveryCommand);f.assembly.readyTime=ready?f.assembly.readyTime+dt:0;if(f.assembly.readyTime>=.3){f.assembly.phase='READY';f.tacticalStopActive=false;f.tacticalAnchor=null;f.slotVelocityHistory=null;}}const settled=f.referenceArrived&&f.movement.policy==='MOVE'&&alive.length>0&&alive.every(({s,i})=>s.position.distanceTo(goals[i])<=.8&&s.velocity.length()<=.5);
    f.formationSettleTime=settled?(f.formationSettleTime||0)+dt:0;f.arrived=settled&&f.formationSettleTime>=.5;
  }
  for(const fleet of state.fleets){if(fleet.jump?.phase==='CHARGING'&&(state.turnTick??0)%30===0){const check=jumpReadiness(fleet);fleet.jump.ready=check.ready;fleet.jump.preparationReason=check.reason;}endSlotRead(fleet);}
  const combatStart=state.profile?performance.now():null;combatTick(state,all,dt);addProfile(state,'combatTotal',combatStart);if(state.profile)state.profile.ticks++;
  if(!state.result)checkRecovery(state);
  state.turnTick=(state.turnTick??0)+1;state.time+=dt;state.remaining=Math.max(0,state.remaining-dt);if(state.phase==='RUNNING'&&state.remaining<=1e-9){state.remaining=0;state.phase='PREPARATION';state.preparationId++;}
}
export function start(state){if(state.phase!=='PREPARATION')return;const newTurn=state.remaining<=0||state.time===0;if(newTurn){if(state.remaining<=0)state.remaining=CONFIG.duration;state.turnId=(state.turnId??0)+1;state.turnTick=0;for(const f of state.fleets){if(f.jump?.phase==='DECLARED')startJump(state,f);else if(f.jump?.phase==='RETURN_PENDING'){f.jump.phase='RETURN_WAIT';f.jump.returnOnly=true;}}}rebuildRoster(state);for(const f of state.fleets)f.aimCandidates=null;state.phase='RUNNING';}
