import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {runtime} from '../rigging-test/node-runtime.mjs';
const rt=await runtime();const {calculateIncome,incomeForDisplay:incomeForUI,scoreZones}=await rt.module(await readFile(new URL('./scoring.js',import.meta.url),'utf8'));
const zones=Array.from({length:3},(_,i)=>({type:'NORMAL',ownerFaction:'ALLY',incomeActive:true}));const state={phase:'PREPARATION',time:0,remaining:30,turnId:0,zones,zoneMaximum:{ALLY:4,ENEMY:0},fleets:[],scores:{ALLY:0,ENEMY:0}};
let before=structuredClone(state),value=incomeForUI(state,'ALLY');assert.equal(value.total,8.5);assert(value.forecast);assert.deepEqual(state,before);assert.equal(calculateIncome(state,'ALLY',{homeIncomeDisabled:true}).total,3);
state.fleets.push({team:'ALLY',jump:{phase:'DECLARED',turnId:1}});assert.equal(incomeForUI(state,'ALLY').total,3);state.fleets[0].jump=null;assert.equal(incomeForUI(state,'ALLY').total,8.5);
state.phase='RUNNING';state.turnId=1;state.time=1;state.homeIncomeDisabledTurnId={ALLY:1};assert.equal(incomeForUI(state,'ALLY').total,3);assert.equal(scoreZones(state).ALLY,3);state.phase='PREPARATION';state.remaining=20;state.fleets[0].jump={phase:'DECLARED',turnId:2};assert.equal(incomeForUI(state,'ALLY').total,3);state.remaining=0;assert.equal(incomeForUI(state,'ALLY').total,3);state.fleets[0].jump.phase='IN_TRANSIT';assert.equal(incomeForUI(state,'ALLY').total,8.5);console.log('PASS income calculation, settlement, forecasts and pause');
