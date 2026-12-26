'use strict'
// Runs the app and the C++ service, uses the page, and restarts the service.
const { app, BrowserWindow } = require('electron')
const assert = require('node:assert/strict')
const { once } = require('node:events')

process.env.DEMO_PIPE = `targetcore-demo-${process.pid}`
const run = require('./service/run.js')
const start = () => run([process.env.DEMO_PIPE], { stdio: 'inherit' })
let service

async function test () {
  service = start()
  const [, window] = await once(app, 'browser-window-created')
  await once(window.webContents, 'did-finish-load')
  const page = (code) => window.webContents.executeJavaScript(code)
  const until = async (code) => {
    for (const end = Date.now() + 30000; Date.now() < end;) {
      if (await page(code)) return
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
    throw new Error(`Never true: ${code}. The page says: ${await page('document.body.innerText')}`)
  }
  await until("state.textContent === 'Connected' && Number(number.textContent) >= 2")
  await page('ask.click()')
  await until('machine.children.length === 6')
  assert.match(await page('machine.innerText'), process.platform === 'win32' ? /Windows/ : /Linux/)

  service.kill()
  await until("state.textContent.startsWith('Waiting') && ask.disabled")
  service = start()
  await until("state.textContent === 'Connected' && number.textContent === '1'")
  if (process.env.DEMO_SCREENSHOT) {
    await page('ask.click()')
    await until("number.textContent === '3'")
    require('node:fs').writeFileSync(process.env.DEMO_SCREENSHOT, (await window.webContents.capturePage()).toPNG())
  }
}

test().then(() => {
  console.log('ok The app and the service talk, also after the service restarts')
  return 0
}, (error) => {
  console.error(error)
  return 1
}).then((code) => {
  service?.kill()
  app.exit(code)
})
require('./main.js')
