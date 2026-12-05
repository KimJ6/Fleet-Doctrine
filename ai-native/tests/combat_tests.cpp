#include "fd/combat.hpp"
#include <algorithm>
#include <chrono>
#include <iostream>
#include <cmath>
#include <stdexcept>
using namespace fd;
#define CHECK(x) do{if(!(x))throw std::runtime_error("check failed: " #x);}while(false)
Profile profile(Id id, Vec3 direction, double dps=10){Profile p;p.id=id;p.price=30;p.hp=100;p.shield=0;p.speed=5;p.radius=.5;p.hull_boxes={{{-.3,-.3,-.3},{.3,.3,.3}}};Mount m;m.id=1;m.fixed=true;m.muzzles=1;m.range=40;m.dps=dps;m.groups={{direction}};m.origins={geom::mul(direction,.5)};p.mounts={m};return p;}
CombatActor actor(Id id,Team team,Id type,Vec3 p,double start=0,double end=30){return {id,id,type,team,100,0,{{start,end,p,p,Quat{},Quat{},true,false}}};}
const CombatShipResult& ship(const CombatResult& r,Id id){return *std::find_if(r.ships.begin(),r.ships.end(),[&](auto& s){return s.id==id;});}
int main(){try{
  auto f=profile(1,{0,0,1}),b=profile(2,{0,0,-1}),down=profile(3,{0,-1,0});
  auto ft=build_directional_profile(f);CHECK(ft.dps.size()==ft.distances.size()*312);auto get=[&](Vec3 dir){return aim_mount(f,f.mounts[0],ft.mounts[0],{},Quat{},dir,Team::Enemy,Scenario::Base).dps;};CHECK(get({0,0,20})==10);CHECK(get({0,20,0})==0);CHECK(get({0,0,50})==0);
  CHECK(aim_mount(f,f.mounts[0],ft.mounts[0],{},Quat{0,1,0,0},{0,0,-20},Team::Enemy,Scenario::Base).dps==10);
  CHECK(geom::segment_box({0,0,-2},{0,0,2},f.hull_boxes[0]).has_value());CHECK(!geom::segment_box({1,0,-2},{1,0,2},f.hull_boxes[0]));
  CombatEvaluator ev({f,b,down});EngagementInput duel{30,{actor(10,Team::Enemy,1,{0,0,0}),actor(11,Team::Ally,2,{0,0,20})}};auto r=ev.evaluate(duel,Scenario::Base);CHECK(r.complete&&r.stats.deaths==2);CHECK(std::abs(ship(r,10).death_time-ship(r,11).death_time)<1e-8);CHECK(std::abs(ship(r,10).death_time-100/6.5)<1e-8);
  std::reverse(duel.actors.begin(),duel.actors.end());auto rev=ev.evaluate(duel,Scenario::Base);CHECK(std::abs(ship(rev,10).death_time-ship(r,10).death_time)<1e-8);
  EngagementInput above{30,{actor(20,Team::Enemy,3,{0,20,0}),actor(21,Team::Ally,1,{0,0,0})}};auto ar=ev.evaluate(above,Scenario::Base);CHECK(ship(ar,20).hp==100&&ship(ar,21).hp==0);
  auto blocked=duel;blocked.actors.push_back(actor(12,Team::Enemy,2,{0,0,10}));auto br=ev.evaluate(blocked,Scenario::Base,{1,6,25000000});CHECK(br.complete&&ship(br,10).damage_given<ship(r,10).damage_given);
  // Late support: do not resurrect earlier casualties or credit future arrivals early.
  auto late=duel;late.actors.push_back(actor(13,Team::Enemy,1,{0,0,0},20));auto lr=ev.evaluate(late,Scenario::Base);CHECK(lr.complete&&ship(lr,10).hp==0&&ship(lr,13).hp==100);
  // Sequential enemy waves share the same surviving own asset state.
  EngagementInput waves{30,{actor(30,Team::Enemy,1,{0,0,0}),actor(31,Team::Ally,2,{0,0,20},0,5),actor(32,Team::Ally,2,{0,0,20},10,30)}};auto wr=ev.evaluate(waves,Scenario::Base);CHECK(wr.complete&&ship(wr,30).hp==0&&ship(wr,31).hp<100&&ship(wr,32).hp>0);CHECK(engagement_components(waves,{f,b}).size()==1);
  // Swept encounter window detects a moving pass between endpoint samples.
  auto runner=actor(70,Team::Enemy,1,{-100,0,0},0,20);runner.legs[0].to={100,0,0};auto guard=actor(71,Team::Ally,2,{0,0,0},0,20);auto windows=potential_contact_windows(runner,f,guard,b);CHECK(windows.size()==1&&windows[0].start>0&&windows[0].start<10&&windows[0].end>10&&windows[0].end<20);
  // Swept paths may overlap spatially at different times without contact.
  // A simultaneous crossing and tangency must remain in the same component.
  auto parallel=actor(72,Team::Ally,2,{-30,0,0},0,20);parallel.legs[0].to={170,0,0};
  CHECK(engagement_components({20,{runner,parallel}},{f,b}).size()==2);
  CHECK(engagement_components({20,{runner,guard}},{f,b}).size()==1);
  auto tangent=actor(73,Team::Ally,2,{0,41,0},0,20);
  CHECK(engagement_components({20,{runner,tangent}},{f,b}).size()==1);
  auto invalid=waves;invalid.actors.push_back(invalid.actors[0]);bool rejected=false;try{ev.evaluate(invalid,Scenario::Base);}catch(const std::invalid_argument&){rejected=true;}CHECK(rejected);
  auto limited=ev.evaluate_pair(waves,{1,6,1});CHECK(!limited.complete());
  // Charging target is physically present, cannot fire, shield is bypassed.
  auto shielded=f;shielded.shield=100;CombatEvaluator chargeEv({shielded,b});EngagementInput charging{10,{actor(40,Team::Enemy,1,{0,0,0},0,10),actor(41,Team::Ally,2,{0,0,20},0,10)}};charging.actors[0].shield=100;charging.actors[0].legs[0].charging=true;auto cr=chargeEv.evaluate(charging,Scenario::Base);CHECK(ship(cr,40).shield==100&&ship(cr,40).hp<100&&ship(cr,41).hp==100);
  // Individual muzzle range differs even within the same mount.
  auto multi=f;multi.mounts[0].muzzles=2;multi.mounts[0].groups={{{0,0,1},{0,0,1}}};multi.mounts[0].origins={{0,0,.5},{0,0,-.5}};multi.mounts[0].dps=20;multi.hull_boxes.clear();auto mt=build_directional_profile(multi);CHECK(aim_mount(multi,multi.mounts[0],mt.mounts[0],{},Quat{},{0,0,40},Team::Enemy,Scenario::Base).dps==10);
  // Synthetic dense, mixed-direction multi-mount case, not actual assets.
  auto heavy=f;heavy.hp=950;heavy.shield=450;heavy.mounts.clear();for(unsigned k=0;k<10;k++){auto m=f.mounts[0];m.id=k+1;m.fixed=false;m.dps=8;m.muzzles=2;m.origins={{-.4,0,0},{.4,0,0}};m.groups.clear();for(unsigned g=0;g<24;g++){auto d=bin_direction(6*24+g);m.groups.push_back({d,d});}heavy.mounts.push_back(m);}auto started=std::chrono::steady_clock::now();CombatEvaluator bench({heavy});std::cout<<"profile preparation ms="<<std::chrono::duration<double,std::milli>(std::chrono::steady_clock::now()-started).count()<<'\n';
  for(unsigned count:{16,64,128}){EngagementInput field;field.horizon=60;for(unsigned i=0;i<count;i++){unsigned j=i%(count/2);auto a=actor(i+100,i<count/2?Team::Enemy:Team::Ally,1,{double(j%8)*2.5,double(j/8)*2.5,i<count/2?-12.:12.},0,60);a.hp=950;a.shield=450;field.actors.push_back(a);}auto start=std::chrono::steady_clock::now();auto pair=bench.evaluate_pair(field);auto ms=std::chrono::duration<double,std::milli>(std::chrono::steady_clock::now()-start).count();CHECK(pair.complete()&&pair.base.stats.aim_queries>0&&pair.base.stats.ray_tests>0&&std::any_of(pair.base.ships.begin(),pair.base.ships.end(),[](auto& s){return s.damage_given>0;}));std::cout<<count<<" ships pair ms="<<ms<<" work="<<pair.base.stats.work+pair.risk.stats.work<<" steps="<<pair.base.stats.steps+pair.risk.stats.steps<<" reused="<<pair.base.stats.rate_cache_hits+pair.risk.stats.rate_cache_hits<<"\n";
    for(auto& a:field.actors){auto& l=a.legs[0];l.to.x+=a.team==Team::Enemy?8:-8;l.to.y+=a.team==Team::Enemy?4:-4;}start=std::chrono::steady_clock::now();auto moving=bench.evaluate_pair(field);ms=std::chrono::duration<double,std::milli>(std::chrono::steady_clock::now()-start).count();CHECK(moving.complete()&&moving.base.stats.aim_queries>0&&std::any_of(moving.base.ships.begin(),moving.base.ships.end(),[](auto& s){return s.damage_given>0;}));std::cout<<count<<" moving ships pair ms="<<ms<<" work="<<moving.base.stats.work+moving.risk.stats.work<<" steps="<<moving.base.stats.steps+moving.risk.stats.steps<<"\n";}
  std::cout<<"combat tests passed\n";return 0;
}catch(const std::exception& e){std::cerr<<e.what()<<'\n';return 1;}}
