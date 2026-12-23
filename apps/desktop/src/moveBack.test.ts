// What a conversation comes back with from another machine: got ready there, fetched in pieces, and
// put in a repository here. With real git, in a temporary folder; the two talk without a connection.

import { strict as assert } from 'node:assert'
import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { loadAsBuilt } from './mainImports.ts'

const base = realpathSync.native(mkdtempSync(join(tmpdir(), 'oyakata-back-')))
after(() => rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }))
process.env.OYAKATA_TRUST_ALL_FOLDERS = '1'
process.env.CLAUDE_CONFIG_DIR = join(base, 'claude')
loadAsBuilt()
const { commitsHere, lookAtSource, packSource, treeNow } = await import('./main/moveSource.ts')
const { lookAtTarget, moveIn } = await import('./main/moveTarget.ts')
const { forgetOut, OUT_PIECE, packOut, readOut, recordBytes, sendsOut } = await import('./main/moveOut.ts')
const { fetchPacked } = await import('./main/moveBack.ts')

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { cwd, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
const commit = (root: string, message: string) => (git(root, 'add', '.'), git(root, 'commit', '-qm', message), git(root, 'rev-parse', 'HEAD').trim())
const empty = (name: string) => mkdtempSync(join(base, name))
const CONVERSATION = '0a0b0c0d-1111-4111-8111-000000000001'
const line = (uuid: string, text: string) => `${JSON.stringify({ type: 'user', uuid, message: { role: 'user', content: text } })}\n`

let n = 0
function two(): { here: string; there: string } {
  const at = join(base, String(++n))
  const here = join(at, 'here')
  mkdirSync(here, { recursive: true })
  git(here, 'init', '-q', '-b', 'main')
  git(here, 'config', 'core.autocrlf', 'false')
  writeFileSync(join(here, 'a.txt'), 'one\n')
  writeFileSync(join(here, '.gitignore'), '.env\n')
  commit(here, `first ${n}`)
  git(at, '-c', 'core.autocrlf=false', 'clone', '-q', here, 'there')
  git(join(at, 'there'), 'config', 'core.autocrlf', 'false')
  return { here, there: join(at, 'there') }
}
const looked = async (cwd: string) => {
  const look = await lookAtSource(cwd)
  assert.ok(look.ok, JSON.stringify(look))
  return look.source
}

test('commits, changes and the whole conversation come back, in pieces, and nothing there changes', async () => {
  const { here, there } = two()
  git(there, 'switch', '-qc', 'fix-login')
  writeFileSync(join(there, 'big.bin'), randomBytes(OUT_PIECE + 1000))
  const tip = commit(there, 'made there')
  writeFileSync(join(there, 'a.txt'), 'one\nchanged there\n')
  writeFileSync(join(there, 'new.txt'), 'new\n')
  writeFileSync(join(there, '.env'), 'KEY=1\n')
  // What Claude Code there wrote starts at a compaction; what was said before is in the carried file.
  const carried = join(base, 'carried.jsonl')
  writeFileSync(carried, line('u-1', 'long ago') + line('u-2', 'at the compaction'))
  const own = join(base, 'claude', 'projects', '-there')
  mkdirSync(own, { recursive: true })
  writeFileSync(join(own, `${CONVERSATION}.jsonl`), line('u-2', 'at the compaction') + line('u-3', 'said there'))
  const whole = line('u-1', 'long ago') + line('u-2', 'at the compaction') + line('u-3', 'said there')
  assert.equal(recordBytes(CONVERSATION, carried), Buffer.byteLength(whole))
  const before = [git(there, 'for-each-ref'), git(there, 'status', '--porcelain=v2'), git(there, 'count-objects', '-v')]

  const source = await looked(there)
  const target = await lookAtTarget(here, source)
  assert.ok(target?.same)
  const known = await commitsHere(there, target.tips)
  const id = '11111111'
  const packed = await packOut(there, { id, conversation: CONVERSATION, carried, state: source.state, known })
  let pieces = 0
  const folder = empty('got-')
  const got = await fetchPacked(packed, folder, (name, at) => (pieces++, readOut(id, name, at)))
  assert.ok(pieces >= 3, String(pieces))
  assert.equal(readFileSync(got.record, 'utf8'), whole)
  assert.deepEqual([git(there, 'for-each-ref'), git(there, 'status', '--porcelain=v2'), git(there, 'count-objects', '-v')], before)
  const made = await moveIn(here, { id, bundle: got.bundle, commit: source.commit, changes: packed.changes, branch: { name: 'fix-login', was: null }, inside: '' })
  assert.ok(made.ok, JSON.stringify(made))
  assert.equal(git(made.path, 'rev-parse', 'HEAD').trim(), tip)
  assert.equal(readFileSync(join(made.path, 'a.txt'), 'utf8'), 'one\nchanged there\n')
  assert.ok(existsSync(join(made.path, 'new.txt')) && !existsSync(join(made.path, '.env')))

  await forgetOut(id)
  await assert.rejects(readOut(id, 'record', 0), /Not something of a move/)
})

test('which commits come, and whether a branch here is in them, is told by what is here', async () => {
  const { here, there } = two()
  const first = git(here, 'rev-parse', 'HEAD').trim()
  git(here, 'switch', '-qc', 'fix-login')
  git(there, 'switch', '-qc', 'fix-login')
  writeFileSync(join(there, 'b.txt'), 'b\n')
  const tip = commit(there, 'made there')
  const source = await looked(there)
  const ask = async () => {
    const target = (await lookAtTarget(here, source))!
    return sendsOut({ top: source.top, commit: source.commit, tips: target.tips, at: target.branch!.commit })
  }
  const { which, ...before } = await ask()
  assert.deepEqual(before, { known: [first], commits: { count: 1, subjects: ['made there'] }, lfs: false, holds: true })
  // Something of its own on that branch here: it is not in what comes.
  writeFileSync(join(here, 'c.txt'), 'c\n')
  commit(here, 'made here')
  assert.equal((await ask()).holds, false)
  // Fetched here meanwhile: nothing would come, which is not what was shown.
  git(here, 'fetch', '-q', there, 'fix-login:kept')
  const after = await ask()
  assert.deepEqual([after.commits.count, after.known.includes(tip)], [0, true])
  assert.notEqual(after.which, which)
})

test('a folder that changed since it was shown is not sent, and a piece that is wrong is not taken', async () => {
  const { there } = two()
  writeFileSync(join(there, 'a.txt'), 'changed\n')
  const { state } = await looked(there)
  writeFileSync(join(there, 'a.txt'), 'changed once more\n')
  const asked = { id: '22222222', conversation: CONVERSATION, known: [] }
  await assert.rejects(packOut(there, { ...asked, state }), /changed/)
  await assert.rejects(packOut(there, { ...asked, conversation: '0a0b0c0d-1111-4111-8111-00000000000f', state: (await looked(there)).state }), /not found/)
  // Neither left anything behind: the number is free again.
  const packed = await packOut(there, { ...asked, state: (await looked(there)).state })
  const wrong = async (at: number) => Buffer.from(at ? '' : 'x'.repeat(packed.record.bytes)).toString('base64')
  await assert.rejects(fetchPacked(packed, empty('wrong-'), (_name, at) => wrong(at)), /not what it said/)
  await assert.rejects(fetchPacked(packed, empty('short-'), async () => ''), /not what it said/)
  await assert.rejects(readOut(asked.id, 'record', -1), /Not something/)
  await assert.rejects(readOut(asked.id, '../a' as never, 0), /Not something/)
  await forgetOut(asked.id)
})

test('files are told to be as they were by what is in them, not by when they were written', async () => {
  const { here } = two()
  assert.equal(await treeNow(await looked(here), empty('tree-')), null)
  writeFileSync(join(here, 'a.txt'), 'mine\n')
  writeFileSync(join(here, 'new.txt'), 'new\n')
  const sent = await packSource(await looked(here), [], '33333333', empty('tree-'))
  assert.ok(sent.tree)
  const index = readFileSync(join(here, '.git/index'))
  writeFileSync(join(here, 'a.txt'), 'else\n')
  assert.notEqual(await treeNow(await looked(here), empty('tree-')), sent.tree)
  writeFileSync(join(here, 'a.txt'), 'mine\n')
  assert.equal(await treeNow(await looked(here), empty('tree-')), sent.tree)
  // Ignored files are not looked at, and the repository's own index is left as it was.
  writeFileSync(join(here, '.env'), 'KEY=1\n')
  assert.equal(await treeNow(await looked(here), empty('tree-')), sent.tree)
  assert.ok(readFileSync(join(here, '.git/index')).equals(index))
})
