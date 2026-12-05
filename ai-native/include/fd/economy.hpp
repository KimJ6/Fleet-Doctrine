#pragma once
#include "fd/combat.hpp"
#include <array>
namespace fd {
// Enemy = index 0, Ally = index 1. The authoritative score is also cash.
enum class Outcome { Unresolved, EnemyWin, AllyWin, Draw };
enum class OutcomeCause { None, Home, Score };
struct EconomicResult {
  std::array<double,2> cash{}, income{}, peaks{};
  Outcome outcome{Outcome::Unresolved}; OutcomeCause cause{OutcomeCause::None}; double terminal_time{inf};
};
// Full zone timeline only. Stops at HOME capture before same-time score tick.
// No inferred future win from the extrapolated economic tail.
EconomicResult settle_economy(const Observation&,const CombatResult&,
  std::array<double,2> spending={},std::array<bool,2> current_turn_jump={});
double asset_value(const Profile&,double hp,double shield);
// Additive per-zone approximation for package deltas, NOT full faction income.
// Uses fixed score tick phase, includes local owned bonus, excludes shared peak,
// home base/penalty, and extrapolates only the final income rate to value_horizon.
double local_zone_value(const Observation&,const CombatResult&,double value_horizon);
double current_jump_cost(const Observation&,Team);
} // namespace fd
