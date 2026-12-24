import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { notePersonKeys, notePersonStopped, notePersonWrote, personStopped, startPersonStopped } from './main/personStopped.ts'

const folder = mkdtempSync(join(tmpdir(), 'oyakata-stopped-'))
after(() => rmSync(folder, { recursive: true, force: true }))
/** The app opened again: a module of its own, with nothing in its memory. */
const openedAgain = async () => (await import(`./main/personStopped.ts?opened=${Math.random()}`)) as typeof import('./main/personStopped.ts')

test('a stop the person made holds until they next write to the agent', () => {
  notePersonStopped('chat')
  assert.equal(personStopped('chat'), true)
  notePersonWrote('chat')
  assert.equal(personStopped('chat'), false)
  // In a terminal: Esc alone or Ctrl+C stops; arrow keys and typing do not end it, Enter does.
  notePersonKeys('term', '\x1b')
  assert.equal(personStopped('term'), true)
  notePersonKeys('term', '\x1b[A')
  notePersonKeys('term', 'fix it')
  assert.equal(personStopped('term'), true)
  notePersonKeys('term', '\r')
  assert.equal(personStopped('term'), false)
  notePersonKeys('term', '\x03')
  assert.equal(personStopped('term'), true)
})

test('a stop the person made holds after the app was closed too', async () => {
  const file = join(folder, 'stopped-sessions.json')
  startPersonStopped(file, null)
  for (const id of ['chat', 'removed', 'written-to']) notePersonStopped(id)
  notePersonWrote('written-to')
  await new Promise((done) => setTimeout(done, 400))
  const next = await openedAgain()
  next.startPersonStopped(file, new Set(['chat', 'written-to']))
  assert.deepEqual(['chat', 'removed', 'written-to'].map(next.personStopped), [true, false, false])
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), ['chat'])
  next.notePersonWrote('chat')
  await new Promise((done) => setTimeout(done, 400))
  assert.equal(readFileSync(file, 'utf8'), '[]')
  // A damaged file stops nothing.
  writeFileSync(file, '{"chat"')
  const last = await openedAgain()
  last.startPersonStopped(file, null)
  assert.equal(last.personStopped('chat'), false)
})
