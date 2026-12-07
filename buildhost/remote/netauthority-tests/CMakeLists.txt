# The unit tests of NetAuthority of any tree of the game, natively on Linux, without the engine and without the
# build of the tree: the library stands on its own, and so do its tests (Tests/Google/Core/Libraries/NetAuthority).
#   cmake -S <this folder> -B <tree>/build/netauthority-tests -DROOT=<tree> -DGTEST_DIR=<Google Test>
# GTEST_DIR is the fork and tag of cmake/googletest.cmake. The flags are those of the Linux server that matter
# to the library: C++20 and the floating point of the game, without fused operations.
cmake_minimum_required(VERSION 3.25)
project(netauthority_tests CXX)
set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)
set(ROOT "" CACHE PATH "The tree of the game")
set(GTEST_DIR "" CACHE PATH "The sources of Google Test")
if(NOT EXISTS "${ROOT}/Core/Libraries/Source/NetAuthority" OR NOT EXISTS "${GTEST_DIR}/CMakeLists.txt")
	message(FATAL_ERROR "ROOT names the tree of the game, GTEST_DIR the sources of Google Test")
endif()
add_compile_options(-ffp-contract=off -fno-strict-aliasing -g -O2)

set(BUILD_GMOCK OFF CACHE BOOL "" FORCE)
set(INSTALL_GTEST OFF CACHE BOOL "" FORCE)
add_subdirectory(${GTEST_DIR} googletest EXCLUDE_FROM_ALL)
file(GLOB NETAUTHORITY CONFIGURE_DEPENDS ${ROOT}/Core/Libraries/Source/NetAuthority/*.cpp)
file(GLOB TESTS CONFIGURE_DEPENDS ${ROOT}/Tests/Google/Core/Libraries/NetAuthority/*.cpp)
# The rules of the engine that stand without it, in headers of their own (GameNetwork/LobbySettingRules.h), where a tree has them.
file(GLOB ENGINE_RULE_TESTS CONFIGURE_DEPENDS ${ROOT}/Tests/Google/Core/GameEngine/GameNetwork/*.cpp)
# Not those that need the engine itself: PlayerStatsEventTest (engine a54cd3497) reads the events of
# GameNetwork/NetAuthorityEngine.h, which is the engine's behind RTS_HAS_AUTHORITATIVE_SERVER, with its headers and
# NetAuthorityEngine.cpp; the engine's Tests/Google/Core/CMakeLists.txt builds it. Here it failed the build of the case.
# So every test that includes that header is left out, not one by name: RadiusDecalEventTest (engine 6248a11a0) failed
# the build of kit v212's case the same way.
foreach(test ${ENGINE_RULE_TESTS})
	file(STRINGS ${test} engine_include REGEX "^#include \"GameNetwork/NetAuthorityEngine\\.h\"")
	if(engine_include)
		list(REMOVE_ITEM ENGINE_RULE_TESTS ${test})
	endif()
endforeach()
add_executable(netauthority-tests ${TESTS} ${ENGINE_RULE_TESTS} ${NETAUTHORITY})
target_include_directories(netauthority-tests PRIVATE ${ROOT}/Core/Libraries/Source/NetAuthority ${ROOT}/Core/GameEngine/Include)
target_link_libraries(netauthority-tests PRIVATE GTest::gtest_main pthread)
