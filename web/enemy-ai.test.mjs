import assert from "node:assert/strict";
import { captureStep, SCORE_CONFIG } from "./scoring.js";
import { createAIRulesSnapshot, initialState } from "./simulation.js";
import {
  capturePublicFleets,
  collectObservation,
  createProfiles,
  forecast,
  planEnemy,
  planInvestment,
  AI_CONFIG,
  analyzeBattlefield,
  localForceAt,
  reserveForceInterval,
  createPlanningInput,
  createIntegratedCandidates,
  buildStrategicNeeds,
  createWorkMeter,
  forecastIntegrated,
  evaluateIntegrated,
  planCurrentTurn,
  futurePolicy,
  compareIntegrated,
} from "./enemy-ai.js";
const profile = {
  id: "LC01",
  hp: 500,
  shield: 450,
  price: 30,
  speed: 5,
  maneuver: { max_vertical_speed: 2.5, max_pitch_angle: 25 },
  mounts: [{ kind: "turret", range: 40, dps: 30 }],
};
const vec = (x, y, z) => ({ x, y, z });
const ship = (id, team, x, z) => ({
  id,
  team,
  alive: true,
  fieldActive: true,
  shipType: "LC01",
  hp: 300,
  shield: 90,
  position: vec(x, 0, z),
  profile,
});
const fleet = (id, team, x, z) => ({
  id,
  team,
  anchor: vec(x, 0, z),
  ships: [ship(id + "-1", team, x, z)],
  tactics: { policy: "COLUMN" },
  emptyDraft: false,
  destinationIndex: null,
});
const zone = (id, x, z, owner, type = "NORMAL", affinity = null) => ({
  id,
  type,
  affinity,
  ownerFaction: owner,
  captureFaction: null,
  captureProgress: 0,
  min: vec(x - 15, -15, z - 15),
  max: vec(x + 15, 15, z + 15),
});
const state = {
  time: 0,
  scores: { ENEMY: 0, ALLY: 0 },
  zoneMaximum: { ENEMY: 0, ALLY: 0 },
  fleets: [fleet("E", "ENEMY", 0, -90), fleet("A", "ALLY", 0, 90)],
  zones: [
    zone("EH", 0, -96, "ENEMY", "HOME", "ENEMY"),
    zone("AH", 0, 96, "ALLY", "HOME", "ALLY"),
    zone("N1", -30, -40, null),
    zone("N2", 30, 40, null),
  ],
  reserves: [],
};
const balance = {
  rules: {
    victory_score: 10000,
    capture_seconds: 10,
    capture_decay: 0.1,
    zone_income: 1,
    home_base_income: 2,
    home_owned_factor: 0.5,
    home_maximum_factor: 0.5,
    shield_regen_per_sec: 5,
    home_hull_regen_per_sec: 10,
    repair_delay_sec: 5,
    max_owned: 64,
  },
};
state.enemyPublicSnapshot = capturePublicFleets(state);
const obs = collectObservation(state, balance, { LC01: profile }, 1),
  snapshot = JSON.stringify(state),
  a = planEnemy(obs, {}),
  b = planEnemy(obs, {});
assert.deepEqual(a, b);
assert.equal(JSON.stringify(state), snapshot);
assert(a.assessment && a.budget.pairs <= AI_CONFIG.maxForecastPairs);
assert.equal(obs.fleets.find((f) => f.team === "ALLY").ships[0].hp, 500);
state.fleets[1].destinationIndex = { ix: 999, iy: 0, iz: 999 };
state.fleets[1].jump = { phase: "DECLARED", destination: vec(100, 0, 100) };
state.fleets[1].ships[0].hp = 1;
state.fleets[1].ships[0].fieldActive = false;
const hidden = collectObservation(state, balance, { LC01: profile }, 1);
assert.deepEqual(hidden, obs);
assert.deepEqual(planEnemy(hidden, {}), a);
const own=state.fleets[0];
own.lineOperation={a:vec(1,2,3),b:vec(4,5,6)};
own.jump={phase:"DECLARED",turnId:1,destination:vec(10,0,0),policy:"LINE",previousPolicy:"COLUMN",previousDestination:vec(8,0,0),previousIndex:{ix:4,iy:0,iz:0},previousMovement:{policy:"PATROL",patrolPoints:[vec(2,0,0),vec(4,0,0)],activeIndex:1}};
const visibleOwn=collectObservation(state,balance,{LC01:profile},1,null,p=>p).fleets.find(f=>f.id==="E");
assert.equal(visibleOwn.jump.policy,"LINE");assert.equal(visibleOwn.jump.previousPolicy,"COLUMN");
assert.deepEqual(visibleOwn.jump.previousMoveWorld,vec(8,0,0));assert.equal(visibleOwn.jump.previousPatrolWorld.length,2);
assert.deepEqual(visibleOwn.lineOperation,{a:vec(1,2,3),b:vec(4,5,6)});
delete own.jump;delete own.lineOperation;
const budget = { checks: 0 },
  f = forecast(obs, {}, false, budget);
assert(Number.isFinite(f.utility));
console.log("PASS 공개 관측 격리, 입력 불변, 결정성 및 예측 예산");

const authority = initialState(12);
const rulesSnapshot = createAIRulesSnapshot(authority, {}, 1);
assert.equal(rulesSnapshot.rules.captureEnhanced, SCORE_CONFIG.captureEnhanced);
assert.equal(rulesSnapshot.ruleSnapshot.clock.fixedDt, 1 / 60);
assert.doesNotThrow(() => structuredClone(rulesSnapshot));
const unavailable = { ...state, enemyPublicSnapshot: null };
assert.equal(collectObservation(unavailable, balance, { LC01: profile }, 1).fleets.some(f => f.team === "ALLY"), false);
const captureZone = { type: "ENHANCED", affinity: "ALLY", ownerFaction: null, captureFaction: "ALLY", captureProgress: 0.5 };
assert.equal(captureStep(captureZone, { ALLY: 0, ENEMY: 1 }, { ENEMY: true }, 3).progress, 0.1);
assert.equal(captureStep(captureZone, { ALLY: 0, ENEMY: 0 }, {}, 1).progress, 0.4);
assert.equal(captureStep(captureZone, { ALLY: 1, ENEMY: 1 }, { ALLY: true, ENEMY: true }, 1).progress, 0.5);
console.log("PASS 권위 규칙 스냅샷, 미관측 격리 및 공통 점령 계산");
const planning = createPlanningInput(obs, { turn: 1, preparationId: 0, pass: "PRE" });
obs.scores.ENEMY += 1;
assert.notEqual(planning.b0.scores.ENEMY, obs.scores.ENEMY);
obs.scores.ENEMY -= 1;
assert.doesNotThrow(() => structuredClone(planning));
const field = analyzeBattlefield(obs);
assert.equal(field.zones.length, obs.zones.length);
assert.equal(field.zones.find(z => z.id === "EH").earliestEntry.ENEMY, 0);
assert.equal(field.zones.find(z => z.id === "N1").remaining.ENEMY, 10);
const ledger = [];
assert(reserveForceInterval(ledger, "first", ["ship-1"], 0, 10));
assert.equal(reserveForceInterval(ledger, "overlap", ["ship-1"], 5, 12), false);
assert(reserveForceInterval(ledger, "next", ["ship-1"], 10, 20));
const simpleProfile = { mounts: [{ kind: "turret", range: 100, dps: 10 }] };
const contact = { records: [
  ...Array.from({length:8}, (_, i) => ({team:"ENEMY",shipId:`e${i}`,etaPresence:0,etaCapture:0,ship:{id:`e${i}`,team:"ENEMY",position:vec(0,0,0),hp:100,shield:0,profile:simpleProfile}})),
  ...Array.from({length:6}, (_, i) => ({team:"ALLY",shipId:`a${i}`,etaPresence:i < 4 ? 0 : 20,etaCapture:0,ship:{id:`a${i}`,team:"ALLY",position:vec(0,0,5),hp:100,shield:0,profile:simpleProfile}})),
]};
assert(Math.abs(localForceAt(contact, 20).Q - (8 / 6) ** 2) < 1e-9);
assert(Math.abs(localForceAt(contact, 0).Q - 4) < 1e-9);
console.log("PASS B0 복사, AABB 진입, 동시 전력 및 시간대별 중복 배정 방지");
const investmentObs = structuredClone(obs);
investmentObs.scores.ENEMY = 180;
investmentObs.bounds = { min: vec(-120,-50,-120), max: vec(120,50,120) };
investmentObs.movementBounds = { min: vec(-160,-90,-160), max: vec(160,90,160) };
investmentObs.profiles.D01 = { ...investmentObs.profiles.LC01, id:"D01", price:20, speed:4 };
investmentObs.fleets.find(f=>f.team === "ENEMY").rotation = {x:0,y:0,z:0,w:1};
investmentObs.reserves = [{ id:"reserve-1", type:"LC01", status:"OWNED", fleetId:null }];
investmentObs.ownAssetIds.push("reserve-1");
const secondFleet = structuredClone(investmentObs.fleets.find(f => f.team === "ENEMY"));
secondFleet.id = "E2";
for (const s of secondFleet.ships) { s.id += "-second"; s.position.x += 12; }
secondFleet.position.x += 12;
investmentObs.fleets.push(secondFleet);
investmentObs.ownAssetIds.push(...secondFleet.ships.map(s=>s.id));
const analysisForPlan = analyzeBattlefield(investmentObs);
const generated = createIntegratedCandidates(investmentObs, { commands:{}, battlefield:analysisForPlan, strategicNeeds:buildStrategicNeeds(investmentObs,analysisForPlan) });
assert.equal(generated.roleProfiles.expand.assessed.length, 2);
assert(generated.plans.some(p => p.seedTags.includes("SAVE")));
assert(generated.plans.some(p => p.investments.some(b => b.mode === "draft" && b.placementPreview)));
assert(generated.plans.some(p => p.investments.some(b => b.mode === "reinforce")));
assert(generated.plans.some(p => p.investments.some(b => b.mode === "reinforce" && b.placementPreview?.joinForecast?.some(j => j.status === "ESTIMATED"))));
assert(generated.plans.some(p => p.seedTags.includes("COMPOUND")));
assert(generated.plans.every(p => p.investments.filter(b => b.mode === "draft").length <= 1));
assert(generated.plans.every(p => new Set(p.investments.flatMap(b=>b.reserveIds)).size === p.investments.flatMap(b=>b.reserveIds).length));
assert(generated.plans.every(p => p.investments.reduce((n,b)=>n+b.purchaseLines.reduce((x,l)=>x+l.price,0),0) <= investmentObs.scores.ENEMY));
console.log("PASS 통합 후보의 활성 함종·배치·구매 한도");
const v2obs = structuredClone(investmentObs);
v2obs.ruleSnapshot = structuredClone(rulesSnapshot.ruleSnapshot);
v2obs.movementBounds = investmentObs.movementBounds;
v2obs.scores.ENEMY = 200;
v2obs.profiles.TEST120 = { ...v2obs.profiles.LC01, id:"TEST120", price:120 };
const emptyPlan = { orders:{}, investments:[], jumps:[], canonicalKey:"save" };
const buyPlan = { ...emptyPlan, canonicalKey:"purchase", investments:[{bundleId:"t",mode:"stage",targetFleetRef:"virtual-draft",reserveIds:[],purchaseLines:[{virtualShipId:"v1",type:"TEST120",price:120}]}] };
const meterFor = () => { const m=createWorkMeter();m.pairLimit=640000;return m; };
const unchanged=JSON.stringify(v2obs), saved=forecastIntegrated(v2obs,emptyPlan,"BASE","COARSE",meterFor()), purchased=forecastIntegrated(v2obs,buyPlan,"BASE","COARSE",meterFor());
assert.equal(JSON.stringify(v2obs),unchanged);
assert.equal(purchased.checkpoints[0].cash.ENEMY, saved.checkpoints[0].cash.ENEMY - 120);
assert(Math.abs((purchased.checkpoints[0].assets - saved.checkpoints[0].assets) - 120) < 1e-6);
const selectedV2=planCurrentTurn(v2obs,{},{});
assert.equal(selectedV2.integratedPlan.selection,"v2-integrated");
assert(selectedV2.budget.pairs.coarse <= 24 && selectedV2.budget.pairs.detail <= 10);
const used=selectedV2.budget.used, stages=selectedV2.budget.stages;
const unusedGeneration=Math.max(0,Math.floor(stages.generation*.9)-used.generation);
const coarseLimit=stages.coarse+unusedGeneration;
assert(used.coarse<=coarseLimit && used.detail<=stages.detail+Math.max(0,coarseLimit-used.coarse));
assert(used.generation+used.coarse+used.detail<=stages.generation+stages.coarse+stages.detail);
const budgetRun=()=>{
  const m=createWorkMeter();m.stages={generation:0,coarse:120,detail:0};
  const result=evaluateIntegrated(v2obs,emptyPlan,"COARSE",m,{});
  return {result,used:m.used.coarse,pairs:m.pairs.coarse,completed:m.completed.coarse,incomplete:m.incomplete.map(x=>x.reason),cache:m.cache.size};
};
const limited=budgetRun();
assert.equal(limited.result,null);
assert.equal(limited.completed,0);
assert.equal(limited.cache,0);
assert.equal(limited.incomplete.length,1);
assert(limited.used<=120);
assert.deepEqual(budgetRun(),limited);
const lossAssessment=(at,consensus)=>({early:-1,baseEarly:0,consensus,base:{early:0,ended:90},risk:{early:-1,ended:at},timeBin:1,quantized:0,released:0,cost:0,key:String(at)});
assert(compareIntegrated(lossAssessment(20,-1),lossAssessment(10,0))>0);
const noFleetState={fleets:[],ships:[],zones:structuredClone(v2obs.zones),cash:{ENEMY:500,ALLY:0},peaks:{...v2obs.peaks}};
const futureMeter=meterFor();
const future=futurePolicy(noFleetState,"ENEMY",v2obs,"BASE",futureMeter,"coarse");
assert(future.buy && future.buy.count === v2obs.ruleSnapshot.economy.minNewFleetSize);
assert.deepEqual(new Set(future.alternatives.map(a=>a.mode)),new Set(["SAVE","EXPAND","DEFEND"]));
const existingDraftState=structuredClone(noFleetState);
existingDraftState.fleets=[{id:"draft-existing",team:"ENEMY",draft:true,locked:false,position:vec(0,0,-96),ships:[]}];
existingDraftState.ships=Array.from({length:v2obs.ruleSnapshot.economy.minNewFleetSize-1},(_,i)=>({id:`pending-${i}`,fleetId:"draft-existing",team:"ENEMY",active:false,hp:500}));
const draftFuture=futurePolicy(existingDraftState,"ENEMY",v2obs,"BASE",meterFor(),"coarse");
assert(draftFuture.buy && draftFuture.buy.count===1 && draftFuture.buy.targetFleetId==="draft-existing");
const captureObs=structuredClone(v2obs), captureTarget=captureObs.zones.find(z=>z.id === "N1");
captureObs.fleets=captureObs.fleets.filter(f=>f.team === "ENEMY").slice(0,1);
captureObs.fleets[0].position={...captureTarget.center};
for(const s of captureObs.fleets[0].ships)s.position={...captureTarget.center};
const captureProjection=forecastIntegrated(captureObs,emptyPlan,"BASE","COARSE",meterFor());
assert.equal(captureProjection.checkpoints[0].zones.find(z=>z.id === "N1").owner,"ENEMY");
const detailMeter=createWorkMeter();detailMeter.pairLimit=733333;
const detailedProjection=forecastIntegrated(captureObs,emptyPlan,"BASE","DETAIL",detailMeter);
assert.equal(detailedProjection.horizon,captureProjection.horizon);
assert.equal(detailedProjection.checkpoints[0].zones.find(z=>z.id === "N1").owner,"ENEMY");
const rebuildObs=structuredClone(v2obs);
rebuildObs.fleets=[];rebuildObs.reserves=[];rebuildObs.staged=[];rebuildObs.ownAssetIds=[];rebuildObs.scores={ENEMY:500,ALLY:0};
const rebuildProjection=forecastIntegrated(rebuildObs,emptyPlan,"BASE","COARSE",meterFor());
assert(rebuildProjection.ledger.some(event=>event.kind === "future-purchase" && event.team === "ENEMY"));
assert(rebuildProjection.checkpoints.slice(2).some(checkpoint=>checkpoint.zones.some(z=>z.id === "N1" && z.owner === "ENEMY")));
const jumpForecastObs=structuredClone(captureObs), jumpFleet=jumpForecastObs.fleets[0];
jumpFleet.jump={phase:"IN_TRANSIT",turnId:0,destination:vec(40,0,-10),origin:{...jumpFleet.position}};jumpFleet.locked=true;
for(const s of jumpFleet.ships)s.active=false;
const jumpProjection=forecastIntegrated(jumpForecastObs,emptyPlan,"BASE","COARSE",meterFor());
const arrivalEvent=jumpProjection.ledger.find(event=>event.kind === "jump-arrival");
assert(arrivalEvent && Math.abs(arrivalEvent.time-7.6)<1e-8);
console.log("PASS v2 공통 B0 구매·자산 회계 및 제한된 통합 계획 선택");

const spec = {
    enabled: true,
    price: 30,
    max_hp: 500,
    max_shield: 450,
    forward_speed: 5,
    maneuver: { max_vertical_speed: 2.5, max_pitch_angle: 25 },
  },
  ray = {
    effect: "RAY",
    damage: 5,
    durationTicks: 180,
    intervalTicks: 12,
    cooldown: 10,
    range: 32,
  };
const profiles = createProfiles(
  {
    shipSpecs: new Map([["LC01", spec]]),
    mountsByShip: new Map([
      ["LC01", new Map([["W01", { kind: "turret", muzzles: 1, type: ray }]])],
    ]),
  },
  new Map(),
);
assert.equal(profiles.LC01.mounts[0].dps, 7.5);
const jumpObs = structuredClone(obs);
jumpObs.fleets = jumpObs.fleets.filter((f) => f.team === "ENEMY");
jumpObs.zones = jumpObs.zones.filter((z) => z.type === "HOME");
jumpObs.scores = { ENEMY: 0, ALLY: 0 };
const normal = forecast(jumpObs, {}, false, { checks: 0 }),
  jump = forecast(
    jumpObs,
    { E: { target: { x: 0, y: 0, z: 0 }, policy: "COLUMN", jump: true } },
    false,
    { checks: 0 },
  );
assert.equal(Math.round(normal.E - jump.E), 60);
console.log("PASS 광선 명목 DPS 및 도약 준비 턴 경제 패널티");

const blocked = structuredClone(jumpObs);
blocked.movementBounds = { min: vec(-5, -5, -5), max: vec(5, 5, 5) };
const failed = forecast(
  blocked,
  { E: { target: vec(100, 0, 100), policy: "COLUMN", jump: true } },
  false,
  { checks: 0 },
);
assert.equal(failed.jumpFailed, true);
console.log("PASS 도약 목적지 공간 실패 예측");

const rebuild = structuredClone(obs);
rebuild.scores.ENEMY = 300;
rebuild.fleets = rebuild.fleets.filter((f) => f.team === "ALLY");
rebuild.ownAssetIds = [];
const rebuildPlan = planEnemy(rebuild, {}),
  investment = planInvestment(rebuild, rebuildPlan);
assert.equal(investment.mode, "draft");
assert.equal(investment.purchases.length, 4);
console.log("PASS 무병력 신규 함대 재건 후보");
