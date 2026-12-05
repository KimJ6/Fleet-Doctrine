#include "fd/optimizer.hpp"
#include "fd/analysis.hpp"
#include <iostream>
#include <stdexcept>
#define CHECK(x) do{if(!(x))throw std::runtime_error("check failed: " #x);}while(false)
int main(){try{
  auto input=fd::make_smoke_input(3,3);std::vector<fd::Id> keep;for(auto& p:input.packages)if(p.fleets.size()==1&&p.base==0&&p.risk==0)keep.push_back(p.id);
  auto r=fd::solve_highs(input,keep,{10000,0,10});CHECK(r.feasible&&r.optimal&&!r.used_incumbent);CHECK(r.value.objective>0);std::cout<<r.status<<" objective="<<r.value.objective<<" ms="<<r.elapsed_ms<<'\n';
  fd::Observation o;o.rules.cruise_factor=.8;fd::Profile p;p.id=1;p.speed=5;p.hp=500;p.shield=450;p.price=30;p.radius=1;p.maneuver={2.5,.5,.8,.8,.5,.5,1,1,1};p.mounts.push_back({2,false,1,32,10,{},{},{}});o.profiles={p};
  fd::Fleet f;f.id=3;f.team=fd::Team::Enemy;f.life=fd::Life::Active;fd::Ship s;s.id=4;s.profile=1;s.hp=500;s.shield=450;s.active=true;s.rotation=fd::Quat{};f.ships={s};o.fleets={f};fd::Zone z;z.id=5;z.box={{-5,-5,10},{5,5,20}};o.zones={z};auto b=fd::analyze_battlefield(o);CHECK(b.fleets.size()==1&&b.fleets[0].nominal_dps==10&&b.arrivals[0].anchor_eta>0);o.fleets[0].locked=true;CHECK(fd::analyze_battlefield(o).arrivals[0].anchor_eta==fd::inf);return 0;
}catch(const std::exception&e){std::cerr<<e.what()<<'\n';return 1;}}
