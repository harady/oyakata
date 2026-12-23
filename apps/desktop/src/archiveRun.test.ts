import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { archiveLaunch, runArchive } from './main/archiveRun.ts'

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
