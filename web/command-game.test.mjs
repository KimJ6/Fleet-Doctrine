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
game.declareHyperspace(aiState, otherAlly, jumpTarget, otherAlly.tactics.policy);
assert.equal(otherAlly.jump.publicLocked, undefined);
assert(game.cancelHyperspace(aiState, otherAlly));
game.declareHyperspace(aiState, otherAlly, jumpTarget, otherAlly.tactics.policy);
const committed = await game.prepareEnemyAI(aiState, {requestPlan});
assert.equal(aiState.aiPlanningSession.phase, "COMMITTING");
assert.equal(ally.jump.publicLocked, true);
assert.equal(otherAlly.jump.publicLocked, true);
assert(!committed.awaitResponse);
console.log("PASS enemy-first reveal, ally cancellation and single start commit");

// One shared PRE survives a simultaneous start request; only changed public input causes POST.
for (const enemyJump of [false, true]) for (const allyJump of [false, true]) {
  const scenario = game.initialState(42);
  const own = scenario.fleets.find(f => f.team === "ALLY");
  const foe = scenario.fleets.find(f => f.team === "ENEMY");
  const prePlan = {commands:{}, integratedPlan:{orders:{}, investments:[]}, jumps:enemyJump ? [{fleetId:foe.id,target:{x:0,y:0,z:0},policy:"COLUMN"}] : []};
  const postPlan = {commands:{}, integratedPlan:{orders:{}, investments:[]}, jumps:[]};
  let release, calls=0, postInput=null;
  const worker = (input, memory, options) => {
    calls++;
    if (input.stamp.pass === "PRE") {
      assert.equal((input.b0.publicJumpNotices ?? []).filter(n => n.team === "ALLY").length, 0);
      return new Promise(resolve => { release=resolve; });
    }
    postInput={input,options};
    return Promise.resolve(postPlan);
  };
  const automatic=game.prepareEnemyPreplan(scenario,{requestPlan:worker});
  const requested=game.prepareEnemyPreplan(scenario,{requestPlan:worker});
  assert.equal(automatic,requested);
  assert.equal(calls,1);
  release(prePlan);
  const pre=await requested;
  assert.equal(pre.phase,"REVEALED");
  if(enemyJump) assert.equal(foe.jump.publicLocked,true);
  if(allyJump){
    game.declareHyperspace(scenario,own,jumpTarget,own.tactics.policy);
    assert(game.cancelHyperspace(scenario,own));
    game.declareHyperspace(scenario,own,jumpTarget,own.tactics.policy);
    assert.notEqual(own.jump.publicLocked,true);
  }
  const decision=await game.prepareEnemyAI(scenario,{requestPlan:worker,reusePlan:pre.prePlan});
  assert(decision);
  assert.equal(calls,enemyJump || allyJump ? 2 : 1);
  if(postInput){
    assert.equal(postInput.options.allowJump,false);
    assert.equal(postInput.input.b0.publicJumpNotices.some(n=>n.team==="ALLY"),allyJump);
  }
  if(allyJump) assert.equal(own.jump.publicLocked,true);
  const deployment=game.deployReserves(scenario,()=>({commit(){},rollback(){}}));
  game.finalizeEnemyAI(scenario,deployment);
  game.start(scenario);
  assert.equal(scenario.phase,"RUNNING");
}
const changedPublic=game.initialState(42);
let publicRequests=0;
const publicWorker=async()=>{publicRequests++;return {commands:{},integratedPlan:{orders:{},investments:[]},jumps:[]};};
const priorPlan=await game.prepareEnemyPreplan(changedPublic,{requestPlan:publicWorker});
changedPublic.scores.ALLY++;
await game.prepareEnemyAI(changedPublic,{requestPlan:publicWorker,reusePlan:priorPlan.prePlan});
assert.equal(publicRequests,2);
console.log("PASS shared PRE, four jump combinations, public changes and single start");

const privateEdit=game.initialState(42);
let privateRequests=0;
const privateWorker=async()=>{privateRequests++;return {commands:{},integratedPlan:{orders:{},investments:[]},jumps:[]};};
const privatePre=await game.prepareEnemyPreplan(privateEdit,{requestPlan:privateWorker});
const privateFleet=privateEdit.fleets.find(f=>f.team==="ALLY");
cmd.executePlayerCommand(privateEdit,privateFleet,privateFleet.id,{type:"TACTIC",policy:"LINE"},game);
await game.prepareEnemyAI(privateEdit,{requestPlan:privateWorker,reusePlan:privatePre.prePlan});
assert.equal(privateRequests,1);
const pendingEdit=game.initialState(42), waiting=[];
let pendingRequests=0;
const delayedWorker=()=>{pendingRequests++;return new Promise(resolve=>waiting.push(resolve));};
const autoPending=game.prepareEnemyPreplan(pendingEdit,{requestPlan:delayedWorker});
const startPending=game.prepareEnemyPreplan(pendingEdit,{requestPlan:delayedWorker});
assert.equal(autoPending,startPending);
pendingEdit.scores.ALLY++;
waiting.shift()({commands:{},integratedPlan:{orders:{},investments:[]},jumps:[]});
await new Promise(resolve=>setImmediate(resolve));
assert.equal(pendingRequests,2);
waiting.shift()({commands:{},integratedPlan:{orders:{},investments:[]},jumps:[]});
assert.equal((await startPending).phase,"REVEALED");
console.log("PASS private edits preserve valid PRE; stale in-flight PRE retries once");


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
  assert(responses.every(response=>response.plan.integratedPlan.selection === "v1-legacy"));
  assert.deepEqual(responses[0].stamp,workerInput.stamp);
  assert.deepEqual(responses[1].stamp,responseInput.input.stamp);
  assert.equal(responses[1].plan.jumps?.length??0,0);
} finally { await realWorker.terminate(); }
console.log("PASS module Worker PRE and POST with stamped results");

const rebuild = game.initialState();
const home = rebuild.zones.find(z => z.type === "HOME" && z.affinity === "ALLY");
const homeCenter = home.min.clone().add(home.max).multiplyScalar(0.5);
rebuild.fleets[0].anchor.set(45, 20, -40);
const draftFleet = game.createEmptyFleet(rebuild, rebuild.fleets[0].id).fleet;
assert(draftFleet.anchor.equals(homeCenter));
const noAllies = game.initialState();
noAllies.fleets = noAllies.fleets.filter(f => f.team !== "ALLY");
const newAlly = game.createEmptyFleet(noAllies).fleet;
assert(newAlly.anchor.equals(noAllies.zones.find(z => z.type === "HOME" && z.affinity === "ALLY").min.clone().add(noAllies.zones.find(z => z.type === "HOME" && z.affinity === "ALLY").max).multiplyScalar(0.5)));
for (let i = 0; i < 4; i++) rebuild.reserves.push({
  id: "draft-patrol-" + i, team: "ALLY", status: "ASSIGNED", fleetId: draftFleet.id,
  typeId: "LC01", displayName: "reserve-" + i,
});
const goal = { ix: 0, iy: 0, iz: 0 };
cmd.executePlayerCommand(rebuild, draftFleet, draftFleet.id, { type: "MOVE", point: goal, mode: "PATROL" }, game);
const orderBefore = structuredClone(draftFleet.movement);
const failedPlacement = game.deployReserves(rebuild, () => { throw Error("model failure"); });
assert.equal(failedPlacement.deployed, 0);
assert.equal(draftFleet.emptyDraft, true);
assert.deepEqual(draftFleet.movement, orderBefore);
assert(rebuild.reserves.every(r => r.status === "ASSIGNED"));
const successPlacement = game.deployReserves(rebuild, () => ({ commit() {}, rollback() {} }));
assert.equal(successPlacement.deployed, 4);
assert.deepEqual(draftFleet.movement.patrolPoints[0], goal);
assert.deepEqual(draftFleet.movement.patrolPoints[1], game.worldToNearestGrid(draftFleet.anchor));
const destroyed = rebuild.fleets.find(f => f.team === "ALLY" && f !== draftFleet);
for (const s of destroyed.ships) s.alive = false;
rebuild.reserves.push({ id: "destroyed-reserve", team: "ALLY", status: "OWNED", fleetId: null, typeId: "LC01" });
assert.equal(game.assignReserve(rebuild, "ALLY", "destroyed-reserve", destroyed.id).ok, false);
rebuild.reserves.at(-1).status = "ASSIGNED";
rebuild.reserves.at(-1).fleetId = destroyed.id;
const rejected = game.deployReserves(rebuild, () => { throw Error("must not deploy"); });
assert.equal(rejected.deployed, 0);
assert.equal(rebuild.reserves.at(-1).status, "ASSIGNED");
assert.equal(game.assignReserve(rebuild, "ALLY", "destroyed-reserve", null).ok, true);
console.log("PASS independent HOME draft creation, patrol deployment rollback and destroyed fleet guards");

const retirement = game.initialState(42);
const lost = retirement.fleets[0], donor = retirement.fleets[1];
const survivingStaged = donor.ships.pop();
survivingStaged.fleetId = lost.id;
survivingStaged.fieldActive = false;
survivingStaged.hp = 17;
lost.stagedShips = [survivingStaged];
lost.ships.forEach(s => { s.alive = false; });
retirement.reserves.push({ id: "waiting-retirement", team: "ALLY", status: "ASSIGNED", fleetId: lost.id, typeId: "LC01" });
const remainingDraft = game.createEmptyFleet(retirement, donor.id).fleet;
retirement.time = 30;
retirement.remaining = 0;
assert(retirement.fleets.includes(lost));
assert(retirement.fleets.includes(remainingDraft));
const removedFleets = [];
game.start(retirement, () => {}, f => removedFleets.push(f));
assert.equal(retirement.phase, "RUNNING");
assert(!retirement.fleets.includes(lost));
assert(!retirement.fleets.includes(remainingDraft));
assert(removedFleets.includes(lost));
const returned = retirement.reserves.find(r => r.id === survivingStaged.id);
assert.equal(returned.status, "OWNED");
assert.equal(returned.fleetId, null);
assert.equal(returned.existingShip, survivingStaged);
assert.equal(survivingStaged.hp, 17);
assert.equal(retirement.reserves.find(r => r.id === "waiting-retirement").status, "OWNED");
retirement.phase = "PREPARATION";
const reformed = game.createEmptyFleet(retirement, donor.id).fleet;
assert.equal(reformed.displayName, lost.displayName);
for (const id of [survivingStaged.id, "waiting-retirement"]) assert(game.assignReserve(retirement, "ALLY", id, reformed.id).ok);
for (let i = 0; i < 2; i++) retirement.reserves.push({ id: "reform-" + i, team: "ALLY", status: "ASSIGNED", fleetId: reformed.id, typeId: "LC01" });
const reformedDeployment = game.deployReserves(retirement, () => ({ commit() {}, rollback() {} }));
assert.equal(reformedDeployment.deployed, 4);
assert(reformed.ships.includes(survivingStaged));
assert.equal(survivingStaged.hp, 17);
assert.equal(survivingStaged.fleetId, reformed.id);
assert.equal(returned.status, "ACTIVE");
assert.equal(returned.existingShip, undefined);
console.log("PASS retirement at combat start and preserved staged ship redeployment");

const revealRetirement = game.initialState(42);
const revealLost = revealRetirement.fleets[0], revealAlly = revealRetirement.fleets[1];
revealLost.ships.forEach(s => { s.alive = false; });
revealRetirement.time = 30;
revealRetirement.remaining = 0;
game.declareHyperspace(revealRetirement, revealAlly, jumpTarget, revealAlly.tactics.policy);
const revealBeforeStart = await game.prepareEnemyAI(revealRetirement, { revealOnly: true, requestPlan });
assert.equal(revealBeforeStart.phase, "REVEALED");
assert.equal(revealRetirement.phase, "PREPARATION");
assert(revealRetirement.fleets.includes(revealLost));
await game.prepareEnemyAI(revealRetirement, { requestPlan });
assert(revealRetirement.fleets.includes(revealLost));
game.start(revealRetirement);
assert(!revealRetirement.fleets.includes(revealLost));
console.log("PASS destroyed fleet retained through jump reveal until combat starts");

const invalidInvestment = game.initialState(42);
const lostEnemy = invalidInvestment.fleets.find(f => f.team === "ENEMY");
lostEnemy.ships.forEach(s => { s.alive = false; });
invalidInvestment.scores.ENEMY = 10000;
const budgetBeforeInvalid = invalidInvestment.scores.ENEMY;
await game.prepareEnemyAI(invalidInvestment, { revealOnly: true, requestPlan });
const badPlan = { commands: {}, integratedPlan: { orders: {}, investments: [
  { bundleId: "destroyed", mode: "reinforce", targetFleetRef: lostEnemy.id, reserveIds: [], purchaseLines: [{ type: "LC01" }] },
] }, jumps: [] };
const invalidDecision = await game.prepareEnemyAI(invalidInvestment, { requestPlan: async () => badPlan });
assert.equal(invalidInvestment.scores.ENEMY, budgetBeforeInvalid);
assert.equal(invalidInvestment.reserves.length, 0);
assert(!invalidDecision.actions.some(action => action.kind === "purchase" && action.ok));
console.log("PASS AI rejects destroyed fleet investment before purchase");
