// A chat that goes to a new worktree of its repository with the changes not committed, or without
// them: what comes there, and that the folder it leaves is as it was, also when the move fails.
// With real git, in a temporary folder.

import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, test } from 'node:test'
import { createInitialState, otherProjectFolders, setRepositoryPreference, type AppSettings } from '@oyakata/core'
import { loadAsBuilt } from './mainImports.ts'

process.env.OYAKATA_TRUST_ALL_FOLDERS = '1'
const kept: { settings?: AppSettings } = {}
Object.assign(globalThis, { kept })
loadAsBuilt({ './appState': 'export const savedSettings = () => globalThis.kept.settings' })
const { makeFresh, planFresh } = await import('./main/moveToNewWorktree.ts')

const base = realpathSync.native(mkdtempSync(join(tmpdir(), 'oyakata-fresh-')))
after(() => rm(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }))
const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgSign=false', ...args], { cwd, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
const write = (root: string, files: Record<string, string | Buffer>) => {
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, name)), { recursive: true })
    writeFileSync(join(root, name), text)
  }
}

let n = 0
/** A repository with changes of every kind not committed; the chat works in a folder inside it. */
function repository(crlf: 'true' | 'false' = 'false') {
  const root = join(base, `r${++n}`)
  mkdirSync(root)
  git(root, 'init', '-q', '-b', 'main')
  git(root, 'config', 'core.autocrlf', crlf)
  write(root, { '.gitignore': '.env\n', 'app/part.txt': 'one\n', 'app/kept.txt': 'a\n', 'gone.txt': 'gone\n', 'old name.txt': 'a file\nof some\nlines\n', 'untracked again.txt': 'stays\n', 'undone.txt': 'as committed\n' })
  git(root, 'add', '.')
  git(root, 'commit', '-qm', 'first')
  write(root, { 'app/part.txt': 'one\nstaged\n', 'undone.txt': 'staged only\n' })
  git(root, 'add', 'app/part.txt', 'undone.txt')
  write(root, { 'app/part.txt': 'one\nstaged\nnot staged\n', 'undone.txt': 'as committed\n', 'new/日本語 名.txt': 'new\n', 'empty.txt': '', 'bytes.bin': Buffer.from([0, 255, 13, 10, 0]), '.env': 'SECRET=1\n' })
  rmSync(join(root, 'gone.txt'))
  git(root, 'mv', 'old name.txt', 'new name.txt')
  git(root, 'rm', '-q', '--cached', 'untracked again.txt')
  return { root, session: { cwd: join(root, 'app'), vendorSessionId: 'v' } }
}
const files = (at: string, inside = ''): string[] => readdirSync(join(at, inside), { withFileTypes: true }).flatMap((e) => {
  const name = inside ? `${inside}/${e.name}` : e.name
  return ['.git', '.claude/worktrees'].includes(name) ? [] : e.isDirectory() ? files(at, name) : [name]
})
/** Every file with when it was written, what git says of them, its index byte for byte, and all its refs but the branches of worktrees. */
const everything = (root: string) => ({
  files: files(root).map((name) => [name, readFileSync(join(root, name)).toString('base64'), statSync(join(root, name)).mtimeMs]),
  index: readFileSync(join(root, '.git/index')).toString('base64'),
  status: git(root, '--no-optional-locks', 'status', '--porcelain=v2', '--branch'),
  stash: git(root, 'stash', 'list'),
})
const refs = (root: string) => git(root, 'for-each-ref', '--format=%(refname) %(objectname)')
const worktrees = (root: string) => git(root, 'worktree', 'list', '--porcelain').split('\n').filter((l) => l.startsWith('worktree ')).length
const planned = async (session: { cwd: string; vendorSessionId: string }, takes: 'changes' | 'conversation') => {
  const plan = await planFresh(session, takes)
  assert.ok(plan?.fresh, JSON.stringify(plan))
  return { plan, fresh: plan.fresh }
}

for (const crlf of ['false', 'true'] as const) {
  test(`the changes come along, staged as they were, and the folder it leaves is untouched (autocrlf ${crlf})`, async () => {
    const { root, session } = repository(crlf)
    const before = everything(root)
    const { plan, fresh } = await planned(session, 'changes')
    assert.deepEqual(plan.copies?.deleted, ['gone.txt'])
    assert.ok(plan.copies?.stays.includes('.env'))
    const made = await makeFresh(session, plan, fresh)
    assert.ok(made.ok, JSON.stringify(made))
    assert.equal(made.cwd, join(made.tree.path, 'app'))
    assert.deepEqual(everything(root), before)
    assert.equal(git(made.tree.path, 'status', '--porcelain', '-uall'), git(root, 'status', '--porcelain', '-uall'))
    assert.equal(git(made.tree.path, 'diff', '--cached'), git(root, 'diff', '--cached'))
    assert.equal(git(made.tree.path, 'diff'), git(root, 'diff'))
    assert.deepEqual(files(made.tree.path).sort(), files(root).filter((name) => name !== '.env').sort())
    assert.deepEqual(readFileSync(join(made.tree.path, 'bytes.bin')), readFileSync(join(root, 'bytes.bin')))
    assert.doesNotMatch(refs(root), /oyakata\/move/)
  })
}

test('only the conversation goes: the worktree is as the last commit, and no change is looked at', async () => {
  const { root, session } = repository()
  const before = everything(root)
  const { plan, fresh } = await planned(session, 'conversation')
  assert.equal(plan.copies, undefined)
  const made = await makeFresh(session, plan, fresh)
  assert.ok(made.ok)
  assert.equal(git(made.tree.path, 'status', '--porcelain'), '')
  assert.deepEqual(everything(root), before)
})

test('an ignored file that every new worktree gets is not said to stay', async () => {
  const { root, session } = repository()
  write(root, { '.worktreeinclude': '.env\n', '.gitignore': '.env\n.local\n', '.local': 'x\n' })
  const { plan, fresh } = await planned(session, 'changes')
  assert.deepEqual(plan.copies?.stays, ['.local'])
  const made = await makeFresh(session, plan, fresh)
  assert.ok(made.ok, JSON.stringify(made))
  assert.equal(readFileSync(join(made.tree.path, '.env'), 'utf8'), 'SECRET=1\n')
  assert.ok(!existsSync(join(made.tree.path, '.local')))
})

test('a merge under way keeps the changes here, and the conversation can still go', async () => {
  const { root, session } = repository()
  writeFileSync(join(root, '.git/MERGE_HEAD'), git(root, 'rev-parse', 'HEAD'))
  assert.equal((await planFresh(session, 'changes'))?.blocked, 'under-way')
  assert.equal((await planFresh(session, 'conversation'))?.blocked, null)
})

test('a file saved after the look stops it, and nothing is left of what was made', async () => {
  const { root, session } = repository()
  const { plan, fresh } = await planned(session, 'changes')
  const [refsBefore, treesBefore] = [refs(root), worktrees(root)]
  write(root, { 'app/kept.txt': 'saved meanwhile\n' })
  const before = everything(root)
  const made = await makeFresh(session, plan, fresh)
  assert.ok(!made.ok)
  assert.match(made.error, /Files changed while they were copied/)
  assert.equal(made.left, undefined)
  assert.deepEqual(everything(root), before)
  assert.equal(refs(root), refsBefore)
  assert.equal(worktrees(root), treesBefore)
})

test('in a project opened through a link, the other folders of the project are still given, one in the repository as it is in the worktree', async () => {
  const { root } = repository()
  write(root, { 'lib/part.txt': 'one\n' })
  git(root, 'add', 'lib')
  git(root, 'commit', '-qm', 'lib', '--', 'lib')
  const link = join(base, 'link')
  symlinkSync(root, link, 'junction')
  const opened = join(link, 'app')
  const docs = join(base, 'docs')
  kept.settings = setRepositoryPreference(createInitialState(), opened, { folders: [docs, join(link, 'lib')] }, process.platform).settings
  try {
    const session = { cwd: opened, vendorSessionId: 'v' }
    assert.deepEqual(otherProjectFolders(kept.settings, session), [docs, join(link, 'lib')])
    const { plan, fresh } = await planned(session, 'changes')
    assert.deepEqual([plan.from.cwd, plan.from.branch, plan.from.dirty], [opened, 'main', true])
    const made = await makeFresh(session, plan, fresh)
    assert.ok(made.ok, JSON.stringify(made))
    assert.deepEqual(otherProjectFolders(kept.settings, { cwd: made.cwd, worktree: made.tree }), [docs, join(made.tree.path, 'lib')])
    // From there to one more.
    const next = { cwd: made.cwd, vendorSessionId: 'v', worktree: made.tree }
    const again = await planned(next, 'conversation')
    const second = await makeFresh(next, again.plan, again.fresh)
    assert.ok(second.ok, JSON.stringify(second))
    assert.deepEqual(otherProjectFolders(kept.settings, { cwd: second.cwd, worktree: second.tree }), [docs, join(second.tree.path, 'lib')])
  } finally {
    delete kept.settings
  }
})

test('taken back, it is gone with its branch; with something written in it since, it stays', async () => {
  const { root, session } = repository()
  const before = everything(root)
  const refsBefore = refs(root)
  const { plan, fresh } = await planned(session, 'changes')
  const one = await makeFresh(session, plan, fresh)
  assert.ok(one.ok)
  assert.deepEqual(await one.takeBack(), {})
  assert.ok(!existsSync(one.tree.path))
  assert.equal(refs(root), refsBefore)
  for (const [name, text] of [['app/part.txt', 'another edit\n'], ['note.txt', 'a new file\n']] as const) {
    const two = await makeFresh(session, plan, fresh)
    assert.ok(two.ok)
    write(two.tree.path, { [name]: text })
    assert.deepEqual(await two.takeBack(), { left: two.tree.path })
    assert.equal(readFileSync(join(two.tree.path, name), 'utf8'), text)
  }
  assert.deepEqual(everything(root), before)
})

test('with no room to write in, it fails before anything is made', async () => {
  const { root, session } = repository()
  const before = everything(root)
  const [refsBefore, treesBefore] = [refs(root), worktrees(root)]
  const { plan, fresh } = await planned(session, 'changes')
  const kept = [process.env.TMPDIR, process.env.TEMP, process.env.TMP]
  process.env.TMPDIR = process.env.TEMP = process.env.TMP = join(base, 'not there')
  try {
    assert.equal((await makeFresh(session, plan, fresh)).ok, false)
  } finally {
    for (const [i, name] of ['TMPDIR', 'TEMP', 'TMP'].entries()) if (kept[i] === undefined) delete process.env[name]; else process.env[name] = kept[i]
  }
  assert.deepEqual(everything(root), before)
  assert.equal(refs(root), refsBefore)
  assert.equal(worktrees(root), treesBefore)
})

test('a repository that keeps line endings its own rules would not is no failure', async () => {
  const { root, session } = repository()
  write(root, { 'kept crlf.txt': 'one\r\ntwo\r\n' })
  git(root, 'add', 'kept crlf.txt')
  git(root, 'commit', '-qm', 'crlf', '--', 'kept crlf.txt')
  write(root, { '.gitattributes': '* text=auto\n' })
  git(root, 'add', '.gitattributes')
  git(root, 'commit', '-qm', 'rules', '--', '.gitattributes')
  for (const takes of ['changes', 'conversation'] as const) {
    const { plan, fresh } = await planned(session, takes)
    const made = await makeFresh(session, plan, fresh)
    assert.ok(made.ok, `${takes}: ${JSON.stringify(made)}`)
  }
})
