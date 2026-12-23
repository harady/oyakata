// A file of a session's folder on another machine, saved from here: by the part that answers there,
// in a real folder. The connection between them is a stand-in.

import assert from 'node:assert/strict'
import { chmodSync, linkSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { after, beforeEach, test } from 'node:test'
import { loadAsBuilt } from './mainImports.ts'
import type { FarFolderMessage, FarFolderRequest } from './shared/farFolderJobs.ts'

loadAsBuilt()
const { farSave } = await import('./main/farFiles.ts')
const { farFoldersReached, setFarFolders, setStartFarFolder, startFarFolder } = await import('./main/farFolder.ts')
const { fileCalls } = await import('./main/farCalls/files.ts')
const { replaceFile } = await import('./main/fileInPlace.ts')
const { serveFolders } = await import('./main/folderServe.ts')
const { eachLine, FAR_ANSWER } = await import('./shared/farJobs.ts')

const box = { kind: 'ssh', name: 'box' } as const
const dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'oyakata-far-save-')))
after(() => rmSync(dir, { recursive: true, force: true }))
const slashed = (path: string) => path.replaceAll('\\', '/')
const place = (path: string) => `ssh://box${slashed(path).startsWith('/') ? '' : '/'}${slashed(path)}`

/** What happens to a save once the machine there has done it, before its answer is on its way. */
let answered: (() => boolean) | null = null
let reached = true
setStartFarFolder(() => {
  if (!reached) return null
  const input = new PassThrough()
  const output = new PassThrough()
  let end: (e: { code: number | null }) => void = () => {}
  const serve = serveFolders(fileCalls as unknown as Parameters<typeof serveFolders>[0], (message: FarFolderMessage) => {
    if (answered && 'part' in message && !answered()) return end({ code: 255 })
    setImmediate(() => output.write(`\n${FAR_ANSWER}${JSON.stringify(message)}\n`))
  })
  input.on('data', eachLine((line) => {
    const said = JSON.parse(line) as Record<string, unknown>
    if (!('env' in said)) serve(said as unknown as FarFolderRequest)
  }))
  return startFarFolder(() => ({ input, output, errors: new PassThrough(), ended: new Promise((done) => (end = done)), stop: () => end({ code: null }) }), { helper: [] }, {})
})

const root = join(dir, 'app')
const file = join(root, 'a.txt')
const now = () => readFileSync(file, 'utf8')
beforeEach((t) => {
  answered = null
  reached = true
  rmSync(root, { recursive: true, force: true })
  mkdirSync(root)
  writeFileSync(file, 'one\n')
  setFarFolders([place(root)], [])
  farFoldersReached(box)
  ;(t as unknown as import('node:test').TestContext).mock.method(console, 'warn', () => undefined)
})

test('a file there is saved only while it is as it was read, and nothing is left beside it', async () => {
  assert.ok('mtimeMs' in await farSave(place(file), 'one\ntwo é\n', 'one\n', false, false))
  assert.equal(now(), 'one\ntwo é\n')
  writeFileSync(file, 'the agent wrote this\n')
  assert.equal((await farSave(place(file), 'mine\n', 'one\ntwo é\n', false, false) as { error?: string }).error, 'changed')
  assert.equal(now(), 'the agent wrote this\n')
  assert.deepEqual(readdirSync(root), ['a.txt'])
})

test('a byte order mark is kept', async () => {
  writeFileSync(file, '\uFEFFone\n')
  assert.ok('mtimeMs' in await farSave(place(file), 'two\n', 'one\n', true, false))
  assert.equal(now(), '\uFEFFtwo\n')
})

test('to write over it is to write over what is there as it is asked, with another mark or none', async () => {
  writeFileSync(file, '\uFEFFthe agent wrote this\n')
  assert.ok('mtimeMs' in await farSave(place(file), 'mine\n', null, false, false))
  assert.equal(now(), 'mine\n')
  // One that is not text any more is not what the person saw.
  writeFileSync(file, 'a\0b')
  assert.equal((await farSave(place(file), 'mine\n', null, false, false) as { error?: string }).error, 'changed')
  assert.equal(now(), 'a\0b')
})

test('a save never goes there without the text it is to find', async () => {
  assert.deepEqual(await fileCalls['files:write'](() => {}, file, 'mine\n', undefined, false), { error: 'failed' })
  assert.equal(now(), 'one\n')
})

test('one gone from the disk is written anew only when asked, and never over one that is there', async () => {
  rmSync(file)
  assert.deepEqual(await farSave(place(file), 'mine\n', 'one\n', false, false), { error: 'missing' })
  assert.deepEqual(await farSave(place(file), 'mine\n', null, false, false), { error: 'missing' })
  assert.ok('mtimeMs' in await farSave(place(file), 'mine\n', 'one\n', false, true))
  assert.equal(now(), 'mine\n')
  assert.equal((await farSave(place(file), 'again\n', 'one\n', false, true) as { error?: string }).error, 'changed')
  assert.equal(now(), 'mine\n')
})

test('a connection lost before the answer says that, not that it failed or was saved', async () => {
  answered = () => false
  assert.deepEqual(await farSave(place(file), 'two\n', 'one\n', false, false), { error: 'apart' })
  assert.equal(now(), 'two\n')
  reached = false
  assert.deepEqual(await farSave(place(file), 'three\n', 'two\n', false, false), { error: 'apart' })
  assert.deepEqual(await farSave(place(file), 'three\n', null, false, false), { error: 'apart' })
  assert.equal(now(), 'two\n')
})

test('nothing outside the folder is written, nor what changes how an agent runs', async (t) => {
  const outside = join(dir, 'other.txt')
  writeFileSync(outside, 'theirs\n')
  assert.deepEqual(await farSave(place(outside), 'mine\n', 'theirs\n', false, false), { error: 'failed' })
  assert.deepEqual(await fileCalls['files:write'](() => {}, outside, 'mine\n', 'theirs\n', false), { error: 'failed' })
  mkdirSync(join(root, '.claude'))
  const settings = join(root, '.claude', 'settings.json')
  writeFileSync(settings, '{}\n')
  assert.deepEqual(await farSave(place(settings), '{"a":1}\n', '{}\n', false, false), { error: 'failed' })
  assert.equal(readFileSync(settings, 'utf8'), '{}\n')
  mkdirSync(join(dir, 'elsewhere'), { recursive: true })
  writeFileSync(join(dir, 'elsewhere', 'b.txt'), 'theirs\n')
  // A folder can be linked to without rights of its own on Windows too.
  symlinkSync(join(dir, 'elsewhere'), join(root, 'link'), 'junction')
  assert.deepEqual(await farSave(place(join(root, 'link', 'b.txt')), 'mine\n', 'theirs\n', false, false), { error: 'failed' })
  assert.deepEqual(await farSave(place(join(root, 'link', 'c.txt')), 'mine\n', null, false, true), { error: 'failed' })
  assert.equal(readFileSync(join(dir, 'elsewhere', 'b.txt'), 'utf8'), 'theirs\n')
  assert.deepEqual(readdirSync(join(dir, 'elsewhere')), ['b.txt'])
  if (process.platform === 'win32') return t.diagnostic('A link to a file is made on other systems only')
  symlinkSync(outside, join(root, 'to-file'))
  assert.deepEqual(await farSave(place(join(root, 'to-file')), 'mine\n', 'theirs\n', false, false), { error: 'failed' })
  assert.equal(readFileSync(outside, 'utf8'), 'theirs\n')
})

test('a link to a file in the folder stays one, and the file keeps its rights', { skip: process.platform === 'win32' && 'files have no such rights on Windows' }, async () => {
  chmodSync(file, 0o755)
  symlinkSync(file, join(root, 'link.txt'))
  assert.ok('mtimeMs' in await farSave(place(join(root, 'link.txt')), 'two\n', 'one\n', false, false))
  assert.equal(now(), 'two\n')
  assert.equal(statSync(file).mode & 0o777, 0o755)
  assert.equal(realpathSync(join(root, 'link.txt')), file)
})

test('a file with another name keeps it', async () => {
  linkSync(file, join(root, 'b.txt'))
  assert.ok('mtimeMs' in await farSave(place(file), 'two\n', 'one\n', false, false))
  assert.equal(readFileSync(join(root, 'b.txt'), 'utf8'), 'two\n')
})

test('one that may not be written is not replaced', { skip: process.getuid?.() === 0 && 'root may write any' }, async () => {
  chmodSync(file, 0o444)
  assert.deepEqual(await farSave(place(file), 'two\n', 'one\n', false, false), { error: 'failed' })
  assert.equal(now(), 'one\n')
  chmodSync(file, 0o644)
  assert.deepEqual(readdirSync(root), ['a.txt'])
})

test('what is written while a busy file is waited for is not replaced', async () => {
  const said = await replaceFile(file, Buffer.from('mine\n'), Buffer.from('one\n'), () => {
    writeFileSync(file, 'theirs\n')
    return Promise.reject(Object.assign(new Error('busy'), { code: 'EBUSY' }))
  })
  assert.equal(said, 'changed')
  assert.equal(now(), 'theirs\n')
  assert.deepEqual(readdirSync(root), ['a.txt'])
})

test('a save stopped before the file is in place leaves it as it was', async () => {
  await assert.rejects(replaceFile(file, Buffer.from('mine\n'), Buffer.from('one\n'), () => Promise.reject(new Error('stopped'))))
  assert.equal(now(), 'one\n')
  assert.deepEqual(readdirSync(root), ['a.txt'])
})

test('once the app is gone, the worker ends when what it was asked is done', async () => {
  let ended = 0
  let finish = () => {}
  const serve = serveFolders({ slow: () => new Promise<void>((done) => (finish = done)) }, () => {}, () => void ended++)
  serve({ n: 1, call: 'slow', args: [] })
  serve({ ended: true })
  await new Promise((done) => setImmediate(done))
  assert.equal(ended, 0)
  finish()
  await new Promise((done) => setImmediate(done))
  assert.equal(ended, 1)
  serveFolders({}, () => {}, () => void ended++)({ ended: true })
  assert.equal(ended, 2)
})
