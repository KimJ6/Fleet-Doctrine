#include "fd/planner.hpp"
#include <algorithm>
#include <chrono>
#include <cmath>
#include <iostream>
#include <set>
#include <stdexcept>
using namespace fd;
#define CHECK(c) do {if(!(c))throw std::runtime_error(std::string("failed at line ")+std::to_string(__LINE__)+": " #c);}while(false)
namespace {
Rules rules(){Rules r;r.victory=10000;r.capture_normal=10;r.capture_enhanced=30;r.capture_home=60;r.enhanced_shield_multiplier=2;r.home_shield_multiplier=3;r.enhanced_combat_efficiency=.5;r.home_combat_efficiency=.5;r.zone_income=1;r.home_base=2;r.owned_factor=.5;r.peak_factor=.5;r.shield_rate=5;r.hull_rate=10;r.repair_delay=5;r.max_owned=64;r.min_fleet=4;r.dt=1./60;r.turn_seconds=30;r.score_interval=1;r.cruise_factor=.8;r.grid_spacing=2;r.command={{-120,-52,-120},{120,52,120}};r.movement={{-160,-90,-160},{160,90,160}};return r;}
Profile profile(Id id=1,double price=30){Profile p;p.id=id;p.price=price;p.hp=500;p.shield=450;p.speed=5;p.radius=1;p.maneuver={2.5,.436,.8,.8,.5,.5,4,4,1.5};Mount m;m.id=2;m.muzzles=1;m.range=32;m.dps=10;m.fixed=false;m.origins={{0,0,1.1}};for(unsigned k=0;k<24;k++)m.groups.push_back({bin_direction(6*24+k)});p.mounts={m};p.hull_boxes={{{-.5,-.5,-.5},{.5,.5,.5}}};return p;}
Fleet fleet(Id id,Team t,Vec3 p,unsigned n=4){Fleet f;f.id=id;f.team=t;f.life=t==Team::Enemy?Life::Active:Life::Unknown;f.policy=Policy::Column;f.position=p;f.rotation=Quat{};for(unsigned k=0;k<n;k++){Ship s;s.id=id*100+k;s.profile=1;s.position={p.x+4*(double(k)-(n-1)*.5),p.y,p.z};s.rotation=Quat{};s.hp=500;s.shield=450;s.active=true;s.last_damage=-100;f.ships.push_back(s);}return f;}
Zone zone(Id id,Vec3 c,ZoneType type=ZoneType::Normal,Team own=Team::None,Team affinity=Team::None){Zone z;z.id=id;z.type=type;z.owner=own;z.affinity=affinity;z.center=c;z.box={{c.x-8,c.y-8,c.z-8},{c.x+8,c.y+8,c.z+8}};z.income_active=own!=Team::None;return z;}
Observation obs(std::vector<Fleet> fs={},std::vector<Zone> zs={}){Observation o;o.turn=1;o.rules=rules();o.allow_jump=true;o.profiles={profile()};o.fleets=std::move(fs);o.zones=std::move(zs);for(auto& f:o.fleets)if(f.team==Team::Enemy)for(auto& s:f.ships)o.owned_ids.push_back(s.id);return o;}
bool near(double a,double b){return std::abs(a-b)<1e-6;}
void feasible(const StrategyResult& s){auto m=build_model(s.optimization);CHECK(feasible_columns(m,selection_columns(s.optimization,m,s.keep_selection)));CHECK(feasible_columns(m,selection_columns(s.optimization,m,s.greedy_selection)));CHECK(evaluate_selection(s.optimization,s.greedy_selection).objective>=-1e-8);auto combined=combine_selection(s,s.greedy_selection);std::set<Id> merged;for(auto& q:combined.orders)CHECK(merged.insert(q.fleet).second);CHECK(s.stats.completed+s.stats.rejected+s.stats.incomplete==s.stats.attempted);CHECK(s.operations.size()==s.optimization.packages.size());for(auto& p:s.operations)CHECK(std::isfinite(p.package.base)&&std::isfinite(p.package.risk));}
}
int main(){try{
 auto o=obs({fleet(10,Team::Enemy,{-85,0,-50}),fleet(11,Team::Enemy,{85,0,-50})},{zone(50,{-85,0,-20}),zone(51,{85,0,-20})});PlannerOptions opt;opt.strategy.max_evaluations=16;
 auto r=plan_turn(o,opt);CHECK(r.compared>=2&&r.candidates[r.chosen].assessment.complete());CHECK(r.candidates[r.chosen].action.orders.size()==2);CHECK(!r.solver_called&&r.degraded);
 // A valid solver result is not blindly selected: KEEP has lower integrated value.
 auto keep_solver=[](const OptimizationInput& i,const std::vector<Id>&,const SolveOptions&){std::vector<Id> k;for(auto& p:i.packages)if(p.fleets.size()==1&&p.base==0&&p.risk==0&&p.new_ships==0&&p.cost==0&&p.exclusive_effects.empty())k.push_back(p.id);return SolveResult{k,true,false,true,evaluate_selection(i,k),"injected KEEP",0};};
 auto s=plan_turn(o,opt,keep_solver);CHECK(s.solver_called&&s.solver_feasible&&s.solver_retained_incumbent&&s.candidates[s.chosen].source!="KEEP");
 auto invalid=[](const OptimizationInput&,const std::vector<Id>&,const SolveOptions&){return SolveResult{{999999},true,true,false,{},"bad primal",0};};auto bad=plan_turn(o,opt,invalid);CHECK(bad.solver_called&&!bad.solver_feasible&&bad.degraded&&bad.candidates[bad.chosen].assessment.complete());
 // Independent final budget protects completed work, rejects unevaluated jumps.
 auto tiny=opt;tiny.final_combat_work=1;auto limited=plan_turn(o,tiny);CHECK(limited.compared==0&&limited.degraded&&!limited.candidates[limited.chosen].jump);
 tiny.strategy.max_tactical_work=1;auto emergency=plan_turn(o,tiny);CHECK(emergency.strategy.stats.budget_exhausted&&emergency.degraded&&emergency.candidates[emergency.chosen].source=="EMERGENCY");CHECK(emergency.candidates[emergency.chosen].action.orders.size()==2);
 // Exact economy on merged whole-field timeline. A forecast terminal event
 // must stop cash, asset and tail valuation at that event.
 auto terminal=obs();terminal.scores={9999,0};auto tr=plan_turn(terminal,opt);auto& ta=tr.candidates[tr.chosen].assessment.scenarios[0];CHECK(ta.complete&&ta.outcome==Outcome::EnemyWin&&ta.cause==OutcomeCause::Score&&near(ta.terminal_time,1)&&near(ta.cash_delta,0)&&near(ta.tail,0)&&near(ta.asset_delta,0));
 PlanCandidate scoreWin,homeWin,loss;for(auto& scenario:scoreWin.assessment.scenarios){scenario.outcome=Outcome::EnemyWin;scenario.cause=OutcomeCause::Score;scenario.terminal_time=1;}for(auto& scenario:homeWin.assessment.scenarios){scenario.outcome=Outcome::EnemyWin;scenario.cause=OutcomeCause::Home;scenario.terminal_time=10;}for(auto& scenario:loss.assessment.scenarios)scenario.outcome=Outcome::AllyWin;
 CHECK(prefer_plan_candidate(homeWin,scoreWin,opt));CHECK(!prefer_plan_candidate(scoreWin,homeWin,opt));CHECK(prefer_plan_candidate(scoreWin,loss,opt));
 auto j=obs({fleet(10,Team::Enemy,{-60,0,-60})});j.scores={1000,1000};CombatEvaluator ev(j.profiles);OperationAlternative a;a.id=1;a.orders.push_back({10,Policy::Column,Vec3{60,0,-60},{},true});auto v=evaluate_plan(j,a,99999,{},ev,opt);CHECK(v.complete()&&near(v.scenarios[0].cash_delta,-60)&&near(v.scenarios[0].asset_delta,0));
 j.allow_jump=false;bool rejected=false;try{evaluate_plan(j,a,99999,{},ev,opt);}catch(const std::invalid_argument&){rejected=true;}CHECK(rejected);
 // Empty fleet with actual four-ship purchase. Cost is charged once, assets
 // credited once; no imaginary future purchase or firing from staged reserve.
 auto e=obs();e.scores={150,150};OperationAlternative draft;draft.id=1;draft.investments.push_back({InvestmentMode::Draft,99999,true,{}, {1,1,1,1}});CombatEvaluator ee(e.profiles);auto d=evaluate_plan(e,draft,99999,{},ee,opt);CHECK(d.complete()&&near(d.scenarios[0].cash_delta,-120)&&near(d.scenarios[0].asset_delta,120));
 auto saved=evaluate_plan(e,{},99999,{},ee,opt);CHECK(near(d.scenarios[0].value,saved.scenarios[0].value));
 // Opponent score spent on ships cannot make a visible HOME threat disappear.
 auto danger=obs({fleet(20,Team::Ally,{0,0,-70})},{zone(51,{0,0,-96},ZoneType::Home,Team::Enemy,Team::Enemy)});danger.scores={3000,100};
 CombatEvaluator de(danger.profiles);auto threat=evaluate_plan(danger,{},99999,{},de,opt);CHECK(threat.complete()&&threat.scenarios[0].home_pressure<0);
 danger.scores[1]=2000;auto richer=evaluate_plan(danger,{},99999,{},de,opt);CHECK(near(threat.scenarios[0].home_pressure,richer.scenarios[0].home_pressure));
 auto noThreat=danger;noThreat.fleets.clear();auto quiet=evaluate_plan(noThreat,{},99999,{},de,opt);CHECK(near(quiet.scenarios[0].home_pressure,0));
 // A publicly visible defender can react to a threatened non-HOME zone.
 auto contest=obs({fleet(10,Team::Enemy,{0,0,-40}),fleet(20,Team::Ally,{0,0,40})},{zone(50,{0,0,0},ZoneType::Normal,Team::Ally)});
 CombatEvaluator ce(contest.profiles);OperationAlternative attack;attack.id=1;attack.orders.push_back({10,Policy::Column,Vec3{0,0,0}});
 auto reaction=evaluate_plan(contest,attack,99999,{},ce,opt);CHECK(reaction.complete()&&reaction.scenarios[1].response_changes==1);
 // Constrained emergency rebuild has real cost and satisfies minimum deployment.
 tiny=opt;tiny.strategy.max_tactical_work=1;tiny.final_combat_work=1;auto er=plan_turn(e,tiny);CHECK(er.candidates[er.chosen].source=="EMERGENCY"&&er.candidates[er.chosen].action.investments.size()==1);
 std::cout<<"planner integrated, invalid solver, terminal, fallback and accounting tests passed\n";return 0;
 }catch(const std::exception& e){std::cerr<<e.what()<<'\n';return 1;}}
