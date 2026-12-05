import {fixture} from './fixture.mjs';
import {packObservation} from '../bridge/observation-wire.mjs';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {writeFileSync} from 'node:fs';
import {join} from 'node:path';
const [exe,dir]=process.argv.slice(2),input=join(dir,'strategy-in.bin');
const o=fixture(16),point=(x,y,z)=>({x,y,z});
for(const [i,f] of o.fleets.entries()){
  f.position=point(i%2?65:-65,0,f.team==='ENEMY'?-55:55);
  for(const [k,s] of f.ships.entries())s.position=point(f.position.x+4*(k-1.5),0,f.position.z);
  if(f.team==='ALLY')f.observedVelocity=point(0,0,-1);
}
for(const [i,z] of o.zones.entries()){
  const c=i<2?point(0,0,i===0?-96:96):point((i%3-1)*50,0,(Math.floor((i-2)/3)-1)*35);
  z.center=c;z.min=point(c.x-8,-8,c.z-8);z.max=point(c.x+8,8,c.z+8);
}
o.scores.ENEMY=160;
function run(allowJump){const {values,ids}=packObservation(o,{allowJump});writeFileSync(input,Buffer.from(values.buffer));const p=spawnSync(exe,[input,String(ids.length-1)],{encoding:'utf8'});assert.equal(p.status,0,p.stderr);const r=JSON.parse(p.stdout);assert(r.baselineTracksComplete);assert(r.completed>=2);assert.equal(r.attempted,r.completed+r.rejected+r.incomplete);assert(r.cost<=o.scores.ENEMY);assert(r.newShips+o.ownAssetIds.length<=o.rules.maxOwned);const selected=r.operations.filter(p=>r.selected.includes(p.id));for(const f of r.commandable)assert.equal(selected.filter(p=>p.fleets.includes(f)).length,1);if(!allowJump)assert(r.operations.every(p=>p.orders.every(q=>!q.jump)));for(const p of r.operations)for(const f of p.fleets)assert(o.fleets.some(x=>x.id===ids[f]&&x.team==='ENEMY'));return r;}
const pre=run(true),post=run(false);console.log(`strategy wire PRE ${pre.completed}/${pre.attempted}, POST ${post.completed}/${post.attempted}; valid IDs, model and detached selected preview`);
