// Every change shown is staged, unstaged or discarded at once, and what could not be done is told.

import { strict as assert } from 'node:assert'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, symlinkSync, writeFileSync } from 'node:fs'
import { chmod, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { after, test } from 'node:test'
import { loadAsBuilt } from './mainImports.ts'
import { spawnHidden, spawnSyncHidden } from './shared/hiddenChild.ts'

loadAsBuilt({})
const { branchChanges, changeStamps, discardChangeFile, setSessionFolders } = await import('./main/changes.ts')
const { discardChangeFiles, stageChangeFiles } = await import('./main/changesAtOnce.ts')

const base = mkdtempSync(join(tmpdir(), 'oyakata-at-once-'))
after(() => rm(base, { recursive: true, force: true, maxRetries: 5 }))

function repository(name: string) {
  const root = join(base, name)
  const run = (args: string[], cwd = root) => spawnSyncHidden('git', args, { cwd, encoding: 'utf8' })
  const git = (...args: string[]) => {
    const done = run(args)
    assert.equal(done.status, 0, args.join(' ') + String(done.stderr))
    return String(done.stdout)
  }
  const write = (file: string, text: string) => {
    mkdirSync(dirname(join(root, file)), { recursive: true })
    writeFileSync(join(root, file), text)
  }
  assert.equal(run(['init', '-q', '-b', 'main', name], base).status, 0)
  for (const [key, value] of [['user.name', 'Test'], ['user.email', 'test@example.com'], ['core.autocrlf', 'false']] as const) git('config', key, value)
  for (const file of ['a.txt', 'gone.txt', 'src/b [1].txt', 'held/c.txt']) write(file, 'start\n')
  git('add', '.')
  git('commit', '-q', '-m', 'Start')
  setSessionFolders([root])
  const text = (file: string) => (existsSync(join(root, file)) ? readFileSync(join(root, file), 'utf8') : null)
  /** What the list shows, as the page asks for it. */
  const shown = async (scope: 'staged' | 'unstaged') => (await branchChanges(root, scope)).uncommitted
    .map(({ path, oldPath, untracked }) => ({ path, ...(oldPath ? { oldPath } : {}), ...(untracked ? { untracked } : {}) }))
  /** The same as the person is asked whether to discard it. */
  const asked = async () => {
    const files = await shown('unstaged')
    const stamps = await changeStamps(root, files.map(({ path }) => path))
    return files.map((file, i) => ({ ...file, stamp: stamps[i] }))
  }
  const status = () => git('status', '--porcelain', '-uall', '--no-renames').split('\n').filter(Boolean).sort()
  return { root, git, run, write, text, shown, asked, status }
}

/** Stands in for the system's trash. */
const bin = join(base, 'bin')
mkdirSync(bin)
const trash = async (path: string) => renameSync(path, join(bin, basename(path)))

test('all that is shown is staged, then unstaged, and a file written meanwhile is not', async () => {
  const { root, write, shown, status } = repository('stage')
  write('a.txt', 'edited\n')
  write('src/b [1].txt', 'edited\n')
  write('src/new 日本.txt', 'new\n')
  await rm(join(root, 'gone.txt'))
  const files = await shown('unstaged')
  assert.equal(files.length, 4)
  write('later.txt', 'later\n')
  write('src/b 1.txt', 'a name the first one reads as when taken as a pattern\n')
  assert.deepEqual(await stageChangeFiles(root, true, files), { done: 4, failed: [], filtered: [] })
  assert.deepEqual((await shown('unstaged')).map(({ path }) => path).sort(), ['later.txt', 'src/b 1.txt'])
  const staged = await shown('staged')
  assert.equal(staged.length, 4)
  assert.deepEqual(await stageChangeFiles(root, false, staged), { done: 4, failed: [], filtered: [] })
  assert.equal((await shown('staged')).length, 0)
  assert.equal(status().length, 6)
})

test('a file moved is unstaged under both of its names', async () => {
  const { root, git, shown } = repository('move')
  git('mv', 'a.txt', 'moved.txt')
  const staged = await shown('staged')
  assert.deepEqual(staged, [{ path: 'moved.txt', oldPath: 'a.txt' }])
  assert.deepEqual(await stageChangeFiles(root, false, staged), { done: 1, failed: [], filtered: [] })
  assert.equal((await shown('staged')).length, 0)
})

test('all that is shown is discarded: new files go to the trash, and what is staged stays', async () => {
  const { root, git, write, text, asked } = repository('discard')
  write('a.txt', 'staged\n')
  git('add', 'a.txt')
  write('a.txt', 'edited since\n')
  write('src/b [1].txt', 'edited\n')
  write('notes/new.txt', 'new\n')
  await rm(join(root, 'gone.txt'))
  const files = await asked()
  write('later.txt', 'later\n')
  assert.deepEqual(await discardChangeFiles(root, files, trash), { done: 4, failed: [], filtered: [] })
  assert.deepEqual(['a.txt', 'gone.txt', 'src/b [1].txt', 'notes/new.txt', 'later.txt'].map(text), ['staged\n', 'start\n', 'start\n', null, 'later\n'])
  assert.equal(readFileSync(join(bin, 'new.txt'), 'utf8'), 'new\n')
  assert.equal(git('show', ':a.txt'), 'staged\n')
  // Once more: nothing of it is changed now.
  assert.deepEqual(await discardChangeFiles(root, files, trash), { done: 0, failed: [], filtered: [] })
})

test('with no trash there, new files are deleted', async () => {
  const { root, write, text, asked } = repository('far')
  write('new.txt', 'new\n')
  assert.deepEqual(await discardChangeFiles(root, await asked()), { done: 1, failed: [], filtered: [] })
  assert.equal(text('new.txt'), null)
})

test('one that cannot be done keeps none of the others from it, and is told', async () => {
  const { root, write, text, asked } = repository('held')
  write('a.txt', 'edited\n')
  write('held/c.txt', 'edited\n')
  write('src/b [1].txt', 'edited\n')
  write('new-1.txt', 'new\n')
  write('new-2.txt', 'new\n')
  const files = await asked()
  const held = join(root, 'held', 'c.txt')
  // Another program lets nobody write it; elsewhere than on Windows, its folder takes no change.
  const holder = process.platform === 'win32'
    ? spawnHidden('powershell.exe', ['-NoProfile', '-Command', `$f = [IO.File]::Open('${held}', 'Open', 'Read', 'Read'); 'held'; Start-Sleep 60`], { stdio: ['ignore', 'pipe', 'ignore'] })
    : null
  if (holder) await new Promise((done) => holder.stdout!.once('data', done))
  else await chmod(dirname(held), 0o555)
  try {
    const refuses = async (path: string) => (path.endsWith('new-1.txt') ? Promise.reject(new Error('in use')) : trash(path))
    const done = await discardChangeFiles(root, files, refuses)
    assert.deepEqual(done, { done: 3, failed: ['held/c.txt', 'new-1.txt'], filtered: [] })
  } finally {
    if (holder) {
      const over = new Promise((done) => holder.once('exit', done))
      holder.kill()
      await over
    } else await chmod(dirname(held), 0o755)
  }
  assert.deepEqual(['a.txt', 'src/b [1].txt', 'held/c.txt', 'new-1.txt', 'new-2.txt'].map(text), ['start\n', 'start\n', 'edited\n', 'new\n', null])
})

test('files that clash, that a program filters, or with a folder or a link in their place are left', async () => {
  const { root, git, run, write, text, asked } = repository('left')
  write('.gitattributes', '*.big filter=lfs\n')
  write('one.big', 'start\n')
  git('add', '.')
  git('commit', '-q', '-m', 'Filtered')
  git('switch', '-q', '-c', 'other')
  write('a.txt', 'theirs\n')
  git('commit', '-qam', 'Theirs')
  git('switch', '-q', 'main')
  write('a.txt', 'ours\n')
  git('commit', '-qam', 'Ours')
  assert.notEqual(run(['merge', 'other']).status, 0)
  write('one.big', 'edited\n')
  await rm(join(root, 'gone.txt'))
  write('gone.txt/kept.txt', 'a folder where the file was\n')
  const elsewhere = join(base, 'elsewhere')
  mkdirSync(elsewhere)
  await rm(join(root, 'held'), { recursive: true })
  symlinkSync(elsewhere, join(root, 'held'), 'junction')
  write('src/b [1].txt', 'edited\n')
  const files = (await asked()).filter(({ path }) => path !== 'gone.txt/kept.txt' && path !== 'held')
  const clash = text('a.txt')
  const staged = await stageChangeFiles(root, true, files.filter(({ path }) => path === 'a.txt' || path === 'one.big'))
  assert.deepEqual(staged, { done: 0, failed: ['a.txt'], filtered: ['one.big'] })
  const done = await discardChangeFiles(root, files, trash)
  assert.ok(done !== 'failed')
  assert.deepEqual({ ...done, failed: done.failed.sort() }, { done: 1, failed: ['a.txt', 'gone.txt', 'held/c.txt'], filtered: ['one.big'] })
  assert.deepEqual([text('a.txt'), text('one.big'), text('gone.txt/kept.txt'), text('src/b [1].txt')], [clash, 'edited\n', 'a folder where the file was\n', 'start\n'])
  assert.equal(existsSync(join(elsewhere, 'c.txt')), false)
})

test('a file saved while the question is open is left, new or not, one by one and all at once', async () => {
  const { root, write, text, asked } = repository('saved')
  write('a.txt', 'edited\n')
  write('src/b [1].txt', 'edited\n')
  write('new.txt', 'new\n')
  await rm(join(root, 'gone.txt'))
  const files = await asked()
  write('a.txt', 'saved meanwhile\n')
  write('new.txt', 'saved meanwhile\n')
  write('gone.txt', 'made anew\n')
  for (const { path, untracked, stamp } of files.filter((file) => file.path !== 'src/b [1].txt')) {
    assert.equal(await discardChangeFile(root, path, untracked === true, stamp, trash), 'stale', path)
  }
  const done = await discardChangeFiles(root, files, trash)
  assert.ok(done !== 'failed')
  assert.deepEqual({ ...done, failed: done.failed.sort() }, { done: 1, failed: ['a.txt', 'gone.txt', 'new.txt'], filtered: [] })
  assert.deepEqual(['a.txt', 'new.txt', 'gone.txt', 'src/b [1].txt'].map(text), ['saved meanwhile\n', 'saved meanwhile\n', 'made anew\n', 'start\n'])
  // Asked again, with what is there now.
  for (const { path, untracked, stamp } of await asked()) assert.equal(await discardChangeFile(root, path, untracked === true, stamp, trash), 'ok', path)
  assert.deepEqual(['a.txt', 'new.txt', 'gone.txt'].map(text), ['start\n', null, 'start\n'])
})

test('nothing is touched outside the repository, nor in a folder that is no session\'s', async () => {
  const { root, write, text } = repository('outside')
  writeFileSync(join(base, 'outside.txt'), 'mine\n')
  write('a.txt', 'edited\n')
  assert.deepEqual(await discardChangeFiles(root, [{ path: '../outside.txt', untracked: true }, { path: '.git/config', untracked: true }], trash),
    { done: 0, failed: ['../outside.txt', '.git/config'], filtered: [] })
  assert.ok(existsSync(join(base, 'outside.txt')))
  // Shown as new, it is not taken away as one that is changed.
  assert.deepEqual(await discardChangeFiles(root, [{ path: 'a.txt', untracked: true }], trash), { done: 0, failed: ['a.txt'], filtered: [] })
  assert.equal(text('a.txt'), 'edited\n')
  for (const bad of [null, [], ['a.txt'], [{ path: 1 }]]) assert.equal(await discardChangeFiles(root, bad, trash), 'failed')
  setSessionFolders([])
  assert.equal(await discardChangeFiles(root, [{ path: 'a.txt' }], trash), 'failed')
  assert.equal(await stageChangeFiles(root, true, [{ path: 'a.txt' }]), 'failed')
})
