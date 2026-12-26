// What changed inside a submodule, for its row in Changes: its files, and the lines of each. With real git, in a temporary folder.

import { strict as assert } from 'node:assert'
import { mkdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { base, git, root, worktree } from './submodulesRepo.ts'

const { branchChanges, setSessionFolders } = await import('./main/changes.ts')
const { submoduleChanges, submoduleDiff } = await import('./main/submoduleChanges.ts')
const NAME = 'libs/one'
const lines = (patch: Awaited<ReturnType<typeof submoduleDiff>>) => patch?.lines.filter((line) => line.kind === 'add' || line.kind === 'del').map((line) => `${line.kind} ${line.text}`)
const opened = () => {
  const w = worktree()
  setSessionFolders([w.path])
  return w
}

test('files changed in it and not committed are listed, a new one with them, and each has its lines', async () => {
  const w = opened()
  const at = git(w.lib, 'rev-parse', 'HEAD')
  writeFileSync(join(w.lib, 'file.txt'), 'two\n')
  mkdirSync(join(w.lib, 'new'))
  writeFileSync(join(w.lib, 'new', 'thing.txt'), 'fresh\n')
  writeFileSync(join(w.lib, 'mine.local'), 'ignored\n')
  const found = await submoduleChanges(w.path, 'uncommitted', NAME)
  assert.deepEqual(found?.files.map((f) => [f.path, f.added, f.removed, f.untracked === true]), [['file.txt', 1, 1, false], ['new/thing.txt', 1, 0, true]])
  assert.deepEqual([found?.before, found?.after], [at, at])
  assert.deepEqual(lines(await submoduleDiff(w.path, 'uncommitted', NAME, 'file.txt')), ['del one', 'add two'])
  assert.deepEqual(lines(await submoduleDiff(w.path, 'uncommitted', NAME, 'new/thing.txt')), ['add fresh'])
  // One Git ignores is not told of, nor read when asked for.
  assert.equal(lines(await submoduleDiff(w.path, 'uncommitted', NAME, 'mine.local'))?.length ?? 0, 0)
  // Nothing of it is staged in the folder it is in.
  assert.deepEqual((await submoduleChanges(w.path, 'uncommitted', NAME, 'staged'))?.files ?? [], [])
})

test('with nothing but new files in it, it is listed as Git lists it in its status, and opens to them', async () => {
  const w = opened()
  const listed = async (scope?: string) => (await branchChanges(w.path, scope)).uncommitted
  assert.deepEqual(await listed(), [])
  writeFileSync(join(w.lib, 'mine.local'), 'ignored\n')
  assert.deepEqual(await listed(), [])
  writeFileSync(join(w.lib, 'fresh.txt'), 'fresh\n')
  const row = [{ path: NAME, added: 0, removed: 0, submodule: true, insideOnly: true }]
  assert.deepEqual([await listed(), await listed('unstaged'), await listed('staged')], [row, row, []])
  assert.deepEqual((await submoduleChanges(w.path, 'uncommitted', NAME))?.files.map((f) => f.path), ['fresh.txt'])
  assert.deepEqual(lines(await submoduleDiff(w.path, 'uncommitted', NAME, 'fresh.txt')), ['add fresh'])
  // What is set to be left out stays so.
  for (const key of ['diff.ignoreSubmodules', `submodule.${NAME}.ignore`]) {
    git(w.path, 'config', key, 'untracked')
    assert.deepEqual(await listed(), [], key)
    git(w.path, 'config', '--unset', key)
  }
  rmSync(join(w.lib, 'fresh.txt'))
  writeFileSync(join(w.lib, 'deep', 'fresh.txt'), 'fresh\n')
  assert.deepEqual(await listed(), row)
  assert.deepEqual((await submoduleChanges(w.path, 'uncommitted', NAME))?.files, [{ path: 'deep', added: 0, removed: 0, submodule: true, insideOnly: true }])
})

test('moved to another commit: the files between the two, uncommitted, staged and committed', async () => {
  const w = opened()
  const before = git(w.lib, 'rev-parse', 'HEAD')
  renameSync(join(w.lib, 'file.txt'), join(w.lib, 'moved.txt'))
  git(w.lib, 'add', '-A')
  git(w.lib, 'commit', '-qm', 'Move it')
  const after = git(w.lib, 'rev-parse', 'HEAD')
  const expected = { files: [['moved.txt', 'file.txt']], before, after }
  const read = async (...rest: [string?, unknown?]) => {
    const found = await submoduleChanges(w.path, rest[1] ? 'committed' : 'uncommitted', NAME, ...rest)
    return found && { files: found.files.map((f) => [f.path, f.oldPath]), before: found.before, after: found.after }
  }
  assert.deepEqual(await read(), expected)
  git(w.path, 'add', NAME)
  // What is written after it was staged is in the folder, and not in what is staged.
  writeFileSync(join(w.lib, 'moved.txt'), 'later\n')
  assert.deepEqual(await read('staged'), expected)
  assert.deepEqual(lines(await submoduleDiff(w.path, 'uncommitted', NAME, 'moved.txt', 'file.txt', 'staged')) ?? [], [])
  assert.deepEqual((await submoduleChanges(w.path, 'uncommitted', NAME, 'unstaged'))?.files.map((f) => f.path), ['moved.txt'])
  git(w.path, 'commit', '-qm', 'Use it')
  const committed = await submoduleChanges(w.path, 'committed', NAME, undefined, undefined)
  assert.deepEqual(committed && [committed.files.map((f) => f.path), committed.before, committed.after], [['moved.txt'], before, after])
})

test('moved to another commit with more not committed in it: both are in the one list, and in the lines of a file with both', async () => {
  const w = opened()
  const before = git(w.lib, 'rev-parse', 'HEAD')
  writeFileSync(join(w.lib, 'file.txt'), 'one\ncommitted\n')
  writeFileSync(join(w.lib, 'done.txt'), 'done\n')
  git(w.lib, 'add', '.')
  git(w.lib, 'commit', '-qm', 'Part of it')
  const after = git(w.lib, 'rev-parse', 'HEAD')
  writeFileSync(join(w.lib, 'file.txt'), 'one\ncommitted\nstill open\n')
  writeFileSync(join(w.lib, '.gitignore'), '*.local\n*.tmp\n')
  writeFileSync(join(w.lib, 'fresh.txt'), 'fresh\n')
  for (const scope of [undefined, 'unstaged']) {
    const found = await submoduleChanges(w.path, 'uncommitted', NAME, scope)
    assert.deepEqual(found?.files.map((f) => [f.path, f.added, f.removed]).sort(), [['.gitignore', 1, 0], ['done.txt', 1, 0], ['file.txt', 2, 0], ['fresh.txt', 1, 0]])
    assert.deepEqual([found?.before, found?.after], [before, after])
    assert.deepEqual(lines(await submoduleDiff(w.path, 'uncommitted', NAME, 'file.txt', undefined, scope)), ['add committed', 'add still open'])
    assert.deepEqual(lines(await submoduleDiff(w.path, 'uncommitted', NAME, 'fresh.txt', undefined, scope)), ['add fresh'])
  }
})

test('moved to another folder: only what changed in it is listed, not all it has', async () => {
  const w = opened()
  const at = join(w.path, 'v', 'one')
  mkdirSync(join(w.path, 'v'))
  git(w.path, 'mv', NAME, 'v/one')
  const read = async (scope?: string, group = 'uncommitted') => {
    const row = (await branchChanges(w.path, scope))[group as 'uncommitted' | 'committed'].find((f) => f.path === 'v/one')
    assert.equal(row?.oldPath, NAME)
    return (await submoduleChanges(w.path, group, 'v/one', scope, undefined, row?.oldPath))?.files.map((f) => f.path)
  }
  assert.deepEqual([await read(), await read('staged')], [[], []])
  writeFileSync(join(at, 'file.txt'), 'two\n')
  assert.deepEqual([await read(), await read('staged')], [['file.txt'], []])
  assert.deepEqual(lines(await submoduleDiff(w.path, 'uncommitted', 'v/one', 'file.txt', undefined, undefined, undefined, NAME)), ['del one', 'add two'])
  git(w.path, 'commit', '-qm', 'Move it')
  assert.deepEqual(await read(undefined, 'committed'), [])
})

test('one it does not have checked out, a link in its place or a path that is no submodule has nothing to list', async () => {
  const w = opened()
  assert.equal(await submoduleChanges(w.path, 'uncommitted', 'file.txt'), null)
  assert.equal(await submoduleChanges(w.path, 'uncommitted', '../app'), null)
  assert.equal(await submoduleDiff(w.path, 'uncommitted', NAME, '../../file.txt'), null)
  git(w.lib, 'commit', '-q', '--allow-empty', '-m', 'Ahead')
  assert.deepEqual((await submoduleChanges(w.path, 'uncommitted', NAME))?.files, [])
  git(w.path, 'commit', '-qam', 'Use it')
  git(w.path, 'submodule', '--quiet', 'deinit', '-f', NAME)
  assert.equal(await submoduleChanges(w.path, 'committed', NAME), null)
  rmSync(w.lib, { recursive: true, force: true })
  symlinkSync(join(root, NAME), w.lib, 'junction')
  assert.equal(await submoduleChanges(w.path, 'committed', NAME), null)
  setSessionFolders([])
  assert.equal(await submoduleChanges(base, 'uncommitted', NAME), null)
})
