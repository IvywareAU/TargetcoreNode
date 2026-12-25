'use strict'
// Copy the built addon to where node-gyp-build looks for it. prebuildify does the same
// job but drives node-gyp, and this addon builds with CMake.
const fs = require('node:fs')
const path = require('node:path')
const root = path.join(__dirname, '..')
const arch = process.argv[2] ?? process.arch
let libc = ''
if (process.platform === 'linux') {
  libc = process.report.getReport().header.glibcVersionRuntime ? '.glibc' : '.musl'
}
const dir = path.join(root, 'prebuilds', `${process.platform}-${arch}`)
const target = path.join(dir, `msgcore.node.napi${libc}.node`)
fs.mkdirSync(dir, { recursive: true })
fs.copyFileSync(path.join(root, 'build', 'Release', 'msgcore.node'), target)
console.log(target)
