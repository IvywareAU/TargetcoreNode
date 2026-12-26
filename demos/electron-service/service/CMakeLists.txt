cmake_minimum_required(VERSION 3.24)
project(demo_service LANGUAGES C CXX)

# The checkouts sit side by side: MSCS/{Msgcore,Targetcore,TargetcoreNode}.
set(MSCS_DIR "${CMAKE_CURRENT_SOURCE_DIR}/../../../..")
set(MSGCORE_DIR "${MSCS_DIR}/Msgcore" CACHE PATH "Msgcore checkout")
set(TARGETCORE_DIR "${MSCS_DIR}/Targetcore" CACHE PATH "Targetcore checkout")

set(MSCS_BUILD_STATIC_LIBS ON CACHE BOOL "" FORCE)
set(MSCS_BUILD_IOCP_TEST OFF CACHE BOOL "" FORCE)
set(MSCS_BUILD_IOCP_EPOLL_TEST OFF CACHE BOOL "" FORCE)
set(TARGETCORE_BUILD_TESTS OFF CACHE BOOL "" FORCE)
set(MSGCORE_SOURCE_DIR "${MSGCORE_DIR}" CACHE PATH "" FORCE)
set(TARGETCORE_EC_BACKEND cng CACHE STRING "" FORCE)    # no OpenSSL to install on Windows
set(P2P_IO_BACKEND epoll CACHE STRING "" FORCE)
if(MSVC)
    add_compile_options($<$<COMPILE_LANGUAGE:C,CXX>:/MP4>)
else()
    # Msgcore's INT08 is a plain char, which is unsigned on ARM Linux.
    add_compile_options(-fsigned-char)
endif()
add_subdirectory("${MSGCORE_DIR}" msgcore EXCLUDE_FROM_ALL)
add_subdirectory("${TARGETCORE_DIR}" targetcore EXCLUDE_FROM_ALL)

add_executable(service service.cpp)
target_include_directories(service PRIVATE "${MSGCORE_DIR}" "${TARGETCORE_DIR}")
target_link_libraries(service PRIVATE targetcore_static msgcore_static)
# One place for the program, whichever generator builds it.
set_target_properties(service PROPERTIES RUNTIME_OUTPUT_DIRECTORY "$<1:${CMAKE_BINARY_DIR}/bin>")
