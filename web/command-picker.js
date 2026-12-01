import * as THREE from 'three';
export function createCommandPicker({viewportSize,pickingCamera,getDraft,getSelected,pickGrid,pickMarker,pickGuide,pickColumn,pickRow,$,COMMAND_GRID,BATTLEFIELD,gridToWorld,worldToNearestGrid,insideBattlefield,renderer,pickNdc,pickRay,pickPlane,pickWorld}){
function resizePickingCamera(){
  const aspect=viewportSize().width/viewportSize().height,half=75;pickingCamera.left=-half*aspect;pickingCamera.right=half*aspect;pickingCamera.top=half;pickingCamera.bottom=-half;pickingCamera.updateProjectionMatrix();
}
function setPickingView(){
  const draft=getDraft(),selected=getSelected();
  if(!draft)return;resizePickingCamera();$('pick-stage').textContent=(draft.phase==='PICK_Y'?'YZ · 높이 선택':draft.defenseMode?'XZ · 방어 거점 선택':'XZ · 이동 목표 선택')+' · 우클릭 명령 메뉴';
  if(draft.phase==='PICK_XZ'){
    const a=selected.anchor,c=draft.xzCenter||{x:a.x,z:a.z};pickingCamera.position.set(c.x,300,c.z);pickingCamera.up.set(0,0,-1);pickingCamera.lookAt(c.x,0,c.z);
    pickGrid.children[0].visible=true;pickGrid.children[1].visible=false;pickGrid.position.set(0,0,0);pickMarker.rotation.set(-Math.PI/2,0,0);pickGuide.visible=false;pickColumn.visible=pickRow.visible=false;$('pick-title').textContent=selected.displayName+' 함대 · ① 수평 위치';
  }else{
    const x=COMMAND_GRID.origin.x+draft.ix*COMMAND_GRID.spacing,z=COMMAND_GRID.origin.z+draft.iz*COMMAND_GRID.spacing,y=(draft.defenseMode?draft.defense:draft.target)?gridToWorld(draft.defenseMode?draft.defense:draft.target).y:selected.anchor.y;
    pickingCamera.position.set(x-300,y,z);pickingCamera.up.set(0,1,0);pickingCamera.lookAt(x,y,z);
    pickGrid.children[0].visible=false;pickGrid.children[1].visible=true;pickGrid.position.set(x,0,0);pickMarker.rotation.set(0,Math.PI/2,0);pickGuide.geometry.setFromPoints([new THREE.Vector3(x,BATTLEFIELD.min.y,z),new THREE.Vector3(x,BATTLEFIELD.max.y,z)]);pickGuide.visible=true;pickColumn.position.set(x,(BATTLEFIELD.min.y+BATTLEFIELD.max.y)/2,z);pickColumn.visible=true;pickRow.visible=false;$('pick-title').textContent=selected.displayName+' 함대 · ② 높이';
  }
  pickingCamera.updateMatrixWorld(true);$('pick-back').hidden=draft.phase==='PICK_XZ';$('pick-apply').disabled=draft.phase!=='PICK_XZ';
  $('pick-info').textContent=draft.phase==='PICK_XZ'?'수평 위치를 클릭하세요. WASD·드래그로 이동할 수 있습니다.':'높이를 클릭하면 위치가 확정됩니다.';
}
function samplePick(event){
  const draft=getDraft(),selected=getSelected();
  if(!draft)return null;const rect=renderer.domElement.getBoundingClientRect();if(rect.width<=0||rect.height<=0)return null;
  pickNdc.set((event.clientX-rect.left)/rect.width*2-1,-(event.clientY-rect.top)/rect.height*2+1);pickRay.setFromCamera(pickNdc,pickingCamera);
  if(draft.phase==='PICK_XZ')pickPlane.setFromNormalAndCoplanarPoint(new THREE.Vector3(0,1,0),new THREE.Vector3(0,0,0));
  else pickPlane.setFromNormalAndCoplanarPoint(new THREE.Vector3(1,0,0),new THREE.Vector3(COMMAND_GRID.origin.x+draft.ix*COMMAND_GRID.spacing,0,0));
  if(!pickRay.ray.intersectPlane(pickPlane,pickWorld))return null;
  if(!insideBattlefield(pickWorld))return null;const center=(v,axis)=>{const min=BATTLEFIELD.min[axis],max=BATTLEFIELD.max[axis],cell=8,index=Math.min(Math.ceil((max-min)/cell)-1,Math.max(0,Math.floor((v-min)/cell)));return Math.min(max,min+(index+.5)*cell);};const snapped=worldToNearestGrid(new THREE.Vector3(center(pickWorld.x,'x'),center(pickWorld.y,'y'),center(pickWorld.z,'z')));
  const point=draft.phase==='PICK_XZ'?{ix:snapped.ix,iy:(draft.defenseMode?draft.defense:draft.target)?.iy??worldToNearestGrid(selected.anchor).iy,iz:snapped.iz}:{ix:draft.ix,iy:snapped.iy,iz:draft.iz};
  const world=gridToWorld(point);if(!insideBattlefield(world))return null;
  return {point,world};
}
function showPick(event){
  const draft=getDraft();
  if(!draft)return;let sample;try{sample=samplePick(event);}catch{sample=null;}
  draft.hover=sample;pickMarker.visible=!!sample;if(!sample){pickRow.visible=false;$('pick-info').textContent='전장 안의 칸을 선택하세요.';return;}
  pickMarker.position.copy(sample.world);if(draft.phase==='PICK_XZ'){pickMarker.position.y=0;$('pick-info').textContent='수평 위치 선택 · 다음은 높이를 지정합니다.';}
  else{pickRow.visible=true;pickRow.position.set(sample.world.x,sample.world.y,0);$('pick-info').textContent='고정된 열에서 높이만 선택합니다.';}
}

return {resizePickingCamera,setPickingView,samplePick,showPick};
}
