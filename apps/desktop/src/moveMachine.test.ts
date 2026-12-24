// What a conversation takes along to another machine, from one repository to another copy of it.
// With real git, in a temporary folder.

import { strict as assert } from 'node:assert'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, test } from 'node:test'
import { loadAsBuilt } from './mainImports.ts'

process.env.OYAKATA_TRUST_ALL_FOLDERS = '1'
loadAsBuilt()
const { commitsHere, commitsToSend, holdsCommit, lookAtSource, packSource, statusFiles } = await import('./main/moveSource.ts')
const { forgetSent, lookAtTarget, moveIn } = await import('./main/moveTarget.ts')

const base = realpathSync.native(mkdtempSync(join(tmpdir(), 'oyakata-move-')))
after(() => rm(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }))
const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'core.autocrlf=false', ...args], { cwd, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
const write = (root: string, files: Record<string, string>) => {
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, name)), { recursive: true })
    writeFileSync(join(root, name), text)
  }
}
const commit = (root: string, message: string) => (git(root, 'add', '.'), git(root, 'commit', '-qm', message), git(root, 'rev-parse', 'HEAD').trim())

let n = 0
/** A repository, and the copy of it another machine has. */
function two(first = 'first'): { here: string; there: string } {
  const at = join(base, String(++n))
  const here = join(at, 'here')
  mkdirSync(here, { recursive: true })
  git(here, 'init', '-q', '-b', 'main')
  write(here, { 'src/a.txt': 'one\n', 'src/gone.txt': 'gone\n', 'src/old name.txt': 'a file\nof some\nlines\n', '.gitignore': '.env\nbuild/\n' })
  commit(here, first)
  git(at, 'clone', '-q', here, 'there')
  git(join(at, 'there'), 'config', 'core.autocrlf', 'false')
  git(here, 'config', 'core.autocrlf', 'false')
  return { here, there: join(at, 'there') }
}

const looked = async (cwd: string) => {
  const look = await lookAtSource(cwd)
  assert.ok(look.ok, JSON.stringify(look))
  return look.source
}

/** All that git keeps of a repository, and what it says of the files. */
const everything = (root: string) => [git(root, 'for-each-ref'), git(root, 'status', '--porcelain=v2', '--branch'), git(root, 'stash', 'list'), git(root, 'count-objects', '-v'), readdirSync(join(root, '.git')).sort().join(), readFileSync(join(root, '.git/index')).toString('base64')]

async function move(cwd: string, there: string, name?: string) {
  const source = await looked(cwd)
  const target = await lookAtTarget(there, source)
  assert.ok(target?.same)
  const known = await commitsHere(source.top, target.tips)
  const folder = mkdtempSync(join(base, 'pack-'))
  const id = `${n}`.padStart(8, '0')
  const { file, changes } = await packSource(source, known, id, folder)
  const as = name ?? source.branch
  const made = await moveIn(there, { id, bundle: file, commit: source.commit, changes, branch: as ? { name: as, was: name ? null : target.branch?.commit ?? null } : null, inside: source.inside })
  return { source, target, known, file, changes, made }
}

test('commits not there and changes not committed go along, and nothing changes here', async () => {
  const { here, there } = two()
  git(here, 'switch', '-qc', 'feature/x')
  write(here, { 'src/b.txt': 'b\n' })
  const tip = commit(here, 'second')
  write(here, { 'src/a.txt': 'one\ntwo\n', 'new/deep file.txt': 'new\n', '.env': 'KEY=1\n', 'build/out.js': 'x', 'src/staged.txt': 'staged\n' })
  rmSync(join(here, 'src/gone.txt'))
  git(here, 'mv', 'src/old name.txt', 'src/new name.txt')
  git(here, 'add', 'src/staged.txt')
  mkdirSync(join(here, 'other'))
  git(join(here, 'other'), 'init', '-q')
  write(here, { 'other/file.txt': 'x' })
  git(here, 'status')
  const before = everything(here)

  const { source, target, known, made } = await move(join(here, 'src'), there)
  assert.deepEqual(everything(here), before)
  assert.deepEqual(source.changed.sort(), ['new/deep file.txt', 'src/a.txt', 'src/gone.txt', 'src/new name.txt', 'src/staged.txt'])
  assert.deepEqual(source.stays.sort(), ['.env', 'build/', 'other/'])
  assert.equal(target.branch, null)
  const { which, ...shown } = await commitsToSend(source, known)
  assert.deepEqual(shown, { count: 1, subjects: ['second'], lfs: false })
  assert.match(which, /^[0-9a-f]{64}$/)

  assert.ok(made.ok, JSON.stringify(made))
  assert.equal(made.branch, 'feature/x')
  assert.equal(made.cwd, join(made.path, 'src'))
  assert.equal(git(made.path, 'rev-parse', 'HEAD').trim(), tip)
  assert.equal(git(made.path, 'symbolic-ref', '--short', 'HEAD').trim(), 'feature/x')
  const status = git(made.path, 'status', '--porcelain', '--untracked-files=all').split('\n').filter(Boolean).sort()
  assert.deepEqual(status, [' D "src/old name.txt"', ' D src/gone.txt', ' M src/a.txt', '?? "new/deep file.txt"', '?? "src/new name.txt"', '?? src/staged.txt'])
  assert.equal(readFileSync(join(made.path, 'src/a.txt'), 'utf8'), 'one\ntwo\n')
  assert.ok(!existsSync(join(made.path, '.env')) && !existsSync(join(made.path, 'other')))
  assert.equal(git(there, 'for-each-ref', 'refs/oyakata'), '')
  git(there, 'fsck', '--connectivity-only')
})

test('which commits go is told apart by what is there, not only by what is here', async () => {
  const { here, there } = two()
  git(here, 'switch', '-qc', 'feature/x')
  for (const name of ['second', 'third']) {
    write(here, { [`src/${name}.txt`]: name })
    commit(here, name)
  }
  git(there, 'fetch', '-q', here, 'feature/x:kept')
  const source = await looked(here)
  const going = async () => {
    const target = await lookAtTarget(there, source)
    return commitsToSend(source, await commitsHere(source.top, target!.tips))
  }
  assert.equal((await going()).count, 0)
  // A branch gone from there takes its commits out of what is known to be there.
  git(there, 'branch', '-qD', 'kept')
  const all = await going()
  assert.equal(all.count, 2)
  // One more branch there with nothing new in it changes nothing.
  git(there, 'branch', 'same')
  assert.equal((await going()).which, all.which)
  git(here, 'branch', 'part', 'feature/x~1')
  git(there, 'fetch', '-q', here, 'part:part')
  const one = await going()
  assert.deepEqual([one.count, one.subjects], [1, ['third']])
  assert.notEqual(one.which, all.which)
})

test('what was taken out of git and is ignored now goes as deleted, with nothing of what is in it', async () => {
  const { here, there } = two()
  write(here, { '.env': 'KEY=old\n', 'secrets/key.txt': 'old\n', 'src/kept.txt': 'old\n', 'src/moved.txt': 'a file\nwith\nits own lines\n' })
  git(here, 'add', '-f', '.env')
  commit(here, 'by mistake')
  git(there, 'pull', '-q')
  git(there, 'switch', '-q', '--detach')
  git(here, 'rm', '-q', '--cached', '.env', 'secrets/key.txt', 'src/kept.txt')
  git(here, 'mv', 'src/moved.txt', 'src/moved too.txt')
  write(here, { '.gitignore': '.env\nsecrets/\nbuild/\nsrc/moved.txt\n', '.env': 'KEY=new-secret\n', 'secrets/key.txt': 'new-secret\n', 'src/kept.txt': 'new\n', 'src/moved.txt': 'new-secret\n' })
  const { source, made } = await move(here, there)
  assert.ok(made.ok, JSON.stringify(made))
  assert.deepEqual(source.deleted.sort(), ['.env', 'secrets/key.txt'])
  assert.deepEqual(source.stays.sort(), ['.env', 'secrets/', 'src/moved.txt'])
  for (const name of ['.env', 'secrets/key.txt', 'src/moved.txt']) assert.ok(!existsSync(join(made.path, name)), name)
  assert.equal(readFileSync(join(made.path, 'src/kept.txt'), 'utf8'), 'new\n')
  // Not in the repository there either, as something nobody sees.
  const all = git(there, 'cat-file', '--batch-all-objects', '--batch-check=%(objectname) %(objecttype)').split('\n').filter((l) => l.endsWith(' blob')).map((l) => git(there, 'cat-file', 'blob', l.split(' ')[0]!)).join()
  assert.ok(!all.includes('new-secret'))
})

test('nothing is sent when it is all there; a branch in use there gets a name of its own', async () => {
  const { here, there } = two()
  const source = await looked(here)
  const target = await lookAtTarget(there, source)
  assert.equal(target?.branch?.commit, source.commit)
  assert.ok(target?.branch?.usedAt)
  assert.equal(target?.freeName, 'main-2')
  const { file, made } = await move(here, there, 'main-2')
  assert.equal(file, null)
  assert.ok(made.ok && made.branch === 'main-2')
})

test('a branch there that is behind goes forward; one with commits of its own is told, and refused', async () => {
  const { here, there } = two()
  git(there, 'branch', 'work')
  git(here, 'switch', '-qc', 'work')
  write(here, { 'src/b.txt': 'b\n' })
  const tip = commit(here, 'second')
  const { made } = await move(here, there)
  assert.ok(made.ok, JSON.stringify(made))
  assert.equal(git(there, 'rev-parse', 'work').trim(), tip)

  write(made.path, { 'src/c.txt': 'c\n' })
  const theirs = commit(made.path, 'there only')
  write(here, { 'src/d.txt': 'd\n' })
  const source = await looked(here)
  const target = await lookAtTarget(there, source)
  assert.equal(target?.branch?.commit, theirs)
  assert.deepEqual(await commitsHere(here, [theirs, tip]), [tip])
  assert.equal(await holdsCommit(source, tip), true)
  const refused = await moveIn(there, { id: '99999999', bundle: null, commit: tip, changes: null, branch: { name: 'work', was: theirs }, inside: '' })
  assert.equal(refused.ok, false)
  assert.equal(git(there, 'rev-parse', 'work').trim(), theirs)
})

test('without a branch it goes on one of the worktree’s own', async () => {
  const { here, there } = two()
  write(here, { 'src/b.txt': 'b\n' })
  const tip = commit(here, 'second')
  git(here, 'switch', '-q', '--detach')
  const { made } = await move(here, there)
  assert.ok(made.ok, JSON.stringify(made))
  assert.match(made.branch, /^worktree-/)
  assert.equal(git(made.path, 'rev-parse', 'HEAD').trim(), tip)
})

test('what cannot be put there leaves nothing behind', async () => {
  const { here, there } = two()
  git(here, 'switch', '-qc', 'work')
  const source = await looked(here)
  const bad = await moveIn(there, { id: '88888888', bundle: null, commit: source.commit, changes: 'a'.repeat(40), branch: { name: 'work', was: null }, inside: '' })
  assert.equal(bad.ok, false)
  assert.equal(git(there, 'branch', '--format=%(refname:short)').trim(), 'main')
  assert.equal(git(there, 'worktree', 'list').trim().split('\n').length, 1)
  // What comes last fails, or something is thrown on the way: the branch goes back as well.
  const given = { bundle: null, commit: source.commit, changes: null, branch: { name: 'work', was: null }, inside: '' }
  const unmarked = await moveIn(there, { ...given, id: '66666666' }, async (made) => {
    assert.ok(made.ok)
    git(there, 'worktree', 'remove', made.path)
    return { ok: false as const, error: 'not marked' }
  })
  assert.deepEqual(unmarked, { ok: false, error: 'not marked' })
  const thrown = await moveIn(there, { ...given, id: '55555555' }, async () => { throw new Error('no space left') })
  assert.deepEqual(thrown, { ok: false, error: 'no space left' })
  assert.equal(git(there, 'branch', '--format=%(refname:short)').trim(), 'main')
  assert.equal(git(there, 'worktree', 'list').trim().split('\n').length, 1)
  const none = await moveIn(there, { id: '77777777', bundle: join(base, 'none.bundle'), commit: source.commit, changes: null, branch: null, inside: '' })
  assert.equal(none.ok, false)
})

test('another repository is told apart, and so is one with history both share further back', async () => {
  const { here, there } = two()
  // The same files committed in the same second with the same words would be the same commit.
  const other = two('another first')
  assert.equal((await lookAtTarget(other.here, await looked(here)))?.same, false)
  assert.equal(await lookAtTarget(base, await looked(here)), null)
  // All that is there is newer than here, but one commit back both have.
  git(there, 'commit', '-q', '--allow-empty', '-m', 'newer')
  git(there, 'remote', 'remove', 'origin')
  git(here, 'commit', '-q', '--allow-empty', '-m', 'here')
  const source = await looked(here)
  const target = await lookAtTarget(there, source)
  assert.deepEqual(await commitsHere(here, target!.tips), [source.recent[1]])
})

test('a folder half way through a merge, a submodule changed and Git LFS files stay', async () => {
  const { here } = two()
  assert.deepEqual(await lookAtSource(base), { ok: false, problem: 'no-repository' })
  git(here, 'switch', '-qc', 'side')
  write(here, { 'src/a.txt': 'side\n' })
  commit(here, 'side')
  git(here, 'switch', '-q', 'main')
  write(here, { 'src/a.txt': 'main\n' })
  commit(here, 'main')
  assert.throws(() => git(here, 'merge', 'side'))
  assert.deepEqual(await lookAtSource(here), { ok: false, problem: 'under-way' })
  git(here, 'merge', '--abort')
  write(here, { '.gitattributes': '*.bin filter=lfs\n', 'big.bin': 'x' })
  git(here, 'config', 'filter.lfs.clean', 'cat')
  assert.deepEqual(await lookAtSource(here), { ok: false, problem: 'lfs' })
  assert.equal(statusFiles('1 .M SC.. 160000 160000 160000 a b mod\0').submodule, true)
  assert.equal(statusFiles('1 .M N... 100644 100644 100644 a b a b\0').changed[0], 'a b')
})

test('what was sent for a move that failed is taken back, and nothing else', async () => {
  const session = join(base, 'data', 'sessions', 's_one')
  write(session, { 'attached-0a1b2c3d/conversation.jsonl': 'x', 'attached-0a1b2c3e/move.bundle': 'x', 'attached-0a1b2c3f/conversation.jsonl': 'x', 'attached-0a1b2c3f/other.txt': 'x', 'settings.json': 'x' })
  await forgetSent([join(session, 'attached-0a1b2c3d', 'conversation.jsonl'), join(session, 'attached-0a1b2c3e', 'move.bundle'), join(session, 'attached-0a1b2c3f', 'other.txt'), join(session, 'settings.json')])
  assert.deepEqual(readdirSync(session).sort(), ['attached-0a1b2c3f', 'settings.json'])
  assert.deepEqual(readdirSync(join(session, 'attached-0a1b2c3f')).sort(), ['conversation.jsonl', 'other.txt'])
})
