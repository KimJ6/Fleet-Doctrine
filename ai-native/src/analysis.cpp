#include "fd/analysis.hpp"
#include <glm/glm.hpp>
#include <glm/gtc/quaternion.hpp>
#include <algorithm>
#include <cmath>
#include <numbers>
#include <unordered_map>
namespace fd {
namespace {
glm::dvec3 v(Vec3 p){return {p.x,p.y,p.z};}
double supplied(double val,double fallback){return std::isfinite(val)&&val>0?val:fallback;}
double turn_time(double a,double rate,double accel){return a<=rate*rate/accel?2*std::sqrt(a/accel):a/rate+rate/accel;}
}
Battlefield analyze_battlefield(const Observation& o){
  Battlefield b;std::unordered_map<Id,const Profile*> p;for(const auto& profile:o.profiles)p.emplace(profile.id,&profile);
  for(const auto& f:o.fleets){FleetSummary s;s.id=f.id;s.team=f.team;std::vector<const Ship*> movers;
    for(const auto& ship:f.ships){if(!ship.active||ship.hp<=0)continue;const auto& a=*p.at(ship.profile);++s.active;s.hp+=ship.hp;if(ship.charging){++s.charging;continue;}++s.firing;s.shield+=ship.shield;movers.push_back(&ship);for(const auto& m:a.mounts){s.nominal_dps+=m.dps;s.max_range=std::max(s.max_range,m.range);}}
    b.fleets.push_back(s);
    for(const auto& z:o.zones){Arrival arrival{f.id,z.id,inf,true};
      if(!f.locked&&!f.draft&&f.life!=Life::Destroyed&&!movers.empty()){
        auto from=v(f.position);auto target=glm::clamp(from,v(z.box.min),v(z.box.max));auto d=target-from;double len=glm::length(d);
        if(len<0.01)arrival.anchor_eta=0;else{
          double h=std::hypot(d.x,d.z)/len,dy=std::abs(d.y)/len,velocity=inf,acc=inf,brake=inf,rotation=0;
          for(auto ship:movers){const auto& a=*p.at(ship->profile);const auto& m=a.maneuver;double pitch=supplied(m.pitch_radians,25.0*std::numbers::pi/180.0),vertical=supplied(m.vertical_speed,a.speed*.5);
            double speed=vertical;if(h>=.01){double theta=std::min(std::atan2(dy,h),pitch),forward=h/std::cos(theta),aux=std::abs(dy-h*std::tan(theta));speed=std::min({a.speed,a.speed/forward,aux>1e-6?vertical/aux:inf});}
            velocity=std::min(velocity,speed*o.rules.cruise_factor);acc=std::min(acc,supplied(m.forward_accel,1)*o.rules.cruise_factor);brake=std::min(brake,supplied(m.brake_decel,1));
            if(!ship->rotation){rotation=std::max(rotation,1.0);continue;}auto q=*ship->rotation;auto forward=glm::normalize(glm::dquat(q.w,q.x,q.y,q.z))*glm::dvec3(0,0,1);
            double angle=h<.01?0:std::abs(std::remainder(std::atan2(d.x,d.z)-std::atan2(forward.x,forward.z),2*std::numbers::pi));
            double dp=std::abs(std::clamp(std::atan2(d.y,std::hypot(d.x,d.z)),-pitch,pitch)-std::asin(std::clamp(forward.y,-1.0,1.0)));
            rotation=std::max({rotation,turn_time(angle,supplied(m.yaw_rate,.8),supplied(m.yaw_accel,.8)),turn_time(dp,supplied(m.pitch_rate,.5),supplied(m.pitch_accel,.5))});}
          if(std::isfinite(velocity)&&velocity>0&&acc>0&&brake>0){double peak=std::min(velocity,std::sqrt(2*len/(1/acc+1/brake)));arrival.anchor_eta=rotation+peak/acc+peak/brake+std::max(0.0,len-peak*peak/(2*acc)-peak*peak/(2*brake))/peak;}
        }
      }b.arrivals.push_back(arrival);
    }
  }return b;
}
} // namespace fd
