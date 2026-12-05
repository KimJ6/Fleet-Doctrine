#include "fd/geometry.hpp"
#include <fstream>
#include <iostream>
#include <iomanip>
#include <stdexcept>
using namespace fd;
int main(int argc,char**argv){try{
  if(argc!=3)throw std::runtime_error("usage: fd_profile_report fixture.bin idCount");
  std::ifstream f(argv[1],std::ios::binary|std::ios::ate);if(!f)throw std::runtime_error("open fixture");auto bytes=f.tellg();if(bytes<0||static_cast<std::size_t>(bytes)%sizeof(double))throw std::runtime_error("bad fixture length");std::vector<double> v(static_cast<std::size_t>(bytes)/sizeof(double));f.seekg(0);if(!f.read(reinterpret_cast<char*>(v.data()),bytes))throw std::runtime_error("read fixture");auto o=decode_observation(v.data(),v.size(),std::stoul(argv[2]));
  std::cout<<"profileIndex,distance,front,rear,right,left,above,below,missingGeometry\n"<<std::setprecision(9);
  const std::array<Vec3,6> dirs{{{0,0,1},{0,0,-1},{1,0,0},{-1,0,0},{0,1,0},{0,-1,0}}};
  for(const auto& p:o.profiles){auto t=build_directional_profile(p);for(double dist:{8.,16.,24.,32.,40.,48.}){std::cout<<p.id<<','<<dist;for(auto d:dirs){double dps=0;for(unsigned k=0;k<p.mounts.size();k++)dps+=aim_mount(p,p.mounts[k],t.mounts[k],{},Quat{},geom::mul(d,dist),Team::Enemy,Scenario::Base).dps;std::cout<<','<<dps;}std::cout<<','<<t.missing_geometry<<'\n';}}
  return 0;
}catch(const std::exception& e){std::cerr<<e.what()<<'\n';return 1;}}
