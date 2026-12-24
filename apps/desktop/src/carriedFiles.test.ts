// The files of conversations that came back stay while a session here names them, and 30 days more.

import { strict as assert } from 'node:assert'
import { mkdirSync, mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { loadAsBuilt } from './mainImports.ts'

const root = mkdtempSync(join(tmpdir(), 'oyakata-carried-'))
after(() => rmSync(root, { recursive: true, force: true }))
loadAsBuilt()
const { dropCarriedFolder, makeCarriedFolder, nameCarriedFiles, startCarriedFiles, sweepCarriedFiles } = await import('./main/carriedFiles.ts')

const id = (n: number) => `0a0b0c0d-1111-4111-8111-00000000000${n}`

test('a chat saved without the file it came back in is told of it again, when the conversation fits', () => {
  const folder = mkdtempSync(join(tmpdir(), 'oyakata-carried-'))
  after(() => rmSync(folder, { recursive: true, force: true }))
  const line = (of: string, text = 'Hello') => `${JSON.stringify({ type: 'user', message: { content: text }, sessionId: of })}\n`
  const write = (n: number, text: string | null) => {
    mkdirSync(join(folder, id(n)))
    if (text !== null) writeFileSync(join(folder, id(n), 'conversation.jsonl'), text)
  }
  write(1, line(id(9)))
  // The one it was in there only at the end, after a long one from before.
  write(2, line(id(7), 'x'.repeat(600_000)) + line(id(9)))
  write(3, line(id(7), JSON.stringify({ sessionId: id(9) })))
  write(4, null)
  write(5, '')
  const chat = { id: 'a', vendor: 'claude', chatOnly: true, cwd: root, vendorSessionId: id(1), earlierVendorSessionIds: [id(8), id(9)] }
  const others = [
    // Another conversation's file, though this one is spoken of in it; no file; an empty one; no folder.
    ...[3, 4, 5, 6].map((n) => ({ ...chat, vendorSessionId: id(n) })),
    { ...chat, earlierVendorSessionIds: undefined },
    { ...chat, cwd: 'ssh://dev-box/app' },
    { ...chat, carried: join(folder, id(2), 'conversation.jsonl') },
    // The file it is said to be in is not there, and neither is its folder here, or it is another's.
    { ...chat, carried: `/home/before/carried/${id(6)}/conversation.jsonl` },
    { ...chat, carried: `/home/before/carried/${id(3)}/conversation.jsonl` },
    { ...chat, chatOnly: undefined },
    null,
  ]
  const second = { ...chat, vendorSessionId: id(2) }
  const read = { version: 2, sessions: [chat, second, ...others] }
  const told = (s: typeof chat) => ({ ...s, carried: join(folder, s.vendorSessionId, 'conversation.jsonl') })
  assert.deepEqual(nameCarriedFiles(read, folder), { version: 2, sessions: [told(chat), told(second), ...others] })
  // Nothing to tell: the state as it was read.
  const none = { version: 2, sessions: others }
  assert.equal(nameCarriedFiles(none, folder), none)
  assert.equal(nameCarriedFiles(read, join(folder, 'not there')), read)
  assert.equal(nameCarriedFiles(null, folder), null)
})

test("a chat finds the file it came back in where the app's data is now", () => {
  const folder = mkdtempSync(join(tmpdir(), 'oyakata-carried-'))
  after(() => rmSync(folder, { recursive: true, force: true }))
  mkdirSync(join(folder, id(1)))
  const here = join(folder, id(1), 'conversation.jsonl')
  writeFileSync(here, `${JSON.stringify({ type: 'user', sessionId: id(1) })}\n`)
  const chat = { id: 'a', vendor: 'claude', chatOnly: true, cwd: root, vendorSessionId: id(1) }
  // A copy of the conversation, not begun yet, names the same file.
  const copy = { id: 'b', vendor: 'claude', chatOnly: true, cwd: root, forkOf: id(1) }
  for (const before of [`C:\\Users\\before\\carried\\${id(1)}\\conversation.jsonl`, `/home/before/carried/${id(1)}/conversation.jsonl`]) {
    const read = { sessions: [chat, copy].map((s) => ({ ...s, carried: before })) }
    assert.deepEqual(nameCarriedFiles(read, folder), { sessions: [chat, copy].map((s) => ({ ...s, carried: here })) })
  }
  // One on another machine is in a file there.
  const there = { sessions: [{ ...chat, cwd: 'ssh://dev-box/app', carried: `/home/before/carried/${id(1)}/conversation.jsonl` }] }
  assert.equal(nameCarriedFiles(there, folder), there)
})

test('those no session has named for 30 days go, and nothing else', async () => {
  const DAY = 24 * 60 * 60_000
  const start = Date.now()
  startCarriedFiles(root)
  for (const name of [id(1), id(2), id(3), 'other']) {
    mkdirSync(join(root, name))
    writeFileSync(join(root, name, 'conversation.jsonl'), '{}\n')
    const old = (start - (name === id(3) ? 29 : 40) * DAY) / 1000
    utimesSync(join(root, name), old, old)
  }
  await makeCarriedFolder(id(4))
  const naming = [
    { cwd: root, carried: join(root, id(1), 'conversation.jsonl') },
    // The file of a session on another machine is there, whatever it is called.
    { cwd: 'ssh://dev-box/app', carried: `/home/me/${id(2)}/conversation.jsonl` },
    { cwd: root },
  ]
  await sweepCarriedFiles(naming, start)
  assert.deepEqual(readdirSync(root).sort(), [id(1), id(3), id(4), 'other'])
  // Its session is removed: 30 days from when it was last there.
  await sweepCarriedFiles([], start + 29 * DAY)
  assert.deepEqual(readdirSync(root).sort(), [id(1), id(4), 'other'])
  await sweepCarriedFiles([], start + 31 * DAY)
  assert.deepEqual(readdirSync(root).sort(), [id(4), 'other'])
  await dropCarriedFolder(id(4))
  assert.deepEqual(readdirSync(root).sort(), ['other'])
})
