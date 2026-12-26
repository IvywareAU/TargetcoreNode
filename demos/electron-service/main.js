'use strict'
const { app, BrowserWindow, ipcMain } = require('electron')
const path = require('node:path')
const { Hub } = require('@ivyware/targetcore')

const pipe = process.env.DEMO_PIPE ?? 'targetcore-demo'
// The hub lives in the main process. The page gets plain values, through preload.js.
const hub = new Hub('Demo.App')
let window
let state = 'connecting'

function show (channel, value) {
  if (window && !window.isDestroyed()) window.webContents.send(channel, value)
}

function setState (value) {
  state = value
  show('state', state)
}

hub.map('Clock.Tick', ({ body }) => show('tick', {
  number: body.root.get('Number'), upSeconds: body.root.get('UpSeconds')
}))
// Also after the service has gone and come back: the hub reconnects by itself.
hub.on('open', () => {
  setState('connected')
  hub.send('Demo', 'Clock.Start')
})
hub.on('disconnect', () => setState('connecting'))

ipcMain.handle('state', () => state)
ipcMain.handle('machine', async () => {
  const reply = hub.next('Machine.Info', { signal: AbortSignal.timeout(3000) })
  hub.send('Demo', 'Machine.Get')
  const fields = (await reply).body.root
  return Object.fromEntries(Array.from(fields, ({ name, value }) => [name, value]))
})

app.whenReady().then(() => {
  window = new BrowserWindow({
    width: 560,
    height: 520,
    title: 'Targetcore demo',
    webPreferences: { preload: path.join(__dirname, 'preload.js') }
  })
  window.removeMenu()
  window.loadFile('index.html')
  hub.connect('Demo', { pipe }).catch(console.error)
})
app.on('window-all-closed', () => hub.close().then(() => app.quit()))
