#include "fd/economy.hpp"
#include <algorithm>
#include <cmath>
#include <map>
#include <stdexcept>
namespace fd {
namespace {
unsigned ix(Team t){return t==Team::Enemy?0:1;}
double money(double v){return std::round(v*100)/100;}
struct Clock {double first,period;};
Clock clock(const Rules& r){if(!(r.dt>0&&r.score_interval>0&&r.score_phase_ticks>=0))throw std::invalid_argument("invalid economic clock");double phase=std::fmod(r.score_phase_ticks*r.dt,r.score_interval);double first=r.score_interval-phase;return {first>1e-8?first:r.score_interval,r.score_interval};}
struct Timeline {std::map<Id,Zone> zones;std::vector<ZoneEvent> events;std::size_t at{};
 Timeline(const Observation& o,const CombatResult& c){if(!c.complete||!std::isfinite(c.end_time)||c.end_time<0)throw std::invalid_argument("incomplete economic input");for(auto z:o.zones)zones.emplace(z.id,z);events=c.zone_events;std::stable_sort(events.begin(),events.end(),[](auto& a,auto& b){return a.time<b.time;});for(auto& e:events)if(!zones.count(e.zone)||!std::isfinite(e.time)||e.time<0||e.time>c.end_time+1e-7)throw std::invalid_argument("invalid zone event");}
 void step(double t){while(at<events.size()&&events[at].time<=t+1e-8){auto& e=events[at++];auto& z=zones.at(e.zone);z.owner=e.owner;z.claimant=e.claimant;z.progress=e.progress;z.income_active=e.income_active;z.capture_active=e.capture_active;}}
 Outcome home() const{bool e=false,a=false;for(auto& [_,z]:zones)if(z.type==ZoneType::Home&&z.owner!=Team::None&&z.owner!=z.affinity){e|=z.owner==Team::Enemy;a|=z.owner==Team::Ally;}return e&&a?Outcome::Draw:e?Outcome::EnemyWin:a?Outcome::AllyWin:Outcome::Unresolved;}
 std::array<unsigned,2> owned()const{std::array<unsigned,2> a{};for(auto& [_,z]:zones)if(z.type!=ZoneType::Home&&z.owner!=Team::None)++a[ix(z.owner)];return a;}
 std::array<unsigned,2> active()const{std::array<unsigned,2> a{};for(auto& [_,z]:zones)if(z.type!=ZoneType::Home&&z.owner!=Team::None&&z.income_active)++a[ix(z.owner)];return a;}
};
Outcome score_outcome(const std::array<double,2>& a,double win){bool e=a[0]>=win,b=a[1]>=win;if(!e&&!b)return Outcome::Unresolved;if(e&&b)return a[0]==a[1]?Outcome::Draw:a[0]>a[1]?Outcome::EnemyWin:Outcome::AllyWin;return e?Outcome::EnemyWin:Outcome::AllyWin;}
}
double asset_value(const Profile& p,double hp,double shield){if(hp<=0)return 0;return p.price*(.35+.50*std::clamp(hp/p.hp,0.,1.)+.15*(p.shield>0?std::clamp(shield/p.shield,0.,1.):1.));}
EconomicResult settle_economy(const Observation& o,const CombatResult& c,std::array<double,2> spending,std::array<bool,2> jump){
 if(c.final_zones.size()!=o.zones.size())throw std::invalid_argument("full zone timeline required");Timeline tl(o,c);EconomicResult e;e.peaks=o.peaks;for(unsigned k=0;k<2;k++){if(!std::isfinite(spending[k])||spending[k]<0||spending[k]>o.scores[k]+1e-7)throw std::invalid_argument("illegal spending");e.cash[k]=money(o.scores[k]-spending[k]);}
 auto clk=clock(o.rules);double tick=clk.first;
 // Process same-time events atomically, including simultaneous HOME capture.
 while(true){double event=tl.at<tl.events.size()?tl.events[tl.at].time:inf;double t=std::min(tick,event);if(t>c.end_time+1e-8)break;tl.step(t);auto n=tl.owned(),a=tl.active();for(unsigned k=0;k<2;k++)e.peaks[k]=std::max(e.peaks[k],double(n[k]));if(auto result=tl.home();result!=Outcome::Unresolved){e.outcome=result;e.cause=OutcomeCause::Home;e.terminal_time=t;break;}
 if(tick<=t+1e-8){for(unsigned k=0;k<2;k++){// boundary score belongs to the turn that just ended
 bool disabled=jump[k]&&tick<=o.rules.turn_seconds+1e-8;double gain=money(o.rules.zone_income*a[k]+(disabled?0:o.rules.home_base+o.rules.owned_factor*n[k]+o.rules.peak_factor*e.peaks[k]));e.income[k]=money(e.income[k]+gain);e.cash[k]=money(e.cash[k]+gain);}tick+=clk.period;if(auto result=score_outcome(e.cash,o.rules.victory);result!=Outcome::Unresolved){e.outcome=result;e.cause=OutcomeCause::Score;e.terminal_time=t;break;}}
 }return e;
}
double local_zone_value(const Observation& o,const CombatResult& c,double horizon){if(!std::isfinite(horizon)||horizon<c.end_time||horizon>600)throw std::invalid_argument("invalid value horizon");Timeline tl(o,c);auto clk=clock(o.rules);double total=0;for(double t=clk.first;t<=horizon+1e-8;t+=clk.period){tl.step(std::min(t,c.end_time));auto n=tl.owned(),a=tl.active();total+=o.rules.zone_income*(double(a[0])-a[1])+o.rules.owned_factor*(double(n[0])-n[1]);}return total;}
double current_jump_cost(const Observation& o,Team team){auto k=ix(team);double owned=0;for(auto& z:o.zones)if(z.owner==team&&z.type!=ZoneType::Home)owned++;auto clk=clock(o.rules);double ticks=std::max(0.,std::floor((o.rules.turn_seconds-clk.first+1e-8)/clk.period)+1);return ticks*money(o.rules.home_base+o.rules.owned_factor*owned+o.rules.peak_factor*std::max(owned,o.peaks[k]));}
} // namespace fd
