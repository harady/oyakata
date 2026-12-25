// Messages sent while a session's agent on another machine is not there yet (src/renderer/src/heldUntilConnected.ts).

import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { SessionStatus } from '@oyakata/core'

const kept = new Map<string, string>()
const localStorage = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) }
Object.assign(globalThis, { localStorage, window: Object.assign(new EventTarget(), { localStorage }) })
const { setChatTerminal } = await import('./renderer/src/chatTerminal.ts')
const { draftText, saveDraftText } = await import('./renderer/src/chatDraft.ts')
const { changeHeld, dropHeld, heldOf, holdMessage, noteQueueState, queuePause, releaseHeld } = await import('./renderer/src/heldMessages.ts')
const { holdUntilConnected, noteConnecting } = await import('./renderer/src/heldUntilConnected.ts')

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms))
const texts = (id: string) => heldOf(id).map((m) => m.text)

/** A session being connected to; what its agent is given once `there` is told. */
function connecting(id: string, status: SessionStatus = 'waiting') {
  const given: string[] = []
  let there = false
  setChatTerminal({ statusOf: () => status, sendMessage: async (_id: string, text: string) => there && !!given.push(text) } as never)
  let tell = (_ok: boolean): void => {}
  noteConnecting(id, new Promise((done) => {
    tell = (ok) => {
      there = ok
      done({ ok })
    }
  }))
  return { given, tell: (ok: boolean) => (tell(ok), wait(5)) }
}

test('what is sent meanwhile goes once its agent is there, once each and in order', async () => {
  const s = connecting('a')
  assert.ok(holdUntilConnected('a', 'one', 'claude') && holdUntilConnected('a', 'two', 'claude'))
  // Its status is known as its machine is connected to, before its agent takes anything.
  releaseHeld('a', 'waiting')
  await wait(5)
  assert.deepEqual([texts('a'), s.given, queuePause('a')], [['one', 'two'], [], null])
  await s.tell(true)
  assert.deepEqual([texts('a'), s.given], [[], ['one', 'two']])
  assert.equal(holdUntilConnected('a', 'three', 'claude'), false)
})

test('of an agent found at work, it waits for the turn to end', async () => {
  const s = connecting('b', 'working')
  holdUntilConnected('b', 'after', 'claude')
  await s.tell(true)
  assert.deepEqual([texts('b'), s.given], [['after'], []])
  releaseHeld('b', 'waiting')
  await wait(5)
  assert.deepEqual(s.given, ['after'])
})

test('not there in time, or not started, it is back in the box as it is by then, and goes no more', async () => {
  const late = connecting('c')
  holdUntilConnected('c', 'one', 'claude', 20)
  holdUntilConnected('c', 'two', 'claude', 20)
  holdUntilConnected('c', 'three', 'claude', 20)
  changeHeld('c', { kind: 'edit', id: heldOf('c')[0]!.id, text: 'one, changed' })
  dropHeld('c', heldOf('c')[1]!.id)
  saveDraftText('c', 'being written')
  await wait(50)
  assert.deepEqual([texts('c'), draftText('c')], [[], 'one, changed\n\nthree\n\nbeing written'])
  await late.tell(true)
  assert.deepEqual(late.given, [])
  const failed = connecting('d')
  holdUntilConnected('d', 'one', 'claude')
  await failed.tell(false)
  assert.deepEqual([texts('d'), draftText('d'), failed.given], [[], 'one', []])
})

test('a later one is given back with those before it, never sent without them', async () => {
  const s = connecting('f')
  holdUntilConnected('f', 'one', 'claude', 60)
  await wait(40)
  holdUntilConnected('f', 'two', 'claude', 60)
  await wait(40)
  assert.deepEqual([texts('f'), draftText('f')], [[], 'one\n\ntwo'])
  holdUntilConnected('f', 'three', 'claude', 60)
  await s.tell(true)
  assert.deepEqual([s.given, draftText('f')], [['three'], 'one\n\ntwo'])
})

test('behind messages that wait for the person it is not kept', () => {
  connecting('e')
  holdMessage('e', 'from before', 'claude')
  noteQueueState('e', 'failed')
  assert.equal(holdUntilConnected('e', 'one', 'claude'), false)
  assert.deepEqual(texts('e'), ['from before'])
})
