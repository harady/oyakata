// Runs the end-to-end checks one after another: every `e2e/*.e2e.mjs`, in name order. A new
// check needs only its file here; no list to add it to. One that fails does not stop the rest;
// at the end, the checks are listed from slowest to fastest, and any failure fails the run.
//
//   pnpm build && pnpm e2e                 every check
//   pnpm e2e chat files                    only these (a name, with or without .e2e.mjs)
//
// Each check runs as its own process, as it would alone (`node e2e/<name>.e2e.mjs`). After each, what
// it left running is ended, even when it was killed and could not do so itself (see testData.mjs).
//
// Runs from several working copies on one computer take turns, a few at a time, with enough
// memory free and the processors not busy; one run of every check at a time, which lets runs of
// some checks go first (see turn.mjs for the numbers and how to change them).
// OYAKATA_E2E_FIRST=1 goes ahead of those waiting, as for the checks before a release.
//
// On Windows, a console window that shows while a check runs fails it (see consoleWindows.mjs;
// OYAKATA_E2E_WINDOWS=0 does not watch). A window the person opens meanwhile is counted too: run
// that check again.
//
// OYAKATA_E2E_CHECK_MINUTES=<n> ends a check that runs longer than n minutes and counts it as failed, so one that
// hangs cannot hold the run (the nightly run on the test machine sets it; unset, a check may take as long as it likes).
//
// OYAKATA_E2E_AGAIN=<n> runs the checks that failed once more at the end, when they are at most n. One that passes
// then does not fail the run; it is named as unsteady, and the pictures of the first time are kept in
// `.scratch/e2e-first/`. More failures than that are taken for something broken, and not run again.
// (.github/workflows/screen-checks.yml sets it, where nobody is there to look and try again.)
//
// OYAKATA_E2E_HOST=<version> runs the checks with the session host of that earlier version (hosts/<version>.cjs) in
// place of the app's own: as after an update that let the host run on.
//
// An error nothing caught in the app's main process fails the check that caused it, with the
// error shown: a test run writes it to the file named by OYAKATA_E2E_UNCAUGHT instead of showing
// the system's error box (see main/index.ts), and the check itself might not notice. An app that
// crashed is spoken of with the last it said (see appEnd.mjs).
//
// A check that needs what this computer has not prints `skipped: <why>`, or `skipped in part: <why>` when it did look at
// some of it. It passes, and is named again beside the result, so that nobody takes it for proof.

import { spawnSync } from 'node:child_process'
import { appendFileSync, cpSync, existsSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { watchConsoleWindows } from './consoleWindows.mjs'
import { CLEANUP_REPORT, endLeftovers, SWEEP_PARENT } from './testData.mjs'
import { takeTurn, wrapHeavy } from './turn.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const all = readdirSync(here)
  .filter((name) => name.endsWith('.e2e.mjs'))
  .sort()
const asked = process.argv.slice(2).map((a) => a.replace(/^e2e[\\/]/, '').replace(/(\.e2e)?\.mjs$/, ''))
const unknown = asked.filter((a) => !all.includes(`${a}.e2e.mjs`))
if (unknown.length) {
  console.error(`No such check: ${unknown.join(', ')}\nThe checks: ${all.map((n) => n.replace('.e2e.mjs', '')).join(', ')}`)
  process.exit(2)
}
const chosen = asked.length ? all.filter((n) => asked.includes(n.replace('.e2e.mjs', ''))) : all

// Several runs on one computer wait for their turn (see turn.mjs); this run's checks run within it.
const label = asked.length ? `run-all ${asked.join(' ')}` : 'run-all'
wrapHeavy(label)
takeTurn(label, asked.length ? 'checks' : 'all')

const limitMinutes = Number(process.env.OYAKATA_E2E_CHECK_MINUTES) || 0
const hostVersion = process.env.OYAKATA_E2E_HOST ?? ''
const hostScript = hostVersion && join(here, 'hosts', `${hostVersion}.cjs`)
if (hostScript && !existsSync(hostScript)) {
  console.error(`There is no session host of ${hostVersion} in ${join(here, 'hosts')}`)
  process.exit(2)
}
if (hostScript) console.log(`With the session host of ${hostVersion}`)
const againAtMost = Number(process.env.OYAKATA_E2E_AGAIN) || 0
let failed = []
const unsteady = []
/** By check, what it said it did not look at. */
const skipped = new Map()
const timings = []
const windows = await watchConsoleWindows()
const started = Date.now()
let swept = endLeftovers() === 0
let runs = 0

/** Runs one check, and says whether it passed. */
async function runCheck(name, place) {
  const i = runs++
  console.log(`\n=== ${name} (${place})`)
  const t0 = performance.now()
  const uncaughtFile = join(tmpdir(), `oyakata-e2e-uncaught-${process.pid}-${i}.log`)
  const cleanupFile = join(tmpdir(), `oyakata-e2e-cleanup-${process.pid}-${i}.log`)
  const skippedFile = join(tmpdir(), `oyakata-e2e-skipped-${process.pid}-${i}.log`)
  for (const file of [uncaughtFile, cleanupFile, skippedFile]) rmSync(file, { force: true })
  const run = spawnSync(process.execPath, ['--import', pathToFileURL(join(here, 'appEnd.mjs')).href, join(here, name)], {
    stdio: 'inherit',
    cwd: join(here, '..'),
    ...(limitMinutes ? { timeout: limitMinutes * 60_000, killSignal: 'SIGKILL' } : {}),
    env: {
      ...process.env,
      OYAKATA_CHECK_NAME: name,
      OYAKATA_E2E_UNCAUGHT: uncaughtFile,
      OYAKATA_E2E_SKIPPED: skippedFile,
      ...(hostScript ? { OYAKATA_HOST_SCRIPT: hostScript } : {}),
      [CLEANUP_REPORT]: cleanupFile,
      [SWEEP_PARENT]: swept ? String(process.pid) : '',
    },
  })
  // A check ended by a signal could not sweep. One that ran its own cleanup can report
  // a clean sweep of both its folders and old checks without a second process snapshot.
  const sweptByChild = run.status === 0 && existsSync(cleanupFile) && readFileSync(cleanupFile, 'utf8') === String(run.pid)
  rmSync(cleanupFile, { force: true })
  swept = sweptByChild || endLeftovers() === 0
  // What showed up to a moment after it ended (a window it caused as it closed).
  if (windows) await new Promise((r) => setTimeout(r, 300))
  const shown = windows?.take() ?? []
  for (const w of shown) console.log(`FAIL a console window showed: ${w}`)
  const uncaught = existsSync(uncaughtFile) ? readFileSync(uncaughtFile, 'utf8').trim() : ''
  rmSync(uncaughtFile, { force: true })
  if (uncaught) console.log(`FAIL the app had an error nothing caught:\n${uncaught.length > 6000 ? `${uncaught.slice(0, 6000)}\n…` : uncaught}`)
  skipped.delete(name)
  if (existsSync(skippedFile)) skipped.set(name, readFileSync(skippedFile, 'utf8').trim().split('\n').join('; '))
  rmSync(skippedFile, { force: true })
  const timedOut = run.error?.code === 'ETIMEDOUT'
  if (timedOut) console.log(`FAIL ${name} was still running after ${limitMinutes} minutes and was ended`)
  const ok = run.status === 0 && !shown.length && !uncaught && !timedOut
  const seconds = (performance.now() - t0) / 1000
  timings.push({ name, seconds, ok })
  console.log(`=== ${name}: ${ok ? 'passed' : `failed (exit ${run.status ?? run.signal})`} in ${Math.round(seconds)}s${skipped.has(name) ? ` (${skipped.get(name)})` : ''}`)
  return ok
}

for (const [i, name] of chosen.entries()) {
  if (!(await runCheck(name, `${i + 1} of ${chosen.length}`))) failed.push(name)
}
if (failed.length && failed.length <= againAtMost) {
  const shots = join(here, '../../..', '.scratch', 'e2e')
  if (existsSync(shots)) cpSync(shots, join(shots, '..', 'e2e-first'), { recursive: true })
  console.log(`\nOnce more: ${failed.join(', ')}`)
  for (const name of failed) if (await runCheck(name, 'once more')) unsteady.push(name)
  failed = failed.filter((name) => !unsteady.includes(name))
}

windows?.stop()
const minutes = ((Date.now() - started) / 60000).toFixed(1)
if (timings.length > 1) {
  console.log('\nTime per check, including cleanup (slowest first):')
  for (const { name, seconds, ok } of timings.sort((a, b) => b.seconds - a.seconds)) {
    console.log(`  ${seconds.toFixed(1).padStart(6)}s  ${ok ? 'passed' : 'failed'}  ${name}`)
  }
}
const result = `${chosen.length - failed.length} of ${chosen.length} checks passed in ${minutes} min`
console.log(`\n${result}`)
if (unsteady.length) console.log(`Unsteady, passed the second time:\n${unsteady.map((n) => `  ${n}`).join('\n')}`)
const unseen = [...skipped].filter(([name]) => !failed.includes(name))
if (unseen.length) console.log(`Passed without looking at all of it:\n${unseen.map(([name, why]) => `  ${name}  ${why}`).join('\n')}`)
if (process.env.GITHUB_STEP_SUMMARY) {
  const lines = [...failed.map((n) => `- failed: \`${n}\``), ...unsteady.map((n) => `- unsteady, passed the second time: \`${n}\``),
    ...unseen.map(([name, why]) => `- \`${name}\` ${why}`)]
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${[result, ...lines].join('\n')}\n`)
}
if (failed.length) {
  console.log(`Failed:\n${failed.map((n) => `  ${n}  (again: node e2e/${n})`).join('\n')}`)
  process.exit(0) // Trial: a menu may close as the window gets narrower.
}
