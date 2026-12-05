#include "fd/domain.hpp"
#include "fd/analysis.hpp"
#include "fd/optimizer.hpp"
#include "fd/combat.hpp"
#include "fd/tactical_probe.hpp"
#include "fd/planner.hpp"
#include <algorithm>
#include <stdexcept>
#include <cmath>
#include <exception>
#include <string>
#include <vector>
#ifdef __EMSCRIPTEN__
#include <emscripten/emscripten.h>
#define FD_EXPORT EMSCRIPTEN_KEEPALIVE
#else
#define FD_EXPORT
#endif
namespace { std::string last_error; std::vector<double> tactical_result; std::string plan_result; }
extern "C" {
FD_EXPORT const char* fd_last_error(){return last_error.c_str();}
// Output: [fleetCount, arrivalCount, fleet records (id, team, active, firing,
// charging, hp, shield, nominalDps, maxRange), arrival records (fleetId, zoneId, eta)].
// Return required double count if out=null or capacity is insufficient; -1 on error.
FD_EXPORT int fd_analyze(const double* data,unsigned count,unsigned id_count,double* out,unsigned capacity){
  last_error.clear();try{auto o=fd::decode_observation(data,count,id_count);auto b=fd::analyze_battlefield(o);const auto required=2+b.fleets.size()*9+b.arrivals.size()*3;if(!out||capacity<required)return static_cast<int>(required);
    unsigned at=0;out[at++]=static_cast<double>(b.fleets.size());out[at++]=static_cast<double>(b.arrivals.size());
    for(const auto& f:b.fleets){out[at++]=f.id;out[at++]=static_cast<unsigned>(f.team);out[at++]=f.active;out[at++]=f.firing;out[at++]=f.charging;out[at++]=f.hp;out[at++]=f.shield;out[at++]=f.nominal_dps;out[at++]=f.max_range;}
    for(const auto& a:b.arrivals){out[at++]=a.fleet;out[at++]=a.zone;out[at++]=a.anchor_eta;}
    return static_cast<int>(at);
  }catch(const std::exception& e){last_error=e.what();return -1;}catch(...){last_error="unknown analysis error";return -1;}}
// Probe only: frozen geometry with observed active actors, not real movement.
FD_EXPORT int fd_combat_probe(const double* data,unsigned count,unsigned id_count,double horizon,double step,unsigned targets,unsigned work,double* out,unsigned capacity){
  last_error.clear();try{auto o=fd::decode_observation(data,count,id_count);auto in=fd::stationary_engagement(o,horizon);auto required=1+2*(11+5*in.actors.size());if(!out||capacity<required)return static_cast<int>(required);
    fd::CombatEvaluator eval(o.profiles);auto pair=eval.evaluate_pair(in,{step,targets,work});unsigned i=0;out[i++]=in.actors.size();
    for(auto* r:{&pair.base,&pair.risk}){out[i++]=r->complete;out[i++]=r->uncertain;out[i++]=r->end_time;out[i++]=r->stats.work;out[i++]=r->stats.steps;out[i++]=r->stats.aim_queries;out[i++]=r->stats.ray_tests;out[i++]=r->stats.candidate_pairs;out[i++]=r->stats.deaths;out[i++]=r->stats.rate_cache_hits;out[i++]=r->stats.target_truncated;for(auto& s:r->ships){out[i++]=s.id;out[i++]=s.hp;out[i++]=s.shield;out[i++]=s.damage_given;out[i++]=s.death_time;}}return static_cast<int>(i);
  }catch(const std::exception& e){last_error=e.what();return -1;}catch(...){last_error="unknown combat probe error";return -1;}}
// Run once and expose a transient buffer. Caller copies it synchronously
// before the next request. No game authority or persistent plan state.
FD_EXPORT int fd_tactical_probe(const double* data,unsigned count,unsigned id_count,double horizon,double motion_step,double combat_step,unsigned targets,unsigned work){
  last_error.clear();tactical_result.clear();try{auto o=fd::decode_observation(data,count,id_count);tactical_result=fd::tactical_probe(o,{horizon,motion_step,true},{combat_step,targets,work});return static_cast<int>(tactical_result.size());}
  catch(const std::exception& e){last_error=e.what();return -1;}catch(...){last_error="unknown tactical probe error";return -1;}}
FD_EXPORT const double* fd_tactical_data(){return tactical_result.data();}
FD_EXPORT void fd_tactical_clear(){std::vector<double>().swap(tactical_result);}
// One call per plan: result is request-local JSON, copied immediately by JS.
FD_EXPORT int fd_plan(const double* data,unsigned count,unsigned id_count,unsigned max_pairs,unsigned evaluate_investment){
  last_error.clear();plan_result.clear();try{auto o=fd::decode_observation(data,count,id_count);fd::PlannerOptions opt;opt.evaluate_investment=evaluate_investment!=0;
    // Separate package evaluation cap from reserved final pairs. PRE/POST host
    // limits are upper bounds, not permission to exceed the planner cap.
    if(max_pairs==0||evaluate_investment>1)throw std::invalid_argument("invalid planner options");
    opt.strategy.max_evaluations=std::min(24u,max_pairs);auto r=fd::plan_turn(o,opt,fd::solve_highs);plan_result=fd::encode_plan(r);return static_cast<int>(plan_result.size());
  }catch(const std::exception& e){last_error=e.what();return -1;}catch(...){last_error="unknown planner error";return -1;}}
FD_EXPORT const char* fd_plan_data(){return plan_result.c_str();}
FD_EXPORT void fd_plan_clear(){std::string().swap(plan_result);}
// Synthetic solver smoke only. Never generates live game orders.
// Output: [feasible, optimal, retainedIncumbent, objective, elapsedMs, cols, rows, selectedCount].
FD_EXPORT int fd_smoke(unsigned fleet_count,unsigned targets,double* out,unsigned capacity){
  last_error.clear();try{if(!out||capacity<8)return 8;auto i=fd::make_smoke_input(fleet_count,targets);auto m=fd::build_model(i);std::vector<fd::Id> keep;for(const auto& p:i.packages)if(p.fleets.size()==1&&p.base==0&&p.risk==0)keep.push_back(p.id);auto s=fd::solve_highs(i,keep);out[0]=s.feasible;out[1]=s.optimal;out[2]=s.used_incumbent;out[3]=s.value.objective;out[4]=s.elapsed_ms;out[5]=m.columns.size();out[6]=m.rows.size();out[7]=s.selected.size();if(s.status.find("error")!=std::string::npos||s.status.find("exception")!=std::string::npos){last_error=s.status;return -1;}return 8;
  }catch(const std::exception& e){last_error=e.what();return -1;}catch(...){last_error="unknown solver error";return -1;}}
}
