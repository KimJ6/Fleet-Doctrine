import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {fixture} from './fixture.mjs';
import {enrichObservationGeometry,splitPoseGroups} from '../bridge/asset-geometry.mjs';
import {packObservation} from '../bridge/observation-wire.mjs';
const o=fixture(16), m=o.profiles.LC01.mounts[0],cv='center-shared-lc01-destroyer2-rotateY90-v4';
const meta={id:'LC01',sourceHash:'test-source',referenceHash:'test-reference',coordinateVersion:cv,
  collider:{shipTypeId:'LC01',assetHash:'test-source',referenceAssetHash:'test-reference',coordinateVersion:cv,boxes:[[-.3,-.3,-.3,.3,.3,.3]]},
  weapons:[{id:m.id,muzzles:['test-muzzle'],aiProfile:{fixed:false,groups:[[[0,0,1]],[[0,-1,0]]],origins:[[0,0,.5]],poseOrigins:[[[0,0,.5]],[[0,-.5,0]]]}}]};
const result=enrichObservationGeometry(o,new Map([['LC01',meta]]));assert.equal(result.profiles.LC01.hullBoxes.length,1);assert.equal(result.profiles.LC01.mounts[0].poseOrigins.length,2);assert.equal(o.profiles.LC01.hullBoxes,undefined);
const file=join(process.argv[3],'geometry-fixture.bin');
function decode(x,pass){const {values,ids}=packObservation(x);writeFileSync(file,Buffer.from(values.buffer));const r=spawnSync(process.argv[2],[file,String(ids.length-1),'geometry'],{encoding:'utf8'});if(pass){assert.equal(r.status,0,r.stderr);assert.match(r.stdout,/boxes=1 poseGroups=2/);}else assert.notEqual(r.status,0);}
decode(result,true);const bad=structuredClone(result);bad.profiles.LC01.mounts[0].poseOrigins.pop();decode(bad,false);decode(result,true);
assert.throws(()=>enrichObservationGeometry(o,{LC01:{...meta,sourceHash:'wrong'}}));
assert.deepEqual(splitPoseGroups([[{position:{toArray:()=>[1,2,3]},direction:{toArray:()=>[0,0,1]}}]]),{groups:[[[0,0,1]]],poseOrigins:[[[1,2,3]]]});
console.log('geometry metadata and wire v3 tests passed');
