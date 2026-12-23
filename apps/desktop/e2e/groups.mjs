// Splits the end-to-end checks into groups that take about as long as each other, for machines that
// run one group each at the same time (.github/workflows/screen-checks.yml).
//
//   node e2e/groups.mjs <most groups> [names...]     every check, or only these
//
// Prints the groups as JSON, [{"group": 1, "checks": "chat files"}, ...], and with GITHUB_OUTPUT
// set also hands them to the workflow as `groups`. How long a check takes comes from timings.json
// (seconds, from a run of all of them; timings-update.mjs writes it); one not in it yet counts as a middling one,
// and is named, on the page of the run too: with many, the groups come out uneven.

import { appendFileSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

/**
 * @param {string[]} names
 * @param {number} most
 * @param {Record<string, number>} seconds
 * @returns {string[][]}
 */
export function splitChecks(names, most, seconds) {
  const known = Object.values(seconds).sort((a, b) => a - b)
  const middling = known[Math.floor(known.length / 2)] ?? 1
  const cost = (name) => seconds[name] ?? middling
  const groups = Array.from({ length: Math.min(most, names.length) }, () => ({ names: [], load: 0 }))
  // The longest first, each to the group that has the least so far.
  for (const name of [...names].sort((a, b) => cost(b) - cost(a) || (a < b ? -1 : 1))) {
    const group = groups.reduce((least, g) => (g.load < least.load ? g : least))
    group.names.push(name)
    group.load += cost(name)
  }
  return groups.map((g) => g.names.sort())
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const here = dirname(fileURLToPath(import.meta.url))
  const all = readdirSync(here).filter((n) => n.endsWith('.e2e.mjs')).map((n) => n.replace('.e2e.mjs', ''))
  const most = Number(process.argv[2])
  const asked = process.argv.slice(3).flatMap((a) => a.split(/\s+/)).filter(Boolean)
  const unknown = asked.filter((a) => !all.includes(a))
  if (!Number.isInteger(most) || most < 1 || unknown.length) {
    console.error(unknown.length ? `No such check: ${unknown.join(', ')}` : 'How many groups at most?')
    process.exit(2)
  }
  const names = asked.length ? all.filter((n) => asked.includes(n)) : all
  const seconds = JSON.parse(readFileSync(join(here, 'timings.json'), 'utf8'))
  const groups = splitChecks(names, most, seconds)
  const unknownLength = names.filter((n) => !(n in seconds))
  if (unknownLength.length) {
    const said = `${unknownLength.length} of ${names.length} checks have no seconds in timings.json (see timings-update.mjs): ${unknownLength.join(', ')}`
    console.error(said)
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, said + '\n')
  }
  const text = JSON.stringify(groups.map((checks, i) => ({ group: i + 1, checks: checks.join(' ') })))
  console.log(text)
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `groups=${text}\n`)
}
