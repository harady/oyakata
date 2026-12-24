// The end-to-end checks on GitHub's machines (.github/workflows/screen-checks.yml): how they are
// split (e2e/groups.mjs), and what a run on someone else's pull request cannot reach.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { load } from 'js-yaml'

const { splitChecks } = (await import(new URL('../e2e/groups.mjs', import.meta.url).href)) as {
  splitChecks: (names: string[], most: number, seconds: Record<string, number>) => string[][]
}

test('the groups hold every check once and take about as long as each other', () => {
  const seconds = { long: 100, half: 50, other: 50, short: 10, brief: 10 }
  assert.deepEqual(splitChecks(['brief', 'half', 'long', 'other', 'short'], 2, seconds), [['brief', 'long'], ['half', 'other', 'short']])
  assert.deepEqual(splitChecks(['long', 'half'], 12, seconds), [['long'], ['half']])
  assert.deepEqual(splitChecks(['long', 'new', 'newer'], 2, seconds), [['long'], ['new', 'newer']], 'one without a time is a middling one')

  const all = readdirSync(new URL('../e2e/', import.meta.url)).filter((n) => n.endsWith('.e2e.mjs')).map((n) => n.replace('.e2e.mjs', ''))
  const times = JSON.parse(readFileSync(new URL('../e2e/timings.json', import.meta.url), 'utf8')) as Record<string, number>
  const groups = splitChecks(all, 12, times)
  assert.deepEqual(groups.flat().sort(), [...all].sort())
})

test('the parts of the unit tests hold every test file once', async () => {
  const { unitTestParts } = (await import(new URL('../scripts/unitTests.mjs', import.meta.url).href)) as { unitTestParts: (parts: number) => string[][] }
  const all = readdirSync(new URL('./', import.meta.url)).filter((n) => n.endsWith('.test.ts')).map((n) => `src/${n}`)
  const parts = unitTestParts(3)
  assert.deepEqual(parts.flat().sort(), all.sort())
  assert.ok(parts[0]!.length < parts[1]!.length, 'the first has other work too')
})

test('no check waits on a promise with waitForFunction, which takes the promise itself for true', () => {
  const e2e = new URL('../e2e/', import.meta.url)
  for (const name of readdirSync(e2e).filter((n) => n.endsWith('.mjs')))
    assert.doesNotMatch(readFileSync(new URL(name, e2e), 'utf8'), /waitForFunction\(\s*(async\b|\([^)]*\) => window\.oyakata\.)/, `${name}: use waitInPage (e2e/waitInPage.mjs)`)
})

interface Job { if?: string; permissions?: Record<string, string>; environment?: string }

test('a run on a pull request takes the label, and has no secret and nothing it can write to', () => {
  const text = readFileSync(new URL('../../../.github/workflows/screen-checks.yml', import.meta.url), 'utf8')
  const { on, permissions, jobs } = load(text) as { on: Record<string, { types?: string[] }>; permissions: Record<string, string>; jobs: Record<string, Job> }
  // pull_request_target would run with the repository's own rights.
  assert.deepEqual(Object.keys(on).sort(), ['pull_request', 'workflow_dispatch'])
  assert.deepEqual(on.pull_request?.types, ['labeled'])
  assert.match(jobs.groups?.if ?? '', /github\.event\.label\.name == 'screen-checks'/)
  assert.doesNotMatch(text, /secrets\./)
  for (const given of [permissions, ...Object.values(jobs).map((job) => job.permissions ?? {})])
    for (const [what, level] of Object.entries(given)) assert.equal(level, 'read', what)
  for (const job of Object.values(jobs)) assert.equal(job.environment, undefined)
})
