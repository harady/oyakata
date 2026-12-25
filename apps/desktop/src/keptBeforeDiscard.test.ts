import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, test } from 'node:test'
import { loadAsBuilt } from './mainImports.ts'
import { changesOwner } from './shared/filesBefore.ts'
import { spawnSyncHidden } from './shared/hiddenChild.ts'

loadAsBuilt({})
const { changeStamps, discardChangeFile, setSessionFolders } = await import('./main/changes.ts')
const { discardChangeFiles } = await import('./main/changesAtOnce.ts')
const { bringFilesBack, filesBeforeOf, startFilesBefore } = await import('./main/filesBefore.ts')
const { keptBeforeDiscard } = await import('./main/keptBeforeDiscard.ts')

let base = ''
let repo = ''
const git = (...args: string[]) => {
  const done = spawnSyncHidden('git', args, { cwd: repo, encoding: 'utf8' })
  assert.equal(done.status, 0, args.join(' ') + String(done.stderr))
  return String(done.stdout)
}
const put = (name: string, text: string) => writeFileSync(join(repo, name), text)
const text = (name: string) => readFileSync(join(repo, name), 'utf8')
const never = async () => { throw new Error('nothing goes to the trash here') }
let told = 0
const changed = () => { told++ }

beforeEach(() => {
  base = realpathSync.native(mkdtempSync(join(tmpdir(), 'kept-discard-')))
  repo = join(base, 'repo')
  mkdirSync(join(repo, 'sub'), { recursive: true })
  told = 0
  setSessionFolders([repo, join(repo, 'sub')])
  startFilesBefore(join(base, 'kept'))
  git('init', '-q')
  git('config', 'core.autocrlf', 'false')
  for (const name of ['a.txt', 'b.txt', join('sub', 'c.txt')]) put(name, 'start\n')
  git('add', '.')
  git('-c', 'user.name=E', '-c', 'user.email=e@example.com', 'commit', '-qm', 'start')
})

test("a file's discarded changes come back, the person's own with the agent's", async () => {
  put('a.txt', 'start\nmine before\nagent\n')
  const [stamp] = await changeStamps(repo, ['a.txt'])
  assert.equal(await keptBeforeDiscard(repo, ['a.txt'], false, () => discardChangeFile(repo, 'a.txt', false, stamp!), changed), 'ok')
  assert.equal(text('a.txt'), 'start\n')
  assert.equal(told, 1)
  const kept = await filesBeforeOf(changesOwner(repo))
  assert.deepEqual(kept?.files, [join(repo, 'a.txt')])
  assert.deepEqual(await bringFilesBack(kept!.id, false, never), { left: [] })
  assert.equal(text('a.txt'), 'start\nmine before\nagent\n')
  assert.match(git('status', '--short'), /^ M a\.txt/)
})

test('all at once, from a folder below the top, and undone one after the other', async () => {
  const folder = join(repo, 'sub')
  put('a.txt', 'one\n')
  put('b.txt', 'two\n')
  put(join('sub', 'c.txt'), 'three\n')
  const discard = async (paths: string[]) => {
    const stamps = await changeStamps(folder, paths)
    return keptBeforeDiscard(folder, paths, false, () => discardChangeFiles(folder, paths.map((path, i) => ({ path, stamp: stamps[i]! }))), changed)
  }
  assert.deepEqual(await discard(['a.txt', 'sub/c.txt']), { done: 2, failed: [], filtered: [] })
  assert.deepEqual(await discard(['b.txt']), { done: 1, failed: [], filtered: [] })
  const last = await filesBeforeOf(changesOwner(folder))
  assert.deepEqual(last?.files, [join(repo, 'b.txt')])
  await bringFilesBack(last!.id, false, never)
  const first = await filesBeforeOf(changesOwner(folder))
  assert.equal(first?.files.length, 2)
  await bringFilesBack(first!.id, false, never)
  assert.deepEqual([text('a.txt'), text('b.txt'), text(join('sub', 'c.txt'))], ['one\n', 'two\n', 'three\n'])
})

test('edited, committed or switched away since, a file is asked about before the old text goes over it', async () => {
  const discard = async () => {
    put('a.txt', 'mine\n')
    const [stamp] = await changeStamps(repo, ['a.txt'])
    assert.equal(await keptBeforeDiscard(repo, ['a.txt'], false, () => discardChangeFile(repo, 'a.txt', false, stamp!), changed), 'ok')
    return (await filesBeforeOf(changesOwner(repo)))!.id
  }
  const asks = async (id: string, now: string | null) => {
    assert.deepEqual(await bringFilesBack(id, false, never), { changed: [join(repo, 'a.txt')] })
    assert.equal(existsSync(join(repo, 'a.txt')) ? text('a.txt') : null, now)
  }
  const id = await discard()
  put('a.txt', 'written later\n')
  await asks(id, 'written later\n')
  git('-c', 'user.name=E', '-c', 'user.email=e@example.com', 'commit', '-qam', 'later')
  await asks(id, 'written later\n')
  git('switch', '-qc', 'without')
  git('rm', '-q', 'a.txt')
  git('-c', 'user.name=E', '-c', 'user.email=e@example.com', 'commit', '-qm', 'without')
  await asks(id, null)
  // A yes brings it back all the same.
  assert.deepEqual(await bringFilesBack(id, true, never), { left: [] })
  assert.equal(text('a.txt'), 'mine\n')
})

test('a discard that did nothing keeps nothing', async () => {
  put('a.txt', 'mine\n')
  assert.equal(await keptBeforeDiscard(repo, ['a.txt'], false, () => discardChangeFile(repo, 'a.txt', false, 'another writing'), changed), 'stale')
  assert.equal(text('a.txt'), 'mine\n')
  assert.deepEqual(readdirSync(join(base, 'kept')), [])
})

test('what cannot be kept stops the discard until the person says yes', async () => {
  const elsewhere = join(base, 'elsewhere')
  mkdirSync(elsewhere)
  writeFileSync(join(elsewhere, 'x.txt'), 'x')
  symlinkSync(elsewhere, join(repo, 'linked'), 'junction')
  let ran = 0
  const run = async () => { ran++; return 'ok' }
  assert.deepEqual(await keptBeforeDiscard(repo, ['linked/x.txt'], false, run, changed), { unkept: [join(repo, 'linked', 'x.txt')] })
  assert.equal(ran, 0)
  assert.equal(await keptBeforeDiscard(repo, ['linked/x.txt'], true, run, changed), 'ok')
})

test('a path out of the repository is left for the discard to refuse', async () => {
  writeFileSync(join(base, 'out.txt'), 'out')
  assert.equal(await keptBeforeDiscard(repo, ['../out.txt'], false, () => discardChangeFile(repo, '../out.txt', false, ''), changed), 'failed')
  assert.deepEqual(readdirSync(join(base, 'kept')), [])
})

test('what an agent writes while a discard runs is not put back over without asking', async () => {
  put('a.txt', 'start\nagent before\n')
  const [stamp] = await changeStamps(repo, ['a.txt'])
  await keptBeforeDiscard(repo, ['a.txt'], false, async () => {
    const done = await discardChangeFile(repo, 'a.txt', false, stamp!)
    // The agent, still at work, writes the file once it was discarded, before the discard is over.
    put('a.txt', 'start\nagent after\n')
    return done
  }, changed)
  const kept = await filesBeforeOf(changesOwner(repo))
  assert.deepEqual(await bringFilesBack(kept!.id, false, never), { changed: [join(repo, 'a.txt')] })
  assert.equal(text('a.txt'), 'start\nagent after\n')
})

test('a file Git writes with other line ends is still as the discard left it, so undo asks nothing', async () => {
  put('.gitattributes', 'a.txt text eol=crlf\n')
  git('add', '.gitattributes')
  git('-c', 'user.name=E', '-c', 'user.email=e@example.com', 'commit', '-qm', 'crlf')
  put('a.txt', 'start\r\nmine\r\n')
  const [stamp] = await changeStamps(repo, ['a.txt'])
  assert.equal(await keptBeforeDiscard(repo, ['a.txt'], false, () => discardChangeFile(repo, 'a.txt', false, stamp!), changed), 'ok')
  assert.equal(text('a.txt'), 'start\r\n')
  const kept = await filesBeforeOf(changesOwner(repo))
  assert.deepEqual(await bringFilesBack(kept!.id, false, never), { left: [] })
  assert.equal(text('a.txt'), 'start\r\nmine\r\n')
})

test('a file committed with Windows line ends, under core.autocrlf, is still as the discard left it, so undo asks nothing', async () => {
  put('d.txt', 'start\r\n')
  git('add', 'd.txt')
  git('-c', 'user.name=E', '-c', 'user.email=e@example.com', 'commit', '-qm', 'as it is')
  git('config', 'core.autocrlf', 'true')
  put('d.txt', 'start\r\nmine\r\n')
  put('a.txt', 'mine too\n')
  const stamps = await changeStamps(repo, ['d.txt', 'a.txt'])
  await keptBeforeDiscard(repo, ['d.txt', 'a.txt'], false, () => discardChangeFiles(repo, [{ path: 'd.txt', stamp: stamps[0]! }, { path: 'a.txt', stamp: stamps[1]! }]), changed)
  assert.equal(text('d.txt'), 'start\r\n')
  const kept = await filesBeforeOf(changesOwner(repo))
  assert.deepEqual(await bringFilesBack(kept!.id, false, never), { left: [] })
  assert.equal(text('d.txt'), 'start\r\nmine\r\n')
  assert.equal(text('a.txt'), 'mine too\n')
})

test('a file the discard passed over, as the agent had written it since it was shown, is not put back without asking', async () => {
  put('a.txt', 'one\n')
  put('b.txt', 'two\n')
  const stamps = await changeStamps(repo, ['a.txt', 'b.txt'])
  // The agent writes b.txt after the list was shown: its stamp no longer holds, and the discard leaves it.
  put('b.txt', 'two, and the agent again\n')
  await keptBeforeDiscard(repo, ['a.txt', 'b.txt'], false, () => discardChangeFiles(repo, [{ path: 'a.txt', stamp: stamps[0]! }, { path: 'b.txt', stamp: stamps[1]! }]), changed)
  assert.equal(text('b.txt'), 'two, and the agent again\n')
  const kept = await filesBeforeOf(changesOwner(repo))
  if (kept?.files.includes(join(repo, 'b.txt'))) assert.deepEqual(await bringFilesBack(kept.id, false, never), { changed: [join(repo, 'b.txt')] })
  assert.equal(text('b.txt'), 'two, and the agent again\n')
})
