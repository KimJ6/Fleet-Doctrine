import * as THREE from 'three';
export function createNavigation({CONFIG,BATTLEFIELD,axes,vec,facing}){
const NAVIGATION_CONFIG=Object.freeze({positionGain:1,verticalGain:1,arrival:.15,reverseEnterDistance:2,reverseExitDistance:2.4,reverseEnterDot:-.6,reverseExitDot:-.3,turnLimit:Math.PI*.48});
const RAY_TURN_SCALE=.5,DRIFT_TAU=.25,driftPrevious=vec(),driftDirection=vec();
const wrapAngle=a=>Math.atan2(Math.sin(a),Math.cos(a));
const approach=(a,b,step)=>a+THREE.MathUtils.clamp(b-a,-step,step);
function navigateShip(ship,target,{mode='STOP',targetVelocity=null,face=null,aimRotation=null,speedLimit=ship.forwardSpeed,compositeLimit=ship.forwardSpeed,accelerationLimit=Infinity,brakeLimit=Infinity,correctionRadius=0}={}){
  const c=ship.maneuver;if(!c)throw new Error('함선 기동 설정이 없습니다: '+ship.id);
  if(mode==='BRAKE'){const e=new THREE.Euler().setFromQuaternion(ship.rotation,'YXZ');return {mode,forward:0,verticalReference:0,yaw:e.y,pitch:e.x,roll:e.z};}
  if(mode==='HOLD'){const e=new THREE.Euler().setFromQuaternion(ship.rotation,'YXZ');const desired=aimRotation?new THREE.Euler().setFromQuaternion(aimRotation,'YXZ'):face&&face.lengthSq()>1e-8?new THREE.Euler().setFromQuaternion(facing(face.clone().normalize(),Math.abs(face.clone().normalize().y)>.999?vec(1,0,0):vec(0,1,0)),'YXZ'):e;return {mode,forward:0,verticalReference:0,yaw:desired.y,pitch:THREE.MathUtils.clamp(desired.x,-THREE.MathUtils.degToRad(c.max_pitch_angle),THREE.MathUtils.degToRad(c.max_pitch_angle)),roll:THREE.MathUtils.clamp(desired.z,-THREE.MathUtils.degToRad(c.max_roll_angle),THREE.MathUtils.degToRad(c.max_roll_angle)),accelerationLimit,brakeLimit,compositeLimit};}if(mode!=='TRACK'&&mode!=='STOP')throw new Error('항법 목표 모드가 올바르지 않습니다.');
  const delta=target.clone().sub(ship.position),distance=delta.length(),forward=vec(0,0,1).applyQuaternion(ship.rotation),e=new THREE.Euler().setFromQuaternion(ship.rotation,'YXZ');
  const navigation=ship.navigationState||(ship.navigationState={reverse:false}),rearDot=distance>1e-9?delta.dot(forward)/distance:0;
  const reverse=mode==='STOP'&&(navigation.reverse?distance<NAVIGATION_CONFIG.reverseExitDistance&&rearDot<NAVIGATION_CONFIG.reverseExitDot:distance<NAVIGATION_CONFIG.reverseEnterDistance&&rearDot<NAVIGATION_CONFIG.reverseEnterDot);navigation.reverse=reverse;
  const reference=delta.clone().multiplyScalar(mode==='TRACK'&&correctionRadius>0&&distance>0?Math.max(0,1-correctionRadius/distance)*NAVIGATION_CONFIG.positionGain:NAVIGATION_CONFIG.positionGain);if(mode==='TRACK'&&targetVelocity)reference.add(targetVelocity);reference.clampLength(0,speedLimit);
  const horizontal=Math.hypot(reference.x,reference.z);let yaw=e.y,pitch=0,roll=0;
  if((mode==='TRACK'?reference.lengthSq()>1e-8:distance>NAVIGATION_CONFIG.arrival)&&!reverse){if(horizontal>1e-6){yaw=Math.atan2(reference.x,reference.z);pitch=THREE.MathUtils.clamp(-Math.atan2(reference.y,Math.max(horizontal,.001)),-THREE.MathUtils.degToRad(c.max_pitch_angle),THREE.MathUtils.degToRad(c.max_pitch_angle));}}
  else if(aimRotation||face){const desired=aimRotation?new THREE.Euler().setFromQuaternion(aimRotation,'YXZ'):new THREE.Euler().setFromQuaternion(facing(face.clone().normalize(),vec(0,1,0)),'YXZ');yaw=desired.y;pitch=THREE.MathUtils.clamp(desired.x,-THREE.MathUtils.degToRad(c.max_pitch_angle),THREE.MathUtils.degToRad(c.max_pitch_angle));roll=THREE.MathUtils.clamp(desired.z,-THREE.MathUtils.degToRad(c.max_roll_angle),THREE.MathUtils.degToRad(c.max_roll_angle));}
  const yawError=wrapAngle(yaw-e.y),along=delta.dot(forward),braking=Math.sqrt(Math.max(0,2*Math.min(c.normal_brake_deceleration??c.brake_deceleration,brakeLimit)*Math.max(0,Math.abs(along)-NAVIGATION_CONFIG.arrival)));
  const horizontalForward=forward.x*forward.x+forward.z*forward.z,forwardRequest=horizontalForward>1e-6?Math.max(0,(reference.x*forward.x+reference.z*forward.z)/horizontalForward):0;let request=mode==='TRACK'?THREE.MathUtils.clamp(forwardRequest,0,speedLimit):distance<NAVIGATION_CONFIG.arrival?0:reverse?-Math.min(c.max_reverse_speed,braking):Math.min(speedLimit,braking,distance*NAVIGATION_CONFIG.positionGain,forwardRequest,speedLimit*Math.max(0,Math.cos(yawError))**2);
  if(!reverse&&(Math.abs(yawError)>NAVIGATION_CONFIG.turnLimit||horizontal<.01))request=0;
  return {mode,forward:request,verticalReference:reference.y,yaw,pitch,roll,accelerationLimit,brakeLimit,speedLimit,compositeLimit,distance,correctionRadius};
}
function integrateManeuver(ship,command,dt){
  const c=ship.maneuver,e=new THREE.Euler().setFromQuaternion(ship.rotation,'YXZ'),speedLimit=ship.forwardSpeed; if(command.mode==='HOLD'&&!ship.propulsionForward&&!ship.propulsionVertical&&!ship.yawVelocity&&!ship.pitchVelocity&&!ship.rollVelocity&&Math.abs(wrapAngle(command.yaw-e.y))<1e-8&&Math.abs(command.pitch-e.x)<1e-8&&Math.abs(command.roll-e.z)<1e-8){ship.velocity.set(0,0,0);ship.boundaryLimited=false;return;}
  const turnScale=ship.activeRayCount>0?RAY_TURN_SCALE:1,previousVelocity=driftPrevious.copy(ship.velocity);
  const rotateAxis=(axis,velocityName,target,maxRate,accel,wrapped=false)=>{
    if(command.mode!=='BRAKE'){maxRate*=turnScale;accel*=turnScale;}
    const error=wrapped?wrapAngle(target-e[axis]):target-e[axis],current=ship[velocityName]||0,desired=command.mode==='BRAKE'?0:Math.sign(error)*Math.min(maxRate,Math.sqrt(2*accel*Math.abs(error))),next=approach(current,desired,accel*dt);let change=(current+next)*.5*dt;
    if(command.mode!=='BRAKE'&&Math.abs(error)<.001&&Math.abs(current)<=accel*dt&&Math.abs(next)<=accel*dt){change=error;ship[velocityName]=0;}else ship[velocityName]=next;
    e[axis]+=change;
  };
  rotateAxis('y','yawVelocity',command.yaw,c.max_yaw_rate,c.max_yaw_acceleration??3.2,true);
  rotateAxis('x','pitchVelocity',command.pitch,c.max_pitch_rate,c.max_pitch_acceleration??2);
  rotateAxis('z','rollVelocity',command.roll,c.max_roll_rate,c.max_roll_acceleration??2);
  const pitchLimit=THREE.MathUtils.degToRad(c.max_pitch_angle),rollLimit=THREE.MathUtils.degToRad(c.max_roll_angle);
  e.x=THREE.MathUtils.clamp(e.x,-pitchLimit,pitchLimit);e.z=THREE.MathUtils.clamp(e.z,-rollLimit,rollLimit);
  if(Math.abs(e.x)>=pitchLimit&&Math.sign(e.x)===Math.sign(ship.pitchVelocity))ship.pitchVelocity=0;if(Math.abs(e.z)>=rollLimit&&Math.sign(e.z)===Math.sign(ship.rollVelocity))ship.rollVelocity=0;ship.rotation.setFromEuler(e);
  if(command.mode==='HOLD'&&!ship.propulsionForward&&!ship.propulsionVertical&&ship.velocity.lengthSq()<1e-12){ship.boundaryLimited=false;return;}
  const forward=vec(0,0,1).applyQuaternion(ship.rotation),previousForward=ship.propulsionForward||0,previousVertical=ship.propulsionVertical||0;let requested=command.forward,current=previousForward;if(current*requested<0)requested=0;
  let rate=Math.abs(requested)<Math.abs(current)?(command.mode==='BRAKE'?c.brake_deceleration:(c.normal_brake_deceleration??c.brake_deceleration)):requested<0?c.reverse_acceleration:c.forward_acceleration;if(command.mode!=='BRAKE'&&requested>=0)rate=Math.min(rate,Math.abs(requested)<Math.abs(current)?command.brakeLimit??Infinity:command.accelerationLimit??Infinity);current=approach(current,requested,rate*dt);ship.propulsionForward=THREE.MathUtils.clamp(current,-c.max_reverse_speed,speedLimit);
  let vertical=command.mode==='BRAKE'||command.mode==='HOLD'?0:THREE.MathUtils.clamp(command.verticalReference-forward.y*ship.propulsionForward,-c.max_vertical_speed,c.max_vertical_speed);const currentVertical=ship.propulsionVertical||0;if(currentVertical*vertical<0)vertical=0;const verticalBraking=Math.abs(vertical)<Math.abs(currentVertical),verticalRate=command.mode==='BRAKE'?c.brake_deceleration:Math.min(verticalBraking?(c.normal_brake_deceleration??c.brake_deceleration):c.vertical_acceleration,verticalBraking?command.brakeLimit??Infinity:command.accelerationLimit??Infinity);ship.propulsionVertical=approach(currentVertical,vertical,verticalRate*dt);if(command.mode!=='BRAKE'){const df=ship.propulsionForward-previousForward,dv=ship.propulsionVertical-previousVertical,change=Math.hypot(df,dv),slowing=Math.hypot(ship.propulsionForward,ship.propulsionVertical)<Math.hypot(previousForward,previousVertical),limit=(slowing?command.brakeLimit??Infinity:command.accelerationLimit??Infinity)*dt;if(change>limit){ship.propulsionForward=previousForward+df*limit/change;ship.propulsionVertical=previousVertical+dv*limit/change;}}
  ship.velocity.copy(forward).multiplyScalar(ship.propulsionForward);ship.velocity.y+=ship.propulsionVertical;const desiredSpeed=ship.velocity.length(),oldSpeed=previousVelocity.length(),driftEligible=(command.mode==='TRACK'||command.mode==='STOP'&&(command.distance??0)>.3)&&ship.propulsionForward>0&&!ship.collisionLimited&&!ship.boundaryLimited&&!ship.yieldState&&!ship.recoveryCommand&&desiredSpeed>.1&&oldSpeed>.1;if(driftEligible){previousVelocity.multiplyScalar(1/oldSpeed);const direction=driftDirection.copy(ship.velocity).multiplyScalar(1/desiredSpeed);if(previousVelocity.dot(direction)>0){const weight=command.mode==='STOP'?Math.min(1,Math.max(0,((command.distance??0)-.3)/1.7)):command.correctionRadius>0?.25:1,lag=Math.exp(-dt/DRIFT_TAU)*weight;ship.velocity.copy(direction.multiplyScalar(1-lag).addScaledVector(previousVelocity,lag).normalize()).multiplyScalar(desiredSpeed);}}const cap=Math.min(speedLimit,command.compositeLimit??speedLimit),length=ship.velocity.length();if(length>cap&&length>0){const scale=cap/length;ship.propulsionForward*=scale;ship.propulsionVertical*=scale;ship.velocity.multiplyScalar(scale);}let fraction=1;for(const axis of axes){const delta=ship.velocity[axis]*dt;if(delta>0)fraction=Math.min(fraction,Math.max(0,(BATTLEFIELD.max[axis]-ship.position[axis])/delta));else if(delta<0)fraction=Math.min(fraction,Math.max(0,(BATTLEFIELD.min[axis]-ship.position[axis])/delta));}ship.position.addScaledVector(ship.velocity,dt*fraction);if(fraction<1){ship.velocity.multiplyScalar(fraction);ship.propulsionForward*=fraction;ship.propulsionVertical*=fraction;}ship.boundaryLimited=fraction<1;
  const diagnostic=ship.maneuverCommand||(ship.maneuverCommand={});Object.assign(diagnostic,{mode:command.mode,forward:requested,vertical,yaw:command.yaw,pitch:command.pitch,roll:command.roll});
}
function steerShip(ship,target,dt,options={}){
  integrateManeuver(ship,navigateShip(ship,target,options),dt);
}
// Planning uses the same step on an isolated state. The original ship and command remain unchanged.
function cloneManeuverState(ship){
  return {id:ship.id,position:ship.position.clone(),velocity:ship.velocity.clone(),rotation:ship.rotation.clone(),activeRayCount:ship.activeRayCount||0,collisionLimited:ship.collisionLimited,boundaryLimited:ship.boundaryLimited,forwardSpeed:ship.forwardSpeed,maneuver:ship.maneuver,propulsionForward:ship.propulsionForward||0,propulsionVertical:ship.propulsionVertical||0,yawVelocity:ship.yawVelocity||0,pitchVelocity:ship.pitchVelocity||0,rollVelocity:ship.rollVelocity||0,navigationState:ship.navigationState?{...ship.navigationState}:undefined};
}
function predictManeuver(ship,target,ticks,options={}){
  if(!Number.isSafeInteger(ticks)||ticks<0)throw new Error('예측 틱이 올바르지 않습니다.');
  const predicted=cloneManeuverState(ship);for(let i=0;i<ticks;i++)steerShip(predicted,target,CONFIG.dt,options);return predicted;
}
return {NAVIGATION_CONFIG,navigateShip,integrateManeuver,steerShip,cloneManeuverState,predictManeuver};
}
