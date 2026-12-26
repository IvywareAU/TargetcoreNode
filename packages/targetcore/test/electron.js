'use strict'
// Run by Electron itself: electron test/electron.js
const { app } = require('electron')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

app.whenReady().then(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'targetcore-electron-'))
  try {
    const { write, check } = require('./wire.js')
    const file = path.join(dir, 'electron.wire')
    await write(file)
    await check(file)
    console.log(`ok Electron ${process.versions.electron}, Node.js ${process.versions.node}`)
    app.exit(0)
  } catch (error) {
    console.error(error)
    app.exit(1)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
