'use strict'

const { EventEmitter } = require('node:events')
const dns = require('node:dns/promises')
const fs = require('node:fs')
const net = require('node:net')
const path = require('node:path')
const { debuglog } = require('node:util')
const { Message, fromMessage, toMessage } = require('./body')

let native
try {
  native = require('node-gyp-build')(path.join(__dirname, '..'))
} catch (cause) {
  throw new Error(
    `@ivyware/targetcore has no working binary for ${process.platform}-${process.arch}: ${cause.message}`,
    { cause })
}
if (debuglog('targetcore').enabled) native.log(true)

// P2PCON_* codes from Targetcore_c.h.
const LISTENING = 1
const OPEN = 2
const CLOSED = 3
const SERVICE = 2
// Where a TCP service listens: [address for the addon, family].
const LISTEN_HOSTS = new Map([
  ['127.0.0.1', ['', 0]], ['localhost', ['', 0]], ['::1', ['', 1]], ['0.0.0.0', ['any', 0]], ['::', ['any', 2]]
])

function checkText (what, value, max) {
  if (typeof value !== 'string') throw new TypeError(`${what} must be a string`)
  if (!value || value.length > max || /[\0-\x20]/.test(value)) {
    throw new RangeError(`Invalid ${what} ${JSON.stringify(value)}: use 1 to ${max} characters without spaces`)
  }
  return value
}

function checkAddress (what, value) {
  checkText(what, value, 127)
  if (!/^[^.*?@:/\\]+(\.[^.*?@:/\\]+)*$/.test(value)) {
    throw new RangeError(`Invalid ${what} ${JSON.stringify(value)}: use names separated by dots, such as "App.Server"`)
  }
  return value
}

const checkPattern = (value) => checkText('pattern', value, 127)

function checkPort (port) {
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new RangeError('A TCP port is a number from 1 to 65535')
  return port
}

// Targetcore opens serial ports by number.
function serialPort (name) {
  if (typeof name !== 'string') throw new TypeError('A serial port is a name, such as "COM3" or "/dev/ttyUSB0"')
  if (process.platform === 'win32') {
    const number = /^COM([1-9]\d{0,3})$/i.exec(name)
    if (!number) throw new RangeError(`Invalid serial port ${JSON.stringify(name)}: use a name such as "COM3"`)
    return Number(number[1])
  }
  if (!/^\/[^\0]+$/.test(name)) throw new RangeError(`Invalid serial port ${JSON.stringify(name)}: use a path such as "/dev/ttyUSB0"`)
  return native.serialPort(name)
}

function parseTransport (transport) {
  const kinds = ['tcp', 'pipe', 'memory', 'serial'].filter((kind) => transport?.[kind] !== undefined)
  if (kinds.length !== 1) throw new TypeError('A transport is { tcp: port }, { pipe: name }, { serial: port } or { memory: name }')
  const kind = kinds[0]
  const value = transport[kind]
  if (kind === 'tcp') return { kind, target: '', number: checkPort(value) }
  if (kind === 'serial') return { kind, target: '', number: serialPort(value) }
  checkText(`${kind} name`, value, 200)
  return { kind, target: kind === 'pipe' && !value.startsWith('\\\\') ? `\\\\.\\pipe\\${value}` : value, number: 0 }
}

function parseSecurity (security = 'local') {
  if (security === 'local' || security === 'none') return { mode: security }
  if (typeof security !== 'object' || security === null) {
    throw new TypeError('security is "local", "none" or an object that names key files')
  }
  const out = { mode: 'keys' }
  for (const name of ['identity', 'allowList', 'revocationList']) {
    const file = security[name]
    const optional = name === 'revocationList'
    if (file === false && optional) continue
    if (typeof file !== 'string' || !file) {
      throw new TypeError(`security.${name} must be a file name${optional ? ', or false to go without' : ''}`)
    }
    out[name] = path.resolve(file)
  }
  if (security.seal !== false) out.sealKey = `${out.identity}.seal`
  return out
}

function closedError () {
  return Object.assign(new Error('The hub is closed'), { code: 'ERR_TARGETCORE_CLOSED' })
}

/** A message that arrived at a hub. */
class ReceivedMessage {
  #hub
  #raw
  #body

  constructor (hub, id, from, data, raw) {
    this.#hub = hub
    this.#raw = raw
    this.id = id
    this.from = from
    this.data = data
  }

  get body () {
    if (this.#raw) {
      this.#body = toMessage(this.id, this.#raw)
      this.#raw = null
    }
    return this.#body ?? null
  }

  reply (id, data) { this.#hub.send(this.from, id, data) }
}

class Hub extends EventEmitter {
  #address
  #security
  #native
  #closing
  #routes = []
  #waiters = new Set()      // next()
  #readers = new Set()      // async iterators
  #connections = new Set()  // listen() and connect() calls that wait

  constructor (address, options) {
    super()
    this.#address = checkAddress('address', address)
    const security = parseSecurity(options?.security)
    this.#security = security.mode
    this.#native = new native.Hub(address, security, (kind, ...args) => {
      if (this.#closing) return
      if (kind === 'message') this.#onMessage(...args)
      else if (kind === 'connection') this.#onConnection(...args)
      else this.#onUndeliverable(...args)
    })
  }

  get address () { return this.#address }
  get closed () { return this.#closing !== undefined }

  // ── Connections ──────────────────────────────────────────────────────────

  async listen (transport, options) {
    let { kind, target, number } = parseTransport(transport)
    const accept = checkPattern(options?.accept ?? `${this.#address}.*`)
    let extra
    if (kind === 'tcp') {
      const where = LISTEN_HOSTS.get(transport.host ?? '127.0.0.1')
      if (!where) throw new RangeError('A hub listens on "127.0.0.1", "::1", "0.0.0.0" or "::"')
      ;[target, extra] = where
      if (target && this.#security === 'local') {
        throw new RangeError('A hub with "local" security listens on this machine only')
      }
    }
    if (kind === 'pipe') extra = transport.sddl
    return this.#start([kind, true, accept, target, number, extra], options?.signal)
  }

  async connect (peer, transport, options) {
    checkAddress('peer', peer)
    let { kind, target, number } = parseTransport(transport)
    let extra
    options?.signal?.throwIfAborted()
    if (kind === 'tcp') {
      target = transport.host ?? '127.0.0.1'
      if (!net.isIP(target)) target = (await dns.lookup(target)).address
      extra = net.isIP(target) === 6 ? 1 : 0
    }
    return this.#start([kind, false, peer, target, number, extra], options?.signal)
  }

  #start (args, signal) {
    if (this.#closing) throw closedError()
    signal?.throwIfAborted()
    const { promise, resolve, reject } = Promise.withResolvers()
    const entry = { service: args[1], peer: args[2], resolve, reject }
    this.#native.post(...args)
    // Events reach JavaScript in a later turn, so this is in time.
    this.#connections.add(entry)
    return this.#waitFor(entry, this.#connections, promise, signal)
  }

  async #waitFor (entry, set, promise, signal) {
    const abort = () => entry.reject(signal.reason)
    signal?.addEventListener('abort', abort, { once: true })
    try {
      return await promise
    } finally {
      set.delete(entry)
      signal?.removeEventListener('abort', abort)
    }
  }

  #settle (service, peer, how, value) {
    for (const entry of this.#connections) {
      if (entry.service !== service || entry.peer.toLowerCase() !== peer.toLowerCase()) continue
      this.#connections.delete(entry)
      entry[how](value)
      return true
    }
    return false
  }

  #onConnection (state, mode, peer, retrying, code, text) {
    if (state === LISTENING) {
      this.#settle(true, peer, 'resolve')
      this.emit('listening', peer)
    } else if (state === OPEN) {
      if (mode !== SERVICE) this.#settle(false, peer, 'resolve')
      this.emit('open', peer)
    } else if (state === CLOSED) {
      this.emit('disconnect', peer, { retrying })
    } else {
      const error = Object.assign(new Error(text || 'The connection failed'), { code: 'ERR_TARGETCORE_CONNECTION', errno: code, peer })
      if (!retrying) this.#settle(mode === SERVICE, peer, 'reject', error)
      this.emit('connect-failed', { peer, retrying, error })
    }
  }

  // ── Messages ─────────────────────────────────────────────────────────────

  send (to, id, data) {
    if (this.#closing) throw closedError()
    checkAddress('destination', to)
    checkText('message ID', id, 63)
    let bytes = null
    let body = null
    if (typeof data === 'string') bytes = Buffer.from(data)
    else if (data instanceof Uint8Array) bytes = data
    else if (data instanceof Message) body = fromMessage(data)
    else if (data !== undefined && data !== null) throw new TypeError('data must be a string, a Uint8Array or a Message')
    this.#native.send(this.#address, to, id, bytes, body)
  }

  map (pattern, handler) {
    checkPattern(pattern)
    if (typeof handler !== 'function') throw new TypeError('The handler must be a function')
    this.#routes.push({ pattern, handler })
    return this
  }

  async next (pattern = '*', options) {
    if (this.#closing) throw closedError()
    checkPattern(pattern)
    const from = options?.from === undefined ? '*' : checkPattern(options.from)
    options?.signal?.throwIfAborted()
    const { promise, resolve, reject } = Promise.withResolvers()
    const entry = { pattern, from, resolve, reject }
    this.#waiters.add(entry)
    return this.#waitFor(entry, this.#waiters, promise, options?.signal)
  }

  messages (pattern = '*') {
    checkPattern(pattern)
    const reader = { pattern, queue: [], wake: null, done: this.closed }
    if (!reader.done) this.#readers.add(reader)
    const finish = () => {
      reader.done = true
      reader.queue.length = 0
      this.#readers.delete(reader)
      reader.wake?.()
    }
    return {
      async next () {
        while (!reader.queue.length && !reader.done) {
          const previous = reader.wake
          await new Promise((resolve) => { reader.wake = () => { previous?.(); resolve() } })
        }
        return reader.queue.length ? { value: reader.queue.shift(), done: false } : { value: undefined, done: true }
      },
      async return () { finish(); return { value: undefined, done: true } },
      [Symbol.asyncIterator] () { return this }
    }
  }

  [Symbol.asyncIterator] () { return this.messages() }

  #onMessage (id, from, data, raw) {
    const message = new ReceivedMessage(this, id, from, data, raw)
    for (const waiter of this.#waiters) {
      if (!native.matches(waiter.pattern, id) || !native.matches(waiter.from, from)) continue
      this.#waiters.delete(waiter)
      waiter.resolve(message)
      return
    }
    const route = this.#routes.find(({ pattern }) => native.matches(pattern, id))
    if (route) {
      route.handler.call(this, message)
      return
    }
    let taken = false
    for (const reader of this.#readers) {
      if (!native.matches(reader.pattern, id)) continue
      taken = true
      reader.queue.push(message)
      const wake = reader.wake
      reader.wake = null
      wake?.()
    }
    if (!taken) this.emit('unhandled', message)
  }

  #onUndeliverable (id, to, code, text) { this.emit('undeliverable', { id, to, code, reason: text }) }

  // ── Lifetime ─────────────────────────────────────────────────────────────

  ref () { this.#native.ref(); return this }
  unref () { this.#native.unref(); return this }

  close () {
    this.#closing ??= this.#close()
    return this.#closing
  }

  async #close () {
    const closed = this.#native.close()
    for (const set of [this.#connections, this.#waiters]) for (const entry of set) entry.reject(closedError())
    // Messages that were already queued can still be read.
    for (const reader of this.#readers) {
      reader.done = true
      reader.wake?.()
    }
    this.#readers.clear()
    await closed
    this.emit('close')
  }

  [Symbol.asyncDispose] () { return this.close() }
}

/** Create the key files of a hub, FILE and FILE.seal, or read them if they exist. */
function createIdentity (address, file) {
  checkAddress('address', address)
  if (typeof file !== 'string' || !file) throw new TypeError('The file name must be a string')
  file = path.resolve(file)
  const { fingerprint, created, sealPublicKey } = native.createIdentity(file, `${file}.seal`)
  const publicKey = fs.readFileSync(`${file}.pub`, 'utf8').match(/^[0-9a-f]{128}$/im)[0]
  return { fingerprint, created, allowListLine: `${address} ${publicKey} ${sealPublicKey}` }
}

module.exports = { Hub, createIdentity, targetcoreVersion: native.version }
