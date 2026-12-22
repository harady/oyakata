import assert from 'node:assert/strict'
import test from 'node:test'
import {
  createInitialState, DelegatedTurns, mobileSnapshot, parseState, phoneTurns, savedState, VENDORS,
  withAttentionMarks, yourTurnItems, type AppState, type Session, type SessionStatus, type TurnSource,
} from '@oyakata/core'
import { attentionMarks, notePrompt, noteState, noteStatus, seen, startAttention, withAttention } from './main/attention.ts'

const human: TurnSource[] = ['composer', 'terminal', 'phone', 'answer']
const automatic: TurnSource[] = ['mail', 'session-new', 'schedule', 'bot', 'restart', 'background']
const readBack = (state: AppState) => parseState(JSON.parse(JSON.stringify(savedState(state))))!

test('each input path across chat and terminal agents, live and after restart, on desktop and phone', () => {
  const cases: { session: Session; source: TurnSource; restored: boolean }[] = []
  const previous = new DelegatedTurns()
  for (const { id: vendor } of VENDORS) {
    for (const chat of [false, true]) {
      if (chat && !['claude', 'codex', 'grok', 'antigravity', 'opencode'].includes(vendor)) continue
      for (const source of [...human, ...automatic]) {
        for (const restored of [false, true]) {
          const id = [vendor, chat ? 'chat' : 'terminal', source, restored ? 'restored' : 'live'].join('_')
          const session: Session = { id, title: id, cwd: '/work', vendor, createdAt: 1 }
          if (chat) Object.assign(session, { chatOnly: true, view: 'chat' })
          cases.push({ session, source, restored })
          if (restored) previous.submitted(id, source)
        }
      }
    }
  }
  const state = readBack(withAttentionMarks({ ...createInitialState(), sessions: cases.map((c) => c.session) },
    { unread: [], lastActive: {}, personPending: previous.pendingIds() }))
  startAttention({ looking: () => false, notify: () => {}, sound: () => {}, changed: () => {}, language: () => 'en' })
  noteState(state)
  function check(status: SessionStatus, personal: boolean) {
    const saved = readBack(withAttention(state))
    const desktop = new Set(yourTurnItems(saved, () => status).map((item) => item.session.id))
    const phone = new Set(phoneTurns(mobileSnapshot(saved, () => status, 'en').sessions).map((s) => s.id))
    for (const { session: { id, vendor }, source } of cases) {
      const expected = vendor !== 'shell' && (status === 'needs-approval' || (personal && human.includes(source)))
      assert.equal(desktop.has(id), expected, 'desktop ' + status + ' ' + id)
      assert.equal(phone.has(id), expected, 'phone ' + status + ' ' + id)
    }
  }
  for (const { session: { id }, source, restored } of cases) {
    if (!restored) notePrompt(id, source)
    noteStatus(id, 'waiting', 'working')
    noteStatus(id, 'working', 'needs-approval')
  }
  check('needs-approval', false)
  for (const { session: { id } } of cases) {
    noteStatus(id, 'needs-approval', 'working')
    noteStatus(id, 'working', 'waiting')
  }
  assert.deepEqual(attentionMarks().personPending, [])
  check('waiting', true)
  seen(cases.map((c) => c.session.id))
  for (const { session: { id } } of cases) {
    notePrompt(id, 'background')
    noteStatus(id, 'waiting', 'working')
    noteStatus(id, 'working', 'quiet')
  }
  check('quiet', false)
})
