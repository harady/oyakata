// An agent run for a session runs with that session's account, wherever in the app it is run from.
// What it is run with is made in one place (main/agentHere.ts, and vendorStart for a session itself).
// This keeps it so: whoever starts a program in the main process, runs an agent with its usual account,
// or makes a session is listed here, with which account it has. Something new that is not listed fails:
// give it the account of the session it is for, then list it.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join, sep } from 'node:path'

const app = import.meta.dirname
const core = join(app, '..', '..', '..', 'packages', 'core', 'src')

/** Each source file under `dir` (no tests), by its path from there, without comments. */
function sources(dir: string): Map<string, string> {
  const found = new Map<string, string>()
  const look = (at: string) => {
    for (const d of readdirSync(at, { withFileTypes: true })) {
      const full = join(at, d.name)
      if (d.isDirectory()) look(full)
      else if (/\.tsx?$/.test(d.name) && !/\.test\.tsx?$/.test(d.name)) {
        found.set(full.slice(dir.length + 1).split(sep).join('/'), readFileSync(full, 'utf8').replace(/^\s*(\/\/|\/?\*).*$/gm, ''))
      }
    }
  }
  look(dir)
  return found
}

const main = sources(join(app, 'main'))
const count = (text: string, what: RegExp) => [...text.matchAll(what)].length

/** The ways a program is started (a function's own declaration is not a start). */
const START = /(?<!function )\b(?:runHidden|spawnHidden|spawnSyncHidden|execFileHidden|sideProgramHere|runClaudeOnce|startCodexServer|probe)\(/g

/** Files that run an agent: how many starts are in each, and where its account comes from. */
const AGENTS: Record<string, [starts: number, account: string]> = {}

/** Files that start other programs only, and which. */
const OTHERS: Record<string, string> = {}

/** Agents run with their usual account on purpose, or not for a session: how many in each file, and why. */
const USUAL: Record<string, [uses: number, why: string]> = {}

test('every start of a program says which account its agent has', () => {
  const starts = Object.fromEntries([...main].map(([name, text]) => [name, count(text, START)] as const).filter(([, n]) => n))
  assert.deepEqual(Object.keys(starts).sort(), [...Object.keys(AGENTS), ...Object.keys(OTHERS)].sort())
  for (const [name, [n, account]] of Object.entries(AGENTS)) {
    assert.equal(starts[name], n, `${name} starts programs in another number of places`)
    if (account === 'agentHere') assert.match(main.get(name)!, /\bagentHere\(/, name)
  }
})

test('an agent runs with its usual account only where it is said why', () => {
  const uses = Object.fromEntries([...main].map(([name, text]) => [name, count(text, /\b(?:agentHere|vendorEnv)\([^\n]*?, (?:null|undefined)[,)]/g)] as const).filter(([, n]) => n))
  assert.deepEqual(uses, Object.fromEntries(Object.entries(USUAL).map(([name, [n]]) => [name, n])))
})
