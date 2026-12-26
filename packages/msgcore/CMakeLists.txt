# msgcore.node: Msgcore and MsgcoreUtils linked statically into one Node-API addon,
# so the npm package has no DLL or .so of its own to find at load time.
cmake_minimum_required(VERSION 3.24)
project(msgcore_node LANGUAGES C CXX)

# The checkouts sit side by side: MSCS/{Msgcore,MsgcoreUtils,TargetcoreNode}.
set(MSGCOREUTILS_DIR "${CMAKE_CURRENT_SOURCE_DIR}/../../../MsgcoreUtils" CACHE PATH
    "MsgcoreUtils checkout; it takes Msgcore from the directory beside it")
if(NOT EXISTS "${MSGCOREUTILS_DIR}/CMakeLists.txt")
    message(FATAL_ERROR "MsgcoreUtils was not found at ${MSGCOREUTILS_DIR}. "
                        "Clone Msgcore and MsgcoreUtils beside TargetcoreNode.")
endif()

set(CMAKE_POSITION_INDEPENDENT_CODE ON)
set(MSCS_BUILD_STATIC_LIBS ON CACHE BOOL "" FORCE)
if(MSVC)
    add_compile_options($<$<COMPILE_LANGUAGE:C,CXX>:/MP4>)
else()
    # Msgcore's INT08 is a plain char, which is unsigned on ARM Linux. It must cover the
    # libraries as well as the addon, so it comes before add_subdirectory.
    add_compile_options(-fsigned-char)
    execute_process(COMMAND ${CMAKE_CXX_COMPILER} -dumpmachine OUTPUT_VARIABLE TARGET_TRIPLE)
    if(TARGET_TRIPLE MATCHES "musl")
        add_compile_options(-include "${CMAKE_CURRENT_SOURCE_DIR}/../../native/musl_compat.h")
    endif()
endif()
add_subdirectory("${MSGCOREUTILS_DIR}" msgcoreutils EXCLUDE_FROM_ALL)

# SHARED, not MODULE: cmake-js passes /DELAYLOAD:NODE.EXE only to SHARED targets, and
# Electron cannot load the addon without it.
add_library(msgcore_node SHARED src/addon.cpp src/convert.cpp ${CMAKE_JS_SRC})
set_target_properties(msgcore_node PROPERTIES
    OUTPUT_NAME msgcore PREFIX "" SUFFIX ".node"
    CXX_STANDARD 17 CXX_STANDARD_REQUIRED ON
    CXX_VISIBILITY_PRESET hidden)

execute_process(COMMAND node -p "require('node-addon-api').include_dir"
    WORKING_DIRECTORY ${CMAKE_CURRENT_SOURCE_DIR}
    OUTPUT_VARIABLE NODE_ADDON_API_DIR OUTPUT_STRIP_TRAILING_WHITESPACE
    COMMAND_ERROR_IS_FATAL ANY)
get_filename_component(NODE_ADDON_API_DIR "${NODE_ADDON_API_DIR}" ABSOLUTE
    BASE_DIR ${CMAKE_CURRENT_SOURCE_DIR})
target_include_directories(msgcore_node PRIVATE ${CMAKE_JS_INC} ${NODE_ADDON_API_DIR})
target_compile_definitions(msgcore_node PRIVATE NAPI_VERSION=8 NODE_ADDON_API_CPP_EXCEPTIONS
    # A worker thread that is ended takes no exception, which is fatal without this.
    NODE_API_SWALLOW_UNTHROWABLE_EXCEPTIONS)
target_link_libraries(msgcore_node PRIVATE msgcoreutils_static ${CMAKE_JS_LIB})

if(WIN32)
    target_compile_definitions(msgcore_node PRIVATE UNICODE _UNICODE)
    target_compile_options(msgcore_node PRIVATE /EHsc /utf-8)
else()
    # The Msgcore headers need the same relaxation their own build uses.
    set_source_files_properties(src/convert.cpp PROPERTIES COMPILE_OPTIONS -fpermissive)
    # The user's machine may have an older libstdc++ than the build machine.
    target_link_options(msgcore_node PRIVATE -static-libstdc++ -static-libgcc)
endif()
if(MSVC AND CMAKE_JS_NODELIB_DEF AND CMAKE_JS_NODELIB_TARGET)
    execute_process(COMMAND ${CMAKE_AR} /def:${CMAKE_JS_NODELIB_DEF}
        /out:${CMAKE_JS_NODELIB_TARGET} ${CMAKE_STATIC_LINKER_FLAGS})
endif()
