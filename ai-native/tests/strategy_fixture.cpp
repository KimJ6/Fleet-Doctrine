#include "fd/strategy.hpp"
#include <fstream>
#include <iomanip>
#include <iostream>
#include <stdexcept>
#include <chrono>
namespace {
void ids(const std::vector<fd::Id>& v){std::cout<<'[';bool first=true;for(auto id:v){if(!first)std::cout<<',';first=false;std::cout<<id;}std::cout<<']';}
void vec(fd::Vec3 p){std::cout<<'['<<p.x<<','<<p.y<<','<<p.z<<']';}
}
int main(int argc,char** argv){try{
 if(argc<3||argc>4||(argc==4&&std::string(argv[3])!="--solve"))throw std::runtime_error("usage: fd_strategy_fixture input.bin idCount [--solve]");
 std::ifstream input(argv[1],std::ios::binary|std::ios::ate);if(!input)throw std::runtime_error("open observation");auto size=input.tellg();if(size<0||size%sizeof(double))throw std::runtime_error("bad observation length");std::vector<double> v(static_cast<std::size_t>(size)/sizeof(double));input.seekg(0);if(!input.read(reinterpret_cast<char*>(v.data()),size))throw std::runtime_error("read observation");auto o=fd::decode_observation(v.data(),v.size(),std::stoul(argv[2]));
 auto begin=std::chrono::steady_clock::now();auto s=fd::build_strategy(o);double ms=std::chrono::duration<double,std::milli>(std::chrono::steady_clock::now()-begin).count();auto m=fd::build_model(s.optimization);auto selected=s.greedy_selection;bool solver=false,optimal=false;
 if(argc==4){
#ifdef FD_STRATEGY_PROBE_HIGHS
  auto r=fd::solve_highs(s.optimization,selected);selected=r.selected;solver=true;optimal=r.optimal;
#else
  throw std::runtime_error("HiGHS probe requires FD_WITH_EXTERNAL=ON");
#endif
 }
 auto merged=fd::combine_selection(s,selected);auto pv=fd::preview_operation(o,merged,s.virtual_draft_id);auto objective=fd::evaluate_selection(s.optimization,selected);
 auto& d=s.stats;std::cout<<std::setprecision(16)<<"{\"baselineTracksComplete\":"<<s.baseline_complete<<",\"generated\":"<<d.generated<<",\"attempted\":"<<d.attempted<<",\"completed\":"<<d.completed<<",\"rejected\":"<<d.rejected<<",\"incomplete\":"<<d.incomplete<<",\"budgetSkipped\":"<<d.budget_skipped<<",\"budgetExhausted\":"<<d.budget_exhausted<<",\"maxScope\":"<<d.max_scope<<",\"baselineCacheHits\":"<<d.baseline_cache_hits<<",\"analysisWork\":"<<d.analysis_work<<",\"tacticalWork\":"<<d.tactical_work<<",\"combatWork\":"<<d.combat_work<<",\"ms\":"<<ms<<",\"solverCalled\":"<<solver<<",\"solverOptimal\":"<<optimal<<",\"columns\":"<<m.columns.size()<<",\"rows\":"<<m.rows.size()<<",\"virtualDraftId\":"<<s.virtual_draft_id<<",\"cost\":"<<pv.cost<<",\"newShips\":"<<pv.purchased<<",\"objective\":"<<objective.objective<<",\"selected\":";ids(selected);std::cout<<",\"keep\":";ids(s.keep_selection);std::cout<<",\"commandable\":";ids(s.optimization.commandable_fleets);std::cout<<",\"operations\":[";
 bool first=true;for(auto& x:s.operations){if(!first)std::cout<<',';first=false;auto& p=x.package;auto& a=x.action;std::cout<<"{\"id\":"<<p.id<<",\"kind\":"<<unsigned(a.kind)<<",\"target\":"<<a.target<<",\"keep\":"<<a.keep<<",\"base\":"<<p.base<<",\"risk\":"<<p.risk<<",\"cost\":"<<p.cost<<",\"newShips\":"<<p.new_ships<<",\"scope\":"<<x.scoped_actors<<",\"fleets\":";ids(p.fleets);std::cout<<",\"reserves\":";ids(p.reserves);std::cout<<",\"effects\":";ids(p.exclusive_effects);std::cout<<",\"orders\":[";bool of=true;for(auto& q:a.orders){if(!of)std::cout<<',';of=false;std::cout<<"{\"fleet\":"<<q.fleet<<",\"policy\":"<<unsigned(q.policy)<<",\"jump\":"<<q.jump<<",\"target\":";if(q.target)vec(*q.target);else std::cout<<"null";std::cout<<'}';}std::cout<<"],\"investments\":[";bool iv=true;for(auto& q:a.investments){if(!iv)std::cout<<',';iv=false;std::cout<<"{\"mode\":"<<unsigned(q.mode)<<",\"fleet\":"<<q.fleet<<",\"virtualDraft\":"<<q.virtual_draft<<",\"reserves\":";ids(q.reserve_ids);std::cout<<",\"purchaseProfiles\":";ids(q.purchase_profiles);std::cout<<'}';}std::cout<<"]}";}
 std::cout<<"]}\n";return 0;
 }catch(const std::exception& e){std::cerr<<e.what()<<'\n';return 1;}}
