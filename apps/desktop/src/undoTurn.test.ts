import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, test } from 'node:test'
import { loadAsBuilt } from './mainImports.ts'
import { spawnSyncHidden } from './shared/hiddenChild.ts'

loadAsBuilt({})
const { setSessionFolders } = await import('./main/changes.ts')
const { bringFilesBack, filesBeforeOf, keepFilesBefore, settleFilesBefore, startFilesBefore } = await import('./main/filesBefore.ts')
const { undoTurn } = await import('./main/undoTurn.ts')

let work = ''
let kept = ''
const file = (name: string) => join(work, name)
const put = (name: string, text: string | Buffer) => writeFileSync(file(name), text)
const text = (name: string) => (existsSync(file(name)) ? readFileSync(file(name), 'utf8') : null)
const trash = async (path: string) => rmSync(path)
const git = (...args: string[]) => {
  const done = spawnSyncHidden('git', ['-c', 'core.autocrlf=false', '-c', 'user.name=E', '-c', 'user.email=e@example.com', ...args], { cwd: work, encoding: 'utf8' })
  assert.equal(done.status, 0, args.join(' ') + String(done.stderr))
  return String(done.stdout)
}
const undo = (diff: string, unkeptToo = false) => undoTurn(work, 's1', 'turn1', diff, unkeptToo, trash)

beforeEach(() => {
  const base = realpathSync.native(mkdtempSync(join(tmpdir(), 'undo-turn-')))
  work = join(base, 'work')
  kept = join(base, 'kept')
  mkdirSync(work)
  setSessionFolders([work])
  startFilesBefore(kept)
  git('init', '-q')
})

const START = 'one\ntwo\nthree\nfour\nfive\nsix\nseven\neight\nnine\nten\n'

/** The files as a turn found them, what it does, and the diff of just that. */
function turn(before: Record<string, string>, does: () => void): string {
  for (const [name, content] of Object.entries(before)) put(name, content)
  git('add', '-A')
  git('commit', '-qm', 'start', '--allow-empty')
  does()
  git('add', '-A')
  const diff = git('diff', '--cached', '--full-index', '-M', 'HEAD')
  git('reset', '-q')
  return diff
}

const changed = () => turn({ 'a.txt': START, 'b.txt': START, 'gone.txt': 'was here\n' }, () => {
  put('a.txt', START.replace('two', 'TWO'))
  put('b.txt', START.replace('nine', 'NINE'))
  put('new.txt', 'made\n')
  rmSync(file('gone.txt'))
})

test('a turn is undone whole: edited, made and deleted files, and that can be undone', async () => {
  const diff = changed()
  assert.deepEqual(await undo(diff), { done: 4 })
  assert.deepEqual(['a.txt', 'b.txt', 'new.txt', 'gone.txt'].map(text), [START, START, null, 'was here\n'])
  assert.equal(await undo(diff), 'nothing')
  const note = await filesBeforeOf('s1')
  assert.equal(note!.turnId, 'turn1')
  assert.deepEqual(await bringFilesBack(note!.id, false, trash), { left: [] })
  assert.deepEqual(['a.txt', 'new.txt', 'gone.txt'].map(text), [START.replace('two', 'TWO'), 'made\n', null])
})

test("the person's own lines elsewhere stay", async () => {
  const diff = changed()
  put('a.txt', `mine\n${text('a.txt')}mine too\n`)
  assert.deepEqual(await undo(diff), { done: 4 })
  assert.equal(text('a.txt'), `mine\n${START}mine too\n`)
})

test('one file changed in the same place leaves every file alone, and nothing kept', async () => {
  const diff = changed()
  put('b.txt', text('b.txt')!.replace('NINE', 'mine'))
  assert.deepEqual(await undo(diff), { clashing: ['b.txt'] })
  assert.deepEqual(['a.txt', 'new.txt', 'gone.txt'].map(text), [START.replace('two', 'TWO'), 'made\n', null])
  assert.equal(await filesBeforeOf('s1'), null)
})

test('a new file written in since, and a deleted one that is there again, are not touched', async () => {
  const diff = changed()
  put('new.txt', 'made\nand mine\n')
  put('gone.txt', 'another\n')
  assert.deepEqual(await undo(diff), { clashing: ['gone.txt', 'new.txt'] })
  assert.deepEqual([text('new.txt'), text('gone.txt')], ['made\nand mine\n', 'another\n'])
})

test('a file already put back does not stop the others', async () => {
  const diff = changed()
  put('a.txt', START)
  rmSync(file('new.txt'))
  assert.deepEqual(await undo(diff), { done: 2 })
  assert.deepEqual([text('b.txt'), text('gone.txt')], [START, 'was here\n'])
})

test('line ends, a missing last one, names with spaces and Japanese, and a renamed file go back exactly', async () => {
  const crlf = START.replaceAll('\n', '\r\n')
  const diff = turn({ 'a b.txt': crlf, '日本語.txt': 'one\ntwo', 'old.txt': START }, () => {
    put('a b.txt', crlf.replace('two', 'TWO'))
    put('日本語.txt', 'one\nTWO\n')
    rmSync(file('old.txt'))
    put('moved.txt', START.replace('two', 'TWO'))
  })
  assert.equal(typeof (await undo(diff)), 'object')
  assert.deepEqual(['a b.txt', '日本語.txt', 'old.txt', 'moved.txt'].map(text), [crlf, 'one\ntwo', START, null])
})

test('what the diff cannot tell is said, and nothing is touched', async () => {
  const diff = turn({ 'a.txt': START }, () => {
    put('a.txt', START.replace('two', 'TWO'))
    put('image.bin', Buffer.from([0, 1, 2, 3]))
  })
  assert.deepEqual(await undo(diff), { cannot: ['image.bin'] })
  assert.equal(text('a.txt'), START.replace('two', 'TWO'))
})

test('a file outside the folder, or behind a link, is not touched', async () => {
  const outside = join(work, '..', 'outside')
  mkdirSync(outside)
  writeFileSync(join(outside, 'x.txt'), 'new\n')
  const diff = (path: string) => `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -1 +1 @@\n-old\n+new\n`
  assert.deepEqual(await undo(diff('../outside/x.txt')), { clashing: ['../outside/x.txt'] })
  symlinkSync(outside, file('link'), 'junction')
  assert.deepEqual(await undo(diff('link/x.txt')), { clashing: ['link/x.txt'] })
  assert.equal(readFileSync(join(outside, 'x.txt'), 'utf8'), 'new\n')
})

test('when a step fails, those before it are taken back and nothing stays kept', async () => {
  const diff = changed()
  const result = await undoTurn(work, 's1', 'turn1', diff, false, async () => { throw new Error('no trash') })
  assert.equal(result, 'failed')
  assert.deepEqual(['a.txt', 'b.txt', 'new.txt', 'gone.txt'].map(text), [START.replace('two', 'TWO'), START.replace('nine', 'NINE'), 'made\n', null])
  assert.deepEqual(readdirSync(kept), [])
})

test('with no room to keep what files hold, it asks first', async () => {
  const diff = changed()
  writeFileSync(kept, 'not a folder')
  const asked = await undo(diff)
  assert.ok(typeof asked === 'object' && 'unkept' in asked && asked.unkept.length > 0)
  assert.equal(text('new.txt'), 'made\n')
  assert.deepEqual(await undo(diff, true), { done: 4 })
  assert.equal(text('new.txt'), null)
})

test('a deleted program may be run again', { skip: process.platform === 'win32' }, async () => {
  const diff = turn({}, () => {})
  assert.equal(diff, '')
  put('run.sh', 'echo\n')
  chmodSync(file('run.sh'), 0o755)
  const deleted = turn({}, () => rmSync(file('run.sh')))
  assert.deepEqual(await undo(deleted), { done: 1 })
  assert.ok(statSync(file('run.sh')).mode & 0o100)
})

test('undone after each other in any order, no way back takes another for its own', async () => {
  const diff = changed()
  const agent = text('a.txt')!
  // The person's line, then the turn undone, a discard, and a chat's code put back: three keeps of one file.
  put('a.txt', agent + 'mine\n')
  assert.deepEqual(await undo(diff), { done: 4 })
  const steps: [string, string][] = [['changes:x', START], ['s2', 'older\n']]
  for (const [owner, next] of steps) {
    const { id } = await keepFilesBefore(owner, [file('a.txt')])
    put('a.txt', next)
    await settleFilesBefore(id!)
  }
  const [turnKept, discarded, restored] = await Promise.all(['s1', 'changes:x', 's2'].map((owner) => filesBeforeOf(owner)))
  // Out of order: asked about, nothing written, and it brings its own text.
  assert.deepEqual(await bringFilesBack(turnKept!.id, false, trash), { changed: [file('a.txt')] })
  assert.deepEqual(await bringFilesBack(discarded!.id, false, trash), { changed: [file('a.txt')] })
  assert.equal(text('a.txt'), 'older\n')
  assert.deepEqual(await bringFilesBack(discarded!.id, true, trash), { left: [] })
  assert.equal(text('a.txt'), START + 'mine\n')
  // The turn's is next to what it left again; the chat's is not.
  assert.deepEqual(await bringFilesBack(turnKept!.id, false, trash), { left: [] })
  assert.equal(text('a.txt'), agent + 'mine\n')
  assert.deepEqual(await bringFilesBack(restored!.id, false, trash), { changed: [file('a.txt')] })
  assert.deepEqual(await bringFilesBack(restored!.id, true, trash), { left: [] })
  assert.equal(text('a.txt'), START)
  assert.deepEqual(readdirSync(kept), [])
})
