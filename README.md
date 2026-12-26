# Targetcore for Node.js

npm packages over the Msgcore, Targetcore and NextStep C++ libraries.

| Package | Status |
|---|---|
| [`@ivyware/msgcore`](packages/msgcore) | 1.0.2, for Windows and Linux on x64 and ARM64 |
| [`@ivyware/targetcore`](packages/targetcore) | 0.1.1, for the same platforms |
| [`@ivyware/targetcore-serial`](packages/targetcore-serial) | Not decided: a package of its own, or part of `@ivyware/targetcore` |
| [`@ivyware/nextstep`](packages/nextstep) | Not started |

## Build

Clone `Msgcore`, `MsgcoreUtils` and `Targetcore` beside this directory. You need Node.js 22 or later and CMake 3.24
or later, with Visual Studio 2026 on Windows, or GCC and OpenSSL 3 on Linux.

```
npm install
npm run build
npm test
npm run typecheck
```

## Demos

- [demos/electron-service](demos/electron-service): an Electron app that talks to a C++ service over a named pipe.
- [demos/browser-tabs](demos/browser-tabs): browser tabs that send each other messages through a Node.js hub.

[docs/ROADMAP.md](docs/ROADMAP.md) has the design decisions, release gates and open questions.
