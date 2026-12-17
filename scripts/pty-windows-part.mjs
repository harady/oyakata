// Gives node-pty 1.1.0 the Windows part that is safe when two terminals end at once, after every
// install.
//
//   node scripts/pty-windows-part.mjs
//
// node-pty 1.1.0, its newest full release, keeps its list of terminals on Windows without a lock,
// and each terminal takes itself off it on a thread of its own. Two programs ending at about the
// same moment ended the whole app, or left it waiting in a message box that says "Assertion failed"
// (microsoft/node-pty#921). 1.2.0-beta.13 is the first build with the lock, and its source of this
// part (src/win/conpty.cc) differs from 1.1.0's in nothing else, so only that file is taken from it
// (`node-pty-windows-part` in apps/desktop/package.json). The scripts, and every other system's
// parts, stay 1.1.0's. Remove this once node-pty 1.2.0 is out and used.
//
// For both processors, whichever this computer has: the Arm app is packed on an x64 one.

import { copyFileSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const desktop = join(dirname(fileURLToPath(import.meta.url)), '..', 'apps', 'desktop', 'package.json')
let used, fixed
try {
  used = dirname(createRequire(desktop).resolve('node-pty/package.json'))
  fixed = dirname(createRequire(desktop).resolve('node-pty-windows-part/package.json'))
} catch {
  process.exit(0) // Not installed (yet), or without what only development needs: nothing to fix.
}

for (const folder of ['win32-x64', 'win32-arm64']) {
  const from = join(fixed, 'prebuilds', folder, 'conpty.node')
  const to = join(used, 'prebuilds', folder, 'conpty.node')
  if (existsSync(to) && readFileSync(to).equals(readFileSync(from))) continue
  // Taken away first: pnpm links the file to the one in its store, which other projects use too.
  rmSync(to, { force: true })
  copyFileSync(from, to)
}

// Said among the library's scripts too, which the mark of the session host's code covers (see
// apps/desktop/src/shared/hostFingerprint.ts): a host left running with the old part is replaced.
// In words, as a part that is signed differs from release to release, and every update would then
// replace the host. On Windows alone (the Windows app is packed there), as no other system's changes.
if (process.platform === 'win32') {
  const { version } = JSON.parse(readFileSync(join(fixed, 'package.json'), 'utf8'))
  writeFileSync(join(used, 'lib', 'windowsPart.js'), `// prebuilds/win32-*/conpty.node are those of node-pty ${version}.\n`)
}
