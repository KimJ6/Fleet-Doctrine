// Fleet Doctrine C++ AI v3.0, wire revision 4. No game state is read here.
// Input must be the already-filtered observation from collectObservation().
export const WIRE_MAGIC = 0x46444149;
export const WIRE_VERSION = 4;
const team = Object.freeze({ ENEMY: 1, ALLY: 2 });
const life = Object.freeze({ FORMING: 1, READY: 2, ACTIVE: 3, DESTROYED: 4 });
const policy = Object.freeze({ COLUMN: 1, LINE: 2, BREAKTHROUGH: 3, POINT_DEFENSE: 4 });
const jumpPhase = Object.freeze({DECLARED:1,CHARGING:2,IN_TRANSIT:3,ARRIVING:4,RETURN_PENDING:5,RETURN_WAIT:6,ARRIVAL_PENDING:7,ACTIVATION_PENDING:8,DEPARTURE_PENDING:9});
const zoneType = Object.freeze({ NORMAL: 1, ENHANCED: 2, HOME: 3 });
const reserveState = Object.freeze({ OWNED: 1, ASSIGNED: 2 });
function checkedEnum(table, value, optional = false) {
  if (value == null && optional) return 0;
  if (!Object.hasOwn(table, value)) throw new TypeError(`Unknown enum: ${value}`);
  return table[value];
}
function number(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new TypeError(`Invalid numeric field: ${value}`);
  return value;
}
function optionalNumber(value) { return value == null ? NaN : number(value); }
function flag(value) {
  if (typeof value !== 'boolean') throw new TypeError(`Expected boolean, got ${value}`);
  return value ? 1 : 0;
}
function list(value) {
  if (!Array.isArray(value)) throw new TypeError('Expected array');
  return value;
}
export function packObservation(observation, {allowJump = true, wireVersion = WIRE_VERSION} = {}) {
  const o = observation, snap = o?.ruleSnapshot;
  if (!snap?.clock || !snap.map || !snap.economy || !snap.navigation || !o.rules) throw new TypeError('Authoritative RuleSnapshot required');
  const out = [], ids = [null], idMap = new Map();
  function id(value, optional = false) {
    if (value == null && optional) { out.push(0); return; }
    if (!((typeof value === 'string' && value.length > 0) || Number.isSafeInteger(value))) throw new TypeError(`Invalid ID: ${value}`);
    if (!idMap.has(value)) { idMap.set(value, ids.length); ids.push(value); }
    out.push(idMap.get(value));
  }
  function n(...values) { out.push(...values.map(number)); }
  function b(v) { out.push(flag(v)); }
  function vec(v) {
    if (Array.isArray(v)) n(v[0],v[1],v[2]);
    else n(v?.x,v?.y,v?.z);
  }
  function ovec(v) { b(v != null); if(v != null) vec(v); }
  function oquat(q) { b(q != null); if(q != null) n(q.x,q.y,q.z,q.w); }
  function box(v) { vec(v?.min);vec(v?.max); }
  function seq(v, emit) { list(v); n(v.length); for(const item of v) emit(item); }
  const r = o.rules, c = snap.clock;
  if (wireVersion !== 3 && wireVersion !== 4) throw new TypeError('Unsupported wire revision');
  n(WIRE_MAGIC,wireVersion,o.turn,o.time); b(allowJump);
  n(r.victory,r.captureNormal,r.captureEnhanced,r.captureHome,
    r.enhancedShieldMultiplier,r.homeShieldMultiplier,r.enhancedCombatEfficiency,r.homeCombatEfficiency,
    r.zoneIncome,r.homeBase,r.owned,r.peak,r.shield,r.hull,r.repair,
    r.maxOwned,snap.economy.minNewFleetSize,c.fixedDt,c.turnSeconds,c.scoreIntervalSec,c.scoreTickPhase,snap.navigation.fleetCruiseFactor);
  box(snap.map.commandBounds);box(snap.map.movementBounds);vec(snap.map.grid?.origin);n(snap.map.grid?.spacing);
  n(snap.formation?.spacing??4,snap.columnStop?.distance??12,snap.encounter?.minRange??24,
    snap.jump?.departure!=null?snap.jump.departure*c.fixedDt:c.turnSeconds-10,
    snap.jump?.arrival!=null?snap.jump.arrival*c.fixedDt:5,
    snap.jump?.active!=null?snap.jump.active*c.fixedDt:7.6,snap.map.grid?.displaySpacing??8);
  if (wireVersion >= 4) n(snap.economy.spawnSpacing, snap.economy.spawnSearchDepth);
  n(o.scores?.ENEMY,o.scores?.ALLY,o.peaks?.ENEMY,o.peaks?.ALLY);
  const profiles = Object.values(o.profiles ?? {});
  seq(profiles,p=>{
    id(p.id);n(p.price,p.hp,p.shield,p.speed,p.radius);b(!!p.uncertain);
    const m=p.maneuver??{};
    const pitch=m.max_pitch_radians??(m.max_pitch_angle==null?null:number(m.max_pitch_angle)*Math.PI/180);
    out.push(...[m.max_vertical_speed,pitch,m.max_yaw_rate,m.max_yaw_acceleration,m.max_pitch_rate,m.max_pitch_acceleration,m.forward_acceleration,m.normal_brake_deceleration,m.max_auxiliary_speed].map(optionalNumber));
    seq(p.mounts,mount=>{id(mount.id);b(mount.kind==='fixed');n(mount.muzzles,mount.range,mount.dps);
      seq(mount.groups??[],group=>seq(group,vec));seq(mount.origins??[],vec);seq(mount.lookup??[],v=>n(v));seq(mount.poseOrigins??[],group=>seq(group,vec));});
    seq(p.hullBoxes??[],v=>{if(!Array.isArray(v)||v.length!==6)throw new TypeError("Invalid hull box");n(...v);});
  });
  seq(o.fleets,f=>{
    id(f.id);n(checkedEnum(team,f.team));n(checkedEnum(life,f.lifecycle,f.team==='ALLY'));b(!!f.locked);b(!!f.draft);n(checkedEnum(policy,f.policy,true));
    vec(f.position);oquat(f.rotation);ovec(f.velocity);ovec(f.observedVelocity);ovec(f.move);ovec(f.defensePoint);
    b(f.jump!=null);if(f.jump){id(f.jump.phase);n(f.jump.turnId);ovec(f.jump.destination);ovec(f.jump.origin);b(!!f.jump.returnOnly);n(jumpPhase[f.jump.phase]??0,checkedEnum(policy,f.jump.policy,true),checkedEnum(policy,f.jump.previousPolicy,true));ovec(f.jump.previousMoveWorld);ovec(f.jump.previousDefenseWorld);seq(f.jump.previousPatrolWorld??[],vec);n(f.jump.previousPatrolIndex??0);}
    b(!!f.encounter?.active);if(f.encounter?.active){const e=f.encounter;n(checkedEnum(policy,e.policy,true));id(e.enemyId,true);id(e.breakthroughPhase,true);b(!!e.lineEngaged);ovec(e.breakthroughExit);}
    n(f.patrolIndex??0);seq(f.patrol??[],vec);
    ovec(f.lineOperation?.a);ovec(f.lineOperation?.b);
    seq(f.ships,s=>{if(s.team!=null&&s.team!==f.team)throw new TypeError('ship/fleet team mismatch');id(s.id);id(s.type);vec(s.position);oquat(s.rotation);ovec(s.velocity);n(s.hp,s.shield);b(s.active);b(s.charging);b(s.lastDamageTime!=null);if(s.lastDamageTime!=null)n(s.lastDamageTime);});
  });
  seq(o.zones,z=>{id(z.id);n(checkedEnum(zoneType,z.type),checkedEnum(team,z.affinity,true),checkedEnum(team,z.owner,true),checkedEnum(team,z.captureFaction,true),z.progress);b(z.captureActive);b(z.incomeActive);n(z.occupancy?.ENEMY,z.occupancy?.ALLY);box(z);vec(z.center);});
  seq(o.reserves,r=>{id(r.id);id(r.type);id(r.fleetId,true);n(checkedEnum(reserveState,r.status));});
  seq(o.staged??[],s=>{id(s.id);id(s.type);id(s.fleetId);n(s.hp,s.shield);});
  seq(o.ownAssetIds,asset=>id(asset));
  seq(o.publicJumpNotices??[],j=>{id(j.fleetId);n(checkedEnum(team,j.team));vec(j.destination);n(checkedEnum(policy,j.policy));n(j.turn);});
  // IDs are decoded in JS, preserving the exact original types and values.
  return {values:Float64Array.from(out),ids};
}
