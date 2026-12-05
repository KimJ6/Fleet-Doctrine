#pragma once
#include "fd/tactical.hpp"
namespace fd {
// Standalone diagnostic. Does not select orders or invoke HiGHS. Numeric wire
// documented by bridge/native-client.mjs. All data remains request-local.
std::vector<double> tactical_probe(const Observation&,TacticalOptions={},CombatOptions={});
}
