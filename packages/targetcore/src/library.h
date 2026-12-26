// The parts that need the C++ headers of the libraries; the rest of the addon uses only
// their flat C API.
#pragma once
#include <cstdint>
#include <string>

// Start the Targetcore kernel, once for the process. False if it would not start.
bool StartLibrary();

// Diagnostics go nowhere until this is set, and to stderr afterwards.
void LogToStderr(bool on);

// Release the thread handle that p2peerhub_spawn_hub returned.
void ReleaseThread(void* thread);

// What Targetcore says about a message of ours that a hub could not deliver.
struct Report {
    std::string id, to, text;
    int32_t code = 0;
};
// False if the message is not such a report.
bool ReadReport(void* message, Report& out);

// Settings that the C API does not have. A relayed message is not signed by its sender,
// which a hub refuses by default, so a hub without keys has to allow it.
void AllowUnsignedRelay(void* hub);
// Use this machine's own address only.
void StayOnLoopback(void* tcpConnection);
// Load the key that others seal messages with, or create it. Gives its public half in hex,
// or an IdResult other than 0.
int CreateSealKey(void* hub, const char* path, std::string& publicKey);

// Text for a p2pcng::IdResult, which the C API returns as a number.
const char* IdentityError(int result);
