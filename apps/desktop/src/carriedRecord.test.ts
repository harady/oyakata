// A conversation carried to this machine in a file is read from it until Claude Code has a record of its own, then from that.
import { strict as assert } from 'node:assert'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { loadAsBuilt } from './mainImports.ts'

const base = mkdtempSync(join(tmpdir(), 'oyakata-carried-'))
process.env.CLAUDE_CONFIG_DIR = join(base, 'claude')
after(() => rmSync(base, { recursive: true, force: true }))
loadAsBuilt()
const { claudeWrote, newReading, readConversation, readNew, setCarriedRecords } = await import('./main/chatRead.ts')

const ID = '0a0b0c0d-1111-4111-8111-000000000001'
const folder = '/work/app'
const line = (text: string, n: number) => `${JSON.stringify({ type: 'user', uuid: `0a0b0c0d-0000-4000-8000-00000000000${n}`, timestamp: '2026-01-01T00:00:00.000Z', message: { role: 'user', content: text } })}\n`
const said = (entries: { kind: string; text?: string }[]) => entries.filter((e) => e.kind === 'user').map((e) => e.text)

test('the carried file is read, then the record itself from its start', () => {
  const carried = join(base, 'conversation.jsonl')
  writeFileSync(carried, line('before', 1))
  const reading = newReading('claude', ID, 0, folder)
  assert.deepEqual(readNew(reading).entries, [])
  setCarriedRecords({ [ID]: carried })
  reading.lookedAt = 0
  assert.deepEqual(said(readNew(reading).entries as never), ['before'])
  assert.equal(claudeWrote(ID), false)
  assert.deepEqual(readNew(reading), { entries: [], reset: false })

  const own = join(base, 'claude', 'projects', '-work-app')
  mkdirSync(own, { recursive: true })
  writeFileSync(join(own, `${ID}.jsonl`), line('before', 1) + line('after', 2))
  const next = readNew(reading)
  assert.equal(next.reset, true)
  assert.deepEqual(said(next.entries as never), ['before', 'after'])
  assert.equal(claudeWrote(ID), true)
  assert.deepEqual(said(readConversation('claude', ID).entries as never), ['before', 'after'])
  assert.equal(readNew(reading).reset, false)
})

test('a record that starts at a compaction shows what was said before it from the carried file', () => {
  const id = '0a0b0c0d-1111-4111-8111-000000000002'
  const boundary = `${JSON.stringify({ parentUuid: null, type: 'system', subtype: 'compact_boundary', content: 'Conversation compacted', uuid: '0a0b0c0d-0000-4000-8000-000000000009' })}\n`
  const carried = join(base, 'compacted.jsonl')
  writeFileSync(carried, line('long ago', 1) + boundary + line('since', 3))
  setCarriedRecords({ [id]: carried })
  const own = join(base, 'claude', 'projects', '-work-app', `${id}.jsonl`)
  writeFileSync(own, `${JSON.stringify({ type: 'mode' })}\n${boundary}${line('since', 3)}${line('said there', 4)}`)
  assert.deepEqual(said(readConversation('claude', id).entries as never), ['long ago', 'since', 'said there'])
  const reading = newReading('claude', id, 0, folder)
  assert.deepEqual(said(readNew(reading).entries as never), ['long ago', 'since', 'said there'])
  writeFileSync(own, line('and more', 5), { flag: 'a' })
  assert.deepEqual(said(readNew(reading).entries as never), ['and more'])
  // Without the file it is read as Claude Code wrote it.
  rmSync(carried)
  assert.deepEqual(said(readConversation('claude', id).entries as never), ['since', 'said there', 'and more'])
})
