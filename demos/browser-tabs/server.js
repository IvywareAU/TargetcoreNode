'use strict'
// Each tab gets a hub of its own, below the hub "Web", so tabs have addresses and
// messages between them take the same way as between any other hubs.
//
//   GET  /events   server-sent events: hello, tabs, message, undeliverable
//   POST /send     { key, to, message }, where message is the JSON form of a Message
const { randomUUID } = require('node:crypto')
const fs = require('node:fs')
const http = require('node:http')
const path = require('node:path')
const { Message } = require('@ivyware/msgcore')
const { Hub } = require('@ivyware/targetcore')

const FILES = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/page.js': ['page.js', 'text/javascript; charset=utf-8']
}
const MAX_REQUEST = 100000
const web = new Hub('Web')
const tabs = new Map()      // the tab's secret key -> { hub, tell }
let count = 0

function tellTabs () {
  const addresses = Array.from(tabs.values(), ({ hub }) => hub.address)
  for (const { tell } of tabs.values()) tell('tabs', addresses)
}

async function openTab (request, response) {
  const hub = new Hub(`Web.Tab${++count}`)
  const key = randomUUID()
  const tell = (event, data) => response.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
  response.on('close', () => {
    if (tabs.delete(key)) tellTabs()
    hub.close()
  })
  hub.map('*', ({ from, body }) => {
    if (!body) return
    tell('message', { from, message: body.toJSON() })
    body.close()
  })
  hub.on('undeliverable', ({ to }) => tell('undeliverable', { to }))
  await hub.connect('Web', { memory: 'tabs' })
  if (response.destroyed) return
  response.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' })
  tabs.set(key, { hub, tell })
  tell('hello', { address: hub.address, key })
  tellTabs()
}

async function send (request, response) {
  let text = ''
  for await (const part of request.setEncoding('utf8')) {
    text += part
    if (text.length > MAX_REQUEST) return response.writeHead(413).end()
  }
  let message
  try {
    const { key, to, message: json } = JSON.parse(text)
    const tab = tabs.get(key)
    if (!tab) return response.writeHead(403).end()
    message = Message.fromJSON(JSON.stringify(json))
    tab.hub.send(to, message.name, message)
    response.writeHead(204).end()
  } catch (error) {
    response.writeHead(400, { 'content-type': 'text/plain; charset=utf-8' }).end(error.message)
  } finally {
    message?.close()
  }
}

const server = http.createServer((request, response) => {
  // Another site's page can reach this machine's ports too. Its requests carry its name.
  const own = [`localhost:${server.address().port}`, `127.0.0.1:${server.address().port}`]
  const { host, origin } = request.headers
  if (!own.includes(host) || (origin && !own.includes(origin.replace('http://', '')))) {
    return response.writeHead(403).end()
  }
  const route = `${request.method} ${request.url}`
  const failed = (error) => {
    console.error(error)
    response.destroy()
  }
  if (route === 'GET /events') return openTab(request, response).catch(failed)
  if (route === 'POST /send') return send(request, response).catch(failed)
  const file = request.method === 'GET' && Object.hasOwn(FILES, request.url) && FILES[request.url]
  if (!file) return response.writeHead(404).end()
  response.writeHead(200, {
    'content-type': file[1],
    'content-security-policy': "default-src 'none'; connect-src 'self'; script-src 'self'; style-src 'unsafe-inline'"
  })
  fs.createReadStream(path.join(__dirname, 'public', file[0])).pipe(response)
})

/** Resolves to the address to open. */
async function start (port) {
  await web.listen({ memory: 'tabs' })
  await new Promise((resolve, reject) => server.on('error', reject).listen(port, '127.0.0.1', resolve))
  return `http://localhost:${server.address().port}/`
}

if (require.main === module) {
  start(Number(process.env.PORT ?? 8080)).then(
    (url) => console.log(`Open ${url} in two tabs`),
    (error) => { console.error(error.message); process.exit(1) })
}
module.exports = start
