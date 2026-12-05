// Inspect your locally generated, licensed asset metadata. Does not read or
// distribute the meshes; verifies metadata bytes against the local manifest.
import {readFileSync,writeFileSync,mkdtempSync,rmSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {fixture} from './fixture.mjs';
import {packObservation} from '../bridge/observation-wire.mjs';
import {enrichObservationGeometry} from '../bridge/asset-geometry.mjs';
if(process.argv.length!==5)throw Error('usage: node tests/asset-profile-report.mjs generated/ship-assets fd_profile_report output.csv');
const [root,exe,out]=process.argv.slice(2),manifest=JSON.parse(readFileSync(join(root,'manifest.json'),'utf8'));
if(manifest.schemaVersion!==1||manifest.coordinateVersion!=='center-shared-lc01-destroyer2-rotateY90-v4')throw Error('Unsupported asset manifest');
const o=fixture(16);o.fleets=[];o.ownAssetIds=[];o.profiles={};const metadata=new Map();
for(const [id,item] of Object.entries(manifest.ships).sort(([a],[b])=>a.localeCompare(b))){
  const bytes=readFileSync(join(root,item.metadata));if(createHash('sha256').update(bytes).digest('hex')!==item.metadataHash)throw Error(`Metadata hash mismatch: ${id}`);
  const m=JSON.parse(bytes),s=m.spec;if(m.id!==id||m.sourceHash!==item.sourceHash||m.referenceHash!==manifest.referenceHash)throw Error(`Metadata identity mismatch: ${id}`);
  metadata.set(id,m);o.profiles[id]={id,price:s.price,hp:s.max_hp,shield:s.max_shield,speed:s.forward_speed,radius:m.spawnRadius,maneuver:s.maneuver,uncertain:m.weapons.some(w=>!w.aiProfile?.groups?.length),mounts:m.weapons.map(w=>{
    const b=w.balance,wt=b.type,pulses=wt.effect==='RAY'?Math.ceil(wt.durationTicks/wt.intervalTicks):1;
    return {id:w.id,kind:b.kind,muzzles:b.muzzles,range:wt.range,dps:b.muzzles*wt.damage*pulses/wt.cooldown};
  })};
}
const {values,ids}=packObservation(enrichObservationGeometry(o,metadata));const temp=mkdtempSync(join(tmpdir(),'fd-profile-'));
try{const file=join(temp,'input.bin');writeFileSync(file,Buffer.from(values.buffer));const r=spawnSync(resolve(exe),[file,String(ids.length-1)],{encoding:'utf8'});if(r.status!==0)throw Error(r.stderr||String(r.error));const lines=r.stdout.trim().split('\n');const csv=[lines[0].replace('profileIndex','shipType'),...lines.slice(1).map(l=>{const [index,...rest]=l.trim().split(',');return [ids[Number(index)],...rest].join(',');})].join('\n')+'\n';writeFileSync(out,csv);console.log(`Wrote ${out}; approximate six-axis nominal available DPS, before utilization/target/other-ship occlusion.`);}finally{rmSync(temp,{recursive:true,force:true});}
