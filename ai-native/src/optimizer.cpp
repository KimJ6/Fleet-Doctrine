#include "fd/optimizer.hpp"
#include <algorithm>
#include <cmath>
#include <map>
#include <set>
#include <stdexcept>
#include <unordered_map>
#include <unordered_set>
namespace fd {
namespace {
void req(bool ok,const char* msg){if(!ok)throw std::invalid_argument(msg);}
std::set<Id> ids(const std::vector<Id>& v){std::set<Id> s(v.begin(),v.end());req(s.size()==v.size()&&!s.count(0),"duplicate/zero ID");return s;}
void check_input(const OptimizationInput& i){
  req(std::isfinite(i.cash)&&i.cash>=0&&std::isfinite(i.risk_weight)&&i.risk_weight>=0&&i.risk_weight<=1,"invalid budget/risk");
  req(std::isfinite(i.jump_cost_base)&&std::isfinite(i.jump_cost_risk)&&i.jump_cost_base>=0&&i.jump_cost_risk>=0,"invalid jump cost");
  auto fleets=ids(i.commandable_fleets), locked=ids(i.locked_fleets), reserves=ids(i.available_reserves); std::set<Id> pk;
  for(auto f:fleets)req(!locked.count(f),"locked fleet marked commandable");
  req(i.packages.size()<=4096,"model exceeds package limit");
  for(const auto& p:i.packages){req(p.id&&pk.insert(p.id).second,"duplicate package ID");req(std::isfinite(p.cost)&&p.cost>=0&&std::isfinite(p.base)&&std::isfinite(p.risk),"nonfinite package coefficient");
    for(auto f:ids(p.fleets))req(fleets.count(f)!=0,"package fleet is not commandable");
    for(auto r:ids(p.reserves))req(reserves.count(r)!=0,"package uses unavailable reserve");
    (void)ids(p.exclusive_effects);
  }
  for(auto [a,b]:i.incompatible_packages)req(a!=b&&pk.count(a)&&pk.count(b),"invalid conflict pair");
}
void add(Model& m,double l,double u,std::vector<Term> t){m.rows.push_back({l,u,std::move(t)});}
}
Model build_model(const OptimizationInput& i){
  check_input(i);Model m;const auto n=i.packages.size();m.jump_col=n;m.worst_col=n+1;
  std::map<Id,std::vector<Term>> frows,rrows,erows;std::unordered_map<Id,std::size_t> indices;
  for(auto f:i.commandable_fleets)frows[f]={};
  std::vector<Term> cash,slots,drafts,jumps,base,risk;
  for(std::size_t k=0;k<n;++k){const auto& p=i.packages[k];indices[p.id]=k;
    const bool enabled=(!p.declares_jump||i.allow_jump)&&p.cost<=i.cash&&p.new_ships<=i.free_slots&&p.draft_slots<=i.draft_slots;
    m.columns.push_back({0,enabled?1.0:0.0,(1-i.risk_weight)*p.base,true});
    for(auto f:p.fleets)frows[f].push_back({k,1});
    for(auto r:p.reserves)rrows[r].push_back({k,1});
    for(auto e:p.exclusive_effects)erows[e].push_back({k,1});
    if(p.cost)cash.push_back({k,p.cost});if(p.new_ships)slots.push_back({k,static_cast<double>(p.new_ships)});if(p.draft_slots)drafts.push_back({k,static_cast<double>(p.draft_slots)});
    if(p.declares_jump){jumps.push_back({k,-1});add(m,-inf,0,{{k,1},{m.jump_col,-1}});}
    if(p.base)base.push_back({k,-p.base});if(p.risk)risk.push_back({k,-p.risk});
  }
  m.columns.push_back({0,jumps.empty()||!i.allow_jump?0.0:1.0,-(1-i.risk_weight)*i.jump_cost_base,true});
  m.columns.push_back({-inf,inf,i.risk_weight,false});
  jumps.push_back({m.jump_col,1});add(m,-inf,0,std::move(jumps));
  for(auto& [_,t]:frows)add(m,1,1,std::move(t));
  for(auto& [_,t]:rrows)add(m,-inf,1,std::move(t));
  for(auto& [_,t]:erows)add(m,-inf,1,std::move(t));
  add(m,-inf,i.cash,std::move(cash));add(m,-inf,i.free_slots,std::move(slots));add(m,-inf,i.draft_slots,std::move(drafts));
  for(auto [a,b]:i.incompatible_packages)add(m,-inf,1,{{indices.at(a),1},{indices.at(b),1}});
  base.push_back({m.jump_col,i.jump_cost_base});base.push_back({m.worst_col,1});
  risk.push_back({m.jump_col,i.jump_cost_risk});risk.push_back({m.worst_col,1});
  add(m,-inf,0,std::move(base));add(m,-inf,0,std::move(risk));return m;
}
Value evaluate_selection(const OptimizationInput& i,const std::vector<Id>& selected){
  auto s=ids(selected);Value v;bool jump=false;for(const auto& p:i.packages)if(s.erase(p.id)){v.base+=p.base;v.risk+=p.risk;jump|=p.declares_jump;}
  req(s.empty(),"unknown selected package");if(jump){v.base-=i.jump_cost_base;v.risk-=i.jump_cost_risk;}
  v.objective=(1-i.risk_weight)*v.base+i.risk_weight*std::min(v.base,v.risk);return v;
}
bool feasible_columns(const Model& m,const std::vector<double>& v,double tol){
  if(v.size()!=m.columns.size()||!std::isfinite(tol)||tol<0)return false;
  for(std::size_t k=0;k<v.size();++k){const auto& c=m.columns[k];if(!std::isfinite(v[k])||v[k]<c.lower-tol||v[k]>c.upper+tol||(c.integer&&std::abs(v[k]-std::round(v[k]))>tol))return false;}
  for(const auto& row:m.rows){double sum=0;for(auto t:row.terms){if(t.col>=v.size())return false;sum+=t.coefficient*v[t.col];}if(!std::isfinite(sum)||sum<row.lower-tol||sum>row.upper+tol)return false;}return true;
}
std::vector<double> selection_columns(const OptimizationInput& i,const Model& m,const std::vector<Id>& selected){
  auto s=ids(selected);std::vector<double> v(m.columns.size());bool jump=false;
  for(std::size_t k=0;k<i.packages.size();++k)if(s.erase(i.packages[k].id)){v[k]=1;jump|=i.packages[k].declares_jump;}
  req(s.empty(),"unknown selected package");v[m.jump_col]=jump?1:0;auto val=evaluate_selection(i,selected);v[m.worst_col]=std::min(val.base,val.risk);req(feasible_columns(m,v),"infeasible selected packages");return v;
}
OptimizationInput make_smoke_input(unsigned count,unsigned targets){
  req(count>0&&count<=64&&targets>0&&targets<=32,"smoke dimensions");OptimizationInput i;i.cash=300;i.free_slots=12;i.draft_slots=1;i.jump_cost_base=20;i.jump_cost_risk=20;
  Id next=1;for(unsigned f=1;f<=count;++f){i.commandable_fleets.push_back(f);i.packages.push_back({next++,{f},{},{},0,0,0,false,0,0});
    for(unsigned z=1;z<=targets;++z){double gain=100.0-3.0*std::abs(static_cast<int>(f)-static_cast<int>(z));i.packages.push_back({next++,{f},{},{1000+z},0,0,0,false,gain,gain-10});}}
  // These are synthetic alternatives, not gameplay-derived coefficients.
  if(count>=2)i.packages.push_back({next++,{1,2},{},{1001},0,0,0,false,240,205});
  i.packages.push_back({next++,{}, {}, {2000},120,4,1,false,160,110});
  return i;
}
} // namespace fd
