# Roadmap

The engineering part of the release plan dated 2026-12-12. Budget, pricing and marketing stay in the plan itself.

## Order and gates

1. **Msgcore 1.0**: `npm install` passes on every platform target.
2. **Targetcore 1.0**: the two programs in `demos/` run, and cross-platform wire-format tests pass. A lighting demo follows after 1.0.
3. **NextStep 2.0**: the shared JavaScript API is agreed and a migration guide exists.

## Decisions

- **Node-API through `node-addon-api`, built by `cmake-js`.** One binary per platform serves every supported Node.js version.
- **Static linking.** Msgcore and MsgcoreUtils are linked into `msgcore.node`, and Msgcore and Targetcore into `targetcore.node`, so there is no second library to find at load time.
- **Inodes, not handles.** Any Msgcore mutation can move the heap and invalidate live handles. JavaScript holds a checked inode, which Msgcore refuses once the node is gone.
- **`scripts/prebuild.js` in place of `prebuildify`.** `prebuildify` drives `node-gyp`; this script writes the same `prebuilds/` layout from the CMake build, and `node-gyp-build` loads it.
- **No install script.** The tarball has no C++ sources, so a missing platform gives a clear load error, not a failed compile.

- **Old systems.** Linux glibc binaries are built against glibc 2.28 with libstdc++ linked in, the oldest that Node.js itself supports. Alpine gets its own musl binary.
- **Signed `char` on ARM.** Msgcore's `INT08` is a plain `char`, which is unsigned on ARM Linux, so -128 read back as 128. The addon compiles everything with `-fsigned-char`. Other Msgcore builds for ARM Linux still have the fault.
- **Pinned C++ sources.** `ci.yml` names the exact Msgcore, MsgcoreUtils and Targetcore commits that go into a release.
- **Bodies cross as plain values.** Each addon links its own copy of Msgcore, so no native handle may pass between them. `@ivyware/targetcore` reads and fills a `Message` through the public API of `@ivyware/msgcore`.
- **Hub threads never wait for JavaScript.** A hub's sinks copy the message, queue it with a thread-safe function and return, so closing a hub cannot deadlock.
- **A hub is local until told otherwise.** The default takes links from this machine only, and TCP listens on 127.0.0.1. Targetcore's own default needs key files before it starts.
- **Cryptography.** Windows' own on Windows. On Linux a pinned OpenSSL, linked statically and hidden, because Node.js exports its own and Electron has BoringSSL.
- **Wire-format tests replay recordings.** Each platform records what two hubs say over TCP, and every other platform plays it to hubs of its own.

## Releasing a package

1. Set the version in the package's `package.json` and merge it with CI green.
2. Push a tag such as `msgcore-v1.0.0` or `targetcore-v1.0.0`. `release.yml` builds, tests and publishes it.

A Msgcore or Targetcore C++ release does this by itself: `update.yml` opens a pull request that builds with it and raises the patch version, and merging that pull request pushes the tags. For new functions, add them to the pull request and raise the version to match.

Once only: npm accepts a trusted publisher only for a package that exists. So 0.1.0 of each package is published by hand, from the `package` artifact of a CI run, and then `IvywareAU/TargetcoreNode` with workflow `release.yml` and environment `npm` is set as the trusted publisher. The versions after it have provenance.

npm records provenance only when this repository is public.

## Serial lines

`test/serial.test.js` needs two ports with a line between them, which `TARGETCORE_SERIAL=COM1,COM3` names. It skips the exchange without them. CI uses a pair of virtual terminals on Linux. On Windows it has run against a virtual port pair (com0com), by hand. A real cable has not been tried yet: that takes two ports, on one computer or two, and a null-modem cable.

## Demos

Each demo is a program of its own, outside the npm workspaces, and takes both packages from npm. CI runs them with the packages it has just built. Electron plays the browser in the test of `browser-tabs`.

## Differences from the plan

- **macOS is not in the matrix.** Msgcore has no macOS port. Port it, or drop macOS from the plan's six targets.

## Open questions

- Is NextStep the 2.0 of `@ivyware/targetcore`, or its own product?
- Do RS-232 serial lines stay inside `@ivyware/targetcore`, or move to `@ivyware/targetcore-serial`? The addon contains the transport either way. A package of its own would be a thin wrapper.
