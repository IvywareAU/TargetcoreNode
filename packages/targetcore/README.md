# @ivyware/targetcore

Peer-to-peer messaging for Node.js and Electron, between threads, processes and machines. Give each
hub an address, such as `App.Server`, and Targetcore routes messages to it through the hubs in
between. There is no separate broker to run.

Use it for inter-process communication (IPC) over a named pipe, for P2P networking over TCP, over a
serial line, or between two hubs in one process. With key files, messages are encrypted end to end. It is a native
addon over the Targetcore C++ library, so Node.js and C++ programs can message each other. It needs no
compiler to install.

```
npm install @ivyware/targetcore @ivyware/msgcore
```

```js
// server.js
const { Hub } = require('@ivyware/targetcore')

const hub = new Hub('App')
hub.map('Echo', (message) => message.reply('Echo.Reply', message.data))
hub.listen({ pipe: 'my-app' })
```

```js
// client.js
const { Hub } = require('@ivyware/targetcore')

async function main () {
  const hub = new Hub('App.Client')
  await hub.connect('App', { pipe: 'my-app' })
  const reply = hub.next('Echo.Reply')
  hub.send('App', 'Echo', 'Hello')
  console.log(String((await reply).data)) // Hello
  await hub.close()
}
main()
```

## Messages

A message has an ID and carries bytes, or a `Message` from
[`@ivyware/msgcore`](https://www.npmjs.com/package/@ivyware/msgcore) when you want typed fields.
There are three ways to take one, in this order:

```js
const reply = await hub.next('Echo.Reply', { signal: AbortSignal.timeout(1000) }) // one message
hub.map('Cue.*', (message) => { /* every message with such an ID */ })
for await (const message of hub) { /* everything else */ }
```

A message that none of them takes gives an `unhandled` event.

## Addresses

A hub sits below another when its address continues the other's: `App.Client` is below `App`.
Connect hubs along the tree, and any of them can send to any other:

```
              Net
             /   \
      Net.Left   Net.Right
                     \
                  Net.Right.Leaf
```

`Net.Left` can send to `Net.Right.Leaf` without a connection of its own. If a hub on the way has no
route, the sender gets an `undeliverable` event.

## Security

| `security` | Who may connect | Encrypted |
|---|---|---|
| `'local'` (default) | Programs on this machine. No serial lines | No |
| `'none'` | Anybody who can reach the port | No |
| Key files | Peers on the allow list | Yes, and hubs on the way cannot read messages |

TCP listens on `127.0.0.1` until you pass `{ tcp: 4000, host: '0.0.0.0' }`. Between machines, use keys:

```js
const { Hub, createIdentity } = require('@ivyware/targetcore')

// Once for each hub. Put every line in allow.txt, and copy that file to each machine.
// The key files, server.key and server.key.seal, stay where they are.
console.log(createIdentity('App', 'server.key').allowListLine)

const hub = new Hub('App', {
  security: { identity: 'server.key', allowList: 'allow.txt', revocationList: false }
})
```

## Serial lines

Two hubs can talk over an RS-232 line, with a null-modem cable between their ports:

```js
await server.listen({ serial: 'COM3' })               // one end
await client.connect('App', { serial: '/dev/ttyUSB0' }) // the other
```

- **Tested over virtual ports only**, on Windows and Linux. It has not been tried over a real cable yet.
- **Both ends are hubs.** The line carries Targetcore's own frames, so this is not a way to talk to a serial device.
- **The line is fixed** at 115200 baud, 8 data bits, no parity, 1 stop bit and no flow control. The largest message takes about 3 seconds.
- **Security** is by key files or `'none'`. The default refuses serial lines, since a cable can lead to another machine.
- **Nothing tells a hub that the other end has gone**, so there may be no `disconnect`. A client can leave and come back. After the listening end restarts, close the hubs at both ends and start them again, that end first.
- **A client whose port is missing** tries again every 20 seconds. `listen()` rejects at once.
- **On Linux** the user must be allowed to open the device, usually through the group `dialout`.

## Platforms

Node.js 22 or later, or Electron, on Windows and Linux, x64 and ARM64. Linux needs glibc 2.28 or
later, or musl (Alpine). There is no macOS build.

## Things to know

- **Size.** A message holds about 30 KB. A larger one throws `ERR_TARGETCORE_TOO_LARGE`.
- **Sending** queues the message. Nothing confirms that it arrived, so have the peer reply when it matters.
- **Reconnecting.** A client keeps trying until its hub closes. Over TCP it can take 20 seconds to notice that a lost server is back.
- **One listener for each pattern.** A second `listen()` needs another `accept`, and a hub has one connection to each peer.
- **Lifetime.** An open hub keeps the process running. Call `close()`, or `unref()` to let the process end.
- **Diagnostics.** Set `NODE_DEBUG=targetcore` to see the library's own messages on stderr.

The API is in [`lib/index.d.ts`](lib/index.d.ts). Apache 2.0.
