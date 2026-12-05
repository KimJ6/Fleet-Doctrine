#include "fd/optimizer.hpp"
#include <cmath>
#include <iostream>
#include <stdexcept>
#include <vector>
#define CHECK(x) do{if(!(x))throw std::runtime_error("check failed: " #x);}while(false)
using namespace fd;
int main(){try{
  OptimizationInput i;i.commandable_fleets={1,2};i.available_reserves={10};i.cash=100;i.free_slots=4;i.draft_slots=1;i.jump_cost_base=20;i.jump_cost_risk=30;
  i.packages={{1,{1},{},{},0,0,0,false,0,0},{2,{2},{},{},0,0,0,false,0,0},{3,{1},{10},{50},50,1,0,true,120,100},{4,{2},{},{60},40,1,0,true,120,100},{5,{1,2},{},{50,60},80,2,0,false,260,160},{6,{}, {10},{70},100,3,1,false,130,90}};
  auto m=build_model(i);auto keep=selection_columns(i,m,{1,2});CHECK(feasible_columns(m,keep));
  auto both=selection_columns(i,m,{3,4});auto val=evaluate_selection(i,{3,4});CHECK(std::abs(val.base-220)<1e-8&&std::abs(val.risk-170)<1e-8&&std::abs(val.objective-200)<1e-8);
  CHECK(feasible_columns(m,both));auto joint=selection_columns(i,m,{5});CHECK(feasible_columns(m,joint));CHECK(std::abs(evaluate_selection(i,{5}).objective-220)<1e-8);
  auto invalid=[&](std::vector<Id> sel){try{(void)selection_columns(i,m,sel);return false;}catch(const std::invalid_argument&){return true;}};
  CHECK(invalid({1,3,4}));CHECK(invalid({3,4,6}));CHECK(invalid({1}));CHECK(invalid({1,2,99}));
  // Shared effect claims exclude independent evaluation of same engagement/zone.
  i.packages[3].exclusive_effects={50};m=build_model(i);CHECK(invalid({3,4}));
  i.packages[3].exclusive_effects={60};i.allow_jump=false;m=build_model(i);CHECK(invalid({3,4}));CHECK(feasible_columns(m,selection_columns(i,m,{1,2})));
  // No active fleet: SAVE (empty selection) and rebuild are both legal.
  OptimizationInput empty;empty.cash=120;empty.free_slots=4;empty.draft_slots=1;empty.packages={{7,{}, {},{},120,4,1,false,150,90}};
  auto em=build_model(empty);CHECK(feasible_columns(em,selection_columns(empty,em,{})));CHECK(feasible_columns(em,selection_columns(empty,em,{7})));
  auto smoke=make_smoke_input(16,5);auto sm=build_model(smoke);CHECK(smoke.packages.size()==98&&sm.columns.size()==100);
  std::cout<<"core model tests passed; synthetic model "<<sm.columns.size()<<" columns, "<<sm.rows.size()<<" rows\n";
  return 0;
}catch(const std::exception& e){std::cerr<<e.what()<<'\n';return 1;}}
