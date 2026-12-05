#include "fd/domain.hpp"
#include <fstream>
#include <iostream>
#include <stdexcept>
#include <vector>
int main(int argc,char**argv){try{if(argc!=3&&argc!=4)throw std::runtime_error("usage: fd_decode_fixture fixture.bin idCount");std::ifstream f(argv[1],std::ios::binary|std::ios::ate);if(!f)throw std::runtime_error("open fixture");auto bytes=f.tellg();if(bytes<0||static_cast<std::size_t>(bytes)%sizeof(double))throw std::runtime_error("bad fixture length");std::vector<double> v(static_cast<std::size_t>(bytes)/sizeof(double));f.seekg(0);if(!f.read(reinterpret_cast<char*>(v.data()),bytes))throw std::runtime_error("read fixture");auto o=fd::decode_observation(v.data(),v.size(),std::stoul(argv[2]));std::cout<<"decoded profiles="<<o.profiles.size()<<" fleets="<<o.fleets.size()<<" zones="<<o.zones.size()<<" assets="<<o.owned_ids.size()<<" PRE="<<o.allow_jump<<"\n";if(argc==4)std::cout<<"boxes="<<o.profiles.at(0).hull_boxes.size()<<" poseGroups="<<o.profiles.at(0).mounts.at(0).pose_origins.size()<<"\n";return 0;}catch(const std::exception&e){std::cerr<<e.what()<<'\n';return 1;}}
