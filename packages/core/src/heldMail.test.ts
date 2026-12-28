import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  KEPT_MAIL_MAX,
  KEPT_MAIL_MAX_AGE_MS,
  MAIL_BUNDLE_MAX,
  keptMailFile,
  readKeptFiles,
  readKeptMail,
  readMailChecks,
  isMailNotNow,
  sessionMailBatch,
  sessionMailBundleText,
  sessionMailDeliveredText,
  sessionMailStillHeldText,
  sessionMailTooOldText,
  sessionMailUnsureText,
  type KeptMail,
} from './index.ts'

const NOW = 1_800_000_000_000

test('accepted messages are checked once and never read back into the send queue', () => {
  const m = { id: 'one', from: { id: 's_a', title: 'A' }, to: 's_b', text: 'look here', at: NOW, conversation: 'abc', offset: 24 }
  const file = JSON.parse(keptMailFile([], NOW, [m]))
  assert.deepEqual(file.messages, [])
  assert.deepEqual(readKeptMail(file, NOW), { kept: [], tooOld: [] })
  assert.deepEqual(readMailChecks([file, file]), [m])
  assert.deepEqual(readKeptFiles([{ messages: [m] }, file], NOW), { kept: [], tooOld: [] })
  assert.deepEqual(readMailChecks([{ messages: [m] }, null, { checking: [null, { ...m, offset: -1 }, { ...m, from: undefined }, { ...m, to: 's_a' }] }]), [])
})
const mail = (to: string, text: string, ago: number, from?: KeptMail['from']): KeptMail => ({ to, ...(from ? { from } : {}), text, at: NOW - ago })

test('held messages are read back as written, in order', () => {
  const written = [mail('s_a', 'first', 5_000, { id: 's_lead', title: 'Lead' }), mail('s_b', 'notice', 3_000), mail('s_a', 'second', 1_000, { id: 's_lead', title: 'Lead' })]
  const read = readKeptMail(JSON.parse(keptMailFile(written)), NOW)
  assert.deepEqual(read.kept, written)
  assert.deepEqual(read.tooOld, [])
})

test("a scheduled task's prompt stays the task's; one with a broken task is read as a message", () => {
  const prompt: KeptMail = { ...mail('s_a', 'Look at the build', 1_000), task: { id: 't_1', name: 'Morning look' } }
  const broken = { ...mail('s_a', 'words', 500), task: { id: 7 } }
  const read = readKeptMail(JSON.parse(keptMailFile([prompt, broken as unknown as KeptMail])), NOW)
  assert.deepEqual(read.kept, [prompt, mail('s_a', 'words', 500)])
})

test('those sent more than an hour ago are too old', () => {
  const young = mail('s_a', 'young', KEPT_MAIL_MAX_AGE_MS - 1, { id: 's_lead', title: 'Lead' })
  const old = mail('s_a', 'old', KEPT_MAIL_MAX_AGE_MS + 1, { id: 's_lead', title: 'Lead' })
  const read = readKeptMail(JSON.parse(keptMailFile([old, young])), NOW)
  assert.deepEqual(read.kept, [young])
  assert.deepEqual(read.tooOld, [old])
})

test('the file says when it was written', () => {
  assert.equal(JSON.parse(keptMailFile([mail('s_a', 'hi', 1_000)], NOW)).savedAt, NOW)
  assert.equal('savedAt' in JSON.parse(keptMailFile([mail('s_a', 'hi', 1_000)])), false)
})

test('written as the app went a moment ago: kept, however long they waited while it ran', () => {
  const long = mail('s_a', 'waited three hours', 3 * KEPT_MAIL_MAX_AGE_MS, { id: 's_lead', title: 'Lead' })
  const read = readKeptMail(JSON.parse(keptMailFile([long], NOW - 60_000)), NOW)
  assert.deepEqual(read.kept, [long])
  assert.deepEqual(read.tooOld, [])
})

test('written over an hour before (the app gone that long): too old, even one sent just before', () => {
  const just = { ...mail('s_a', 'just before', 0), at: NOW - KEPT_MAIL_MAX_AGE_MS - 2_000 }
  const read = readKeptMail(JSON.parse(keptMailFile([just], NOW - KEPT_MAIL_MAX_AGE_MS - 1_000)), NOW)
  assert.deepEqual(read.kept, [])
  assert.deepEqual(read.tooOld, [just])
})

test('written "later" than now (the clock put back): kept', () => {
  const read = readKeptMail(JSON.parse(keptMailFile([mail('s_a', 'hi', 2 * KEPT_MAIL_MAX_AGE_MS)], NOW + KEPT_MAIL_MAX_AGE_MS)), NOW)
  assert.equal(read.kept.length, 1)
})

test('how long the app was gone counts to when it started again, not to when the file could be read', () => {
  const one = mail('s_a', 'held as the app went', 3 * KEPT_MAIL_MAX_AGE_MS)
  const wentAt = NOW - KEPT_MAIL_MAX_AGE_MS - 1_000
  const file = JSON.parse(keptMailFile([one], wentAt))
  // Started again 59:59 after it went; the file read 2 seconds later, past the hour (held open by another program, say).
  const startedAt = wentAt + KEPT_MAIL_MAX_AGE_MS - 1_000
  assert.deepEqual(readKeptFiles([file], NOW, startedAt).kept, [one])
  // Read at once as it started, the same.
  assert.deepEqual(readKeptFiles([file], startedAt, startedAt).kept, [one])
  // Started again just over an hour after it went: too old, however soon it was read.
  const late = wentAt + KEPT_MAIL_MAX_AGE_MS + 1
  assert.deepEqual(readKeptFiles([file], late, late).tooOld, [one])
})

test('several files: each by when it was written, each message once, in the order read', () => {
  const a = { ...mail('s_a', 'in the file', 3 * KEPT_MAIL_MAX_AGE_MS), id: 'm1' }
  const b = { ...mail('s_a', 'beside it, from long ago', 3 * KEPT_MAIL_MAX_AGE_MS), id: 'm2' }
  const c = { ...mail('s_a', 'in neither saying when', 1_000), id: 'm3' }
  const read = readKeptFiles(
    [JSON.parse(keptMailFile([a], NOW - 1_000)), JSON.parse(keptMailFile([a, b], NOW - 2 * KEPT_MAIL_MAX_AGE_MS)), JSON.parse(keptMailFile([c]))],
    NOW,
  )
  assert.deepEqual(read.kept, [a, c])
  assert.deepEqual(read.tooOld, [b])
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

test('messages waiting for one session go in together, as many as fit, always the first', () => {
  assert.equal(sessionMailBatch(['a', 'b', 'c']), 3)
  assert.equal(sessionMailBatch(['x'.repeat(MAIL_BUNDLE_MAX - 10), 'y'.repeat(5), 'z'.repeat(10)]), 2)
  assert.equal(sessionMailBatch(['x'.repeat(MAIL_BUNDLE_MAX + 5), 'y']), 1)
  assert.equal(sessionMailBatch([]), 0)
})

test('together, they are typed in after a line saying so, in order; one goes as it is', () => {
  const one = '[Oyakata: a message from the session "A" (Claude), another agent.]\n\nFirst'
  const two = '[Oyakata: a message from the session "B" (Codex), another agent.]\n\nSecond'
  assert.equal(sessionMailBundleText([one]), one)
  assert.equal(
    sessionMailBundleText([one, two]),
    `[Oyakata: 2 messages for you, typed in together, in the order they were sent. Each starts with a line saying where it came from.]\n\n${one}\n\n---\n\n${two}`,
  )
})

test('a sender told its message was held is told when it goes in', () => {
  assert.equal(
    sessionMailDeliveredText({ title: 'Lead' }, 1, '16:13'),
    '[Oyakata: your message to the session "Lead" (sent at 16:13, held while it was busy) has been typed in there now. No need to send it again.]',
  )
  assert.equal(
    sessionMailDeliveredText({ title: 'Lead' }, 3, '16:13'),
    '[Oyakata: your 3 messages to the session "Lead" (the first sent at 16:13, held while it was busy) have been typed in there now, together. No need to send them again.]',
  )
})

test('over KEPT_MAIL_MAX, the oldest sent go, whichever session they are for; each session’s stay in order', () => {
  // Held as the app holds them, one session's after another's: for A, one read back and two sent
  // since; for B, KEPT_MAIL_MAX - 1 in between.
  const t = (n: number) => NOW - 1_000_000 + n
  const forA = [{ to: 's_a', text: 'A old', at: t(0) }, { to: 's_a', text: 'A new 1', at: t(KEPT_MAIL_MAX + 1) }, { to: 's_a', text: 'A new 2', at: t(KEPT_MAIL_MAX + 2) }]
  const forB = Array.from({ length: KEPT_MAIL_MAX - 1 }, (_, i) => ({ to: 's_b', text: `B ${i}`, at: t(i + 1) }))
  const read = readKeptMail(JSON.parse(keptMailFile([...forA, ...forB])), NOW)
  const texts = read.kept.map((m) => m.text)
  assert.equal(texts.length, KEPT_MAIL_MAX)
  // The two sent first went: A's oldest and B's first.
  assert.ok(!texts.includes('A old') && !texts.includes('B 0'))
  assert.deepEqual(
    read.kept.filter((m) => m.to === 's_a').map((m) => m.text),
    ['A new 1', 'A new 2'],
  )
  assert.equal(read.kept.filter((m) => m.to === 's_b')[0]!.text, 'B 1')
})

test('one read twice (the file and a file beside it) is taken once; two sent alike at once stay two', () => {
  const at = NOW - 1_000
  const twins = [
    { to: 's_a', from: { id: 's_b', title: 'B' }, text: 'same', at, id: 'r1-1' },
    { to: 's_a', from: { id: 's_b', title: 'B' }, text: 'same', at, id: 'r1-2' },
  ]
  const read = readKeptMail({ messages: [...twins, twins[0], { to: 's_a', text: 'no name', at }, { to: 's_a', text: 'no name', at }] }, NOW)
  assert.deepEqual(
    read.kept.map((m) => [m.text, m.id]),
    [
      ['same', 'r1-1'],
      ['same', 'r1-2'],
      ['no name', undefined],
      ['no name', undefined],
    ],
  )
  // The name is kept in the file.
  assert.equal(readKeptMail(JSON.parse(keptMailFile(twins)), NOW).kept[1]!.id, 'r1-2')
})

test('one not said to be taken is kept so, and its sender told it may not have gone in', () => {
  const unsure = { to: 's_a', from: { id: 's_b', title: 'B' }, text: 'given mid-turn', at: NOW - 1_000, id: 'r1-1', unsure: true as const }
  assert.deepEqual(readKeptMail(JSON.parse(keptMailFile([unsure])), NOW).kept, [unsure])
  // Only `true` counts.
  assert.equal(readKeptMail({ messages: [{ ...unsure, unsure: 'yes' }] }, NOW).kept[0]!.unsure, undefined)
  assert.equal(
    sessionMailUnsureText({ title: 'Codex lane' }, '16:13', 'stopped'),
    '[Oyakata: your message to the session "Codex lane" (sent at 16:13) may not have gone in: the session stopped before it said it took it. Check with oyakata session read, and send it again if it is not there.]',
  )
  assert.match(sessionMailUnsureText({ title: 'Codex lane' }, '16:13', 'restarted'), /may not have gone in: Oyakata restarted before it said it took it\./)
  assert.match(sessionMailUnsureText({ title: 'Lead' }, '16:13', 'left'), /may not have gone in: it may have been typed into its input box, but was not seen sent from there\. Check with/)
})

test('a clock put back never turns a session’s messages round', () => {
  const read = readKeptMail(JSON.parse(keptMailFile([mail('s_a', 'first', 1_000), mail('s_a', 'second', 5_000), mail('s_b', 'other', 3_000)])), NOW)
  assert.deepEqual(read.kept.filter((m) => m.to === 's_a').map((m) => m.text), ['first', 'second'])
})

test('a sender of one held long for a session at rest is told what keeps it back', () => {
  assert.equal(
    sessionMailStillHeldText({ title: 'Lead' }, 1, '09:12', 'menu'),
    '[Oyakata: your message to the session "Lead" (sent at 09:12) is still held, though it is at rest: its screen shows a menu or a question of its own, to be answered in its terminal. It is typed in once that changes; no need to send it again.]',
  )
  assert.match(
    sessionMailStillHeldText({ title: 'Lead' }, 2, '09:12', 'draft'),
    /^\[Oyakata: your 2 messages to the session "Lead" \(the first sent at 09:12\) are still held, though it is at rest: its input box has words in it that were not sent\. They are typed in once that changes; no need to send them again\.\]$/,
  )
  // What the window says is checked: only a reason it knows.
  assert.equal(isMailNotNow('menu'), true)
  assert.equal(isMailNotNow('toString'), false)
  assert.equal(isMailNotNow(3), false)
})

test('a sender of one too old is told why, and to send it again', () => {
  assert.equal(
    sessionMailTooOldText({ title: 'Lead' }),
    '[Oyakata: your message to the session "Lead" was not delivered: Oyakata restarted while it waited, and an hour passed before the session could take it. Send it again if it is still wanted.]',
  )
})

test('a message sent with --clear is read back as one, and as cleared once it was', () => {
  const from = { id: 's_a', title: 'Lead' }
  const held = [{ to: 's_b', from, text: 'a', at: NOW, id: '1', clear: true as const }, { to: 's_c', from, text: 'b', at: NOW, id: '2', cleared: true as const }]
  const { kept } = readKeptFiles([JSON.parse(keptMailFile(held, NOW))], NOW)
  assert.deepEqual(kept.map((m) => [m.clear, m.cleared]), [[true, undefined], [undefined, true]])
})
