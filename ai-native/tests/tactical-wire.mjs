import {fixture} from './fixture.mjs';
import {packObservation} from '../bridge/observation-wire.mjs';
import {decodeTacticalProbe} from '../bridge/native-client.mjs';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {writeFileSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
const [exe,dir]=process.argv.slice(2), input=join(dir,'tactical-in.bin'),output=join(dir,'tactical-out.bin');
function run(o,allowJump=true){const {values,ids}=packObservation(o,{allowJump});writeFileSync(input,Buffer.from(values.buffer));const p=spawnSync(exe,[input,String(ids.length-1),output],{encoding:'utf8'});assert.equal(p.status,0,p.stderr);const raw=readFileSync(output);const v=new Float64Array(raw.buffer.slice(raw.byteOffset,raw.byteOffset+raw.byteLength));return decodeTacticalProbe(v,ids);}
const o=fixture(16);const point=(x,y,z)=>({x,y,z});
// Separate fixture positions, preserve public observation shape.
for(const [i,f] of o.fleets.entries()){f.position=point((i%2)*20,0,f.team==='ENEMY'?-70:70);for(const [k,s] of f.ships.entries())s.position=point(f.position.x+4*(k-1.5),0,f.position.z);if(f.team==='ENEMY')f.move=point(f.position.x,0,20);}
// Existing declared jump in POST, rather than a new declaration.
const f=o.fleets[0];f.locked=true;f.jump={phase:'DECLARED',turnId:o.turn,destination:point(-80,0,0),origin:f.position,returnOnly:false,policy:'POINT_DEFENSE',previousPolicy:'COLUMN',previousMoveWorld:f.move};
o.ruleSnapshot.jump={departure:1200,arrival:300,active:456};o.ruleSnapshot.formation={spacing:4};o.ruleSnapshot.columnStop={distance:12};o.ruleSnapshot.encounter={minRange:24};
let r=run(o,false);assert.equal(r.tracks.length,16);assert(r.complete);assert(r.events.some(e=>e.kind==='JumpDeparture'&&e.fleet===f.id&&Math.abs(e.time-20)<1e-6));assert(r.events.some(e=>e.kind==='JumpArrival'&&e.fleet===f.id&&Math.abs(e.time-37.6)<1e-6));assert(r.base.zoneEvents.length>0);
// Public memory of return-wait, with prior own route supplied as optional enrichment.
o.turn=2;f.jump.phase='RETURN_WAIT';f.jump.returnOnly=true;for(const s of f.ships)s.active=false;r=run(o,false);assert(r.complete);assert(r.events.some(e=>e.kind==='JumpReturn'&&e.fleet===f.id&&Math.abs(e.time-7.6)<1e-6));assert(r.tracks.filter(t=>f.ships.some(s=>s.id===t.asset)).every(t=>Math.abs(t.start-7.6)<1e-6));
console.log('wire v3 tactical probe, POST known jump and return-wait passed');
