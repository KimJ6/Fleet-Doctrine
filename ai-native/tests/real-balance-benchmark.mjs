// Representative planner inputs: real balance, validated generated geometry and
// map/rules, with explicitly arranged fleets (not a recorded match).
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {performance} from 'node:perf_hooks';
import {createHash} from 'node:crypto';
import {parseBalanceCSV,validateBalanceTables} from '../../web/balance.js';
import {createProfiles,collectObservation} from '../../web/enemy-ai.js';
import {initialState,configureBalance,createAIRulesSnapshot,BATTLEFIELD,gridToWorld} from '../../web/simulation.js';
import * as game from '../../web/simulation.js';
import {enrichObservationGeometry} from '../bridge/asset-geometry.mjs';
import {planNative} from '../bridge/native-client.mjs';
import {fixture} from './fixture.mjs';
import createModule from '../bridge/fleet-ai-v3.mjs';

const tables={},inputHashes={};
for(const name of ['ships','ship_weapons','weapon_types','game_rules'])
  {const bytes=await readFile(new URL(`../../data/balance/${name}.csv`,import.meta.url));inputHashes[name]=createHash('sha256').update(bytes).digest('hex');tables[name]=parseBalanceCSV(bytes.toString('utf8'),name);}
const balance=validateBalanceTables(tables,1/60);configureBalance(balance);
const root=new URL('../../generated/ship-assets/',import.meta.url);
const manifest=JSON.parse(await readFile(new URL('manifest.json',root),'utf8'));
for(const [name,hash] of Object.entries(inputHashes))assert.equal(manifest.inputs[name],hash);
const metadata=new Map(),radii=new Map(),directions=new Map();
for(const [id,item] of Object.entries(manifest.ships)){
  const bytes=await readFile(new URL(item.metadata,root));assert.equal(createHash('sha256').update(bytes).digest('hex'),item.metadataHash);
  const m=JSON.parse(bytes.toString('utf8'));
  assert.equal(m.id,id);assert.equal(m.sourceHash,item.sourceHash);
  metadata.set(id,m);radii.set(id,m.spawnRadius);
  directions.set(id,new Map(m.weapons.map(w=>[w.id,w.aiProfile])));
}
// Exercise v3 through the real PRE/POST and authority commit path with a
// public opposing jump forcing the second pass.
const module=await createModule();
const live=initialState(12345);live.enemyAiUseNative=true;
live.shipSpawnRadii=radii;live.aiWeaponProfiles=directions;live.aiGeometryMetadata=metadata;
for(const ship of live.fleets.flatMap(f=>f.ships))ship.colliderProfile={hitBroadRadius:radii.get(ship.shipType)};
const passes=[];
const requestPlan=async(input,_memory,options)=>{passes.push(input.stamp.pass);return planNative(module,input.b0,options);};
const pre=await game.prepareEnemyAI(live,{revealOnly:true,requestPlan});
assert(pre?.prePlan?.diagnostics?.solverCalled&&!pre.prePlan.diagnostics.degraded);
const ally=live.fleets.find(f=>f.team==='ALLY');
game.declareHyperspace(live,ally,{ix:0,iy:0,iz:0},ally.tactics.policy);
const committed=await game.prepareEnemyAI(live,{requestPlan});
assert.deepEqual(passes,['PRE','POST']);
assert(committed.plan?.diagnostics?.solverCalled&&!committed.plan.diagnostics.degraded);
assert.equal(committed.plan.jumps.length,0);
assert(committed.actions.every(a=>a.ok));
const deployment=game.deployReserves(live,()=>({commit(){},rollback(){}}));
game.finalizeEnemyAI(live,deployment);game.start(live);
assert.equal(live.phase,'RUNNING');
console.log(JSON.stringify({livePasses:passes,commands:committed.actions.filter(a=>a.kind==='command').length,actions:committed.actions.length,deployed:deployment.deployed,failed:deployment.failures.length}));
const profiles=enrichObservationGeometry({profiles:createProfiles(balance,radii,directions)},metadata).profiles;
const state=initialState(12345),snapshot=createAIRulesSnapshot(state,profiles,1);
const actual=collectObservation(state,balance,profiles,1,BATTLEFIELD,gridToWorld,snapshot);
const types=Object.keys(profiles).sort();
for(const n of [16,64,128]){
  const sample=fixture(n),o={...actual,fleets:sample.fleets,reserves:[],staged:[],ownAssetIds:[],publicJumpNotices:[],scores:{ENEMY:240,ALLY:240}};
  for(const [i,f] of o.fleets.entries()){
    const k=i%(n/8),enemy=f.team==='ENEMY';
    f.position={x:(k%4-1.5)*25,y:(Math.floor(k/4)%4-1.5)*12,z:enemy?-65:65};
    f.rotation=enemy?{x:0,y:0,z:0,w:1}:null;
    for(const [j,s] of f.ships.entries()){
      s.type=types[(k*4+j)%types.length];const p=profiles[s.type];
      s.position={x:f.position.x+(j-1.5)*5,y:f.position.y,z:f.position.z};
      s.rotation=enemy?{x:0,y:0,z:0,w:1}:{x:0,y:1,z:0,w:0};s.hp=p.hp;s.shield=p.shield;
      if(enemy)o.ownAssetIds.push(s.id);
    }
  }
  const started=performance.now(),plan=planNative(module,o,{allowJump:true,maxPairs:24}),d=plan.diagnostics;
  assert(d.solverCalled&&d.solverFeasible&&plan.assessment.complete&&!d.fallback&&!d.degraded);
  assert(d.coarseCompleted>=2&&d.finalCompared>=2);
  console.log(JSON.stringify({ships:n,totalMs:performance.now()-started,strategyMs:d.strategyMs,solverMs:d.solverMs,finalMs:d.finalMs,completed:d.coarseCompleted,finalCompared:d.finalCompared,maxScope:d.maxScope,baselineCacheHits:d.baselineCacheHits,solver:d.solverStatus,retained:d.solverRetainedIncumbent,source:d.source,commands:Object.keys(plan.commands).length,investments:plan.integratedPlan.investments.length}));
}
