// Runs the end-to-end checks one after another: every `e2e/*.e2e.mjs`, in name order. A new
// check needs only its file here; no list to add it to. One that fails does not stop the rest;
// at the end, those that failed are listed and the run fails.
//
//   pnpm build && pnpm e2e                 every check
//   pnpm e2e chat files                    only these (a name, with or without .e2e.mjs)
//
// Each check runs as its own process, as it would alone (`node e2e/<name>.e2e.mjs`). After each, what
// it left running is ended, even when it was killed and could not do so itself (see testData.mjs).

import { spawnSync } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { endLeftovers } from './testData.mjs'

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

const failed = []
const started = Date.now()
for (const [i, name] of chosen.entries()) {
  console.log(`\n=== ${name} (${i + 1} of ${chosen.length})`)
  const t0 = Date.now()
  const run = spawnSync(process.execPath, [join(here, name)], { stdio: 'inherit', cwd: join(here, '..') })
  const seconds = Math.round((Date.now() - t0) / 1000)
  // A check ended by a signal (as by a timeout) could not end what it started.
  endLeftovers()
  const ok = run.status === 0
  if (!ok) failed.push(name)
  console.log(`=== ${name}: ${ok ? 'passed' : `failed (exit ${run.status ?? run.signal})`} in ${seconds}s`)
}

const minutes = ((Date.now() - started) / 60000).toFixed(1)
console.log(`\n${chosen.length - failed.length} of ${chosen.length} checks passed in ${minutes} min`)
if (failed.length) {
  console.log(`Failed:\n${failed.map((n) => `  ${n}  (again: node e2e/${n})`).join('\n')}`)
  process.exit(1)
}
