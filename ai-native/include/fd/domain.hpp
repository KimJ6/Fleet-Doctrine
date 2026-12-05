#pragma once
#include <array>
#include <cstddef>
#include <cstdint>
#include <limits>
#include <optional>
#include <string>
#include <vector>

namespace fd {
using Id = std::uint32_t; // Request-local string-table index; zero = absent.
constexpr double inf = std::numeric_limits<double>::infinity();
constexpr std::uint32_t wire_version = 4;
constexpr std::uint32_t wire_magic = 0x46444149; // FDAI
struct Vec3 { double x{}, y{}, z{}; };
struct Quat { double x{}, y{}, z{}, w{1}; }; // JS x,y,z,w; GLM constructed w,x,y,z.
struct Bounds { Vec3 min, max; };
enum class Team : unsigned { None, Enemy, Ally };
enum class Life : unsigned { Unknown, Forming, Ready, Active, Destroyed };
enum class Policy : unsigned { Unknown, Column, Line, Breakthrough, PointDefense };
enum class JumpPhase : unsigned { Unknown, Declared, Charging, InTransit, Arriving, ReturnPending, ReturnWait, ArrivalPending, ActivationPending, DeparturePending };
enum class ZoneType : unsigned { Normal=1, Enhanced, Home };
enum class ReserveState : unsigned { Owned=1, Assigned };
struct Rules {
  double victory{}, capture_normal{}, capture_enhanced{}, capture_home{};
  double enhanced_shield_multiplier{}, home_shield_multiplier{}, enhanced_combat_efficiency{}, home_combat_efficiency{};
  double zone_income{}, home_base{}, owned_factor{}, peak_factor{}, shield_rate{}, hull_rate{}, repair_delay{};
  unsigned max_owned{}, min_fleet{};
  double dt{}, turn_seconds{}, score_interval{}, score_phase_ticks{}, cruise_factor{};
  Bounds command, movement;
  Vec3 grid_origin; double grid_spacing{};
  double formation_spacing{4}, column_stop{12}, line_stop{24}, jump_departure{20}, jump_arrival{5}, jump_active{7.6}, jump_spacing{8};
  double spawn_spacing{4}, spawn_search_depth{48};
};
struct Maneuver {
  // NaN means not supplied. Do not silently reinterpret units.
  double vertical_speed{}, pitch_radians{}, yaw_rate{}, yaw_accel{}, pitch_rate{}, pitch_accel{}, forward_accel{}, brake_decel{}, aux_speed{};
};
struct Mount {
  Id id{}; bool fixed{}; unsigned muzzles{}; double range{}, dps{};
  std::vector<std::vector<Vec3>> groups;
  std::vector<Vec3> origins;
  std::vector<double> lookup; // legacy approximate lookup, not used as exact fire arcs
  std::vector<std::vector<Vec3>> pose_origins; // same group/muzzle indexing, optional
};
struct Profile { Id id{}; double price{}, hp{}, shield{}, speed{}, radius{}; Maneuver maneuver; bool uncertain{}; std::vector<Mount> mounts; std::vector<Bounds> hull_boxes; };
struct Ship {
  Id id{}, profile{}; Vec3 position; std::optional<Quat> rotation; std::optional<Vec3> velocity;
  double hp{}, shield{}; bool active{}, charging{}; std::optional<double> last_damage;
};
struct Jump {
  Id phase{}; unsigned turn{}; std::optional<Vec3> destination, origin; bool return_only{}; JumpPhase kind{}; Policy policy{};
  Policy previous_policy{}; std::optional<Vec3> previous_move, previous_defense; std::vector<Vec3> previous_patrol; unsigned previous_patrol_index{};
};
struct Encounter {
  Policy policy{}; Id enemy{}, breakthrough_phase{}; bool line_engaged{}; std::optional<Vec3> breakthrough_exit;
};
struct Fleet {
  Id id{}; Team team{}; Life life{}; bool locked{}, draft{}; Policy policy{};
  Vec3 position; std::optional<Quat> rotation; std::optional<Vec3> velocity, observed_velocity, move, defense_point;
  std::optional<Jump> jump; std::optional<Encounter> encounter;
  unsigned patrol_index{}; std::vector<Vec3> patrol;
  std::optional<Vec3> line_start, line_end; std::vector<Ship> ships;
};
struct Zone {
  Id id{}; ZoneType type{}; Team affinity{}, owner{}, claimant{};
  double progress{}; bool capture_active{}, income_active{}; unsigned own_occupancy{}, other_occupancy{}; Bounds box; Vec3 center;
};
struct Reserve { Id id{}, profile{}, fleet{}; ReserveState state{}; };
struct Staged { Id id{}, profile{}, fleet{}; double hp{}, shield{}; };
struct JumpNotice { Id fleet{}; Team team{}; Vec3 destination; Policy policy{}; unsigned turn{}; };
struct Observation {
  unsigned turn{}; double time{}; bool allow_jump{};
  Rules rules;
  std::array<double,2> scores{}, peaks{}; // Enemy, Ally
  std::vector<Profile> profiles; std::vector<Fleet> fleets; std::vector<Zone> zones;
  std::vector<Reserve> reserves; std::vector<Staged> staged; std::vector<Id> owned_ids;
  std::vector<JumpNotice> jump_notices;
};
struct DecodeError { std::string message; };
// All values are copied. IDs are request-local; never persist them as game IDs.
Observation decode_observation(const double* data, std::size_t size, unsigned id_count);
void validate_observation(const Observation& observation, unsigned id_count);
} // namespace fd
