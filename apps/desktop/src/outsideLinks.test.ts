// Deleting a worktree never deletes what a link in it leads to. On Windows git goes through a junction
// (git-for-windows/git#6545), so the app takes such links away first (see main/outsideLinks.ts).
// With real git, in temporary folders. Kinds of link this computer does not let a test make are skipped.

import { strict as assert } from 'node:assert'
import { execFileSync } from 'node:child_process'
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test, type TestContext } from 'node:test'
import { loadAsBuilt } from './mainImports.ts'
import { LinkHeld, outsideLinks, putLinksBack, takeLinksAway } from './main/outsideLinks.ts'

loadAsBuilt()
const worktrees = (): Promise<typeof import('./main/worktrees.ts')> => import('./main/worktrees.ts')
const windows = process.platform === 'win32'

const base = realpathSync.native(mkdtempSync(join(tmpdir(), 'oyakata-links-')))
// A folder on another drive, where there is one that can be written to.
let otherDrive: string | null = null
for (const drive of windows ? ['D:\\', 'E:\\'] : []) {
  if (otherDrive || base.toUpperCase().startsWith(drive) || !existsSync(drive)) continue
  try {
    otherDrive = mkdtempSync(join(drive, 'oyakata-links-'))
  } catch {
    // Not one to write to.
  }
}
after(async () => {
  for (const folder of [base, otherDrive]) if (folder) await rm(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
})

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { cwd, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })

let made = 0
/** A repository that ignores `linked*`, and a worktree of it. */
function repositoryWithWorktree(): { root: string; path: string; branch: string } {
  const at = join(base, `case-${++made}`)
  const root = join(at, 'repo')
  mkdirSync(root, { recursive: true })
  git(root, 'init', '-q', '-b', 'main')
  writeFileSync(join(root, '.gitignore'), 'linked*\n')
  writeFileSync(join(root, 'file.txt'), 'one\n')
  git(root, 'add', '.')
  git(root, 'commit', '-qm', 'first')
  const path = join(at, 'worktree')
  git(root, 'worktree', 'add', '-q', '-b', 'work', path)
  return { root, path, branch: 'work' }
}

/** A folder elsewhere with files in it, and what is in it now. */
function elsewhere(under = base): { folder: string; kept: () => void } {
  const folder = join(under, `elsewhere-${++made}`)
  mkdirSync(join(folder, 'sub', 'empty'), { recursive: true })
  writeFileSync(join(folder, 'keep.txt'), 'kept')
  writeFileSync(join(folder, 'sub', 'deep.txt'), 'kept too')
  const list = () => (readdirSync(folder, { recursive: true }) as string[]).sort()
  const before = list()
  return {
    folder,
    kept: () => {
      assert.deepEqual(list(), before, 'all that was in the folder the link leads to is still there')
      assert.equal(readFileSync(join(folder, 'sub', 'deep.txt'), 'utf8'), 'kept too')
    },
  }
}

/** Makes a link, or skips the test where this computer does not let it. */
function link(t: TestContext, target: string, path: string, type: 'junction' | 'dir' | 'file'): boolean {
  try {
    symlinkSync(target, path, type)
    return true
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EPERM') throw e
    t.skip('this computer does not let a test make a symbolic link')
    return false
  }
}

const there = (path: string) => lstatSync(path, { throwIfNoEntry: false }) !== undefined

type Make = (t: TestContext, worktree: string, name: string) => { made: boolean; kept: () => void }
const simple = (type: 'junction' | 'dir', where = () => base): Make => (t, worktree, name) => {
  const target = elsewhere(where())
  return { made: link(t, target.folder, join(worktree, name), type), kept: target.kept }
}
const kinds: Record<string, Make | null> = {
  'a junction': simple('junction'),
  'a symbolic link to a folder': simple('dir'),
  'a symbolic link to a file': (t, worktree, name) => {
    const target = elsewhere()
    return { made: link(t, join(target.folder, 'keep.txt'), join(worktree, name), 'file'), kept: target.kept }
  },
  'a junction deep in its folders': (t, worktree, name) => {
    const target = elsewhere()
    const deep = join(worktree, name, 'a', 'b', 'c', 'd', 'e')
    mkdirSync(deep, { recursive: true })
    return { made: link(t, target.folder, join(deep, 'inner'), 'junction'), kept: target.kept }
  },
  'a junction to a folder with a junction in it': (t, worktree, name) => {
    const target = elsewhere()
    const between = elsewhere()
    symlinkSync(target.folder, join(between.folder, 'onward'), 'junction')
    return { made: link(t, between.folder, join(worktree, name), 'junction'), kept: () => {
      target.kept()
      assert.ok(there(join(between.folder, 'onward')), 'the link in between is still there')
    } }
  },
  'a junction to a folder that is gone': (t, worktree, name) => {
    const gone = join(base, `gone-${++made}`)
    mkdirSync(gone)
    const done = link(t, gone, join(worktree, name), 'junction')
    unlinkFolder(gone)
    return { made: done, kept: () => {} }
  },
  'a junction to another drive': otherDrive ? simple('junction', () => otherDrive!) : null,
}
function unlinkFolder(path: string): void {
  execFileSync(process.execPath, ['-e', 'require("node:fs").rmdirSync(process.argv[1])', path], { windowsHide: true })
}

for (const [kind, make] of Object.entries(kinds)) {
  test(`a worktree with ${kind} goes, what it leads to stays`, { skip: make ? false : 'this computer has no other drive to write to' }, async (t) => {
    const { removeWorktree } = await worktrees()
    // Left out by git, so nothing says there is anything to lose.
    const quiet = repositoryWithWorktree()
    const first = make!(t, quiet.path, 'linked')
    if (!first.made) return
    assert.deepEqual(await removeWorktree(quiet.root, quiet.path, quiet.branch, {}), { ok: true, branch: 'deleted' })
    first.kept()
    assert.equal(existsSync(quiet.path), false, 'the worktree is gone')
    // Seen by git, and its changes given up.
    const seen = repositoryWithWorktree()
    const second = make!(t, seen.path, 'seen')
    assert.deepEqual(await removeWorktree(seen.root, seen.path, seen.branch, { discardChanges: true }), { ok: true, branch: 'deleted' })
    second.kept()
    assert.equal(existsSync(seen.path), false, 'the worktree is gone')
  })
}

test('what git left of a worktree goes only after confirmation, without what its links lead to', async () => {
  const { removeWorktree, worktreeState } = await worktrees()
  const { root, path, branch } = repositoryWithWorktree()
  const target = elsewhere()
  mkdirSync(join(path, 'packages', 'one'), { recursive: true })
  symlinkSync(target.folder, join(path, 'packages', 'one', 'assets'), 'junction')
  // As after a first try with a file in use: off git's list, some of its files still there.
  await rm(join(root, '.git', 'worktrees', 'worktree'), { recursive: true })
  assert.doesNotMatch(git(root, 'worktree', 'list'), /\[work\]/)
  const { changes } = await worktreeState(root, path, branch)
  assert.ok(changes.includes('packages/') && changes.includes('file.txt'))
  assert.deepEqual(await removeWorktree(root, path, branch, {}), { ok: false, reason: 'changes' })
  assert.ok(there(join(path, 'packages', 'one', 'assets')) && existsSync(join(path, 'file.txt')))
  target.kept()
  assert.deepEqual(await removeWorktree(root, path, branch, { discardChanges: true }), { ok: true, branch: 'deleted' })
  assert.equal(existsSync(path), false)
  target.kept()
  // The test runs in Node, whose rmSync leaves them; the one of the app does not.
  for (const file of ['./main/worktrees.ts', './main/worktreeRemoval.ts']) {
    assert.doesNotMatch(readFileSync(new URL(file, import.meta.url), 'utf8'), /\brmSync\(/, file)
  }
})

test('a link git counts as a change is one: the worktree stays, with its link', async () => {
  const { removeWorktree } = await worktrees()
  const { root, path, branch } = repositoryWithWorktree()
  const target = elsewhere()
  symlinkSync(target.folder, join(path, 'seen'), 'junction')
  assert.deepEqual(await removeWorktree(root, path, branch, {}), { ok: false, reason: 'changes' })
  assert.ok(there(join(path, 'seen')) && existsSync(join(path, 'file.txt')))
  target.kept()
})

test('a worktree git does not delete gets its links back', async () => {
  const { removeWorktree } = await worktrees()
  const { root, path, branch } = repositoryWithWorktree()
  const target = elsewhere()
  symlinkSync(target.folder, join(path, 'linked'), 'junction')
  git(root, 'worktree', 'lock', path)
  const removed = await removeWorktree(root, path, branch, {})
  assert.equal(removed.ok, false)
  assert.equal(readFileSync(join(path, 'linked', 'keep.txt'), 'utf8'), 'kept', 'the link leads there again')
  target.kept()
})

test('a link to a folder on another computer is put back too', { skip: windows ? false : 'for Windows' }, async (t) => {
  const { removeWorktree } = await worktrees()
  const { root, path, branch } = repositoryWithWorktree()
  const target = elsewhere()
  // This computer, by its address on the network.
  const shared = `\\\\localhost\\${target.folder.replace(':', '$')}`
  if (!existsSync(shared)) return t.skip('this computer does not share its drives')
  if (!link(t, shared, join(path, 'linked'), 'dir')) return
  git(root, 'worktree', 'lock', path)
  assert.equal((await removeWorktree(root, path, branch, {})).ok, false)
  assert.equal(readFileSync(join(path, 'linked', 'keep.txt'), 'utf8'), 'kept', 'the link leads there again')
  git(root, 'worktree', 'unlock', path)
  assert.deepEqual(await removeWorktree(root, path, branch, {}), { ok: true, branch: 'deleted' })
  target.kept()
})

test('a link that cannot be taken away stops it: nothing is deleted, and it says which', { skip: windows ? false : 'for Windows' }, async () => {
  const { removeWorktree } = await worktrees()
  const { root, path, branch } = repositoryWithWorktree()
  const target = elsewhere()
  const held = join(path, 'linked', 'held')
  mkdirSync(join(path, 'linked'))
  symlinkSync(target.folder, held, 'junction')
  symlinkSync(target.folder, join(path, 'linked-too'), 'junction')
  // Nobody may delete it: neither by the link's own rights nor by its folder's.
  const rights = (...args: string[]) => execFileSync('icacls', args, { windowsHide: true, stdio: 'pipe' })
  rights(held, '/deny', '*S-1-1-0:(DE)', '/L')
  rights(join(path, 'linked'), '/deny', '*S-1-1-0:(DC)')
  try {
    assert.deepEqual(await removeWorktree(root, path, branch, { discardChanges: true }), { ok: false, reason: 'link', error: held })
    assert.ok(existsSync(join(path, 'file.txt')), 'the worktree is as it was')
    assert.ok(there(held) && there(join(path, 'linked-too')), 'and so are its links')
    assert.match(git(root, 'worktree', 'list'), /\[work\]/)
    target.kept()
  } finally {
    rights(join(path, 'linked'), '/remove:d', '*S-1-1-0')
    rights(held, '/remove:d', '*S-1-1-0', '/L')
  }
  assert.deepEqual(await removeWorktree(root, path, branch, {}), { ok: true, branch: 'deleted' })
  target.kept()
})

test('all links go or none: one that stays puts the others back', async () => {
  const folder = join(base, `links-${++made}`)
  mkdirSync(folder)
  const target = elsewhere()
  for (const name of ['a', 'b', 'c']) symlinkSync(target.folder, join(folder, name), 'junction')
  const links = await outsideLinks(folder)
  assert.deepEqual(links.map((l) => l.path).sort(), ['a', 'b', 'c'].map((name) => join(folder, name)))
  const stays = links[2]!.path
  await assert.rejects(takeLinksAway(links, async (path) => {
    if (path === stays) throw new Error('held')
    unlinkSync(path)
  }), (e) => e instanceof LinkHeld && e.path === stays)
  for (const { path } of links) assert.equal(readFileSync(join(path, 'keep.txt'), 'utf8'), 'kept')
  await takeLinksAway(links)
  assert.deepEqual(readdirSync(folder), [])
  await putLinksBack(links)
  assert.equal(readdirSync(folder).length, 3)
  target.kept()
})

test('a link within the folder is left to go with it, and a drive mounted there is not deleted', async () => {
  const folder = join(base, `within-${++made}`)
  mkdirSync(join(folder, 'packages', 'one'), { recursive: true })
  mkdirSync(join(folder, 'node_modules'))
  symlinkSync(join(folder, 'packages', 'one'), join(folder, 'node_modules', 'one'), 'junction')
  // Beside it, with a name that begins the same.
  mkdirSync(`${folder}-beside`)
  symlinkSync(`${folder}-beside`, join(folder, 'beside'), 'junction')
  assert.deepEqual(await outsideLinks(folder), [{ path: join(folder, 'beside'), target: `${folder}-beside` }])
  await assert.rejects(takeLinksAway([{ path: join(folder, 'beside'), target: null }]), LinkHeld)
})

test('the links of a worktree are named from its own folder', async () => {
  const { worktreeLinks } = await worktrees()
  const { path } = repositoryWithWorktree()
  assert.deepEqual(await worktreeLinks(path), [])
  const target = elsewhere()
  mkdirSync(join(path, 'packages', 'one'), { recursive: true })
  for (const name of ['packages/one/assets', 'linked']) symlinkSync(target.folder, join(path, name), 'junction')
  assert.deepEqual(await worktreeLinks(path), ['linked', 'packages/one/assets'])
  assert.deepEqual(await worktreeLinks(join(path, 'not-there')), [])
})

test('a worktree that could not be made, with a link made by a hook, goes without what the link leads to', async () => {
  const { createWorktree } = await worktrees()
  const { root } = repositoryWithWorktree()
  const target = elsewhere()
  const script = join(root, '.git', 'link.cjs')
  writeFileSync(script, `require('node:fs').symlinkSync(${JSON.stringify(target.folder)}, 'linked', 'junction'); process.exit(1)\n`)
  writeFileSync(join(root, '.git', 'hooks', 'post-checkout'), `#!/bin/sh\n"${process.execPath.replaceAll('\\', '/')}" "${script.replaceAll('\\', '/')}"\n`, { mode: 0o755 })
  const created = await createWorktree(root, { name: 'half-made' })
  assert.equal(created.ok, false)
  assert.equal(existsSync(join(root, '.claude', 'worktrees', 'half-made')), false, 'what was made of it is gone')
  target.kept()
})

test('an archived worktree with a link elsewhere is not cleaned up by itself', { skip: windows ? false : 'for Windows' }, async () => {
  const { checkArchivedWorktree } = await worktrees()
  const { root, path, branch } = repositoryWithWorktree()
  const remote = join(root, '..', 'remote.git')
  git(root, 'init', '-q', '--bare', remote)
  git(root, 'remote', 'add', 'origin', remote)
  git(root, 'push', '-q', 'origin', 'main')
  assert.ok('head' in (await checkArchivedWorktree({ root, path, branch })), 'clean and pushed, it may go')
  // Git shows nothing of a folder with no files in it.
  const empty = join(base, `empty-${++made}`)
  mkdirSync(join(empty, 'sub'), { recursive: true })
  symlinkSync(empty, join(path, 'seen'), 'junction')
  assert.equal(git(path, 'status', '--porcelain', '--ignored'), '')
  assert.deepEqual(await checkArchivedWorktree({ root, path, branch }), { reason: 'changes' })
})
