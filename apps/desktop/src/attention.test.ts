import assert from 'node:assert/strict'
import test from 'node:test'
import { attentionMarks, delegated, goalChanged, notePrompt, noteState, noteStatus, seen, startAttention, turnEndedAt } from './main/attention.ts'

test('completion and approval requests use their chosen delivery and keep unread marks', () => {
  const systemNotifications: string[] = []
  let sounds = 0
  startAttention({
    looking: (id) => id === 'visible',
    notify: (note) => systemNotifications.push(note.sessionId),
    sound: () => sounds++,
    changed: () => {},
    language: () => 'en',
  })
  const sessions = ['finished', 'request', 'visible', 'next-request', 'default-request'].map((id) => ({
    id,
    title: id,
    vendor: 'claude',
    cwd: '/fixture',
  }))

  noteState({ sessions, settings: { notifyFinished: 'sound', notifyNeedsYou: false } })
  notePrompt('finished', 'composer')
  noteStatus('finished', 'working', 'waiting')
  noteStatus('request', 'working', 'needs-approval')
  noteStatus('visible', 'working', 'waiting')
  assert.equal(sounds, 1)
  assert.deepEqual(systemNotifications, [])
  assert.deepEqual(attentionMarks().unread, ['finished', 'request'])

  noteState({ sessions, settings: { notifyFinished: false, notifyNeedsYou: 'sound' } })
  noteStatus('next-request', 'working', 'needs-approval')
  assert.equal(sounds, 2)
  assert.deepEqual(systemNotifications, [])

  noteState({ sessions })
  noteStatus('default-request', 'working', 'needs-approval')
  assert.equal(sounds, 2)
  assert.deepEqual(systemNotifications, ['default-request'])
  assert.deepEqual(attentionMarks().unread, ['finished', 'request', 'next-request', 'default-request'])
})

test('a background command that ends tells the person only of what a person asked for', () => {
  const notes: string[] = []
  startAttention({ looking: () => false, notify: (note) => notes.push(note.sessionId), sound: () => {}, changed: () => {}, language: () => 'en' })
  noteState({ sessions: ['for-agent', 'for-person'].map((id) => ({ id, title: id, vendor: 'claude', cwd: '/fixture' })) })
  /** A turn that leaves a command running, whose end starts another turn by itself. */
  const turnWithCommand = (id: string) => {
    noteStatus(id, 'waiting', 'working')
    noteStatus(id, 'working', 'waiting')
    noteStatus(id, 'waiting', 'working')
    noteStatus(id, 'working', 'waiting')
  }
  delegated.asked('for-agent')
  turnWithCommand('for-agent')
  delegated.asked('for-person')
  notePrompt('for-person', 'composer')
  turnWithCommand('for-person')
  assert.deepEqual(notes, ['for-person'])
  const marks = attentionMarks()
  assert.deepEqual(marks.forAgent, ['for-agent'])
  assert.deepEqual(marks.askedByAgent, ['for-agent'])
  assert.ok(marks.unread.includes('for-agent') && marks.unread.includes('for-person'))
})

/** Whether the end of a session's next turn is the person's to hear of, an agent having asked for the one before. */
function nextTurnIsThePersons(id: string, act: () => void): boolean {
  delegated.asked(id)
  noteStatus(id, 'working', 'waiting')
  act()
  return attentionMarks().personPending!.includes(id)
}

test('a goal a person sets, rewords or resumes in a Codex chat puts it to work for them', () => {
  assert.equal(nextTurnIsThePersons('goal', () => goalChanged('goal', { kind: 'set', objective: 'Ship' })), true)
  assert.equal(nextTurnIsThePersons('goal', () => goalChanged('goal', { kind: 'edit', objective: 'Ship it' })), true)
  assert.equal(nextTurnIsThePersons('goal', () => goalChanged('goal', { kind: 'resume' })), true)
  assert.equal(nextTurnIsThePersons('goal', () => goalChanged('goal', { kind: 'pause' })), false)
  assert.equal(nextTurnIsThePersons('goal', () => goalChanged('goal', { kind: 'clear' })), false)
})

test('a rejected start releases only its own claim, even after a timeout', () => {
  const reject = notePrompt('review', 'composer')!
  assert.ok(attentionMarks().personPending!.includes('review'))
  reject()
  assert.ok(!attentionMarks().personPending!.includes('review'))
  const old = notePrompt('review', 'composer')!
  noteStatus('review', 'working', 'waiting')
  notePrompt('review', 'phone')
  old()
  assert.ok(attentionMarks().personPending!.includes('review'))
})

test('the end of the person\'s turn is kept while unread, whatever another agent asks for after', () => {
  startAttention({ looking: () => false, notify: () => {}, sound: () => {}, changed: () => {}, language: () => 'en' })
  noteState({ sessions: [{ id: 'desk', title: 'desk', vendor: 'claude', cwd: '/fixture' }, { id: 'untimed', title: 'untimed', vendor: 'grok', cwd: '/fixture' }] })
  const turn = (id: string) => {
    noteStatus(id, 'waiting', 'working')
    noteStatus(id, 'working', 'waiting')
  }
  notePrompt('desk', 'composer')
  turn('desk')
  const ended = turnEndedAt('desk')
  assert.equal(typeof ended, 'number')
  delegated.asked('desk')
  turn('desk')
  assert.equal(turnEndedAt('desk'), ended)
  seen(['desk'])
  assert.equal(turnEndedAt('desk'), undefined)
  notePrompt('untimed', 'composer')
  turn('untimed')
  assert.equal(turnEndedAt('untimed'), undefined)
})

