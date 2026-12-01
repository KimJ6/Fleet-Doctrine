export function createFleetPanel({state,$,shipCards,getSelected,getDraft,getChosenShip,setChosenShip,getDraggedShip,setDraggedShip,swapShips,friendly,dimensions,assignReserve,setError,transfer,createEmptyFleet,selectFleet,resizeViewport,syncUI,getPanelOpen,setPanelOpen,getDraggedReserve,setDraggedReserve,balance,ECONOMY_CONFIG,purchaseShip,getPrepareUnitView,getRoster}){
let purchaseCounter=0,lastFleet=null,lastRevision=-1,lastEditable=null,suppressCardClick=false;
const locked=f=>!!f.jump&&!['FAILED','COMPLETE'].includes(f.jump.phase);
function refreshShips(){
  const selected=getSelected(),draft=getDraft();let chosenShip=getChosenShip();if(chosenShip&&!selected.ships.some(s=>s.id===chosenShip&&s.alive)){setChosenShip(null);chosenShip=null;}
  const editable=state.phase==='PREPARATION'&&!draft&&!locked(selected),revision=selected.rosterRevision??0;if(lastFleet===selected&&lastRevision===revision&&lastEditable===editable){updateSelection();return;}lastFleet=selected;lastRevision=revision;lastEditable=editable;
  const list=$('ships');list.replaceChildren();shipCards.clear();
  for(const ship of [...selected.ships,...(selected.stagedShips??[])]){const card=document.createElement('button');card.type='button';card.className='ship'+(ship.alive?'':' dead');card.dataset.shipId=ship.id;card.draggable=editable&&ship.alive;card.setAttribute('aria-pressed',String(chosenShip===ship.id));
    card.parts={};const name=document.createElement('span');name.className='ship-name';name.textContent=(ship.displayName??ship.id)+(ship.fieldActive===false?' · 대기':'');card.append(name);
    for(const [cls,label,value,max] of [['ship-shield','실드',ship.shield??0,ship.maxShield??0],['ship-health','HP',ship.hp,ship.maxHp]]){const bar=document.createElement('span');bar.className=cls;const fill=document.createElement('i');fill.style.width=(max?Math.max(0,Math.min(100,value/max*100)):0)+'%';const text=document.createElement('span');text.className=cls==='ship-health'?'hp-value':'shield-value';text.textContent=!ship.alive&&cls==='ship-health'?'격침':label+' '+value+'/'+max;bar.append(fill,text);card.append(bar);card.parts[cls]={fill,text,value:null,max:null,alive:null};}
    card.addEventListener('click',()=>{if(suppressCardClick||getDraft()||!selected.ships.includes(ship)||!ship.alive)return;setChosenShip(ship.id);updateSelection();state.lastRosterRefresh=-Infinity;updatePanel(performance.now());});card.addEventListener('dragstart',e=>{suppressCardClick=true;setDraggedShip({id:ship.id,fleetId:selected.id});e.dataTransfer.effectAllowed='move';e.dataTransfer.setData('text/plain',ship.id);});card.addEventListener('dragover',e=>{if(getDraggedShip()&&getDraggedShip().id!==ship.id&&ship.alive){e.preventDefault();card.classList.add('drop-target');}});card.addEventListener('dragleave',()=>card.classList.remove('drop-target'));card.addEventListener('drop',e=>{e.preventDefault();if(getDraggedShip()&&getDraggedShip().fleetId===selected.id&&ship.alive)swapShips(getDraggedShip().id,ship.id);setDraggedShip(null);});card.addEventListener('dragend',()=>{setTimeout(()=>{suppressCardClick=false;},0);setDraggedShip(null);document.querySelectorAll('.drop-target').forEach(n=>n.classList.remove('drop-target'));});list.append(card);shipCards.set(ship.id,card);
  }
  $('ship-details').hidden=!selected.ships.some(s=>s.id===chosenShip);
}
function updateSelection(){const chosen=getChosenShip();for(const [id,card] of shipCards)card.setAttribute('aria-pressed',String(chosen===id));$('ship-details').hidden=!shipCards.has(chosen);}
function refreshInputs(){
  const selected=getSelected(),draft=getDraft();
  const levels=Object.values(selected.spacingLevels),common=levels.every(x=>x===levels[0])?levels[0]:null;$('spacing-label').textContent=common?({tight:'좁게',normal:'보통',wide:'넓게'}[common]):'개별 설정';
  for(const button of document.querySelectorAll('[data-spacing]')){const checked=button.dataset.spacing===common;button.setAttribute('aria-checked',String(checked));button.tabIndex=checked||(!common&&button.dataset.spacing==='normal')?0:-1;button.disabled=state.phase!=='PREPARATION'||!!draft||locked(selected)||selected.ships.length<=1;}
  const counts=dimensions(selected.ships.length);

  for(const [i,axis] of ['x','y','z'].entries()) {
    const field=$(`spacing-${axis}`);field.disabled=state.phase!=='PREPARATION'||!!draft||locked(selected)||counts[i]<=1;
    field.title=counts[i]<=1?'이 방향은 한 층이므로 간격이 적용되지 않습니다.':'';
    for(const radio of field.querySelectorAll('input'))radio.checked=radio.value===selected.spacingLevels[axis];
  }
}

function refreshFleetTabs(){
  const tabs=$('fleet-tabs'),key=friendly.map(f=>f.id).join('|');if(tabs.dataset.key===key){for(const button of tabs.querySelectorAll('[data-fleet-id]')){const active=button.dataset.fleetId===getSelected().id;button.setAttribute('aria-selected',String(active));button.setAttribute('aria-expanded',String(active&&getPanelOpen()));button.disabled=!!getDraft();}const add=$('fleet-add-slot').querySelector('button');if(add)add.disabled=state.phase!=='PREPARATION'||!!getDraft();return;}tabs.dataset.key=key;const focusedFleet=document.activeElement?.dataset?.fleetId,scroll=tabs.scrollTop;tabs.replaceChildren();
  for(const fleet of friendly){const button=document.createElement('button');button.type='button';button.dataset.fleetId=fleet.id;button.textContent=fleet.displayName;button.title=fleet.displayName+' 함대';button.setAttribute('aria-label',button.title);button.setAttribute('role','tab');button.setAttribute('aria-selected',String(fleet===getSelected()));button.setAttribute('aria-expanded',String(fleet===getSelected()&&getPanelOpen()));button.disabled=!!getDraft();
    button.addEventListener('click',()=>{if(fleet===getSelected()){setPanelOpen(!getPanelOpen());document.body.classList.toggle('fleet-open',getPanelOpen());syncUI();}else selectFleet(fleet);});
    button.addEventListener('dragover',e=>{if((getDraggedReserve()||(getDraggedShip()&&fleet!==getSelected()))&&state.phase==='PREPARATION'&&!getDraft()){e.preventDefault();button.classList.add('drop-target');}});
    button.addEventListener('dragleave',()=>button.classList.remove('drop-target'));
    button.addEventListener('drop',e=>{e.preventDefault();button.classList.remove('drop-target');if(getDraggedReserve()){const result=assignReserve(state,'ALLY',getDraggedReserve(),fleet.id);setError(result.ok?'':result.reason);refreshEconomy();}else if(getDraggedShip()&&fleet!==getSelected())transfer(getDraggedShip().id,fleet);setDraggedShip(null);setDraggedReserve(null);});tabs.append(button);
  }
  const add=document.createElement('button');add.type='button';add.className='fleet-add';add.textContent='+';add.title='새 함대 추가';add.setAttribute('aria-label','새 함대 추가');add.disabled=state.phase!=='PREPARATION'||!!getDraft();add.addEventListener('click',()=>{const result=createEmptyFleet(state,getSelected().id);if(!result.ok){setError(result.reason);return;}friendly.push(result.fleet);setPanelOpen(true);document.body.classList.add('fleet-open');selectFleet(result.fleet);resizeViewport();});$('fleet-add-slot').replaceChildren(add);tabs.scrollTop=scroll;if(focusedFleet)tabs.querySelector('[data-fleet-id="'+CSS.escape(focusedFleet)+'"]')?.focus({preventScroll:true});
}

function refreshEconomy(){
  if(!getPanelOpen())return;const selected=getSelected(),draft=getDraft(),prepareUnitView=getPrepareUnitView();
  const prep=state.phase==='PREPARATION'&&!draft&&!locked(selected),price=balance?.shipSpecs.get($('ship-type').value)?.price??ECONOMY_CONFIG.price;$('buy-ship').disabled=!prep||state.scores.ALLY<price||!prepareUnitView||!state.assetsAvailable;
  $('buy-ship').textContent='구매 · '+price+'점';
  $('buy-ship').title=!state.assetsAvailable?'사용 가능한 함선 모델이 없습니다.':state.scores.ALLY<price?'점수가 부족합니다.':'';
  const owned=state.reserves.filter(r=>r.team==='ALLY'&&(r.status==='OWNED'||r.status==='ASSIGNED')),waiting=owned.filter(r=>r.status==='ASSIGNED'&&r.fleetId===selected.id).length+(selected.stagedShips?.length??0),unassigned=owned.filter(r=>r.status==='OWNED'||r.fleetId==='NEW').length;$('reserve-status').textContent='생존 '+selected.ships.filter(s=>s.alive).length+'척 · 투입 대기 '+waiting+'척'+(unassigned?' · 미배정/새 함대 '+unassigned+'척':'');
  const list=$('reserves');list.replaceChildren();for(const reserve of owned.filter(r=>r.fleetId===selected.id||r.status==='OWNED'||r.fleetId==='NEW')){const item=document.createElement('div');item.className='reserve-item';item.draggable=prep;item.textContent=(reserve.displayName??reserve.id)+' · '+(reserve.status==='OWNED'?'미배정':reserve.fleetId==='NEW'?'새 함대 대기':'투입 대기')+(reserve.reason?' · '+reserve.reason:'');item.addEventListener('dragstart',e=>{setDraggedReserve(reserve.id);e.dataTransfer.setData('text/plain',reserve.id);});item.addEventListener('dragend',()=>{setDraggedReserve(null);});list.append(item);}
}
$('ship-type').addEventListener('change',()=>refreshEconomy());
if(balance)for(const spec of balance.shipSpecs.values())if(spec.enabled){const name=/[�?]/.test(spec.display_name)?(spec.id.startsWith('LC')?'경순양함 ':'구축함 ')+spec.id.slice(-2):spec.display_name;$('ship-type').add(new Option(spec.id+' · '+name,spec.id));}
if(balance?.shipSpecs.get('LC01')?.enabled)$('ship-type').value='LC01';
$('buy-ship').addEventListener('click',()=>{if(state.phase!=='PREPARATION'||getDraft()||locked(getSelected()))return;const result=purchaseShip(state,'ALLY',$('ship-type').value,'ui-'+(++purchaseCounter)),assigned=result.ok?assignReserve(state,'ALLY',result.shipId,getSelected().id):null;setError(!result.ok?result.reason:!assigned.ok?'구매한 함선을 미배정으로 보관했습니다: '+assigned.reason:'');syncUI();});

let lastFrameFleet=null,lastFrameRevision=-1;
function updatePanel(ms){
  if(getPanelOpen()&&!getDraft()&&ms-(state.lastStructureCheck??0)>=200&&!getDraggedShip()&&!getDraggedReserve()){state.lastStructureCheck=ms;const revision=getSelected().rosterRevision??0;if(getSelected()!==lastFrameFleet||revision!==lastFrameRevision){lastFrameFleet=getSelected();lastFrameRevision=revision;refreshShips();refreshEconomy();}}if(getPanelOpen()&&!getDraft()&&ms-(state.lastRosterRefresh??0)>=100){state.lastRosterRefresh=ms;for(const ship of getSelected().ships){const card=shipCards.get(ship.id);if(!card)continue;for(const [key,label,value,max] of [['ship-health','HP',ship.hp,ship.maxHp],['ship-shield','실드',ship.shield??0,ship.maxShield??0]]){const part=card.parts[key];if(part.value===value&&part.max===max&&part.alive===ship.alive)continue;part.value=value;part.max=max;part.alive=ship.alive;part.text.textContent=!ship.alive&&key==='ship-health'?'격침':label+' '+value+'/'+max;part.fill.style.width=(max?Math.max(0,Math.min(100,value/max*100)):0)+'%';}}const selected=getSelected(),chosenShip=getChosenShip(),unit=chosenShip?getRoster(state).shipById.get(chosenShip):null;if(unit?.alive&&unit.fleetId===selected.id&&!$('ship-details').hidden){const counts=new Map();for(const weapon of unit.fieldActive===false?[]:unit.weapons??[]){const target=getRoster(state).liveShipById.get(weapon.targetId);if(target?.alive&&getRoster(state).teamByFleet.get(target.fleetId)!==selected.team)counts.set(target.displayName??target.id,(counts.get(target.displayName??target.id)||0)+1);}const moving=unit.fieldActive!==false&&unit.displayMoveMode==='MOVE';$('ship-detail-text').textContent=(unit.displayName??unit.id)+' · '+(unit.fieldActive===false?'전장 비활성 · ':'')+'현재 이동: '+(moving?'이동 중':'정지')+(moving&&unit.displayMoveTarget?' · 목표 '+unit.displayMoveTarget.toArray().map(n=>n.toFixed(1)).join(', '):'')+' · 조준 표적 '+([...counts].map(([id,n])=>id+' ('+n+'문)').join(', ')||'없음');}}
}
return {refreshShips,updateSelection,refreshInputs,refreshFleetTabs,refreshEconomy,updatePanel};
}

