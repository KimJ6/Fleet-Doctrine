#include "fd/domain.hpp"
#include <algorithm>
#include <cmath>
#include <stdexcept>
#include <unordered_map>
#include <unordered_set>
namespace fd {
namespace {
void require(bool ok, const char* msg) { if (!ok) throw std::invalid_argument(msg); }
struct Reader {
  const double* p; std::size_t size, at=0; unsigned ids;
  double raw() { require(at<size,"truncated input"); return p[at++]; }
  double num() { const auto v=raw(); require(std::isfinite(v),"nonfinite required number"); return v; }
  double optnum() { const auto v=raw(); require(!std::isinf(v),"infinite optional number"); return v; }
  unsigned u(unsigned max=1000000) { auto v=num(); require(v>=0&&v<=max&&std::floor(v)==v,"invalid integer"); return static_cast<unsigned>(v); }
  bool flag() { return u(1)!=0; }
  Id id(bool absent=false) { auto v=u(ids); require(absent||v!=0,"missing ID"); return v; }
  Vec3 vec() { return {num(),num(),num()}; }
  Quat quat() { auto q=Quat{num(),num(),num(),num()}; auto n=q.x*q.x+q.y*q.y+q.z*q.z+q.w*q.w; require(std::isfinite(n)&&n>1e-16,"invalid quaternion"); return q; }
  std::optional<Vec3> ovec() { return flag()?std::optional<Vec3>(vec()):std::nullopt; }
  std::optional<Quat> oquat() { return flag()?std::optional<Quat>(quat()):std::nullopt; }
  Bounds box() { return {vec(),vec()}; }
  Team team(bool absent=true) { auto v=u(2); require(absent||v!=0,"missing team");return static_cast<Team>(v); }
  Policy policy() { return static_cast<Policy>(u(4)); }
  template<class T,class Fn> std::vector<T> list(unsigned cap, Fn fn) { const auto n=u(cap); std::vector<T> out; out.reserve(n); for(unsigned i=0;i<n;++i)out.push_back(fn()); return out; }
};
void check_box(const Bounds& b) { require(b.min.x<=b.max.x&&b.min.y<=b.max.y&&b.min.z<=b.max.z,"inverted bounds"); }
}
Observation decode_observation(const double* data, std::size_t size, unsigned id_count) {
  require(data&&size>=3&&size<=2000000&&id_count<=20000,"invalid input buffer");
  Reader r{data,size,0,id_count};
  require(r.u(UINT32_MAX)==wire_magic,"unsupported wire magic"); const auto version=r.u(); require(version>=1&&version<=wire_version,"unsupported wire format");
  Observation o; o.turn=r.u(); o.time=r.num(); o.allow_jump=r.flag();
  auto& a=o.rules;
  a.victory=r.num();a.capture_normal=r.num();a.capture_enhanced=r.num();a.capture_home=r.num();
  a.enhanced_shield_multiplier=r.num();a.home_shield_multiplier=r.num();a.enhanced_combat_efficiency=r.num();a.home_combat_efficiency=r.num();
  a.zone_income=r.num();a.home_base=r.num();a.owned_factor=r.num();a.peak_factor=r.num();a.shield_rate=r.num();a.hull_rate=r.num();a.repair_delay=r.num();
  a.max_owned=r.u(4096);a.min_fleet=r.u(4096);a.dt=r.num();a.turn_seconds=r.num();a.score_interval=r.num();a.score_phase_ticks=r.num();a.cruise_factor=r.num();
  a.command=r.box();a.movement=r.box();a.grid_origin=r.vec();a.grid_spacing=r.num();
  if(version>=3){a.formation_spacing=r.num();a.column_stop=r.num();a.line_stop=r.num();a.jump_departure=r.num();a.jump_arrival=r.num();a.jump_active=r.num();a.jump_spacing=r.num();}else a.jump_departure=a.turn_seconds-10;
  if(version>=4){a.spawn_spacing=r.num();a.spawn_search_depth=r.num();}
  o.scores={r.num(),r.num()};o.peaks={r.num(),r.num()};
  o.profiles=r.list<Profile>(256,[&]{Profile p;p.id=r.id();p.price=r.num();p.hp=r.num();p.shield=r.num();p.speed=r.num();p.radius=r.num();p.uncertain=r.flag();
    p.maneuver={r.optnum(),r.optnum(),r.optnum(),r.optnum(),r.optnum(),r.optnum(),r.optnum(),r.optnum(),r.optnum()};
    p.mounts=r.list<Mount>(128,[&]{Mount m;m.id=r.id();m.fixed=r.flag();m.muzzles=r.u(1024);m.range=r.num();m.dps=r.num();
      m.groups=r.list<std::vector<Vec3>>(256,[&]{return r.list<Vec3>(1024,[&]{return r.vec();});});
      m.origins=r.list<Vec3>(1024,[&]{return r.vec();});m.lookup=r.list<double>(312,[&]{return r.num();});
      if(version>=2)m.pose_origins=r.list<std::vector<Vec3>>(256,[&]{return r.list<Vec3>(1024,[&]{return r.vec();});});return m;});
    if(version>=2)p.hull_boxes=r.list<Bounds>(9,[&]{return r.box();});return p;});
  o.fleets=r.list<Fleet>(512,[&]{Fleet f;f.id=r.id();f.team=r.team(false);f.life=static_cast<Life>(r.u(4));f.locked=r.flag();f.draft=r.flag();f.policy=r.policy();
    f.position=r.vec();f.rotation=r.oquat();f.velocity=r.ovec();f.observed_velocity=r.ovec();f.move=r.ovec();f.defense_point=r.ovec();
    if(r.flag()){Jump j;j.phase=r.id();j.turn=r.u();j.destination=r.ovec();j.origin=r.ovec();j.return_only=r.flag();if(version>=3){j.kind=static_cast<JumpPhase>(r.u(9));j.policy=r.policy();j.previous_policy=r.policy();j.previous_move=r.ovec();j.previous_defense=r.ovec();j.previous_patrol=r.list<Vec3>(32,[&]{return r.vec();});j.previous_patrol_index=r.u(32);}f.jump=j;}
    if(r.flag()){Encounter e;e.policy=r.policy();e.enemy=r.id(true);e.breakthrough_phase=r.id(true);e.line_engaged=r.flag();e.breakthrough_exit=r.ovec();f.encounter=e;}
    f.patrol_index=r.u(1024);f.patrol=r.list<Vec3>(1024,[&]{return r.vec();});
    if(version>=3){f.line_start=r.ovec();f.line_end=r.ovec();}
    f.ships=r.list<Ship>(4096,[&]{Ship s;s.id=r.id();s.profile=r.id();s.position=r.vec();s.rotation=r.oquat();s.velocity=r.ovec();s.hp=r.num();s.shield=r.num();s.active=r.flag();s.charging=r.flag();if(r.flag())s.last_damage=r.num();return s;});return f;});
  o.zones=r.list<Zone>(256,[&]{Zone z;z.id=r.id();auto t=r.u(3);require(t!=0,"invalid zone type");z.type=static_cast<ZoneType>(t);z.affinity=r.team();z.owner=r.team();z.claimant=r.team();z.progress=r.num();z.capture_active=r.flag();z.income_active=r.flag();z.own_occupancy=r.u(4096);z.other_occupancy=r.u(4096);z.box=r.box();z.center=r.vec();return z;});
  o.reserves=r.list<Reserve>(4096,[&]{Reserve v;v.id=r.id();v.profile=r.id();v.fleet=r.id(true);auto s=r.u(2);require(s!=0,"invalid reserve status");v.state=static_cast<ReserveState>(s);return v;});
  o.staged=r.list<Staged>(4096,[&]{Staged v;v.id=r.id();v.profile=r.id();v.fleet=r.id();v.hp=r.num();v.shield=r.num();return v;});
  o.owned_ids=r.list<Id>(4096,[&]{return r.id();});
  o.jump_notices=r.list<JumpNotice>(512,[&]{JumpNotice j;j.fleet=r.id();j.team=r.team(false);j.destination=r.vec();j.policy=r.policy();j.turn=r.u();return j;});
  require(r.at==r.size,"trailing input");validate_observation(o,id_count);return o;
}
void validate_observation(const Observation& o,unsigned id_count) {
  const auto& r=o.rules;
  require(o.time>=0&&r.victory>0&&r.capture_normal>0&&r.capture_enhanced>0&&r.capture_home>0,"invalid capture/clock rules");
  require(r.dt>0&&r.turn_seconds>0&&r.score_interval>0&&r.score_phase_ticks>=0&&r.cruise_factor>0&&r.cruise_factor<=1&&r.grid_spacing>0,"invalid movement/clock rules");
  require(r.min_fleet>0&&r.max_owned>=r.min_fleet&&r.max_owned<=4096,"invalid fleet limits");
  require(r.formation_spacing>0&&r.spawn_spacing>0&&r.spawn_search_depth>=0&&r.column_stop>0&&r.line_stop>0&&r.jump_spacing>0&&r.jump_departure>=0&&r.jump_departure<r.turn_seconds&&r.jump_arrival>=0&&r.jump_active>=r.jump_arrival&&r.jump_active<r.turn_seconds,"invalid tactical rules");
  check_box(r.command);check_box(r.movement);
  require(!o.profiles.empty(),"missing profiles");
  std::unordered_map<Id,const Profile*> prof;std::unordered_map<Id,Team> fleets;
  std::unordered_set<Id> ship_ids,own_ships,other_ships,owned(o.owned_ids.begin(),o.owned_ids.end()),zone_ids,reserve_ids,staged_ids;
  auto valid_id=[&](Id id){return id>0&&id<=id_count;};
  require(owned.size()==o.owned_ids.size()&&owned.size()<=r.max_owned,"invalid owned asset count");
  for(auto id:owned)require(valid_id(id),"invalid owned ID");
  for(const auto& p:o.profiles){require(valid_id(p.id)&&prof.emplace(p.id,&p).second&&p.price>0&&p.hp>0&&p.shield>=0&&p.speed>0&&p.radius>0,"invalid/duplicate profile");
    for(const auto& b:p.hull_boxes)check_box(b);
    std::unordered_set<Id> mounts;for(const auto& m:p.mounts){require(valid_id(m.id)&&mounts.insert(m.id).second&&m.muzzles>0&&m.range>0&&m.dps>=0,"invalid/duplicate mount");require(m.lookup.empty()||m.lookup.size()==312,"bad aim lookup size");for(auto v:m.lookup)require(v>=0&&v<=1+1e-8,"bad aim lookup value");
      require(m.origins.empty()||m.origins.size()==m.muzzles,"bad neutral origins count");
      for(const auto& g:m.groups){require(g.size()==m.muzzles,"bad direction group count");for(auto d:g)require(std::hypot(d.x,d.y,d.z)>1e-8,"zero aim direction");}
      require(m.pose_origins.empty()||m.pose_origins.size()==m.groups.size(),"bad pose origin groups");for(const auto& g:m.pose_origins)require(g.size()==m.muzzles,"bad pose origin count");}}
  for(const auto& f:o.fleets){require(valid_id(f.id)&&f.team!=Team::None&&fleets.emplace(f.id,f.team).second,"invalid/duplicate fleet");
    if(f.team==Team::Enemy)require(f.life!=Life::Unknown,"missing own fleet lifecycle");
    for(const auto& s:f.ships){require(valid_id(s.id)&&ship_ids.insert(s.id).second&&prof.count(s.profile)&&s.hp>=0&&s.shield>=0,"invalid/duplicate ship");
      if(f.team==Team::Enemy){own_ships.insert(s.id);require(owned.count(s.id),"own ship absent from asset ledger");}else{other_ships.insert(s.id);require(!owned.count(s.id),"opponent ship in own asset ledger");}}}
  require(other_ships.size()<=r.max_owned,"observed opponent exceeds capacity");
  for(const auto& v:o.reserves){require(valid_id(v.id)&&reserve_ids.insert(v.id).second&&owned.count(v.id)&&prof.count(v.profile),"invalid reserve");if(v.state==ReserveState::Assigned)require(v.fleet!=0,"assigned reserve without target");if(v.fleet&&fleets.count(v.fleet))require(fleets.at(v.fleet)==Team::Enemy,"reserve assigned to opponent");}
  for(const auto& v:o.staged){require(valid_id(v.id)&&staged_ids.insert(v.id).second&&owned.count(v.id)&&prof.count(v.profile)&&v.hp>=0&&v.shield>=0,"invalid staged asset");if(fleets.count(v.fleet))require(fleets.at(v.fleet)==Team::Enemy,"staged in opponent fleet");}
  for(auto id:owned)require(own_ships.count(id)||reserve_ids.count(id)||staged_ids.count(id),"unrepresented owned asset");
  for(const auto& z:o.zones){require(valid_id(z.id)&&zone_ids.insert(z.id).second&&z.progress>=0&&z.progress<=1,"invalid/duplicate zone");check_box(z.box);if(z.type==ZoneType::Home||z.type==ZoneType::Enhanced)require(z.affinity!=Team::None,"missing zone affinity");}
  for(auto s:o.scores)require(s>=0&&std::isfinite(s),"invalid cash");
}
} // namespace fd
