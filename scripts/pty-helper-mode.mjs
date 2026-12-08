// Makes node-pty's spawn-helper executable, after every install.
//
//   node scripts/pty-helper-mode.mjs
//
// On macOS, node-pty starts each terminal through a small program of its own (spawn-helper). The
// node-pty 1.1.0 package ships its prebuilt helpers without the executable bit, so every terminal
// fails with "posix_spawnp failed", in development and in the packed app alike (the packer copies
// the file as it finds it). Builds compiled from source (Linux) are not affected; Windows has no
// helper. Remove this once node-pty ships the helpers executable.

import { chmodSync, existsSync, readdirSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

if (process.platform === 'win32') process.exit(0)

const desktop = join(dirname(fileURLToPath(import.meta.url)), '..', 'apps', 'desktop', 'package.json')
let ptyDir
try {
  ptyDir = dirname(createRequire(desktop).resolve('node-pty/package.json'))
} catch {
  process.exit(0) // Not installed (yet): nothing to fix.
}

const prebuilds = join(ptyDir, 'prebuilds')
if (!existsSync(prebuilds)) process.exit(0)
for (const folder of readdirSync(prebuilds)) {
  if (!folder.startsWith('darwin-')) continue
  const helper = join(prebuilds, folder, 'spawn-helper')
  if (!existsSync(helper)) continue
  const mode = statSync(helper).mode
  if ((mode & 0o111) !== 0o111) chmodSync(helper, mode | 0o755)
}
