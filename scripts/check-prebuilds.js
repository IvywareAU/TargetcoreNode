'use strict'
// Stops `npm publish` from shipping the package in the current directory without a platform.
const fs = require('node:fs')
const path = require('node:path')
const root = process.cwd()
const addon = require(path.join(root, 'package.json')).name.split('/')[1]
const wanted = process.env.PREBUILDS?.split(',') ??
  ['win32-x64', 'win32-arm64'].map((p) => `${p}/${addon}.node.napi.node`).concat(
    ['x64', 'arm64'].flatMap((arch) => ['glibc', 'musl'].map((libc) =>
      `linux-${arch}/${addon}.node.napi.${libc}.node`)))
const missing = wanted.filter((p) => !fs.existsSync(path.join(root, 'prebuilds', p)))
if (missing.length) {
  console.error(`Missing prebuilt binaries: ${missing.join(', ')}`)
  process.exit(1)
}
