#include "fd/planner.hpp"
#include <algorithm>
#include <chrono>
#include <cmath>
#include <iomanip>
#include <map>
#include <set>
#include <sstream>
#include <stdexcept>
#include <tuple>
namespace fd {
using namespace geom;
namespace {
using Clock=std::chrono::steady_clock;
double ms(Clock::time_point start){return std::chrono::duration<double,std::milli>(Clock::now()-start).count();}
void require(bool ok,const char* what){if(!ok)throw std::invalid_argument(what);}
const Profile& get_profile(const Observation& o,Id id){for(auto& p:o.profiles)if(p.id==id)return p;throw std::invalid_argument("unknown plan profile");}
const Fleet* get_fleet(const Observation& o,Id id){for(auto& f:o.fleets)if(f.id==id)return &f;return nullptr;}
bool locked(const Observation& o,const Fleet& f){return f.locked||f.jump.has_value()||std::any_of(o.jump_notices.begin(),o.jump_notices.end(),[&](auto& j){return j.fleet==f.id&&j.turn==o.turn;});}
bool live(const Fleet& f){return std::any_of(f.ships.begin(),f.ships.end(),[](auto& s){return s.active&&s.hp>0;});}
bool grid_point(Vec3 p,const Rules& r){auto check=[&](double v,double lo,double hi,double orig){return std::isfinite(v)&&v>=lo-1e-7&&v<=hi+1e-7&&std::abs((v-orig)/r.grid_spacing-std::round((v-orig)/r.grid_spacing))<1e-6;};return check(p.x,r.command.min.x,r.command.max.x,r.grid_origin.x)&&check(p.y,r.command.min.y,r.command.max.y,r.grid_origin.y)&&check(p.z,r.command.min.z,r.command.max.z,r.grid_origin.z);}
Vec3 snap(Vec3 p,const Rules& r){auto a=[&](double v,double orig,double lo,double hi){return orig+r.grid_spacing*std::clamp(std::round((v-orig)/r.grid_spacing),std::ceil((lo-orig)/r.grid_spacing),std::floor((hi-orig)/r.grid_spacing));};return {a(p.x,r.grid_origin.x,r.command.min.x,r.command.max.x),a(p.y,r.grid_origin.y,r.command.min.y,r.command.max.y),a(p.z,r.grid_origin.z,r.command.min.z,r.command.max.z)};}
bool new_jump(const OperationAlternative& a){return std::any_of(a.orders.begin(),a.orders.end(),[](auto& q){return q.jump;});}
// Independently validate current-turn executable commands, even if prediction fails.
OperationPreview validate_preview(const Observation& o,const OperationAlternative& a,Id vid){
 std::set<Id> order_ids,investment_ids,virtual_ids,reserves;
 bool existing_draft=std::any_of(o.fleets.begin(),o.fleets.end(),[&](auto& f){return f.team==Team::Enemy&&f.draft&&f.life!=Life::Destroyed&&std::none_of(f.ships.begin(),f.ships.end(),[](auto& s){return s.hp>0;})&&std::none_of(o.reserves.begin(),o.reserves.end(),[&](auto& r){return r.state==ReserveState::Assigned&&r.fleet==f.id;})&&std::none_of(o.staged.begin(),o.staged.end(),[&](auto& s){return s.fleet==f.id&&s.hp>0;});});
 for(auto& i:a.investments){Id fid=i.virtual_draft?vid:i.fleet;require(investment_ids.insert(fid).second,"duplicate investment target");if(i.virtual_draft){require(!existing_draft&&i.fleet==vid&&i.mode!=InvestmentMode::Reinforce,"invalid virtual draft");virtual_ids.insert(fid);}else{auto f=get_fleet(o,fid);require(f&&f->team==Team::Enemy&&!locked(o,*f),"invalid investment fleet");require(i.mode==InvestmentMode::Reinforce?f->life==Life::Active:f->draft&&(f->life==Life::Forming||f->life==Life::Ready),"invalid investment lifecycle");}
  require(!i.reserve_ids.empty()||!i.purchase_profiles.empty()||i.mode==InvestmentMode::Draft,"empty investment");
  for(Id id:i.reserve_ids){require(reserves.insert(id).second,"duplicate reserve");require(std::any_of(o.reserves.begin(),o.reserves.end(),[&](auto& r){return r.id==id&&(r.state==ReserveState::Owned||r.state==ReserveState::Assigned);}),"reserve not present in authority DTO");}
  for(auto id:i.purchase_profiles)(void)get_profile(o,id);
 }
 for(auto& q:a.orders){require(order_ids.insert(q.fleet).second&&q.policy>=Policy::Column&&q.policy<=Policy::PointDefense,"invalid command");auto f=get_fleet(o,q.fleet);require((f&&f->team==Team::Enemy&&!locked(o,*f)&&(f->life==Life::Active||investment_ids.count(q.fleet)))||virtual_ids.count(q.fleet),"command on unavailable fleet");
  require(!q.target||grid_point(*q.target,o.rules),"off-grid command");require(q.patrol.empty()||(q.patrol.size()==2&&!q.target&&!q.jump),"unsupported patrol command");for(auto p:q.patrol)require(grid_point(p,o.rules),"off-grid patrol");if(q.patrol.size()==2)require(length(sub(q.patrol[0],q.patrol[1]))>1e-7,"identical patrol endpoints");if(q.jump)require(o.allow_jump&&f&&f->life==Life::Active&&!f->draft&&live(*f)&&q.target&&length(sub(*q.target,f->position))>=1&&!investment_ids.count(q.fleet),"invalid new jump");}
 return preview_operation(o,a,vid);
}
// Public-only response to each threatened opposing zone. A defender is assigned
// at most once; HOME is handled first and existing jump locks are respected.
std::vector<TacticalOrder> revised_risk(const Observation& o,const OperationAlternative& a,const std::vector<TacticalOrder>& common,unsigned& changes){
 auto out=common;std::vector<const Zone*> zones;for(auto& z:o.zones)if(z.owner==Team::Ally||(z.type==ZoneType::Home&&z.affinity==Team::Ally))zones.push_back(&z);
 std::stable_sort(zones.begin(),zones.end(),[](auto x,auto y){return x->type==ZoneType::Home&&y->type!=ZoneType::Home;});std::set<Id> assigned;
 for(auto zone:zones){double threat=0;for(auto& q:a.orders)if(q.target){Vec3 p{std::clamp(q.target->x,zone->box.min.x,zone->box.max.x),std::clamp(q.target->y,zone->box.min.y,zone->box.max.y),std::clamp(q.target->z,zone->box.min.z,zone->box.max.z)};if(length(sub(*q.target,p))<=12){auto f=get_fleet(o,q.fleet);if(f)for(auto& s:f->ships)if(s.hp>0&&s.active)threat+=s.hp+s.shield;}}if(threat<=0)continue;
 struct D{const Fleet* f;double eta,power;};std::vector<D> ds;
 for(auto& f:o.fleets)if(f.team==Team::Ally&&!locked(o,f)&&live(f)&&!assigned.count(f.id)){double speed=inf,power=0;for(auto& s:f.ships)if(s.hp>0&&s.active){speed=std::min(speed,get_profile(o,s.profile).speed);power+=s.hp+s.shield;}double t=length(sub(f.position,zone->center))/std::max(.1,speed*o.rules.cruise_factor);if(t<=60)ds.push_back({&f,t,power});}
 std::sort(ds.begin(),ds.end(),[](auto& l,auto& r){return std::tie(l.eta,l.f->id)<std::tie(r.eta,r.f->id);});double coverage=0;
 for(auto& d:ds){auto it=std::find_if(out.begin(),out.end(),[&](auto& q){return q.fleet==d.f->id;});TacticalOrder defend{d.f->id,Policy::PointDefense,snap(zone->center,o.rules)};if(it==out.end()){out.push_back(defend);++changes;}else if(it->policy!=defend.policy||!it->target||length(sub(*it->target,*defend.target))>1e-8){*it=defend;++changes;}assigned.insert(d.f->id);coverage+=d.power;if(coverage>=threat)break;}}
 std::sort(out.begin(),out.end(),[](auto& x,auto& y){return x.fleet<y.fleet;});return out;
}
std::array<bool,2> jump_flags(const Observation& o,const OperationAlternative& a){std::array<bool,2> j{new_jump(a),false};for(auto& f:o.fleets)if(f.jump&&f.jump->turn==o.turn)j[f.team==Team::Enemy?0:1]=true;for(auto& n:o.jump_notices)if(n.turn==o.turn)j[n.team==Team::Enemy?0:1]=true;return j;}
double field_assets(const Observation& o,const EngagementInput& ei,const CombatResult& c){std::map<Id,Id> types;for(auto& a:ei.actors)types.emplace(a.id,a.profile);double total=0;for(auto& s:c.ships)total+=(s.team==Team::Enemy?1:-1)*asset_value(get_profile(o,types.at(s.id)),s.hp,s.shield);// A living ship absent from the engagement is still an owned asset. Most
 // inactive ships are jump actors or reserves, but never turn omission into loss.
 for(auto& f:o.fleets)for(auto& u:f.ships)if(u.hp>0&&!types.count(u.id))total+=(f.team==Team::Enemy?1:-1)*asset_value(get_profile(o,u.profile),u.hp,u.shield);
 return total;}
double initial_assets(const Observation& o){double v=0;std::set<Id> seen;for(auto& f:o.fleets)for(auto& s:f.ships)if(s.hp>0&&seen.insert(s.id).second)v+=(f.team==Team::Enemy?1:-1)*asset_value(get_profile(o,s.profile),s.hp,s.shield);for(auto& s:o.staged)if(s.hp>0&&seen.insert(s.id).second)v+=asset_value(get_profile(o,s.profile),s.hp,s.shield);for(auto& r:o.reserves)if(seen.insert(r.id).second)v+=get_profile(o,r.profile).price;return v;}
double projected_tail(const Observation& o,const CombatResult& c,const EconomicResult& e,std::array<bool,2> jump,double horizon){if(e.outcome!=Outcome::Unresolved||horizon<=c.end_time)return 0;std::array<double,2> owned{},active{};for(auto& z:c.final_zones)if(z.type!=ZoneType::Home&&z.owner!=Team::None){unsigned k=z.owner==Team::Enemy?0:1;++owned[k];if(z.income_active)++active[k];}auto& r=o.rules;double first=r.score_interval-std::fmod(r.score_phase_ticks*r.dt,r.score_interval);double v=0;for(double t=first;t<=horizon+1e-8;t+=r.score_interval)if(t>c.end_time+1e-8){for(unsigned k=0;k<2;k++){double amount=r.zone_income*active[k];if(!(jump[k]&&t<=r.turn_seconds+1e-8))amount+=r.home_base+r.owned_factor*owned[k]+r.peak_factor*std::max(e.peaks[k],owned[k]);v+=(k==0?1:-1)*std::round(amount*100)/100;}}return v;}
// Only publicly observed actors enter the forecast. The pressure term measures
// reachable surviving force around our HOME, independently of score balances.
double home_pressure(const Observation& o,const EngagementInput& in,const CombatResult& c,double horizon){
 const Zone* home=nullptr;for(auto& z:o.zones)if(z.type==ZoneType::Home&&z.affinity==Team::Enemy){home=&z;break;}if(!home||horizon<=c.end_time)return 0;
 std::map<Id,const CombatShipResult*> survivors;for(auto& s:c.ships)survivors.emplace(s.id,&s);
 double defenders=0,attackers=0,remaining=horizon-c.end_time;
 for(auto& actor:in.actors){auto it=survivors.find(actor.id);if(it==survivors.end()||it->second->hp<=0||actor.legs.empty())continue;auto& leg=actor.legs.back();if(!leg.present||leg.end+1e-7<c.end_time)continue;auto& p=get_profile(o,actor.profile);double eta=length(sub(leg.to,home->center))/std::max(.1,p.speed*o.rules.cruise_factor);double reach=std::clamp(1.-eta/remaining,0.,1.);double strength=asset_value(p,it->second->hp,it->second->shield)*reach;if(actor.team==Team::Enemy)defenders+=strength;else attackers+=strength;}
 return -.5*std::max(0.,attackers-defenders);
}
int outcome_rank(const ScenarioAssessment& s){return s.outcome==Outcome::AllyWin?-1:s.outcome==Outcome::EnemyWin?(s.cause==OutcomeCause::Home?2:1):0;}
auto rank(const PlanCandidate& p){int a=outcome_rank(p.assessment.scenarios[0]),b=outcome_rank(p.assessment.scenarios[1]);return std::tuple{std::min(a,b),a+b,a};}
bool better(const PlanCandidate& a,const PlanCandidate& b,const PlannerOptions& opt){if(rank(a)!=rank(b))return rank(a)>rank(b);
 if(std::get<0>(rank(a))>0){double x=std::max(a.assessment.scenarios[0].terminal_time,a.assessment.scenarios[1].terminal_time),y=std::max(b.assessment.scenarios[0].terminal_time,b.assessment.scenarios[1].terminal_time);if(std::abs(x-y)>1e-7)return x<y;}
 if(std::get<0>(rank(a))==-1){double x=inf,y=inf;for(auto& s:a.assessment.scenarios)if(s.outcome==Outcome::AllyWin)x=std::min(x,s.terminal_time);for(auto& s:b.assessment.scenarios)if(s.outcome==Outcome::AllyWin)y=std::min(y,s.terminal_time);if(std::abs(x-y)>1e-7)return x>y;}
 double margin=(a.jump&&!b.jump)?opt.jump_margin:b.source=="KEEP"?opt.switch_margin:0.;
 return a.assessment.value>b.assessment.value+margin+1e-7;
}
std::vector<Id> single_selection(const StrategyResult& s,const Package& p){auto v=s.keep_selection;std::erase_if(v,[&](Id id){auto it=std::find_if(s.optimization.packages.begin(),s.optimization.packages.end(),[&](auto& q){return q.id==id;});return std::any_of(it->fleets.begin(),it->fleets.end(),[&](Id f){return std::find(p.fleets.begin(),p.fleets.end(),f)!=p.fleets.end();});});v.push_back(p.id);std::sort(v.begin(),v.end());return v;}
// Minimal legal emergency path, independent of expensive forecasts. Only
// clear HOME defense, uncontested expansion or an immediately deployable
// rebuild. Never generates a jump or spends merely to form a partial draft.
OperationAlternative emergency(const Observation& o,Id vid,bool invest){
 OperationAlternative a;a.id=10000;a.kind=DemandKind::Mixed;
 std::vector<const Fleet*> own,other;for(auto& f:o.fleets)if(live(f)){if(f.team==Team::Ally)other.push_back(&f);else if(f.life==Life::Active&&!f.draft&&!locked(o,f))own.push_back(&f);}
 auto eta=[&](const Fleet& f,const Zone& z){double speed=inf;for(auto& u:f.ships)if(u.active&&u.hp>0)speed=std::min(speed,get_profile(o,u.profile).speed);auto pt=Vec3{std::clamp(f.position.x,z.box.min.x,z.box.max.x),std::clamp(f.position.y,z.box.min.y,z.box.max.y),std::clamp(f.position.z,z.box.min.z,z.box.max.z)};auto delta=sub(pt,f.position);return length(delta)/(std::max(.1,speed*o.rules.cruise_factor)*.5)+2;};
 // Conservative own approach (half cruise) and optimistic opposing approach.
 auto threat=[&](const Zone& z){double t=inf;for(auto f:other)t=std::min(t,eta(*f,z)*.5);return t;};
 std::set<Id> used,zones;for(auto& z:o.zones)if(z.type==ZoneType::Home&&z.affinity==Team::Enemy&&threat(z)<o.rules.turn_seconds){const Fleet* best=nullptr;double t=inf;for(auto f:own)if(eta(*f,z)<t){t=eta(*f,z);best=f;}if(best&&t<=threat(z)+o.rules.capture_home){a.orders.push_back({best->id,Policy::PointDefense,snap(z.center,o.rules)});used.insert(best->id);}}
 struct Edge{const Fleet* f;const Zone* z;double t;};std::vector<Edge> edges;
 for(auto f:own)if(!used.count(f->id))for(auto& z:o.zones)if(z.type!=ZoneType::Home&&z.owner!=Team::Enemy){double t=eta(*f,z),capture=z.type==ZoneType::Enhanced&&z.affinity!=Team::Enemy?o.rules.capture_enhanced:o.rules.capture_normal;if(t<60&&t+capture+5<threat(z))edges.push_back({f,&z,t});}
 std::sort(edges.begin(),edges.end(),[](auto& l,auto& r){return std::tie(l.t,l.f->id,l.z->id)<std::tie(r.t,r.f->id,r.z->id);});for(auto& e:edges)if(!used.count(e.f->id)&&!zones.count(e.z->id)){a.orders.push_back({e.f->id,Policy::Column,snap(e.z->center,o.rules)});used.insert(e.f->id);zones.insert(e.z->id);if(a.orders.size()>=3)break;}
 if(!own.empty()||!invest||std::any_of(o.fleets.begin(),o.fleets.end(),[](auto& f){return f.team==Team::Enemy&&f.life==Life::Active;}))return a;
 const Fleet* draft=nullptr;for(auto& f:o.fleets)if(f.team==Team::Enemy&&f.draft&&f.life!=Life::Destroyed){if(locked(o,f))return a;draft=&f;break;}
 Investment iv{InvestmentMode::Draft,draft?draft->id:vid,!draft};std::set<Id> planned;
 if(draft){for(auto& s:o.staged)if(s.fleet==draft->id&&s.hp>0)planned.insert(s.id);for(auto& r:o.reserves)if(r.fleet==draft->id&&r.state==ReserveState::Assigned)planned.insert(r.id);}
 for(auto& r:o.reserves)if(planned.size()<o.rules.min_fleet&&r.state==ReserveState::Owned&&planned.insert(r.id).second)iv.reserve_ids.push_back(r.id);
 unsigned missing=planned.size()>=o.rules.min_fleet?0:o.rules.min_fleet-unsigned(planned.size());auto p=std::min_element(o.profiles.begin(),o.profiles.end(),[](auto& l,auto& r){return std::tie(l.price,l.id)<std::tie(r.price,r.id);});
 if(p!=o.profiles.end()&&missing*p->price<=o.scores[0]&&o.owned_ids.size()+missing<=o.rules.max_owned){iv.purchase_profiles.assign(missing,p->id);if(missing||!iv.reserve_ids.empty()||draft){a.investments.push_back(iv);a.kind=DemandKind::Rebuild;}}
 return a;
}
void quoted(std::ostream& s,const std::string& x){s<<'"';for(unsigned char c:x){if(c=='"'||c=='\\')s<<'\\'<<c;else if(c<32)s<<"\\u00"<<"0123456789abcdef"[c>>4]<<"0123456789abcdef"[c&15];else s<<c;}s<<'"';}
void ids(std::ostream& s,const std::vector<Id>& v){s<<'[';for(size_t k=0;k<v.size();k++){if(k)s<<',';s<<v[k];}s<<']';}
void point(std::ostream& s,Vec3 p){s<<'['<<p.x<<','<<p.y<<','<<p.z<<']';}
std::string action_key(const OperationAlternative& a){std::ostringstream s;s<<std::setprecision(17);auto orders=a.orders;auto inv=a.investments;std::sort(orders.begin(),orders.end(),[](auto& l,auto& r){return l.fleet<r.fleet;});std::sort(inv.begin(),inv.end(),[](auto& l,auto& r){return l.fleet<r.fleet;});for(auto& q:orders){s<<q.fleet<<':'<<unsigned(q.policy)<<':'<<q.jump<<':';if(q.target)point(s,*q.target);else s<<'-';for(auto p:q.patrol)point(s,p);s<<';';}s<<'|';for(auto& i:inv){s<<i.fleet<<':'<<unsigned(i.mode)<<':'<<i.virtual_draft<<':';ids(s,i.reserve_ids);ids(s,i.purchase_profiles);s<<';';}return s.str();}
void number(std::ostream& s,double v){if(std::isfinite(v))s<<v;else s<<"null";}
} // namespace
bool prefer_plan_candidate(const PlanCandidate& a,const PlanCandidate& b,const PlannerOptions& opt){return better(a,b,opt);}
PlanAssessment evaluate_plan(const Observation& o,const OperationAlternative& action,Id vid,const std::vector<TacticalOrder>& common,const CombatEvaluator& ev,const PlannerOptions& opt){
 PlanAssessment out;auto p=validate_preview(o,action,vid);auto j=jump_flags(o,action);double start_assets=initial_assets(o);double inactive=0;for(auto& [_,v]:p.inactive)inactive+=v;
 for(unsigned k=0;k<2;k++){auto& a=out.scenarios[k];TacticalOptions to;to.horizon=opt.strategy.combat_horizon;to.step=opt.strategy.tactical_step;to.max_work=opt.final_tactical_work;if(k)to.public_opponent_assumptions=revised_risk(o,action,common,a.response_changes);TacticalForecast f;try{f=forecast_tactics(p.world,p.orders,p.deployments,to);}catch(const std::runtime_error& e){if(std::string(e.what())=="TACTICAL_WORK_BUDGET"){a.tactical_work=opt.final_tactical_work;return out;}throw;}a.tactical_work=f.work;auto c=ev.evaluate(f.engagement,k?Scenario::Risk:Scenario::Base,{opt.strategy.combat_step,6,opt.final_combat_work});a.combat_work=c.stats.work;if(!c.complete)return out;auto eco=settle_economy(o,c,{p.cost,0},j);a.outcome=eco.outcome;a.cause=eco.cause;a.terminal_time=eco.terminal_time;a.cash_delta=(eco.cash[0]-eco.cash[1])-(o.scores[0]-o.scores[1]);
  // Do not credit asset state after a forecast terminal event.
  if(eco.outcome==Outcome::Unresolved){a.asset_delta=field_assets(p.world,f.engagement,c)+inactive-start_assets;a.tail=projected_tail(o,c,eco,j,opt.strategy.value_horizon);a.home_pressure=home_pressure(p.world,f.engagement,c,opt.strategy.value_horizon);double option=draft_option_value(p.world,eco.cash[0],c.end_time,opt.strategy.value_horizon);a.value=opt.strategy.economic_weight*(a.cash_delta+p.cost+a.tail)-p.cost+opt.strategy.asset_weight*a.asset_delta+option+a.home_pressure;}a.complete=true;a.uncertain=true;
 }
 out.value=(1-opt.strategy.risk_weight)*out.scenarios[0].value+opt.strategy.risk_weight*std::min(out.scenarios[0].value,out.scenarios[1].value);return out;
}
PlannerResult plan_turn(const Observation& o,const PlannerOptions& opt,const Solver& solve){
 require(opt.final_pairs>=3&&opt.final_pairs<=8&&opt.final_tactical_work&&opt.final_combat_work&&std::isfinite(opt.switch_margin)&&opt.switch_margin>=0&&std::isfinite(opt.jump_margin)&&opt.jump_margin>=0,"invalid planner limits");auto start=Clock::now();PlannerResult out;CombatEvaluator ev(o.profiles);auto so=opt.strategy;so.evaluate_investment=opt.evaluate_investment;out.strategy=build_strategy(o,so,&ev);out.strategy_ms=ms(start);auto& s=out.strategy;auto model=build_model(s.optimization);for(auto& p:o.profiles)if(p.uncertain||p.hull_boxes.empty()||std::any_of(p.mounts.begin(),p.mounts.end(),[](auto& m){return m.groups.empty()||m.origins.empty();}))++out.geometry_uncertain;
 auto add=[&](std::string source,std::vector<Id> sel){std::sort(sel.begin(),sel.end());if(std::any_of(out.candidates.begin(),out.candidates.end(),[&](auto& x){return x.selected==sel;}))return false;try{PlanCandidate c;c.source=std::move(source);c.selected=sel;c.action=combine_selection(s,sel);c.linear=evaluate_selection(s.optimization,sel);c.jump=new_jump(c.action);auto key=action_key(c.action);if(std::any_of(out.candidates.begin(),out.candidates.end(),[&](auto& x){return action_key(x.action)==key;}))return false;(void)validate_preview(o,c.action,s.virtual_draft_id);out.candidates.push_back(std::move(c));return true;}catch(const std::invalid_argument&){return false;}};
 require(add("KEEP",s.keep_selection),"invalid KEEP authority contract");add("GREEDY",s.greedy_selection);auto incumbent=out.candidates.back().selected;
 if(solve){out.solver_called=true;auto st=Clock::now();try{auto r=solve(s.optimization,incumbent,opt.solver);out.solver_status=r.status;if(r.feasible){(void)selection_columns(s.optimization,model,r.selected);auto merged=combine_selection(s,r.selected);(void)validate_preview(o,merged,s.virtual_draft_id);out.solver_feasible=true;out.solver_optimal=r.optimal;out.solver_retained_incumbent=r.used_incumbent;add("HIGHS",r.selected);}}catch(const std::exception& e){out.solver_status=std::string("solver rejected: ")+e.what();}out.solver_ms=ms(st);}else out.solver_status="HiGHS not linked; diagnostic greedy path";
 struct Alt{std::vector<Id> ids;double objective{};int hint{};bool jump{};};std::vector<Alt> alts;
 for(auto& p:s.operations)if(!p.action.keep){try{auto sel=single_selection(s,p.package);(void)selection_columns(s.optimization,model,sel);int h=0;for(auto v:p.home_hint)h+=v==Outcome::EnemyWin?1:v==Outcome::AllyWin?-1:0;double objective=evaluate_selection(s.optimization,sel).objective;alts.push_back({std::move(sel),objective,h,p.package.declares_jump});}catch(const std::invalid_argument&){} }
 std::stable_sort(alts.begin(),alts.end(),[](auto& a,auto& b){return std::tie(a.hint,a.objective)>std::tie(b.hint,b.objective);});
 if(out.candidates.size()<opt.final_pairs&&std::any_of(out.candidates.begin(),out.candidates.end(),[](auto& x){return x.jump;})){for(auto& x:alts)if(!x.jump&&add("ORDINARY",x.ids))break;}
 for(auto& x:alts){if(out.candidates.size()>=opt.final_pairs)break;add(x.hint>0?"TERMINAL_HINT":"DISTINCT",x.ids);}
 // When the bounded strategy path could not evaluate a single non-KEEP
 // alternative, preserve a separately validated emergency decision.
 if(out.candidates.size()==1&&(s.stats.budget_exhausted||s.stats.completed==0)){try{auto a=emergency(o,s.virtual_draft_id,opt.evaluate_investment);if(!a.orders.empty()||!a.investments.empty()){(void)validate_preview(o,a,s.virtual_draft_id);PlanCandidate c;c.source="EMERGENCY";c.action=std::move(a);out.candidates.push_back(std::move(c));}}catch(const std::invalid_argument&){} }
 auto fin=Clock::now();std::optional<size_t> best,ordinary;
 for(size_t i=0;i<out.candidates.size();i++){auto& c=out.candidates[i];try{c.assessment=evaluate_plan(o,c.action,s.virtual_draft_id,s.risk_assumptions,ev,opt);if(!c.assessment.complete()){c.failure="final pair work limit";continue;}++out.compared;if(!c.jump&&(!ordinary||better(c,out.candidates[*ordinary],opt)))ordinary=i;if(!best||better(c,out.candidates[*best],opt))best=i;}catch(const std::exception& e){c.failure=e.what();}}
 if(best){out.chosen=*best;if(out.candidates[*best].jump){if(!ordinary){out.degraded=true;out.chosen=0;}else if(!better(out.candidates[*best],out.candidates[*ordinary],opt))out.chosen=*ordinary;}out.reason=out.candidates[out.chosen].assessment.complete()?"COARSE integrated comparison":"unverified jump rejected; KEEP";}
 else {out.degraded=true;out.chosen=0;for(size_t i=1;i<out.candidates.size();i++)if(!out.candidates[i].jump&&(out.candidates[i].source=="EMERGENCY"||out.candidates[i].linear.objective>out.candidates[out.chosen].linear.objective+1e-7))out.chosen=i;out.reason="no complete final pair; legal non-jump incumbent";}
 if(out.compared<2||!out.solver_feasible||s.stats.budget_exhausted||out.candidates[out.chosen].source=="EMERGENCY")out.degraded=true;
 out.final_ms=ms(fin);out.elapsed_ms=ms(start);return out;
}
std::string encode_plan(const PlannerResult& r){std::ostringstream s;s<<std::setprecision(16)<<std::boolalpha;auto& chosen=r.candidates.at(r.chosen);auto& d=r.strategy.stats;
 s<<"{\"wireVersion\":1,\"virtualDraftId\":"<<r.strategy.virtual_draft_id<<",\"source\":";quoted(s,chosen.source);s<<",\"reason\":";quoted(s,r.reason);s<<",\"degraded\":"<<r.degraded<<",\"selected\":";ids(s,chosen.selected);s<<",\"commandable\":";ids(s,r.strategy.optimization.commandable_fleets);s<<",\"orders\":[";bool first=true;
 for(auto& q:chosen.action.orders){if(!first)s<<',';first=false;unsigned kind=unsigned(chosen.action.kind);Id target=chosen.action.target;for(auto& p:r.strategy.operations)if(std::find(chosen.selected.begin(),chosen.selected.end(),p.package.id)!=chosen.selected.end()&&std::any_of(p.action.orders.begin(),p.action.orders.end(),[&](auto& x){return x.fleet==q.fleet;})){kind=unsigned(p.action.kind);target=p.action.target;break;}s<<"{\"fleet\":"<<q.fleet<<",\"policy\":"<<unsigned(q.policy)<<",\"kind\":"<<kind<<",\"targetId\":"<<target<<",\"jump\":"<<q.jump<<",\"target\":";if(q.target)point(s,*q.target);else s<<"null";s<<",\"patrol\":[";for(size_t i=0;i<q.patrol.size();i++){if(i)s<<',';point(s,q.patrol[i]);}s<<"]}";}
 s<<"],\"investments\":[";first=true;for(auto& i:chosen.action.investments){if(!first)s<<',';first=false;s<<"{\"fleet\":"<<i.fleet<<",\"virtualDraft\":"<<i.virtual_draft<<",\"mode\":"<<unsigned(i.mode)<<",\"reserveIds\":";ids(s,i.reserve_ids);s<<",\"purchaseProfiles\":";ids(s,i.purchase_profiles);s<<'}';}
 s<<"],\"diagnostics\":{\"generated\":"<<d.generated<<",\"attempted\":"<<d.attempted<<",\"coarseCompleted\":"<<d.completed<<",\"maxScope\":"<<d.max_scope<<",\"baselineCacheHits\":"<<d.baseline_cache_hits<<",\"budgetExhausted\":"<<d.budget_exhausted<<",\"finalCompared\":"<<r.compared<<",\"fallback\":"<<(!chosen.assessment.complete()||r.compared==0)<<",\"geometryUncertain\":"<<r.geometry_uncertain<<",\"solverCalled\":"<<r.solver_called<<",\"solverFeasible\":"<<r.solver_feasible<<",\"solverOptimal\":"<<r.solver_optimal<<",\"solverRetainedIncumbent\":"<<r.solver_retained_incumbent<<",\"solverStatus\":";quoted(s,r.solver_status);s<<",\"strategyMs\":"<<r.strategy_ms<<",\"solverMs\":"<<r.solver_ms<<",\"finalMs\":"<<r.final_ms<<",\"elapsedMs\":"<<r.elapsed_ms<<",\"tacticalWork\":"<<d.tactical_work<<",\"combatWork\":"<<d.combat_work<<",\"analysisWork\":"<<d.analysis_work<<",\"alternatives\":[";first=true;for(auto& c:r.candidates){if(!first)s<<',';first=false;s<<"{\"source\":";quoted(s,c.source);s<<",\"complete\":"<<c.assessment.complete()<<",\"selected\":";ids(s,c.selected);s<<",\"linear\":"<<c.linear.objective<<",\"value\":";if(c.assessment.complete())number(s,c.assessment.value);else s<<"null";s<<",\"failure\":";quoted(s,c.failure);s<<",\"scenarios\":[";for(unsigned k=0;k<2;k++){if(k)s<<',';auto& a=c.assessment.scenarios[k];s<<"{\"complete\":"<<a.complete<<",\"uncertain\":"<<a.uncertain<<",\"outcome\":"<<unsigned(a.outcome)<<",\"outcomeCause\":"<<unsigned(a.cause)<<",\"homePressure\":"<<a.home_pressure<<",\"terminalTime\":";number(s,a.terminal_time);s<<",\"cashDelta\":"<<a.cash_delta<<",\"assetDelta\":"<<a.asset_delta<<",\"tail\":"<<a.tail<<",\"value\":"<<a.value<<",\"tacticalWork\":"<<a.tactical_work<<",\"combatWork\":"<<a.combat_work<<",\"responseChanges\":"<<a.response_changes<<'}';}s<<"]}";}s<<"]},\"chosenIndex\":"<<r.chosen<<'}';return s.str();}
} // namespace fd
