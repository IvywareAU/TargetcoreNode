'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { once } = require('node:events')
const { Worker } = require('node:worker_threads')
const { Message, Field, msgcoreVersion } = require('..')

const STALE = { code: 'ERR_MSGCORE_STALE_FIELD' }

test('reports the Msgcore version', () => assert.match(msgcoreVersion, /^\d+\.\d+\.\d+/))

test('values round-trip with their types', () => {
  const { root } = new Message('T')
  const cases = [
    ['a', true, 'bool'], ['b', -7, 'int32'], ['c', 1.5, 'double'], ['d', 2 ** 40, 'double'],
    ['e', -(2n ** 63n), 'int64'], ['f', 'héllo 😀', 'string'], ['g', '', 'string'], ['h', null, 'null']
  ]
  for (const [name, value, type] of cases) {
    const field = root.set(name, value)
    assert.equal(field.type, type, name)
    assert.equal(field.name, name)
    assert.equal(root.get(name), value, name)
  }
  const explicit = [
    ['int8', -128], ['uint8', 255], ['int16', -32768], ['uint16', 65535],
    ['int32', -(2 ** 31)], ['uint32', 2 ** 32 - 1], ['uint64', 2n ** 64n - 1n],
    ['guid', '0F8FAD5B-D9CB-469F-A165-70867728950E'], ['double', 3]
  ]
  for (const [type, value] of explicit) {
    assert.equal(root.set('x' + type, value, { type }).type, type)
    assert.equal(root.get('x' + type), value, type)
  }
})

test('blobs of every size round-trip', () => {
  const { root } = new Message('T')
  for (const size of [0, 1, 65535, 65536, 300000]) {
    const bytes = Buffer.alloc(size, 0xA5)
    assert.equal(root.set('b' + size, bytes).type, 'blob')
    assert.deepEqual(root.get('b' + size), bytes)
  }
})

test('setting a new type changes the type and keeps the children', () => {
  const { root } = new Message('T')
  root.set('x', 1).set('kid', 'still here')
  for (const [value, type] of [['text', 'string'], [2.5, 'double'], [9n, 'int64'], [null, 'null'], [false, 'bool'], [3, 'int32']]) {
    const x = root.set('x', value)
    assert.equal(x.type, type)
    assert.equal(x.value, value)
    assert.equal(x.get('kid'), 'still here')
  }
  assert.equal(root.entries().length, 1)
})

test('lists round-trip, and replace or are replaced', () => {
  const { root } = new Message('T')
  const items = [1, 2.5, 3n, 'four', true]
  root.set('l', items)
  assert.deepEqual(root.get('l'), items)
  root.set('l', [])
  assert.deepEqual(root.get('l'), [])
  const many = Array.from({ length: 3000 }, (_, i) => 'item ' + i)
  root.set('l', many)
  assert.deepEqual(root.get('l'), many)
  root.set('l', 5)
  assert.equal(root.get('l'), 5)
  root.set('l', [6])
  assert.deepEqual(root.get('l'), [6])
  assert.equal(root.entries().length, 1)
})

test('entries keep their order, and iteration yields fields', () => {
  const { root } = new Message('T')
  root.set('z', 1)
  root.set('list', [1])
  root.set('a', 2)
  assert.deepEqual(root.entries().map((e) => [e.name, e.kind]), [['z', 'field'], ['list', 'list'], ['a', 'field']])
  assert.deepEqual([...root].map((f) => f.name), ['z', 'a'])
})

test('has, get and delete', () => {
  const { root } = new Message('T')
  root.set('Pear', 1)
  root.set('L', [])
  assert.ok(root.has('pear') && root.has('L') && !root.has('plum'))
  assert.equal(root.get('plum'), undefined)
  assert.equal(root.child('plum'), undefined)
  assert.equal(root.delete('Pear'), true)
  assert.equal(root.delete('Pear'), false)
  assert.equal(root.has('Pear'), false)
})

test('a field survives heap growth, and is refused after its node is deleted', () => {
  const { root } = new Message('T')
  const field = root.set('keep', 'me')
  for (let i = 0; i < 5000; i++) root.set('n' + i, 'x'.repeat(50))
  assert.equal(field.value, 'me')
  root.delete('keep')
  root.set('other', 'reuses the block')
  assert.throws(() => field.value, STALE)
  assert.throws(() => field.set('a', 1), STALE)
})

test('attributes', () => {
  const f = new Message('T').root.set('Temp', 21.5)
  assert.deepEqual(f.attributes, {})
  assert.equal(f.deleteAttribute('unit'), false)
  f.setAttribute('unit', 'C').setAttribute('sensor', 4).setAttribute('gain', 0.5)
  assert.deepEqual(f.attributes, { unit: 'C', sensor: 4, gain: 0.5 })
  f.setAttribute('unit', 7)
  assert.equal(f.attributes.unit, 7)
  assert.equal(f.deleteAttribute('unit'), true)
  assert.deepEqual(f.attributes, { sensor: 4, gain: 0.5 })
  assert.equal(f.value, 21.5)
})

test('JSON and XML round-trip', () => {
  const m = new Message('Cue')
  m.root.set('Scene', 'Sunrise "é" <1>')
  m.root.set('Levels', [0, 128, 255])
  m.root.set('Lamp', null).set('Channel', 12)
  m.root.child('Lamp').setAttribute('unit', 'dmx')
  const expected = { Cue: { Scene: 'Sunrise "é" <1>', Levels: [0, 128, 255], Lamp: { '@unit': 'dmx', Channel: 12 } } }
  assert.deepEqual(JSON.parse(JSON.stringify(m)), expected)
  assert.deepEqual(Message.fromJSON(m.toJSONText({ indent: 2 })).toJSON(), expected)
  assert.deepEqual(Message.fromXML(m.toXML()).toJSON(), expected)
  assert.deepEqual(JSON.parse(m.toJSONText({ rooted: false })), expected.Cue)
  assert.equal(Message.fromJSON('{"a":1}', { rooted: false }).root.get('a'), 1n) // JSON integers are int64
})

test('XML keeps a root name that is not a legal tag', () => {
  const m = new Message('5 <cues> & "more"')
  m.root.set('a', 1)
  assert.equal(Message.fromXML(m.toXML({ indent: 2 })).name, m.name)
})

test('bad documents throw SyntaxError', () => {
  assert.throws(() => Message.fromJSON('{"a":'), SyntaxError)
  assert.throws(() => Message.fromXML('<a><b></a>'), SyntaxError)
})

test('files round-trip', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'msgcore-'))
  try {
    const file = path.join(dir, 'cué.p2p')
    const m = new Message('Cue')
    m.root.set('Scene', 'Sunrise')
    m.root.set('Id', 2n ** 40n)
    m.save(file)
    m.close()
    const back = Message.open(file)
    assert.equal(back.name, 'Cue')
    assert.equal(back.root.get('Scene'), 'Sunrise')
    assert.equal(back.root.get('Id'), 2n ** 40n)
    back.close()
    assert.throws(() => Message.open(path.join(dir, 'missing.p2p')), /could not load/)
    fs.writeFileSync(path.join(dir, 'junk.p2p'), 'not a message')
    assert.throws(() => Message.open(path.join(dir, 'junk.p2p')))
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('bad arguments throw and change nothing', () => {
  const { root } = new Message('T')
  root.set('l', [1])
  for (const name of ['', 'a.b', '@a', 'x'.repeat(64), 'a\0b']) assert.throws(() => root.set(name, 1), RangeError)
  assert.throws(() => root.set(5, 1), TypeError)
  assert.throws(() => root.set('a', {}), TypeError)
  assert.throws(() => root.set('a', undefined), TypeError)
  assert.throws(() => root.set('a', 'x\0y'), TypeError)
  assert.throws(() => root.set('a', 'x'.repeat(32768)), RangeError)
  assert.throws(() => root.set('a', 256, { type: 'uint8' }), RangeError)
  assert.throws(() => root.set('a', 2n ** 63n), RangeError)
  assert.throws(() => root.set('a', 1, { type: 'nope' }), TypeError)
  assert.throws(() => root.set('a', 'nope', { type: 'guid' }), TypeError)
  assert.throws(() => root.set('l', [1, {}]), TypeError)
  assert.deepEqual(root.entries().map((e) => e.name), ['l'])
  assert.deepEqual(root.get('l'), [1])
  assert.throws(() => new Field(), TypeError)
})

test('a closed message refuses use, and closing twice is safe', () => {
  const m = new Message('T')
  const { root } = m
  m.close()
  m.close()
  assert.throws(() => root.get('a'), /closed/)
  assert.throws(() => m.name, /closed/)
})

test('a worker thread can end during a call', async () => {
  const code = `const { Message } = require(${JSON.stringify(path.join(__dirname, '..'))})
    const m = new Message()
    require('node:worker_threads').parentPort.postMessage('ready')
    for (let i = 0; ; ++i) { m.root.set('a' + i % 50, 'x'); m.toJSONText() }`
  for (let i = 0; i < 10; ++i) {
    const worker = new Worker(code, { eval: true })
    await once(worker, 'message')
    await worker.terminate()
  }
})
