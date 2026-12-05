#include "fd/geometry.hpp"
#include <algorithm>
#include <cmath>
#include <numbers>
#include <stdexcept>
#ifdef FD_USE_GLM
#include <glm/glm.hpp>
#include <glm/gtc/quaternion.hpp>
#endif
namespace fd::geom {
Vec3 add(Vec3 a,Vec3 b){return {a.x+b.x,a.y+b.y,a.z+b.z};}
Vec3 sub(Vec3 a,Vec3 b){return {a.x-b.x,a.y-b.y,a.z-b.z};}
Vec3 mul(Vec3 a,double b){return {a.x*b,a.y*b,a.z*b};}
double dot(Vec3 a,Vec3 b){return a.x*b.x+a.y*b.y+a.z*b.z;}
double length(Vec3 a){return std::sqrt(dot(a,a));}
Vec3 unit(Vec3 a){double n=length(a);return n>1e-12?mul(a,1/n):Vec3{};}
Quat normalized(Quat q){double n=std::hypot(std::hypot(q.x,q.y),std::hypot(q.z,q.w));if(!(n>1e-12)||!std::isfinite(n))throw std::invalid_argument("invalid rotation");return {q.x/n,q.y/n,q.z/n,q.w/n};}
Vec3 rotate(Quat q,Vec3 v){q=normalized(q);
#ifdef FD_USE_GLM
  auto r=glm::dquat(q.w,q.x,q.y,q.z)*glm::dvec3(v.x,v.y,v.z);return {r.x,r.y,r.z};
#else
  auto cross=[](Vec3 a,Vec3 b){return Vec3{a.y*b.z-a.z*b.y,a.z*b.x-a.x*b.z,a.x*b.y-a.y*b.x};};Vec3 u{q.x,q.y,q.z};auto t=mul(cross(u,v),2);return add(v,add(mul(t,q.w),cross(u,t)));
#endif
}
Vec3 inverse_rotate(Quat q,Vec3 v){return rotate({-q.x,-q.y,-q.z,q.w},v);}
Quat interpolate(Quat a,Quat b,double t){a=normalized(a);b=normalized(b);if(a.x*b.x+a.y*b.y+a.z*b.z+a.w*b.w<0)b={-b.x,-b.y,-b.z,-b.w};return normalized({a.x+(b.x-a.x)*t,a.y+(b.y-a.y)*t,a.z+(b.z-a.z)*t,a.w+(b.w-a.w)*t});}
std::optional<double> segment_box(Vec3 a,Vec3 b,const Bounds& box){double lo=0,hi=1;const double av[]={a.x,a.y,a.z},bv[]={b.x,b.y,b.z},mn[]={box.min.x,box.min.y,box.min.z},mx[]={box.max.x,box.max.y,box.max.z};for(int k=0;k<3;k++){double d=bv[k]-av[k];if(std::abs(d)<1e-12){if(av[k]<mn[k]||av[k]>mx[k])return {};continue;}double l=(mn[k]-av[k])/d,h=(mx[k]-av[k])/d;if(l>h)std::swap(l,h);lo=std::max(lo,l);hi=std::min(hi,h);if(lo>hi)return {};}return lo;}
std::optional<double> segment_sphere(Vec3 a,Vec3 b,double radius){auto d=sub(b,a);double c=dot(a,a)-radius*radius;if(c<=0)return 0;double A=dot(d,d),B=dot(a,d);if(A<1e-12)return {};double disc=B*B-A*c;if(disc<0)return {};double t=(-B-std::sqrt(disc))/A;if(t<0||t>1)return {};return t;}
}
namespace fd {
using namespace geom;
constexpr double pi=std::numbers::pi;
unsigned direction_bin(Vec3 v){v=unit(v);int az=static_cast<int>(std::lround(std::atan2(v.x,v.z)*12/pi));az=(az%24+24)%24;int el=std::clamp(static_cast<int>(std::lround(std::asin(std::clamp(v.y,-1.,1.))*12/pi))+6,0,12);return el*24+az;}
Vec3 bin_direction(unsigned i){double e=(static_cast<int>(i/24)-6)*pi/12,a=(i%24)*pi/12;return {std::sin(a)*std::cos(e),std::sin(e),std::cos(a)*std::cos(e)};}
namespace {
Vec3 origin(const Mount& m,int g,unsigned i){if(g>=0&&!m.pose_origins.empty())return m.pose_origins[g][i];if(i<m.origins.size())return m.origins[i];return {};}
// Ignore only short immediate exit from the mounting surface. Collider is a
// coarse hull proxy; actual rig safety also checks moving parts.
bool self_blocked(const Profile& p,Vec3 a,Vec3 b){auto d=unit(sub(b,a));if(length(d)<1e-12)return true;Vec3 start=add(a,mul(d,.08));if(p.hull_boxes.empty()){
    // Neutral origin may lie within a broad sphere; do not treat the sphere
    // as a solid accurate hull in this case (would suppress every such gun).
    return length(a)>p.radius && segment_sphere(start,b,p.radius*.8).has_value();}
  for(const auto& box:p.hull_boxes) { if(segment_box(start,b,box))return true; }
  return false;
}
}
AimResult aim_mount(const Profile& p,const Mount& m,const MountTable& table,Vec3 pos,std::optional<Quat> rotation,Vec3 target,Team team,Scenario scenario){
  AimResult best;best.uncertain=p.uncertain||p.hull_boxes.empty()||m.groups.empty()||m.origins.empty()||(!m.fixed&&m.pose_origins.empty())||!rotation;
  auto delta=sub(target,pos);if(length(delta)<1e-8||m.muzzles==0)return best;
  if(!rotation||m.groups.empty()){
    // Explicit uncertainty, not an invented all-direction exact profile.
    double frac=m.fixed?(scenario==Scenario::Risk&&team==Team::Ally?1.:0.):(scenario==Scenario::Base?.5:(team==Team::Enemy?.25:1.));
    if(length(delta)<=m.range&&frac>0){best.dps=m.dps*frac;best.rays.push_back({pos,best.dps});}return best;
  }
  auto local=inverse_rotate(*rotation,delta);const auto& candidates=table.bins[direction_bin(local)].groups;
  // Coarse samples are aimability estimates, not actual 0.995 firing checks.
  // Fixed guns have exact authored directions; turret samples use 30 degrees
  // as the legacy approximation. No guarantee of safe intermediate rotations.
  const double threshold=m.fixed?.995:std::cos(pi/6);
  for(int g:candidates){if(g<0)continue;AimResult a;a.uncertain=best.uncertain||!m.fixed;
    for(unsigned i=0;i<m.muzzles;++i){auto o=origin(m,g,i),to=sub(local,o);double r=length(to);if(r<=1e-8||r>m.range||dot(unit(to),unit(m.groups[g][i]))<threshold||self_blocked(p,o,local))continue;
      double d=m.dps/m.muzzles;a.dps+=d;a.rays.push_back({add(pos,rotate(*rotation,o)),d});}
    if(a.dps>best.dps)best=std::move(a);
  }return best;
}
DirectionalFirepowerProfile build_directional_profile(const Profile& p){
  auto finite=[](Vec3 v){return std::isfinite(v.x)&&std::isfinite(v.y)&&std::isfinite(v.z);};
  if(!std::isfinite(p.radius)||p.radius<=0||p.hull_boxes.size()>9||p.mounts.size()>128)throw std::invalid_argument("invalid profile geometry");
  for(const auto& b:p.hull_boxes)if(!finite(b.min)||!finite(b.max)||b.min.x>=b.max.x||b.min.y>=b.max.y||b.min.z>=b.max.z)throw std::invalid_argument("invalid hull box");
  for(const auto& m:p.mounts){
    if(!m.muzzles||m.muzzles>1024||!std::isfinite(m.range)||m.range<=0||!std::isfinite(m.dps)||m.dps<0||m.groups.size()>256||(!m.origins.empty()&&m.origins.size()!=m.muzzles)||(!m.pose_origins.empty()&&m.pose_origins.size()!=m.groups.size()))throw std::invalid_argument("invalid mount geometry");
    for(auto v:m.origins)if(!finite(v))throw std::invalid_argument("invalid origin");
    for(const auto& g:m.groups){if(g.size()!=m.muzzles)throw std::invalid_argument("invalid direction group");for(auto v:g)if(!finite(v)||length(v)<1e-8)throw std::invalid_argument("invalid direction");}
    for(const auto& g:m.pose_origins){if(g.size()!=m.muzzles)throw std::invalid_argument("invalid origin group");for(auto v:g)if(!finite(v))throw std::invalid_argument("invalid pose origin");}
  }
  DirectionalFirepowerProfile t;t.profile=p.id;t.missing_geometry=p.uncertain||p.hull_boxes.empty();t.mounts.resize(p.mounts.size());t.distances={8,16,24};
  for(const auto& m:p.mounts){t.distances.push_back(m.range);t.missing_geometry|=m.groups.empty()||m.origins.empty()||(!m.fixed&&m.pose_origins.empty());}
  std::sort(t.distances.begin(),t.distances.end());t.distances.erase(std::unique(t.distances.begin(),t.distances.end()),t.distances.end());
  for(unsigned k=0;k<p.mounts.size();++k){const auto& m=p.mounts[k];for(unsigned b=0;b<312;++b){auto dir=bin_direction(b);std::vector<std::pair<double,int>> rank;rank.reserve(m.groups.size());
      for(unsigned g=0;g<m.groups.size();++g){double value=0;auto target=mul(dir,m.range*.75);for(unsigned i=0;i<m.groups[g].size();++i){auto o=origin(m,static_cast<int>(g),i);auto v=m.groups[g][i];double c=dot(unit(sub(target,o)),unit(v));bool aligned=c>=(m.fixed?.995:std::cos(pi/6));bool clear=aligned&&!self_blocked(p,o,target);value+=(clear?4.:aligned?2.:0.)+std::max(0.,c)/std::max(1u,m.muzzles);}rank.emplace_back(value,static_cast<int>(g));}
      std::sort(rank.begin(),rank.end(),[](auto a,auto b){return a.first!=b.first?a.first>b.first:a.second<b.second;});for(unsigned i=0;i<std::min<std::size_t>(3,rank.size());++i)t.mounts[k].bins[b].groups[i]=rank[i].second;
  }}
  t.dps.resize(t.distances.size()*312);for(unsigned r=0;r<t.distances.size();++r)for(unsigned b=0;b<312;++b)for(unsigned k=0;k<p.mounts.size();++k)t.dps[r*312+b]+=aim_mount(p,p.mounts[k],t.mounts[k],{},Quat{},mul(bin_direction(b),t.distances[r]),Team::Enemy,Scenario::Base).dps;
  return t;
}
std::optional<double> hull_contact(const Profile& p,Vec3 pos,std::optional<Quat> q,Vec3 a,Vec3 b){a=sub(a,pos);b=sub(b,pos);if(!q||p.hull_boxes.empty())return segment_sphere(a,b,p.radius);a=inverse_rotate(*q,a);b=inverse_rotate(*q,b);std::optional<double> best;for(auto& box:p.hull_boxes){auto h=segment_box(a,b,box);if(h&&(!best||*h<*best))best=h;}return best;}
} // namespace fd
