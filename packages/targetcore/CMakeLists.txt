# targetcore.node: Targetcore and Msgcore linked statically into one Node-API addon, so
# the npm package has no DLL or .so of its own to find at load time.
cmake_minimum_required(VERSION 3.24)
project(targetcore_node LANGUAGES C CXX)

# The checkouts sit side by side: MSCS/{Msgcore,Targetcore,TargetcoreNode}.
set(MSCS_DIR "${CMAKE_CURRENT_SOURCE_DIR}/../../..")
set(MSGCORE_DIR "${MSCS_DIR}/Msgcore" CACHE PATH "Msgcore checkout")
set(TARGETCORE_DIR "${MSCS_DIR}/Targetcore" CACHE PATH "Targetcore checkout")
foreach(dir MSGCORE_DIR TARGETCORE_DIR)
    if(NOT EXISTS "${${dir}}/CMakeLists.txt")
        message(FATAL_ERROR "${dir}: nothing at ${${dir}}. Clone Msgcore and Targetcore beside TargetcoreNode.")
    endif()
endforeach()

set(CMAKE_POSITION_INDEPENDENT_CODE ON)
set(MSCS_BUILD_STATIC_LIBS ON CACHE BOOL "" FORCE)
set(MSCS_BUILD_IOCP_TEST OFF CACHE BOOL "" FORCE)
set(MSCS_BUILD_IOCP_EPOLL_TEST OFF CACHE BOOL "" FORCE)
set(TARGETCORE_BUILD_TESTS OFF CACHE BOOL "" FORCE)
set(MSGCORE_SOURCE_DIR "${MSGCORE_DIR}" CACHE PATH "" FORCE)
# Windows' own P-256: no OpenSSL to build, ship or license, on x64 and ARM64 alike.
set(TARGETCORE_EC_BACKEND cng CACHE STRING "" FORCE)
# io_uring needs kernel 6.1, and container runtimes often block it.
set(P2P_IO_BACKEND epoll CACHE STRING "" FORCE)
if(MSVC)
    add_compile_options($<$<COMPILE_LANGUAGE:C,CXX>:/MP4>)
else()
    # A libcrypto of our own, hidden: Node.js exports its OpenSSL, and Electron has BoringSSL.
    set(OPENSSL_USE_STATIC_LIBS ON)
    # Msgcore's INT08 is a plain char, which is unsigned on ARM Linux.
    add_compile_options(-fsigned-char)
    execute_process(COMMAND ${CMAKE_CXX_COMPILER} -dumpmachine OUTPUT_VARIABLE TARGET_TRIPLE)
    if(TARGET_TRIPLE MATCHES "musl")
        add_compile_options(-include "${CMAKE_CURRENT_SOURCE_DIR}/../../native/musl_compat.h")
    endif()
endif()
add_subdirectory("${MSGCORE_DIR}" msgcore EXCLUDE_FROM_ALL)
add_subdirectory("${TARGETCORE_DIR}" targetcore EXCLUDE_FROM_ALL)

# SHARED, not MODULE: cmake-js passes /DELAYLOAD:NODE.EXE only to SHARED targets, and
# Electron cannot load the addon without it.
add_library(targetcore_node SHARED src/addon.cpp src/body.cpp src/library.cpp ${CMAKE_JS_SRC})
set_target_properties(targetcore_node PROPERTIES
    OUTPUT_NAME targetcore PREFIX "" SUFFIX ".node"
    CXX_STANDARD 23 CXX_STANDARD_REQUIRED ON
    CXX_VISIBILITY_PRESET hidden)

execute_process(COMMAND node -p "require('node-addon-api').include_dir"
    WORKING_DIRECTORY ${CMAKE_CURRENT_SOURCE_DIR}
    OUTPUT_VARIABLE NODE_ADDON_API_DIR OUTPUT_STRIP_TRAILING_WHITESPACE
    COMMAND_ERROR_IS_FATAL ANY)
get_filename_component(NODE_ADDON_API_DIR "${NODE_ADDON_API_DIR}" ABSOLUTE
    BASE_DIR ${CMAKE_CURRENT_SOURCE_DIR})
target_include_directories(targetcore_node PRIVATE
    ${CMAKE_JS_INC} ${NODE_ADDON_API_DIR} ${MSGCORE_DIR} ${TARGETCORE_DIR})
target_compile_definitions(targetcore_node PRIVATE NAPI_VERSION=8 NODE_ADDON_API_CPP_EXCEPTIONS
    # A worker thread that is ended takes no exception, which is fatal without this.
    NODE_API_SWALLOW_UNTHROWABLE_EXCEPTIONS)
target_link_libraries(targetcore_node PRIVATE targetcore_static msgcore_static ${CMAKE_JS_LIB})

if(WIN32)
    target_compile_definitions(targetcore_node PRIVATE UNICODE _UNICODE)
    target_compile_options(targetcore_node PRIVATE /EHsc /utf-8)
else()
    # The Msgcore headers need the same relaxation their own build uses.
    set_source_files_properties(src/library.cpp PROPERTIES COMPILE_OPTIONS -fpermissive)
    # The user's machine may have an older libstdc++ than the build machine. And no symbol of
    # the archives may be visible, or Node.js and this addon would share an OpenSSL.
    target_link_options(targetcore_node PRIVATE
        -static-libstdc++ -static-libgcc "LINKER:--exclude-libs,ALL")
endif()
if(MSVC AND CMAKE_JS_NODELIB_DEF AND CMAKE_JS_NODELIB_TARGET)
    execute_process(COMMAND ${CMAKE_AR} /def:${CMAKE_JS_NODELIB_DEF}
        /out:${CMAKE_JS_NODELIB_TARGET} ${CMAKE_STATIC_LINKER_FLAGS})
endif()
