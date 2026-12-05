#pragma once
#include "fd/domain.hpp"
namespace fd {
struct FleetSummary { Id id{}; Team team{}; unsigned active{}, firing{}, charging{}; double hp{}, shield{}, nominal_dps{}, max_range{}; };
struct Arrival { Id fleet{}, zone{}; double anchor_eta{inf}; bool approximate{true}; };
struct Battlefield { std::vector<FleetSummary> fleets;std::vector<Arrival> arrivals; };
// Movement-only estimate to anchor's nearest point in the zone, not capture/engagement ETA.
Battlefield analyze_battlefield(const Observation& observation);
} // namespace fd
