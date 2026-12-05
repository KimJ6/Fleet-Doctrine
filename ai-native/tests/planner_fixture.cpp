#include "fd/planner.hpp"
#include <fstream>
#include <iostream>
#include <stdexcept>
int main(int argc,char** argv){try{
 if(argc<3||argc>4)throw std::runtime_error("usage: fd_planner_fixture input.bin idCount [--solve|--limited|--no-invest]");
 std::ifstream input(argv[1],std::ios::binary|std::ios::ate);if(!input)throw std::runtime_error("open observation");auto size=input.tellg();if(size<0||size%sizeof(double))throw std::runtime_error("invalid observation bytes");std::vector<double> v(static_cast<size_t>(size)/sizeof(double));input.seekg(0);if(!input.read(reinterpret_cast<char*>(v.data()),size))throw std::runtime_error("read observation");auto o=fd::decode_observation(v.data(),v.size(),std::stoul(argv[2]));fd::PlannerOptions opt;fd::Solver solver;
 if(argc==4){std::string arg=argv[3];if(arg=="--limited"){opt.final_combat_work=1;}else if(arg=="--no-invest")opt.evaluate_investment=false;else if(arg=="--solve"){
#ifdef FD_PLANNER_WITH_HIGHS
 solver=fd::solve_highs;
#else
 throw std::runtime_error("--solve requires HiGHS build");
#endif
 }else throw std::runtime_error("invalid option");}
 auto result=fd::plan_turn(o,opt,solver);std::cout<<fd::encode_plan(result)<<'\n';return 0;
 }catch(const std::exception& e){std::cerr<<e.what()<<'\n';return 1;}}
