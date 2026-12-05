import {packObservation} from '../bridge/observation-wire.mjs';
import {writeFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import assert from 'node:assert/strict';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
const point=(x=0,y=0,z=0)=>({x,y,z}),bounds={min:point(-120,-52,-120),max:point(120,52,120)};
const profile={id:'LC01',price:30,hp:500,shield:450,speed:5,radius:1.1,uncertain:false,maneuver:{max_pitch_angle:25,max_vertical_speed:2.5,max_yaw_rate:.8},mounts:[{id:'BOLT01',kind:'turret',muzzles:1,range:32,dps:5,groups:[[[0,0,1]]],origins:[[0,0,0]],lookup:Array(312).fill(.5)}]};
const ship=(id,team)=>({id,type:'LC01',team,position:point(0,0,team==='ENEMY'?-96:96),rotation:{x:0,y:0,z:0,w:1},velocity:null,hp:500,shield:450,active:true,charging:false,lastDamageTime:team==='ENEMY'?-1e9:null});
export function fixture(count=16){
  const each=count/2;if(each%4!==0)throw Error('fixture ship count must be divisible by 8');
  const fleets=[],ownAssetIds=[];for(const team of ['ENEMY','ALLY'])for(let i=0;i<each/4;i++){
    const ships=Array.from({length:4},(_,k)=>ship(`${team}-S${4*i+k}`,team));if(team==='ENEMY')ownAssetIds.push(...ships.map(s=>s.id));
    fleets.push({id:`${team}-F${i}`,team,lifecycle:team==='ENEMY'?'ACTIVE':null,locked:false,draft:false,policy:team==='ENEMY'?'COLUMN':null,position:ships[0].position,rotation:team==='ENEMY'?ships[0].rotation:null,ships});}
  const zones=Array.from({length:11},(_,i)=>({id:`Z${i}`,type:i<2?'HOME':i<6?'ENHANCED':'NORMAL',affinity:i<6?(i%2?'ALLY':'ENEMY'):null,owner:i<2?(i%2?'ALLY':'ENEMY'):null,captureFaction:null,progress:0,captureActive:false,incomeActive:i<2,occupancy:{ENEMY:0,ALLY:0},min:point(-15,-15,-15),max:point(15,15,15),center:point()}));
  return {turn:1,time:0,ruleSnapshot:{clock:{fixedDt:1/60,turnSeconds:30,scoreIntervalSec:1,scoreTickPhase:0},map:{commandBounds:bounds,movementBounds:bounds,grid:{origin:point(),spacing:2}},economy:{minNewFleetSize:4,spawnSpacing:4,spawnSearchDepth:48},navigation:{fleetCruiseFactor:.8}},rules:{victory:10000,captureNormal:10,captureEnhanced:30,captureHome:60,enhancedShieldMultiplier:2,homeShieldMultiplier:3,enhancedCombatEfficiency:.5,homeCombatEfficiency:.5,zoneIncome:1,homeBase:2,owned:.5,peak:.5,shield:5,hull:10,repair:5,maxOwned:64},scores:{ENEMY:0,ALLY:0},peaks:{ENEMY:0,ALLY:0},profiles:{LC01:profile},fleets,zones,reserves:[],staged:[],ownAssetIds,publicJumpNotices:[]};
}
// This file can also be imported by browser/node smoke code; no subprocess on import.
if(process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url) && process.argv[2]&&process.argv[3]){
  const decoder=process.argv[2],dir=process.argv[3];
  function run(o,allowJump,expected,shouldPass=true){
    const {values,ids}=packObservation(o,{allowJump});const file=join(dir,'observation-fixture.bin');writeFileSync(file,Buffer.from(values.buffer));
    const p=spawnSync(decoder,[file,String(ids.length-1)],{encoding:'utf8'});if(shouldPass){assert.equal(p.status,0,p.stderr);assert.match(p.stdout,expected);console.log(p.stdout.trim());}else assert.notEqual(p.status,0);
    return {values,ids,file};
  }
  for(const count of [16,64,128])run(fixture(count),true,new RegExp(`fleets=${count/4} zones=11 assets=${count/2} PRE=1`));
  const o=fixture(16);o.fleets[0].locked=true;o.fleets[0].jump={phase:'DECLARED',turnId:1,destination:point(0,0,0),origin:o.fleets[0].position,returnOnly:false};
  o.publicJumpNotices=[{fleetId:o.fleets[0].id,team:'ENEMY',destination:point(),policy:'COLUMN',turn:1}];
  o.reserves=[{id:'reserve-1',type:'LC01',status:'ASSIGNED',fleetId:o.fleets[0].id}];o.staged=[{id:'reserve-1',type:'LC01',fleetId:o.fleets[0].id,hp:500,shield:450}];o.ownAssetIds.push('reserve-1');
  run(o,false,/assets=9 PRE=0/);
  const duplicate=fixture(16);duplicate.ownAssetIds.push(duplicate.ownAssetIds[0]);run(duplicate,true,/,/,false);
  const bad=fixture(16);bad.fleets[0].ships[0].id=bad.fleets[1].ships[0].id;run(bad,true,/,/,false);
  const truncated=run(fixture(16),true,/PRE=1/);writeFileSync(truncated.file,Buffer.from(truncated.values.buffer,0,(truncated.values.length-1)*8));assert.notEqual(spawnSync(decoder,[truncated.file,String(truncated.ids.length-1)]).status,0);
  assert.throws(()=>packObservation({...fixture(16),ruleSnapshot:null}));console.log('wire fixtures and rejection cases passed');
}
