import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { archiveRuns, archiveLaunch, archiveOutput, runArchive, type ArchiveEnd } from './main/archiveRun.ts'

const cwd = mkdtempSync(join(tmpdir(), 'oyakata-archive-'))
writeFileSync(join(cwd, 'ok.mjs'), "import { writeFileSync } from 'node:fs'\nwriteFileSync('ran.txt', process.env.OYAKATA_WORKTREE_NAME)\n")
writeFileSync(join(cwd, 'bad.mjs'), "console.log('x'.repeat(40000))\nconsole.error('no database: 接続できません')\nprocess.exitCode = 3\n")
writeFileSync(join(cwd, 'long.mjs'), "console.log('begun')\nsetInterval(() => {}, 1000)\n")
const env = { ...process.env, OYAKATA_WORKTREE_NAME: 'docs' }

test('runs in the worktree, with its variables', async () => {
  assert.deepEqual(await runArchive('node "ok.mjs"', { cwd, env }).ended, { ok: true })
  assert.equal(readFileSync(join(cwd, 'ran.txt'), 'utf8'), 'docs')
})

test('a failure says how it ended, with the end of what it wrote', async () => {
  const end = await runArchive('node bad.mjs', { cwd, env }).ended
  assert.ok(!end.ok && end.why === 'failed' && end.code !== 0)
  assert.match(end.output, /no database: 接続できません/)
  assert.ok(end.output.length <= 16 * 1024)
  const missing = await runArchive('no-such-program-here', { cwd, env }).ended
  assert.ok(!missing.ok && missing.why === 'failed' && missing.output.includes('no-such-program-here'), JSON.stringify(missing))
})

test('one that does not end is stopped after a while, or when asked', async () => {
  const late = await runArchive('node long.mjs', { cwd, env, timeoutMs: 3000 }).ended
  assert.ok(!late.ok && late.why === 'timeout')
  const run = runArchive('node long.mjs', { cwd, env })
  setTimeout(() => run.stop(), 1000)
  const stopped = await run.ended
  assert.ok(!stopped.ok && stopped.why === 'stopped')
})

test('cmd.exe gets the line as written', { skip: process.platform !== 'win32' }, async () => {
  const shell = { file: 'cmd.exe', args: [] }
  assert.deepEqual(archiveLaunch('echo "a b"', 'win32', shell), { file: 'cmd.exe', args: ['/d', '/s', '/c', '"echo "a b""'], verbatim: true })
  assert.deepEqual(await runArchive('node "ok.mjs" && node -e "process.exit(0)"', { cwd, env, shell }).ended, { ok: true })
})

test('what is not UTF-8 is read as the console of the computer writes, line by line', async () => {
  const japanese = Buffer.from([0x90, 0xda, 0x91, 0xb1, 0x0d, 0x0a]) // 接続, in code page 932
  const both = Buffer.concat([Buffer.from('接続 1\n'), japanese, Buffer.from('done\n')])
  const console932 = () => Promise.resolve(new TextDecoder('shift_jis'))
  assert.equal(await archiveOutput(both, 'win32', console932), '接続 1\n接続\r\ndone')
  const unasked = () => assert.fail('the console is asked only when it has to be')
  assert.equal(await archiveOutput(Buffer.from(' 接続\n'), 'win32', unasked), '接続')
  assert.equal(await archiveOutput(japanese, 'linux', unasked), japanese.toString('utf8').trim())
  assert.match(await archiveOutput(both, 'win32', () => Promise.resolve(null)), /^接続 1\n[^]*done$/)
})

test("cmd.exe's own words are read right, whatever the computer's language", { skip: process.platform !== 'win32' }, async () => {
  const end = await runArchive('no-such-program-here', { cwd, env, shell: { file: 'cmd.exe', args: [] } }).ended
  assert.ok(!end.ok && end.output.includes('no-such-program-here') && !end.output.includes('\ufffd'), JSON.stringify(end))
})

test('one can be stopped from the moment it is asked for', async () => {
  const runs = archiveRuns()
  let started = 0
  let end = (_: ArchiveEnd) => {}
  const start = () => {
    started++
    return { ended: new Promise<ArchiveEnd>((done) => (end = done)), stop: () => end({ ok: false, why: 'stopped', output: 'so far' }) }
  }
  let ready = (_: () => ReturnType<typeof start>) => {}
  const looking = () => new Promise<() => ReturnType<typeof start>>((done) => (ready = done))

  // While what comes first is looked at: it is not started.
  const early = runs.run('a', looking)
  assert.equal(runs.run('a', looking), early, 'asked for twice, it runs once')
  runs.stop('a')
  ready(start)
  assert.deepEqual(await early, { ok: false, why: 'stopped', output: '' })
  assert.equal(started, 0)

  // Nor is the worktree told to be ready to go, when there turned out to be nothing to run.
  const nothing = runs.run('a', async () => ({ ok: true }))
  runs.stop('a')
  assert.deepEqual(await nothing, { ok: false, why: 'stopped', output: '' })

  // Once it runs, and only the one named; the stop before is forgotten.
  const [late, other] = [runs.run('a', async () => start), runs.run('b', looking)]
  await new Promise((done) => setImmediate(done))
  assert.equal(started, 1)
  runs.stop('a')
  assert.deepEqual(await late, { ok: false, why: 'stopped', output: 'so far' })
  runs.stopAll()
  ready(start)
  assert.deepEqual(await other, { ok: false, why: 'stopped', output: '' })
  assert.equal(started, 1)
})
