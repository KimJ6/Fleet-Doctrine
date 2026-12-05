import {fixture} from './fixture.mjs';
import {packObservation} from '../bridge/observation-wire.mjs';
import {decodeNativePlan} from '../bridge/plan-wire.mjs';
import {createPlannerHandler} from '../bridge/worker-protocol.mjs';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {writeFileSync} from 'node:fs';
import {join} from 'node:path';
const [exe,dir,mode]=process.argv.slice(2),input=join(dir,'planner-in.bin');
const point=(x,y,z)=>({x,y,z});
function field(n,stress=false){const o=fixture(n);o.scores.ENEMY=240;for(const [i,f] of o.fleets.entries()){
 const k=i%(n/8),enemy=f.team==='ENEMY';f.position=point(k%4*32-48,Math.floor(k/4)*16-8,enemy?-70:70);f.rotation=enemy?{x:0,y:0,z:0,w:1}:null;for(const [j,s] of f.ships.entries()){s.position=point(f.position.x+4*(j-1.5),f.position.y,f.position.z);s.rotation=enemy?{x:0,y:0,z:0,w:1}:{x:0,y:1,z:0,w:0};}if(!enemy)f.observedVelocity=point(0,0,-1.5);}
 for(const [i,z] of o.zones.entries()){const c=i<2?point(0,0,i===0?-96:96):point((i-2)%3*45-45,0,Math.floor((i-2)/3)*40-40);z.center=c;z.min=point(c.x-8,-8,c.z-8);z.max=point(c.x+8,8,c.z+8);if(i>=2){z.type='NORMAL';z.affinity=null;}}
 const p=o.profiles.LC01={...o.profiles.LC01};p.hullBoxes=[[-.5,-.5,-.5,.5,.5,.5]];p.mounts=Array.from({length:stress?10:1},(_,k)=>({id:`W${k}`,kind:'turret',muzzles:stress?2:1,range:32,dps:stress?8:10,groups:Array.from({length:24},(_,i)=>Array.from({length:stress?2:1},()=>[Math.sin(i*Math.PI/12),0,Math.cos(i*Math.PI/12)])),origins:stress?[[-.7,0,0],[.7,0,0]]:[[0,0,1.1]]}));return o;}
function run(o,allowJump,arg){const {values,ids}=packObservation(o,{allowJump});writeFileSync(input,Buffer.from(values.buffer));const p=spawnSync(exe,[input,String(ids.length-1),...(arg?[arg]:[])],{encoding:'utf8',timeout:90000});assert.equal(p.status,0,p.stderr);const raw=JSON.parse(p.stdout);const plan=decodeNativePlan(raw,ids,o,{allowJump,evaluateInvestment:arg!=='--no-invest'});const d=plan.diagnostics;
 assert(!d.solverCalled||arg==='--solve');assert(d.coarseCompleted<=d.attempted);assert(d.finalCompared===d.alternatives.filter(x=>x.complete).length);assert(d.alternatives.length<=4);assert(!plan.jumps.length||allowJump);assert(plan.integratedPlan.investments.flatMap(i=>i.purchaseLines).length+o.ownAssetIds.length<=o.rules.maxOwned);assert(Object.keys(plan.commands).every(id=>id==='virtual-draft'||o.fleets.some(f=>f.id===id&&f.team==='ENEMY'&&!f.locked)));return {raw,plan,ids};}
if(mode==='--solve'){
 const {plan}=run(field(16),true,'--solve');assert(plan.diagnostics.solverCalled&&plan.diagnostics.solverFeasible&&plan.assessment.complete);console.log('Real HiGHS planner integration',plan.diagnostics.solverStatus,plan.diagnostics.solverMs,plan.diagnostics.finalCompared);
}else if(mode==='--stress'){
 for(const n of [16,64,128]){const {plan}=run(field(n,true),true);const d=plan.diagnostics;assert(d.coarseCompleted>=2&&d.finalCompared>=2&&plan.assessment.complete);console.log(JSON.stringify({n,generated:d.generated,packages:d.coarseCompleted,final:d.finalCompared,source:d.source,ms:d.elapsedMs,strategy:d.strategyMs,finalMs:d.finalMs,solver:d.solverCalled,jumps:plan.jumps.length,investment:plan.integratedPlan.investments.length}));}
}else{
 const o=field(16);const {plan,raw,ids}=run(o,true);assert(plan.assessment.complete&&plan.diagnostics.finalCompared>=2);const post=structuredClone(o);const f=post.fleets[0];f.locked=true;f.jump={phase:'DECLARED',turnId:post.turn,destination:point(-80,0,0),origin:f.position,policy:'COLUMN'};post.publicJumpNotices=[{fleetId:f.id,team:'ENEMY',destination:f.jump.destination,policy:'COLUMN',turn:post.turn}];const pp=run(post,false).plan;assert.equal(pp.jumps.length,0);assert(!Object.hasOwn(pp.commands,f.id));assert(pp.assessment.complete);
 const limited=run(o,true,'--limited').plan;assert(limited.diagnostics.fallback&&limited.diagnostics.finalCompared===0&&!limited.jumps.length);assert.equal(limited.assessment.complete,false);
 const noInvest=run(o,false,'--no-invest').plan;assert.equal(noInvest.integratedPlan.investments.length,0);
 // Rejection tests exercise the JS authority adapter, not solver feasibility.
 const bad=structuredClone(raw);bad.orders=[{fleet:ids.indexOf(o.fleets.find(f=>f.team==='ALLY').id),policy:1,kind:0,target:[0,0,0],patrol:[],jump:false,targetId:0}];assert.throws(()=>decodeNativePlan(bad,ids,o));
 const badJump=structuredClone(raw);badJump.orders=[{fleet:ids.indexOf(o.fleets[0].id),policy:1,kind:0,target:[0,0,0],patrol:[],jump:true,targetId:0}];assert.throws(()=>decodeNativePlan(badJump,ids,o,{allowJump:false}));
 const duplicate=structuredClone(raw);duplicate.orders=[...badJump.orders,...badJump.orders];assert.throws(()=>decodeNativePlan(duplicate,ids,o));
 const badCost=structuredClone(raw);badCost.investments=[{fleet:ids.indexOf(o.fleets[0].id),mode:0,virtualDraft:false,reserveIds:[],purchaseProfiles:Array(64).fill(ids.indexOf('LC01'))}];assert.throws(()=>decodeNativePlan(badCost,ids,o));
 const vg=structuredClone(raw);vg.investments=[{fleet:raw.virtualDraftId,mode:1,virtualDraft:true,reserveIds:[],purchaseProfiles:Array(4).fill(ids.indexOf('LC01'))}];vg.orders=[{fleet:raw.virtualDraftId,policy:1,kind:0,target:[0,0,-40],patrol:[],jump:false,targetId:0}];const vp=decodeNativePlan(vg,ids,o);assert.equal(vp.integratedPlan.investments[0].targetFleetRef,'virtual-draft');assert(vp.commands['virtual-draft']);
 const messages=[],called=[];const handle=createPlannerHandler({loadModule:()=>({}),planNative:(_,obs,opt)=>{called.push(opt);return plan;},post:x=>messages.push(x),now:()=>1});const stamp={turn:1,pass:'POST',preparationId:1};await handle({data:{type:'INIT',version:1,stamp,requestId:1}});await handle({data:{type:'PLAN',version:1,stamp,requestId:1,observation:o,options:{allowJump:true}}});assert.equal(messages[0].type,'READY');assert.equal(messages[1].type,'RESULT');assert.equal(called[0].allowJump,false);await handle({data:{type:'PLAN',version:1,stamp,requestId:1,observation:o}});assert.equal(messages.at(-1).type,'ERROR');assert.equal(called.length,1);await handle({data:{type:'PLAN',version:1,stamp:{...stamp,turn:2},requestId:2,observation:o}});assert.equal(messages.at(-1).type,'ERROR');
 console.log(`Planner wire: PRE ${plan.diagnostics.coarseCompleted} packages/${plan.diagnostics.finalCompared} finals, POST ${pp.diagnostics.coarseCompleted}/${pp.diagnostics.finalCompared}; no-invest, limited, authority and worker protocol passed`);
}
