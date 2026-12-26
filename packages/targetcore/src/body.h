// A message's body, between Msgcore's tree and JavaScript.
//
// @ivyware/msgcore links its own copy of Msgcore, so no native handle may pass between
// the two addons. A body crosses as plain values instead, one array per node:
//   [name, type, value, attributes, children]
// type is an MSGCORE_DATA_* code or LIST, whose value is an array of scalars.
#pragma once
#include <napi.h>
#include <cstdint>
#include <string>
#include <variant>
#include <vector>

struct Body {
    static constexpr int LIST = -1;
    static constexpr int UNSUPPORTED = -2;
    using Value = std::variant<std::monostate, bool, double, int64_t, uint64_t, std::string, std::vector<uint8_t>>;

    std::string name;
    int type = 0;
    Value value;
    std::vector<Value> items;
    std::vector<Body> attributes;
    std::vector<Body> children;
};

// Copy the body of a message. Runs on a hub's thread, so it uses no Node-API.
Body ReadBody(void* message);
Napi::Value BodyToJs(Napi::Env env, const Body& body);

// Fill a new message. Throws a JavaScript error if the body does not fit.
void WriteBody(Napi::Env env, void* message, const Napi::Array& node);

[[noreturn]] void TooLarge(Napi::Env env, const std::string& text);
