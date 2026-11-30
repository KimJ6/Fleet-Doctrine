import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { CONFIG, COMMAND_GRID, BATTLEFIELD, ZONES, SCORE_CONFIG, zoneCounts, gridToWorld, worldToNearestGrid, insideBattlefield, setDestination, setMovementPolicy, setPatrolRoute, setCombatPolicy, setDefenseAnchor, ECONOMY_CONFIG, configureBalance, createEmptyFleet, purchaseShip, assignReserve, deployReserves, prepareEnemyAI, checkRecovery, initialState, slots, grid, dimensions, validateSize, sizeForSpacing, step, start } from './simulation.js?v=ui-20261130f';
import { approximateMoveBatch } from './ship-rig-adapter.js?v=groups-20261129a';
import { loadShipViews } from './ship-view.js?v=ui-20261130f';
import { loadBalance } from './balance.js?v=command-20261130d';
import { createBattleCombat } from './weapon-combat.js?v=ui-20261130f';
import { createEffects } from './effects.js?v=command-20261130d';
import { createCameraInput } from './camera-input.js?v=refactor-20261127c';
import { createStatusUI, fleetActivity } from './status-ui.js?v=ui-20261130f';


const $ = id => document.getElementById(id);

const initialization={phase:'LOADING_DATA',error:''};
let balance=null,balanceError='';try{balance=await loadBalance(CONFIG.dt);configureBalance(balance);initialization.phase='LOADING_ASSETS';}catch(e){balanceError=e.message;initialization.phase='ERROR';initialization.error=e.message;}
const state=initialState();
if(new URLSearchParams(location.search).get('profile')==='1')state.profile={ticks:0,shots:0,frames:0,ms:{},frameIntervals:[],frameSummary:null,wallMs:0,cappedMs:0,droppedStepMs:0};
// Explicit opt-in benchmark scene; uses normal model, rig, weapon and rendering paths.
if(state.profile&&new URLSearchParams(location.search).get('stress')==='64'){
  for(const [index,f] of state.fleets.entries()){
    const prototype=f.ships[0];f.ships=Array.from({length:16},(_,i)=>({...prototype,id:f.id+'-stress-'+(i+1),position:new THREE.Vector3(),velocity:new THREE.Vector3(),rotation:f.rotation.clone(),weapons:[]}));
    f.anchor.set(index%2===0?-15:15,0,f.team==='ALLY'?30:-30);f.spacingLevels={x:'tight',y:'tight',z:'tight'};f.size.copy(sizeForSpacing(f.ships.length,f.spacingLevels));setCombatPolicy(f,'LINE');
    slots(f).forEach((point,i)=>f.ships[i].position.copy(point));
  }
}
const friendly = state.fleets.filter(f => f.team === 'ALLY');
let prepareUnitView=null, purchaseCounter=0;state.rayEffects=[];
let selected = friendly[0];
let draft = null;
let manualPaused=false,fleetPanelOpen=true;
const tacticLabels={COLUMN:'단종진',LINE:'일자진',BREAKTHROUGH:'어린진',POINT_DEFENSE:'원형진'};
const tacticDescriptions={COLUMN:'종렬로 이동하며 경로가 막히면 정지하고, 경로가 열리면 재개합니다.',LINE:'적을 향해 전면을 전개하고 교전합니다.',BREAKTHROUGH:'어린진을 형성해 전방의 적 진형을 돌파합니다.',POINT_DEFENSE:'조우 시 거점에 구형 진형을 구축합니다.'};
const viewport=$('viewport');
if(!state.profile){$('zoom-debug').hidden=true;$('debug-target').hidden=true;}
const viewportSize=()=>({width:Math.max(1,viewport.clientWidth),height:Math.max(1,viewport.clientHeight)});
let activeCamera;
let pickingCamera;
const renderer = new THREE.WebGLRenderer({antialias:true});
renderer.setPixelRatio(Math.min(devicePixelRatio,2)); renderer.setSize(viewportSize().width,viewportSize().height); renderer.outputColorSpace=THREE.SRGBColorSpace;
viewport.prepend(renderer.domElement);
const scene=new THREE.Scene();scene.background=new THREE.Color(0x080e1b);
const camera=new THREE.PerspectiveCamera(45,viewportSize().width/viewportSize().height,0.1,1000);camera.position.set(48,40,65);
activeCamera=camera; pickingCamera=new THREE.OrthographicCamera(-75,75,75,-75,0.1,1000);
const orbit=new OrbitControls(camera,renderer.domElement);orbit.enableDamping=true;orbit.target.set(0,0,4);orbit.minDistance=4;orbit.maxDistance=160;orbit.mouseButtons.LEFT=THREE.MOUSE.ROTATE;orbit.mouseButtons.MIDDLE=THREE.MOUSE.PAN;orbit.mouseButtons.RIGHT=null;
const {cameraKeys,moveCamera}=createCameraInput({camera,orbit,isPicking:()=>!!draft});
scene.add(new THREE.HemisphereLight(0xddeaff,0x44536c,2));const light=new THREE.DirectionalLight(0xffffff,2.2);light.position.set(-20,40,30);scene.add(light);
const defenseMarker=new THREE.Mesh(new THREE.OctahedronGeometry(1),new THREE.MeshBasicMaterial({color:0xb8ff91,wireframe:true,depthTest:false}));defenseMarker.renderOrder=3;scene.add(defenseMarker);

const lineMaterial=new THREE.LineBasicMaterial({color:0x51b7a2});const lineGeometry=new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(),new THREE.Vector3()]);const route=new THREE.Line(lineGeometry,lineMaterial);scene.add(route);
const views=new Map(), rigs=new Map();
for(const zone of ZONES){const size=zone.max.clone().sub(zone.min),center=zone.min.clone().add(zone.max).multiplyScalar(.5);const box=new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(size.x,size.y,size.z)),new THREE.LineBasicMaterial({color:zone.multiplier===2?0xc69b51:0x3d7388,transparent:true,opacity:.36}));box.position.copy(center);scene.add(box);}

const battleCombat=createBattleCombat({rigs,balance,approximateMoveBatch});

const setError=text=>{$('error').textContent=text};
const battleSize = new THREE.Vector3(BATTLEFIELD.max.x-BATTLEFIELD.min.x, BATTLEFIELD.max.y-BATTLEFIELD.min.y, BATTLEFIELD.max.z-BATTLEFIELD.min.z);
const battleBox = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(...battleSize.toArray())),new THREE.LineBasicMaterial({color:0x304c65,transparent:true,opacity:0.55}));
battleBox.position.set((BATTLEFIELD.min.x+BATTLEFIELD.max.x)/2,(BATTLEFIELD.min.y+BATTLEFIELD.max.y)/2,(BATTLEFIELD.min.z+BATTLEFIELD.max.z)/2);scene.add(battleBox);
const pickGrid = new THREE.GridHelper(120,15,0x527b91,0x263d50);pickGrid.visible=false;scene.add(pickGrid);
const pickMarker = new THREE.Mesh(new THREE.PlaneGeometry(8,8),new THREE.MeshBasicMaterial({color:0x51b7a2,transparent:true,opacity:.25,side:THREE.DoubleSide,depthWrite:false}));pickMarker.visible=false;pickMarker.renderOrder=3;const pickOutline=new THREE.LineSegments(new THREE.EdgesGeometry(pickMarker.geometry),new THREE.LineBasicMaterial({color:0x71d8cc,depthTest:false}));pickOutline.renderOrder=4;pickMarker.add(pickOutline);scene.add(pickMarker);
const pickBandMaterial=new THREE.MeshBasicMaterial({color:0x51b7a2,transparent:true,opacity:.10,side:THREE.DoubleSide,depthWrite:false});const pickColumn=new THREE.Mesh(new THREE.PlaneGeometry(8,120),pickBandMaterial),pickRow=new THREE.Mesh(new THREE.PlaneGeometry(120,8),pickBandMaterial);pickColumn.rotation.y=pickRow.rotation.y=Math.PI/2;pickColumn.visible=pickRow.visible=false;scene.add(pickColumn,pickRow);
const pickGuide = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(),new THREE.Vector3()]),new THREE.LineBasicMaterial({color:0xffd46a,depthTest:false}));pickGuide.visible=false;pickGuide.renderOrder=3;scene.add(pickGuide);
const pickRay = new THREE.Raycaster(),pickNdc = new THREE.Vector2(),pickPlane = new THREE.Plane(),pickWorld = new THREE.Vector3();
function resizePickingCamera(){
  const aspect=viewportSize().width/viewportSize().height,half=75;pickingCamera.left=-half*aspect;pickingCamera.right=half*aspect;pickingCamera.top=half;pickingCamera.bottom=-half;pickingCamera.updateProjectionMatrix();
}
function setPickingView(){
  if(!draft)return;resizePickingCamera();
  if(draft.phase==='PICK_XZ'){
    const a=selected.anchor,c=draft.xzCenter||{x:a.x,z:a.z};pickingCamera.position.set(c.x,300,c.z);pickingCamera.up.set(0,0,-1);pickingCamera.lookAt(c.x,0,c.z);
    pickGrid.rotation.set(0,0,0);pickGrid.position.set(0,0,0);pickMarker.rotation.set(-Math.PI/2,0,0);pickGuide.visible=false;pickColumn.visible=pickRow.visible=false;$('pick-title').textContent=selected.displayName+' 함대 · ① 수평 위치';
  }else{
    const x=COMMAND_GRID.origin.x+draft.ix*COMMAND_GRID.spacing,z=COMMAND_GRID.origin.z+draft.iz*COMMAND_GRID.spacing,y=(draft.defenseMode?draft.defense:draft.target)?gridToWorld(draft.defenseMode?draft.defense:draft.target).y:selected.anchor.y;
    pickingCamera.position.set(x-300,y,z);pickingCamera.up.set(0,1,0);pickingCamera.lookAt(x,y,z);
    pickGrid.rotation.set(0,0,Math.PI/2);pickGrid.position.set(x,0,0);pickMarker.rotation.set(0,Math.PI/2,0);pickGuide.geometry.setFromPoints([new THREE.Vector3(x,BATTLEFIELD.min.y,z),new THREE.Vector3(x,BATTLEFIELD.max.y,z)]);pickGuide.visible=true;pickColumn.position.set(x,0,z);pickColumn.visible=true;pickRow.visible=false;$('pick-title').textContent=selected.displayName+' 함대 · ② 높이';
  }
  pickingCamera.updateMatrixWorld(true);$('pick-back').hidden=draft.phase==='PICK_XZ';$('pick-apply').disabled=draft.phase!=='PICK_XZ';
  $('pick-info').textContent=draft.phase==='PICK_XZ'?'수평 위치를 클릭하세요. WASD·드래그로 이동할 수 있습니다.':'높이를 클릭하면 위치가 확정됩니다.';
}
function startPicking(kind='MOVE',center=null){
  if(state.phase!=='PREPARATION'||draft)return;
  // Match the perspective view's visible height at its orbit target. The two
  // projections differ away from that plane, so this is an approximate match.
  const viewDistance=camera.position.distanceTo(orbit.target);
  const visibleHeight=2*Math.tan(THREE.MathUtils.degToRad(camera.getEffectiveFOV())/2)*viewDistance;
  pickingCamera.zoom=THREE.MathUtils.clamp(150/Math.max(visibleHeight,1e-6),1.25,8);
  document.body.classList.add('picking');resizeViewport();
  const patrol=selected.movement.policy==='PATROL',target=patrol?selected.movement.patrolPoints[0]:selected.movement.movePoint;
  draft={kind,phase:'PICK_XZ',fleetId:selected.id,ix:null,iz:null,hover:null,xzCenter:center,target:target?{...target}:null,roundTrip:patrol,originalTarget:JSON.stringify(target??null),originalRoundTrip:patrol,defenseMode:false,defense:selected.tactics.defenseAnchor?{...selected.tactics.defenseAnchor}:null,originalDefense:JSON.stringify(selected.tactics.defenseAnchor),tactic:selected.tactics.policy,snapshot:{position:camera.position.clone(),quaternion:camera.quaternion.clone(),zoom:camera.zoom,target:orbit.target.clone(),enabled:orbit.enabled}};
  cameraKeys.clear();if(document.activeElement instanceof HTMLElement)document.activeElement.blur();orbit.enabled=false;activeCamera=pickingCamera;pickGrid.visible=true;pickMarker.visible=false;$('pick-panel').hidden=false;
  setPickingView();refreshDraft();syncUI();setError('');
}
function endPicking(){
  if(!draft)return;const snap=draft.snapshot;draft=null;previewKey='';activeCamera=camera;document.body.classList.remove('picking');resizeViewport();
  camera.position.copy(snap.position);camera.quaternion.copy(snap.quaternion);camera.zoom=snap.zoom;camera.updateProjectionMatrix();orbit.target.copy(snap.target);orbit.enabled=snap.enabled;orbit.update();
  cameraKeys.clear();if(document.activeElement instanceof HTMLElement)document.activeElement.blur();pickGrid.visible=false;pickMarker.visible=false;pickGuide.visible=false;pickColumn.visible=pickRow.visible=false;$('pick-panel').hidden=true;syncUI();
}
function samplePick(event){
  if(!draft)return null;const rect=renderer.domElement.getBoundingClientRect();if(rect.width<=0||rect.height<=0)return null;
  pickNdc.set((event.clientX-rect.left)/rect.width*2-1,-(event.clientY-rect.top)/rect.height*2+1);pickRay.setFromCamera(pickNdc,pickingCamera);
  if(draft.phase==='PICK_XZ')pickPlane.setFromNormalAndCoplanarPoint(new THREE.Vector3(0,1,0),new THREE.Vector3(0,0,0));
  else pickPlane.setFromNormalAndCoplanarPoint(new THREE.Vector3(1,0,0),new THREE.Vector3(COMMAND_GRID.origin.x+draft.ix*COMMAND_GRID.spacing,0,0));
  if(!pickRay.ray.intersectPlane(pickPlane,pickWorld))return null;
  if(!insideBattlefield(pickWorld))return null;const center=v=>-60+(Math.min(14,Math.max(0,Math.floor((v+60)/8)))+.5)*8;const snapped=worldToNearestGrid(new THREE.Vector3(center(pickWorld.x),center(pickWorld.y),center(pickWorld.z)));
  const point=draft.phase==='PICK_XZ'?{ix:snapped.ix,iy:(draft.defenseMode?draft.defense:draft.target)?.iy??worldToNearestGrid(selected.anchor).iy,iz:snapped.iz}:{ix:draft.ix,iy:snapped.iy,iz:draft.iz};
  const world=gridToWorld(point);if(!insideBattlefield(world))return null;
  return {point,world};
}
function showPick(event){
  if(!draft)return;let sample;try{sample=samplePick(event);}catch{sample=null;}
  draft.hover=sample;pickMarker.visible=!!sample;if(!sample){pickRow.visible=false;$('pick-info').textContent='전장 안의 칸을 선택하세요.';return;}
  pickMarker.position.copy(sample.world);if(draft.phase==='PICK_XZ'){pickMarker.position.y=0;$('pick-info').textContent='수평 위치 선택 · 다음은 높이를 지정합니다.';}
  else{pickRow.visible=true;pickRow.position.set(sample.world.x,sample.world.y,0);$('pick-info').textContent='고정된 열에서 높이만 선택합니다.';}
}
function commitPick(event){
  if(!draft)return;const sample=samplePick(event);if(!sample){setError('전장 안의 칸을 선택하세요.');return;}
  if(draft.phase==='PICK_XZ'){draft.xzCenter={x:pickingCamera.position.x,z:pickingCamera.position.z};draft.ix=sample.point.ix;draft.iz=sample.point.iz;draft.phase='PICK_Y';pickMarker.visible=false;setPickingView();refreshDraft();return;}
  if(draft.defenseMode){draft.defense={...sample.point};draft.defenseMode=false;}else draft.target={...sample.point};
  draft.phase='PICK_XZ';draft.ix=null;draft.iz=null;pickMarker.visible=false;previewKey='';setPickingView();refreshDraft();updatePreview();setError('');
}
$('pick-cancel').addEventListener('click',()=>{endPicking();setError('');});
$('pick-back').addEventListener('click',()=>{if(draft?.phase==='PICK_Y'){draft.phase='PICK_XZ';draft.ix=null;draft.iz=null;pickMarker.visible=false;setPickingView();refreshDraft();}});
window.addEventListener('keydown',event=>{if(event.key==='Escape'&&draft){event.preventDefault();endPicking();setError('');}});
function refreshDraft(){
  if(!draft)return;const ready=draft.phase==='PICK_XZ';document.querySelectorAll('[data-draft-tactic]').forEach(b=>{b.setAttribute('aria-pressed',String(b.dataset.draftTactic===draft.tactic));b.disabled=!ready;});
  $('draft-target').textContent=(draft.defenseMode?'방어 거점 입력 중 · ':'')+(draft.target?'목표 '+gridToWorld(draft.target).toArray().join(', '):'목표 없음 · 제자리');$('draft-target-delete').hidden=!draft.target;$('draft-target-delete').disabled=!ready;
  $('draft-return-label').hidden=!draft.target;$('draft-return').checked=draft.roundTrip;$('draft-return').disabled=!ready;
  $('draft-defense').hidden=draft.tactic!=='POINT_DEFENSE';$('draft-defense-pick').disabled=!ready;$('draft-defense-delete').disabled=!ready;$('draft-defense-pick').textContent=draft.defense?'거점 '+gridToWorld(draft.defense).toArray().join(', '):'자동 지정 · 클릭하여 거점 선택';$('draft-defense-delete').hidden=!draft.defense;
}
$('draft-target-delete').addEventListener('click',()=>{if(!draft||draft.phase!=='PICK_XZ')return;draft.target=null;draft.roundTrip=false;draft.defenseMode=false;previewKey='';refreshDraft();updatePreview();});
$('draft-return').addEventListener('change',event=>{if(!draft)return;draft.roundTrip=event.target.checked;previewKey='';updatePreview();});
document.querySelectorAll('[data-draft-tactic]').forEach(b=>b.addEventListener('click',()=>{if(draft&&draft.phase==='PICK_XZ'){draft.tactic=b.dataset.draftTactic;if(draft.tactic!=='POINT_DEFENSE')draft.defenseMode=false;previewKey='';refreshDraft();updatePreview();}}));
$('draft-defense-pick').addEventListener('click',()=>{if(draft&&draft.phase==='PICK_XZ'){draft.defenseMode=true;refreshDraft();}});
$('draft-defense-delete').addEventListener('click',()=>{if(draft&&draft.phase==='PICK_XZ'){draft.defense=null;draft.defenseMode=false;previewKey='';refreshDraft();updatePreview();}});
$('pick-apply').addEventListener('click',()=>{if(!draft||draft.phase!=='PICK_XZ')return;try{if(state.phase!=='PREPARATION'||selected.id!==draft.fleetId)throw Error('편집할 함대가 변경되었습니다.');const changed=JSON.stringify(draft.target)!==draft.originalTarget||draft.roundTrip!==draft.originalRoundTrip;if(changed){if(!draft.target)setDestination(selected,null);else if(!draft.roundTrip){setDestination(selected,draft.target);setMovementPolicy(selected,'MOVE');}else{const origin=worldToNearestGrid(selected.anchor);if(JSON.stringify(origin)===JSON.stringify(draft.target))throw Error('현재 위치와 다른 목표를 선택하세요.');setPatrolRoute(selected,[draft.target,origin]);setMovementPolicy(selected,'PATROL');}}if(draft.tactic!==selected.tactics.policy)setCombatPolicy(selected,draft.tactic);if(JSON.stringify(draft.defense)!==draft.originalDefense)setDefenseAnchor(selected,draft.defense);endPicking();syncUI();updatePreview();}catch(e){setError(e.message);}});
renderer.domElement.addEventListener('contextmenu',event=>{event.preventDefault();if(draft||state.phase!=='PREPARATION')return;const rect=renderer.domElement.getBoundingClientRect();pickNdc.set((event.clientX-rect.left)/rect.width*2-1,-(event.clientY-rect.top)/rect.height*2+1);pickRay.setFromCamera(pickNdc,camera);pickPlane.set(new THREE.Vector3(0,1,0),0);const hit=pickRay.ray.intersectPlane(pickPlane,pickWorld);startPicking('MOVE',hit?{x:THREE.MathUtils.clamp(hit.x,-60,60),z:THREE.MathUtils.clamp(hit.z,-60,60)}:{x:orbit.target.x,z:orbit.target.z});});renderer.domElement.addEventListener('pointermove',showPick);renderer.domElement.addEventListener('wheel',event=>{if(!draft)return;event.preventDefault();pickingCamera.zoom=THREE.MathUtils.clamp(pickingCamera.zoom*Math.exp(-event.deltaY*0.001),1.25,8);pickingCamera.updateProjectionMatrix();},{passive:false});

const referenceGrid=new THREE.GridHelper(120,15,0x45687c,0x253c4b);referenceGrid.material.transparent=true;referenceGrid.material.opacity=.45;referenceGrid.material.depthWrite=false;scene.add(referenceGrid);
const guideBuffer=(color,capacity)=>{const geo=new THREE.BufferGeometry(),array=new Float32Array(capacity*6);geo.setAttribute('position',new THREE.BufferAttribute(array,3).setUsage(THREE.DynamicDrawUsage));const lines=new THREE.LineSegments(geo,new THREE.LineBasicMaterial({color,transparent:true,opacity:.7,depthTest:false}));lines.frustumCulled=false;scene.add(lines);return {geo,array,lines};};
const brackets=guideBuffer(0xb7c7d5,1024),selectedBrackets=guideBuffer(0x91cce8,64),moveLines=guideBuffer(0x51b7a2,384),targetLines=guideBuffer(0xdba85e,4096);moveLines.lines.material.depthTest=true;targetLines.lines.material.depthTest=true;let guideTargets=new Map(),guideShips=new Map(),guideAt=-Infinity;
function updateShipGuides(){
  for(const b of [brackets,selectedBrackets,moveLines,targetLines])b.count=0;if(draft){for(const b of [brackets,selectedBrackets,moveLines,targetLines])b.lines.visible=false;return;}
  const now=performance.now(),showTargets=$('show-targets').checked;if(showTargets&&now-guideAt>=200){guideAt=now;guideShips=new Map(state.fleets.flatMap(f=>f.ships).filter(s=>s.alive).map(s=>[s.id,s]));guideTargets=new Map();for(const ship of selected.ships){const counts=new Map();for(const w of ship.weapons??[])if(w.targetId&&guideShips.has(w.targetId))counts.set(w.targetId,(counts.get(w.targetId)||0)+1);guideTargets.set(ship.id,[...counts].sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0])).map(x=>x[0]));}}
  const right=new THREE.Vector3(1,0,0).applyQuaternion(activeCamera.quaternion),up=new THREE.Vector3(0,1,0).applyQuaternion(activeCamera.quaternion);const add=(b,a,c)=>{if((b.count+1)*6>b.array.length)return;b.array.set([a.x,a.y,a.z,c.x,c.y,c.z],b.count++*6);};
  for(const ship of selected.ships){if(!ship.alive)continue;const center=ship.position,r=Math.max(1.5,(ship.collisionRadius??1.1)*1.4),box=chosenShip===ship.id?selectedBrackets:brackets;
    for(const x of [-1,1])for(const y of [-1,1]){const p=center.clone().addScaledVector(right,x*r).addScaledVector(up,y*r);add(box,p,p.clone().addScaledVector(right,-x*r*.35));add(box,p,p.clone().addScaledVector(up,-y*r*.35));}
    if($('show-movement').checked&&state.phase==='RUNNING'&&ship.displayMoveMode==='MOVE'&&ship.displayMoveTarget?.distanceToSquared(center)>.25){const goal=ship.displayMoveTarget,dir=goal.clone().sub(center).normalize(),side=dir.clone().cross(up),size=Math.min(1,center.distanceTo(goal)*.2),base=goal.clone().addScaledVector(dir,-size);if(side.lengthSq()<1e-6)side.crossVectors(dir,right);side.normalize();add(moveLines,center,goal);add(moveLines,goal,base.clone().addScaledVector(side,size*.45));add(moveLines,goal,base.clone().addScaledVector(side,-size*.45));}
    if(showTargets){const ids=guideTargets.get(ship.id)??[];for(const id of chosenShip===ship.id?ids:ids.slice(0,1)){const target=guideShips.get(id);if(!target?.alive)continue;const delta=target.position.clone().sub(center);const segments=Math.max(4,Math.min(48,Math.ceil(delta.length()/2)*2));for(let i=0;i<segments;i+=2)add(targetLines,center.clone().addScaledVector(delta,i/segments),center.clone().addScaledVector(delta,(i+1)/segments));}}
  }
  for(const b of [brackets,selectedBrackets,moveLines,targetLines]){b.geo.setDrawRange(0,b.count*2);b.geo.attributes.position.needsUpdate=true;b.lines.visible=true;}
}const mapCanvas = $('minimap');
const fleetLabels=new Map();function updateFleetLabels(){if(draft||!$('show-formations').checked){for(const el of fleetLabels.values())el.hidden=true;return;}for(const f of state.fleets){let el=fleetLabels.get(f.id);if(!el){el=document.createElement('span');el.style.cssText='position:absolute;pointer-events:none;color:#a8d8dc;background:#101e2dbb;font:11px system-ui;padding:2px 4px;border-radius:3px';viewport.append(el);fleetLabels.set(f.id,el);}const p=f.anchor.clone().project(activeCamera),stateLabel=fleetActivity(f,state);el.textContent=f.displayName+' · '+tacticLabels[f.tactics.policy]+' / '+stateLabel;el.style.color=f.team==='ALLY'?'#a8d8dc':'#f09f9b';el.hidden=!!draft||!$('show-formations').checked||!f.ships.some(s=>s.alive)||p.z< -1||p.z>1||Math.abs(p.x)>1||Math.abs(p.y)>1;el.style.left=((p.x*.5+.5)*viewport.clientWidth)+'px';el.style.top=((-p.y*.5+.5)*viewport.clientHeight-18)+'px';}for(const [id,el] of fleetLabels)if(!state.fleets.some(f=>f.id===id)){el.remove();fleetLabels.delete(id);}}
const mapContext = mapCanvas.getContext('2d');
let mapPlane = 'XZ';

const planeDefinitions = {
  XY: { horizontal: 'x', vertical: 'y', sign: 1, direction: [0, 0, 1], label: '오른쪽 +X · 위 +Y · 깊이 Z' },
  YZ: { horizontal: 'z', vertical: 'y', sign: 1, direction: [-1, 0, 0], label: '오른쪽 +Z · 위 +Y · 깊이 X' },
  XZ: { horizontal: 'x', vertical: 'z', sign: -1, direction: [0, 1, 0], label: '오른쪽 +X · 위 -Z · 높이 Y' },
};
function selectFleet(fleet) {
  if (draft || !fleet || fleet.team !== 'ALLY') return;guideAt=-Infinity;
  selected = fleet;
  chosenShip=null; setError('');syncUI();$('fleet-tabs').querySelector('[data-fleet-id="'+CSS.escape(selected.id)+'"]')?.scrollIntoView({block:'nearest',inline:'nearest'});updatePreview();
  drawMinimap();
}
function alignCamera(plane) {
  const target = selected ? selected.anchor : orbit.target;
  const distance = Math.max(camera.position.distanceTo(orbit.target), 12);
  const direction = new THREE.Vector3(...planeDefinitions[plane].direction);
  // OrbitControls uses +Y up; a tiny offset avoids its polar singularity.
  if (plane === 'XZ') direction.z = 0.001;
  direction.normalize(); orbit.target.copy(target); camera.position.copy(target).addScaledVector(direction, distance);
  camera.up.set(0,1,0); camera.lookAt(orbit.target); orbit.update();
}
for (const button of document.querySelectorAll('[data-camera-plane]'))
  button.addEventListener('click', () => { alignCamera(button.dataset.cameraPlane); button.blur(); });
for (const button of document.querySelectorAll('[data-map-plane]')) button.addEventListener('click', () => {
  mapPlane = button.dataset.mapPlane;
  for (const other of document.querySelectorAll('[data-map-plane]')) other.setAttribute('aria-pressed', String(other === button));
  drawMinimap();
});
function drawMinimap() {
  const width = mapCanvas.clientWidth, height = mapCanvas.clientHeight;
  if (!width || !height) return;
  const ratio = Math.min(devicePixelRatio || 1, 2);
  if (mapCanvas.width !== Math.round(width * ratio) || mapCanvas.height !== Math.round(height * ratio)) {
    mapCanvas.width = Math.round(width * ratio); mapCanvas.height = Math.round(height * ratio);
  }
  const ctx = mapContext; ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.fillStyle = '#091523'; ctx.fillRect(0, 0, width, height);
  const def = planeDefinitions[mapPlane];
  const coords = pos => [pos[def.horizontal], pos[def.vertical] * def.sign];
  const samples = state.fleets.map(f => coords(f.anchor)); samples.push(coords(selected.destination),coords(BATTLEFIELD.min),coords(BATTLEFIELD.max));
  const xs = samples.map(p => p[0]), ys = samples.map(p => p[1]);
  const centerX = (Math.min(...xs) + Math.max(...xs)) / 2, centerY = (Math.min(...ys) + Math.max(...ys)) / 2;
  const spanX = Math.max(30, Math.max(...xs) - Math.min(...xs) + 16), spanY = Math.max(30, Math.max(...ys) - Math.min(...ys) + 16);
  const scale = Math.min((width - 30) / spanX, (height - 30) / spanY);
  const project = pos => { const [x,y] = coords(pos); return [width / 2 + (x - centerX) * scale, height / 2 - (y - centerY) * scale]; };
  ctx.strokeStyle = '#2c4054'; ctx.lineWidth = 1;
  const [ox,oy] = project(new THREE.Vector3());
  ctx.beginPath(); if (ox >= 0 && ox <= width) {ctx.moveTo(ox,0);ctx.lineTo(ox,height);} if (oy >= 0 && oy <= height) {ctx.moveTo(0,oy);ctx.lineTo(width,oy);} ctx.stroke();
  for(const zone of ZONES){const a=project(zone.min),b=project(zone.max);ctx.strokeStyle=zone.multiplier===2?'#bda064':'#41677a';ctx.strokeRect(Math.min(a[0],b[0]),Math.min(a[1],b[1]),Math.abs(a[0]-b[0]),Math.abs(a[1]-b[1]));}
  const defense=selected.encounter.active&&selected.encounter.policy==='POINT_DEFENSE'?selected.encounter.defensePoint:selected.tactics.policy==='POINT_DEFENSE'?(selected.tactics.defenseAnchor?gridToWorld(selected.tactics.defenseAnchor):selected.destination):null;
  if(defense){const [dx,dy]=project(defense);ctx.strokeStyle='#b8ff91';ctx.lineWidth=2;ctx.strokeRect(dx-5,dy-5,10,10);}
  const tactical=selected.encounter.active?(selected.encounter.breakthrough?[selected.encounter.breakthrough.entry,selected.encounter.breakthrough.exit]:[]):[];for(const point of tactical){const [x,y]=project(point);ctx.strokeStyle='#ff9af1';ctx.beginPath();ctx.moveTo(x,y-5);ctx.lineTo(x+5,y);ctx.lineTo(x,y+5);ctx.lineTo(x-5,y);ctx.closePath();ctx.stroke();}
  const [ax,ay] = project(selected.anchor), [tx,ty] = project(selected.destination);if(selected.movement.policy==='PATROL'||selected.movement.movePoint){
  const path=selected.movement.policy==='PATROL'?selected.movement.patrolPoints:[];ctx.strokeStyle='#51b7a2';ctx.lineWidth=1.5;ctx.beginPath();if(path.length===2){const [x0,y0]=project(gridToWorld(path[0])),[x1,y1]=project(gridToWorld(path[1]));ctx.moveTo(x0,y0);ctx.lineTo(x1,y1);}else{ctx.moveTo(ax,ay);ctx.lineTo(tx,ty);}ctx.stroke();const tip=(x,y,fromX,fromY)=>{const angle=Math.atan2(y-fromY,x-fromX);ctx.beginPath();ctx.moveTo(x-5*Math.cos(angle-.5),y-5*Math.sin(angle-.5));ctx.lineTo(x,y);ctx.lineTo(x-5*Math.cos(angle+.5),y-5*Math.sin(angle+.5));ctx.stroke();};if(path.length===2){const [x0,y0]=project(gridToWorld(path[0])),[x1,y1]=project(gridToWorld(path[1]));tip(x0,y0,x1,y1);tip(x1,y1,x0,y0);}else tip(tx,ty,ax,ay);}

  for(const f of state.fleets){
    if(!f.ships.some(s=>s.alive))continue;
    const [x,y] = project(f.anchor); const ally = f.team === 'ALLY';
    ctx.fillStyle=ally?'#59c8ff':'#ff7777';ctx.strokeStyle=f===selected?'#ffffff':'#0c1a27';ctx.lineWidth=f===selected?2.5:1;
    ctx.beginPath();if(ally)ctx.arc(x,y,5,0,Math.PI*2);else {ctx.moveTo(x,y-6);ctx.lineTo(x+6,y);ctx.lineTo(x,y+6);ctx.lineTo(x-6,y);ctx.closePath();}ctx.fill();ctx.stroke();
    ctx.fillStyle='#e8f4ff';ctx.font='11px system-ui';ctx.fillText(f.displayName,x+8,y-5);

  }
  $('map-info').textContent = mapPlane+' 평면 · '+selected.displayName+' 함대 선택';
}
let pointerStart=null;
function panPicking(dx,dy){if(!draft)return;const scale=150/(Math.max(1,renderer.domElement.clientHeight)*pickingCamera.zoom);if(draft.phase==='PICK_XZ'){pickingCamera.position.x=THREE.MathUtils.clamp(pickingCamera.position.x-dx*scale,BATTLEFIELD.min.x,BATTLEFIELD.max.x);pickingCamera.position.z=THREE.MathUtils.clamp(pickingCamera.position.z-dy*scale,BATTLEFIELD.min.z,BATTLEFIELD.max.z);}else{pickingCamera.position.z=THREE.MathUtils.clamp(pickingCamera.position.z-dx*scale,BATTLEFIELD.min.z,BATTLEFIELD.max.z);pickingCamera.position.y=THREE.MathUtils.clamp(pickingCamera.position.y+dy*scale,BATTLEFIELD.min.y,BATTLEFIELD.max.y);}pickingCamera.updateMatrixWorld(true);pickMarker.visible=false;}
function movePicking(dt){if(!draft)return;const dx=(cameraKeys.has('KeyD')?1:0)-(cameraKeys.has('KeyA')?1:0),dy=(cameraKeys.has('KeyW')?1:0)-(cameraKeys.has('KeyS')?1:0);if(dx||dy){const speed=18*dt,scale=150/(Math.max(1,renderer.domElement.clientHeight)*pickingCamera.zoom);panPicking(-dx*speed/scale,dy*speed/scale);}}
renderer.domElement.addEventListener('pointerdown',event=>{if(event.button!==0)return;pointerStart={x:event.clientX,y:event.clientY,lastX:event.clientX,lastY:event.clientY,dragged:false};if(draft)renderer.domElement.setPointerCapture(event.pointerId);});
renderer.domElement.addEventListener('pointermove',event=>{if(!draft||!pointerStart)return;const distance=Math.hypot(event.clientX-pointerStart.x,event.clientY-pointerStart.y);if(distance>4)pointerStart.dragged=true;if(pointerStart.dragged){panPicking(event.clientX-pointerStart.lastX,event.clientY-pointerStart.lastY);pointerStart.lastX=event.clientX;pointerStart.lastY=event.clientY;}});
renderer.domElement.addEventListener('pointerup',event=>{
  if(!pointerStart||pointerStart.dragged||Math.hypot(event.clientX-pointerStart.x,event.clientY-pointerStart.y)>4){pointerStart=null;return;}
  pointerStart=null;if(draft){commitPick(event);return;}
});
renderer.domElement.addEventListener('pointercancel',()=>{pointerStart=null;});
let previewKey='';
function updatePreview(){
  defenseMarker.visible=!!draft?.defense&&draft.tactic==='POINT_DEFENSE';if(defenseMarker.visible)defenseMarker.position.copy(gridToWorld(draft.defense));route.visible=!!draft?.target;referenceGrid.visible=!draft;
  if(!draft||!draft.target||previewKey==='ready')return;previewKey='ready';const start=selected.anchor,end=gridToWorld(draft.target),direction=end.clone().sub(start).normalize(),side=direction.clone().cross(new THREE.Vector3(0,1,0));if(side.lengthSq()<1e-6)side.set(1,0,0);side.normalize();const arrow=(p,sign)=>[p.clone().addScaledVector(direction,-sign*2).addScaledVector(side,1),p,p.clone().addScaledVector(direction,-sign*2).addScaledVector(side,-1)];const points=[start,end,...arrow(end,1)];if(draft.roundTrip)points.push(start,...arrow(start,-1));lineGeometry.setFromPoints(points);
  if(draft.defense)defenseMarker.position.copy(gridToWorld(draft.defense));
}function refreshInputs(){
  const levels=Object.values(selected.spacingLevels),common=levels.every(x=>x===levels[0])?levels[0]:null;$('spacing-label').textContent=common?({tight:'좁게',normal:'보통',wide:'넓게'}[common]):'개별 설정';
  for(const button of document.querySelectorAll('[data-spacing]')){const checked=button.dataset.spacing===common;button.setAttribute('aria-checked',String(checked));button.tabIndex=checked||(!common&&button.dataset.spacing==='normal')?0:-1;button.disabled=state.phase!=='PREPARATION'||!!draft||selected.ships.length<=1;}
  const counts=dimensions(selected.ships.length);

  for(const [i,axis] of ['x','y','z'].entries()) {
    const field=$(`spacing-${axis}`);field.disabled=state.phase!=='PREPARATION'||!!draft||counts[i]<=1;
    field.title=counts[i]<=1?'이 방향은 한 층이므로 간격이 적용되지 않습니다.':'';
    for(const radio of field.querySelectorAll('input'))radio.checked=radio.value===selected.spacingLevels[axis];
  }
}
let draggedShip=null,draggedReserve=null,chosenShip=null;
function refreshFleetTabs(){
  const tabs=$('fleet-tabs'),key=friendly.map(f=>f.id).join('|');if(tabs.dataset.key===key){for(const button of tabs.querySelectorAll('[data-fleet-id]')){const active=button.dataset.fleetId===selected.id;button.setAttribute('aria-selected',String(active));button.setAttribute('aria-pressed',String(active&&fleetPanelOpen));button.disabled=!!draft;}const add=$('fleet-add-slot').querySelector('button');if(add)add.disabled=state.phase!=='PREPARATION'||!!draft;return;}tabs.dataset.key=key;const focusedFleet=document.activeElement?.dataset?.fleetId,scroll=tabs.scrollTop;tabs.replaceChildren();
  for(const fleet of friendly){const button=document.createElement('button');button.type='button';button.dataset.fleetId=fleet.id;button.textContent=fleet.displayName;button.title=fleet.displayName+' 함대';button.setAttribute('aria-label',button.title);button.setAttribute('role','tab');button.setAttribute('aria-selected',String(fleet===selected));button.setAttribute('aria-pressed',String(fleet===selected&&fleetPanelOpen));button.disabled=!!draft;
    button.addEventListener('click',()=>{if(fleet===selected&&fleetPanelOpen){fleetPanelOpen=false;document.body.classList.remove('fleet-open');syncUI();}else{fleetPanelOpen=true;document.body.classList.add('fleet-open');selectFleet(fleet);}resizeViewport();});
    button.addEventListener('dragover',e=>{if((draggedReserve||(draggedShip&&fleet!==selected))&&state.phase==='PREPARATION'&&!draft){e.preventDefault();button.classList.add('drop-target');}});
    button.addEventListener('dragleave',()=>button.classList.remove('drop-target'));
    button.addEventListener('drop',e=>{e.preventDefault();button.classList.remove('drop-target');if(draggedReserve){const result=assignReserve(state,'ALLY',draggedReserve,fleet.id);setError(result.ok?'':result.reason);refreshEconomy();}else if(draggedShip&&fleet!==selected)transfer(draggedShip.id,fleet);draggedShip=null;draggedReserve=null;});tabs.append(button);
  }
  const add=document.createElement('button');add.type='button';add.className='fleet-add';add.textContent='+';add.title='새 함대 추가';add.setAttribute('aria-label','새 함대 추가');add.disabled=state.phase!=='PREPARATION'||!!draft;add.addEventListener('click',()=>{const result=createEmptyFleet(state,selected.id);if(!result.ok){setError(result.reason);return;}friendly.push(result.fleet);fleetPanelOpen=true;document.body.classList.add('fleet-open');selectFleet(result.fleet);resizeViewport();});$('fleet-add-slot').replaceChildren(add);tabs.scrollTop=scroll;if(focusedFleet)tabs.querySelector('[data-fleet-id="'+CSS.escape(focusedFleet)+'"]')?.focus({preventScroll:true});
}
function swapShips(a,b){if(state.phase!=='PREPARATION'||draft||a===b)return;const from=selected.ships.findIndex(s=>s.id===a),to=selected.ships.findIndex(s=>s.id===b);if(from<0||to<0)return;[selected.ships[from],selected.ships[to]]=[selected.ships[to],selected.ships[from]];chosenShip=null;refreshShips();updatePreview();}
const shipCards=new Map();
function refreshShips(){
  const list=$('ships');list.replaceChildren();shipCards.clear();
  for(const ship of selected.ships){const card=document.createElement('button');card.type='button';card.className='ship'+(ship.alive?'':' dead');card.dataset.shipId=ship.id;card.draggable=state.phase==='PREPARATION'&&!draft&&ship.alive;card.setAttribute('aria-pressed',String(chosenShip===ship.id));
    const name=document.createElement('span');name.className='ship-name';name.textContent=ship.displayName??ship.id;card.append(name);
    for(const [cls,label,value,max] of [['ship-shield','실드',ship.shield??0,ship.maxShield??0],['ship-health','HP',ship.hp,ship.maxHp]]){const bar=document.createElement('span');bar.className=cls;const fill=document.createElement('i');fill.style.width=(max?Math.max(0,Math.min(100,value/max*100)):0)+'%';const text=document.createElement('span');text.className=cls==='ship-health'?'hp-value':'shield-value';text.textContent=!ship.alive&&cls==='ship-health'?'격침':label+' '+value+'/'+max;bar.append(fill,text);card.append(bar);}
    card.addEventListener('click',()=>{if(draft)return;chosenShip=chosenShip===ship.id?null:ship.id;refreshShips();});card.addEventListener('dragstart',e=>{draggedShip={id:ship.id,fleetId:selected.id};e.dataTransfer.effectAllowed='move';e.dataTransfer.setData('text/plain',ship.id);});card.addEventListener('dragover',e=>{if(draggedShip&&draggedShip.id!==ship.id&&ship.alive){e.preventDefault();card.classList.add('drop-target');}});card.addEventListener('dragleave',()=>card.classList.remove('drop-target'));card.addEventListener('drop',e=>{e.preventDefault();if(draggedShip&&draggedShip.fleetId===selected.id&&ship.alive)swapShips(draggedShip.id,ship.id);draggedShip=null;});card.addEventListener('dragend',()=>{draggedShip=null;document.querySelectorAll('.drop-target').forEach(n=>n.classList.remove('drop-target'));});list.append(card);shipCards.set(ship.id,card);
  }
  $('ship-details').hidden=!selected.ships.some(s=>s.id===chosenShip);
}function removeEmptyFleet(fleet){
  if(fleet.ships.some(s=>s.alive))return false;
  for(const unit of fleet.ships){const rig=rigs.get(unit.id),view=views.get(unit.id);if(view)scene.remove(view);rig?.safety.dispose();rigs.delete(unit.id);views.delete(unit.id);}
  for(const reserve of state.reserves)if(reserve.status==='ASSIGNED'&&reserve.fleetId===fleet.id){reserve.status='OWNED';reserve.fleetId=null;reserve.reason='함대가 삭제되어 배정이 해제되었습니다.';}
  const i=state.fleets.indexOf(fleet);if(i>=0)state.fleets.splice(i,1);const j=friendly.indexOf(fleet);if(j>=0)friendly.splice(j,1);return true;
}
function transfer(id,other){
  if(state.phase!=='PREPARATION'||draft||!other||other===selected)return;const source=selected,unit=source.ships.find(s=>s.id===id);if(!unit?.alive)return;
  const otherSize=sizeForSpacing(other.ships.length+1,other.spacingLevels,other.tactics.policy);if(!validateSize(other.ships.length+1,otherSize,other.tactics.policy)){setError('대상 함대의 간격을 확인하세요.');return;}
  source.ships.splice(source.ships.indexOf(unit),1);other.ships.push(unit);unit.fleetId=other.id;other.emptyDraft=false;source.size.copy(sizeForSpacing(source.ships.length,source.spacingLevels,source.tactics.policy));other.size.copy(otherSize);chosenShip=null;
  if(!source.ships.some(s=>s.alive)){removeEmptyFleet(source);selected=other;}
  setError('');syncUI();updatePreview();
}
for(const button of document.querySelectorAll('[data-spacing]'))button.addEventListener('click',()=>{if(state.phase!=='PREPARATION'||draft)return;const levels={x:button.dataset.spacing,y:button.dataset.spacing,z:button.dataset.spacing},size=sizeForSpacing(selected.ships.length,levels,selected.tactics.policy);if(!validateSize(selected.ships.length,size,selected.tactics.policy)){setError('이 간격은 현재 편성에 적용할 수 없습니다.');return;}selected.spacingLevels=levels;selected.size.copy(size);setError('');refreshInputs();updatePreview();updateStatus();});
for(const group of document.querySelectorAll('[role=radiogroup]'))group.addEventListener('keydown',event=>{if(!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Home','End'].includes(event.key)||!event.target.matches('[role=radio]'))return;event.preventDefault();const buttons=[...group.querySelectorAll('[role=radio]')].filter(b=>!b.disabled),index=buttons.indexOf(event.target);if(!buttons.length)return;const next=event.key==='Home'?0:event.key==='End'?buttons.length-1:(index+(['ArrowRight','ArrowDown'].includes(event.key)?1:-1)+buttons.length)%buttons.length;buttons[next].focus();buttons[next].click();});
window.addEventListener('keydown',event=>{if(event.defaultPrevented||event.key!=='Escape'||draft)return;if(chosenShip){chosenShip=null;refreshShips();}});for(const axis of ['x','y','z'])$(`spacing-${axis}`).addEventListener('change',event=>{
  if(state.phase!=='PREPARATION'||draft){refreshInputs();return;}
  if(!event.target.matches('input[type=radio]'))return;const levels={...selected.spacingLevels,[axis]:event.target.value};
  const size=sizeForSpacing(selected.ships.length,levels,selected.tactics.policy);
  if(!validateSize(selected.ships.length,size,selected.tactics.policy)){setError('이 간격은 현재 대형에 적용할 수 없습니다.');refreshInputs();return;}
  selected.spacingLevels=levels;selected.size.copy(size);setError('');refreshInputs();updatePreview();
});
function syncUI(){
  const prep=state.phase==='PREPARATION',editing=!!draft;document.body.classList.toggle('running',state.phase==='RUNNING');refreshFleetTabs();
  for(const button of document.querySelectorAll('[data-camera-plane]'))button.disabled=editing;
  $('start').disabled=!prep||editing||!prepareUnitView||!state.assetsAvailable||!!state.result||!!balanceError;$('start').title=balanceError?'밸런스 데이터: '+balanceError:!prepareUnitView?'함선 모델을 불러오는 중입니다.':!state.assetsAvailable?'사용 가능한 함선 모델을 확인하세요.':'';
  $('pause').disabled=state.phase!=='RUNNING';$('start').hidden=state.phase==='RUNNING';$('pause').hidden=state.phase!=='RUNNING';$('start').textContent=state.time===0?'전투 시작':state.remaining<=0?'다음 전투':'전투 재개';
  refreshInputs();refreshShips();refreshEconomy();updateStatus();
}const {updateStatus}=createStatusUI({$,state,SCORE_CONFIG,ECONOMY_CONFIG,tacticLabels,getSlots:f=>f.preparedMovement?.points??[],getContext:()=>({selected,draft,manualPaused}),getShipPrice:()=>balance?.shipSpecs.get($('ship-type').value)?.price});
function refreshEconomy(){
  const prep=state.phase==='PREPARATION'&&!draft,price=balance?.shipSpecs.get($('ship-type').value)?.price??ECONOMY_CONFIG.price;$('buy-ship').disabled=!prep||state.scores.ALLY<price||!prepareUnitView||!state.assetsAvailable;
  $('buy-ship').textContent='구매 · '+price+'점';
  $('buy-ship').title=!state.assetsAvailable?'사용 가능한 함선 모델이 없습니다.':state.scores.ALLY<price?'점수가 부족합니다.':'';
  const owned=state.reserves.filter(r=>r.team==='ALLY'&&(r.status==='OWNED'||r.status==='ASSIGNED')),waiting=owned.filter(r=>r.status==='ASSIGNED'&&r.fleetId===selected.id).length,unassigned=owned.filter(r=>r.status==='OWNED'||r.fleetId==='NEW').length;$('reserve-status').textContent='생존 '+selected.ships.filter(s=>s.alive).length+'척 · 투입 대기 '+waiting+'척'+(unassigned?' · 미배정/새 함대 '+unassigned+'척':'');
  const list=$('reserves');list.replaceChildren();for(const reserve of owned.filter(r=>r.fleetId===selected.id||r.status==='OWNED'||r.fleetId==='NEW')){const item=document.createElement('div');item.className='reserve-item';item.draggable=prep;item.textContent=(reserve.displayName??reserve.id)+' · '+(reserve.status==='OWNED'?'미배정':reserve.fleetId==='NEW'?'새 함대 대기':'투입 대기')+(reserve.reason?' · '+reserve.reason:'');item.addEventListener('dragstart',e=>{draggedReserve=reserve.id;e.dataTransfer.setData('text/plain',reserve.id);});item.addEventListener('dragend',()=>{draggedReserve=null;});list.append(item);}
}
$('ship-type').addEventListener('change',()=>refreshEconomy());
if(balance)for(const spec of balance.shipSpecs.values())if(spec.enabled){const name=/[�?]/.test(spec.display_name)?(spec.id.startsWith('LC')?'경순양함 ':'구축함 ')+spec.id.slice(-2):spec.display_name;$('ship-type').add(new Option(spec.id+' · '+name,spec.id));}
if(balance?.shipSpecs.get('LC01')?.enabled)$('ship-type').value='LC01';
$('buy-ship').addEventListener('click',()=>{const result=purchaseShip(state,'ALLY',$('ship-type').value,'ui-'+(++purchaseCounter)),assigned=result.ok?assignReserve(state,'ALLY',result.shipId,selected.id):null;setError(!result.ok?result.reason:!assigned.ok?'구매한 함선을 미배정으로 보관했습니다: '+assigned.reason:'');refreshEconomy();syncUI();});
$('start').addEventListener('click',()=>{
  if(state.phase!=='PREPARATION'||draft||!prepareUnitView||balanceError)return;
  for(const fleet of [...friendly])if(fleet.emptyDraft&&!fleet.ships.length&&!state.reserves.some(r=>r.status==='ASSIGNED'&&r.fleetId===fleet.id)){removeEmptyFleet(fleet);if(selected===fleet)selected=friendly[0];}
  manualPaused=false;chosenShip=null;prepareEnemyAI(state);const result=deployReserves(state,prepareUnitView);friendly.splice(0,friendly.length,...state.fleets.filter(f=>f.team==='ALLY'));checkRecovery(state);if(!state.result)start(state);
  const failed=state.reserves.filter(r=>r.status==='ASSIGNED'&&r.reason),stale=[...new Set([...rigs.values()].filter(r=>r.analysisStatus==='stale').map(r=>r.shipType))];setError(failed.length?'일부 증원 투입 대기: '+failed.map(r=>r.reason).join('；'):[...rigs.values()].some(r=>!r.safe)?'포구가 없는 무장의 사격이 보류되었습니다.':stale.length?'사전 분석 갱신 필요: '+stale.join(', ')+' · 현재 형상으로 검사합니다.':'');refreshEconomy();syncUI();
});
$('pause').addEventListener('click',()=>{if(state.phase==='RUNNING'){manualPaused=true;state.phase='PREPARATION';state.preparationId++;}refreshEconomy();syncUI();});
function resizeViewport(){const {width,height}=viewportSize();camera.aspect=width/height;camera.updateProjectionMatrix();renderer.setSize(width,height);resizePickingCamera();}
new ResizeObserver(resizeViewport).observe(viewport);window.addEventListener('resize',resizeViewport);resizeViewport();
try{
  const prepared=await loadShipViews({state,balance,scene,views,rigs});
  prepareUnitView=prepared.prepareUnitView;const neutralConfirmed=prepared.neutralConfirmed;
  for(const f of state.fleets)for(const s of f.ships)prepareUnitView(s,{allowUnsafe:true}).commit();
  state.assetsAvailable=neutralConfirmed&&[...rigs.values()].every(r=>r.safe)&&!balanceError;if(balanceError)setError('밸런스 데이터: '+balanceError);
  state.combat=battleCombat;if(!neutralConfirmed)setError('검증된 리깅 모델과 일치하지 않아 사격을 보류합니다.');
  initialization.phase=state.assetsAvailable?'READY':'ERROR';if(!state.assetsAvailable&&!initialization.error)initialization.error=neutralConfirmed?'함선 또는 밸런스 데이터 오류':'모델 해시 불일치';
  refreshInputs();syncUI();updatePreview();
}catch(e){state.assetsAvailable=false;initialization.phase='ERROR';initialization.error=e.message;setError('함선 준비 오류: '+e.message);console.error(e);refreshInputs();syncUI();}
const {sampleEngineEffects,updateVisualEffects,updateRays,impactEffects}=createEffects({state,scene,rigs,CONFIG,getActiveCamera:()=>activeCamera});
let last=null,acc=0,lastPhase=state.phase,lastFleetStatus='';
const renderSize=new THREE.Vector2();
renderer.setAnimationLoop(ms=>{
  const viewSize=viewportSize();renderer.getSize(renderSize);if(renderSize.x!==viewSize.width||renderSize.y!==viewSize.height)resizeViewport();
  if(last===null)last=ms;const rawElapsed=Math.max(0,(ms-last)/1000),elapsed=Math.min(rawElapsed,CONFIG.maxFrame),previousVisualTime=impactEffects.now();last=ms;
  const measuredFrame=state.phase==='RUNNING'&&lastPhase==='RUNNING';
  if(state.profile&&measuredFrame){const p=state.profile;p.wallMs+=rawElapsed*1000;p.cappedMs+=(rawElapsed-elapsed)*1000;p.frameIntervals.push(rawElapsed*1000);if(p.frameIntervals.length>10000)p.frameIntervals.shift();if((p.frames+1)%60===0){const sorted=[...p.frameIntervals].sort((a,b)=>a-b),at=q=>sorted[Math.max(0,Math.ceil(q*sorted.length)-1)];p.frameSummary={p50:at(.5),p95:at(.95),p99:at(.99),samples:sorted.length};}}
  if(state.phase==='RUNNING'){
    acc+=elapsed;let steps=0;while(acc>=CONFIG.dt&&steps<CONFIG.maxSteps&&state.phase==='RUNNING'){step(state);const effectsStart=state.profile?performance.now():null;sampleEngineEffects();if(effectsStart!==null)state.profile.ms.engineEffects=(state.profile.ms.engineEffects||0)+performance.now()-effectsStart;acc-=CONFIG.dt;steps++;}
    if(steps===CONFIG.maxSteps&&acc>=CONFIG.dt){if(state.profile)state.profile.droppedStepMs+=acc*1000;acc=0;}
  }else acc=0;
  if(lastPhase!==state.phase){lastPhase=state.phase;syncUI();}
  if(fleetPanelOpen&&!draft&&ms-(state.lastStructureCheck??0)>=200&&!draggedShip&&!draggedReserve){state.lastStructureCheck=ms;const fleetStatus=selected.id+':'+selected.ships.map(s=>s.id+':'+s.alive).join('|');if(fleetStatus!==lastFleetStatus){lastFleetStatus=fleetStatus;refreshShips();refreshEconomy();}}if(fleetPanelOpen&&!draft&&ms-(state.lastRosterRefresh??0)>=100){state.lastRosterRefresh=ms;for(const ship of selected.ships){const card=shipCards.get(ship.id);if(!card)continue;card.querySelector('.hp-value').textContent=ship.alive?'HP '+ship.hp+'/'+ship.maxHp:'격침';card.querySelector('.shield-value').textContent='실드 '+(ship.shield??0)+'/'+(ship.maxShield??0);const shieldFill=card.querySelector('.ship-shield i');if(shieldFill)shieldFill.style.width=(ship.maxShield?Math.max(0,Math.min(100,ship.shield/ship.maxShield*100)):0)+'%';const fill=card.querySelector('.ship-health i');if(fill)fill.style.width=Math.max(0,ship.hp/ship.maxHp*100)+'%';}const unit=selected.ships.find(s=>s.id===chosenShip);if(unit&&!$('ship-details').hidden){const counts=new Map();for(const weapon of unit.weapons??[]){const target=guideShips.get(weapon.targetId)??state.fleets.flatMap(f=>f.ships).find(s=>s.id===weapon.targetId);if(target?.alive&&state.fleets.some(f=>f.team!==selected.team&&f.ships.includes(target)))counts.set(target.displayName??target.id,(counts.get(target.displayName??target.id)||0)+1);}const moving=unit.displayMoveMode==='MOVE';$('ship-detail-text').textContent='현재 이동: '+(moving?'이동 중':'정지')+(moving&&unit.displayMoveTarget?' · 목표 '+unit.displayMoveTarget.toArray().map(n=>n.toFixed(1)).join(', '):'')+' · 조준 표적 '+([...counts].map(([id,n])=>id+' ('+n+'문)').join(', ')||'없음');}}
  updateStatus();
  const visualStart=state.profile?performance.now():null;updateVisualEffects(elapsed,manualPaused);
  for(const f of state.fleets)for(const s of f.ships){const view=views.get(s.id);if(view)impactEffects.syncShipView(s,view,rawElapsed>=.12&&!manualPaused?previousVisualTime:null);}
  updateRays();if(visualStart!==null&&measuredFrame){state.profile.ms.visualEffects=(state.profile.ms.visualEffects||0)+performance.now()-visualStart;state.profile.frames++;}
  updatePreview();updateShipGuides();updateFleetLabels();


  // Status text is updated without replacing interactive controls.
  if(draft)movePicking(elapsed);else{orbit.update();moveCamera(elapsed);}if(state.profile)$('zoom-debug').textContent=draft?'입력 줌 '+pickingCamera.zoom.toFixed(2)+'×':'카메라 거리 '+camera.position.distanceTo(orbit.target).toFixed(1);const renderStart=state.profile&&measuredFrame?performance.now():null;renderer.render(scene,activeCamera);if(ms-(state.lastMapRefresh??0)>=100){state.lastMapRefresh=ms;drawMinimap();}if(renderStart!==null)state.profile.ms.renderSubmit=(state.profile.ms.renderSubmit||0)+performance.now()-renderStart;
});
