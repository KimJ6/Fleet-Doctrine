#pragma once
#include "fd/domain.hpp"
#include <array>
namespace fd {
namespace geom {
Vec3 add(Vec3,Vec3); Vec3 sub(Vec3,Vec3); Vec3 mul(Vec3,double); double dot(Vec3,Vec3); double length(Vec3); Vec3 unit(Vec3);
Quat normalized(Quat); Vec3 rotate(Quat,Vec3); Vec3 inverse_rotate(Quat,Vec3); Quat interpolate(Quat,Quat,double);
// Ray segment parameter in [0,1]; absent on miss. Bounds are ship-local.
std::optional<double> segment_box(Vec3 a,Vec3 b,const Bounds& box);
std::optional<double> segment_sphere(Vec3 a,Vec3 b,double radius);
}
struct AimBin { std::array<int,3> groups{-1,-1,-1}; };
struct MountTable { std::array<AimBin,312> bins; };
struct DirectionalFirepowerProfile {
  Id profile{}; std::vector<MountTable> mounts;
  // Distances sample the centre-to-centre ray, including range boundaries.
  std::vector<double> distances;
  std::vector<double> dps; // distance-major, then elevation*24+azimuth
  bool approximate{true}, missing_geometry{};
};
struct MuzzleRay { Vec3 origin; double dps{}; };
struct AimResult { std::vector<MuzzleRay> rays; double dps{}; bool uncertain{}; };
enum class Scenario { Base, Risk };
unsigned direction_bin(Vec3 local);
Vec3 bin_direction(unsigned bin);
// Table is immutable for a profile revision. Never use its approximate DPS to
// declare a physical impossibility. Actual query checks per-muzzle range/hull.
DirectionalFirepowerProfile build_directional_profile(const Profile& p);
AimResult aim_mount(const Profile& p,const Mount& m,const MountTable& table,
  Vec3 position,std::optional<Quat> rotation,Vec3 target,Team team,Scenario scenario);
// First contact with another hull in world coordinates; sphere fallback only
// where collider is missing. Own hull is handled separately at muzzle exit.
std::optional<double> hull_contact(const Profile&,Vec3 position,std::optional<Quat>,Vec3 start,Vec3 end);
} // namespace fd
