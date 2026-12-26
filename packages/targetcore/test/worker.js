'use strict'
// Terminated by its test while messages flow.
const { parentPort } = require('node:worker_threads')
const { Hub } = require('..')
async function run () {
  const hub = new Hub('Worker')
  const client = new Hub('Worker.Client')
  await hub.listen({ memory: 'worker' })
  await client.connect('Worker', { memory: 'worker' })
  hub.map('*', () => client.send('Worker', 'Again', 'x'))
  client.send('Worker', 'Again', 'x')
  parentPort.postMessage('ready')
}
run()
