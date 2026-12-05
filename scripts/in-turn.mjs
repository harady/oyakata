// Runs a heavy command (typecheck, test, build) once there is room for it on this computer, so
// that several working copies do not run them all at once (see apps/desktop/e2e/turn.mjs for the
// limits and how to change them).
//
//   node scripts/in-turn.mjs <name> <command and its arguments>

import { spawnSync } from 'node:child_process'
import { takeTurn, wrapHeavy } from '../apps/desktop/e2e/turn.mjs'

const [name, ...command] = process.argv.slice(2)
if (!name || !command.length) {
  console.error('Usage: node scripts/in-turn.mjs <name> <command>')
  process.exit(2)
}

/** An argument as the shell is to take it: as it is when plain, else quoted (spaces, &, …). */
const quoted = (arg) => {
  if (/^[\w@+=:,./\\*-]+$/.test(arg)) return arg
  if (process.platform !== 'win32') return `'${arg.replaceAll("'", `'\\''`)}'`
  // Quotes, and the backslashes before them, as programs on Windows read them.
  return `"${arg.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, '$1$1')}"`
}

wrapHeavy(name)
takeTurn(name, 'command')
// Through the shell, as package scripts run: pnpm and tsc are .cmd files on Windows.
const run = spawnSync(command.map(quoted).join(' '), { stdio: 'inherit', shell: true, windowsHide: true })
if (run.error) console.error(run.error.message)
process.exit(run.status ?? 1)
