// The phone page's service worker (renderer/public/mobile-sw.js), run with a stand-in for a browser's.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { runInNewContext } from 'node:vm'
import { phoneNotesDone, phoneNoteStands } from '@oyakata/core'

interface Note { title: string; body: string; data: { session: string }; close: () => void }

function browser(options: { words?: string; unreadable?: boolean; inFront?: boolean; navigator?: Partial<Navigator> } = {}) {
  let shown: Note[] = []
  const handlers = new Map<string, (event: unknown) => void>()
  const self = {
    navigator: options.navigator ?? {},
    addEventListener: (name: string, handler: (event: unknown) => void) => handlers.set(name, handler),
    clients: { matchAll: async () => (options.inFront ? [{ visibilityState: 'visible', focused: true }] : []) },
    registration: {
      getNotifications: async () => [...shown],
      showNotification: async (title: string, o: { body: string; data: { session: string }; tag: string }) => {
        const note: Note = { title, body: o.body, data: o.data, close: () => (shown = shown.filter((n) => n !== note)) }
        shown = [...shown.filter((n) => n.data.session !== o.data.session), note]
      },
    },
  }
  const caches = {
    open: async () => {
      if (options.unreadable) throw new Error('no storage')
      return { match: async () => (options.words === undefined ? undefined : { json: async () => JSON.parse(options.words!) }) }
    },
  }
  runInNewContext(readFileSync(fileURLToPath(new URL('./renderer/public/mobile-sw.js', import.meta.url)), 'utf8'), { self, caches })
  const push = async (note: unknown) => {
    let work: Promise<unknown> = Promise.resolve()
    handlers.get('push')!({ data: { json: () => note }, waitUntil: (p: Promise<unknown>) => (work = p) })
    await work
  }
  return { push, shown: () => shown.map((n) => `${n.title} | ${n.body}`) }
}

test('the badge follows the total sent with each note, even in front, and ignores missing or invalid counts', async () => {
  const calls: (number | undefined | 'clear')[] = []
  const options = {
    inFront: false,
    navigator: {
      setAppBadge: async (n?: number) => { calls.push(n) },
      clearAppBadge: async () => { calls.push('clear') },
    },
  }
  const phone = browser(options)
  await phone.push({ session: 'a', badge: 4 })
  await phone.push({ item: 1, badge: 2 })
  await phone.push({ session: 'b' })
  for (const badge of [-1, 1.5, '0', null]) await phone.push({ badge })
  options.inFront = true
  await phone.push({ session: 'c', badge: 0 })
  assert.deepEqual(calls, [4, 2, 'clear'])
})

test('missing or denied badges do not stop notes', async () => {
  const denied = async () => { throw new Error('denied') }
  for (const navigator of [{}, { setAppBadge: denied, clearAppBadge: denied }]) {
    const phone = browser({ navigator })
    await phone.push({ session: 'a', title: 'Docs', badge: 1 })
    await phone.push({ session: 'b', title: 'Web', badge: 0 })
    assert.deepEqual(phone.shown(), ['Docs | ', 'Web | '])
  }
})

test('a note takes away those of sessions looked at or answered since', async () => {
  const phone = browser()
  await phone.push({ session: 'a', title: 'Docs', body: 'In docs' })
  await phone.push({ session: 'b', title: 'Web', body: 'In web' })
  await phone.push({ session: 'c', title: 'Api', body: 'In api', clear: ['a', 'gone'] })
  assert.deepEqual(phone.shown(), ['Web | In web', 'Api | In api'])
})

test('with the page in front nothing is shown, and what is done with still goes', async () => {
  const options = { inFront: false }
  const phone = browser(options)
  await phone.push({ session: 'a', title: 'Docs', body: 'In docs' })
  options.inFront = true
  await phone.push({ session: 'b', title: 'Web', body: 'In web', clear: ['a'] })
  assert.deepEqual(phone.shown(), [])
})

test("with the page in front, Apple's browsers still show the note: a push that shows none ends their subscription", async () => {
  const webkit = 'AppleWebKit/605.1.15 (KHTML, like Gecko)'
  const chromium = 'AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0'
  const agents: [string, boolean][] = [
    [`Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) ${webkit} Mobile/15E148`, true],
    [`Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) ${webkit} Version/18.0 Safari/605.1.15`, true],
    [`Mozilla/5.0 (Linux; Android 10; K) ${chromium} Mobile Safari/537.36`, false],
    [`Mozilla/5.0 (Windows NT 10.0; Win64; x64) ${chromium} Safari/537.36 Edg/140.0.0.0`, false],
  ]
  for (const [userAgent, shows] of agents) {
    const phone = browser({ inFront: true, navigator: { userAgent } })
    await phone.push({ session: 'a', title: 'Docs', body: 'In docs' })
    assert.deepEqual(phone.shown(), shows ? ['Docs | In docs'] : [], userAgent)
  }
})

test('a phone that hides what notes are about shows only that an agent waits', async () => {
  const note = { session: 'a', title: 'Secret plan - Claude needs you', body: 'In secret' }
  for (const options of [{ words: '{"body":"An agent is waiting for you."}' }, { unreadable: true }]) {
    const phone = browser(options)
    await phone.push(note)
    assert.equal(phone.shown().length, 1)
    assert.ok(phone.shown()[0]!.startsWith('Oyakata | ') && !/secret/i.test(phone.shown()[0]!))
  }
})

test('a note stands until someone looked at the session or answered it', () => {
  assert.equal(phoneNoteStands({ status: 'needs-approval', unread: true }), true)
  assert.equal(phoneNoteStands({ status: 'waiting', unread: true }), true)
  assert.equal(phoneNoteStands({ status: 'waiting', unread: false }), false)
  assert.equal(phoneNoteStands({ status: 'working', unread: true }), false)
  assert.equal(phoneNoteStands(undefined), false)
  const sessions = [
    { id: 'waits', status: 'waiting', unread: true },
    { id: 'seen', status: 'waiting', unread: false },
    { id: 'next', status: 'waiting', unread: false },
  ] as const
  assert.deepEqual(phoneNotesDone(['waits', 'seen', 'closed', 'next'], sessions, 'next'), ['seen', 'closed'])
})
