#pragma once
#include "fd/tactical.hpp"
#include "fd/optimizer.hpp"
#include "fd/economy.hpp"
#include <map>
namespace fd {
enum class DemandKind { Expand, Contest, Defend, Assault, HomeDefense, HomeAssault, Repair, Rebuild, Hold, Mixed };
struct Demand { DemandKind kind{}; Id target{}; Vec3 position; double urgency{}, opportunity{}; };
enum class InvestmentMode { Reinforce, Draft, Stage };
struct Investment { InvestmentMode mode{}; Id fleet{}; bool virtual_draft{}; std::vector<Id> reserve_ids, purchase_profiles; };
struct OperationAlternative {
  Id id{}; DemandKind kind{}; Id target{}; std::vector<TacticalOrder> orders; std::vector<Investment> investments;
  double screen{}; bool keep{};
};
struct EvaluatedOperation { OperationAlternative action; Package package; std::vector<Id> affected_actors,affected_zones; bool uncertain{true}; unsigned scoped_actors{}; std::array<Outcome,2> home_hint{}; std::array<double,2> home_time{inf,inf}; };
// Detached preview only. Generated actor/fleet IDs never cross authority boundary.
struct OperationPreview { Observation world; std::vector<TacticalOrder> orders; std::vector<DeploymentPreview> deployments; std::map<Id,double> inactive; double cost{}; unsigned purchased{}; };
struct StrategyOptions {
  double combat_horizon{60}, value_horizon{180}, asset_weight{1.0}, economic_weight{.35}, risk_weight{.4};
  unsigned max_packages{96}, max_evaluations{24}, max_joint_members{4}; // cap representative search, not a game rule
  std::uint64_t max_tactical_work{100000000},max_combat_work{180000000},max_analysis_work{100000000};
  double tactical_step{3},combat_step{3};
  bool evaluate_investment{true};
};
struct StrategyStats {unsigned generated{},attempted{},completed{},rejected{},incomplete{},budget_skipped{},baseline_cache_hits{},max_scope{};std::uint64_t tactical_work{},combat_work{},analysis_work{};bool budget_exhausted{};};
struct StrategyResult {
  std::vector<Demand> demands; std::vector<TacticalOrder> risk_assumptions;
  std::vector<EvaluatedOperation> operations; OptimizationInput optimization;
  std::vector<Id> keep_selection,greedy_selection; StrategyStats stats;
  bool baseline_complete{}; Id virtual_draft_id{};
};
// All input is public B0/own state. No authority mutation or actual purchases.
// Complete evaluated alternatives only; KEEP is a common reference of value 0.
StrategyResult build_strategy(const Observation&, StrategyOptions={}, const CombatEvaluator* evaluator=nullptr);
OperationPreview preview_operation(const Observation&,const OperationAlternative&,Id virtual_draft_id);
// Discounted option to complete an existing partial draft; does not create ships.
double draft_option_value(const Observation&,double cash,double elapsed,double horizon);
// Validate all model rows then merge current-turn executable action descriptions.
// Preview and full integrated re-evaluation still needed before live execution.
OperationAlternative combine_selection(const StrategyResult&,const std::vector<Id>& selected);
} // namespace fd
