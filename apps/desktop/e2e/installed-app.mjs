// Starts an app that is already installed (not this repository's build), as a person's first start, and
// has it save a picture of its first screen (OYAKATA_SCREENSHOT) and quit. Used by
// .github/workflows/mac-check.yml on a Mac to see that the released app opens; it is not one of the checks
// `pnpm e2e` runs. A released app cannot be driven by Playwright (its fuses refuse the inspector).
//
//   node e2e/installed-app.mjs <path of the program inside the app> <folder for the picture>
//
// Runs on a temporary data folder, and ends the app before it finishes.

import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tempFolder } from './testData.mjs'

const [program, out] = process.argv.slice(2)
if (!program || !out) {
  console.error('Usage: node e2e/installed-app.mjs <program> <folder for the picture>')
  process.exit(2)
}
mkdirSync(out, { recursive: true })
const picture = join(resolve(out), 'first-screen.png')
const child = spawn(resolve(program), [], {
  env: { ...process.env, OYAKATA_USER_DATA: tempFolder(), OYAKATA_LANGUAGE: 'en', OYAKATA_SCREENSHOT: picture },
  stdio: 'ignore',
})
const exited = new Promise((done) => child.once('exit', (code, signal) => done({ code, signal })))
const timer = setTimeout(() => child.kill('SIGKILL'), 90_000)
const result = await exited
clearTimeout(timer)
const ok = existsSync(picture) && statSync(picture).size > 5_000
console.log(`${ok ? 'PASS' : 'FAIL'} the installed app showed its first screen and saved a picture (exit ${result.code ?? result.signal})`)
process.exit(ok ? 0 : 1)
