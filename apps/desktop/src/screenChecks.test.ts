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
  // In every folder under src: the page's and the main process's too, not only those beside this one.
  const all = readdirSync(new URL('./', import.meta.url), { recursive: true }).map((n) => String(n).replaceAll('\\', '/'))
    .filter((n) => n.endsWith('.test.ts') && !n.split('/').includes('node_modules')).map((n) => `src/${n}`)
  assert.ok(all.includes('src/renderer/src/sideChats.test.ts') && all.includes('src/main/resetAttempts.test.ts'), 'the ones in folders are found')
  const parts = unitTestParts(3)
  assert.deepEqual(parts.flat().sort(), all.sort())
  assert.ok(parts[0]!.length < parts[1]!.length, 'the first has other work too')
  // `pnpm test` runs the same list, as one part, so a test file in a folder is not left out there either.
  const scripts = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).scripts as Record<string, string>
  assert.match(scripts.test!, /node scripts\/unitTests\.mjs 1 1$/)
})

test('no check waits on a promise with waitForFunction, which takes the promise itself for true', () => {
  const e2e = new URL('../e2e/', import.meta.url)
  for (const name of readdirSync(e2e).filter((n) => n.endsWith('.mjs')))
    assert.doesNotMatch(readFileSync(new URL(name, e2e), 'utf8'), /waitForFunction\(\s*(async\b|\([^)]*\) => window\.oyakata\.)/, `${name}: use waitInPage (e2e/waitInPage.mjs)`)
})

interface Job { if?: string; permissions?: Record<string, string>; environment?: string; steps?: { name?: string; run?: string }[] }

test('a break made on purpose counts as noticed only when the check itself failed', async () => {
  const { howItEnded, noticed, sshRuns } = (await import(new URL('../e2e/expect-fail.mjs', import.meta.url).href)) as {
    howItEnded: (code: number | null, log: string) => string
    noticed: (ends: string[]) => boolean
    sshRuns: (steps: { run?: string }[]) => { name: string; host: string; args: string[]; before: string }[]
  }
  assert.equal(howItEnded(1, 'PASS one\nFAIL two\n'), 'failed')
  assert.equal(howItEnded(0, 'PASS one\n'), 'passed')
  assert.equal(howItEnded(0, 'skipped: no distribution of WSL named\n'), 'skipped')
  assert.equal(howItEnded(1, 'Error: no such file\n'), 'other', 'it said FAIL of nothing')
  assert.equal(howItEnded(2, 'No such check: chatt\n'), 'other')
  assert.equal(howItEnded(null, 'FAIL one\n'), 'other')
  for (const added of ['FAIL chat.e2e.mjs was still running after 6 minutes and was ended', 'FAIL a console window showed: cmd', 'FAIL the app had an error nothing caught:', 'The app crashed (134).', 'A page of the app crashed: file://'])
    assert.equal(howItEnded(1, `FAIL one\n${added}\n`), 'other', added)

  assert.ok(noticed(['failed']))
  assert.ok(noticed(['passed', 'failed']), 'on one of its two hosts')
  for (const ends of [[], ['passed'], ['skipped'], ['skipped', 'passed'], ['failed', 'other']]) assert.ok(!noticed(ends), ends.join())

  // Every check the job for SSH runs can be named, with the change of the server's shell kept in its place.
  const { jobs } = load(readFileSync(new URL('../../../.github/workflows/screen-checks.yml', import.meta.url), 'utf8')) as { jobs: Record<string, Job> }
  const runs = sshRuns(jobs.ssh!.steps!)
  assert.equal(runs.length, jobs.ssh!.steps!.filter((step) => step.run?.includes('.e2e.mjs')).length)
  assert.deepEqual(runs[0], { name: 'far-windows', host: 'far-admin', args: ['e2e/far-windows.e2e.mjs', 'far-admin'], before: '' })
  assert.deepEqual(runs.filter((r) => r.before).map((r) => [r.name, r.host]), [['far-windows', 'far-person']])
})

test('a run on a pull request takes the label, and has no secret and nothing it can write to', () => {
  const text = readFileSync(new URL('../../../.github/workflows/screen-checks.yml', import.meta.url), 'utf8')
  const { on, permissions, jobs } = load(text) as { on: Record<string, { types?: string[] }>; permissions: Record<string, string>; jobs: Record<string, Job> }
  // pull_request_target would run with the repository's own rights.
  assert.deepEqual(Object.keys(on).sort(), ['pull_request', 'workflow_call', 'workflow_dispatch'])
  assert.deepEqual(on.pull_request?.types, ['labeled'])
  assert.match(jobs.groups?.if ?? '', /github\.event\.label\.name == 'screen-checks'/)
  assert.doesNotMatch(text, /secrets\./)
  for (const given of [permissions, ...Object.values(jobs).map((job) => job.permissions ?? {})])
    for (const [what, level] of Object.entries(given)) assert.equal(level, 'read', what)
  for (const job of Object.values(jobs)) assert.equal(job.environment, undefined)
  // What calls it: main, each night or by hand, handing over no secret either.
  const nightly = readFileSync(new URL('../../../.github/workflows/nightly.yml', import.meta.url), 'utf8')
  assert.deepEqual(Object.keys((load(nightly) as { on: object }).on).sort(), ['schedule', 'workflow_dispatch'])
  assert.doesNotMatch(nightly, /secrets|write/)
})
