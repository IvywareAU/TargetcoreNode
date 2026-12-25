'use strict'
// Stops `npm publish` from shipping a package that lacks a platform.
const fs = require('node:fs')
const path = require('node:path')
const wanted = process.env.MSGCORE_PREBUILDS?.split(',') ??
  ['win32-x64/msgcore.node.napi.node', 'win32-arm64/msgcore.node.napi.node',
    'linux-x64/msgcore.node.napi.glibc.node', 'linux-arm64/msgcore.node.napi.glibc.node',
    'linux-x64/msgcore.node.napi.musl.node', 'linux-arm64/msgcore.node.napi.musl.node']
const missing = wanted.filter((p) => !fs.existsSync(path.join(__dirname, '..', 'prebuilds', p)))
if (missing.length) {
  console.error(`Missing prebuilt binaries: ${missing.join(', ')}`)
  process.exit(1)
}
