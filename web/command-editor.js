import * as THREE from 'three';
import {applyFleetDraft} from './command-draft.js?v=jump-20261201f';
export function createCommandEditor(ctx,{state,renderer,camera,orbit,pickingCamera,cameraKeys,resizeViewport,resizePickingCamera,setPickingView,samplePick,showPick,pickGrid,pickMarker,pickGuide,pickColumn,pickRow,pickNdc,pickRay,pickPlane,pickWorld,BATTLEFIELD,gridToWorld,worldToNearestGrid,setDestination,setMovementPolicy,setPatrolRoute,setCombatPolicy,setDefenseAnchor,declareHyperspace,setError,syncUI,updatePreview,$}){
let menuOpen=false;
function closeMenu(){menuOpen=false;$('pick-panel').hidden=true;}
function openMenu(event){const panel=$('pick-panel');panel.hidden=false;menuOpen=true;const rect=renderer.domElement.getBoundingClientRect(),box=panel.getBoundingClientRect();panel.style.left=Math.max(rect.left,Math.min(event.clientX,rect.right-box.width))+'px';panel.style.top=Math.max(rect.top,Math.min(event.clientY,rect.bottom-box.height))+'px';pickMarker.visible=false;refreshDraft();}
function startPicking(kind='MOVE',center=null){
  if(state.phase!=='PREPARATION'||ctx.draft)return;if(ctx.selected.jump&&!['FAILED','COMPLETE'].includes(ctx.selected.jump.phase)){setError('도약이 확정된 함대의 명령은 변경할 수 없습니다.');return;}if(ctx.selected.emptyDraft&&(ctx.selected.stagedShips?.length??0)+state.reserves.filter(r=>r.status==='ASSIGNED'&&r.fleetId===ctx.selected.id).length<4){setError('신규 함대는 4척 이상 편성해야 명령할 수 있습니다.');return;}
  // Match the perspective view's visible height at its orbit target. The two
  // projections differ away from that plane, so this is an approximate match.
  const viewDistance=camera.position.distanceTo(orbit.target);
  const visibleHeight=2*Math.tan(THREE.MathUtils.degToRad(camera.getEffectiveFOV())/2)*viewDistance;
  pickingCamera.zoom=THREE.MathUtils.clamp(150/Math.max(visibleHeight,1e-6),1.25,8);
  document.body.classList.add('picking');resizeViewport();
  const patrol=ctx.selected.movement.policy==='PATROL',target=patrol?ctx.selected.movement.patrolPoints[0]:ctx.selected.movement.movePoint;
  ctx.draft={kind,phase:'PICK_XZ',fleetId:ctx.selected.id,ix:null,iz:null,hover:null,xzCenter:center,target:target?{...target}:null,roundTrip:patrol,originalTarget:JSON.stringify(target??null),originalRoundTrip:patrol,defenseMode:false,defense:ctx.selected.tactics.defenseAnchor?{...ctx.selected.tactics.defenseAnchor}:null,originalDefense:JSON.stringify(ctx.selected.tactics.defenseAnchor),tactic:ctx.selected.tactics.policy,jump:false,snapshot:{position:camera.position.clone(),quaternion:camera.quaternion.clone(),zoom:camera.zoom,target:orbit.target.clone(),enabled:orbit.enabled}};
  cameraKeys.clear();if(document.activeElement instanceof HTMLElement)document.activeElement.blur();orbit.enabled=false;ctx.activeCamera=pickingCamera;pickGrid.visible=true;pickMarker.visible=false;$('pick-stage').hidden=false;closeMenu();
  setPickingView();refreshDraft();syncUI();updatePreview();setError('');
}
function endPicking(){
  if(!ctx.draft)return;const snap=ctx.draft.snapshot;ctx.draft=null;ctx.previewKey='';ctx.activeCamera=camera;document.body.classList.remove('picking');resizeViewport();
  camera.position.copy(snap.position);camera.quaternion.copy(snap.quaternion);camera.zoom=snap.zoom;camera.updateProjectionMatrix();orbit.target.copy(snap.target);orbit.enabled=snap.enabled;orbit.update();
  cameraKeys.clear();if(document.activeElement instanceof HTMLElement)document.activeElement.blur();pickGrid.visible=false;pickMarker.visible=false;$('pick-stage').hidden=true;pickGuide.visible=false;pickColumn.visible=pickRow.visible=false;closeMenu();syncUI();updatePreview();
}
function commitPick(event){
  if(!ctx.draft)return;const sample=samplePick(event);if(!sample){setError('전장 안의 칸을 선택하세요.');return;}
  if(ctx.draft.phase==='PICK_XZ'){ctx.draft.xzCenter={x:pickingCamera.position.x,z:pickingCamera.position.z};ctx.draft.ix=sample.point.ix;ctx.draft.iz=sample.point.iz;ctx.draft.phase='PICK_Y';pickMarker.visible=false;setPickingView();refreshDraft();return;}
  if(ctx.draft.defenseMode){ctx.draft.defense={...sample.point};ctx.draft.defenseMode=false;}else ctx.draft.target={...sample.point};
  ctx.draft.phase='PICK_XZ';ctx.draft.ix=null;ctx.draft.iz=null;pickMarker.visible=false;ctx.previewKey='';setPickingView();refreshDraft();updatePreview();setError('');
}
$('pick-cancel').addEventListener('click',()=>{endPicking();setError('');});
$('pick-back').addEventListener('click',()=>{if(ctx.draft?.phase==='PICK_Y'){ctx.draft.phase='PICK_XZ';ctx.draft.ix=null;ctx.draft.iz=null;pickMarker.visible=false;setPickingView();refreshDraft();}});
window.addEventListener('keydown',event=>{if(event.key==='Escape'&&ctx.draft){event.preventDefault();if(menuOpen)closeMenu();else{endPicking();setError('');}}});
function refreshDraft(){
  if(!ctx.draft)return;const ready=ctx.draft.phase==='PICK_XZ';$('draft-jump').setAttribute('aria-pressed',String(ctx.draft.jump));$('draft-jump').disabled=!ready;document.querySelectorAll('[data-draft-tactic]').forEach(b=>{b.setAttribute('aria-pressed',String(b.dataset.draftTactic===ctx.draft.tactic));b.disabled=!ready;});
  $('draft-target').textContent=(ctx.draft.defenseMode?'방어 거점 입력 중 · ':'')+(ctx.draft.target?'목표 '+gridToWorld(ctx.draft.target).toArray().join(', '):'목표 없음 · 제자리');$('draft-target-delete').hidden=!ctx.draft.target;$('draft-target-delete').disabled=!ready;
  $('draft-return-label').hidden=!ctx.draft.target||ctx.draft.jump;$('draft-return').checked=ctx.draft.roundTrip;$('draft-return').disabled=!ready;
  $('draft-defense').hidden=ctx.draft.tactic!=='POINT_DEFENSE';$('draft-defense-pick').disabled=!ready;$('draft-defense-delete').disabled=!ready;$('draft-defense-pick').textContent=ctx.draft.defense?'거점 '+gridToWorld(ctx.draft.defense).toArray().join(', '):'자동 지정 · 클릭하여 거점 선택';$('draft-defense-delete').hidden=!ctx.draft.defense;
}
$('draft-jump').addEventListener('click',()=>{if(!ctx.draft||ctx.draft.phase!=='PICK_XZ')return;ctx.draft.jump=!ctx.draft.jump;ctx.draft.roundTrip=false;refreshDraft();});
$('draft-target-delete').addEventListener('click',()=>{if(!ctx.draft||ctx.draft.phase!=='PICK_XZ')return;ctx.draft.target=null;ctx.draft.roundTrip=false;ctx.draft.defenseMode=false;ctx.previewKey='';refreshDraft();updatePreview();});
$('draft-return').addEventListener('change',event=>{if(!ctx.draft)return;ctx.draft.roundTrip=event.target.checked;ctx.previewKey='';updatePreview();});
document.querySelectorAll('[data-draft-tactic]').forEach(b=>b.addEventListener('click',()=>{if(ctx.draft&&ctx.draft.phase==='PICK_XZ'){ctx.draft.tactic=b.dataset.draftTactic;if(ctx.draft.tactic!=='POINT_DEFENSE')ctx.draft.defenseMode=false;ctx.previewKey='';refreshDraft();updatePreview();}}));
$('draft-defense-pick').addEventListener('click',()=>{if(ctx.draft&&ctx.draft.phase==='PICK_XZ'){ctx.draft.defenseMode=true;closeMenu();setPickingView();refreshDraft();}});
$('draft-defense-delete').addEventListener('click',()=>{if(ctx.draft&&ctx.draft.phase==='PICK_XZ'){ctx.draft.defense=null;ctx.draft.defenseMode=false;ctx.previewKey='';refreshDraft();updatePreview();}});
$('pick-apply').addEventListener('click',()=>{if(!ctx.draft||ctx.draft.phase!=='PICK_XZ')return;try{applyFleetDraft(state,ctx.selected,ctx.draft,{worldToNearestGrid,setDestination,setMovementPolicy,setPatrolRoute,setCombatPolicy,setDefenseAnchor,declareHyperspace});endPicking();syncUI();updatePreview();}catch(e){setError(e.message);}});
renderer.domElement.addEventListener('contextmenu',event=>{event.preventDefault();if(ctx.draft){openMenu(event);return;}if(state.phase!=='PREPARATION')return;const rect=renderer.domElement.getBoundingClientRect();pickNdc.set((event.clientX-rect.left)/rect.width*2-1,-(event.clientY-rect.top)/rect.height*2+1);pickRay.setFromCamera(pickNdc,camera);pickPlane.set(new THREE.Vector3(0,1,0),0);const hit=pickRay.ray.intersectPlane(pickPlane,pickWorld);startPicking('MOVE',hit?{x:THREE.MathUtils.clamp(hit.x,BATTLEFIELD.min.x,BATTLEFIELD.max.x),z:THREE.MathUtils.clamp(hit.z,BATTLEFIELD.min.z,BATTLEFIELD.max.z)}:{x:orbit.target.x,z:orbit.target.z});});renderer.domElement.addEventListener('pointerdown',event=>{if(menuOpen&&event.button===0){closeMenu();event.stopImmediatePropagation();event.preventDefault();}},true);renderer.domElement.addEventListener('pointermove',event=>{if(!menuOpen)showPick(event);});renderer.domElement.addEventListener('wheel',event=>{if(!ctx.draft||menuOpen)return;event.preventDefault();pickingCamera.zoom=THREE.MathUtils.clamp(pickingCamera.zoom*Math.exp(-event.deltaY*0.001),1.25,8);pickingCamera.updateProjectionMatrix();},{passive:false});


$('pick-panel').addEventListener('contextmenu',event=>{event.preventDefault();openMenu(event);});
return {startPicking,endPicking,commitPick,refreshDraft,isMenuOpen:()=>menuOpen};
}
