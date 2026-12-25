# Targetcore for Node.js

npm packages over the Msgcore, Targetcore and NextStep C++ libraries.

| Package | Status |
|---|---|
| [`@ivyware/msgcore`](packages/msgcore) | 1.0.0, for Windows and Linux on x64 and ARM64 |
| [`@ivyware/targetcore`](packages/targetcore) | Not started |
| [`@ivyware/targetcore-serial`](packages/targetcore-serial) | Not started |
| [`@ivyware/nextstep`](packages/nextstep) | Not started |

## Build

Clone `Msgcore` and `MsgcoreUtils` beside this directory. You need Node.js 22 or later and CMake 3.24
or later, with Visual Studio 2026 on Windows or GCC on Linux.

```
npm install
npm run build
npm test
npm run typecheck
```

[docs/ROADMAP.md](docs/ROADMAP.md) has the design decisions, release gates and open questions.
