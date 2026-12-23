// Writes into timings.json how long each check took in a run of them, for groups.mjs to split them by.
// Checks added since the table was last written count as a middling one until it is, so write it anew
// from a full run now and then:
//
//   gh run view <run id> --log | node e2e/timings-update.mjs
//
// Only a check that passed is read, in the last of the times it did; one that did not run keeps its
// seconds, and one that is gone is left out.

import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

/**
 * @param {Record<string, number>} old
 * @param {string} log
 * @param {string[]} checks the checks there are now
 * @returns {Record<string, number>}
 */
export function timingsFromLog(old, log, checks) {
  const seen = {}
  for (const [, name, seconds] of log.matchAll(/=== ([\w-]+)\.e2e\.mjs: passed in (\d+)s/g)) seen[name] = Number(seconds)
  const merged = { ...old, ...seen }
  return Object.fromEntries(checks.filter((name) => name in merged).sort().map((name) => [name, merged[name]]))
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const here = dirname(fileURLToPath(import.meta.url))
  const file = join(here, 'timings.json')
  const checks = readdirSync(here).filter((n) => n.endsWith('.e2e.mjs')).map((n) => n.replace('.e2e.mjs', ''))
  const old = JSON.parse(readFileSync(file, 'utf8'))
  const next = timingsFromLog(old, readFileSync(0, 'utf8'), checks)
  const changed = Object.keys(next).filter((n) => next[n] !== old[n]).length
  if (!changed) {
    console.error('No check that passed is named in what was given; timings.json is as it was.')
    process.exit(1)
  }
  writeFileSync(file, JSON.stringify(next, null, 2) + '\n')
  console.log(`${changed} of ${Object.keys(next).length} checks have new seconds`)
}
