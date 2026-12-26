'use strict'
// A message body, between a Message of @ivyware/msgcore and the arrays the addon takes:
// [name, type, value, attributes, children]. See src/body.h.
const { Message } = require('@ivyware/msgcore')

// MSGCORE_DATA_* codes from Msgcore_c.h, and the addon's own two.
const TYPES = {
  null: 0, int8: 1, uint8: 2, int16: 3, uint16: 4, int32: 5, uint32: 6, int64: 7, uint64: 8,
  float: 9, double: 10, bool: 13, string: 26, blob: 34, guid: 47
}
const LIST = -1
const TYPE_NAMES = new Map(Object.entries(TYPES).map(([name, code]) => [code, name]))
// @ivyware/msgcore writes no float; a double holds every one of them.
TYPE_NAMES.set(9, 'double').set(32, 'blob').set(36, 'blob')

function fromField (field) {
  const children = field.entries().map(({ name, kind, field: child }) => {
    if (kind === 'list') return [name, LIST, field.get(name), [], []]
    if (kind === 'field') return fromField(child)
    throw new TypeError(`"${name}" is a ${kind}, which a hub cannot send`)
  })
  const attributes = Object.entries(field.attributes).map(([name, value]) => {
    if (typeof value === 'string') return [name, TYPES.string, value]
    if (typeof value === 'number') return [name, (value | 0) === value ? TYPES.int32 : TYPES.double, value]
    throw new TypeError(`Attribute "${name}" is not a number or a string, so a hub cannot send it`)
  })
  const type = TYPES[field.type]
  if (type === undefined) throw new TypeError(`"${field.name}" has type ${field.type}, which a hub cannot send`)
  return [field.name, type, field.value, attributes, children]
}

function fill (field, [, , , attributes, children]) {
  for (const [name, , value] of attributes) field.setAttribute(name, value)
  for (const child of children) {
    const [name, code, value] = child
    if (code === LIST) {
      field.set(name, value)
      continue
    }
    const type = TYPE_NAMES.get(code)
    if (!type) throw new TypeError(`"${name}" has a type that @ivyware/msgcore cannot hold`)
    fill(field.set(name, value, { type }), child)
  }
}

function toMessage (id, body) {
  // An ID may hold characters that a Msgcore name may not.
  const message = new Message(/[.@]/.test(id) ? 'Message' : id)
  try {
    fill(message.root, body)
  } catch (error) {
    message.close()
    throw error
  }
  return message
}

module.exports = { Message, fromMessage: (message) => fromField(message.root), toMessage }
