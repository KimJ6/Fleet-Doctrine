#pragma once
#include "fd/strategy.hpp"
#include <functional>
namespace fd {
struct PlannerOptions {
  StrategyOptions strategy; SolveOptions solver;
  unsigned final_pairs{4};
  std::uint64_t final_tactical_work{25000000}, final_combat_work{35000000}; // per scenario
  double switch_margin{15}, jump_margin{30}; bool evaluate_investment{true};
};
struct ScenarioAssessment {
  bool complete{}, uncertain{true}; Outcome outcome{Outcome::Unresolved}; OutcomeCause cause{OutcomeCause::None}; double terminal_time{inf};
  double cash_delta{}, asset_delta{}, tail{}, home_pressure{}, value{};
  std::uint64_t tactical_work{},combat_work{}; unsigned response_changes{};
};
struct PlanAssessment {
  std::array<ScenarioAssessment,2> scenarios; double value{};
  bool complete() const {return scenarios[0].complete&&scenarios[1].complete;}
};
struct PlanCandidate {
  std::string source; std::vector<Id> selected; OperationAlternative action; Value linear;
  PlanAssessment assessment; bool jump{}; std::string failure;
};
struct PlannerResult {
  StrategyResult strategy; std::vector<PlanCandidate> candidates; std::size_t chosen{};
  bool solver_called{}, solver_feasible{}, solver_optimal{}, solver_retained_incumbent{}, degraded{};
  std::string solver_status, reason; double solver_ms{}, strategy_ms{}, final_ms{}, elapsed_ms{};
  unsigned compared{}, geometry_uncertain{};
};
using Solver = std::function<SolveResult(const OptimizationInput&,const std::vector<Id>&,const SolveOptions&)>;
bool prefer_plan_candidate(const PlanCandidate&,const PlanCandidate&,const PlannerOptions& = {});
// Empty solver explicitly denotes a diagnostic no-HiGHS path.
PlannerResult plan_turn(const Observation&,const PlannerOptions& = {},const Solver& = {});
PlanAssessment evaluate_plan(const Observation&,const OperationAlternative&,Id virtual_draft_id,
 const std::vector<TacticalOrder>& common_risk,const CombatEvaluator&,const PlannerOptions&);
std::string encode_plan(const PlannerResult&);
} // namespace fd
