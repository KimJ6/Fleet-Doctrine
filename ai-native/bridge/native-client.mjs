import {packObservation} from './observation-wire.mjs';
import {decodeNativePlan} from "./plan-wire.mjs";
import {previewFormationOffsets} from '../../web/formation.js';
function withDoubleBuffer(module, count, callback) {
  const ptr=module._malloc(count*8);
  if (!ptr) throw new Error('Wasm allocation failed');
  try { return callback(ptr); } finally { module._free(ptr); }
}
function fail(module) { throw new Error(module.UTF8ToString(module._fd_last_error())||'Native AI error'); }
// Reacquire HEAPF64 after each call: ALLOW_MEMORY_GROWTH may replace the buffer.
export function analyzeNative(module, observation, options) {
  const {values,ids}=packObservation(observation,options);
  const capacity=2+observation.fleets.length*9+observation.fleets.length*observation.zones.length*3;
  return withDoubleBuffer(module,values.length,src=>withDoubleBuffer(module,capacity,dst=>{
    module.HEAPF64.set(values,src/8);
    const length=module._fd_analyze(src,values.length,ids.length-1,dst,capacity);
    if(length<0)fail(module);
    if(length!==capacity)throw new Error('Unexpected analysis result size');
    const v=module.HEAPF64.slice(dst/8,dst/8+length);let at=0;
    const fleetCount=v[at++],arrivalCount=v[at++];
    if(fleetCount!==observation.fleets.length||arrivalCount!==fleetCount*observation.zones.length)throw new Error('Unexpected analysis result count');
    const fleets=[],arrivals=[];
    const getId=i=>{if(!Number.isInteger(i)||i<=0||i>=ids.length)throw new Error('Invalid native ID');return ids[i];};
    for(let i=0;i<fleetCount;i++)fleets.push({id:getId(v[at++]),team:v[at++]===1?'ENEMY':'ALLY',active:v[at++],firing:v[at++],charging:v[at++],hp:v[at++],shield:v[at++],nominalDps:v[at++],maxRange:v[at++]});
    for(let i=0;i<arrivalCount;i++)arrivals.push({fleetId:getId(v[at++]),zoneId:getId(v[at++]),anchorETA:v[at++],approximate:true});
    return {fleets,arrivals};
  }));
}
export function smokeNative(module, fleetCount=16, targets=5) {
  return withDoubleBuffer(module,8,ptr=>{
    const n=module._fd_smoke(fleetCount,targets,ptr,8);if(n<0)fail(module);if(n!==8)throw new Error('Bad smoke output');
    const v=module.HEAPF64.slice(ptr/8,ptr/8+8);
    return {feasible:!!v[0],optimal:!!v[1],retainedIncumbent:!!v[2],objective:v[3],elapsedMs:v[4],columns:v[5],rows:v[6],selectedCount:v[7],synthetic:true};
  });
}

// Stationary combat probe for filtered observation; not a tactical planner.
// Optional asset geometry must be attached with enrichObservationGeometry first.
export function probeCombatNative(module, observation, {allowJump=true,horizon=60,maxStep=3,targetLimit=6,maxWork=25000000}={}) {
  if(!Number.isFinite(horizon)||horizon<=0||horizon>600||!Number.isInteger(targetLimit)||targetLimit<1||targetLimit>128||!Number.isInteger(maxWork)||maxWork<1||maxWork>0xffffffff)throw Error('Invalid combat probe options');
  const {values,ids}=packObservation(observation,{allowJump});
  const shipCount=observation.fleets.flatMap(f=>f.ships).filter(s=>s.active&&s.hp>0).length;
  const capacity=1+2*(11+shipCount*5);
  return withDoubleBuffer(module,values.length,src=>withDoubleBuffer(module,capacity,dst=>{
    module.HEAPF64.set(values,src/8);
    const length=module._fd_combat_probe(src,values.length,ids.length-1,horizon,maxStep,targetLimit,maxWork,dst,capacity);
    if(length<0)fail(module);if(length!==capacity)throw Error('Unexpected combat probe size');
    const v=module.HEAPF64.slice(dst/8,dst/8+length);let i=0;
    if(v[i++]!==shipCount)throw Error('Unexpected combat actor count');
    function result(){const complete=!!v[i++],uncertain=!!v[i++],endTime=v[i++],work=v[i++],steps=v[i++],aimQueries=v[i++],rayTests=v[i++],candidatePairs=v[i++],deaths=v[i++],rateCacheHits=v[i++],targetTruncated=!!v[i++];
      const ships=[];for(let k=0;k<shipCount;k++){const id=v[i++];if(!Number.isInteger(id)||id<=0||id>=ids.length)throw Error('Bad native ship ID');const hp=v[i++],shield=v[i++],damageGiven=v[i++],death=v[i++];ships.push({id:ids[id],hp,shield,damageGiven,deathTime:Number.isFinite(death)?death:null});}
      return {complete,uncertain,endTime,work,steps,aimQueries,rayTests,candidatePairs,deaths,rateCacheHits,targetTruncated,ships};}
    const base=result(),risk=result();return {base,risk,complete:base.complete&&risk.complete,stationary:true};
  }));
}

// Current orders + public jump/velocity assumptions only. No actual order output.
const tacticalKinds=['PatrolAdvance','LineEngaged','BreakthroughStart','BreakthroughEnd','CollisionHold','Join','JumpCharge','JumpDeparture','JumpArrival','JumpReturn','JumpWaiting'];
export function probeTacticsNative(module,observation,{allowJump=true,horizon=60,motionStep=2,maxStep=3,targetLimit=6,maxWork=25000000}={}){
  if(!Number.isFinite(horizon)||horizon<=0||horizon>180||!Number.isFinite(motionStep)||motionStep<.5||motionStep>5||!Number.isFinite(maxStep)||maxStep<.05||maxStep>10||!Number.isInteger(targetLimit)||targetLimit<1||targetLimit>128||!Number.isInteger(maxWork)||maxWork<1||maxWork>0xffffffff)throw Error('Invalid tactical probe options');
  const {values,ids}=packObservation(observation,{allowJump});
  return withDoubleBuffer(module,values.length,src=>{
    module.HEAPF64.set(values,src/8);
    try{
      const length=module._fd_tactical_probe(src,values.length,ids.length-1,horizon,motionStep,maxStep,targetLimit,maxWork);if(length<0)fail(module);
      const ptr=module._fd_tactical_data();if(!ptr||length<6||length>20000000||ptr/8+length>module.HEAPF64.length)throw Error('Invalid tactical result buffer');
      const v=module.HEAPF64.slice(ptr/8,ptr/8+length);return decodeTacticalProbe(v,ids);
    }finally{module._fd_tactical_clear();}
  });
}
export function decodeTacticalProbe(v,ids){
  let i=0;const number=()=>{if(i>=v.length)throw Error('Truncated tactical result');return v[i++];};
  const count=max=>{const n=number();if(!Number.isInteger(n)||n<0||n>max)throw Error('Invalid tactical count');return n;};
  const id=(optional=false)=>{const n=count(ids.length-1);if(!n&&!optional)throw Error('Missing tactical ID');return ids[n];};
  const team=()=>[null,'ENEMY','ALLY'][count(2)];const vec=()=>({x:number(),y:number(),z:number()});
  const actors=count(128),eventCount=count(v.length),collisionHolds=count(v.length),unresolvedJumps=count(512),unjoined=count(128),motionWork=number(),tracks=[],events=[];
  for(let k=0;k<actors;k++){const asset=id(),legs=count(512),start=number(),from=vec(),end=number(),to=vec();tracks.push({asset,legs,start,from,end,to});}
  for(let k=0;k<eventCount;k++){const time=number(),fleet=id(),asset=id(true),kind=tacticalKinds[count(tacticalKinds.length-1)];events.push({time,fleet,asset,kind});}
  function scenario(){const complete=!!number(),uncertain=!!number(),endTime=number(),work=number(),steps=number(),aimQueries=number(),rayTests=number(),candidatePairs=number(),deaths=number(),rateCacheHits=number(),targetTruncated=!!number(),zones=count(v.length),ships=[],zoneEvents=[];
    for(let k=0;k<actors;k++){const asset=id(),hp=number(),shield=number(),damageGiven=number(),death=number(),hpRepaired=number(),shieldRepaired=number();ships.push({id:asset,hp,shield,damageGiven,deathTime:Number.isFinite(death)?death:null,hpRepaired,shieldRepaired});}
    for(let k=0;k<zones;k++){const time=number(),zone=id(),owner=team(),claimant=team(),progress=number(),ownPresent=number(),otherPresent=number(),incomeActive=!!number(),captureActive=!!number();zoneEvents.push({time,zone,owner,claimant,progress,ownPresent,otherPresent,incomeActive,captureActive});}
    return {complete,uncertain,endTime,work,steps,aimQueries,rayTests,candidatePairs,deaths,rateCacheHits,targetTruncated,ships,zoneEvents};}
  const base=scenario(),risk=scenario();if(i!==v.length)throw Error('Trailing tactical result');return {base,risk,complete:base.complete&&risk.complete,approximate:true,tracks,events,collisionHolds,unresolvedJumps,unjoined,motionWork};
}

// Full Planner; caller sends the already filtered B0 from createPlanningInput.
export function planNative(module,observation,options={}){
  const allowJump=options.allowJump!==false,evaluateInvestment=options.evaluateInvestment!==false,maxPairs=options.maxPairs??24;
  if(!Number.isInteger(maxPairs)||maxPairs<1||maxPairs>256)throw Error('Invalid planner package cap');
  const {values,ids}=packObservation(observation,{allowJump});
  // The authority's existing formation code supplies the draft slots to Wasm.
  let latestFormationPreview = null;
  module.__fdFormationOffsets = (fleetId, count, idPtr, radiusPtr, outputPtr) => {
    const fleet = observation.fleets.find(f => f.id === ids[fleetId] && f.team === 'ENEMY' && f.draft);
    const staged = new Map((observation.staged ?? []).map(s => [s.id, s]));
    const owned = new Set(observation.ownAssetIds ?? []);
    const heap = module.HEAPF64;
    const members = Array.from({length:count}, (_, index) => {
      const wireId = heap[idPtr / 8 + index], id = owned.has(ids[wireId]) ? ids[wireId] : `~virtual:${String(wireId).padStart(12,'0')}`;
      return {id, radius:heap[radiusPtr / 8 + index], position:staged.get(id)?.position, index};
    }).sort((a,b)=>String(a.id).localeCompare(String(b.id)));
    const offsets = previewFormationOffsets(members, fleet?.rotation ?? {x:0,y:0,z:0,w:1}, fleet?.spacingLevels ?? {x:'normal',y:'normal',z:'normal'}, observation.ruleSnapshot.map.movementBounds, observation.ruleSnapshot.formation?.spacing ?? 4, fleet?.policy ?? 'COLUMN');
    latestFormationPreview = {fleet, members, offsets};
    options.onFormationPreview?.({fleet, members, offsets});
    for (let i=0; i<count; i++) {
      const k=outputPtr / 8 + members[i].index * 3, p=offsets[i];
      heap[k]=p.x; heap[k+1]=p.y; heap[k+2]=p.z;
    }
    return 1;
  };
  module.__fdFormationPlaced = (_fleetId, x, y, z) => options.onFormationPlacement?.({...latestFormationPreview, anchor:{x,y,z}});
  return withDoubleBuffer(module,values.length,src=>{
    module.HEAPF64.set(values,src/8);
    try{const n=module._fd_plan(src,values.length,ids.length-1,maxPairs,evaluateInvestment?1:0);if(n<0)fail(module);const ptr=module._fd_plan_data();if(!ptr||n<=0||n>4000000)throw Error('Invalid native plan result length');const raw=JSON.parse(module.UTF8ToString(ptr,n+1));return decodeNativePlan(raw,ids,observation,{allowJump,evaluateInvestment});}
    finally{module._fd_plan_clear();delete module.__fdFormationOffsets;delete module.__fdFormationPlaced;}
  });
}
