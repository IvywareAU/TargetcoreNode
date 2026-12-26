'use strict'
// Copy the built addon of the package in the current directory to where node-gyp-build
// looks for it. prebuildify does the same job but drives node-gyp, and these addons
// build with CMake.
const fs = require('node:fs')
const path = require('node:path')
const root = process.cwd()
const addon = require(path.join(root, 'package.json')).name.split('/')[1]
const arch = process.argv[2] ?? process.arch
let libc = ''
if (process.platform === 'linux') {
  libc = process.report.getReport().header.glibcVersionRuntime ? '.glibc' : '.musl'
}
const dir = path.join(root, 'prebuilds', `${process.platform}-${arch}`)
const target = path.join(dir, `${addon}.node.napi${libc}.node`)
fs.mkdirSync(dir, { recursive: true })
fs.copyFileSync(path.join(root, 'build', 'Release', `${addon}.node`), target)
console.log(target)
