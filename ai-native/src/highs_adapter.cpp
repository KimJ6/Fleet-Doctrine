#include "fd/optimizer.hpp"
#include "Highs.h"
#include <algorithm>
#include <chrono>
#include <cmath>
#include <limits>
#include <stdexcept>
namespace fd {
SolveResult solve_highs(const OptimizationInput& input,const std::vector<Id>& incumbent,const SolveOptions& opt){
  using Clock=std::chrono::steady_clock;const auto started=Clock::now();
  const auto m=build_model(input);
  if(opt.max_nodes==0||!std::isfinite(opt.rel_gap)||opt.rel_gap<0||!std::isfinite(opt.time_limit)||opt.time_limit<=0)throw std::invalid_argument("invalid solve limits");
  // Retain a validated feasible starting plan independently of solver state.
  const auto start=selection_columns(input,m,incumbent);
  SolveResult result{incumbent,true,false,true,evaluate_selection(input,incumbent),"incumbent",0};
  auto finish=[&]{result.elapsed_ms=std::chrono::duration<double,std::milli>(Clock::now()-started).count();return result;};
  try{
    Highs highs;
    auto option=[&](const char* name,auto value){if(highs.setOptionValue(name,value)==HighsStatus::kError)throw std::runtime_error(std::string("unsupported HiGHS option: ")+name);};
    option("output_flag",false);option("threads",1);option("parallel","off");option("random_seed",0);option("presolve","on");
    option("mip_max_nodes",static_cast<HighsInt>(opt.max_nodes));option("mip_rel_gap",opt.rel_gap);option("time_limit",opt.time_limit);
    HighsModel hm;auto& lp=hm.lp_;lp.num_col_=static_cast<HighsInt>(m.columns.size());lp.num_row_=static_cast<HighsInt>(m.rows.size());lp.sense_=ObjSense::kMaximize;
    auto bound=[](double v){return std::isinf(v)?(v<0?-kHighsInf:kHighsInf):v;};
    for(const auto& c:m.columns){lp.col_lower_.push_back(bound(c.lower));lp.col_upper_.push_back(bound(c.upper));lp.col_cost_.push_back(c.objective);lp.integrality_.push_back(c.integer?HighsVarType::kInteger:HighsVarType::kContinuous);}
    auto& a=lp.a_matrix_;a.format_=MatrixFormat::kRowwise;a.num_col_=lp.num_col_;a.num_row_=lp.num_row_;a.start_.clear();a.start_.push_back(0);
    for(const auto& row:m.rows){lp.row_lower_.push_back(bound(row.lower));lp.row_upper_.push_back(bound(row.upper));for(auto t:row.terms){a.index_.push_back(static_cast<HighsInt>(t.col));a.value_.push_back(t.coefficient);}a.start_.push_back(static_cast<HighsInt>(a.value_.size()));}
    if(highs.passModel(std::move(hm))==HighsStatus::kError){result.status="passModel error; retained incumbent";return finish();}
    HighsSolution warm;warm.col_value=start;warm.value_valid=true;
    // A warm start may be rejected by the solver; the independent copy remains valid.
    const auto warm_status=highs.setSolution(warm);(void)warm_status;
    const auto run=highs.run();const auto status=highs.getModelStatus();
    result.status=highs.modelStatusToString(status);
    if(run==HighsStatus::kError){result.status+="; retained incumbent";return finish();}
    const auto& sol=highs.getSolution();
    if(!sol.value_valid||highs.getInfo().primal_solution_status!=kSolutionStatusFeasible||sol.col_value.size()!=m.columns.size()){result.status+="; no valid primal, retained incumbent";return finish();}
    std::vector<Id> picked;for(std::size_t k=0;k<input.packages.size();++k){const auto x=sol.col_value[k];if(!std::isfinite(x)||std::abs(x-std::round(x))>1e-5||x<-1e-5||x>1+1e-5){result.status+="; noninteger primal, retained incumbent";return finish();}if(x>0.5)picked.push_back(input.packages[k].id);}
    // Reconstruct from discrete selections and independently enforce all constraints.
    try{(void)selection_columns(input,m,picked);}catch(const std::exception&){result.status+="; invalid decoded plan, retained incumbent";return finish();}
    const auto value=evaluate_selection(input,picked);
    if(value.objective>result.value.objective+1e-7){result.selected=std::move(picked);result.value=value;result.used_incumbent=false;}
    result.optimal=status==HighsModelStatus::kOptimal&&std::abs(value.objective-result.value.objective)<=1e-6;
    return finish();
  }catch(const std::exception& e){result.status=std::string("solver exception; retained incumbent: ")+e.what();return finish();}
}
} // namespace fd
