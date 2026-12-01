import assert from 'node:assert/strict';
import {spaceParameters,spaceFragment} from './space-background-shader.js';
for(let seed=0;seed<1000;seed++){
 const p=spaceParameters(seed);assert.deepEqual(p,spaceParameters(seed));
 assert(p.coverage>=.15&&p.coverage<=.45);assert(p.density>=.7&&p.density<=1.3);assert(p.brightness>=.15&&p.brightness<=.4);assert(p.warp>=.2&&p.warp<=.8);assert(p.dust>=.2&&p.dust<=.6);
 const active=p.regions.filter(q=>q[3]<1);assert(active.length>=1&&active.length<=4);for(const q of active){assert(Math.abs(Math.hypot(q[0],q[1],q[2])-1)<1e-10);assert(q[3]>=Math.cos(65*Math.PI/180)&&q[3]<=Math.cos(15*Math.PI/180));}
}
assert.notDeepEqual(spaceParameters(1),spaceParameters(2));assert.match(spaceFragment,/normalize\(direction\)/);console.log('PASS 1000 seeds: deterministic parameters, coverage and configured ranges');
