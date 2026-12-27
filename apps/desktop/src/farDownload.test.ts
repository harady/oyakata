// A file of another machine saved on this computer (src/main/farDownload.ts). The machine is a stand-in
// that reads a folder here, with the code the folder worker there runs.

import assert from 'node:assert/strict'
import { appendFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync, truncateSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, beforeEach, test } from 'node:test'
import type { Session } from '@oyakata/core'
import type { FarDownload } from './shared/api.ts'
import { loadAsBuilt } from './mainImports.ts'

loadAsBuilt()
const { actOnFarDownload, downloadFar, farDownloads, farDownloadsGoing, nameHere, startFarDownloads, stopFarDownloads } = await import('./main/farDownload.ts')
const { filePiece } = await import('./main/readFiles.ts')
const { setSessionFolders } = await import('./main/changes.ts')
const { FILE_PIECE_BYTES } = await import('./shared/farFolderJobs.ts')
type With = Parameters<typeof downloadFar>[2]
type Piece = Awaited<ReturnType<With['piece']>>

const root = mkdtempSync(join(tmpdir(), 'oyakata-download-'))
after(() => rmSync(root, { recursive: true, force: true }))
const there = join(root, 'there')
let here = ''
let n = 0
const folder = 'ssh://dev-box/home/me/app'
let session: Session | null
/** What the stand-in does before each piece it gives. */
let before: (at: number) => void | Promise<void>
let bent: (piece: Piece, at: number) => Piece
const page = { sent: [] as FarDownload[][], isDestroyed: () => false, send: (_channel: string, rows: unknown) => void page.sent.push(rows as FarDownload[]), once: () => undefined }

const use = (to: string | null): With => ({
  piece: async (place, at, word) => {
    await before(at)
    return bent(await filePiece(join(there, place.slice(folder.length + 1)), at, word), at)
  },
  sessions: () => (session ? [session] : []),
  folders: (s) => [s.cwd],
  current: () => true,
  choose: async () => to,
})
const start = (name: string, to = join(here, name)) => downloadFar(page, `${folder}/${name}`, use(to))
const ended = async (): Promise<FarDownload> => {
  while (farDownloads(page)[0]!.status === 'progressing') await new Promise((r) => setTimeout(r, 5))
  return farDownloads(page)[0]!
}
const big = Buffer.alloc(FILE_PIECE_BYTES * 5 + 1234, 'some bytes, and é ')

beforeEach(() => {
  for (const { id } of farDownloads(page)) actOnFarDownload(page, id, 'dismiss', () => {})
  page.sent.length = 0
  rmSync(there, { recursive: true, force: true })
  mkdirSync(join(there, 'sub'), { recursive: true })
  mkdirSync((here = join(root, `here-${++n}`)))
  setSessionFolders([there])
  session = { id: 's', vendor: 'claude', cwd: folder, title: 'There', createdAt: 1 }
  before = () => {}
  bent = (piece) => piece
  writeFileSync(join(there, 'big.bin'), big)
})

test('a file comes whole, whatever its size, and nothing else is left beside it', async () => {
  for (const size of [0, 1, FILE_PIECE_BYTES - 1, FILE_PIECE_BYTES, FILE_PIECE_BYTES + 1, big.length]) {
    writeFileSync(join(there, 'sub', 'a.bin'), big.subarray(0, size))
    assert.equal(await start('sub/a.bin', join(here, `${size}.bin`)), null)
    const row = await ended()
    assert.deepEqual([row.status, row.name, row.machine, row.received, row.total], ['completed', `${size}.bin`, 'dev-box', size, size])
    assert.ok(readFileSync(join(here, `${size}.bin`)).equals(big.subarray(0, size)))
  }
  assert.ok(readdirSync(here).every((name) => name.endsWith('.bin')))
  assert.ok(page.sent.length)
})

test('one is said to go on until it is whole, cancelled or cut off', async () => {
  for (const [how, status] of [['whole', 'completed'], ['cancelled', 'cancelled'], ['cut off', 'interrupted']] as const) {
    let go = () => {}
    before = (at) => at === 0 ? undefined : new Promise((done) => { go = done })
    assert.equal(farDownloadsGoing(), false)
    assert.equal(await start('big.bin', join(here, how)), null)
    assert.equal(farDownloadsGoing(), true, how)
    if (how === 'cancelled') actOnFarDownload(page, farDownloads(page)[0]!.id, 'cancel', () => {})
    if (how === 'cut off') bent = () => ({ error: 'apart' })
    before = () => {}
    go()
    assert.equal((await ended()).status, status, how)
    assert.equal(farDownloadsGoing(), false, how)
  }
})

test('what is replaced stays until the file is there whole', async () => {
  writeFileSync(join(here, 'big.bin'), 'the one before')
  before = (at) => {
    if (at >= FILE_PIECE_BYTES * 3) assert.equal(readFileSync(join(here, 'big.bin'), 'utf8'), 'the one before')
  }
  assert.equal(await start('big.bin'), null)
  assert.equal((await ended()).status, 'completed')
  assert.ok(readFileSync(join(here, 'big.bin')).equals(big))
})

test('one that gets the name meanwhile is left as it is', async () => {
  before = (at) => void (at === FILE_PIECE_BYTES && writeFileSync(join(here, 'big.bin'), 'another'))
  assert.equal(await start('big.bin'), null)
  assert.equal((await ended()).why, 'taken')
  assert.deepEqual([readdirSync(here), readFileSync(join(here, 'big.bin'), 'utf8')], [['big.bin'], 'another'])
})

test('whatever stops it, it says why, and nothing of it is left', async () => {
  const file = join(there, 'big.bin')
  const late = FILE_PIECE_BYTES * 4
  const cases: [FarDownload['why'], () => void][] = [
    ['apart', () => void (bent = (piece, at) => (at >= late ? { error: 'apart' } : piece))],
    ['changed', () => void (before = (at) => void (at === late && truncateSync(file, 10)))],
    ['changed', () => void (before = (at) => {
      if (at !== late) return
      writeFileSync(`${file}.new`, big)
      renameSync(file, `${file}.old`)
      renameSync(`${file}.new`, file)
    })],
    ['session', () => void (before = (at) => void (at === late && (session = { ...session!, archived: true })))],
    ['session', () => void (before = (at) => void (at === late && (session = { ...session!, cwd: 'ssh://dev-box/home/me/other' })))],
    ['unreadable', () => void (bent = (piece, at) => (at === late && 'data' in piece ? { ...piece, data: `${piece.data.slice(0, -4)}\n!!!` } : piece))],
    ['unreadable', () => void (bent = (piece, at) => (at === late && 'data' in piece ? { ...piece, data: `${piece.data}AAAA` } : piece))],
  ]
  for (const [why, breaks] of cases) {
    writeFileSync(file, big)
    session = { id: 's', vendor: 'claude', cwd: folder, title: 'There', createdAt: 1 }
    before = () => {}
    bent = (piece) => piece
    breaks()
    assert.equal(await start('big.bin'), null)
    const row = await ended()
    assert.deepEqual([row.status, row.why, readdirSync(here)], ['interrupted', why, []])
  }
})

test('a file written on to meanwhile comes as long as it was', async () => {
  before = (at) => void (at && appendFileSync(join(there, 'big.bin'), 'more'))
  assert.equal(await start('big.bin'), null)
  assert.equal((await ended()).status, 'completed')
  assert.ok(readFileSync(join(here, 'big.bin')).equals(big))
})

test('only a file inside a session’s folder is read', async (t) => {
  writeFileSync(join(root, 'outside.txt'), 'x')
  assert.equal(await start('sub'), 'unreadable')
  assert.equal(await start('none.txt'), 'unreadable')
  assert.equal(await downloadFar(page, `${folder}/../outside.txt`, use(join(here, 'x'))), 'unreadable')
  assert.equal(await downloadFar(page, 'ssh://dev-box/home/me/other/a.txt', use(join(here, 'x'))), 'session')
  assert.equal(await downloadFar(page, join(there, 'big.bin'), use(join(here, 'x'))), 'unreadable')
  session = { ...session!, archived: true }
  assert.equal(await start('big.bin'), 'session')
  session = { id: 's', vendor: 'claude', cwd: folder, title: 'There', createdAt: 1 }
  try {
    symlinkSync(join(root, 'outside.txt'), join(there, 'link.txt'))
  } catch {
    return t.diagnostic('no link can be made here')
  }
  assert.equal(await start('link.txt'), 'outside')
  assert.deepEqual(readdirSync(here), [])
})

test('three at once from one machine; one cancelled, or stopped as the app quits, leaves nothing', async () => {
  let go = (): void => {}
  const held = new Promise<void>((done) => (go = done))
  before = (at) => (at ? held : undefined)
  for (const name of ['1', '2', '3']) assert.equal(await start('big.bin', join(here, name)), null)
  assert.equal(await start('big.bin', join(here, '4')), 'busy')
  const [last] = farDownloads(page)
  assert.equal(actOnFarDownload(page, last!.id, 'dismiss', () => {}), false)
  assert.equal(actOnFarDownload(page, last!.id, 'cancel', () => {}), true)
  assert.equal((await ended()).status, 'cancelled')
  await stopFarDownloads()
  assert.deepEqual([farDownloads(page).map((row) => row.status), readdirSync(here), stopFarDownloads()], [['cancelled', 'cancelled', 'cancelled'], [], null])
  go()
})

test('nothing chosen starts nothing; a finished one can be shown in its folder', async () => {
  assert.equal(await downloadFar(page, `${folder}/big.bin`, use(null)), null)
  assert.deepEqual(farDownloads(page), [])
  await start('big.bin')
  const { id, path } = await ended()
  const shown: string[] = []
  assert.deepEqual([actOnFarDownload(page, id, 'reveal', (at) => shown.push(at)), actOnFarDownload(page, id, 'open', () => {}), shown], [true, false, [path]])
})

test('what an app that ended at once has left is removed at the next start, and nothing else', async () => {
  const note = join(here, 'note.json')
  const part = join(here, 'oyakata-00000000-0000-4000-8000-000000000001.part')
  const own = join(here, 'own.part')
  for (const path of [part, own]) writeFileSync(path, 'x')
  writeFileSync(note, JSON.stringify([part, own, 7]))
  startFarDownloads(note)
  while (readdirSync(here).length > 1) await new Promise((r) => setTimeout(r, 5))
  assert.deepEqual(readdirSync(here), ['own.part'])
  let seen: unknown
  before = (at) => void (at && (seen ??= JSON.parse(readFileSync(note, 'utf8'))))
  await start('big.bin')
  await ended()
  assert.match(String(seen), /oyakata-[0-9a-f-]{36}\.part$/)
  assert.deepEqual(readdirSync(here).sort(), ['big.bin', 'own.part'])
})

test('one left on a drive that is not connected is removed at a start after it is back', async () => {
  const note = join(root, 'left.json')
  const drive = join(root, 'drive')
  const part = join(drive, 'oyakata-00000000-0000-4000-8000-000000000001.part')
  writeFileSync(note, JSON.stringify([part]))
  startFarDownloads(note)
  // Written again once it was looked for: still named.
  await new Promise((r) => setTimeout(r, 100))
  assert.deepEqual(JSON.parse(readFileSync(note, 'utf8')), [part])
  mkdirSync(drive)
  writeFileSync(part, 'x')
  startFarDownloads(note)
  while (readdirSync(drive).length) await new Promise((r) => setTimeout(r, 5))
})

test('the name offered is one any system takes', () => {
  assert.deepEqual(['ssh://b/home/a b.pdf', '/x/a:b?.txt', '/x/con.txt', '/x/end. ', '/x/...', '/x/設計.pdf'].map(nameHere), ['a b.pdf', 'a_b_.txt', 'download-con.txt', 'end', 'download', '設計.pdf'])
  assert.equal(nameHere(`/x/${'設'.repeat(200)}.tar.pdf`), `${'設'.repeat(78)}.pdf`)
  assert.equal(nameHere(`/x/a.${'b'.repeat(300)}`), `a.${'b'.repeat(238)}`)
})
