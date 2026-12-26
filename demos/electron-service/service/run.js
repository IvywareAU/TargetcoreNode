'use strict'
const { spawn } = require('node:child_process')
const path = require('node:path')

/** Start the C++ service. Without options its output goes to this terminal. */
function run (args = [], options = { stdio: 'inherit' }) {
  const program = path.join(__dirname, 'build', 'bin', process.platform === 'win32' ? 'service.exe' : 'service')
  return spawn(program, args, options).on('error', () => {
    console.error('The service did not start. Build it first with: npm run service:build')
    process.exitCode = 1
  })
}
if (require.main === module) run(process.argv.slice(2))
module.exports = run
