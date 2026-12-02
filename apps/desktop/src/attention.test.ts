import assert from 'node:assert/strict'
import test from 'node:test'
import { attentionMarks, noteState, noteStatus, startAttention } from './main/attention.ts'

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
