# Targetcore for Node.js

npm packages over the Msgcore, Targetcore and NextStep C++ libraries.

| Package | Status |
|---|---|
| [`@ivyware/msgcore`](packages/msgcore) | 0.1.0, works, not published |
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
