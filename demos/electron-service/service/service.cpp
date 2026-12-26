// A C++ program with a hub at the address "Demo", on a named pipe. It knows nothing of
// Node.js: any Targetcore program could be at the other end.
//
//   Machine.Get   answered with Machine.Info, a structured message
//   Clock.Start   answered with a Clock.Tick each second, until the client leaves
#include <chrono>
#include <cstdio>
#include <map>
#include <mutex>
#include <string>
#include <thread>
#include "Msgcore_c.h"
#include "Targetcore_c.h"

static const auto s_started = std::chrono::steady_clock::now();
static std::mutex s_mutex;
static std::map<std::string, int> s_watchers;   // the ticks each client has had

// Adds one field. Takes the body afresh each time, because a write may move it.
template <class Append>
static void Add(void* message, Append append)
{
    void* body = p2peermsg_body(message);
    msgcore_field_destroy(append(body));
    msgcore_field_destroy(body);
}

static void Send(void* hub, const char* to, const char* id, void (*fill)(void* message, int number), int number)
{
    void* message = p2peermsg_create_msgid_u8(id);
    p2peermsg_set_source_u8(message, "Demo");
    p2peermsg_set_destin_u8(message, to);
    fill(message, number);
    p2peerhub_post_msg(hub, message);     // takes the message
}

static void MachineInfo(void* message, int)
{
#if defined(_WIN32)
    const char* system = "Windows";
#else
    const char* system = "Linux";
#endif
    Add(message, [&](void* body) { return msgcore_field_append_wstr_u8(body, "System", system); });
    Add(message, [](void* body) { return msgcore_field_append_int_u8(body, "Processors", static_cast<int>(std::thread::hardware_concurrency())); });
    Add(message, [](void* body) { return msgcore_field_append_int_u8(body, "PointerBits", static_cast<int>(sizeof(void*) * 8)); });
}

static void Tick(void* message, int number)
{
    const std::chrono::duration<double> up = std::chrono::steady_clock::now() - s_started;
    Add(message, [&](void* body) { return msgcore_field_append_int_u8(body, "Number", number); });
    Add(message, [&](void* body) { return msgcore_field_append_double_u8(body, "UpSeconds", up.count()); });
}

// Both sinks run on the hub's thread, and may post messages from it.
static int OnMessage(void* hub, void* message)
{
    const std::string id = p2peermsg_c_name_u8(message), from = p2peermsg_get_source_u8(message);
    if (id == "Machine.Get") {
        Send(hub, from.c_str(), "Machine.Info", MachineInfo, 0);
    } else if (id == "Clock.Start") {
        std::lock_guard lock(s_mutex);
        s_watchers.emplace(from, 0);
    } else {
        return 0;       // the library tells the sender that nobody took it
    }
    return 1;
}

static void OnConnection(void*, int state, int, const char* peer, int, int32_t, const char* text)
{
    if (state == P2PCON_LISTENING) std::puts("Waiting for clients");
    if (state == P2PCON_OPEN) std::printf("%s connected\n", peer);
    if (state == P2PCON_CLOSED) {
        std::printf("%s left\n", peer);
        std::lock_guard lock(s_mutex);
        s_watchers.erase(peer);
    }
    if (state == P2PCON_FAILED) std::printf("Failed: %s\n", text);
    std::fflush(stdout);
}

int main(int argc, char** argv)
{
    const std::string pipe = std::string("\\\\.\\pipe\\") + (argc > 1 ? argv[1] : "targetcore-demo");
    if (!targetcore_startup(1)) return 1;
    void* hub = p2peerhub_create_u8("Demo");
    // Programs on this machine only, without keys. As @ivyware/targetcore does by default.
    p2peerhub_set_link_policy(hub, 1, 1);     // links on this machine
    p2peerhub_set_link_policy(hub, 2, 1);     // links in this process
    p2peerhub_require_trust_at_least(hub, 1);
    p2peerhub_require_seal(hub, 0);
    p2peerhub_set_msg_sink(hub, OnMessage, hub);
    p2peerhub_set_con_sink_u8(hub, OnConnection, hub);
    if (!p2peerhub_spawn_hub(hub)) return 1;
    void* listener = p2peerconpipe_service_factory_u8("Demo.*", pipe.c_str());
    if (!p2peerhub_post_con(hub, listener, 0)) return 1;
    for (;;) {
        std::this_thread::sleep_for(std::chrono::seconds(1));
        std::lock_guard lock(s_mutex);
        for (auto& [client, ticks] : s_watchers) Send(hub, client.c_str(), "Clock.Tick", Tick, ++ticks);
    }
}
