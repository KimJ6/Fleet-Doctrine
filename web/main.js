import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { CONFIG, COMMAND_GRID, BATTLEFIELD, ZONES, SCORE_CONFIG, zoneCounts, gridToWorld, worldToNearestGrid, insideBattlefield, setDestination, setMovementPolicy, setPatrolRoute, setCombatPolicy, setDefenseAnchor, gridToWorld as patrolPointWorld, ECONOMY_CONFIG, configureBalance, createEmptyFleet, purchaseShip, assignReserve, deployReserves, prepareEnemyAI, checkRecovery, initialState, slots, grid, dimensions, validateSize, sizeForSpacing, step, start } from './simulation.js?v=command-20261130d';
import { approximateMoveBatch } from './ship-rig-adapter.js?v=groups-20261129a';
import { loadShipViews } from './ship-view.js?v=command-20261130d';
import { loadBalance } from './balance.js?v=command-20261130d';
import { createBattleCombat } from './weapon-combat.js?v=command-20261130d';
import { createEffects } from './effects.js?v=command-20261130d';
import { createCameraInput } from './camera-input.js?v=refactor-20261127c';
import { createStatusUI } from './status-ui.js?v=command-20261130d';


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
let draft = null, patrolEdit = null;
let shipMode=null,manualPaused=false;
const tacticLabels={COLUMN:'단종진',LINE:'일자진',BREAKTHROUGH:'어린진',POINT_DEFENSE:'원형진'};
const tacticDescriptions={COLUMN:'종렬로 이동하며 경로가 막히면 정지하고, 경로가 열리면 재개합니다.',LINE:'적을 향해 전면을 전개하고 교전합니다.',BREAKTHROUGH:'어린진을 형성해 전방의 적 진형을 돌파합니다.',POINT_DEFENSE:'조우 시 거점에 구형 진형을 구축합니다.'};
const viewport=$('viewport');
const sidebar=document.createElement('aside');sidebar.id='battle-sidebar';$('layout').prepend(sidebar);sidebar.append(document.querySelector('.header'),$('camera-panel'),$('minimap-panel'));$('command-dock').append($('toggle-economy'),$('economy-menu'));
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
const markerGeometry=new THREE.SphereGeometry(.24,12,8), markerMaterial=new THREE.MeshBasicMaterial({color:0x54dbff});
const targetMarker=new THREE.Mesh(new THREE.OctahedronGeometry(.7),new THREE.MeshBasicMaterial({color:0xffd46a,wireframe:true}));scene.add(targetMarker);
const defenseMarker=new THREE.Mesh(new THREE.OctahedronGeometry(1),new THREE.MeshBasicMaterial({color:0xb8ff91,wireframe:true,depthTest:false}));defenseMarker.renderOrder=3;scene.add(defenseMarker);
const tacticalGroup=new THREE.Group();scene.add(tacticalGroup);const tacticalGeometry=new THREE.OctahedronGeometry(.85),tacticalMaterial=new THREE.MeshBasicMaterial({color:0xff9af1,wireframe:true,depthTest:false});
const slotGroup=new THREE.Group();scene.add(slotGroup);
const waypointGroup=new THREE.Group();scene.add(waypointGroup);let waypointSignature='';
const lineMaterial=new THREE.LineBasicMaterial({color:0xffd46a});const lineGeometry=new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(),new THREE.Vector3()]);const route=new THREE.Line(lineGeometry,lineMaterial);scene.add(route);
const views=new Map(), rigs=new Map();
for(const zone of ZONES){const size=zone.max.clone().sub(zone.min),center=zone.min.clone().add(zone.max).multiplyScalar(.5);const box=new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(size.x,size.y,size.z)),new THREE.LineBasicMaterial({color:zone.multiplier===2?0xc69b51:0x3d7388,transparent:true,opacity:.36}));box.position.copy(center);scene.add(box);}

const battleCombat=createBattleCombat({rigs,balance,approximateMoveBatch});

const setError=text=>{$('error').textContent=text};
const battleSize = new THREE.Vector3(BATTLEFIELD.max.x-BATTLEFIELD.min.x, BATTLEFIELD.max.y-BATTLEFIELD.min.y, BATTLEFIELD.max.z-BATTLEFIELD.min.z);
const battleBox = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(...battleSize.toArray())),new THREE.LineBasicMaterial({color:0x304c65,transparent:true,opacity:0.55}));
battleBox.position.set((BATTLEFIELD.min.x+BATTLEFIELD.max.x)/2,(BATTLEFIELD.min.y+BATTLEFIELD.max.y)/2,(BATTLEFIELD.min.z+BATTLEFIELD.max.z)/2);scene.add(battleBox);
const pickGrid = new THREE.GridHelper(120,15,0x527b91,0x263d50);pickGrid.visible=false;scene.add(pickGrid);
const pickMarker = new THREE.Mesh(new THREE.OctahedronGeometry(.65),new THREE.MeshBasicMaterial({color:0xffe08a,wireframe:true,depthTest:false}));pickMarker.visible=false;pickMarker.renderOrder=3;scene.add(pickMarker);
const pickGuide = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(),new THREE.Vector3()]),new THREE.LineBasicMaterial({color:0xffd46a,depthTest:false}));pickGuide.visible=false;pickGuide.renderOrder=3;scene.add(pickGuide);
const pickRay = new THREE.Raycaster(),pickNdc = new THREE.Vector2(),pickPlane = new THREE.Plane(),pickWorld = new THREE.Vector3();
function resizePickingCamera(){
  const aspect=viewportSize().width/viewportSize().height,half=75;pickingCamera.left=-half*aspect;pickingCamera.right=half*aspect;pickingCamera.top=half;pickingCamera.bottom=-half;pickingCamera.updateProjectionMatrix();
}
function setPickingView(){
  if(!draft)return;resizePickingCamera();
  if(draft.phase==='PICK_XZ'){
    const a=selected.anchor,c=draft.xzCenter||{x:a.x,z:a.z};pickingCamera.position.set(c.x,300,c.z);pickingCamera.up.set(0,0,-1);pickingCamera.lookAt(c.x,0,c.z);
    pickGrid.rotation.set(0,0,0);pickGrid.position.set(0,0,0);pickGuide.visible=false;$('pick-title').textContent=selected.id+' 함대 · '+({MOVE:'목적지',PATROL:'경유점 추가',DEFENSE:'방어 거점'}[draft.kind])+' · ① 수평 위치';
  }else{
    const x=COMMAND_GRID.origin.x+draft.ix*COMMAND_GRID.spacing,z=COMMAND_GRID.origin.z+draft.iz*COMMAND_GRID.spacing,y=selected.anchor.y;
    pickingCamera.position.set(x-300,y,z);pickingCamera.up.set(0,1,0);pickingCamera.lookAt(x,y,z);
    pickGrid.rotation.set(0,0,Math.PI/2);pickGrid.position.set(x,0,0);pickGuide.geometry.setFromPoints([new THREE.Vector3(x,BATTLEFIELD.min.y,z),new THREE.Vector3(x,BATTLEFIELD.max.y,z)]);pickGuide.visible=true;$('pick-title').textContent=selected.id+' 함대 · '+({MOVE:'목적지',PATROL:'경유점 추가',DEFENSE:'방어 거점'}[draft.kind])+' · ② 높이';
  }
  pickingCamera.updateMatrixWorld(true);$('pick-back').disabled=draft.phase==='PICK_XZ';
  $('pick-info').textContent=draft.phase==='PICK_XZ'?'수평 위치를 클릭하세요. WASD·드래그로 이동할 수 있습니다.':'높이를 클릭하면 위치가 확정됩니다.';
}
function startPicking(kind='MOVE',center=null){
  if(state.phase!=='PREPARATION'||draft||(kind==='PATROL'&&!patrolEdit)||(kind!=='PATROL'&&patrolEdit))return;
  // Match the perspective view's visible height at its orbit target. The two
  // projections differ away from that plane, so this is an approximate match.
  const viewDistance=camera.position.distanceTo(orbit.target);
  const visibleHeight=2*Math.tan(THREE.MathUtils.degToRad(camera.getEffectiveFOV())/2)*viewDistance;
  pickingCamera.zoom=THREE.MathUtils.clamp(150/Math.max(visibleHeight,1e-6),1.25,8);
  document.body.classList.add('picking');resizeViewport();
  draft={kind,phase:'PICK_XZ',fleetId:selected.id,ix:null,iz:null,hover:null,xzCenter:center,point:selected.movement.movePoint?{...selected.movement.movePoint}:null,points:selected.movement.patrolPoints.map(p=>({...p})),defense:selected.tactics.defenseAnchor?{...selected.tactics.defenseAnchor}:null,moveChoice:selected.movement.policy==='PATROL'?'PATROL':selected.movement.movePoint?'MOVE':'HOLD',tactic:selected.tactics.policy,changedPoint:false,snapshot:{position:camera.position.clone(),quaternion:camera.quaternion.clone(),zoom:camera.zoom,target:orbit.target.clone(),enabled:orbit.enabled}};
  cameraKeys.clear();if(document.activeElement instanceof HTMLElement)document.activeElement.blur();orbit.enabled=false;activeCamera=pickingCamera;pickGrid.visible=true;pickMarker.visible=false;$('pick-panel').hidden=false;
  setPickingView();refreshDraft();syncUI();setError('');
}
function endPicking(){
  if(!draft)return;const snap=draft.snapshot;draft=null;activeCamera=camera;document.body.classList.remove('picking');resizeViewport();
  camera.position.copy(snap.position);camera.quaternion.copy(snap.quaternion);camera.zoom=snap.zoom;camera.updateProjectionMatrix();orbit.target.copy(snap.target);orbit.enabled=snap.enabled;orbit.update();
  cameraKeys.clear();if(document.activeElement instanceof HTMLElement)document.activeElement.blur();pickGrid.visible=false;pickMarker.visible=false;pickGuide.visible=false;$('pick-panel').hidden=true;syncUI();
}
function samplePick(event){
  if(!draft)return null;const rect=renderer.domElement.getBoundingClientRect();if(rect.width<=0||rect.height<=0)return null;
  pickNdc.set((event.clientX-rect.left)/rect.width*2-1,-(event.clientY-rect.top)/rect.height*2+1);pickRay.setFromCamera(pickNdc,pickingCamera);
  if(draft.phase==='PICK_XZ')pickPlane.setFromNormalAndCoplanarPoint(new THREE.Vector3(0,1,0),new THREE.Vector3(0,0,0));
  else pickPlane.setFromNormalAndCoplanarPoint(new THREE.Vector3(1,0,0),new THREE.Vector3(COMMAND_GRID.origin.x+draft.ix*COMMAND_GRID.spacing,0,0));
  if(!pickRay.ray.intersectPlane(pickPlane,pickWorld))return null;
  if(!insideBattlefield(pickWorld))return null;const center=v=>-60+(Math.min(14,Math.max(0,Math.floor((v+60)/8)))+.5)*8;const snapped=worldToNearestGrid(new THREE.Vector3(center(pickWorld.x),center(pickWorld.y),center(pickWorld.z)));
  const point=draft.phase==='PICK_XZ'?{ix:snapped.ix,iy:draft.point?.iy??worldToNearestGrid(selected.anchor).iy,iz:snapped.iz}:{ix:draft.ix,iy:snapped.iy,iz:draft.iz};
  const world=gridToWorld(point);if(!insideBattlefield(world))return null;
  return {point,world};
}
function showPick(event){
  if(!draft)return;let sample;try{sample=samplePick(event);}catch{sample=null;}
  draft.hover=sample;pickMarker.visible=!!sample;if(!sample){$('pick-info').textContent='전장 안의 격자 교차점을 선택하세요.';return;}
  pickMarker.position.copy(sample.world);if(draft.phase==='PICK_XZ'){pickMarker.position.y=0;$('pick-info').textContent='수평 위치 선택 · 다음은 높이를 지정합니다.';}
  else $('pick-info').textContent='높이를 클릭해 위치 지정을 마칩니다.';
}
function commitPick(event){
  if(!draft)return;let sample;try{sample=samplePick(event);}catch{sample=null;}
  if(!sample){setError('전장 안의 유효한 격자 교차점을 선택하세요.');return;}
  if(draft.phase==='PICK_XZ'){draft.point={...sample.point};draft.changedPoint=true;refreshDraft();draft.xzCenter={x:pickingCamera.position.x,z:pickingCamera.position.z};draft.ix=sample.point.ix;draft.iz=sample.point.iz;draft.phase='PICK_Y';draft.hover=null;pickMarker.visible=false;setPickingView();setError('');return;}
  if(state.phase!=='PREPARATION'||selected.id!==draft.fleetId){setError('선택 함대 또는 준비 단계가 변경되어 목표를 지정할 수 없습니다.');return;}
  try{if(draft.kind==='PATROL'){if(!patrolEdit||patrolEdit.fleetId!==selected.id)throw Error('순찰 편집 상태가 변경되었습니다.');patrolEdit.points.push({...sample.point});setError('');endPicking();refreshPatrolEditor();}else{draft.point={...sample.point};draft.changedPoint=true;refreshDraft();$('pick-info').textContent='선택 위치: '+sample.world.toArray().join(', ')+' · 명령 적용을 누르세요.';setError('');}}catch(e){setError(e.message);}
}
$('pick-position').addEventListener('click',()=>startPicking('MOVE'));
$('pick-defense').addEventListener('click',()=>{if(selected.tactics.policy==='POINT_DEFENSE')startPicking('DEFENSE');});
$('defense-auto').addEventListener('click',()=>{if(state.phase!=='PREPARATION'||draft||patrolEdit)return;setDefenseAnchor(selected,null);syncUI();updatePreview();});
for(const button of document.querySelectorAll('[data-tactic]'))button.addEventListener('click',()=>{if(state.phase!=='PREPARATION'||draft||patrolEdit)return;try{setCombatPolicy(selected,button.dataset.tactic);setError('');syncUI();updatePreview();}catch(e){setError(e.message);}});
$('pick-cancel').addEventListener('click',()=>{endPicking();setError('');});
$('pick-back').addEventListener('click',()=>{if(draft?.phase==='PICK_Y'){draft.phase='PICK_XZ';draft.ix=null;draft.iz=null;draft.hover=null;pickMarker.visible=false;setPickingView();setError('');}});
window.addEventListener('keydown',event=>{if(event.key==='Escape'&&draft){event.preventDefault();endPicking();setError('');}else if(event.key==='Escape'&&patrolEdit){event.preventDefault();cancelPatrolEdit();}});
function refreshDraft(){if(!draft)return;document.querySelectorAll('[data-draft-move]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.draftMove===draft.moveChoice)));document.querySelectorAll('[data-draft-tactic]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.draftTactic===draft.tactic)));const list=$('draft-patrol-list');list.replaceChildren();draft.points.forEach((point,i)=>{const button=document.createElement('button');button.textContent=(i+1)+': '+gridToWorld(point).toArray().join(',');button.setAttribute('aria-pressed',String(draft.selectedPoint===i));button.title='두 경유점을 차례로 선택해 순서를 바꿉니다';button.onclick=()=>{if(draft.selectedPoint==null)draft.selectedPoint=i;else{const [p]=draft.points.splice(draft.selectedPoint,1);draft.points.splice(i,0,p);draft.selectedPoint=null;}refreshDraft();};const remove=document.createElement('button');remove.textContent='×';remove.title='경유점 삭제';remove.onclick=()=>{draft.points.splice(i,1);draft.selectedPoint=null;refreshDraft();};list.append(button,remove);});$('draft-defense-info').textContent=draft.defense?'거점 지정됨':'거점 자동';}
document.querySelectorAll('[data-draft-move]').forEach(b=>b.addEventListener('click',()=>{if(draft){draft.moveChoice=b.dataset.draftMove;refreshDraft();}}));document.querySelectorAll('[data-draft-tactic]').forEach(b=>b.addEventListener('click',()=>{if(draft){draft.tactic=b.dataset.draftTactic;refreshDraft();}}));
$('draft-patrol-add').addEventListener('click',()=>{if(draft?.point&&draft.points.length<32){draft.points.push({...draft.point});draft.moveChoice='PATROL';refreshDraft();}});
$('draft-patrol-remove').addEventListener('click',()=>{if(draft){draft.points.pop();refreshDraft();}});
$('draft-defense-pick').addEventListener('click',()=>{if(draft?.point){draft.defense={...draft.point};refreshDraft();}});
$('draft-defense-auto').addEventListener('click',()=>{if(draft){draft.defense=null;refreshDraft();}});
$('pick-height').addEventListener('click',()=>{if(!draft)return;const p=draft.point??worldToNearestGrid(selected.anchor);draft.ix=p.ix;draft.iz=p.iz;draft.phase='PICK_Y';setPickingView();});
$('pick-apply').addEventListener('click',()=>{if(!draft||draft.kind==='PATROL')return;try{if(draft.moveChoice==='MOVE'&&!draft.point)throw Error('목적지 위치를 선택하세요.');if(draft.moveChoice==='PATROL'&&(draft.points.length<2||new Set(draft.points.map(p=>JSON.stringify(p))).size<2))throw Error('서로 다른 경유점 두 개 이상을 선택하세요.');if(draft.moveChoice==='HOLD')setDestination(selected,null);else if(draft.moveChoice==='PATROL'){setPatrolRoute(selected,draft.points);setMovementPolicy(selected,'PATROL');}else{if(draft.changedPoint||!selected.movement.movePoint)setDestination(selected,draft.point);setMovementPolicy(selected,'MOVE');}setCombatPolicy(selected,draft.tactic);setDefenseAnchor(selected,draft.defense);endPicking();syncUI();updatePreview();}catch(e){setError(e.message);}});renderer.domElement.addEventListener('contextmenu',event=>{event.preventDefault();if(draft||state.phase!=='PREPARATION')return;const rect=renderer.domElement.getBoundingClientRect();pickNdc.set((event.clientX-rect.left)/rect.width*2-1,-(event.clientY-rect.top)/rect.height*2+1);pickRay.setFromCamera(pickNdc,camera);pickPlane.set(new THREE.Vector3(0,1,0),0);const hit=pickRay.ray.intersectPlane(pickPlane,pickWorld);startPicking('MOVE',hit?{x:THREE.MathUtils.clamp(hit.x,-60,60),z:THREE.MathUtils.clamp(hit.z,-60,60)}:{x:orbit.target.x,z:orbit.target.z});});renderer.domElement.addEventListener('pointermove',showPick);
renderer.domElement.addEventListener('wheel',event=>{if(!draft)return;event.preventDefault();pickingCamera.zoom=THREE.MathUtils.clamp(pickingCamera.zoom*Math.exp(-event.deltaY*0.001),1.25,8);pickingCamera.updateProjectionMatrix();},{passive:false});

const indicatorPoints = Array.from({ length: 48 }, (_, i) => { const a = i * Math.PI * 2 / 48; return new THREE.Vector3(Math.cos(a) * 1.3, Math.sin(a) * 1.3, 0); });
const selectedIndicator = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(indicatorPoints), new THREE.LineBasicMaterial({ color: 0x74dcff, depthTest: false }));
selectedIndicator.renderOrder = 2; selectedIndicator.visible=false;scene.add(selectedIndicator);const referenceGrid=new THREE.GridHelper(120,15,0x45687c,0x253c4b);referenceGrid.material.transparent=true;referenceGrid.material.opacity=.45;referenceGrid.material.depthWrite=false;scene.add(referenceGrid);const guideBuffer=(color,capacity)=>{const geo=new THREE.BufferGeometry(),array=new Float32Array(capacity*6);geo.setAttribute("position",new THREE.BufferAttribute(array,3).setUsage(THREE.DynamicDrawUsage));const lines=new THREE.LineSegments(geo,new THREE.LineBasicMaterial({color,transparent:true,opacity:.7,depthTest:false}));lines.frustumCulled=false;scene.add(lines);return {geo,array,lines};};const brackets=guideBuffer(0x74dcff,512),moveLines=guideBuffer(0x55ccbb,128),targetLines=guideBuffer(0xffcb70,128);function updateShipGuides(){for(const b of [brackets,moveLines,targetLines])b.count=0;const right=new THREE.Vector3(1,0,0).applyQuaternion(activeCamera.quaternion),up=new THREE.Vector3(0,1,0).applyQuaternion(activeCamera.quaternion),all=new Map(state.fleets.flatMap(f=>f.ships).filter(s=>s.alive).map(s=>[s.id,s]));const add=(b,a,c)=>{if((b.count+1)*6>b.array.length)return;b.array.set([a.x,a.y,a.z,c.x,c.y,c.z],b.count++*6);};for(const ship of selected.ships){if(!ship.alive)continue;const center=ship.position,r=Math.max(1.5,(ship.collisionRadius??1.1)*1.4);for(const x of [-1,1])for(const y of [-1,1]){const p=center.clone().addScaledVector(right,x*r).addScaledVector(up,y*r);add(brackets,p,p.clone().addScaledVector(right,-x*r*.35));add(brackets,p,p.clone().addScaledVector(up,-y*r*.35));}if($("show-movement").checked&&state.phase==="RUNNING"&&ship.displayMoveMode==="MOVE"&&ship.displayMoveTarget?.distanceToSquared(center)>.25){const goal=ship.displayMoveTarget;add(moveLines,center,goal);add(moveLines,goal.clone().addScaledVector(right,-.5),goal.clone().addScaledVector(right,.5));add(moveLines,goal.clone().addScaledVector(up,-.5),goal.clone().addScaledVector(up,.5));}if($("show-targets").checked){const counts=new Map();for(const w of ship.weapons??[])if(w.targetId&&all.has(w.targetId))counts.set(w.targetId,(counts.get(w.targetId)||0)+1);const ids=[...counts].sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0]));for(const [id] of (chosenShip===ship.id?ids:ids.slice(0,1)))add(targetLines,center,all.get(id).position);}}for(const b of [brackets,moveLines,targetLines]){b.geo.setDrawRange(0,b.count*2);b.geo.attributes.position.needsUpdate=true;b.lines.visible=!draft;}}
const mapCanvas = $('minimap');
const fleetLabels=new Map();function updateFleetLabels(){for(const f of state.fleets){let el=fleetLabels.get(f.id);if(!el){el=document.createElement('span');el.style.cssText='position:absolute;pointer-events:none;color:#a8d8dc;background:#101e2dbb;font:11px system-ui;padding:2px 4px;border-radius:3px';viewport.append(el);fleetLabels.set(f.id,el);}const p=f.anchor.clone().project(activeCamera),e=f.encounter;const stateLabel=e.active?(e.breakthrough?({FORMATION:'돌파 준비',CHARGE:'돌파 진입',TRANSIT:'돌파'}[e.breakthrough.phase]??'교전'):e.policy==='LINE'?'대치':'거점 방어'):f.pathBlockId?'대치':f.assembly?.phase==='ASSEMBLE'?'구성':f.movement.movePoint||f.movement.policy==='PATROL'?'항행':'정지';el.textContent=f.id+' · '+tacticLabels[f.tactics.policy]+' / '+stateLabel;el.hidden=!!draft||!$('show-formations').checked||!f.ships.some(s=>s.alive)||p.z< -1||p.z>1||Math.abs(p.x)>1||Math.abs(p.y)>1;el.style.left=((p.x*.5+.5)*viewport.clientWidth)+'px';el.style.top=((-p.y*.5+.5)*viewport.clientHeight)+'px';}for(const [id,el] of fleetLabels)if(!state.fleets.some(f=>f.id===id)){el.remove();fleetLabels.delete(id);}}
const mapContext = mapCanvas.getContext('2d');
let mapPlane = 'XZ';
let mapHitTargets = [];
const planeDefinitions = {
  XY: { horizontal: 'x', vertical: 'y', sign: 1, direction: [0, 0, 1], label: '오른쪽 +X · 위 +Y · 깊이 Z' },
  YZ: { horizontal: 'z', vertical: 'y', sign: 1, direction: [-1, 0, 0], label: '오른쪽 +Z · 위 +Y · 깊이 X' },
  XZ: { horizontal: 'x', vertical: 'z', sign: -1, direction: [0, 1, 0], label: '오른쪽 +X · 위 -Z · 높이 Y' },
};
function selectFleet(fleet) {
  if (draft || patrolEdit || !fleet || fleet.team !== 'ALLY') return;
  selected = fleet;
  chosenShip=null;shipMode=null; setError('');syncUI();$('fleet-tabs').querySelector('[data-fleet-id="'+CSS.escape(selected.id)+'"]')?.scrollIntoView({block:'nearest',inline:'nearest'});updatePreview();
  $('fleet-info').textContent=`아군 ${selected.id} 함대 · 생존 ${selected.ships.filter(s=>s.alive).length}/${selected.ships.length}척 · ${selected.encounter.active?'교전 중 · '+selected.encounter.enemyId+(selected.encounter.breakthrough?' · '+({FORMATION:'돌파 준비',CHARGE:'진입',TRANSIT:'돌파'}[selected.encounter.breakthrough.phase]||''):''):(selected.encounter.reason||'이동 중')} · 점수 ${state.scores.ALLY} : ${state.scores.ENEMY}`;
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
  const [ax,ay] = project(selected.anchor), [tx,ty] = project(selected.destination);
  ctx.strokeStyle = '#ffd46a';ctx.setLineDash([4,3]);ctx.beginPath();ctx.moveTo(ax,ay);const path=patrolEdit?.fleetId===selected.id?patrolEdit.points:selected.movement.policy==='PATROL'?selected.movement.patrolPoints:[];const active=patrolEdit?0:selected.movement.activeIndex,ordered=path.length?[...path.slice(active),...path.slice(0,active)]:[];for(const point of ordered){const [x,y]=project(patrolPointWorld(point));ctx.lineTo(x,y);}if(ordered.length){const [x,y]=project(patrolPointWorld(ordered[0]));ctx.lineTo(x,y);}else ctx.lineTo(tx,ty);ctx.stroke();ctx.setLineDash([]);path.forEach((point,i)=>{const [x,y]=project(patrolPointWorld(point));ctx.fillStyle=i===active&&!patrolEdit?'#ffd46a':'#88d9ff';ctx.beginPath();ctx.arc(x,y,6,0,Math.PI*2);ctx.fill();ctx.fillStyle='#101c2b';ctx.font='bold 9px system-ui';ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillText(String(i+1),x,y);});ctx.textAlign='start';ctx.textBaseline='alphabetic';
  ctx.beginPath();ctx.moveTo(tx-5,ty-5);ctx.lineTo(tx+5,ty+5);ctx.moveTo(tx+5,ty-5);ctx.lineTo(tx-5,ty+5);ctx.stroke();
  mapHitTargets = [];
  for(const f of state.fleets){
    if(f.emptyDraft&&!f.ships.some(s=>s.alive))continue;
    const [x,y] = project(f.anchor); const ally = f.team === 'ALLY';
    ctx.fillStyle=ally?'#59c8ff':'#ff7777';ctx.strokeStyle=f===selected?'#ffffff':'#0c1a27';ctx.lineWidth=f===selected?2.5:1;
    ctx.beginPath();if(ally)ctx.arc(x,y,5,0,Math.PI*2);else {ctx.moveTo(x,y-6);ctx.lineTo(x+6,y);ctx.lineTo(x,y+6);ctx.lineTo(x-6,y);ctx.closePath();}ctx.fill();ctx.stroke();
    ctx.fillStyle='#e8f4ff';ctx.font='11px system-ui';ctx.fillText(f.id,x+8,y-5);
    if(ally)mapHitTargets.push({fleet:f,x,y});
  }
  $('map-info').textContent = mapPlane+' 평면 · '+selected.id+' 함대 선택';
}
mapCanvas.addEventListener('click', event => {
  const rect = mapCanvas.getBoundingClientRect(), x = event.clientX - rect.left, y = event.clientY - rect.top;
  const hits=mapHitTargets.map(hit=>({...hit,d:Math.hypot(x-hit.x,y-hit.y)})).filter(hit=>hit.d<12).sort((a,b)=>a.d-b.d||a.fleet.id.localeCompare(b.fleet.id));
  if(hits.length&&!draft){const cluster=hits.filter(hit=>hit.d<=hits[0].d+2),current=cluster.findIndex(hit=>hit.fleet===selected);selectFleet(cluster[(current+1)%cluster.length].fleet);}
});
const picker = new THREE.Raycaster(), pointer = new THREE.Vector2();
let pointerStart=null;
function panPicking(dx,dy){if(!draft)return;const scale=150/(Math.max(1,renderer.domElement.clientHeight)*pickingCamera.zoom);if(draft.phase==='PICK_XZ'){pickingCamera.position.x=THREE.MathUtils.clamp(pickingCamera.position.x-dx*scale,BATTLEFIELD.min.x,BATTLEFIELD.max.x);pickingCamera.position.z=THREE.MathUtils.clamp(pickingCamera.position.z-dy*scale,BATTLEFIELD.min.z,BATTLEFIELD.max.z);}else{pickingCamera.position.z=THREE.MathUtils.clamp(pickingCamera.position.z-dx*scale,BATTLEFIELD.min.z,BATTLEFIELD.max.z);pickingCamera.position.y=THREE.MathUtils.clamp(pickingCamera.position.y+dy*scale,BATTLEFIELD.min.y,BATTLEFIELD.max.y);}pickingCamera.updateMatrixWorld(true);pickMarker.visible=false;}
function movePicking(dt){if(!draft)return;const dx=(cameraKeys.has('KeyD')?1:0)-(cameraKeys.has('KeyA')?1:0),dy=(cameraKeys.has('KeyW')?1:0)-(cameraKeys.has('KeyS')?1:0);if(dx||dy){const speed=18*dt,scale=150/(Math.max(1,renderer.domElement.clientHeight)*pickingCamera.zoom);panPicking(-dx*speed/scale,dy*speed/scale);}}
renderer.domElement.addEventListener('pointerdown',event=>{if(event.button!==0)return;pointerStart={x:event.clientX,y:event.clientY,lastX:event.clientX,lastY:event.clientY,dragged:false};if(draft)renderer.domElement.setPointerCapture(event.pointerId);});
renderer.domElement.addEventListener('pointermove',event=>{if(!draft||!pointerStart)return;const distance=Math.hypot(event.clientX-pointerStart.x,event.clientY-pointerStart.y);if(distance>4)pointerStart.dragged=true;if(pointerStart.dragged){panPicking(event.clientX-pointerStart.lastX,event.clientY-pointerStart.lastY);pointerStart.lastX=event.clientX;pointerStart.lastY=event.clientY;}});
renderer.domElement.addEventListener('pointerup',event=>{
  if(!pointerStart||pointerStart.dragged||Math.hypot(event.clientX-pointerStart.x,event.clientY-pointerStart.y)>4){pointerStart=null;return;}
  pointerStart=null;if(draft){commitPick(event);return;}
  const rect=renderer.domElement.getBoundingClientRect();pointer.set((event.clientX-rect.left)/rect.width*2-1,-(event.clientY-rect.top)/rect.height*2+1);picker.setFromCamera(pointer,camera);
  const liveIds=new Set(state.fleets.flatMap(f=>f.ships.filter(ship=>ship.alive).map(ship=>ship.id)));const hit=picker.intersectObjects([...views.entries()].filter(([id])=>liveIds.has(id)).map(([,view])=>view),true)[0];if(!hit)return;let object=hit.object;while(object&&!object.userData.shipId)object=object.parent;if(object){const fleet=state.fleets.find(f=>f.ships.some(ship=>ship.id===object.userData.shipId&&ship.alive));if(fleet)selectFleet(fleet);}
});
renderer.domElement.addEventListener('pointercancel',()=>{pointerStart=null;});
let previewKey='',previewPositions=[];
function updatePreview(){
  const showGuides=$('show-guides').checked;slotGroup.visible=showGuides;waypointGroup.visible=showGuides;tacticalGroup.visible=showGuides;route.visible=showGuides;targetMarker.visible=showGuides;
  const key=[selected.id,selected.tactics.revision,selected.movement.revision,...Object.values(selected.spacingLevels),...selected.ships.map(s=>s.id+':'+s.alive),...selected.anchor.toArray(),...selected.rotation.toArray()].join('|');if(state.phase!=='RUNNING'&&key!==previewKey){previewKey=key;previewPositions=slots(selected);}const positions=state.phase==='RUNNING'?(selected.preparedMovement?.points??[]):previewPositions;
  while(slotGroup.children.length>positions.length)slotGroup.remove(slotGroup.children[slotGroup.children.length-1]);
  while(slotGroup.children.length<positions.length)slotGroup.add(new THREE.Mesh(markerGeometry,markerMaterial));
  positions.forEach((p,i)=>slotGroup.children[i].position.copy(p));
  targetMarker.visible=showGuides&&!!selected.destinationIndex;targetMarker.position.copy(selected.destination);
  const tactical=selected.encounter.active?(selected.encounter.breakthrough?[selected.encounter.breakthrough.entry,selected.encounter.breakthrough.exit]:[]):[];while(tacticalGroup.children.length>tactical.length)tacticalGroup.remove(tacticalGroup.children.at(-1));while(tacticalGroup.children.length<tactical.length){const marker=new THREE.Mesh(tacticalGeometry,tacticalMaterial);marker.renderOrder=4;tacticalGroup.add(marker);}tactical.forEach((p,i)=>tacticalGroup.children[i].position.copy(p));
  const defense=selected.encounter.active&&selected.encounter.policy==='POINT_DEFENSE'?selected.encounter.defensePoint:selected.tactics.policy==='POINT_DEFENSE'?(selected.tactics.defenseAnchor?gridToWorld(selected.tactics.defenseAnchor):selected.destination):null;defenseMarker.visible=!!defense&&showGuides;if(defense)defenseMarker.position.copy(defense);
  const path=patrolEdit?.fleetId===selected.id?patrolEdit.points:selected.movement.policy==='PATROL'?selected.movement.patrolPoints:[];
  const points=path.map(p=>patrolPointWorld(p)),active=patrolEdit?0:selected.movement.activeIndex,ordered=points.length?[...points.slice(active),...points.slice(0,active)]:[];lineGeometry.setFromPoints(ordered.length?[selected.anchor,...ordered,ordered[0]]:[selected.anchor,selected.destination]);
  const signature=selected.id+'|'+active+'|'+!!patrolEdit+'|'+JSON.stringify(path);if(signature!==waypointSignature){waypointSignature=signature;while(waypointGroup.children.length){const old=waypointGroup.children[0];waypointGroup.remove(old);old.material.map.dispose();old.material.dispose();}
    points.forEach((position,index)=>{const canvas=document.createElement('canvas');canvas.width=64;canvas.height=64;const ctx=canvas.getContext('2d');ctx.fillStyle=index===active&&!patrolEdit?'#ffd46a':'#88d9ff';ctx.beginPath();ctx.arc(32,32,27,0,Math.PI*2);ctx.fill();ctx.fillStyle='#101c2b';ctx.font='bold 32px sans-serif';ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillText(String(index+1),32,33);const texture=new THREE.CanvasTexture(canvas);const sprite=new THREE.Sprite(new THREE.SpriteMaterial({map:texture,depthTest:false}));sprite.position.copy(position);sprite.scale.set(1.7,1.7,1);sprite.renderOrder=4;waypointGroup.add(sprite);});
  }
}
function refreshInputs(){
  $('destination-info').textContent=selected.movement.policy==='PATROL'?'경유점 '+selected.movement.patrolPoints.length+'개':'';
  $('pick-position').textContent='명령 편집';
  const levels=Object.values(selected.spacingLevels),common=levels.every(x=>x===levels[0])?levels[0]:null;$('spacing-label').textContent=common?({tight:'좁게',normal:'보통',wide:'넓게'}[common]):'개별 설정';
  for(const button of document.querySelectorAll('[data-spacing]')){const checked=button.dataset.spacing===common;button.setAttribute('aria-checked',String(checked));button.tabIndex=checked||(!common&&button.dataset.spacing==='normal')?0:-1;button.disabled=state.phase!=='PREPARATION'||!!draft||!!patrolEdit||selected.ships.length<=1;}
  const counts=dimensions(selected.ships.length);

  for(const [i,axis] of ['x','y','z'].entries()) {
    const field=$(`spacing-${axis}`);field.disabled=state.phase!=='PREPARATION'||!!draft||!!patrolEdit||counts[i]<=1;
    field.title=counts[i]<=1?'이 방향은 한 층이므로 간격이 적용되지 않습니다.':'';
    for(const radio of field.querySelectorAll('input'))radio.checked=radio.value===selected.spacingLevels[axis];
  }
}
let draggedShip=null,draggedReserve=null,chosenShip=null;
function refreshFleetTabs(){
  const tabs=$('fleet-tabs'),focusedFleet=document.activeElement?.dataset?.fleetId,scroll= tabs.scrollTop;tabs.replaceChildren();
  for(const fleet of friendly){const button=document.createElement('button');button.type='button';button.dataset.fleetId=fleet.id;button.textContent=fleet.id+' · '+fleet.ships.filter(s=>s.alive).length;button.title=fleet.id+' 함대 · '+fleet.ships.filter(s=>s.alive).length+'/'+fleet.ships.length;button.setAttribute('aria-label',button.title);button.setAttribute('role','tab');button.setAttribute('aria-selected',String(fleet===selected));button.setAttribute('aria-pressed',String(fleet===selected));button.disabled=!!draft||!!patrolEdit;
    button.addEventListener('click',()=>{if(shipMode==='transfer'&&chosenShip&&fleet!==selected){transfer(chosenShip,fleet);shipMode=null;chosenShip=null;syncUI();}else if(shipMode==='transfer'){setError('이동할 다른 함대를 선택하세요.');}else selectFleet(fleet);});
    button.addEventListener('dragover',e=>{if((draggedReserve||(draggedShip&&fleet!==selected))&&state.phase==='PREPARATION'&&!draft){e.preventDefault();button.classList.add('drop-target');}});
    button.addEventListener('dragleave',()=>button.classList.remove('drop-target'));
    button.addEventListener('drop',e=>{e.preventDefault();button.classList.remove('drop-target');if(draggedReserve){const result=assignReserve(state,'ALLY',draggedReserve,fleet.id);setError(result.ok?'':result.reason);refreshEconomy();}else if(draggedShip&&fleet!==selected)transfer(draggedShip.id,fleet);draggedShip=null;draggedReserve=null;});tabs.append(button);
  }
  const add=document.createElement('button');add.type='button';add.className='fleet-add';add.textContent='+';add.title='새 함대 추가';add.setAttribute('aria-label','새 함대 추가');add.disabled=state.phase!=='PREPARATION'||!!draft||!!patrolEdit;add.addEventListener('click',()=>{const result=createEmptyFleet(state,selected.id);if(!result.ok){setError(result.reason);return;}friendly.push(result.fleet);selectFleet(result.fleet);});$('fleet-add-slot').replaceChildren(add);tabs.scrollTop=scroll;if(focusedFleet)tabs.querySelector('[data-fleet-id="'+CSS.escape(focusedFleet)+'"]')?.focus({preventScroll:true});
}
function swapShips(a,b){if(state.phase!=='PREPARATION'||draft||patrolEdit||a===b)return;const from=selected.ships.findIndex(s=>s.id===a),to=selected.ships.findIndex(s=>s.id===b);if(from<0||to<0)return;[selected.ships[from],selected.ships[to]]=[selected.ships[to],selected.ships[from]];chosenShip=null;shipMode=null;refreshShips();updatePreview();}
function refreshShips(){
  const list=$('ships'),focused=document.activeElement?.dataset?.shipId,scroll=list.scrollTop;list.replaceChildren();const offsets=grid(selected.ships.length,selected.size),layers=new Map();offsets.forEach((p,i)=>{const key=p.y.toFixed(6);if(!layers.has(key))layers.set(key,[]);layers.get(key).push(selected.ships[i]);});
  const ordered=[...layers.entries()].sort((a,b)=>Number(b[0])-Number(a[0]));ordered.forEach(([,entries],layer)=>{const line=document.createElement('div');line.className='ship-layer';const label=document.createElement('span');label.className='layer-label';label.textContent=ordered.length===1?'중층':layer===0?'상층':layer===ordered.length-1?'하층':'중층';line.append(label);const cards=document.createElement('div');cards.className='layer-cards';line.append(cards);
    for(const ship of entries){const card=document.createElement('button');card.type='button';card.className='ship'+(ship.alive?'':' dead')+(chosenShip===ship.id?' selected':'');card.dataset.shipId=ship.id;card.draggable=state.phase==='PREPARATION'&&!draft&&!patrolEdit&&ship.alive;card.setAttribute('aria-pressed',String(chosenShip===ship.id));card.setAttribute('aria-label',ship.id+' · '+(ship.alive?'체력 '+ship.hp+'/'+ship.maxHp:'격침'));const name=document.createElement('span');name.className='ship-name';name.textContent=ship.id+' '+ship.shipType;const hp=document.createElement('span');hp.className='hp-value';hp.textContent=ship.alive?'HP '+ship.hp+'/'+ship.maxHp:'격침';const shield=document.createElement('span');shield.className='shield-value';shield.textContent='실드 '+(ship.shield??0)+'/'+(ship.maxShield??0);card.append(name,hp,shield);const health=document.createElement('span');health.className='ship-health';const fill=document.createElement('i');fill.style.width=Math.max(0,ship.hp/ship.maxHp*100)+'%';health.append(fill);card.append(health);
      card.addEventListener('click',()=>{if(draft||patrolEdit)return;if(shipMode==='reorder'&&chosenShip&&chosenShip!==ship.id){swapShips(chosenShip,ship.id);return;}chosenShip=chosenShip===ship.id?null:ship.id;shipMode=null;refreshShips();});
      card.addEventListener('dragstart',e=>{draggedShip={id:ship.id,fleetId:selected.id};shipMode=null;e.dataTransfer.effectAllowed='move';e.dataTransfer.setData('text/plain',ship.id);});card.addEventListener('dragover',e=>{if(draggedShip&&draggedShip.id!==ship.id){e.preventDefault();card.classList.add('drop-target');}});card.addEventListener('dragleave',()=>card.classList.remove('drop-target'));card.addEventListener('drop',e=>{e.preventDefault();if(draggedShip&&draggedShip.fleetId===selected.id)swapShips(draggedShip.id,ship.id);draggedShip=null;});card.addEventListener('dragend',()=>{draggedShip=null;document.querySelectorAll('.drop-target').forEach(n=>n.classList.remove('drop-target'));});cards.append(card);
    }list.append(line);
  });const ship=selected.ships.find(s=>s.id===chosenShip);$('ship-details').hidden=!ship;if(ship){$('ship-detail-text').textContent=shipMode==='reorder'?'교환할 배치 카드를 선택하세요.':shipMode==='transfer'?'위의 함대 목록에서 이동할 함대를 선택하세요.':ship.id+' · '+(balance?.shipSpecs.get(ship.shipType)?.display_name??ship.shipType)+' · '+(ship.alive?'체력 '+ship.hp+' / '+ship.maxHp+' · 실드 '+(ship.shield??0)+' / '+(ship.maxShield??0):'격침');const editable=state.phase==='PREPARATION'&&!draft&&!patrolEdit&&ship.alive;$('reorder-ship').disabled=!editable;$('move-ship').disabled=!editable;}$('ship-actions').hidden=state.phase!=='PREPARATION';list.scrollTop=scroll;if(focused)list.querySelector('[data-ship-id="'+CSS.escape(focused)+'"]')?.focus({preventScroll:true});
}
function removeEmptyFleet(fleet){
  if(fleet.ships.some(s=>s.alive))return false;
  for(const unit of fleet.ships){const rig=rigs.get(unit.id),view=views.get(unit.id);if(view)scene.remove(view);rig?.safety.dispose();rigs.delete(unit.id);views.delete(unit.id);}
  for(const reserve of state.reserves)if(reserve.status==='ASSIGNED'&&reserve.fleetId===fleet.id){reserve.status='OWNED';reserve.fleetId=null;reserve.reason='함대가 삭제되어 배정이 해제되었습니다.';}
  const i=state.fleets.indexOf(fleet);if(i>=0)state.fleets.splice(i,1);const j=friendly.indexOf(fleet);if(j>=0)friendly.splice(j,1);return true;
}
function transfer(id,other){
  if(state.phase!=='PREPARATION'||draft||patrolEdit||!other||other===selected)return;const source=selected,unit=source.ships.find(s=>s.id===id);if(!unit?.alive)return;
  const otherSize=sizeForSpacing(other.ships.length+1,other.spacingLevels,other.tactics.policy);if(!validateSize(other.ships.length+1,otherSize,other.tactics.policy)){setError('대상 함대의 간격을 확인하세요.');return;}
  source.ships.splice(source.ships.indexOf(unit),1);other.ships.push(unit);unit.fleetId=other.id;other.emptyDraft=false;source.size.copy(sizeForSpacing(source.ships.length,source.spacingLevels,source.tactics.policy));other.size.copy(otherSize);chosenShip=null;
  if(!source.ships.some(s=>s.alive)){removeEmptyFleet(source);selected=other;}
  shipMode=null;setError('');syncUI();updatePreview();
}
function beginPatrolEdit(){if(state.phase!=='PREPARATION'||draft||patrolEdit)return;patrolEdit={fleetId:selected.id,baseRevision:selected.movement.revision,points:selected.movement.patrolPoints.map(p=>({...p})),dragIndex:null,selectedIndex:null};syncUI();updatePreview();}
function cancelPatrolEdit(){if(!patrolEdit)return;patrolEdit=null;setError('');syncUI();updatePreview();}
function refreshPatrolEditor(){const editor=$('patrol-editor');editor.hidden=!patrolEdit;if(!patrolEdit)return;const list=$('patrol-points');list.replaceChildren();patrolEdit.points.forEach((point,index)=>{const card=document.createElement('div');card.className='waypoint'+(patrolEdit.selectedIndex===index?' selected':'');card.draggable=!draft;const btn=document.createElement('button');btn.type='button';btn.textContent='경유점 '+(index+1);btn.title='순서를 바꾸려면 두 경유점을 차례로 선택하세요.';btn.disabled=!!draft;btn.addEventListener('click',()=>{if(patrolEdit.selectedIndex===null)patrolEdit.selectedIndex=index;else{const from=patrolEdit.selectedIndex;const [item]=patrolEdit.points.splice(from,1);patrolEdit.points.splice(index,0,item);patrolEdit.selectedIndex=null;}refreshPatrolEditor();updatePreview();});const del=document.createElement('button');del.type='button';del.textContent='×';del.title='경유점 삭제';del.disabled=!!draft;del.addEventListener('click',()=>{patrolEdit.points.splice(index,1);patrolEdit.selectedIndex=null;refreshPatrolEditor();updatePreview();});card.append(btn,del);card.addEventListener('dragstart',e=>{patrolEdit.dragIndex=index;e.dataTransfer.setData('text/plain',String(index));});card.addEventListener('dragover',e=>e.preventDefault());card.addEventListener('drop',e=>{e.preventDefault();const from=patrolEdit.dragIndex;if(from===null)return;const [item]=patrolEdit.points.splice(from,1);patrolEdit.points.splice(index,0,item);patrolEdit.dragIndex=null;patrolEdit.selectedIndex=null;refreshPatrolEditor();updatePreview();});list.append(card);});$('patrol-add').disabled=!!draft||patrolEdit.points.length>=32;$('patrol-save').disabled=!!draft;$('patrol-cancel').disabled=!!draft;}
$('policy-move').addEventListener('click',()=>{if(state.phase!=='PREPARATION'||draft||patrolEdit)return;try{setMovementPolicy(selected,'MOVE');syncUI();updatePreview();}catch(e){setError(e.message);}});
$('policy-patrol').addEventListener('click',()=>beginPatrolEdit());
$('patrol-add').addEventListener('click',()=>startPicking('PATROL'));
$('patrol-cancel').addEventListener('click',cancelPatrolEdit);
$('patrol-save').addEventListener('click',()=>{if(!patrolEdit||draft)return;try{if(selected.id!==patrolEdit.fleetId||selected.movement.revision!==patrolEdit.baseRevision)throw Error('함대 명령이 변경되어 다시 편집해야 합니다.');setPatrolRoute(selected,patrolEdit.points);setMovementPolicy(selected,'PATROL');patrolEdit=null;setError('');syncUI();updatePreview();}catch(e){setError(e.message);}});
function setEconomy(open){if(draft||patrolEdit)return;$('economy-menu').hidden=!open;document.body.classList.toggle('shop-open',open);$('toggle-economy').setAttribute('aria-expanded',String(open));if(open&&innerWidth<900){document.body.classList.remove('fleet-open');$('toggle-fleet').setAttribute('aria-expanded','false');}resizeViewport();}
function setFleetPanel(open){if(draft||patrolEdit)return;document.body.classList.toggle('fleet-open',open);$('toggle-fleet').setAttribute('aria-expanded',String(open));if(open&&innerWidth<900)setEconomy(false);resizeViewport();}
$('toggle-economy').addEventListener('click',()=>setEconomy($('economy-menu').hidden));$('close-economy').addEventListener('click',()=>{setEconomy(false);$('toggle-economy').focus();});$('toggle-fleet').addEventListener('click',()=>setFleetPanel(!document.body.classList.contains('fleet-open')));$('close-fleet').addEventListener('click',()=>{setFleetPanel(false);$('toggle-fleet').focus();});
$('reorder-ship').addEventListener('click',()=>{if(state.phase!=='PREPARATION'||draft||patrolEdit||!chosenShip)return;shipMode='reorder';refreshShips();});$('move-ship').addEventListener('click',()=>{if(state.phase!=='PREPARATION'||draft||patrolEdit||!chosenShip)return;shipMode='transfer';refreshShips();});$('cancel-ship').addEventListener('click',()=>{chosenShip=null;shipMode=null;refreshShips();});
for(const button of document.querySelectorAll('[data-spacing]'))button.addEventListener('click',()=>{if(state.phase!=='PREPARATION'||draft||patrolEdit)return;const levels={x:button.dataset.spacing,y:button.dataset.spacing,z:button.dataset.spacing},size=sizeForSpacing(selected.ships.length,levels,selected.tactics.policy);if(!validateSize(selected.ships.length,size,selected.tactics.policy)){setError('이 간격은 현재 편성에 적용할 수 없습니다.');return;}selected.spacingLevels=levels;selected.size.copy(size);setError('');refreshInputs();updatePreview();updateStatus();});
for(const group of document.querySelectorAll('[role=radiogroup]'))group.addEventListener('keydown',event=>{if(!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Home','End'].includes(event.key)||!event.target.matches('[role=radio]'))return;event.preventDefault();const buttons=[...group.querySelectorAll('[role=radio]')].filter(b=>!b.disabled),index=buttons.indexOf(event.target);if(!buttons.length)return;const next=event.key==='Home'?0:event.key==='End'?buttons.length-1:(index+(['ArrowRight','ArrowDown'].includes(event.key)?1:-1)+buttons.length)%buttons.length;buttons[next].focus();buttons[next].click();});
window.addEventListener('keydown',event=>{if(event.defaultPrevented||event.key!=='Escape'||draft||patrolEdit)return;if(chosenShip){chosenShip=null;shipMode=null;refreshShips();}else if(!$('economy-menu').hidden)setEconomy(false);else if(innerWidth<900)setFleetPanel(false);});
for(const axis of ['x','y','z'])$(`spacing-${axis}`).addEventListener('change',event=>{
  if(state.phase!=='PREPARATION'||draft||patrolEdit){refreshInputs();return;}
  if(!event.target.matches('input[type=radio]'))return;const levels={...selected.spacingLevels,[axis]:event.target.value};
  const size=sizeForSpacing(selected.ships.length,levels,selected.tactics.policy);
  if(!validateSize(selected.ships.length,size,selected.tactics.policy)){setError('이 간격은 현재 대형에 적용할 수 없습니다.');refreshInputs();return;}
  selected.spacingLevels=levels;selected.size.copy(size);setError('');refreshInputs();updatePreview();
});
function syncUI(){
  const prep=state.phase==='PREPARATION',editing=!!draft||!!patrolEdit;document.body.classList.toggle('running',state.phase==='RUNNING');refreshFleetTabs();
  $('pick-position').disabled=!prep||editing;for(const [id,policy] of [['policy-move','MOVE'],['policy-patrol','PATROL']]){const button=$(id),checked=selected.movement.policy===policy;button.disabled=!prep||editing;button.setAttribute('aria-checked',String(checked));button.tabIndex=checked?0:-1;}
  for(const button of document.querySelectorAll('[data-tactic]')){const checked=button.dataset.tactic===selected.tactics.policy;button.disabled=!prep||editing;button.title=tacticDescriptions[button.dataset.tactic];button.setAttribute('aria-checked',String(checked));button.tabIndex=checked?0:-1;}
  $('tactic-description').textContent=tacticDescriptions[selected.tactics.policy];$('tactic-info').textContent='';
  for(const group of document.querySelectorAll('[role=radiogroup]'))if(!group.querySelector('[role=radio]:not(:disabled)[tabindex="0"]')){const first=group.querySelector('[role=radio]:not(:disabled)');if(first)first.tabIndex=0;}
  $('defense-controls').hidden=selected.tactics.policy!=='POINT_DEFENSE';$('pick-defense').disabled=!prep||editing;$('defense-auto').disabled=!prep||editing||!selected.tactics.defenseAnchor;$('defense-info').textContent=selected.tactics.defenseAnchor?'사용자 지정 거점':'자동 지정 · 현재 이동 목표';
  for(const button of document.querySelectorAll('[data-camera-plane]'))button.disabled=editing;
  $('toggle-economy').disabled=editing;$('toggle-fleet').disabled=editing;$('start').disabled=!prep||editing||!prepareUnitView||!state.assetsAvailable||!!state.result||!!balanceError;$('start').title=balanceError?'밸런스 데이터: '+balanceError:!prepareUnitView?'함선 모델을 불러오는 중입니다.':!state.assetsAvailable?'사용 가능한 함선 모델을 확인하세요.':'';$('pause').disabled=state.phase!=='RUNNING';$('start').hidden=state.phase==='RUNNING';$('pause').hidden=state.phase!=='RUNNING';$('start').textContent=editing?'편집 중':state.time===0?'전투 시작':state.remaining<=0?'다음 전투':'전투 재개';
  refreshInputs();refreshShips();refreshEconomy();refreshPatrolEditor();updateStatus();
}
const {updateEconomySummary,updateStatus}=createStatusUI({$,state,SCORE_CONFIG,ECONOMY_CONFIG,tacticLabels,getSlots:f=>f.preparedMovement?.points??[],getContext:()=>({selected,draft,patrolEdit,manualPaused}),getShipPrice:()=>balance?.shipSpecs.get($('ship-type').value)?.price});
function refreshEconomy(){
  const prep=state.phase==='PREPARATION'&&!draft&&!patrolEdit,price=balance?.shipSpecs.get($('ship-type').value)?.price??ECONOMY_CONFIG.price;$('buy-ship').disabled=!prep||state.scores.ALLY<price||!prepareUnitView||!state.assetsAvailable;
  $('buy-ship').title=!state.assetsAvailable?'사용 가능한 함선 모델이 없습니다.':state.scores.ALLY<price?'점수가 부족합니다.':'';
  updateEconomySummary();
  const owned=state.reserves.filter(r=>r.team==='ALLY'&&(r.status==='OWNED'||r.status==='ASSIGNED')),unassigned=owned.filter(r=>r.status==='OWNED').length,waiting=owned.length-unassigned;$('reserve-count').textContent=owned.length?'· '+owned.length:'';$('reserve-status').textContent=owned.length?'미배정 '+unassigned+'척 · 투입 대기 '+waiting+'척':'보유한 예비 함선이 없습니다.';
  const list=$('reserves');list.replaceChildren();for(const reserve of owned){const item=document.createElement('div');item.className='reserve-item';item.draggable=prep;item.addEventListener('dragstart',e=>{draggedReserve=reserve.id;e.dataTransfer.setData('text/plain',reserve.id);});item.addEventListener('dragend',()=>draggedReserve=null);const label=document.createElement('span');label.textContent=reserve.id+' · '+reserve.typeId+' · '+(reserve.status==='OWNED'?'미배정 · 투입되지 않음':reserve.fleetId==='NEW'?'새 함대 · 투입 대기':reserve.fleetId+' 함대 · 투입 대기')+(reserve.reason?' · '+reserve.reason:'');item.append(label);const assignments=document.createElement('div');assignments.className='assignments';item.append(assignments);
    const bind=(text,target)=>{const button=document.createElement('button');button.textContent=text;button.disabled=!prep;button.setAttribute('aria-pressed',String(reserve.fleetId===target&&reserve.status==='ASSIGNED'));button.addEventListener('click',()=>{const result=assignReserve(state,'ALLY',reserve.id,target);setError(result.ok?'':result.reason);refreshEconomy();});assignments.append(button);};for(const f of friendly)bind(f.id+' 함대',f.id);bind('새 함대','NEW');if(reserve.status==='ASSIGNED')bind('배정 취소',null);list.append(item);
  }
}
$('ship-type').addEventListener('change',()=>refreshEconomy());
if(balance)for(const spec of balance.shipSpecs.values())if(spec.enabled){const name=/[�?]/.test(spec.display_name)?(spec.id.startsWith('LC')?'경순양함 ':'구축함 ')+spec.id.slice(-2):spec.display_name;$('ship-type').add(new Option(spec.id+' · '+name,spec.id));}
if(balance?.shipSpecs.get('LC01')?.enabled)$('ship-type').value='LC01';
$('buy-ship').addEventListener('click',()=>{const result=purchaseShip(state,'ALLY',$('ship-type').value,'ui-'+(++purchaseCounter));if(result.ok)assignReserve(state,'ALLY',result.shipId,selected.id);setError(result.ok?'':result.reason);refreshEconomy();syncUI();});
$('start').addEventListener('click',()=>{
  if(state.phase!=='PREPARATION'||draft||patrolEdit||!prepareUnitView||balanceError)return;
  for(const fleet of [...friendly])if(fleet.emptyDraft&&!fleet.ships.length&&!state.reserves.some(r=>r.status==='ASSIGNED'&&r.fleetId===fleet.id)){removeEmptyFleet(fleet);if(selected===fleet)selected=friendly[0];}
  manualPaused=false;chosenShip=null;shipMode=null;prepareEnemyAI(state);const result=deployReserves(state,prepareUnitView);friendly.splice(0,friendly.length,...state.fleets.filter(f=>f.team==='ALLY'));checkRecovery(state);if(!state.result)start(state);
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
  const fleetStatus=friendly.flatMap(f=>f.ships.map(s=>s.id+':'+s.alive)).join('|');if(fleetStatus!==lastFleetStatus&&!draggedShip&&!shipMode){lastFleetStatus=fleetStatus;refreshFleetTabs();refreshShips();}if(ms-(state.lastRosterRefresh??0)>=100){state.lastRosterRefresh=ms;for(const ship of selected.ships){const card=$('ships').querySelector('[data-ship-id="'+CSS.escape(ship.id)+'"]');if(!card)continue;card.querySelector('.hp-value').textContent=ship.alive?'HP '+ship.hp+'/'+ship.maxHp:'격침';card.querySelector('.shield-value').textContent='실드 '+(ship.shield??0)+'/'+(ship.maxShield??0);const fill=card.querySelector('.ship-health i');if(fill)fill.style.width=Math.max(0,ship.hp/ship.maxHp*100)+'%';}const unit=selected.ships.find(s=>s.id===chosenShip);if(unit&&!$('ship-details').hidden&&!shipMode){const counts=new Map();for(const weapon of unit.weapons??[])if(weapon.targetId)counts.set(weapon.targetId,(counts.get(weapon.targetId)||0)+1);$('ship-detail-text').textContent=unit.id+' · '+unit.shipType+' · HP '+unit.hp+'/'+unit.maxHp+' · 실드 '+(unit.shield??0)+'/'+(unit.maxShield??0)+' · 표적 '+([...counts].map(([id,n])=>id+' ('+n+'문)').join(', ')||'없음');}}
  updateStatus();
  const visualStart=state.profile?performance.now():null;updateVisualEffects(elapsed,manualPaused);
  for(const f of state.fleets)for(const s of f.ships){const view=views.get(s.id);if(view)impactEffects.syncShipView(s,view,rawElapsed>=.12&&!manualPaused?previousVisualTime:null);}
  updateRays();if(visualStart!==null&&measuredFrame){state.profile.ms.visualEffects=(state.profile.ms.visualEffects||0)+performance.now()-visualStart;state.profile.frames++;}
  updatePreview();updateShipGuides();updateFleetLabels();
  selectedIndicator.position.copy(selected.anchor);
  selectedIndicator.quaternion.copy(activeCamera.quaternion);
  // Status text is updated without replacing interactive controls.
  if(draft)movePicking(elapsed);else{orbit.update();moveCamera(elapsed);}$('zoom-debug').textContent=draft?'입력 줌 '+pickingCamera.zoom.toFixed(2)+'×':'카메라 거리 '+camera.position.distanceTo(orbit.target).toFixed(1);const renderStart=state.profile&&measuredFrame?performance.now():null;renderer.render(scene,activeCamera);if(ms-(state.lastMapRefresh??0)>=100){state.lastMapRefresh=ms;drawMinimap();}if(renderStart!==null)state.profile.ms.renderSubmit=(state.profile.ms.renderSubmit||0)+performance.now()-renderStart;
});
