#include "fd/tactical_probe.hpp"
namespace fd {
std::vector<double> tactical_probe(const Observation& o,TacticalOptions t,CombatOptions c){
  auto f=forecast_tactics(o,{}, {},t);CombatEvaluator evaluator(o.profiles);auto pair=evaluator.evaluate_pair(f.engagement,c);
  std::vector<double> out;auto push=[&](auto... a){(out.push_back(static_cast<double>(a)),...);};
  push(f.engagement.actors.size(),f.events.size(),f.collision_holds,f.unresolved_jumps,f.unjoined,f.work);
  for(auto& a:f.engagement.actors){push(a.id,a.legs.size());if(a.legs.empty())push(0,0,0,0,0,0,0,0);else {auto& b=a.legs.front();auto& e=a.legs.back();push(b.start,b.from.x,b.from.y,b.from.z,e.end,e.to.x,e.to.y,e.to.z);}}
  for(auto e:f.events)push(e.time,e.fleet,e.asset,static_cast<unsigned>(e.kind));
  for(auto* r:{&pair.base,&pair.risk}){push(r->complete,r->uncertain,r->end_time,r->stats.work,r->stats.steps,r->stats.aim_queries,r->stats.ray_tests,r->stats.candidate_pairs,r->stats.deaths,r->stats.rate_cache_hits,r->stats.target_truncated,r->zone_events.size());for(auto& s:r->ships)push(s.id,s.hp,s.shield,s.damage_given,s.death_time,s.hp_repaired,s.shield_repaired);for(auto& z:r->zone_events)push(z.time,z.zone,static_cast<unsigned>(z.owner),static_cast<unsigned>(z.claimant),z.progress,z.own_present,z.other_present,z.income_active,z.capture_active);}
  return out;
}
}
