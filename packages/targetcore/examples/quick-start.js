'use strict'
// Start it twice: first `node quick-start.js server`, then `node quick-start.js`.
const { Hub } = require('@ivyware/targetcore')
const { Message } = require('@ivyware/msgcore')

const transport = { pipe: 'targetcore-quick-start' }

async function server () {
  const hub = new Hub('App')
  hub.map('Greet', (message) => {
    const reply = new Message('Greeting')
    reply.root.set('Text', `Hello, ${message.body.root.get('Name')}`)
    message.reply('Greeting', reply)
  })
  hub.on('open', (peer) => console.log(`${peer} connected`))
  await hub.listen(transport)
  console.log('Waiting for clients')
}

async function client () {
  const hub = new Hub('App.Client')
  await hub.connect('App', transport)
  const reply = hub.next('Greeting', { signal: AbortSignal.timeout(5000) })
  const request = new Message('Greet')
  request.root.set('Name', 'Node.js')
  hub.send('App', 'Greet', request)
  console.log((await reply).body.root.get('Text'))
  await hub.close()
}

process.argv[2] === 'server' ? server() : client()
