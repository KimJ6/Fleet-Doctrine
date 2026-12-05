// Run after the Emscripten build. No live game state or game commands.
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
import {performance} from 'node:perf_hooks';
import {analyzeNative,smokeNative,probeCombatNative,planNative} from '../bridge/native-client.mjs';
import {fixture} from './fixture.mjs';
import {packObservation} from '../bridge/observation-wire.mjs';
const wireFixture=fixture(16);
wireFixture.ruleSnapshot.economy.spawnSpacing=6;
wireFixture.ruleSnapshot.economy.spawnSearchDepth=36;
const legacyWire=packObservation(wireFixture,{wireVersion:3}), updatedWire=packObservation(wireFixture,{wireVersion:4});
assert.equal(legacyWire.values[1],3);
assert.equal(updatedWire.values[1],4);
assert.equal(updatedWire.values.length,legacyWire.values.length+2);
assert.deepEqual([...updatedWire.values.slice(50,52)],[6,36]);
if(!process.argv[2])throw Error('usage: node tests/wasm-smoke.mjs <fleet-ai-v3.mjs>');
const t=performance.now();const createModule=(await import(pathToFileURL(resolve(process.argv[2])).href)).default;
const module=await createModule();console.log(`Wasm initialization ${(performance.now()-t).toFixed(1)} ms`);
const solve=smokeNative(module);console.log('synthetic HiGHS model',solve);
assert(solve.feasible && !solve.retainedIncumbent && solve.objective>0,'HiGHS did not improve synthetic KEEP incumbent');
for(const count of [16,64,128]){
  const start=performance.now(),o=fixture(count),result=analyzeNative(module,o,{allowJump:true});
  assert.equal(result.fleets.length,count/4);assert.equal(result.arrivals.length,count/4*11);
  assert.equal(result.fleets.reduce((a,f)=>a+f.active,0),count);
  console.log(`synthetic ${count} ships / ${result.arrivals.length} anchor ETA records: ${(performance.now()-start).toFixed(1)} ms`);
}

const combat=fixture(16);for(const [fleetIndex,f] of combat.fleets.entries())for(const [i,s] of f.ships.entries()){s.position={x:4*(i+4*(fleetIndex%2)),y:0,z:f.team==='ENEMY'?-10:10};s.rotation=f.team==='ENEMY'?{x:0,y:0,z:0,w:1}:{x:0,y:1,z:0,w:0};}
const pair=probeCombatNative(module,combat,{horizon:30});assert(pair.complete);assert.equal(pair.base.ships.length,16);assert(pair.base.ships.some(s=>s.damageGiven>0));console.log('stationary combat probe completed',pair.base.work,pair.risk.work);

// Full native planner entry, not just the old synthetic solver smoke.
const game=fixture(16);game.scores.ENEMY=160;for(const [i,f] of game.fleets.entries()){const x=i%2?60:-60,z=f.team==='ENEMY'?-55:55;f.position={x,y:0,z};for(const [k,s] of f.ships.entries())s.position={x:x+4*(k-1.5),y:0,z};if(f.team==='ALLY')f.observedVelocity={x:0,y:0,z:-1};}for(const [i,z] of game.zones.entries()){const c={x:i<2?0:(i%3-1)*50,y:0,z:i<2?(i===0?-96:96):(Math.floor((i-2)/3)-1)*35};z.center=c;z.min={x:c.x-8,y:-8,z:c.z-8};z.max={x:c.x+8,y:8,z:c.z+8};}
let previews=0, fourShipPreview=null;for(const allowJump of [true,false]){const plan=planNative(module,game,{allowJump,maxPairs:24,onFormationPreview({members,offsets}){previews++;if(members.length===4)fourShipPreview=offsets.map(p=>[p.x,p.y,p.z]);}});assert(plan.diagnostics.solverCalled&&plan.diagnostics.solverFeasible&&plan.diagnostics.finalCompared>=2&&plan.assessment.complete);if(!allowJump)assert.equal(plan.jumps.length,0);console.log('Wasm full planner',allowJump?'PRE':'POST',plan.diagnostics.elapsedMs,plan.diagnostics.solverStatus,plan.diagnostics.finalCompared);}assert(previews>0,'Wasm must invoke shared draft formation preview');assert.deepEqual(fourShipPreview,[[0,0,4],[0,0,-4],[0,0,12],[0,0,-12]]);

// A fresh draft searches around HOME and uses the authority's COLUMN slots.
const rebuild=fixture(8);rebuild.fleets=rebuild.fleets.filter(f=>f.team==='ALLY');rebuild.ownAssetIds=[];rebuild.scores.ENEMY=400;
for(const z of rebuild.zones){const zc=z.affinity==='ENEMY'?-96:z.affinity==='ALLY'?96:0;z.center={x:0,y:0,z:zc};z.min={x:-10,y:-10,z:zc-10};z.max={x:10,y:10,z:zc+10};}
const placements=[];planNative(module,rebuild,{onFormationPlacement(p){placements.push(p);}});
assert(placements.length>0,'fresh draft placement was evaluated');
for(const p of placements){assert.deepEqual(p.anchor,{x:0,y:0,z:-96});assert(p.offsets.every((v,i)=>p.offsets.slice(0,i).every((w,j)=>Math.hypot(v.x-w.x,v.y-w.y,v.z-w.z)>=p.members[i].radius+p.members[j].radius)));}
console.log('Wasm fresh draft HOME placement verified',placements.length);

// An existing draft retains its selected policy and axis spacing.
const configured=fixture(8);const draft={id:'ENEMY-DRAFT',team:'ENEMY',lifecycle:'READY',locked:false,draft:true,policy:'LINE',position:{x:0,y:0,z:-96},rotation:{x:0,y:0,z:0,w:1},spacingLevels:{x:'tight',y:'tight',z:'normal'},ships:[]};configured.fleets.push(draft);
for(let i=0;i<4;i++){const id='draft-reserve-'+i;configured.reserves.push({id,type:'LC01',status:'ASSIGNED',fleetId:draft.id});configured.ownAssetIds.push(id);}
let configuredOffsets=null;planNative(module,configured,{onFormationPreview(p){if(p.fleet?.id===draft.id)configuredOffsets=p.offsets.map(v=>[v.x,v.y,v.z]);}});
assert.deepEqual(configuredOffsets,[[-2,-2,0],[2,-2,0],[-2,2,0],[2,2,0]]);
console.log('Wasm existing draft formation policy and spacing verified');
