'use strict'

const path = require('node:path')

let native
try {
  native = require('node-gyp-build')(path.join(__dirname, '..'))
} catch (cause) {
  throw new Error(
    `@ivyware/msgcore has no working binary for ${process.platform}-${process.arch}: ${cause.message}`,
    { cause })
}

// MSGCORE_DATA_* codes from Msgcore_c.h.
const TYPES = {
  null: 0, int8: 1, uint8: 2, int16: 3, uint16: 4, int32: 5, uint32: 6, int64: 7, uint64: 8,
  float: 9, double: 10, bool: 13, string: 26, blob: 34, guid: 47
}
const TYPE_NAMES = new Map(Object.entries(TYPES).map(([name, code]) => [code, name]))
TYPE_NAMES.set(32, 'blob').set(36, 'blob')

const INT_BITS = {
  int8: [8, true], uint8: [8, false], int16: [16, true], uint16: [16, false],
  int32: [32, true], uint32: [32, false], int64: [64, true], uint64: [64, false]
}
const GUID = /^\{?[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\}?$/i
const ROOT = 0n
const internal = Symbol('msgcore.internal')

const isInt32 = (n) => (n | 0) === n && !Object.is(n, -0)

function checkName (name) {
  if (typeof name !== 'string') throw new TypeError('A name must be a string')
  if (!name || name.length > 63 || /[.@\0]/.test(name)) {
    throw new RangeError(`Invalid name ${JSON.stringify(name)}: use 1 to 63 characters without "." or "@"`)
  }
  return name
}

function checkString (value) {
  if (value.length > 32767) throw new RangeError('A Msgcore string holds at most 32767 UTF-16 units')
  if (value.includes('\0')) throw new TypeError('Msgcore strings cannot contain a NUL character')
  return value
}

function inferType (value) {
  switch (typeof value) {
    case 'boolean': return 'bool'
    case 'bigint': return 'int64'
    case 'string': return 'string'
    case 'number': return isInt32(value) ? 'int32' : 'double'
  }
  if (value === null) return 'null'
  if (value instanceof Uint8Array) return 'blob'
  throw new TypeError('A value must be null, a boolean, number, bigint, string or Uint8Array')
}

// Returns the value in the form the addon expects for that type.
function coerce (value, type) {
  const wrong = () => new TypeError(`The value does not fit Msgcore type "${type}"`)
  if (INT_BITS[type]) {
    if (typeof value === 'number' ? !Number.isSafeInteger(value) : typeof value !== 'bigint') throw wrong()
    const n = BigInt(value)
    const [bits, signed] = INT_BITS[type]
    if ((signed ? BigInt.asIntN(bits, n) : BigInt.asUintN(bits, n)) !== n) {
      throw new RangeError(`${n} is out of range for ${type}`)
    }
    return BigInt.asIntN(64, n)
  }
  switch (type) {
    case 'null': if (value !== null) throw wrong(); return value
    case 'bool': if (typeof value !== 'boolean') throw wrong(); return value
    case 'double': if (typeof value !== 'number') throw wrong(); return value
    case 'string': if (typeof value !== 'string') throw wrong(); return checkString(value)
    case 'guid': if (typeof value !== 'string' || !GUID.test(value)) throw wrong(); return value
    case 'blob': if (!(value instanceof Uint8Array)) throw wrong(); return value
  }
  throw new TypeError(`Msgcore type "${type}" cannot be written`)
}

// Msgcore's parsers fill a node and leave its name alone, so read the name here.
// Both run on documents that Msgcore has already accepted.
const jsonRootName = (text) => Object.keys(JSON.parse(text))[0]

function xmlRootName (text) {
  const start = text.replace(/<!--[^]*?-->|<\?[^]*?\?>|<!DOCTYPE[^>]*>/g, '').match(/<([^\s/>]+)((?:"[^"]*"|'[^']*'|[^>"'])*)>/)
  const real = start[2].match(/\sp2p:name\s*=\s*(?:"([^"]*)"|'([^']*)')/)
  if (!real) return start[1]
  const named = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" }
  return (real[1] ?? real[2]).replace(/&(?:#x([0-9a-f]+)|#(\d+)|(\w+));/gi, (all, hex, dec, name) =>
    name ? named[name] ?? all : String.fromCodePoint(hex ? parseInt(hex, 16) : Number(dec)))
}

class Field {
  #store
  #inode

  constructor (key, store, inode) {
    if (key !== internal) throw new TypeError('Fields come from a Message')
    this.#store = store
    this.#inode = inode
  }

  get name () { return this.#inode === ROOT ? this.#store.rootName() : this.#store.name(this.#inode) }
  get value () { return this.#store.value(this.#inode) }
  get type () {
    const code = this.#store.type(this.#inode)
    return TYPE_NAMES.get(code) ?? `unknown(${code})`
  }

  /** The child field with this name. Lists are not fields; read them with get(). */
  child (name) {
    const inode = this.#store.child(this.#inode, checkName(name))
    return inode === undefined ? undefined : new Field(internal, this.#store, inode)
  }

  get (name) {
    const child = this.child(name)
    return child ? child.value : this.#store.list(this.#inode, name)
  }

  has (name) {
    checkName(name)
    const wanted = name.toLowerCase()
    return this.entries().some((entry) => entry.name.toLowerCase() === wanted)
  }

  set (name, value, options) {
    checkName(name)
    if (Array.isArray(value)) {
      if (options?.type) throw new TypeError('A list takes no type option')
      for (const item of value) {
        const type = inferType(item)
        if (type === 'null' || type === 'blob') throw new TypeError('A list holds booleans, numbers, bigints and strings')
        coerce(item, type)
      }
      // Array.from fills holes and drops accessors, so the addon sees what was checked.
      this.#store.setList(this.#inode, name, Array.from(value))
      return undefined
    }
    const type = options?.type ?? inferType(value)
    if (!Object.hasOwn(TYPES, type)) throw new TypeError(`Unknown Msgcore type "${type}"`)
    const inode = this.#store.set(this.#inode, name, coerce(value, type), TYPES[type])
    return new Field(internal, this.#store, inode)
  }

  delete (name) { return this.#store.delete(this.#inode, checkName(name)) }

  /** Every child in stored order: fields, lists and vectors. */
  entries () {
    return this.#store.children(this.#inode).map(([name, kind, inode]) =>
      kind === 'field' ? { name, kind, field: new Field(internal, this.#store, inode) } : { name, kind })
  }

  * [Symbol.iterator] () {
    for (const entry of this.entries()) if (entry.field) yield entry.field
  }

  get attributes () { return Object.fromEntries(this.#store.attrs(this.#inode)) }

  setAttribute (name, value) {
    checkName(name)
    const type = inferType(value)
    if (type !== 'int32' && type !== 'double' && type !== 'string') {
      throw new TypeError('An attribute must be a number or a string')
    }
    if (type === 'string') checkString(value)
    this.#store.setAttr(this.#inode, name, value, TYPES[type])
    return this
  }

  deleteAttribute (name) { return this.#store.deleteAttr(this.#inode, checkName(name)) }
}

class Message {
  #store = new native.Store()
  #root = new Field(internal, this.#store, ROOT)

  constructor (name = 'Message') {
    this.name = name
  }

  static open (filename) {
    const message = new Message()
    if (!message.#store.load(path.resolve(filename))) {
      message.close()
      throw new Error(`Msgcore could not load ${filename}`)
    }
    return message
  }

  static fromJSON (text, options) { return Message.#parse('json', text, options?.rooted ?? true) }
  static fromXML (text) { return Message.#parse('xml', text, true) }

  static #parse (format, text, rooted) {
    if (typeof text !== 'string') throw new TypeError('The document must be a string')
    const message = new Message()
    const error = message.#store.parse(format, text, rooted)
    if (error) {
      message.close()
      throw new SyntaxError(error)
    }
    if (rooted) message.name = format === 'xml' ? xmlRootName(text) : jsonRootName(text)
    return message
  }

  get root () { return this.#root }
  get name () { return this.#store.rootName() }
  set name (name) { this.#store.rename(checkName(name)) }

  save (filename) {
    if (!this.#store.save(path.resolve(filename))) throw new Error(`Msgcore could not save ${filename}`)
  }

  toJSONText (options) { return this.#store.render('json', options?.indent ?? 0, options?.rooted ?? true) }
  toXML (options) { return this.#store.render('xml', options?.indent ?? 0, true) }

  /** For JSON.stringify. */
  toJSON () { return JSON.parse(this.toJSONText()) }

  close () { this.#store.close() }
  [Symbol.dispose] () { this.close() }
}

module.exports = { Message, Field, msgcoreVersion: native.version }
