'use strict'
// Proves that a .p2p file written on one platform reads the same on every other.
//   node test/wire.js write <file>     node test/wire.js check <directory>
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { Message } = require('..')

const FIELDS = [
  ['bool', true], ['int8', -128], ['uint8', 255], ['int16', -32768], ['uint16', 65535],
  ['int32', -(2 ** 31)], ['uint32', 2 ** 32 - 1], ['int64', -(2n ** 63n)], ['uint64', 2n ** 64n - 1n],
  ['double', Math.PI], ['string', 'héllo 😀'], ['null', null],
  ['guid', '0F8FAD5B-D9CB-469F-A165-70867728950E'],
  ['blob', Buffer.from(Array.from({ length: 70000 }, (_, i) => (i * 7) & 0xFF))]
]
const LIST = [1, -2.5, 3n, 'four', true]

function write (file) {
  const m = new Message('Wire')
  for (const [type, value] of FIELDS) m.root.set('f_' + type, value, { type })
  m.root.set('list', LIST)
  m.root.set('parent', 1).set('child', 'nested')
  m.root.child('parent').setAttribute('unit', 'C').setAttribute('count', -4).setAttribute('gain', 0.5)
  m.save(file)
  m.close()
}

function check (file) {
  const m = Message.open(file)
  assert.equal(m.name, 'Wire')
  for (const [type, value] of FIELDS) {
    const field = m.root.child('f_' + type)
    assert.equal(field.type, type)
    assert.deepEqual(field.value, value, type)
  }
  assert.deepEqual(m.root.get('list'), LIST)
  assert.equal(m.root.child('parent').get('child'), 'nested')
  assert.deepEqual(m.root.child('parent').attributes, { unit: 'C', count: -4, gain: 0.5 })
  m.close()
}

if (require.main === module) {
  const [mode, target] = process.argv.slice(2)
  if (mode === 'write') {
    write(target)
  } else {
    const files = fs.readdirSync(target).filter((f) => f.endsWith('.p2p'))
    assert.ok(files.length, `No .p2p files in ${target}`)
    for (const f of files) {
      check(path.join(target, f))
      console.log(`ok ${f}`)
    }
  }
}
module.exports = { write, check }
