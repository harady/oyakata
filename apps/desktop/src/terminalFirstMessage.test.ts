// When a terminal taken up as it ran is ready to be asked to go on (src/renderer/src/terminalFirstMessage.ts):
// its agent may be at its prompt and print nothing more, so what its screen shows has to tell.

import assert from 'node:assert/strict'
import { mock, test } from 'node:test'
import { loadAsBuilt } from './mainImports.ts'

const page = { screen: [] as string[], drawn: null as string[] | null, sent: [] as string[], took: true, draft: [] as string[], notSent: [] as string[], sessions: [] as { id: string; view: string }[] }
Object.assign(globalThis, { page })
loadAsBuilt({
  './i18n': 'export const t = (text) => text',
  './firstMessages': 'export const firstMessageDone = () => {}, firstMessageWaiting = () => {}, firstMessageNotSent = (_id, text) => { page.notSent.push(text) }',
  './chatDraft': 'export const addToChatDraft = (_id, text) => { page.draft.push(text) }',
  './terminalState': `export const entries = new Map(), firstMessages = new Map(), lastInputAt = new Map(), outputAt = new Map(), mailHolds = new Map(), untrusted = new Set(), hostRestarting = new Set()
export const isHeld = () => false, inputWithin = () => false, sessionsSource = () => page.sessions`,
  './terminalScreen': 'export const replaying = () => false, screenLines = (_id, _count, options) => (options?.withoutDim ? page.screen : page.drawn ?? page.screen)',
  './hostSlow': 'export const hostSlow = () => false',
  './terminalSend': 'export const machineOf = () => null, sendMessage = (_id, text) => { page.sent.push(text); return Promise.resolve(page.took) }',
})
mock.timers.enable({ apis: ['setInterval', 'setTimeout', 'Date'], now: 1_000_000 })
const { hostRestartOver, sendWhenReady } = await import('./renderer/src/terminalFirstMessage.ts')
const { giveFirstBack, keepFirstMessage, setFirstTaker } = await import('./renderer/src/heldMessages.ts')
// @ts-expect-error stood in for above
const { entries, firstMessages, hostRestarting, outputAt } = await import('./terminalState')

const RULE = '─'.repeat(60)
const claude = (typed = '') => ['⏺ Done so far', RULE, `❯ ${typed}`, RULE, '  [model]']

/**
 * Taken up with this on its screen, printing nothing: how many times it was asked in two minutes
 * (it is given up after 90 seconds unless it waits for the person), and in two more with `then`.
 */
function askedWith(screen: string[], more: { vendor?: string; status?: string; drawn?: string[]; takenUp?: boolean; then?: string[] } = {}): number {
  page.screen = screen
  page.drawn = more.drawn ?? null
  page.sent = []
  entries.set('s', { vendor: more.vendor ?? 'claude', status: more.status ?? 'running', drawing: { opened: true, term: { write: () => {} } } })
  outputAt.set('s', Date.now())
  sendWhenReady('s', 'Please continue', undefined, undefined, () => true)
  firstMessages.get('s').takenUp = more.takenUp ?? true
  for (let i = 0; i < 400; i++) mock.timers.tick(300)
  if (more.then) {
    assert.equal(page.sent.length, 0)
    page.screen = more.then
    for (let i = 0; i < 400; i++) mock.timers.tick(300)
  }
  clearInterval(firstMessages.get('s')?.timer)
  firstMessages.delete('s')
  return page.sent.length
}

test('an agent at its empty input box is asked, once, though it prints nothing more', () => {
  assert.equal(askedWith(claude()), 1)
  assert.equal(askedWith(['• Done so far', '', '›'], { vendor: 'codex', drawn: ['• Done so far', '', '› Try something'] }), 1)
})

test('one started now is not: its screen may be from before', () => {
  assert.equal(askedWith(claude(), { takenUp: false }), 0)
})

test('one asking for permission, or anything else, is left alone', () => {
  assert.equal(askedWith([' Bash command', '   rm build', ' Do you want to proceed?', ' ❯ 1. Yes', '   2. No', ' Esc to cancel · Tab to amend']), 0)
  assert.equal(askedWith([' Which one?', ' ❯ 1. This', '   2. That', ' Enter to select · Esc to cancel']), 0)
  assert.equal(askedWith([' Do you want to proceed?', ' ❯ 1. Yes', '   2. No']), 0, 'with no hint under it')
  assert.equal(askedWith(claude(), { status: 'needs-approval' }), 0)
  assert.equal(askedWith(['› 1. Yes, proceed', '  2. No'], { vendor: 'codex' }), 0)
})

test('one at work is left alone, though its box shows', () => {
  assert.equal(askedWith(['✻ Working… (12s · esc to interrupt)', ...claude()], { status: 'working' }), 0)
})

test('one still starting is left alone', () => {
  assert.equal(askedWith(['PS C:\\work> claude --resume 1234']), 0)
  assert.equal(askedWith(['Loading…']), 0)
  assert.equal(askedWith([RULE]), 0)
})

test('one with words being written in its box is left alone', () => {
  assert.equal(askedWith(claude('and then the')), 0)
  assert.equal(askedWith(['› and then the'], { vendor: 'codex' }), 0)
})

test('one that waited for the person is asked once its box is empty, however long that takes', () => {
  assert.equal(askedWith(claude('and then the'), { then: claude() }), 1)
  assert.equal(askedWith([' Which one?', ' ❯ 1. This', '   2. That', ' Enter to select · Esc to cancel'], { then: claude() }), 1)
})

test('a first message whose picture the agent does not take in goes back into the chat box', async () => {
  page.screen = claude()
  page.drawn = null
  page.sessions = [{ id: 's', view: 'chat' }]
  for (const took of [true, false]) {
    page.took = took
    page.sent = []
    entries.set('s', { vendor: 'claude', status: 'running', drawing: { opened: true, term: { write: () => {} } } })
    outputAt.set('s', Date.now())
    sendWhenReady('s', 'What is this?', undefined, { vendor: 'claude', attachments: [{ path: '/tmp/shot.png', image: true }], source: 'composer' })
    firstMessages.get('s').lastOutputAt = Date.now()
    for (let i = 0; i < 20; i++) mock.timers.tick(300)
    await new Promise(setImmediate)
    assert.deepEqual(page.sent, ['What is this?'])
    assert.deepEqual(page.draft.splice(0), took ? [] : ['/tmp/shot.png\nWhat is this?'])
    assert.deepEqual(page.notSent.splice(0), took ? [] : ['What is this?'])
  }
  page.took = true
})

test('one whose session is put away before its agent is ready is given back once it is taken up again', () => {
  const given: unknown[] = []
  setFirstTaker((id, message, anew) => given.push([id, message.text, anew]))
  for (const stream of [false, true]) {
    page.screen = [' Do you trust the files in this folder?', ' ❯ 1. Yes, proceed', '   2. No, exit', ' Enter to confirm · Esc to cancel']
    page.sent = []
    const started = { vendor: 'claude', status: stream ? 'not-started' : 'running', stream, drawing: { opened: true, term: { write: () => {} } } }
    entries.set('s', started)
    outputAt.set('s', Date.now())
    sendWhenReady('s', 'First words', undefined, { vendor: 'claude', attachments: [], source: 'session-new' })
    mock.timers.tick(3000)
    entries.delete('s')
    // Asleep for longer than an agent has to get ready.
    for (let i = 0; i < 400; i++) mock.timers.tick(300)
    entries.set('s', { ...started, status: 'running' })
    giveFirstBack('s')
    giveFirstBack('s')
    mock.timers.tick(3000)
    assert.deepEqual(given.splice(0), [['s', 'First words', 'away']])
    assert.deepEqual(page.sent, [])
    keepFirstMessage('s', null)
    giveFirstBack('s')
    mock.timers.tick(3000)
    assert.deepEqual(given, [], 'and not twice')
  }
})

test('one whose session is not started again after the session host was restarted waits no more', () => {
  for (const stream of [false, true]) {
    for (const runs of [true, false]) {
      page.sent = []
      const done: boolean[] = []
      const said: string[] = []
      const e = { vendor: 'claude', status: 'not-started', stream, starting: false, drawing: { opened: true, term: { write: (text: string) => said.push(text) } } }
      entries.set('s', e)
      page.screen = claude()
      hostRestarting.add('s')
      sendWhenReady('s', 'First words', (sent) => done.push(sent), { vendor: 'claude', attachments: [], source: 'session-new' })
      // Started by hand meanwhile, its agent has drawn its prompt and prints nothing more; or it ended for good.
      e.status = runs ? 'running' : 'exited'
      outputAt.set('s', Date.now())
      for (let i = 0; i < 400; i++) mock.timers.tick(300)
      assert.deepEqual([page.sent, said], [[], []])
      hostRestartOver('s')
      mock.timers.tick(3000)
      assert.deepEqual(page.sent, runs ? ['First words'] : [])
      assert.equal(firstMessages.has('s'), false, 'it waits no more')
      if (!runs && !stream) assert.match(said.join(''), /could not send the first message/)
    }
  }
  entries.delete('s')
})

test('one waiting as the session host is restarted goes once to the agent started again, ready', () => {
  for (const stream of [false, true]) {
    page.sent = []
    const done: boolean[] = []
    const e = { vendor: 'claude', status: stream ? 'not-started' : 'running', stream, drawing: { opened: true, term: { write: () => {} } } }
    entries.set('s', e)
    page.screen = [' Do you trust the files in this folder?', ' ❯ 1. Yes, proceed', '   2. No, exit', ' Enter to confirm · Esc to cancel']
    sendWhenReady('s', 'First words', (sent) => done.push(sent), { vendor: 'claude', attachments: [], source: 'session-new' })
    mock.timers.tick(3000)
    // The host ends, slowly, with its agent; others start again before this one.
    hostRestarting.add('s')
    e.status = 'exited'
    page.screen = claude()
    for (let i = 0; i < 400; i++) mock.timers.tick(300)
    assert.deepEqual([page.sent, done], [[], []], 'not given up, nor sent to nobody')
    hostRestarting.delete('s')
    e.status = 'running'
    mock.timers.tick(3000)
    if (!stream) {
      assert.deepEqual(page.sent, [], 'nothing is drawn by the new one yet')
      firstMessages.get('s').lastOutputAt = Date.now()
      mock.timers.tick(3000)
    }
    assert.deepEqual(page.sent, ['First words'])
  }
  entries.delete('s')
})
