'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { fork, spawnSync } = require('node:child_process')
const { once } = require('node:events')
const fs = require('node:fs')
const net = require('node:net')
const os = require('node:os')
const path = require('node:path')
const { Worker } = require('node:worker_threads')
const { Message } = require('@ivyware/msgcore')
const { Hub, createIdentity, targetcoreVersion } = require('..')

const soon = (ms = 10000) => ({ signal: AbortSignal.timeout(ms) })
let names = 0
const unique = () => `targetcore-test-${process.pid}-${++names}`

async function freePort () {
  const server = net.createServer().listen(0, '127.0.0.1')
  await once(server, 'listening')
  const { port } = server.address()
  server.close()
  await once(server, 'close')
  return port
}

// Hubs that close when the test ends.
function hubs (t, security, ...addresses) {
  return addresses.map((address) => {
    const hub = new Hub(address, { security })
    t.after(() => hub.close())
    return hub
  })
}

async function pair (t, security, transport) {
  const [server, client] = hubs(t, security, 'App', 'App.Client')
  await server.listen(transport, soon())
  await client.connect('App', transport, soon())
  return [server, client]
}

test('reports the Targetcore version', () => assert.match(targetcoreVersion, /^\d+\.\d+\.\d+/))

for (const [kind, security, transport] of [
  ['memory', 'local', async () => ({ memory: unique() })],
  ['named pipe', 'local', async () => ({ pipe: unique() })],
  ['TCP', 'none', async () => ({ tcp: await freePort() })]
]) {
  test(`messages go both ways over ${kind}`, async (t) => {
    const [server, client] = await pair(t, security, await transport())
    server.map('Echo', (m) => m.reply('Echo.Reply', m.body ?? m.data))
    const ask = async (data) => {
      const reply = client.next('Echo.*', { from: 'App', ...soon() })
      client.send('App', 'Echo', data)
      return reply
    }
    assert.equal(String((await ask('héllo 😀')).data), 'héllo 😀')
    assert.deepEqual((await ask(Buffer.alloc(0))).data, Buffer.alloc(0))
    const large = Buffer.from(Array.from({ length: 30000 }, (_, i) => (i * 7) & 0xFF))
    assert.deepEqual((await ask(large)).data, large)
    const empty = await ask()
    assert.equal(empty.data, null)
    assert.equal(empty.body.root.entries().length, 0)
  })
}

test('a structured body keeps its types', async (t) => {
  const [server, client] = await pair(t, 'local', { memory: unique() })
  const sent = new Message('Everything')
  for (const [type, value] of [
    ['bool', true], ['int8', -128], ['uint8', 255], ['int16', -32768], ['uint16', 65535],
    ['int32', -(2 ** 31)], ['uint32', 2 ** 32 - 1], ['int64', -(2n ** 63n)], ['uint64', 2n ** 64n - 1n],
    ['double', Math.PI], ['string', 'héllo 😀'], ['null', null], ['blob', Buffer.alloc(300, 7)],
    ['guid', '0F8FAD5B-D9CB-469F-A165-70867728950E']
  ]) sent.root.set('f_' + type, value, { type })
  sent.root.set('list', [1, -2.5, 3n, 'four', true])
  sent.root.set('none', [])
  const parent = sent.root.set('parent', 1).setAttribute('unit', 'C').setAttribute('gain', 0.5)
  parent.set('child', 'nested').set('grandchild', 2)
  const arrived = server.next('*', soon())
  client.send('App', 'Everything', sent)
  const { body, data } = await arrived
  assert.equal(data, null)
  const shape = (field) => field.entries().map((e) => e.kind === 'field'
    ? [e.name, e.field.type, e.field.value, e.field.attributes, shape(e.field)]
    : [e.name, e.kind, field.get(e.name)])
  assert.deepEqual(shape(body.root), shape(sent.root))
})

test('a message passes through the hubs between', async (t) => {
  for (const [security, transport] of [
    ['local', () => ({ pipe: unique() })], ['none', async () => ({ tcp: await freePort() })]
  ]) {
    const [top, left, right, leaf] = hubs(t, security, 'Net', 'Net.Left', 'Net.Right', 'Net.Right.Leaf')
    const [first, second] = [await transport(), await transport()]
    await top.listen(first, soon())
    await right.listen(second, soon())
    await left.connect('Net', first, soon())
    await right.connect('Net', first, soon())
    await leaf.connect('Net.Right', second, soon())
    leaf.map('Ask', (m) => m.reply('Answer', `${m.from} said ${m.data}`))
    const answer = left.next('Answer', soon())
    left.send('Net.Right.Leaf', 'Ask', 'hi')
    const { from, data } = await answer
    assert.deepEqual([from, String(data)], ['Net.Right.Leaf', 'Net.Left said hi'])
  }
})

test('the sender hears of a message with no route', async (t) => {
  const [, client] = await pair(t, 'local', { memory: unique() })
  const report = once(client, 'undeliverable', soon())
  client.send('App.Nobody', 'Lost', 'x')
  const [{ id, to, reason }] = await report
  assert.deepEqual([id, to], ['Lost', 'App.Nobody'])
  assert.match(reason, /not deliverable/)
})

test('next() goes ahead of map(), then iterators, then unhandled', async (t) => {
  const [server, client] = await pair(t, 'local', { memory: unique() })
  const seen = []
  server.on('unhandled', (m) => seen.push(['unhandled', m.id]))
  server.map('Cue.*', (m) => seen.push(['map', m.id]))
  const next = server.next('Cue.Go', soon())
  const iterator = server.messages('Log?')
  for (const id of ['Cue.Go', 'Cue.Go', 'Log1', 'Log2', 'Other', 'End']) client.send('App', id)
  await server.next('End', soon())
  assert.equal((await next).id, 'Cue.Go')
  assert.deepEqual(seen, [['map', 'Cue.Go'], ['unhandled', 'Other']])
  assert.equal((await iterator.next()).value.id, 'Log1')
  await server.close()
  const rest = []
  for await (const m of iterator) rest.push(m.id)
  assert.deepEqual(rest, ['Log2'])
})

test('messages arrive in order', async (t) => {
  const [server, client] = await pair(t, 'none', { tcp: await freePort() })
  const iterator = server.messages()
  for (let i = 0; i < 2000; ++i) client.send('App', 'Count', String(i))
  for (let i = 0; i < 2000; ++i) assert.equal(String((await iterator.next()).value.data), String(i))
})

test('refuses what it cannot carry', async (t) => {
  const [hub] = hubs(t, 'local', 'App')
  assert.throws(() => hub.send('App', 'Big', Buffer.alloc(33000)), { name: 'RangeError', code: 'ERR_TARGETCORE_TOO_LARGE' })
  const big = new Message('Big')
  for (let i = 0; i < 5; ++i) big.root.set('b' + i, Buffer.alloc(20000))
  assert.throws(() => hub.send('App', 'Big', big), { name: 'RangeError', code: 'ERR_TARGETCORE_TOO_LARGE' })
  for (const address of ['', 'a..b', 'a b', 'a.*', '.a', 'a\0b']) {
    assert.throws(() => hub.send(address, 'X'), RangeError, address)
    assert.throws(() => new Hub(address), RangeError, address)
  }
  assert.throws(() => hub.send('App', 'x'.repeat(64)), RangeError)
  assert.throws(() => hub.send('App', 'X', 5), TypeError)
  await assert.rejects(hub.listen({}), TypeError)
  await assert.rejects(hub.listen({ tcp: 0 }), RangeError)
  await assert.rejects(hub.listen({ tcp: 80, host: '10.0.0.1' }), RangeError)
  assert.throws(() => new Hub('App', { security: 'off' }), TypeError)
  assert.throws(() => new Hub('App', { security: { identity: 'a', allowList: 'b' } }), /revocationList/)
})

test('a local hub takes TCP from this machine only', async (t) => {
  const tcp = await freePort()
  const [server] = await pair(t, undefined, { tcp })
  await assert.rejects(server.listen({ tcp: await freePort(), host: '0.0.0.0' }, { accept: 'Out.*' }), RangeError)
  const [client] = hubs(t, undefined, 'App.Other')
  await assert.rejects(client.connect('App', { tcp, host: '192.0.2.1' }, soon()), { code: 'ERR_TARGETCORE_CONNECTION' })
})

test('a port in use rejects listen()', async (t) => {
  const tcp = await freePort()
  const [one, two] = hubs(t, 'none', 'One', 'Two')
  await one.listen({ tcp }, soon())
  await assert.rejects(two.listen({ tcp }, soon()), { code: 'ERR_TARGETCORE_CONNECTION' })
})

test('TCP listens on this machine only, unless told otherwise', async (t) => {
  const outside = Object.values(os.networkInterfaces()).flat().find((a) => a.family === 'IPv4' && !a.internal)
  if (!outside) return t.skip('no network')
  const reach = (port) => new Promise((resolve) => {
    const socket = net.connect({ port, host: outside.address, timeout: 2000 })
    const done = (value) => () => { socket.destroy(); resolve(value) }
    socket.on('connect', done(true)).on('error', done(false)).on('timeout', done(false))
  })
  const [one, two] = hubs(t, 'none', 'One', 'Two')
  const [inside, open] = [await freePort(), await freePort()]
  await one.listen({ tcp: inside }, soon())
  await two.listen({ tcp: open, host: '0.0.0.0' }, soon())
  assert.equal(await reach(inside), false)
  assert.equal(await reach(open), true)
})

test('connect() waits for the hub, and a signal stops the wait', async (t) => {
  const pipe = unique()
  const [server, client, other] = hubs(t, 'local', 'App', 'App.Client', 'App.Other')
  const connected = client.connect('App', { pipe }, soon())
  const [{ retrying }] = await once(client, 'connect-failed', soon())
  assert.equal(retrying, true)
  await server.listen({ pipe }, soon())
  await connected
  await assert.rejects(other.connect('App', { pipe: unique() }, soon(200)), { name: 'TimeoutError' })
})

test('close() ends what waits, and tells the peer', async (t) => {
  const [server, client] = await pair(t, 'local', { memory: unique() })
  const next = assert.rejects(client.next(), { code: 'ERR_TARGETCORE_CLOSED' })
  const read = client.messages().next()
  const gone = once(server, 'disconnect', soon())
  await Promise.all([client.close(), client.close()])
  await next
  assert.deepEqual(await read, { value: undefined, done: true })
  assert.equal((await gone)[0], 'App.Client')
  assert.equal(client.closed, true)
  assert.throws(() => client.send('App', 'X'), { code: 'ERR_TARGETCORE_CLOSED' })
})

test('two processes talk over a named pipe', async (t) => {
  const pipe = unique()
  const child = fork(path.join(__dirname, 'peer.js'), ['App', pipe])
  await once(child, 'message', soon())
  const [client] = hubs(t, 'local', 'App.Client')
  await client.connect('App', { pipe }, soon())
  const reply = client.next('Echo.Reply', soon())
  client.send('App', 'Echo', 'between processes')
  assert.equal(String((await reply).data), 'between processes')
  child.disconnect()
  assert.deepEqual(await once(child, 'exit', soon()), [0, null])
})

test('keys: listed peers get in, sealed messages cross a relay, others stay out', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'targetcore-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const file = (name) => path.join(dir, name)
  const addresses = ['Net', 'Net.A', 'Net.B', 'Net.Stranger']
  const ids = addresses.map((address) => createIdentity(address, file(address)))
  assert.equal(ids[0].created, true)
  assert.deepEqual(createIdentity('Net', file('Net')), { ...ids[0], created: false })
  fs.writeFileSync(file('allow'), ids.slice(0, 3).map((id) => id.allowListLine).join('\n'))
  const [top, a, b, stranger] = addresses.map((address) => {
    const hub = new Hub(address, { security: { identity: file(address), allowList: file('allow'), revocationList: false } })
    t.after(() => hub.close())
    return hub
  })
  const tcp = await freePort()
  await top.listen({ tcp }, soon())
  await a.connect('Net', { tcp }, soon())
  await b.connect('Net', { tcp }, soon())
  const arrived = b.next('Secret', soon())
  a.send('Net.B', 'Secret', 'sealed')
  assert.equal(String((await arrived).data), 'sealed')
  const refused = once(top, 'connect-failed', soon())
  stranger.connect('Net', { tcp }).catch(() => {})
  assert.match((await refused)[0].error.message, /Net\.Stranger/)
  assert.throws(() => new Hub('X', { security: { identity: file('none'), allowList: file('allow'), revocationList: false } }),
    { code: 'ERR_TARGETCORE_KEYS' })
})

test('a worker thread can end while its hubs work', async () => {
  const worker = new Worker(path.join(__dirname, 'worker.js'))
  await once(worker, 'message', soon())
  await new Promise((resolve) => setTimeout(resolve, 100))
  await worker.terminate()
})

test('a process can exit with open hubs, and an unref() hub does not hold it', () => {
  const run = (code) => spawnSync(process.execPath, ['-e', `const { Hub } = require(${JSON.stringify(path.join(__dirname, '..'))}); ${code}`],
    { timeout: 20000, encoding: 'utf8' })
  for (const code of [
    `new Hub('App').listen({ memory: 'x' }).then(() => process.exit(0))`,
    `new Hub('App').unref()`,
    `const h = new Hub('App'); h.close().then(() => console.log('closed'))`
  ]) {
    const { status, stderr } = run(code)
    assert.equal(status, 0, `${code}\n${stderr}`)
  }
})
