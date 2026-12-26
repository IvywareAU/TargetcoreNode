'use strict'
// Needs two serial ports with a null-modem cable, or a virtual pair, between them:
//   TARGETCORE_SERIAL=COM5,COM6 node test/serial.test.js
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { Message } = require('@ivyware/msgcore')
const { Hub, createIdentity } = require('..')

const ports = process.env.TARGETCORE_SERIAL?.split(',')
const wired = { skip: !ports && 'TARGETCORE_SERIAL names no ports' }
const soon = (ms = 20000) => ({ signal: AbortSignal.timeout(ms) })

async function pair (t, server, client) {
  t.after(() => Promise.all([client.close(), server.close()]))
  await server.listen({ serial: ports[0] }, soon())
  await client.connect('App', { serial: ports[1] }, soon())
}

async function exchange (server, client) {
  server.map('Echo', (m) => m.reply('Echo.Reply', m.body ?? m.data))
  const ask = async (data) => {
    const reply = client.next('Echo.Reply', soon())
    client.send('App', 'Echo', data)
    return reply
  }
  assert.equal(String((await ask('over the wire')).data), 'over the wire')
  // Every byte value, including those that a terminal would act on.
  const large = Buffer.from(Array.from({ length: 30000 }, (_, i) => (i * 7) & 0xFF))
  assert.deepEqual((await ask(large)).data, large)
  const message = new Message('Reading')
  message.root.set('Level', 2.5)
  assert.equal((await ask(message)).body.root.get('Level'), 2.5)
  const arrived = server.messages('Count')
  for (let i = 0; i < 100; ++i) client.send('App', 'Count', String(i))
  for (let i = 0; i < 100; ++i) assert.equal(String((await arrived.next()).value.data), String(i))
}

test('serial: messages go both ways', wired, async (t) => {
  const [server, client] = ['App', 'App.Client'].map((address) => new Hub(address, { security: 'none' }))
  await pair(t, server, client)
  await exchange(server, client)
})

test('serial: a client can leave and another take its place', wired, async (t) => {
  const [server, first, second] = ['App', 'App.First', 'App.Second'].map((address) => new Hub(address, { security: 'none' }))
  t.after(() => Promise.all([first.close(), second.close(), server.close()]))
  await server.listen({ serial: ports[0] }, soon())
  for (const client of [first, second]) {
    await client.connect('App', { serial: ports[1] }, soon())
    const arrived = server.next('Hello', soon())
    client.send('App', 'Hello')
    assert.equal((await arrived).from, client.address)
    await client.close()
  }
})

test('serial: hubs with keys', wired, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'targetcore-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const file = (name) => path.join(dir, name)
  const addresses = ['App', 'App.Client']
  fs.writeFileSync(file('allow'), addresses.map((a) => createIdentity(a, file(a)).allowListLine).join('\n'))
  const [server, client] = addresses.map((address) => new Hub(address, {
    security: { identity: file(address), allowList: file('allow'), revocationList: false }
  }))
  await pair(t, server, client)
  await exchange(server, client)
})

test('serial: a port that is not there rejects listen()', async (t) => {
  const hub = new Hub('App', { security: 'none' })
  t.after(() => hub.close())
  const serial = process.platform === 'win32' ? 'COM250' : '/dev/targetcore-no-such-port'
  await assert.rejects(hub.listen({ serial }, soon()), { code: 'ERR_TARGETCORE_CONNECTION' })
})

test('serial: a local hub refuses it, and names are checked', async (t) => {
  const hub = new Hub('App')
  t.after(() => hub.close())
  const good = process.platform === 'win32' ? 'COM250' : '/dev/targetcore-no-such-port'
  await assert.rejects(hub.listen({ serial: good }, soon()), { code: 'ERR_TARGETCORE_CONNECTION' })
  await assert.rejects(hub.listen({ serial: 1 }), TypeError)
  for (const serial of ['', 'COM0', 'ttyUSB0', process.platform === 'win32' ? '/dev/ttyS0' : 'COM1']) {
    await assert.rejects(hub.listen({ serial }), RangeError, serial)
  }
})
