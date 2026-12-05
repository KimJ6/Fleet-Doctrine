#include "fd/combat.hpp"
#include <algorithm>
#include <cmath>
#include <numeric>
#include <stdexcept>
#include <unordered_set>
namespace fd {
using namespace geom;
namespace {
void check(bool b,const char* msg){if(!b)throw std::invalid_argument(msg);}
bool finite(Vec3 p){return std::isfinite(p.x)&&std::isfinite(p.y)&&std::isfinite(p.z);}
struct WorkExhausted{};
struct Pose { Vec3 position; std::optional<Quat> rotation; bool present{},charging{}; };
Pose pose_at(const CombatActor& a,double t){auto it=std::upper_bound(a.legs.begin(),a.legs.end(),t,[](double time,const MotionLeg& l){return time<l.start;});if(it==a.legs.begin())return {};const auto& l=*--it;if(t>=l.end)return {};double u=std::clamp((t-l.start)/(l.end-l.start),0.,1.);std::optional<Quat> q;if(l.rotation_from&&l.rotation_to)q=interpolate(*l.rotation_from,*l.rotation_to,u);return {add(l.from,mul(sub(l.to,l.from),u)),q,l.present,l.charging};}
double max_range(const Profile& p){double r=0;for(auto& m:p.mounts)r=std::max(r,m.range);return r;}
double broad_radius(const Profile& p){double r=p.radius;for(auto& b:p.hull_boxes)r=std::max(r,length({std::max(std::abs(b.min.x),std::abs(b.max.x)),std::max(std::abs(b.min.y),std::abs(b.max.y)),std::max(std::abs(b.min.z),std::abs(b.max.z))}));return r;}
double offset_radius(const Profile& p){double r=0;for(auto& m:p.mounts){for(auto v:m.origins)r=std::max(r,length(v));for(auto& g:m.pose_origins)for(auto v:g)r=std::max(r,length(v));}return r;}
void validate_input(const EngagementInput& in,const std::unordered_map<Id,std::size_t>& ids,const std::vector<Profile>& profiles){check(std::isfinite(in.horizon)&&in.horizon>0&&in.horizon<=600,"invalid combat horizon");check(in.actors.size()<=128,"too many combat actors");std::unordered_set<Id> unique;
  for(auto& a:in.actors){check(a.id&&a.fleet&&unique.insert(a.id).second&&ids.count(a.profile)&&(a.team==Team::Enemy||a.team==Team::Ally),"invalid/duplicate actor");auto& p=profiles[ids.at(a.profile)];check(std::isfinite(a.hp)&&std::isfinite(a.shield)&&a.hp>=0&&a.hp<=p.hp+1e-6&&a.shield>=0&&a.shield<=p.shield+1e-6,"invalid actor health");check(a.legs.size()<=512,"too many motion legs");double end=0;for(auto& l:a.legs){check(std::isfinite(l.start)&&std::isfinite(l.end)&&l.start>=end&&l.end>l.start&&l.end<=in.horizon&&finite(l.from)&&finite(l.to),"invalid/overlapping motion leg");if(l.rotation_from)normalized(*l.rotation_from);if(l.rotation_to)normalized(*l.rotation_to);end=l.end;}}
}
// Clip a linear motion leg to the exact axis-aligned zone occupancy interval.
std::optional<ContactWindow> zone_window(const MotionLeg& l,const Bounds& b){
  if(!l.present)return std::nullopt;double lo=0,hi=1;
  double a[3]={l.from.x,l.from.y,l.from.z},v[3]={l.to.x-l.from.x,l.to.y-l.from.y,l.to.z-l.from.z},mn[3]={b.min.x,b.min.y,b.min.z},mx[3]={b.max.x,b.max.y,b.max.z};
  for(int k=0;k<3;k++){if(std::abs(v[k])<1e-12){if(a[k]<mn[k]||a[k]>mx[k])return std::nullopt;}else{double p=(mn[k]-a[k])/v[k],q=(mx[k]-a[k])/v[k];if(p>q)std::swap(p,q);lo=std::max(lo,p);hi=std::min(hi,q);if(hi<=lo)return std::nullopt;}}
  return ContactWindow{l.start+(l.end-l.start)*lo,l.start+(l.end-l.start)*hi};
}
bool in_zone(Vec3 p,const Bounds& b){return p.x>=b.min.x&&p.x<=b.max.x&&p.y>=b.min.y&&p.y<=b.max.y&&p.z>=b.min.z&&p.z<=b.max.z;}
double capture_seconds(const Zone& z,Team team,const Rules& r){return z.type==ZoneType::Home?r.capture_home:z.type==ZoneType::Enhanced&&team!=z.affinity?r.capture_enhanced:r.capture_normal;}
struct Info {const Profile* p;const DirectionalFirepowerProfile* t;double range,offset,radius;};
}
std::vector<ContactWindow> potential_contact_windows(const CombatActor& a,const Profile& p,const CombatActor& b,const Profile& q){
  const double reach=std::max(max_range(p)+offset_radius(p)+broad_radius(q),max_range(q)+offset_radius(q)+broad_radius(p));
  std::vector<ContactWindow> windows;
  std::size_t i=0,j=0;
  // Legs are sorted and non-overlapping (validate_input on the request boundary).
  while(i<a.legs.size()&&j<b.legs.size()){
    const auto& x=a.legs[i];const auto& y=b.legs[j];
    const double lo=std::max(x.start,y.start),hi=std::min(x.end,y.end);
    if(x.present&&y.present&&hi>lo){
      auto vx=mul(sub(x.to,x.from),1/(x.end-x.start));
      auto vy=mul(sub(y.to,y.from),1/(y.end-y.start));
      auto relative=sub(add(x.from,mul(vx,lo-x.start)),add(y.from,mul(vy,lo-y.start)));
      auto velocity=sub(vx,vy);
      // Solve |relative + velocity*t|^2 <= reach^2 over the overlap.
      double A=dot(velocity,velocity),B=dot(relative,velocity),C=dot(relative,relative)-reach*reach;
      double start=0,end=hi-lo;
      bool hit=false;
      if(A<1e-16)hit=C<=0;
      else {double disc=B*B-A*C;if(disc>=0){double d=std::sqrt(disc);start=std::max(0.,(-B-d)/A);end=std::min(end,(-B+d)/A);hit=end>start;}}
      if(hit){ContactWindow w{lo+start,lo+end};if(!windows.empty()&&w.start<=windows.back().end+1e-9)windows.back().end=std::max(windows.back().end,w.end);else windows.push_back(w);}
    }
    if(x.end<=y.end)++i;
    if(y.end<=x.end)++j;
  }
  return windows;
}
EngagementInput stationary_engagement(const Observation& o,double h){EngagementInput in;in.horizon=h;for(auto& f:o.fleets)for(auto& s:f.ships)if(s.active&&s.hp>0)in.actors.push_back({s.id,f.id,s.profile,f.team,s.hp,s.shield,{{0,h,s.position,s.position,s.rotation,s.rotation,true,s.charging}},s.last_damage});return in;}
std::vector<std::vector<Id>> engagement_components(const EngagementInput& in,const std::vector<Profile>& profiles){std::unordered_map<Id,std::size_t> ids;for(std::size_t i=0;i<profiles.size();++i)check(ids.emplace(profiles[i].id,i).second,"duplicate profile");validate_input(in,ids,profiles);unsigned n=in.actors.size();std::vector<double> ranges(n),offsets(n),radii(n);for(unsigned i=0;i<n;i++){auto& p=profiles[ids.at(in.actors[i].profile)];ranges[i]=max_range(p);offsets[i]=offset_radius(p);radii[i]=broad_radius(p);}
  std::vector<unsigned> parents(n);std::iota(parents.begin(),parents.end(),0);auto root=[&](unsigned a){while(a!=parents[a])a=parents[a];return a;};
  for(unsigned i=0;i<n;i++)for(unsigned j=i+1;j<n;j++){auto& a=in.actors[i];auto& b=in.actors[j];double reach=std::max(ranges[i]+offsets[i]+radii[j],ranges[j]+offsets[j]+radii[i]);bool connected=false;
    std::size_t xi=0,yi=0;while(xi<a.legs.size()&&yi<b.legs.size()) {const auto& x=a.legs[xi];const auto& y=b.legs[yi];double lo=std::max(x.start,y.start),hi=std::min(x.end,y.end);if(x.present&&y.present&&lo<hi){auto vx=mul(sub(x.to,x.from),1/(x.end-x.start));auto vy=mul(sub(y.to,y.from),1/(y.end-y.start));auto relative=sub(add(x.from,mul(vx,lo-x.start)),add(y.from,mul(vy,lo-y.start)));auto velocity=sub(vx,vy);double vv=dot(velocity,velocity);double t=vv>0?std::clamp(-dot(relative,velocity)/vv,0.,hi-lo):0.;double safe_reach=reach+1e-8*std::max(1.,reach);if(dot(add(relative,mul(velocity,t)),add(relative,mul(velocity,t)))<=safe_reach*safe_reach){connected=true;break;}}if(x.end<=y.end)++xi;if(y.end<=x.end)++yi;}
    if(connected)parents[root(j)]=root(i);
  }std::vector<std::vector<Id>> out;std::unordered_map<unsigned,unsigned> by_root;for(unsigned i=0;i<n;i++){unsigned r=root(i);auto [it,inserted]=by_root.emplace(r,out.size());if(inserted)out.emplace_back();out[it->second].push_back(in.actors[i].id);}return out;
}
CombatEvaluator::CombatEvaluator(const std::vector<Profile>& p):profiles_(p){for(std::size_t i=0;i<p.size();++i){const auto& v=p[i];check(v.id&&index_.emplace(v.id,i).second&&v.hp>0&&v.radius>0,"invalid combat profile");for(auto& m:v.mounts){check(m.muzzles>0&&m.range>0&&m.dps>=0,"invalid mount");check(m.origins.empty()||m.origins.size()==m.muzzles,"invalid origins");for(auto& g:m.groups)check(g.size()==m.muzzles,"invalid direction group");check(m.pose_origins.empty()||m.pose_origins.size()==m.groups.size(),"invalid pose origins");for(auto& g:m.pose_origins)check(g.size()==m.muzzles,"invalid pose origin group");}tables_.push_back(build_directional_profile(v));}}
CombatResult CombatEvaluator::evaluate(const EngagementInput& in,Scenario scenario,CombatOptions opt) const {
  validate_input(in,index_,profiles_);check(std::isfinite(opt.max_step)&&opt.max_step>=.05&&opt.max_step<=10&&opt.target_limit>0&&opt.target_limit<=128&&opt.max_work>0,"invalid combat options");
  const std::size_t n=in.actors.size();CombatResult out;out.uncertain=true; // sampled, prescribed-motion model; not exact engine replay
  std::vector<Info> info;std::vector<double> boundaries{0,in.horizon};for(auto& a:in.actors){auto i=index_.at(a.profile);auto& p=profiles_[i];info.push_back({&p,&tables_[i],max_range(p),offset_radius(p),broad_radius(p)});out.ships.push_back({a.id,a.fleet,a.team,a.hp,a.shield,0,a.hp>0?inf:0});for(auto& l:a.legs){boundaries.push_back(l.start);boundaries.push_back(l.end);}}
  // Occupancy changes are independent from the fire refresh schedule.
  if(in.settlement){const auto& s=*in.settlement;const auto& r=s.rules;check(s.zones.size()<=256&&r.capture_normal>0&&r.capture_enhanced>0&&r.capture_home>0&&r.repair_delay>=0&&r.shield_rate>=0&&r.hull_rate>=0,"invalid settlement rules");out.final_zones=s.zones;for(auto& a:in.actors)for(auto& l:a.legs)for(auto& z:s.zones)if(auto w=zone_window(l,z.box)){boundaries.push_back(w->start);boundaries.push_back(w->end);}}
  std::sort(boundaries.begin(),boundaries.end());boundaries.erase(std::unique(boundaries.begin(),boundaries.end()),boundaries.end());
  std::vector<Pose> poses(n),previous_poses(n);std::vector<unsigned> previous_active;bool rates_valid=false;std::vector<double> incoming(n),outgoing(n);std::vector<unsigned> active;std::vector<std::pair<double,unsigned>> targets;std::vector<double> pair_distance(n*n);double t=0;std::size_t boundary=1;
  std::vector<double> recent(n,-inf),shield_regen(n),hull_regen(n);std::vector<int> selected_zone(n,-1);std::vector<std::vector<unsigned>> occupants(out.final_zones.size());std::vector<bool> own_contrib(out.final_zones.size()),other_contrib(out.final_zones.size());
  if(in.settlement)for(std::size_t i=0;i<n;i++)recent[i]=in.actors[i].last_damage.value_or(in.settlement->start_time)-in.settlement->start_time;
  auto zone_event=[&](double time,const Zone& z){out.zone_events.push_back({time,z.id,z.owner,z.claimant,z.progress,z.own_occupancy,z.other_occupancy,z.income_active,z.capture_active});};
  auto charge=[&](std::uint64_t v=1){if(v>opt.max_work-out.stats.work)throw WorkExhausted{};out.stats.work+=v;};
  try{while(t<in.horizon-1e-9){charge(n+1);++out.stats.steps;while(boundary<boundaries.size()&&boundaries[boundary]<=t+1e-9)++boundary;double dt=std::min(opt.max_step,in.horizon-t);if(boundary<boundaries.size())dt=std::min(dt,boundaries[boundary]-t);
    active.clear();for(unsigned i=0;i<n;i++){poses[i]=pose_at(in.actors[i],t);if(out.ships[i].hp>0&&poses[i].present)active.push_back(i);}
    bool own=false,other=false;for(auto i:active){own|=in.actors[i].team==Team::Enemy;other|=in.actors[i].team==Team::Ally;}
    if(own&&other){bool any_contact=false;double entry=dt;for(auto i:active){if(any_contact)break;for(auto j:active){if(j<=i||in.actors[i].team==in.actors[j].team)continue;charge();double reach=std::max(info[i].range+info[i].offset+info[j].radius,info[j].range+info[j].offset+info[i].radius);auto p=sub(poses[i].position,poses[j].position);double c=dot(p,p)-reach*reach;if(c<=1e-7){any_contact=true;break;}auto end_i=pose_at(in.actors[i],std::nextafter(t+dt,t)),end_j=pose_at(in.actors[j],std::nextafter(t+dt,t));if(!end_i.present||!end_j.present)continue;auto v=mul(sub(sub(end_i.position,end_j.position),p),1/dt);double a=dot(v,v),b=dot(p,v),disc=b*b-a*c;if(a>1e-12&&b<0&&disc>0){double e=(-b-std::sqrt(disc))/a;if(e>1e-6&&e<entry)entry=e;}}}if(!any_contact)dt=std::min(dt,entry);}

    // Cannot stop just because one side is currently absent: support may arrive.
    if(!own||!other){rates_valid=false;std::fill(incoming.begin(),incoming.end(),0);std::fill(outgoing.begin(),outgoing.end(),0);}else {
    auto same_pose=[](const Pose& a,const Pose& b){if(a.present!=b.present||a.charging!=b.charging||a.position.x!=b.position.x||a.position.y!=b.position.y||a.position.z!=b.position.z||a.rotation.has_value()!=b.rotation.has_value())return false;if(!a.rotation)return true;auto q=*a.rotation,p=*b.rotation;return q.x==p.x&&q.y==p.y&&q.z==p.z&&q.w==p.w;};
    bool reuse=rates_valid&&active==previous_active; if(reuse)for(auto i:active)if(!same_pose(poses[i],previous_poses[i])){reuse=false;break;}
    if(reuse)++out.stats.rate_cache_hits;else {
    rates_valid=true;previous_active=active;previous_poses=poses;
    std::fill(incoming.begin(),incoming.end(),0);std::fill(outgoing.begin(),outgoing.end(),0);
    for(auto i:active)for(auto j:active)if(j>i){charge();++out.stats.candidate_pairs;pair_distance[i*n+j]=pair_distance[j*n+i]=length(sub(poses[i].position,poses[j].position));}
    for(auto i:active){if(poses[i].charging)continue;const auto& a=in.actors[i];const auto& shooter=info[i];targets.clear();
      for(auto j:active){charge();if(a.team!=in.actors[j].team&&pair_distance[i*n+j]<=shooter.range+shooter.offset)targets.emplace_back(pair_distance[i*n+j],j);}
      // Stable nearest-target order; not an externally controllable gun command.
      auto cmp=[&](auto x,auto y){return x.first!=y.first?x.first<y.first:in.actors[x.second].id<in.actors[y.second].id;};std::sort(targets.begin(),targets.end(),cmp);
      if(targets.size()>opt.target_limit){out.stats.target_truncated=true;targets.resize(opt.target_limit);}
      for(unsigned k=0;k<shooter.p->mounts.size();++k){auto& m=shooter.p->mounts[k];for(auto [dist,j]:targets){charge();if(dist>m.range+shooter.offset)continue;
          ++out.stats.aim_queries;charge(1+3*m.muzzles);auto aim=aim_mount(*shooter.p,m,shooter.t->mounts[k],poses[i].position,poses[i].rotation,poses[j].position,a.team,scenario);if(aim.rays.empty())continue;
          bool fired=false;for(auto ray:aim.rays){unsigned hit=static_cast<unsigned>(n);double closest=1.;auto end=poses[j].position;auto ray_delta=sub(end,ray.origin);double ray_len2=dot(ray_delta,ray_delta);if(ray_len2<1e-12)continue;
            // First physical contact along the approximate aim ray. Charge
            // blockers even when broad phase misses. Same-team contact vetoes.
            for(auto b:active){if(b==i)continue;charge();++out.stats.ray_tests;auto rel=sub(poses[b].position,ray.origin);double u=std::clamp(dot(rel,ray_delta)/ray_len2,0.,1.);auto gap=sub(rel,mul(ray_delta,u));if(dot(gap,gap)>info[b].radius*info[b].radius)continue;
              auto contact=hull_contact(*info[b].p,poses[b].position,poses[b].rotation,ray.origin,end);if(contact&&(hit==n||*contact<closest-1e-10||(std::abs(*contact-closest)<=1e-10&&((in.actors[b].team==a.team&&in.actors[hit].team!=a.team)||(in.actors[b].team==in.actors[hit].team&&in.actors[b].id<in.actors[hit].id))))){closest=*contact;hit=b;}}
            if(hit==n||in.actors[hit].team==a.team)continue;
            double utilization=scenario==Scenario::Base?.65:(a.team==Team::Enemy?.45:.85);incoming[hit]+=ray.dps*utilization;outgoing[i]+=ray.dps*utilization;fired=true;
          }if(fired)break; // One common target per mount; no repeated fire at several targets.
        }}
    }
    } // cached rate computation
    } // both sides present
    // Settlement consumes the same surviving actors as combat. Exact linear
    // zone crossing boundaries keep occupancy constant over this interval.
    std::fill(shield_regen.begin(),shield_regen.end(),0);std::fill(hull_regen.begin(),hull_regen.end(),0);
    if(in.settlement){const auto& r=in.settlement->rules;
      for(std::size_t z=0;z<out.final_zones.size();++z){auto& zone=out.final_zones[z];occupants[z].clear();own_contrib[z]=other_contrib[z]=false;unsigned own_count=0,other_count=0;for(auto i:active){charge();auto mid=pose_at(in.actors[i],t+dt*.5);if(!in_zone(mid.position,zone.box))continue;occupants[z].push_back(i);if(in.actors[i].team==Team::Enemy){++own_count;own_contrib[z]=own_contrib[z]||!poses[i].charging;}else{++other_count;other_contrib[z]=other_contrib[z]||!poses[i].charging;}}
        bool changed=t==0||own_count!=zone.own_occupancy||other_count!=zone.other_occupancy;zone.own_occupancy=own_count;zone.other_occupancy=other_count;
        Team alone=own_count&&!other_count?Team::Enemy:other_count&&!own_count?Team::Ally:Team::None;
        bool capture=alone!=Team::None&&alone!=zone.owner&&(alone==Team::Enemy?own_contrib[z]:other_contrib[z]);
        bool income=zone.owner!=Team::None&&!(zone.owner==Team::Enemy?other_count:own_count);
        changed|=capture!=zone.capture_active||income!=zone.income_active;zone.capture_active=capture;zone.income_active=income;
        if(capture&&zone.claimant!=alone){zone.claimant=alone;zone.progress=0;changed=true;}
        if(capture)dt=std::min(dt,std::max(1e-9,(1-zone.progress)*capture_seconds(zone,alone,r)));
        else if(!(own_count&&other_count)&&zone.progress>0)dt=std::min(dt,std::max(1e-9,zone.progress*capture_seconds(zone,zone.claimant,r)));
        if(changed)zone_event(t,zone);
      }
      // First own zone in authoritative zone order; charging never repairs.
      std::fill(selected_zone.begin(),selected_zone.end(),-1);
      for(std::size_t z=0;z<out.final_zones.size();++z){auto& zone=out.final_zones[z];for(auto i:occupants[z])if(selected_zone[i]<0&&!poses[i].charging&&zone.owner==in.actors[i].team)selected_zone[i]=static_cast<int>(z);}
      for(auto i:active)if(selected_zone[i]>=0){const auto& zone=out.final_zones[selected_zone[i]];auto team=in.actors[i].team;bool enemy_present=team==Team::Enemy?zone.other_occupancy>0:zone.own_occupancy>0;bool recent_hit=t<recent[i]+r.repair_delay-1e-9;bool combat=enemy_present||recent_hit||incoming[i]>0;
        if(recent_hit&&!enemy_present&&incoming[i]<=0)dt=std::min(dt,recent[i]+r.repair_delay-t);
        bool home=zone.type==ZoneType::Home&&zone.affinity==team,enhanced=zone.type==ZoneType::Enhanced&&zone.affinity==team;double factor=home?r.home_shield_multiplier:enhanced?r.enhanced_shield_multiplier:1;double efficiency=combat?(home?r.home_combat_efficiency:enhanced?r.enhanced_combat_efficiency:0):1;
        shield_regen[i]=info[i].p->shield>0?r.shield_rate*factor*efficiency:0;hull_regen[i]=home&&!combat?r.hull_rate:0;
      }
    }
    // Split at earliest destruction; repair in combat uses continuous net
    // shield rate, an approximation of the authoritative damage/repair ticks.
    for(auto i:active)if(incoming[i]>0){double effective=out.ships[i].hp+(poses[i].charging?0:out.ships[i].shield);double net=incoming[i]-(poses[i].charging?0:shield_regen[i]);if(net>0)dt=std::min(dt,effective/net);}
    check(dt>0&&std::isfinite(dt),"combat failed to advance");
    for(auto i:active){auto& s=out.ships[i];double d=incoming[i]*dt,shield_before=s.shield;double added=0;if(poses[i].charging){s.hp=std::max(0.,s.hp-d);}else{double capacity=s.shield+shield_regen[i]*dt;double absorbed=std::min(capacity,d);s.shield=std::clamp(capacity-d,0.,info[i].p->shield);s.hp=std::max(0.,s.hp-(d-absorbed));added=std::max(0.,s.shield-shield_before+absorbed);s.shield_repaired+=added;if(s.hp>0){double h=std::min(info[i].p->hp-s.hp,hull_regen[i]*dt);s.hp+=h;s.hp_repaired+=h;}}
      if(d>0)recent[i]=t+dt;s.damage_given+=outgoing[i]*dt;if(s.hp<1e-8&&incoming[i]>0){s.hp=0;s.death_time=t+dt;++out.stats.deaths;}}
    if(in.settlement){const auto& r=in.settlement->rules;for(auto& z:out.final_zones){bool changed=false;if(z.capture_active){z.progress=std::min(1.,z.progress+dt/capture_seconds(z,z.claimant,r));if(z.progress>=1-1e-9){z.owner=z.claimant;z.claimant=Team::None;z.progress=0;z.capture_active=false;z.income_active=!(z.owner==Team::Enemy?z.other_occupancy:z.own_occupancy);changed=true;}}else if(!(z.own_occupancy&&z.other_occupancy)&&z.progress>0){z.progress=std::max(0.,z.progress-dt/capture_seconds(z,z.claimant,r));if(z.progress<=1e-9){z.progress=0;z.claimant=Team::None;changed=true;}}if(changed)zone_event(t+dt,z);}}
    t=std::min(in.horizon,t+dt);out.end_time=t;
  }out.complete=true;out.end_time=in.horizon;if(in.settlement)for(auto& z:out.final_zones){z.own_occupancy=z.other_occupancy=0;bool own_c=false,other_c=false;for(std::size_t i=0;i<n;i++)if(out.ships[i].hp>0){auto p=pose_at(in.actors[i],std::nextafter(in.horizon,0.));if(p.present&&in_zone(p.position,z.box)){if(in.actors[i].team==Team::Enemy){++z.own_occupancy;own_c|=!p.charging;}else{++z.other_occupancy;other_c|=!p.charging;}}}z.income_active=z.owner!=Team::None&&!(z.owner==Team::Enemy?z.other_occupancy:z.own_occupancy);z.capture_active=(z.own_occupancy&&!z.other_occupancy&&own_c&&z.owner!=Team::Enemy)||(z.other_occupancy&&!z.own_occupancy&&other_c&&z.owner!=Team::Ally);zone_event(in.horizon,z);}}catch(const WorkExhausted&){out.complete=false;}
  return out;
}
CombatPair CombatEvaluator::evaluate_pair(const EngagementInput& in,CombatOptions opt) const {return {evaluate(in,Scenario::Base,opt),evaluate(in,Scenario::Risk,opt)};}
} // namespace fd
