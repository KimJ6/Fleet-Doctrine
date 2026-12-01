import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const load=async p=>import('data:text/javascript;base64,'+Buffer.from(await readFile(new URL(p,import.meta.url))).toString('base64'));
const {swapFleetShips,transferFleetShip}=await load('./roster.js');const {createEconomy}=await load('./economy.js');
const a={id:'a',alive:true},b={id:'b',alive:true},f={id:'f',team:'ALLY',ships:[a,b],jump:{phase:'DECLARED'}},g={id:'g',team:'ALLY',ships:[]},state={phase:'PREPARATION',fleets:[f,g],reserves:[{id:'r',team:'ALLY',status:'ASSIGNED',fleetId:'f'}]};
assert.equal(swapFleetShips(state,f,'a','b'),false);assert.equal(f.ships[0],a);assert.equal(transferFleetShip(state,f,g,'a',{}).ok,false);assert.equal(transferFleetShip(state,g,f,'a',{}).ok,false);
const economy=createEconomy({ECONOMY_CONFIG:{}});assert.equal(economy.assignReserve(state,'ALLY','r','g').ok,false);assert.equal(state.reserves[0].fleetId,'f');const result=economy.deployReserves(state,()=>{throw Error('must not prepare locked fleet');});assert.equal(result.deployed,0);assert.equal(result.waiting,1);assert.equal(state.reserves[0].status,'ASSIGNED');
f.jump.phase='COMPLETE';assert.equal(swapFleetShips(state,f,'a','b'),true);assert.equal(f.ships[0],b);console.log('PASS jump roster lock for swap, transfer, assignment and deployment');
