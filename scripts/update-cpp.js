// Moves the packages to a C++ release:
//
//   node scripts/update-cpp.js targetcore 4.2.0
//   node scripts/update-cpp.js msgcore 5.0.2
//
// Sets the commit in cpp-sources.env, and the next patch version of each package it
// changes, unless that package's version is not on npm yet. For new functions, raise
// the version by hand. Prints a title for the commit.
'use strict'
const { execFileSync } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')

const root = path.join(__dirname, '..')
const [library, version] = process.argv.slice(2)
const libraries = {
  // Both binaries contain Msgcore.
  msgcore: { repo: 'Msgcore', packages: ['msgcore', 'targetcore'] },
  targetcore: { repo: 'Targetcore', packages: ['targetcore'] },
}

function edit(file, pattern, replacement) {
  const full = path.join(root, file)
  const text = fs.readFileSync(full, 'utf8')
  if (!pattern.test(text)) throw new Error(`${file}: no match for ${pattern}`)
  fs.writeFileSync(full, text.replace(pattern, replacement))
}

function commitOf(repo, ...refs) {
  const lines = execFileSync('git', ['ls-remote', `https://github.com/IvywareAU/${repo}`, ...refs],
    { encoding: 'utf8' }).trim().split('\n')
  // An annotated tag has a second line, ending in ^{}, with the commit it points to.
  const sha = (lines.find((line) => line.endsWith('^{}')) ?? lines[0]).split('\t')[0]
  if (!/^[0-9a-f]{40}$/.test(sha)) throw new Error(`${repo} has no ${refs[0]}`)
  return sha
}

async function onNpm(name, wanted) {
  const reply = await fetch(`https://registry.npmjs.org/${name.replace('/', '%2f')}`)
  if (reply.status === 404) return false
  if (!reply.ok) throw new Error(`npm answered ${reply.status} for ${name}`)
  return wanted in (await reply.json()).versions
}

async function main() {
  if (!Object.hasOwn(libraries, library ?? '') || !/^\d+\.\d+\.\d+$/.test(version ?? '')) {
    throw new Error('usage: node scripts/update-cpp.js msgcore|targetcore X.Y.Z')
  }
  const { repo, packages } = libraries[library]
  const sha = commitOf(repo, `refs/tags/v${version}`, `refs/tags/v${version}^{}`)
  if (fs.readFileSync(path.join(root, 'cpp-sources.env'), 'utf8').includes(sha)) {
    throw new Error(`cpp-sources.env already has ${repo} ${version}`)
  }
  edit('cpp-sources.env', new RegExp(`^${library.toUpperCase()}_REF=.*$`, 'm'),
    `${library.toUpperCase()}_REF=${sha}`)
  if (library === 'msgcore') {
    // MsgcoreUtils has no releases of its own; it follows Msgcore.
    edit('cpp-sources.env', /^MSGCOREUTILS_REF=.*$/m, `MSGCOREUTILS_REF=${commitOf('MsgcoreUtils', 'HEAD')}`)
  }

  for (const name of packages) {
    const file = path.join(root, 'packages', name, 'package.json')
    const old = JSON.parse(fs.readFileSync(file, 'utf8')).version
    if (!await onNpm(`@ivyware/${name}`, old)) continue
    const next = old.replace(/\d+$/, (patch) => Number(patch) + 1)
    edit(`packages/${name}/package.json`, /("version": ")[^"]+/, `$1${next}`)
    edit('package-lock.json', new RegExp(`("packages/${name}": \\{\\s+(?:"name": "[^"]+",\\s+)?"version": ")[^"]+`), `$1${next}`)
    edit('README.md', new RegExp(`(\\(packages/${name}\\) \\| )[\\d.]+`), `$1${next}`)
  }
  console.log(`Build with ${repo} ${version}`)
}

main().catch((error) => {
  console.error(error.message)
  process.exitCode = 1
})
