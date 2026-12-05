// Attach only public, immutable type geometry. Pass metadata already validated
// by ship-view.js (not engine objects, not opponent private state).
export function enrichObservationGeometry(observation, metadataByType) {
  const lookup = id => metadataByType instanceof Map ? metadataByType.get(id) : metadataByType?.[id];
  const profiles = {};
  for (const [key,p] of Object.entries(observation.profiles)) {
    const meta=lookup(p.id);
    if (!meta) { profiles[key]=p; continue; }
    if(meta.id!==p.id || meta.coordinateVersion!=="center-shared-lc01-destroyer2-rotateY90-v4" ||
       meta.collider?.assetHash!==meta.sourceHash || meta.collider?.referenceAssetHash!==meta.referenceHash ||
       meta.collider?.coordinateVersion!==meta.coordinateVersion || meta.collider?.shipTypeId!==p.id)
      throw Error(`Geometry identity mismatch: ${p.id}`);
    const mounts = p.mounts.map(m => {
      const w=meta.weapons.find(w=>w.id===m.id), g=w?.aiProfile;
      if(!g || w.muzzles.length!==m.muzzles || !!g.fixed!==(m.kind==='fixed'))throw Error(`Mount identity mismatch: ${p.id}/${m.id}`);
      return {...m,groups:g.groups,origins:g.origins,poseOrigins:g.poseOrigins??[],lookup:[]};
    });
    profiles[key]={...p,mounts,hullBoxes:meta.collider.boxes};
  }
  return {...observation,profiles};
}
// Optional asset-builder helper: call with the SAME loop bounds/order as groups.
// Existing tools/build-assets.mjs can instead retain position alongside direction
// in that loop. Do not independently resample yaw/pitch in the runtime.
export function splitPoseGroups(poseGroups) {
  return {groups:poseGroups.map(g=>g.map(p=>p.direction.toArray())),
    poseOrigins:poseGroups.map(g=>g.map(p=>p.position.toArray()))};
}
