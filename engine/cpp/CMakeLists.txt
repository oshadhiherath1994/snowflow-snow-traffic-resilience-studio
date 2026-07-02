cmake_minimum_required(VERSION 3.15)
project(snow_traffic_sd_engine CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)

if(NOT CMAKE_BUILD_TYPE)
  set(CMAKE_BUILD_TYPE Release)
endif()

if(MSVC)
  add_compile_options(/O2 /EHsc /W3)
else()
  add_compile_options(-O2 -Wall -Wextra)
endif()

add_executable(sdengine src/main.cpp)
target_include_directories(sdengine PRIVATE src)

# Put the binary where the Node backend looks for it: engine/cpp/build/
set_target_properties(sdengine PROPERTIES
  RUNTIME_OUTPUT_DIRECTORY "${CMAKE_BINARY_DIR}")

# `ctest` runs the cross-engine parity self-test (teacup vs analytic solution).
enable_testing()
add_test(NAME selftest COMMAND sdengine --selftest)
