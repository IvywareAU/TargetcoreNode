'use strict'
// Builds the package in the current directory. Extra arguments go to cmake-js, for
// example: npm run build -w @ivyware/msgcore -- --arch arm64
const { spawnSync } = require('node:child_process')
const args = [require.resolve('cmake-js/bin/cmake-js'), 'compile', ...process.argv.slice(2)]
// The C++ libraries build with Visual Studio 2026 only.
if (process.platform === 'win32') args.push('-G', 'Visual Studio 18 2026')
const { status, error } = spawnSync(process.execPath, args, {
  stdio: 'inherit',
  env: { CMAKE_BUILD_PARALLEL_LEVEL: '4', ...process.env }
})
if (error) throw error
process.exit(status ?? 1)
