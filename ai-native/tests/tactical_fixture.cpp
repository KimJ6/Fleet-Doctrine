#include "fd/tactical_probe.hpp"
#include <fstream>
#include <iostream>
#include <stdexcept>
int main(int argc,char** argv){try{if(argc!=4)throw std::runtime_error("usage: fd_tactical_fixture input.bin idCount output.bin");std::ifstream input(argv[1],std::ios::binary|std::ios::ate);if(!input)throw std::runtime_error("open fixture");auto size=input.tellg();if(size<0||size%sizeof(double))throw std::runtime_error("bad fixture length");std::vector<double> v(static_cast<std::size_t>(size)/sizeof(double));input.seekg(0);if(!input.read(reinterpret_cast<char*>(v.data()),size))throw std::runtime_error("read fixture");auto o=fd::decode_observation(v.data(),v.size(),std::stoul(argv[2]));auto r=fd::tactical_probe(o);std::ofstream output(argv[3],std::ios::binary);if(!output.write(reinterpret_cast<const char*>(r.data()),r.size()*sizeof(double)))throw std::runtime_error("write probe");return 0;}catch(const std::exception& e){std::cerr<<e.what()<<'\n';return 1;}}
