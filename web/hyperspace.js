// Arrival order is visual only; IDs and simulation positions remain authoritative.
export function createArrivalSchedule(ships,random=Math.random,windowSeconds=2){
  const alive=ships.filter(ship=>ship.alive);if(!alive.length)return [];
  const destroyers=alive.filter(ship=>(ship.shipType??'').startsWith('D'));
  const leaders=destroyers.length?destroyers:alive.filter(ship=>(ship.shipType??'').startsWith('LC'));
  const candidates=leaders.length?leaders:alive,first=candidates[Math.floor(random()*candidates.length)];
  const rest=alive.filter(ship=>ship!==first);
  for(let i=rest.length-1;i>0;i--){const j=Math.floor(random()*(i+1));[rest[i],rest[j]]=[rest[j],rest[i]];}
  if(!rest.length)return [{id:first.id,delay:0}];
  const weights=rest.map((_,i)=>(rest.length-i)*(0.85+random()*.3)),total=weights.reduce((a,b)=>a+b,0);let elapsed=0;
  return [{id:first.id,delay:0},...rest.map((ship,i)=>{elapsed+=windowSeconds*weights[i]/total;return {id:ship.id,delay:elapsed};})];
}
// Rendering is separate from the authoritative field-active state.
export function jumpVisualState(jump,ship,time,turn){
  if(!jump||!ship.alive)return null;
  if(jump.phase==='IN_TRANSIT'){
    if(turn!==jump.turnId)return {visible:false};
    const delay=jump.departureDelays?.get(ship.id);if(delay===undefined)return {visible:false};
    const t=(time-jump.departureStart-delay)/.6;if(t<0)return {visible:true,scale:1,offset:0};if(t>=1)return {visible:false};
    return {visible:true,scale:Math.max(.001,1-t),offset:8*t*t};
  }
  if(jump.phase==='ARRIVING'){
    const item=jump.placement?.placed.find(p=>p.ship.id===ship.id),delay=jump.schedule?.find(p=>p.id===ship.id)?.delay;
    if(!item||delay===undefined)return {visible:false};const t=(time-jump.visualStart-delay)/.6;if(t<0)return {visible:false};const k=Math.min(1,t);
    return {visible:true,scale:Math.max(.001,k),offset:-8*(1-k)*(1-k),point:item.point};
  }
  if(['RETURN_PENDING','RETURN_WAIT','ARRIVAL_PENDING','ACTIVATION_PENDING'].includes(jump.phase))return {visible:false};
  return null;
}
// The caller invokes this once per simulation tick and owns all world mutations.
export function advanceJumpClock(jump,turn,tick,ticksPerSecond=60,turnSeconds=30){
  if(!jump||!Number.isInteger(turn)||!Number.isInteger(tick))return null;
  const departure=Math.round((turnSeconds-10)*ticksPerSecond),arrival=5*ticksPerSecond,active=Math.round(7.6*ticksPerSecond);
  if(jump.phase==='DECLARED'&&turn===jump.turnId&&tick===0){jump.phase='CHARGING';return 'CHARGE';}
  if(jump.phase==='CHARGING'&&turn===jump.turnId&&tick>=departure){jump.phase='DEPARTURE_PENDING';return 'DEPARTURE';}
  if(jump.phase==='IN_TRANSIT'&&turn>=jump.turnId+1&&tick>=arrival){jump.phase='ARRIVAL_PENDING';return 'ARRIVAL';}
  if(jump.phase==='ARRIVING'&&turn>=jump.turnId+1&&tick>=active){jump.phase='ACTIVATION_PENDING';return 'ACTIVATE';}
  return null;
}
