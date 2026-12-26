# Electron app and C++ service

A C++ program and an Electron app, two processes that talk over a named pipe. The service sends a
tick each second and answers questions with a structured message. Stop the service and start it
again: the app reconnects by itself.

You need CMake, and Visual Studio 2026 on Windows, or GCC 13 and the OpenSSL 3 headers on Linux.
Clone `Msgcore` and `Targetcore` beside `TargetcoreNode`, then run in this directory:

```
npm install
npm run service:build
npm run service
```

And in a second terminal:

```
npm start
```

| File | What it shows |
|---|---|
| [`service/service.cpp`](service/service.cpp) | A hub in C++, through Targetcore's flat C API |
| [`main.js`](main.js) | The app's hub, in Electron's main process |
| [`preload.js`](preload.js) | The few functions the page gets. It has no access to Node.js or to the hub |

`npm test` runs all of it, including the restart.
