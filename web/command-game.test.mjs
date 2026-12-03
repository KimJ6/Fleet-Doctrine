import assert from "node:assert/strict";
import * as game from "./simulation.js";
import * as cmd from "./command-draft.js";
import { readFile } from "node:fs/promises";
import { parseBalanceCSV, validateBalanceTables } from "./balance.js";
import { planCurrentTurn } from "./enemy-ai.js";
import { Worker as ThreadWorker } from "node:worker_threads";
const tables = {};
for (const name of ["ships", "ship_weapons", "weapon_types", "game_rules"])
  tables[name] = parseBalanceCSV(await readFile(new URL("../data/balance/" + name + ".csv", import.meta.url), "utf8"), name);
game.configureBalance(validateBalanceTables(tables, game.CONFIG.dt));
const state = game.initialState(),
  fleet = state.fleets[0],
  target = { ix: 0, iy: 0, iz: 0 },
  run = (c) => cmd.executePlayerCommand(state, fleet, fleet.id, c, game);
run({ type: "MOVE", point: target, mode: "PATROL" });
fleet.movement.activeIndex = 1;
const before = structuredClone(fleet.movement),
  destination = fleet.destination.clone(),
  index = { ...fleet.destinationIndex };
run({ type: "TACTIC", policy: "LINE" });
run({ type: "MOVE", point: target, mode: "PATROL" });
assert.deepEqual(fleet.movement, before);
assert(fleet.destination.equals(destination));
assert.deepEqual(fleet.destinationIndex, index);
assert.throws(() =>
  run({
    type: "MOVE",
    point: game.worldToNearestGrid(fleet.anchor),
    mode: "PATROL",
  }),
);
assert.deepEqual(fleet.movement, before);
run({ type: "MOVE", point: target, mode: "MOVE" });
assert.deepEqual(fleet.movement.movePoint, target);
run({ type: "TACTIC", policy: "POINT_DEFENSE" });
assert.deepEqual(fleet.tactics.defenseAnchor, target);
assert.deepEqual(fleet.movement.movePoint, target);
const saved = structuredClone(fleet.movement);
run({ type: "JUMP", point: target, policy: "POINT_DEFENSE" });
assert.deepEqual(fleet.movement, saved);
assert.equal(fleet.jump.phase, "DECLARED");
assert.throws(() => run({ type: "TACTIC", policy: "COLUMN" }));
assert(game.cancelHyperspace(state, fleet));
assert.deepEqual(fleet.movement, saved);
console.log(
  "PASS real simulation player command, patrol preservation and jump cancellation",
);

const aiState = game.initialState(42);
const requestPlan = async () => ({commands:{}, integratedPlan:{orders:{}, investments:[]}, jumps:[]});
const ally = aiState.fleets.find(f => f.team === "ALLY");
const jumpTarget = { ix: 0, iy: 0, iz: 0 };
game.declareHyperspace(aiState, ally, jumpTarget, ally.tactics.policy);
const revealed = await game.prepareEnemyAI(aiState, { revealOnly: true, requestPlan });
assert.equal(revealed.phase, "REVEALED");
assert.equal(await game.prepareEnemyAI(aiState, { revealOnly: true, requestPlan }), revealed);
const otherAlly = aiState.fleets.find(f => f.team === "ALLY" && f !== ally);
assert.throws(() => game.declareHyperspace(aiState, otherAlly, jumpTarget, otherAlly.tactics.policy));
const committed = await game.prepareEnemyAI(aiState, {requestPlan});
assert.equal(aiState.aiPlanningSession.phase, "COMMITTING");
assert.equal(ally.jump.publicLocked, true);
assert(!committed.awaitResponse);
console.log("PASS enemy-first reveal, ally cancellation and single start commit");

const invested = game.initialState(42);
invested.scores.ENEMY = 10000;
const enemies = invested.fleets.filter(f => f.team === "ENEMY");
const emptyPlan = {commands:{}, integratedPlan:{orders:{}, investments:[]}, jumps:[]};
await game.prepareEnemyAI(invested, {revealOnly:true, requestPlan:async () => emptyPlan});
const bundles = enemies.slice(0, 2).map((f, i) => ({bundleId:"test"+i, mode:"reinforce", targetFleetRef:f.id, reserveIds:[], purchaseLines:[{type:"LC01"}]}));
const order = {kind:"HOLD", target:null, policy:"COLUMN"};
const chosen = {commands:{}, integratedPlan:{investments:bundles, orders:Object.fromEntries(enemies.slice(0,2).map(f=>[f.id,order]))}, jumps:[]};
const decision = await game.prepareEnemyAI(invested, {requestPlan:async () => chosen});
assert.equal(decision.actions.filter(a=>a.kind === "purchase" && a.ok).length, 2);
assert.equal(invested.reserves.filter(r=>r.team === "ENEMY" && r.status === "ASSIGNED").length, 2);
const deployment = game.deployReserves(invested, () => ({commit(){}, rollback(){}}));
game.finalizeEnemyAI(invested, deployment);
assert.equal(deployment.deployed, 2);
assert.equal(decision.actions.filter(a=>a.kind === "command" && a.ok).length, 2);
assert.equal(await game.prepareEnemyAI(invested, {requestPlan:async () => chosen}), decision);
console.log("PASS multiple investments, deployment, commands and idempotent preparation");

const stale = game.initialState(42);
let releasePlan;
const pending = game.prepareEnemyAI(stale, {revealOnly:true, requestPlan:() => new Promise(resolve => { releasePlan = resolve; })});
stale.preparationId++;
releasePlan(emptyPlan);
assert.equal(await pending, null);
assert.equal(stale.aiPlanningSession, undefined);
const changedObservation=game.initialState(42);
let releaseChanged;
const changedPending=game.prepareEnemyAI(changedObservation,{revealOnly:true,requestPlan:()=>new Promise(resolve=>{releaseChanged=resolve;})});
changedObservation.scores.ALLY++;
releaseChanged(emptyPlan);
assert.equal(await changedPending,null);
console.log("PASS stale asynchronous response discarded");

const failedWorker = game.initialState(42);
const oldError = console.error;
console.error = () => {};
try {
  const pre = await game.prepareEnemyAI(failedWorker, {revealOnly:true, requestPlan:async () => { throw Error("worker unavailable"); }});
  assert.equal(pre.prePlan.diagnostics.fallback, true);
  const recovered = await game.prepareEnemyAI(failedWorker, {requestPlan:async () => { throw Error("unexpected retry"); }, reusePlan:pre.prePlan});
  assert.equal(recovered.plan.diagnostics.fallback, true);
  game.finalizeEnemyAI(failedWorker, {deployed:0, waiting:0, failures:[]});
  game.start(failedWorker);
  assert.equal(failedWorker.phase,"RUNNING");
} finally { console.error = oldError; }
console.log("PASS Worker failure uses bounded fallback and starts combat");

const jumpState=game.initialState(42), jumpEnemy=jumpState.fleets.find(f=>f.team==="ENEMY");
const jumpPlan={commands:{},integratedPlan:{orders:{},investments:[]},jumps:[{fleetId:jumpEnemy.id,target:{x:0,y:0,z:0},policy:"COLUMN"}]};
await game.prepareEnemyAI(jumpState,{revealOnly:true,requestPlan:async()=>jumpPlan});
assert.equal(jumpEnemy.jump.phase,"DECLARED");
assert.equal(jumpEnemy.jump.publicLocked,true);
let responseInput;
await game.prepareEnemyAI(jumpState,{requestPlan:async(input,memory,options)=>{responseInput={input,options};return emptyPlan;}});
assert.equal(responseInput.input.stamp.pass,"POST");
assert.equal(responseInput.options.allowJump,false);
assert(responseInput.input.b0.publicJumpNotices.some(n=>n.fleetId===jumpEnemy.id));
assert.equal(jumpState.enemyAiMemory.lastDecision.actions.filter(a=>a.kind==="purchase").length,0);
console.log("PASS declared jump remains public and POST plans without new jumps");

const turns = game.initialState(42), passes = [];
let workerInput;
turns.shipSpawnRadii = new Map([["LC01",1.1]]);
for(const ship of turns.fleets.flatMap(f=>f.ships)) ship.colliderProfile={hitBroadRadius:1.1};
const v2Request = async (input, memory, options) => {
  passes.push({turn:input.stamp.turn,pass:input.stamp.pass});
  workerInput ??= structuredClone(input);
  return planCurrentTurn(input.b0,memory,options);
};
for(let turn=1;turn<=2;turn++) {
  const pre=await game.prepareEnemyAI(turns,{revealOnly:true,requestPlan:v2Request});
  assert(pre?.prePlan);
  const decision=await game.prepareEnemyAI(turns,{requestPlan:v2Request,reusePlan:pre.prePlan});
  assert.equal(decision.turn,turn);
  const result=game.deployReserves(turns,()=>({commit(){},rollback(){}}));
  game.finalizeEnemyAI(turns,result);game.start(turns);
  turns.enemyAiMemory.lastCommittedTurnId=turn;turns.aiPlanningSession.phase="COMMITTED";
  turns.remaining=game.CONFIG.dt;
  game.step(turns);
  assert.equal(turns.phase,"PREPARATION");
}
assert.deepEqual(passes.map(p=>p.turn),[1,2]);
console.log("PASS v2 planning and execution across two actual turn boundaries");

const workerUrl=new URL("./enemy-ai-worker.js",import.meta.url).href;
const realWorker=new ThreadWorker(`const {parentPort}=require('node:worker_threads');globalThis.self={postMessage:v=>parentPort.postMessage(v)};import(${JSON.stringify(workerUrl)}).then(()=>parentPort.on('message',data=>self.onmessage({data})));`,{eval:true});
try {
  const responses=await new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(Error("worker timeout")),30000);
    const inputs=[workerInput,responseInput.input],results=[];
    realWorker.on("error",reject);
    realWorker.on("message",m=>{
      const input=inputs[m.requestId-1];
      if(m.type==="READY")realWorker.postMessage({type:"PLAN",version:1,requestId:m.requestId,stamp:input.stamp,observation:input.b0,memory:{},options:{allowJump:m.requestId===1}});
      else if(m.type!=="RESULT"){clearTimeout(timer);reject(Error(m.error??"worker failed"));}
      else {results.push(m);if(results.length===1)realWorker.postMessage({type:"INIT",version:1,requestId:2,stamp:inputs[1].stamp});else {clearTimeout(timer);resolve(results);}}
    });
    realWorker.postMessage({type:"INIT",version:1,requestId:1,stamp:workerInput.stamp});
  });
  assert.equal(responses.length,2);
  assert(responses.every(response=>response.plan.integratedPlan));
  assert.deepEqual(responses[0].stamp,workerInput.stamp);
  assert.deepEqual(responses[1].stamp,responseInput.input.stamp);
  assert.equal(responses[1].plan.jumps?.length??0,0);
} finally { await realWorker.terminate(); }
console.log("PASS module Worker PRE and POST with stamped results");
