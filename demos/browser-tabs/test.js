'use strict'
// Opens the page twice, and sends a note each way. Electron is only the browser here.
const { app, BrowserWindow } = require('electron')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const start = require('./server.js')

const TEXT = 'Žluťoučký kůň <b>&amp; 😀'

async function openTab (url, x) {
  const window = new BrowserWindow({ width: 600, height: 520, x, y: 40 })
  await window.loadURL(url)
  const run = (code) => window.webContents.executeJavaScript(code)
  const until = async (code) => {
    for (const end = Date.now() + 20000; Date.now() < end;) {
      if (await run(code)) return
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
    throw new Error(`Never true: ${code}. The page says: ${await run('document.body.innerText')}`)
  }
  await until('Boolean(me)')
  return { window, run, until, address: await run('me.address') }
}

async function test () {
  const url = await start(0)
  const one = await openTab(url, 0)
  const two = await openTab(url, 620)
  for (const [from, to] of [[one, two], [two, one]]) {
    await from.until(`document.getElementById('to').value === '${to.address}'`)
    await from.run(`text.value = ${JSON.stringify(TEXT)}; form.requestSubmit()`)
    await to.until('received.children.length === 1')
    assert.equal(await to.run("received.querySelector('b').textContent"), from.address)
    assert.equal(await to.run("received.querySelector('span').textContent"), TEXT)
  }
  if (process.env.DEMO_SCREENSHOT) {
    await new Promise((resolve) => setTimeout(resolve, 500))
    fs.writeFileSync(process.env.DEMO_SCREENSHOT, (await one.window.webContents.capturePage()).toPNG())
  }
  const post = (body, headers) => fetch(`${url}send`, { method: 'POST', body: JSON.stringify(body), headers })
  assert.equal((await post({ key: 'guess', to: one.address, message: { Note: { Text: 'x' } } })).status, 403)
  const key = await one.run('me.key')
  assert.equal((await post({ key, to: two.address, message: { Note: { List: [{ a: 1 }] } } })).status, 400)
  assert.equal((await post({ key, to: two.address, message: { Note: 1 } }, { origin: 'http://example.com' })).status, 403)

  two.window.destroy()
  await one.until("document.getElementById('to').options.length === 0")
  assert.equal((await post({ key, to: two.address, message: { Note: { Text: 'x' } } })).status, 204)
  await one.until("document.getElementById('status').textContent.includes('gone')")
}

app.on('window-all-closed', () => {})
app.whenReady().then(test).then(() => {
  console.log('ok Two tabs exchange messages through the hub')
  app.exit(0)
}, (error) => {
  console.error(error)
  app.exit(1)
})
