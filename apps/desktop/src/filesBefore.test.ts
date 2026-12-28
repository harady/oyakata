import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, test } from 'node:test'
import { bringFilesBack, claudeTrackedFiles, dropFilesBefore, filesBeforeOf, keepFilesBefore, settleFilesBefore, startFilesBefore, tidyFilesBefore } from './main/filesBefore.ts'
import { FILES_KEPT_MS } from './shared/filesBefore.ts'

let base = ''
let work = ''
let kept = ''
const file = (name: string) => join(work, name)
const put = (name: string, text: string) => writeFileSync(file(name), text)
const text = (name: string) => (existsSync(file(name)) ? readFileSync(file(name), 'utf8') : null)
const trashed: string[] = []
const trash = async (path: string) => { trashed.push(path); rmSync(path) }

beforeEach(() => {
  base = realpathSync.native(mkdtempSync(join(tmpdir(), 'files-before-')))
  work = join(base, 'work')
  kept = join(base, 'kept')
  mkdirSync(work)
  trashed.length = 0
  startFilesBefore(kept)
})

/** Keeps the files, puts them back as `restore` does, and says which are kept. */
async function restored(names: string[], restore: () => void, session = 's1', now?: number) {
  const { id, unkept } = await keepFilesBefore(session, names.map(file), false, now)
  assert.deepEqual(unkept, [])
  restore()
  await settleFilesBefore(id!)
  return id!
}

test('files put back are brought back as they were: changed, deleted and made again', async () => {
  put('a.txt', 'agent\nmine\n')
  put('new.txt', 'made by the agent, then mine\n')
  put('same.txt', 'same\n')
  const id = await restored(['a.txt', 'new.txt', 'same.txt', 'deleted.txt'], () => {
    put('a.txt', 'start\n')
    rmSync(file('new.txt'))
    put('deleted.txt', 'there again\n')
  })
  assert.deepEqual(await filesBeforeOf('s1'), { id, files: ['a.txt', 'new.txt', 'deleted.txt'].map(file) })
  assert.equal(await filesBeforeOf('s2'), null)
  // What did not change is not held on to.
  assert.equal(readdirSync(join(kept, id)).length, 3)
  assert.deepEqual(await bringFilesBack(id, false, trash), { left: [] })
  assert.deepEqual([text('a.txt'), text('new.txt'), text('same.txt'), text('deleted.txt')], ['agent\nmine\n', 'made by the agent, then mine\n', 'same\n', null])
  assert.deepEqual(trashed, [file('deleted.txt')])
  assert.equal(await filesBeforeOf('s1'), null)
  assert.deepEqual(readdirSync(kept), [])
})

test('nothing is kept when nothing changed', async () => {
  put('a.txt', 'a')
  await restored(['a.txt'], () => {})
  assert.deepEqual(readdirSync(kept), [])
})

test('a file changed again since is named, and written over only when asked to', async () => {
  put('a.txt', 'mine')
  put('b.txt', 'mine too')
  const id = await restored(['a.txt', 'b.txt'], () => { put('a.txt', 'start'); put('b.txt', 'start') })
  put('a.txt', 'written later')
  assert.deepEqual(await bringFilesBack(id, false, trash), { changed: [file('a.txt')] })
  assert.deepEqual([text('a.txt'), text('b.txt')], ['written later', 'start'])
  assert.deepEqual(await bringFilesBack(id, true, trash), { left: [] })
  assert.deepEqual([text('a.txt'), text('b.txt')], ['mine', 'mine too'])
})

test('what cannot be kept is named, and nothing is kept unless the person goes on', async () => {
  put('a.txt', 'a')
  mkdirSync(file('folder'))
  const paths = [file('a.txt'), file('folder')]
  assert.deepEqual(await keepFilesBefore('s1', paths), { id: null, unkept: [file('folder')] })
  assert.deepEqual(readdirSync(kept), [])
  const { id, unkept } = await keepFilesBefore('s1', paths, true)
  assert.ok(id)
  assert.deepEqual(unkept, [file('folder')])
  await settleFilesBefore(id)
})

test('a link is not followed, whether it is the file or a folder on the way', async (t) => {
  const outside = join(base, 'outside')
  mkdirSync(outside)
  writeFileSync(join(outside, 'secret.txt'), 'secret')
  // A folder link needs no rights on Windows, a file link does.
  symlinkSync(outside, file('linked'), 'junction')
  assert.deepEqual((await keepFilesBefore('s1', [join(work, 'linked', 'secret.txt'), join(work, 'linked', 'not-there.txt')])).unkept.length, 2)
  mkdirSync(file('sub'))
  writeFileSync(join(work, 'sub', 'x.txt'), 'mine')
  const { id } = await keepFilesBefore('s1', [join(work, 'sub', 'x.txt')])
  rmSync(file('sub'), { recursive: true })
  await settleFilesBefore(id!)
  // A link put where the folder was: nothing is written through it.
  symlinkSync(outside, file('sub'), 'junction')
  assert.deepEqual(await bringFilesBack(id!, true, trash), { left: [join(work, 'sub', 'x.txt')] })
  assert.deepEqual(readdirSync(outside), ['secret.txt'])
  try {
    symlinkSync(join(outside, 'secret.txt'), file('link.txt'))
  } catch {
    return t.diagnostic('no right to make a file link here')
  }
  assert.deepEqual((await keepFilesBefore('s1', [file('link.txt')])).unkept, [file('link.txt')])
})

test('a folder that went is made again', async () => {
  mkdirSync(join(work, 'deep', 'er'), { recursive: true })
  put(join('deep', 'er', 'x.txt'), 'mine')
  const id = await restored([join('deep', 'er', 'x.txt')], () => rmSync(file('deep'), { recursive: true }))
  assert.deepEqual(await bringFilesBack(id, false, trash), { left: [] })
  assert.equal(text(join('deep', 'er', 'x.txt')), 'mine')
})

test('a copy that is not what was kept is not written', async () => {
  put('a.txt', 'mine')
  const id = await restored(['a.txt'], () => put('a.txt', 'start'))
  writeFileSync(join(kept, id, '0'), 'damaged')
  assert.deepEqual(await bringFilesBack(id, false, trash), { left: [file('a.txt')] })
  assert.equal(text('a.txt'), 'start')
  assert.ok(await filesBeforeOf('s1'))
})

test('they are kept for a week, the last ones first, and dropped with the note', async () => {
  // Dated from now on, not back: the tidying the start begins may still be looking, and takes a
  // folder dated long ago that is still being filled for one a run left unfinished.
  const now = Date.now()
  const later = now + FILES_KEPT_MS - 60_000
  put('a.txt', 'one')
  const old = await restored(['a.txt'], () => put('a.txt', 'two'), 's1', now)
  const last = await restored(['a.txt'], () => put('a.txt', 'three'), 's1', later)
  const other = await restored(['a.txt'], () => put('a.txt', 'four'), 's2', later)
  assert.equal((await filesBeforeOf('s1'))?.id, last)
  await tidyFilesBefore(undefined, now + FILES_KEPT_MS + 60_000)
  assert.deepEqual(readdirSync(kept).sort(), [last, other].sort())
  assert.ok(old)
  await dropFilesBefore('s1')
  assert.deepEqual(readdirSync(kept), [other])
  assert.deepEqual(await bringFilesBack(last, false, trash), { gone: true })
  assert.deepEqual(await bringFilesBack('../../work', false, trash), { gone: true })
})

test('one not finished is not offered, and goes after a while', async () => {
  const now = Date.now()
  const id = `${now}-00000000-0000-4000-8000-000000000000`
  mkdirSync(join(kept, id), { recursive: true })
  writeFileSync(join(kept, id, '0'), 'half')
  assert.equal(await filesBeforeOf('s1'), null)
  await tidyFilesBefore(undefined, now + 60_000)
  assert.ok(existsSync(join(kept, id)))
  await tidyFilesBefore(undefined, now + 2 * 60 * 60_000)
  assert.ok(!existsSync(join(kept, id)))
})

test('only its person can read what is kept', { skip: process.platform === 'win32' }, async () => {
  put('a.txt', 'mine')
  const id = await restored(['a.txt'], () => put('a.txt', 'start'))
  assert.equal(statSync(join(kept, id)).mode & 0o777, 0o700)
  for (const name of readdirSync(join(kept, id))) assert.equal(statSync(join(kept, id, name)).mode & 0o777, 0o600)
})

test('the files of a conversation are read from its record', async () => {
  const record = join(base, 'c.jsonl')
  const line = (entry: object) => JSON.stringify(entry) + '\n'
  writeFileSync(record, line({ type: 'user', message: {} })
    + line({ type: 'file-history-snapshot', snapshot: { trackedFileBackups: { 'a.txt': { realParentDir: work }, 'old.txt': {} } } })
    + line({ type: 'file-history-delta', trackingPath: join(base, 'out.txt'), backup: { realParentDir: base } }))
  assert.deepEqual(await claudeTrackedFiles(record, work), [file('a.txt'), file('old.txt'), join(base, 'out.txt')])
  assert.equal(await claudeTrackedFiles(join(base, 'none.jsonl'), work), null)
  assert.equal(await claudeTrackedFiles(null, work), null)
  // A version that does not say which: what will change is not known, and the person is asked.
  writeFileSync(record, line({ type: 'user', message: {} }))
  assert.equal(await claudeTrackedFiles(record, work), null)
})
