// Boundary for the existing authority DTO. Nothing here mutates game state.
const policies=[null,'COLUMN','LINE','BREAKTHROUGH','POINT_DEFENSE'];
const kinds=['CAPTURE','CONTEST','DEFEND','ASSAULT','DEFEND','HOME_ASSAULT','REPAIR','REBUILD','HOLD','MIXED'];
const modes=['reinforce','draft','stage'];
const outcomes=[null,'ENEMY','ALLY','DRAW'];
function need(ok,msg){if(!ok)throw Error(`Native plan rejected: ${msg}`);}
export function decodeNativePlan(raw,ids,o,{allowJump=true,evaluateInvestment=true}={}){
  need(raw?.wireVersion===1&&Array.isArray(raw.orders)&&Array.isArray(raw.investments)&&Array.isArray(raw.commandable),'bad result schema');
  const real=id=>{need(Number.isInteger(id)&&id>0&&id<ids.length,'invalid wire ID');return ids[id];};
  const fleets=new Map(o.fleets.map(f=>[f.id,f])),own=f=>f?.team==='ENEMY';
  const locked=f=>!!(f?.locked||f?.jump||o.publicJumpNotices?.some(j=>j.fleetId===f.id&&j.turn===o.turn));
  const virtualId=raw.virtualDraftId;need(Number.isInteger(virtualId)&&virtualId>0,'bad virtual draft reference');
  const grid=o.ruleSnapshot.map.grid,bounds=o.ruleSnapshot.map.commandBounds;
  function point(v){need(Array.isArray(v)&&v.length===3&&v.every(Number.isFinite),'invalid point');const p={x:v[0],y:v[1],z:v[2]};for(const a of ['x','y','z']){const n=(p[a]-grid.origin[a])/grid.spacing;need(p[a]>=bounds.min[a]-1e-7&&p[a]<=bounds.max[a]+1e-7&&Math.abs(n-Math.round(n))<1e-6,'point outside command grid');}return p;}
  const profiles=new Map(Object.values(o.profiles).map(p=>[p.id,p])),reserves=new Map(o.reserves.map(r=>[r.id,r]));
  const investments=[],targetSet=new Set(),reserveSet=new Set(),virtual=raw.investments.some(i=>i.virtualDraft);let purchase=0,cost=0;
  need(evaluateInvestment||!raw.investments.length,'investment disallowed');
  need(raw.investments.length<=o.fleets.length+1,'too many investment targets');
  for(const [k,i] of raw.investments.entries()){
    need(Array.isArray(i.reserveIds)&&Array.isArray(i.purchaseProfiles)&&typeof i.virtualDraft==='boolean','bad investment record');
    const mode=modes[i.mode];need(!!mode,'unknown investment mode');
    const target=i.virtualDraft?'virtual-draft':real(i.fleet), f=fleets.get(target);
    need(!targetSet.has(target),'duplicate investment target');targetSet.add(target);
    if(i.virtualDraft){need(i.fleet===virtualId&&mode!=='reinforce'&&!o.fleets.some(f=>own(f)&&f.draft&&f.lifecycle!=='DESTROYED'),'invalid virtual draft');}
    else need(own(f)&&!locked(f)&&(mode==='reinforce'?f.lifecycle==='ACTIVE':f.draft&&['FORMING','READY'].includes(f.lifecycle)),'unavailable investment target');
    const reserveIds=i.reserveIds.map(real),purchaseLines=i.purchaseProfiles.map(id=>({type:real(id)}));
    const staged=new Set((o.staged??[]).filter(s=>s.fleetId===target&&s.hp>0).map(s=>s.id));
    for(const r of o.reserves)if(r.status==='ASSIGNED'&&r.fleetId===target)staged.add(r.id);
    for(const id of reserveIds){const r=reserves.get(id);need(r&&!reserveSet.has(id)&&['OWNED','ASSIGNED'].includes(r.status),'invalid reserve claim');need(r.status!=='ASSIGNED'||r.fleetId===target||!fleets.has(r.fleetId)||fleets.get(r.fleetId)?.lifecycle==='DESTROYED','reserve committed to another fleet');reserveSet.add(id);staged.add(id);}
    for(const l of purchaseLines){const p=profiles.get(l.type);need(p&&Number.isFinite(p.price)&&p.price>0,'invalid purchase profile');cost+=p.price;purchase++;}
    if(mode==='draft')need(staged.size+purchaseLines.length>=o.ruleSnapshot.economy.minNewFleetSize,'underfilled initial deployment');
    investments.push({bundleId:`v3-${k}`,targetFleetRef:target,mode,reserveIds,purchaseLines});
  }
  need(cost<=o.scores.ENEMY+1e-7&&o.ownAssetIds.length+purchase<=o.rules.maxOwned,'budget or ownership cap exceeded');
  const commands=new Map(),jumps=[],seen=new Set();
  for(const q of raw.orders){const id=q.fleet===virtualId&&virtual?'virtual-draft':real(q.fleet),f=fleets.get(id);need(!seen.has(id),'duplicate command');seen.add(id);
    need(id==='virtual-draft'?targetSet.has(id):own(f)&&!locked(f)&&(f.lifecycle==='ACTIVE'||targetSet.has(id)),'unavailable command target');
    const policy=policies[q.policy];need(!!policy&&typeof q.jump==='boolean'&&Array.isArray(q.patrol),'bad order');const target=q.target===null?null:point(q.target),patrol=q.patrol.map(point);
    need(!patrol.length||(patrol.length===2&&!target&&!q.jump&&['x','y','z'].some(a=>patrol[0][a]!==patrol[1][a])),'invalid patrol');
    if(q.jump){need(allowJump&&own(f)&&f.lifecycle==='ACTIVE'&&!f.draft&&target&&!targetSet.has(id),'new jump is not allowed');need(Math.hypot(target.x-f.position.x,target.y-f.position.y,target.z-f.position.z)>=1,'jump target too close');jumps.push({fleetId:id,target,policy});continue;}
    const targetId=q.targetId?real(q.targetId):null;const zone=o.zones.some(z=>z.id===targetId)?targetId:null;
    need(kinds[q.kind]!=null,'invalid operation kind');commands.set(id,{kind:kinds[q.kind],policy,target,patrol:patrol.length?patrol:null,zone});
  }
  for(const w of raw.commandable){const id=real(w),f=fleets.get(id);need(own(f)&&!locked(f)&&f.lifecycle==='ACTIVE'&&!f.draft,'invalid commandable fleet');if(!seen.has(id))commands.set(id,{kind:'KEEP',policy:f.policy??'COLUMN'});}
  const orders=Object.fromEntries(commands),d=raw.diagnostics;need(d&&Array.isArray(d.alternatives)&&Number.isInteger(raw.chosenIndex)&&raw.chosenIndex>=0&&raw.chosenIndex<d.alternatives.length,'bad diagnostics');
  const c=d.alternatives[raw.chosenIndex];need(c.source===raw.source&&Array.isArray(c.scenarios)&&c.scenarios.length===2,'bad chosen candidate');
  const assessment={base:{...c.scenarios[0],result:outcomes[c.scenarios[0].outcome]},risk:{...c.scenarios[1],result:outcomes[c.scenarios[1].outcome]},utility:c.value,complete:!!c.complete,approximate:true};
  return {commands:orders,integratedPlan:{orders,investments,selection:'v3-native',assessment},jumps,assessment,reason:raw.reason,diagnostics:{...d,degraded:!!raw.degraded,source:raw.source,selectedPackageIds:raw.selected,geometryUncertain:d.geometryUncertain},investmentsDeferred:false};
}
