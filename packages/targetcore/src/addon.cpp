// Node-API binding over Targetcore_c.h.
//
// A hub's sinks run on its own native thread. They copy what they are given, queue it for
// JavaScript through a thread-safe function and return, so JavaScript never holds up a
// hub, and closing a hub, which waits for its thread, cannot deadlock.
#include <napi.h>
#include <chrono>
#include <map>
#include <memory>
#include <mutex>
#include <string>
#include "Msgcore_c.h"
#include "Targetcore_c.h"
#include "Targetcore_version.h"
#include "body.h"
#include "library.h"

namespace {

Napi::Error Coded(Napi::Env env, const std::string& text, const char* code)
{
    Napi::Error e = Napi::Error::New(env, text);
    e.Set("code", code);
    return e;
}

struct Event {
    enum Kind { Message, Connection, Undeliverable } kind;
    // Message
    std::string id, from;
    bool hasData = false;
    std::vector<uint8_t> data;
    Body body;
    // Connection
    int state = 0, mode = 0;
    bool retrying = false;
    // Connection and Undeliverable
    int32_t code = 0;
    std::string peer, text;
};

struct State;

void CallJs(Napi::Env env, Napi::Function callback, State*, Event* raw)
{
    const std::unique_ptr<Event> e(raw);
    if (!env || !callback) return;      // Node.js is shutting down
    const auto str = [&](const std::string& s) { return Napi::String::New(env, s); };
    switch (e->kind) {
    case Event::Message:
        callback.Call({str("message"), str(e->id), str(e->from),
            e->hasData ? Napi::Buffer<uint8_t>::Copy(env, e->data.data(), e->data.size()).As<Napi::Value>() : env.Null(),
            e->hasData ? env.Null() : BodyToJs(env, e->body)});
        break;
    case Event::Connection:
        callback.Call({str("connection"), Napi::Number::New(env, e->state), Napi::Number::New(env, e->mode),
            str(e->peer), Napi::Boolean::New(env, e->retrying), Napi::Number::New(env, e->code), str(e->text)});
        break;
    case Event::Undeliverable:
        callback.Call({str("undeliverable"), str(e->id), str(e->peer), Napi::Number::New(env, e->code), str(e->text)});
        break;
    }
}

struct State {
    using Function = Napi::TypedThreadSafeFunction<State, Event, CallJs>;

    void* hub = nullptr;
    Function function;
    std::mutex destroying;
    bool hooked = true;     // the exit hook has not run; JavaScript's thread only
    // The last failure reported for each peer; used on the hub's thread only.
    struct Failure { std::string text; std::chrono::steady_clock::time_point at; };
    std::map<std::string, Failure> failures;

    // Waits for the hub's thread. Safe to call twice, and from two threads.
    void Destroy()
    {
        std::lock_guard<std::mutex> lock(destroying);
        if (!hub) return;
        p2peerhub_destroy(hub);
        hub = nullptr;
        function.Release();
    }

    void Queue(std::unique_ptr<Event> event)
    {
        if (function.NonBlockingCall(event.get()) == napi_ok) event.release();
    }

    // ── The hub's thread ───────────────────────────────────────────────────

    static int OnMessage(void* ctx, void* message)
    {
        try {
            auto e = std::make_unique<Event>();
            const auto text = [](const char* s) { return std::string(s ? s : ""); };
            e->id = text(p2peermsg_c_name_u8(message));
            // Targetcore's own: its message map forwards a broadcast to the other hubs.
            if (e->id == "P2PmsgBCast" || e->id == "P2PmsgUCast") return 0;
            Report report;
            if (ReadReport(message, report)) {
                e->kind = Event::Undeliverable;
                e->id = report.id;
                e->peer = report.to;
                e->code = report.code;
                e->text = report.text;
            } else {
                e->kind = Event::Message;
                e->from = text(p2peermsg_get_source_u8(message));
                if (const char* data = p2peermsg_data(message)) {
                    e->hasData = true;
                    e->data.assign(data, data + p2peermsg_data_size(message));
                } else {
                    e->body = ReadBody(message);
                }
            }
            static_cast<State*>(ctx)->Queue(std::move(e));
        } catch (...) {
            // Out of memory. Taking the message is still right: the alternative is a report
            // to its sender that this hub has no such handler.
        }
        return 1;
    }

    static void OnConnection(void* ctx, int state, int mode, const char* peer, int retrying, int32_t code, const char* text)
    {
        try {
            State& self = *static_cast<State*>(ctx);
            // A pipe client reports every attempt, many a second. Pass on the first of a kind,
            // then one a second.
            if (state == P2PCON_FAILED && retrying) {
                const auto now = std::chrono::steady_clock::now();
                Failure& last = self.failures[peer];
                if (last.text == text && now - last.at < std::chrono::seconds(1)) return;
                last = {text, now};
            } else {
                self.failures.erase(peer);
            }
            auto e = std::make_unique<Event>();
            e->kind = Event::Connection;
            e->state = state;
            e->mode = mode;
            e->peer = peer;
            e->retrying = retrying != 0;
            e->code = code;
            e->text = text;
            self.Queue(std::move(e));
        } catch (...) {
        }
    }
};

using StatePtr = std::shared_ptr<State>;

class CloseWorker : public Napi::AsyncWorker {
public:
    CloseWorker(Napi::Env env, StatePtr state)
        : Napi::AsyncWorker(env), m_deferred(Napi::Promise::Deferred::New(env)), m_state(std::move(state)) {}
    Napi::Promise Promise() const { return m_deferred.Promise(); }

private:
    void Execute() override { m_state->Destroy(); }
    Napi::Promise::Deferred m_deferred;

protected:
    void OnOK() override { m_deferred.Resolve(Env().Undefined()); }
    StatePtr m_state;
};

class Hub : public Napi::ObjectWrap<Hub> {
public:
    static void Init(Napi::Env env, Napi::Object exports)
    {
        exports.Set("Hub", DefineClass(env, "Hub", {
            InstanceMethod<&Hub::Send>("send"),
            InstanceMethod<&Hub::Post>("post"),
            InstanceMethod<&Hub::Close>("close"),
            InstanceMethod<&Hub::Ref>("ref"),
            InstanceMethod<&Hub::Unref>("unref"),
        }));
    }

    // Hub(address, security, callback)
    // security: { mode: 'local' | 'none' | 'keys', identity, allowList, revocationList, sealKey }
    explicit Hub(const Napi::CallbackInfo& info) : Napi::ObjectWrap<Hub>(info), m_state(std::make_shared<State>())
    {
        const Napi::Env env = info.Env();
        if (!StartLibrary()) throw Coded(env, "Targetcore could not start", "ERR_TARGETCORE_START");
        const std::string address = info[0].As<Napi::String>();
        void* hub = p2peerhub_create_u8(address.c_str());
        if (!hub) throw Coded(env, "Targetcore refused the address \"" + address + "\"", "ERR_TARGETCORE_ADDRESS");
        try {
            Secure(env, hub, info[1].As<Napi::Object>());
            m_state->function = State::Function::New(env, info[2].As<Napi::Function>(), "targetcore.hub", 0, 1, m_state.get());
        } catch (...) {
            p2peerhub_destroy(hub);
            throw;
        }
        p2peerhub_set_msg_sink(hub, State::OnMessage, m_state.get());
        p2peerhub_set_con_sink_u8(hub, State::OnConnection, m_state.get());
        void* thread = p2peerhub_spawn_hub(hub);
        if (!thread) {
            const std::string why = p2peerhub_auth_arm_text(p2peerhub_auth_arm(hub));
            p2peerhub_destroy(hub);
            m_state->function.Release();
            throw Coded(env, "The hub did not start: " + why, "ERR_TARGETCORE_START");
        }
        ReleaseThread(thread);
        m_state->hub = hub;
        // Added after the thread-safe function, so it runs before that one's own hook: the
        // hub's thread has gone by the time the function is freed. The hook has its own
        // reference to the state, since a close may still be running.
        m_hook = new StatePtr(m_state);
        napi_add_env_cleanup_hook(env, AtExit, m_hook);
    }

private:
    using Info = const Napi::CallbackInfo&;
    StatePtr m_state;
    StatePtr* m_hook = nullptr;
    bool m_closed = false;

    static void AtExit(void* arg)
    {
        const std::unique_ptr<StatePtr> state(static_cast<StatePtr*>(arg));
        (*state)->hooked = false;
        (*state)->Destroy();
    }

    static void Secure(Napi::Env env, void* hub, const Napi::Object& security)
    {
        const std::string mode = security.Get("mode").As<Napi::String>();
        if (mode == "none") {
            p2peerhub_require_auth(hub, 0);
            AllowUnsignedRelay(hub);
            p2peerhub_require_seal(hub, 0);
            return;
        }
        if (mode == "local") {
            p2peerhub_set_link_policy(hub, 1, 1);
            p2peerhub_set_link_policy(hub, 2, 1);
            p2peerhub_require_trust_at_least(hub, 1);
            AllowUnsignedRelay(hub);
            p2peerhub_require_seal(hub, 0);
            return;
        }
        const auto file = [&](const char* name, auto load) {
            const Napi::Value path = security.Get(name);
            if (!path.IsString()) return false;
            const std::string p = path.As<Napi::String>();
            if (const int result = load(p.c_str()))
                throw Coded(env, std::string("Targetcore could not use the ") + name + " file " + p + ": " +
                                     IdentityError(result), "ERR_TARGETCORE_KEYS");
            return true;
        };
        file("identity", [&](const char* p) { return p2peerhub_set_identity(hub, p, 0); });
        file("allowList", [&](const char* p) { return p2peerhub_set_allow_list(hub, p); });
        if (!file("revocationList", [&](const char* p) { return p2peerhub_set_revocation_list(hub, p); }))
            p2peerhub_require_revocation(hub, 0);
        if (!file("sealKey", [&](const char* p) { return p2peerhub_set_agreement_key(hub, p, 0); }))
            p2peerhub_require_seal(hub, 0);
    }

    void* Handle(Napi::Env env) const
    {
        if (m_closed) throw Coded(env, "The hub is closed", "ERR_TARGETCORE_CLOSED");
        return m_state->hub;
    }

    // send(from, to, id, data | null, body | null)
    void Send(Info info)
    {
        const Napi::Env env = info.Env();
        void* hub = Handle(env);
        const std::string from = info[0].As<Napi::String>(), to = info[1].As<Napi::String>(), id = info[2].As<Napi::String>();
        std::unique_ptr<void, void (*)(void*)> message(nullptr, p2peermsg_destroy);
        if (info[3].IsTypedArray()) {
            const auto data = info[3].As<Napi::Uint8Array>();
            static const uint8_t none = 0;
            message.reset(p2peermsg_create_full_u8(from.c_str(), to.c_str(), id.c_str(),
                data.ByteLength() ? data.Data() : &none, static_cast<uint32_t>(data.ByteLength())));
        } else {
            message.reset(p2peermsg_create_msgid_u8(id.c_str()));
            if (message) {
                p2peermsg_set_source_u8(message.get(), from.c_str());
                p2peermsg_set_destin_u8(message.get(), to.c_str());
                if (info[4].IsArray()) WriteBody(env, message.get(), info[4].As<Napi::Array>());
            }
        }
        if (!message) throw Coded(env, "Targetcore refused the message \"" + id + "\"", "ERR_TARGETCORE_MESSAGE");
        if (p2peermsg_sizeof(message.get()) > 32768)
            TooLarge(env, "The message is larger than the 32 KB that Targetcore carries");
        // Posting takes the message, whatever the result.
        if (p2peerhub_post_msg(hub, message.release()))
            throw Coded(env, "The hub did not take the message", "ERR_TARGETCORE_NOT_SENT");
    }

    // post(kind, service, peer, target, number, extra)
    //   tcp     target: IP address, or empty to listen on this machine only
    //           number: port            extra: family, 0 IPv4, 1 IPv6, 2 both
    //   pipe    target: pipe name       extra: access list in SDDL (service)
    //   memory  target: service name
    //   serial  number: port number
    void Post(Info info)
    {
        const Napi::Env env = info.Env();
        void* hub = Handle(env);
        const std::string kind = info[0].As<Napi::String>();
        const bool service = info[1].As<Napi::Boolean>();
        const std::string peerText = info[2].As<Napi::String>(), targetText = info[3].As<Napi::String>();
        const char *peer = peerText.c_str(), *target = targetText.c_str();
        const auto number = static_cast<short>(info[4].As<Napi::Number>().Int32Value());

        void* con = nullptr;
        void (*destroy)(void*) = nullptr;
        if (kind == "tcp") {
            con = service ? p2peerconwsa_service_factory_u8(peer, number) : p2peerconwsa_client_factory_u8(peer, target, number);
            destroy = p2peerconwsa_destroy;
            if (con) p2peerconwsa_set_family(con, info[5].As<Napi::Number>().Int32Value());
            // A client too: a hub that takes local links only asks before the client has dialled,
            // and again, of the socket itself, afterwards.
            const bool loopback = service ? targetText.empty() : targetText.starts_with("127.") || targetText == "::1";
            if (con && loopback) StayOnLoopback(con);
        } else if (kind == "pipe") {
            con = service ? p2peerconpipe_service_factory_u8(peer, target) : p2peerconpipe_client_factory_u8(peer, target);
            destroy = p2peerconpipe_destroy;
            if (con && info[5].IsString() && !p2peerconpipe_set_sddl_u8(con, info[5].As<Napi::String>().Utf8Value().c_str())) {
                destroy(con);
                throw Coded(env, "Targetcore refused the pipe's access list", "ERR_TARGETCORE_CONNECTION");
            }
        } else if (kind == "memory") {
            con = service ? p2peercondmx_service_factory_u8(peer, target) : p2peercondmx_client_factory_u8(peer, target);
            destroy = p2peercondmx_destroy;
        } else if (kind == "serial") {
            con = service ? p2peercon232_service_factory_u8(peer, number) : p2peercon232_client_factory_u8(peer, number);
            destroy = p2peercon232_destroy;
        }
        if (!con) throw Coded(env, "Targetcore refused the " + kind + " connection", "ERR_TARGETCORE_CONNECTION");
        if (!p2peerhub_post_con(hub, con, 0)) {
            destroy(con);
            throw Coded(env, p2peerhub_con_exists_u8(hub, peer)
                ? "The hub already has a connection for \"" + peerText + "\""
                : "The hub refused the " + kind + " connection: its security setting does not allow one",
                "ERR_TARGETCORE_CONNECTION");
        }
    }

    Napi::Value Close(Info info)
    {
        const Napi::Env env = info.Env();
        Handle(env);
        m_closed = true;
        auto* worker = new Closer(env, m_state, m_hook);
        worker->Queue();
        return worker->Promise();
    }

    // Removes the exit hook once the hub has gone.
    struct Closer : CloseWorker {
        Closer(Napi::Env env, StatePtr state, StatePtr* hook) : CloseWorker(env, std::move(state)), hook(hook) {}
        void OnOK() override
        {
            if (m_state->hooked) {
                napi_remove_env_cleanup_hook(Env(), AtExit, hook);
                delete hook;
            }
            CloseWorker::OnOK();
        }
        StatePtr* hook;
    };

    void Ref(Info info) { if (!m_closed) m_state->function.Ref(info.Env()); }
    void Unref(Info info) { if (!m_closed) m_state->function.Unref(info.Env()); }
};

// createIdentity(path, sealPath) -> { fingerprint, created, sealPublicKey }
Napi::Value CreateIdentity(const Napi::CallbackInfo& info)
{
    const Napi::Env env = info.Env();
    if (!StartLibrary()) throw Coded(env, "Targetcore could not start", "ERR_TARGETCORE_START");
    const std::string path = info[0].As<Napi::String>();
    std::unique_ptr<void, void (*)(void*)> hub(p2peerhub_create_u8("Identity"), p2peerhub_destroy);
    char fingerprint[40] = "";
    int created = 0;
    if (const int result = p2peerhub_provision_auth(hub.get(), path.c_str(), fingerprint, sizeof fingerprint, &created))
        throw Coded(env, "Targetcore could not create the identity " + path + ": " + IdentityError(result), "ERR_TARGETCORE_KEYS");
    const std::string sealPath = info[1].As<Napi::String>();
    std::string sealPublicKey;
    if (const int result = CreateSealKey(hub.get(), sealPath.c_str(), sealPublicKey))
        throw Coded(env, "Targetcore could not create the key " + sealPath + ": " + IdentityError(result), "ERR_TARGETCORE_KEYS");
    Napi::Object out = Napi::Object::New(env);
    out.Set("sealPublicKey", Napi::String::New(env, sealPublicKey));
    out.Set("fingerprint", Napi::String::New(env, fingerprint));
    out.Set("created", Napi::Boolean::New(env, created != 0));
    return out;
}

#ifndef _WIN32
// serialPort(path) -> a port number for it. The library opens the device that the variable
// P2P_COM<number> names.
Napi::Value SerialPort(const Napi::CallbackInfo& info)
{
    static std::mutex mutex;
    static std::map<std::string, int> numbers;
    const std::string path = info[0].As<Napi::String>();
    std::lock_guard<std::mutex> lock(mutex);
    // From 1000, clear of any that the user has set.
    const auto [entry, added] = numbers.try_emplace(path, 1000 + static_cast<int>(numbers.size()));
    if (added) setenv(("P2P_COM" + std::to_string(entry->second)).c_str(), path.c_str(), 1);
    return Napi::Number::New(info.Env(), entry->second);
}
#endif

Napi::Value Matches(const Napi::CallbackInfo& info)
{
    return Napi::Boolean::New(info.Env(), msgcore_wildcard_match_u8(
        info[0].As<Napi::String>().Utf8Value().c_str(), info[1].As<Napi::String>().Utf8Value().c_str()) != 0);
}

Napi::Object Init(Napi::Env env, Napi::Object exports)
{
    exports.Set("version", Napi::String::New(env, TARGETCORE_VERSION_STRING));
    exports.Set("createIdentity", Napi::Function::New(env, CreateIdentity));
#ifndef _WIN32
    exports.Set("serialPort", Napi::Function::New(env, SerialPort));
#endif
    exports.Set("matches", Napi::Function::New(env, Matches));
    exports.Set("log", Napi::Function::New(env, [](const Napi::CallbackInfo& info) {
        LogToStderr(info[0].As<Napi::Boolean>());
    }));
    Hub::Init(env, exports);
    return exports;
}

}  // namespace

NODE_API_MODULE(targetcore, Init)
