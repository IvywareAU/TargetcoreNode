#include "stdafx.h"
#include "Msgexception.h"
#include "P2Peer.h"
#include "P2PeerMsg.h"
#include "P2PeerCon.h"
#include "P2PeerConWsa.h"
#include "P2PeerHub.h"
#include "P2PIdentityStore.h"
#include "Targetcore_c.h"
#include "library.h"
#include <atomic>
#include <cstdio>
#include <memory>

static std::atomic<bool> s_log{false};

static void WINAPI TextSink(P2Pevent_e, LPCWSTR origin, LPCWSTR text)
{
    if (s_log) std::fprintf(stderr, "TARGETCORE %ls\n%ls\n", origin ? origin : L"", text ? text : L"");
}

bool StartLibrary()
{
    // Never cleaned up: another worker thread's hubs may outlive this one's.
    static const bool started = [] {
#ifdef _WIN32
        WSADATA data;
        if (WSAStartup(MAKEWORD(2, 2), &data) != 0) return false;
#endif
        // Without these an error in a windowed program, such as Electron, is a modal
        // dialog that stops the hub's thread until somebody closes it.
        P2Pevent::ForceTextOutput(true);
        P2Pevent::SetTextSink(TextSink);
        return targetcore_startup(256) != 0;
    }();
    return started;
}

void LogToStderr(bool on) { s_log = on; }

void ReleaseThread(void* thread) { if (thread) CloseHandle(static_cast<HANDLE>(thread)); }

static std::string Utf8(LPCWSTR w)
{
    const int size = w ? WideCharToMultiByte(CP_UTF8, 0, w, -1, nullptr, 0, nullptr, nullptr) : 0;
    if (size < 2) return {};
    std::string s(size, '\0');
    WideCharToMultiByte(CP_UTF8, 0, w, -1, s.data(), size, nullptr, nullptr);
    s.resize(size - 1);
    return s;
}

bool ReadReport(void* message, Report& out)
{
    auto& m = *static_cast<P2PeerMsg*>(message);
    if (!m.Map_MatchName(P2Pmsg_Exception) || !m.IsWrapped()) return false;
    const std::unique_ptr<P2PeerMsg> original(m.UnwrapFactory());
    // One at a time: off Windows each of these returns a shared scratch buffer.
    out.id = Utf8(original->c_name());
    out.to = Utf8(original->GetDestin());
    if (P2Pevent* event = m.ExtractP2Pevent()) {
        out.code = static_cast<int32_t>(event->GetHRESULT());
        out.text = Utf8(event->GetMessage());
        event->Cancel(false);
    }
    return true;
}

void AllowUnsignedRelay(void* hub) { static_cast<P2PeerHub*>(hub)->RequireRelayAuth(false); }

void StayOnLoopback(void* con) { static_cast<P2PeerConWsa*>(con)->SetListenScope(P2PeerConScope_Loopback); }

int CreateSealKey(void* hub, const char* path, std::string& publicKey)
{
    auto& h = *static_cast<P2PeerHub*>(hub);
    if (const p2pcng::IdResult result = h.SetAgreementKey(path, true)) return result;
    unsigned char key[p2pcng::kEcdhPubLen];
    if (!h.GetAgreementPublic(key)) return p2pcng::IdErrKey;
    publicKey.clear();
    for (const unsigned char byte : key) {
        char hex[3];
        std::snprintf(hex, sizeof hex, "%02x", byte);
        publicKey += hex;
    }
    return 0;
}

const char* IdentityError(int result) { return p2pcng::IdResultText(static_cast<p2pcng::IdResult>(result)); }
