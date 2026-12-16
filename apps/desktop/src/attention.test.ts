import assert from 'node:assert/strict'
import test from 'node:test'
import { attentionMarks, delegated, noteState, noteStatus, startAttention } from './main/attention.ts'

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
  delegated.personPrompted('for-person')
  turnWithCommand('for-person')
  assert.deepEqual(notes, ['for-person'])
  const marks = attentionMarks()
  assert.deepEqual(marks.forAgent, ['for-agent'])
  assert.deepEqual(marks.askedByAgent, ['for-agent'])
  assert.ok(marks.unread.includes('for-agent') && marks.unread.includes('for-person'))
})
