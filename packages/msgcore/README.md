# @ivyware/msgcore

Structured messages for Node.js and Electron: a hierarchical data store that keeps named, typed fields
in a tree. Save the tree as one binary file, or convert it from JSON to XML and from XML to JSON.

Msgcore works on its own, and is the message format for peer-to-peer messaging with
[`@ivyware/targetcore`](https://www.npmjs.com/package/@ivyware/targetcore). It is a native addon over
the Msgcore C++ library, and needs no compiler to install.

```js
const { Message } = require('@ivyware/msgcore')

const cue = new Message('Cue')
cue.root.set('Scene', 'Sunrise')
cue.root.set('Levels', [0, 128, 255])
cue.root.set('Channel', 12, { type: 'uint16' })

console.log(JSON.stringify(cue)) // {"Cue":{"Scene":"Sunrise","Levels":[0,128,255],"Channel":12}}
cue.save('cue.p2p')
console.log(Message.open('cue.p2p').root.get('Scene')) // Sunrise
```

## Platforms

Node.js 22 or later, or Electron, on Windows and Linux, x64 and ARM64. Linux needs glibc 2.28 or later, or musl (Alpine).
There is no macOS build.

## Things to know

- **Numbers.** Whole numbers in the 32-bit range are stored as `int32`, others as `double`. Pass `{ type }` for another width. `int64` and `uint64` read back as `bigint`.
- **Names** ignore case, hold at most 63 characters, and cannot contain `.` or `@`.
- **Strings** hold at most 32,767 UTF-16 units and no NUL. Use a `Uint8Array` for more.
- **Fields stay valid** while the message changes around them. After a field is deleted, using it throws an error with code `ERR_MSGCORE_STALE_FIELD`.
- **JSON loses type widths.** Every whole number in a JSON document is read as `int64`, so it comes back as a `bigint`. XML and `.p2p` files keep the type.
- **Memory** is freed at garbage collection. Call `close()` to free it sooner.

## Not covered yet

- Reading or writing vectors (arrays that contain objects), except through JSON and XML
- Messages as an in-memory binary buffer: Msgcore's C API saves only to a file
- Attributes other than numbers and strings
- Time fields, and writing `float`

The API is in [`lib/index.d.ts`](lib/index.d.ts). Apache 2.0.
