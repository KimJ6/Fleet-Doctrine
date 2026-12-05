#pragma once
#include "fd/geometry.hpp"
#include <unordered_map>
namespace fd {
// Planned/assumed trajectory, NOT a game command. Time is relative to B0.
// An actor is unique across the entire forecast, even on consecutive legs.
// Absent gaps preserve remaining HP/shield; no firing or blocking while absent.
struct MotionLeg {
  double start{},end{}; Vec3 from,to; std::optional<Quat> rotation_from,rotation_to;
  bool present{true}, charging{};
};
struct CombatActor {
  Id id{},fleet{},profile{}; Team team{}; double hp{},shield{};
  std::vector<MotionLeg> legs;
  std::optional<double> last_damage; // absolute game time, absent = unknown
};
struct ContactWindow { double start{},end{}; };
// Broad-phase centre distance windows for piecewise-linear present tracks.
// Includes conservative muzzle offset / hull radius; not a guaranteed shot.
std::vector<ContactWindow> potential_contact_windows(const CombatActor&,const Profile&,const CombatActor&,const Profile&);
struct SettlementInput { Rules rules; double start_time{}; std::vector<Zone> zones; };
struct EngagementInput { double horizon{}; std::vector<CombatActor> actors; std::optional<SettlementInput> settlement; };
struct CombatOptions {
  double max_step{3}; unsigned target_limit{6};
  std::uint64_t max_work{25000000};
};
struct CombatStats { std::uint64_t work{},steps{},aim_queries{},ray_tests{},candidate_pairs{},deaths{},rate_cache_hits{}; bool target_truncated{}; };
struct CombatShipResult { Id id{},fleet{}; Team team{}; double hp{},shield{},damage_given{},death_time{inf}; double hp_repaired{},shield_repaired{}; };
struct ZoneEvent { double time{}; Id zone{}; Team owner{},claimant{}; double progress{}; unsigned own_present{},other_present{}; bool income_active{},capture_active{}; };
struct CombatResult {
  bool complete{},uncertain{}; double end_time{}; CombatStats stats;
  std::vector<CombatShipResult> ships;
  std::vector<ZoneEvent> zone_events; std::vector<Zone> final_zones;
};
struct CombatPair { CombatResult base,risk; bool complete() const {return base.complete&&risk.complete;} };
// Conservative swept bounds cluster possible interacting actors. One actor has
// one component across all legs; no reset of HP at later encounters. May merge
// disconnected encounters deliberately. Caller MUST include possible blockers.
std::vector<std::vector<Id>> engagement_components(const EngagementInput&,const std::vector<Profile>&);
EngagementInput stationary_engagement(const Observation&,double horizon);
class CombatEvaluator {
  std::vector<Profile> profiles_;
  std::vector<DirectionalFirepowerProfile> tables_;
  std::unordered_map<Id,std::size_t> index_;
public:
  explicit CombatEvaluator(const std::vector<Profile>&);
  const std::vector<DirectionalFirepowerProfile>& tables() const {return tables_;}
  CombatResult evaluate(const EngagementInput&,Scenario,CombatOptions={}) const;
  CombatPair evaluate_pair(const EngagementInput&,CombatOptions={}) const;
};
} // namespace fd
