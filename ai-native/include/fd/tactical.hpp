#pragma once
#include "fd/combat.hpp"
namespace fd {
// Only current-turn orders. Opponent orders are never read from hidden state.
// An absent order means KEEP. A supplied order replaces the current route.
struct TacticalOrder {
  Id fleet{}; Policy policy{Policy::Unknown}; std::optional<Vec3> target;
  std::vector<Vec3> patrol; bool jump{};
};
// Preview of an existing own reserve/staged deployment, NOT authority to deploy.
// Active at its actual spawn, follows the fleet independently until reaching slot.
struct DeploymentPreview { Id asset{},fleet{}; Vec3 spawn; std::optional<Quat> rotation; };
enum class TacticalEventKind { PatrolAdvance, LineEngaged, BreakthroughStart, BreakthroughEnd, CollisionHold, Join, JumpCharge, JumpDeparture, JumpArrival, JumpReturn, JumpWaiting };
struct TacticalEvent { double time{}; Id fleet{},asset{}; TacticalEventKind kind{}; };
struct TacticalOptions { double horizon{60}, step{2}; bool infer_opponent_velocity{true}; std::uint64_t max_work{25000000}; std::vector<TacticalOrder> public_opponent_assumptions; };
struct TacticalForecast { EngagementInput engagement; std::vector<TacticalEvent> events; bool approximate{true}; unsigned collision_holds{},unresolved_jumps{},unjoined{}; std::uint64_t work{}; };
// Prescribed motion approximation: no control of the actual game, no future
// purchases or hidden opponent orders. Rebuild from B0 for a new alternative.
TacticalForecast forecast_tactics(const Observation&,const std::vector<TacticalOrder>& = {},const std::vector<DeploymentPreview>& = {},TacticalOptions={});
} // namespace fd
