'use strict'
const { spawnSync } = require('node:child_process')
const path = require('node:path')
const build = path.join(__dirname, 'build')
const configure = ['-S', __dirname, '-B', build, '-DCMAKE_BUILD_TYPE=Release', ...process.argv.slice(2)]
if (process.platform === 'win32') configure.push('-G', 'Visual Studio 18 2026')
for (const args of [configure, ['--build', build, '--config', 'Release', '--target', 'service', '--parallel', '4']]) {
  const { status, error } = spawnSync('cmake', args, { stdio: 'inherit' })
  if (error) throw error
  if (status) process.exit(status)
}
