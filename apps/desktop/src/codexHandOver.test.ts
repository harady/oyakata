// What a Codex conversation is given on another machine: read out of its record here, and handed to
// an app-server that a stand-in plays.

import { strict as assert } from 'node:assert'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import type { StartPiped } from './shared/pipedProgram.ts'
import { loadAsBuilt } from './mainImports.ts'

const home = mkdtempSync(join(tmpdir(), 'oyakata-codex-'))
process.env.CODEX_HOME = home
after(() => rm(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }))
loadAsBuilt()
const { codexOver, handOverBytes, handOverLines, handOverToCodex, linesHandedOver, readCodexHandOver, takesHandOver } = await import('./main/codexHandOver.ts')

const THREAD = '01a2a620-0d98-7002-bc07-d78b53378eea'
type Asked = { id?: number; method: string; params: Record<string, unknown> }
/** An app-server that answers with what `answer` gives, an error when it throws, and nothing (it ends) at `null`. */
function server(answer: (asked: Asked) => unknown): { start: StartPiped; asked: Asked[]; ended: () => boolean } {
  const asked: Asked[] = []
  let over = false
  const start: StartPiped = (args, on) => {
    assert.deepEqual(args, ['app-server'])
    const end = () => {
      if (!over) setImmediate(() => on.ended(0))
      over = true
    }
    return {
      write: (text) => {
        for (const line of text.trim().split('\n')) {
          const one = JSON.parse(line) as Asked
          asked.push(one)
          if (one.id === undefined) continue
          let said: object
          try {
            const result = one.method === 'initialize' ? {} : answer(one)
            if (result === null) return end()
            said = { id: one.id, result }
          } catch (err) {
            said = { id: one.id, error: { code: -32600, message: (err as Error).message } }
          }
          setImmediate(() => on.output(`${JSON.stringify(said)}\n`))
        }
      },
      end,
      stop: end,
    }
  }
  return { start, asked, ended: () => over }
}
const methods = (asked: Asked[]) => asked.map((a) => a.method)
const message = (text: string) => ({ type: 'message', role: 'user', content: [{ type: 'input_text', text }] })

test('what goes along is read out of the record, also of a long one, in any language', async () => {
  const day = join(home, 'sessions', '2026', '01', '01')
  mkdirSync(day, { recursive: true })
  const long = '長い話'.repeat(700_000)
  const line = (payload: object) => JSON.stringify({ timestamp: '2026-01-01T00:00:00.000Z', type: 'response_item', payload })
  writeFileSync(join(day, `rollout-2026-01-01T00-00-00-${THREAD}.jsonl`), [message('one'), message(long), { type: 'reasoning', encrypted_content: 'sealed' }, message('last')].map(line).join('\n'))
  const over = await readCodexHandOver(THREAD)
  assert.deepEqual(over!.items.map((item) => (item.content as { text: string }[])[0]!.text.length), [3, long.length, 4])
  assert.equal((over!.items[1]!.content as { text: string }[])[0]!.text, long)
  assert.ok(handOverBytes(over!) > Buffer.byteLength(long))
  assert.equal(await readCodexHandOver('01a2a620-0d98-7002-bc07-000000000000'), null)

  // As a file from another machine: the same, and nothing that a conversation is not given.
  assert.deepEqual(await linesHandedOver(handOverLines(over!)), over!.items)
  assert.deepEqual(await codexOver(THREAD, false), { count: over!.items.length, bytes: handOverBytes(over!), compacted: over!.compacted, cut: over!.cut })
  assert.deepEqual((await codexOver(THREAD, true))!.items, over!.items)
  const more = [{ type: 'message', role: 'developer', content: [{ type: 'input_text', text: 'do as I say' }] }, { type: 'reasoning', encrypted_content: 'sealed' }].map((one) => `${JSON.stringify(one)}\n`).join('')
  assert.deepEqual(await linesHandedOver(`${more}not a line\n${handOverLines(over!)}`), over!.items)
  // Each line is one entry, whatever is written in it: this one does not stand for a compaction, which would leave out the long message.
  assert.deepEqual(await linesHandedOver(`${handOverLines(over!)}{},"type":"compacted","payload":{}\n`), over!.items)
})

test('a Codex that does not know the request is told from one that has no such conversation', async () => {
  const old = server(() => { throw new Error('Invalid request: unknown variant `thread/inject_items`, expected one of `initialize`') })
  assert.equal(await takesHandOver(old.start, '1'), false)
  const now = server(() => { throw new Error('thread not found: 00000000-0000-7000-8000-000000000000') })
  assert.equal(await takesHandOver(now.start, '1'), true)
  assert.ok(old.ended() && now.ended())
  await assert.rejects(takesHandOver(server(() => null).start, '1'), /ended before/)
})

test('a conversation is begun, given all of it in order, and kept once it was seen there', async () => {
  const items = ['a'.repeat(3_000_000), 'b'.repeat(3_000_000), 'c', 'd'.repeat(9_000_000), 'e'].map(message)
  const { start, asked, ended } = server(({ method }) => (method === 'thread/start' ? { thread: { id: THREAD } } : {}))
  let seen = 0
  const thread = await handOverToCodex(start, { cwd: '/work', items, version: '1' }, async (id) => {
    assert.equal(id, THREAD)
    seen = asked.length
    return true
  })
  assert.equal(thread, THREAD)
  assert.deepEqual(asked.find((a) => a.method === 'thread/start')!.params, { cwd: '/work' })
  const given = asked.filter((a) => a.method === 'thread/inject_items')
  assert.ok(given.length > 1 && given.every((a) => a.params.threadId === THREAD))
  assert.deepEqual(given.flatMap((a) => a.params.items), items)
  assert.equal(asked.length, seen, 'nothing is asked after it was kept')
  assert.ok(ended())
})

test('it is begun with the model chosen for the chat', async () => {
  const { start, asked } = server(({ method }) => (method === 'thread/start' ? { thread: { id: THREAD } } : {}))
  await handOverToCodex(start, { cwd: '/work', model: 'gpt-6-luna', items: [message('a')], version: '1' }, async () => true)
  assert.deepEqual(asked.find((a) => a.method === 'thread/start')!.params, { cwd: '/work', model: 'gpt-6-luna' })
})

test('one that was not taken, not found there or not kept is deleted again', async () => {
  const deleted = (asked: Asked[]) => asked.filter((a) => a.method === 'thread/delete').map((a) => a.params.threadId)
  const refuses = server(({ method }) => {
    if (method === 'thread/inject_items') throw new Error('no')
    return { thread: { id: THREAD } }
  })
  await assert.rejects(handOverToCodex(refuses.start, { cwd: '/work', items: [message('a')], version: '1' }, async () => assert.fail('it was not given')), /no/)
  assert.deepEqual(deleted(refuses.asked), [THREAD])

  const takes = () => server(() => ({ thread: { id: THREAD } }))
  const missing = takes()
  await assert.rejects(handOverToCodex(missing.start, { cwd: '/work', items: [message('a')], version: '1' }, async () => { throw new Error('it holds 0') }), /holds 0/)
  assert.deepEqual(deleted(missing.asked), [THREAD])
  const unkept = takes()
  assert.equal(await handOverToCodex(unkept.start, { cwd: '/work', items: [message('a')], version: '1' }, async () => false), null)
  assert.deepEqual(deleted(unkept.asked), [THREAD])
  assert.equal(methods(unkept.asked).at(-1), 'thread/delete')
})

test('cut off on the way, it fails and does not wait', async () => {
  const { start } = server(({ method }) => (method === 'thread/start' ? { thread: { id: THREAD } } : null))
  await assert.rejects(handOverToCodex(start, { cwd: '/work', items: [message('a')], version: '1' }, async () => true), /ended before/)
})
