// Runs a heavy command (typecheck, test, build) once there is room for it on this computer, so
// that several working copies do not run them all at once (see apps/desktop/e2e/turn.mjs for the
// limits and how to change them).
//
//   node scripts/in-turn.mjs <name> <command and its arguments>

import { spawnSync } from 'node:child_process'
import { takeTurn } from '../apps/desktop/e2e/turn.mjs'

const [name, ...command] = process.argv.slice(2)
if (!name || !command.length) {
  console.error('Usage: node scripts/in-turn.mjs <name> <command>')
  process.exit(2)
}
takeTurn(name, 'command')
// Through the shell, as package scripts run: pnpm and tsc are .cmd files on Windows.
const run = spawnSync(command.join(' '), { stdio: 'inherit', shell: true, windowsHide: true })
if (run.error) console.error(run.error.message)
process.exit(run.status ?? 1)
