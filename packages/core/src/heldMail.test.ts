import { test } from 'node:test'
import assert from 'node:assert/strict'
import { KEPT_MAIL_MAX, KEPT_MAIL_MAX_AGE_MS, keptMailFile, readKeptMail, sessionMailTooOldText, type KeptMail } from './index.ts'

const NOW = 1_800_000_000_000
const mail = (to: string, text: string, ago: number, from?: KeptMail['from']): KeptMail => ({ to, ...(from ? { from } : {}), text, at: NOW - ago })

test('held messages are read back as written, in order', () => {
  const written = [mail('s_a', 'first', 5_000, { id: 's_lead', title: 'Lead' }), mail('s_b', 'notice', 3_000), mail('s_a', 'second', 1_000, { id: 's_lead', title: 'Lead' })]
  const read = readKeptMail(JSON.parse(keptMailFile(written)), NOW)
  assert.deepEqual(read.kept, written)
  assert.deepEqual(read.tooOld, [])
})

test('those sent more than an hour ago are too old', () => {
  const young = mail('s_a', 'young', KEPT_MAIL_MAX_AGE_MS - 1, { id: 's_lead', title: 'Lead' })
  const old = mail('s_a', 'old', KEPT_MAIL_MAX_AGE_MS + 1, { id: 's_lead', title: 'Lead' })
  const read = readKeptMail(JSON.parse(keptMailFile([old, young])), NOW)
  assert.deepEqual(read.kept, [young])
  assert.deepEqual(read.tooOld, [old])
})

test('one sent "later" than now (the clock put back) counts from now', () => {
  const read = readKeptMail({ messages: [{ to: 's_a', text: 'hi', at: NOW + 3_600_000 }] }, NOW)
  assert.deepEqual(read.kept, [{ to: 's_a', text: 'hi', at: NOW }])
})

test('anything not in the form written is passed over', () => {
  for (const data of [null, 'x', 42, {}, { messages: 'x' }, []]) assert.deepEqual(readKeptMail(data, NOW), { kept: [], tooOld: [] })
  const read = readKeptMail(
    {
      messages: [
        null,
        { to: 's_a', text: 'no time' },
        { to: '', text: 'no session', at: NOW },
        { to: 's_a', text: '', at: NOW },
        { to: 's_a', text: 'bad sender', at: NOW, from: { id: 3 } },
        { to: 's_a', text: 'x'.repeat(30_000), at: NOW },
        { to: 's_a', text: 'good', at: NOW, extra: true },
      ],
    },
    NOW,
  )
  assert.deepEqual(read.kept, [{ to: 's_a', text: 'good', at: NOW }])
})

test('no more than KEPT_MAIL_MAX are kept, the oldest dropped', () => {
  const many = Array.from({ length: KEPT_MAIL_MAX + 5 }, (_, i) => mail('s_a', `m${i}`, 1_000))
  const read = readKeptMail(JSON.parse(keptMailFile(many)), NOW)
  assert.equal(read.kept.length, KEPT_MAIL_MAX)
  assert.equal(read.kept[0]!.text, 'm5')
})

test('a sender of one too old is told why, and to send it again', () => {
  assert.equal(
    sessionMailTooOldText({ title: 'Lead' }),
    '[Oyakata: your message to the session "Lead" was not delivered: Oyakata restarted while it waited, and an hour passed before the session could take it. Send it again if it is still wanted.]',
  )
})
