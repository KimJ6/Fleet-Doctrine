#pragma once
#include "fd/domain.hpp"
#include <cstddef>
#include <vector>
#include <utility>
namespace fd {
// Generic, already evaluated package. No combat evaluation happens in this layer.
struct Package {
  Id id{};
  std::vector<Id> fleets, reserves, exclusive_effects;
  double cost{}; unsigned new_ships{}, draft_slots{};
  bool declares_jump{};
  double base{}, risk{};
};
struct OptimizationInput {
  std::vector<Id> commandable_fleets, locked_fleets, available_reserves;
  // Locked fleets are fixed outside the MILP; their continuation and costs are
  // accounted globally. Packages containing a locked fleet are rejected here.
  std::vector<Package> packages;
  std::vector<std::pair<Id,Id>> incompatible_packages;
  double cash{}, jump_cost_base{}, jump_cost_risk{}, risk_weight{0.4};
  unsigned free_slots{}, draft_slots{}; bool allow_jump{true};
};
struct Column { double lower{}, upper{}, objective{}; bool integer{}; };
struct Term { std::size_t col{}; double coefficient{}; };
struct Row { double lower{}, upper{}; std::vector<Term> terms; };
struct Model { std::vector<Column> columns; std::vector<Row> rows; std::size_t jump_col{}, worst_col{}; };
struct Value { double base{}, risk{}, objective{}; };
Model build_model(const OptimizationInput& input);
Value evaluate_selection(const OptimizationInput& input, const std::vector<Id>& selected);
// Produces actual model columns, or throws if illegal. w is computed from both scenario totals.
std::vector<double> selection_columns(const OptimizationInput& input,const Model& model,const std::vector<Id>& selected);
bool feasible_columns(const Model& model,const std::vector<double>& values,double tol=1e-7);
struct SolveOptions { unsigned max_nodes{2000}; double rel_gap{0.02}, time_limit{2.0}; };
struct SolveResult { std::vector<Id> selected; bool feasible{}, optimal{}, used_incumbent{}; Value value{}; std::string status; double elapsed_ms{}; };
SolveResult solve_highs(const OptimizationInput& input,const std::vector<Id>& incumbent,const SolveOptions& options={});
OptimizationInput make_smoke_input(unsigned fleet_count=3,unsigned targets=3);
} // namespace fd
