'use strict'
// Proves that hubs on different platforms understand each other, by recording what two
// hubs say over TCP on one platform and playing it to hubs on another.
//   node test/wire.js write <file>     node test/wire.js check <directory>
const assert = require('node:assert/strict')
const { once } = require('node:events')
const fs = require('node:fs')
const net = require('node:net')
const path = require('node:path')
const { Message } = require('@ivyware/msgcore')
const { Hub } = require('..')

const soon = () => ({ signal: AbortSignal.timeout(20000) })
const BYTES = Buffer.from(Array.from({ length: 5000 }, (_, i) => (i * 7) & 0xFF))
const FIELDS = [
  ['bool', true], ['int8', -128], ['uint16', 65535], ['int32', -(2 ** 31)], ['int64', -(2n ** 63n)],
  ['uint64', 2n ** 64n - 1n], ['double', Math.PI], ['string', 'héllo 😀'], ['null', null], ['blob', BYTES]
]

function sendAll (hub, to) {
  hub.send(to, 'Wire.Bytes', BYTES)
  const m = new Message('Fields')
  for (const [type, value] of FIELDS) m.root.set('f_' + type, value, { type })
  m.root.set('list', [1, -2.5, 3n, 'four', true])
  m.root.set('parent', 1).setAttribute('unit', 'C').set('child', 'nested')
  hub.send(to, 'Wire.Žluť', m)
}

async function receiveAll (hub, from) {
  const messages = hub.messages('Wire.*')
  const bytes = (await messages.next()).value
  assert.deepEqual([bytes.id, bytes.from, bytes.data], ['Wire.Bytes', from, BYTES])
  const { id, body: { root } } = (await messages.next()).value
  assert.equal(id, 'Wire.Žluť')
  for (const [type, value] of FIELDS) {
    assert.equal(root.child('f_' + type).type, type)
    assert.deepEqual(root.get('f_' + type), value, type)
  }
  assert.deepEqual(root.get('list'), [1, -2.5, 3n, 'four', true])
  assert.equal(root.child('parent').get('child'), 'nested')
  assert.deepEqual(root.child('parent').attributes, { unit: 'C' })
}

const within = (promise) => Promise.race([promise, new Promise((resolve, reject) => {
  setTimeout(() => reject(new Error('Timed out')), 20000).unref()
})])

async function listen (onSocket) {
  const server = net.createServer(onSocket).listen(0, '127.0.0.1')
  await once(server, 'listening')
  return server
}

async function withHub (address, work) {
  const hub = new Hub(address, { security: 'none' })
  try { return await work(hub) } finally { await hub.close() }
}

async function serve (hub) {
  const probe = await listen()
  const tcp = probe.address().port
  probe.close()
  await once(probe, 'close')
  await hub.listen({ tcp }, soon())
  return tcp
}

async function write (file) {
  const recorded = { client: [], server: [] }
  await withHub('Wire', (server) => withHub('Wire.Client', async (client) => {
    const tcp = await serve(server)
    const proxy = await listen((near) => {
      const far = net.connect(tcp, '127.0.0.1')
      for (const [from, to, log] of [[near, far, recorded.client], [far, near, recorded.server]]) {
        from.on('data', (bytes) => { log.push(bytes); to.write(bytes) })
        from.on('close', () => to.destroy())
        from.on('error', () => to.destroy())
      }
    })
    await client.connect('Wire', { tcp: proxy.address().port }, soon())
    const both = Promise.all([receiveAll(server, 'Wire.Client'), receiveAll(client, 'Wire')])
    sendAll(client, 'Wire')
    sendAll(server, 'Wire.Client')
    await within(both)
    proxy.close()
  }))
  fs.writeFileSync(file, JSON.stringify(Object.fromEntries(
    Object.entries(recorded).map(([side, log]) => [side, Buffer.concat(log).toString('base64')]))))
}

async function check (file) {
  const { client, server } = JSON.parse(fs.readFileSync(file, 'utf8'))
  await withHub('Wire', async (hub) => {
    const tcp = await serve(hub)
    const received = receiveAll(hub, 'Wire.Client')
    const socket = net.connect(tcp, '127.0.0.1')
    socket.on('error', () => {}).resume()
    socket.write(Buffer.from(client, 'base64'))
    await within(received)
    socket.destroy()
  })
  await withHub('Wire.Client', async (hub) => {
    const received = receiveAll(hub, 'Wire')
    // The client speaks first, so answer only once it has.
    const player = await listen((socket) => {
      socket.on('error', () => {}).resume()
      socket.once('data', () => socket.write(Buffer.from(server, 'base64')))
    })
    await hub.connect('Wire', { tcp: player.address().port }, soon())
    await within(received)
    player.close()
  })
}

if (require.main === module) {
  const run = async () => {
    const [mode, target] = process.argv.slice(2)
    if (mode === 'write') return write(target)
    const files = fs.readdirSync(target).filter((f) => f.endsWith('.wire'))
    assert.ok(files.length, `No .wire files in ${target}`)
    for (const f of files) {
      await check(path.join(target, f))
      console.log(`ok ${f}`)
    }
  }
  run().then(() => process.exit(0), (error) => {
    console.error(error)
    process.exit(1)
  })
}
module.exports = { write, check }
