import assert from 'node:assert/strict'
import test from 'node:test'
import type { SessionStatus } from '@oyakata/core'
import { StatusTracker } from './shared/statusTracker.ts'
import { attentionMarks, delegated, goalChanged, markReturned, notePrompt, dropHostNote, notifyHostStopped, noteState, noteStatus, notifyItemAsk, notifyMissedTasks, notifyTaskApart, notifyTaskExpired, notifyTaskUntrusted, notifyTaskWaits, replyRead, replyShown, seen, setUnread, startAttention, turnEndedAt } from './main/attention.ts'

test('session announcements batch changes once, even with notifications off, and repeat for a new turn', ({ mock }) => {
  mock.timers.enable({ apis: ['setTimeout'] })
  const batches: unknown[] = []
  startAttention({
    looking: () => false, announce: changes => batches.push(changes),
    notify: () => assert.fail('notifications are off'), sound: () => assert.fail('sound is off'),
    changed: () => {}, language: () => 'en',
  })
  noteState({
    sessions: [{ id: 'report', title: 'Report', vendor: 'claude' }, { id: 'question', title: 'Question', vendor: 'codex' }],
    settings: { notifyFinished: false, notifyNeedsYou: false },
  })
  notePrompt('report', 'composer')
  noteStatus('report', 'working', 'waiting')
  mock.timers.tick(150)
  noteStatus('question', 'working', 'needs-approval')
  noteStatus('question', 'needs-approval', 'needs-approval')
  assert.deepEqual(batches, [])
  mock.timers.tick(300)
  const finished = { sessionId: 'report', title: 'Report', reason: 'finished' }
  const question = { sessionId: 'question', title: 'Question', reason: 'needs-you' }
  assert.deepEqual(batches, [[finished, question]])

  noteStatus('question', 'needs-approval', 'needs-approval')
  noteStatus('report', 'waiting', 'working')
  notePrompt('report', 'composer')
  noteStatus('report', 'working', 'quiet')
  mock.timers.tick(1000)
  assert.deepEqual(batches, [[finished, question], [finished]])
})

test('a phone is told which note says a turn is over, and not that a question does', ({ mock }) => {
  mock.timers.enable({ apis: ['setTimeout'] })
  const told: [string, boolean][] = []
  startAttention({
    looking: () => false, changed: () => {}, language: () => 'en',
    notify: () => {}, sound: () => {}, push: (note) => told.push([note.sessionId, note.done === true]),
  })
  noteState({ sessions: [{ id: 'asks', vendor: 'claude', cwd: '/code/web' }, { id: 'ends', vendor: 'claude', cwd: '/code/api' }], settings: {} })
  noteStatus('asks', 'working', 'needs-approval')
  notePrompt('ends', 'composer')
  noteStatus('ends', 'waiting', 'working')
  noteStatus('ends', 'working', 'waiting')
  mock.timers.tick(1000)
  assert.deepEqual(told, [['asks', false], ['ends', true]])
})

test('a muted project is not notified of, in a worktree of it too', () => {
  const told: string[] = []
  startAttention({
    looking: () => false, changed: () => {}, language: () => 'en',
    notify: (note) => told.push(note.sessionId), sound: () => told.push('sound'), push: (note) => told.push(`phone ${note.sessionId}`),
  })
  const tree = { root: '/code/quiet', path: '/code/trees/quiet-a', branch: 'a' }
  noteState({
    sessions: [
      { id: 'muted', vendor: 'claude', cwd: '/code/quiet' },
      { id: 'muted-tree', vendor: 'claude', cwd: tree.path, existingWorktree: tree },
      { id: 'heard', vendor: 'claude', cwd: '/code/loud' },
    ],
    settings: { repositoryPreferences: [{ folder: '/code/quiet', muted: true }] },
  })
  for (const id of ['muted', 'muted-tree', 'heard']) noteStatus(id, 'working', 'needs-approval')
  assert.deepEqual(told, ['phone heard', 'heard'])
  assert.deepEqual(['muted', 'muted-tree', 'heard'].filter((id) => !attentionMarks().unread.includes(id)), [])
})

test('a session waiting for its folder to be trusted says so, with the whole folder', () => {
  const told: { title: string; body: string }[] = []
  let language: 'en' | 'ja' = 'en'
  startAttention({
    looking: () => false, changed: () => {}, language: () => language,
    notify: () => {}, sound: () => {}, push: ({ title, body }) => told.push({ title, body }),
  })
  const tree = { root: '/code/web', path: '/code/trees/web-a', branch: 'a' }
  noteState({
    sessions: [
      { id: 'trust-en', title: 'Docs', vendor: 'claude', cwd: '/code/docs' },
      { id: 'trust-ja', title: 'Web', vendor: 'codex', cwd: tree.path, worktree: tree },
      { id: 'trust-not', title: 'Api', vendor: 'claude', cwd: '/code/api' },
    ],
    settings: {},
  })
  noteStatus('trust-en', 'not-started', 'needs-approval', 'trust')
  noteStatus('trust-not', 'working', 'needs-approval')
  language = 'ja'
  noteStatus('trust-ja', 'not-started', 'needs-approval', 'trust')
  assert.deepEqual(told, [
    { title: 'Docs - Waiting for you to trust the folder', body: '/code/docs' },
    { title: 'Api - Claude needs you', body: 'In api' },
    { title: 'Web - フォルダーの信頼を待っています', body: '/code/web' },
  ])
})

test('incomplete saved entries neither stop notifications nor mute what the sidebar shows as heard', () => {
  const told: string[] = []
  startAttention({
    looking: () => false, changed: () => {}, language: () => 'en',
    notify: (note) => told.push(note.sessionId), sound: () => told.push('sound'),
  })
  noteState({
    sessions: [
      { id: 'empty-tree', vendor: 'claude', cwd: '/code/loud', existingWorktree: {} },
      { id: 'no-branch', vendor: 'claude', cwd: '/code/trees/quiet-a', worktree: { root: '/code/quiet', path: '/code/trees/quiet-a' } },
      { id: 'muted', vendor: 'claude', cwd: '/code/quiet' },
    ],
    settings: { repositoryPreferences: [{}, null, { folder: '/code/quiet', muted: true }] },
  })
  for (const id of ['empty-tree', 'no-branch', 'muted']) noteStatus(id, 'working', 'needs-approval')
  assert.deepEqual(told, ['empty-tree', 'no-branch'])
  assert.deepEqual(['empty-tree', 'no-branch', 'muted'].filter((id) => !attentionMarks().unread.includes(id)), [])
})

test('announcements skip restored, automatic, visible and superseded turns', ({ mock }) => {
  mock.timers.enable({ apis: ['setTimeout'] })
  const batches: unknown[] = []
  let visible = 'shown'
  startAttention({
    looking: id => id === visible, announce: changes => batches.push(changes),
    notify: () => {}, sound: () => {}, changed: () => {}, language: () => 'en',
  })
  const ids = ['restored', 'auto', 'shown', 'opened', 'read', 'resumed', 'changed', 'archived', 'draft', 'shell']
  noteState({ sessions: ids.map(id => ({
    id, title: id, archived: id === 'archived', draft: id === 'draft', vendor: id === 'shell' ? 'shell' : 'claude',
  })) })
  noteStatus('restored', 'not-started', 'needs-approval')
  noteStatus('auto', 'working', 'waiting')
  for (const id of ids.slice(2)) noteStatus(id, 'working', 'needs-approval')
  visible = 'opened'
  seen(['read'])
  noteStatus('resumed', 'needs-approval', 'working')
  noteStatus('changed', 'needs-approval', 'working')
  notePrompt('changed', 'composer')
  noteStatus('changed', 'working', 'waiting')
  mock.timers.tick(1000)
  assert.deepEqual(batches, [[{ sessionId: 'changed', title: 'changed', reason: 'finished' }]])
})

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

test('a personal turn ending directly from the background is reported once, including a failure', () => {
  const notes: string[] = []
  startAttention({ looking: () => false, notify: (note) => notes.push(note.title), sound: () => {}, changed: () => {}, language: () => 'en' })
  const ids = ['done', 'failed', 'automatic']
  noteState({ sessions: ids.map((id) => ({ id, title: id, vendor: 'claude', cwd: '/fixture' })) })
  for (const sessionId of ids) {
    let before: SessionStatus = 'not-started'
    const tracker = new StatusTracker('hooks', ({ status, end }) => {
      noteStatus(sessionId, before, status, undefined, end)
      before = status
    })
    try {
      tracker.started()
      if (sessionId !== 'automatic') notePrompt(sessionId, 'composer')
      tracker.hook({ sessionId, name: 'UserPromptSubmit' })
      tracker.hook({ sessionId, name: 'Stop', background: [{ id: 'job' }] })
      assert.equal(tracker.current().status, 'background')
      assert.ok(!attentionMarks().unread.includes(sessionId))
      tracker.hook({ sessionId, name: sessionId === 'failed' ? 'StopFailure' : 'Stop', background: [] })
      tracker.hook({ sessionId, name: 'Stop' })
      assert.equal(tracker.current().status, 'waiting')
    } finally {
      tracker.dispose()
    }
  }
  assert.deepEqual(notes, ['done - Claude finished', 'failed - Claude failed'])
  assert.deepEqual(attentionMarks().personReplies, ['done', 'failed'])
})

test('background milestones stay silent and later reports of the same turn do not sound again', ({ mock }) => {
  mock.timers.enable({ apis: ['Date'], now: 10_000 })
  let sounds = 0
  const id = 'background-sound'
  startAttention({ looking: () => false, notify: () => assert.fail('sound only'), sound: () => sounds++, changed: () => {}, language: () => 'en' })
  noteState({ sessions: [{ id, title: 'Job', vendor: 'claude', cwd: '/fixture' }], settings: { notifyFinished: 'sound' } })
  notePrompt(id, 'composer')
  noteStatus(id, 'working', 'background')
  noteStatus(id, 'background', 'working')
  noteStatus(id, 'working', 'background')
  assert.equal(sounds, 0)
  assert.ok(attentionMarks().personPending?.includes(id))
  noteStatus(id, 'background', 'waiting')
  assert.equal(sounds, 1)
  // Past the notification cooldown: the turn itself has already been reported.
  mock.timers.tick(10_000)
  noteStatus(id, 'background', 'waiting')
  noteStatus(id, 'waiting', 'working')
  noteStatus(id, 'working', 'waiting')
  assert.equal(sounds, 1)
  notePrompt(id, 'composer')
  noteStatus(id, 'waiting', 'working')
  noteStatus(id, 'working', 'waiting')
  assert.equal(sounds, 2)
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


test('an answer replied to waits no more once that turn is cut off; quitting leaves the turn under way', ({ mock }) => {
  mock.timers.enable({ apis: ['setTimeout'] })
  let leaving = false
  startAttention({ looking: () => false, notify: () => {}, sound: () => {}, changed: () => {}, language: () => 'en', leaving: () => leaving })
  const ids = ['ended', 'quit', 'rest']
  noteState({ sessions: ids.map((id) => ({ id: `cut-${id}`, title: id, vendor: 'claude', cwd: '/fixture' })) })
  for (const id of ids) {
    notePrompt(`cut-${id}`, 'composer')
    noteStatus(`cut-${id}`, 'working', 'waiting')
  }
  const marked = (key: 'unread' | 'personReplies' | 'personPending') => (attentionMarks()[key] ?? []).filter((id) => id.startsWith('cut-'))
  assert.equal(marked('personReplies').length, 3)
  for (const id of ['ended', 'quit']) {
    notePrompt(`cut-${id}`, 'answer')
    noteStatus(`cut-${id}`, 'waiting', 'working')
  }
  noteStatus('cut-ended', 'working', 'exited')
  leaving = true
  for (const id of ['quit', 'rest']) noteStatus(`cut-${id}`, id === 'quit' ? 'working' : 'waiting', 'exited')
  assert.equal(marked('unread').length, 3)
  assert.deepEqual(marked('personReplies'), ['cut-quit', 'cut-rest'])
  assert.deepEqual(marked('personPending'), ['cut-quit'])
  mock.timers.tick(3000)
})

test('a run that waited too long for its machine is said in the words of one that did not run', () => {
  const told: string[] = []
  let language: 'en' | 'ja' = 'en'
  startAttention({ looking: () => false, notify: (note) => told.push(`${note.sessionId}: ${note.title} | ${note.body}`), sound: () => {}, changed: () => {}, language: () => language })
  noteState({ sessions: [], settings: { repositoryPreferences: [{ folder: 'ssh://box/code/quiet', muted: true }] } })
  notifyTaskExpired({ id: 't_1', name: 'Look', cwd: 'ssh://box/code/api' })
  notifyTaskExpired({ id: 't_2', name: 'Quiet', cwd: 'ssh://box/code/quiet' })
  language = 'ja'
  notifyTaskExpired({ id: 't_1', name: 'Look', cwd: 'ssh://box/code/api' })
  assert.deepEqual(told, ['scheduled:task:t_1: Look - did not run | Could not connect to box', 'scheduled:task:t_1: Look - 実行されませんでした | box に接続できませんでした'])
})

test("a scheduled task's run that ended in the middle waits for the person, one for each task, and is said once until that is read", ({ mock }) => {
  mock.timers.enable({ apis: ['setTimeout'] })
  const told: string[] = []
  startAttention({ looking: () => false, notify: (note) => told.push(`${note.sessionId}: ${note.title}`), sound: () => {}, changed: () => {}, language: () => 'en' })
  const run = (id: string, scheduledTask: string) => ({ id: `run-${id}`, title: scheduledTask, vendor: 'claude', cwd: '/code/shop', scheduledTask })
  noteState({ sessions: [run('1', 'Night'), run('2', 'Night'), run('3', 'Night'), run('4', 'Night'), run('other', 'Other')] })
  const end = (id: string, before: SessionStatus = 'working') => (noteStatus(`run-${id}`, before, 'exited'), mock.timers.tick(3000))
  const waits = () => (attentionMarks().personReplies ?? []).filter((id) => id.startsWith('run-'))

  // While it asked something, too.
  end('1', 'needs-approval')
  assert.deepEqual([told.splice(0), waits(), attentionMarks().endedMidway?.filter((id) => id.startsWith('run-'))], [['run-1: Night - Claude stopped before finishing'], ['run-1'], ['run-1']])
  // The next one takes its place, unsaid; that of another task is its own.
  end('2')
  end('other')
  assert.deepEqual([told.splice(0), waits()], [['run-other: Other - Claude stopped before finishing'], ['run-2', 'run-other']])
  // Read, the next is said again.
  seen(['run-2'])
  end('3')
  assert.deepEqual([told.splice(0), waits()], [['run-3: Night - Claude stopped before finishing'], ['run-other', 'run-3']])
  // Its machine was only out of reach: it works on, and has nothing to be read.
  noteStatus('run-3', 'not-started', 'working')
  assert.deepEqual([waits(), attentionMarks().unread.filter((id) => id.startsWith('run-'))], [['run-other'], ['run-other']])
  // Or it asks still: that is what waits then.
  end('3')
  noteStatus('run-3', 'not-started', 'needs-approval')
  assert.deepEqual([waits(), attentionMarks().unread.includes('run-3')], [['run-other'], true])
  // Opened again and idle, it has not been read.
  end('3')
  noteStatus('run-3', 'not-started', 'running')
  assert.deepEqual(waits(), ['run-other', 'run-3'])
  seen(['run-3'])
  // One the person wrote in is theirs: a later run does not take its place.
  notePrompt('run-4', 'composer')
  end('4')
  end('1')
  assert.deepEqual([waits(), attentionMarks().endedRuns], [['run-other', 'run-4', 'run-1'], ['run-other', 'run-1']])

  // The same after the app was opened again: one from before gives way to the next, but not the person's.
  const kept = { unread: true, personReply: true, endedMidway: true }
  noteState({ sessions: [{ ...run('5', 'Night'), ...kept, endedRun: true }, { ...run('6', 'Night'), ...kept }, run('7', 'Night')] })
  assert.deepEqual(waits(), ['run-5', 'run-6'])
  told.length = 0
  end('7')
  assert.deepEqual([told, waits()], [[], ['run-6', 'run-7']])
})

test('agents that end in the middle of a turn are said once, all together, and wait for the person', ({ mock }) => {
  mock.timers.enable({ apis: ['setTimeout'] })
  const told: string[] = []
  let leaving = false
  let looking = ''
  let language: 'en' | 'ja' = 'en'
  const say = (where: string) => (note: { sessionId: string; title: string; body: string }) => told.push(`${where} ${note.sessionId}: ${note.title} | ${note.body}`)
  startAttention({ looking: (id) => id === looking, notify: say('pc'), push: say('phone'), sound: () => told.push('sound'), changed: () => {}, language: () => language, leaving: () => leaving })
  const ids = ['a', 'b', 'c', 'quiet', 'agents', 'rest', 'seen', 'again', 'stopped', 'gone', 'quit']
  const all = ids.map((id) => ({ id: `mid-${id}`, title: id.toUpperCase(), vendor: 'claude', cwd: id === 'quiet' ? '/code/quiet' : '/code/shop' }))
  const quiet = { repositoryPreferences: [{ folder: '/code/quiet', muted: true }] }
  noteState({ sessions: all, settings: quiet })
  const end = (id: string, before: SessionStatus = 'working', stopped = false) => {
    if (id !== 'agents') notePrompt(`mid-${id}`, 'composer')
    noteStatus(`mid-${id}`, before, 'exited', undefined, undefined, stopped)
  }
  const waits = () => (attentionMarks().personReplies ?? []).filter((id) => id.startsWith('mid-'))

  end('a')
  assert.deepEqual([told, waits()], [[], []], 'not said at once: the computer may be shutting down')
  mock.timers.tick(3000)
  assert.deepEqual(told.splice(0), ['phone mid-a: A - Claude stopped before finishing | In shop', 'pc mid-a: A - Claude stopped before finishing | In shop'])
  assert.deepEqual(waits(), ['mid-a'])
  assert.deepEqual(attentionMarks().endedMidway, ['mid-a'])
  assert.deepEqual(attentionMarks().personPending?.filter((id) => id.startsWith('mid-')), [])

  // Their host went: one note for all. A muted project's is only marked.
  end('b', 'needs-approval')
  mock.timers.tick(1000)
  end('c', 'background')
  end('quiet')
  mock.timers.tick(3000)
  assert.deepEqual(told.splice(0), ['phone mid-b: 2 sessions stopped before finishing | B, C', 'pc mid-b: 2 sessions stopped before finishing | B, C'])
  assert.deepEqual(waits(), ['mid-a', 'mid-b', 'mid-c', 'mid-quiet'])

  // Each is waited for as long, however soon after another it ended: started again by then, it is not said.
  end('again')
  mock.timers.tick(2900)
  end('stopped')
  mock.timers.tick(100)
  assert.deepEqual(told, [], 'the second has only just ended')
  noteStatus('mid-stopped', 'not-started', 'running')
  mock.timers.tick(2900)
  assert.deepEqual(told.splice(0), ['phone mid-again: AGAIN - Claude stopped before finishing | In shop', 'pc mid-again: AGAIN - Claude stopped before finishing | In shop'])
  seen(['mid-again'])

  // Looked at before it is said, and left again: the person knows.
  end('seen')
  mock.timers.tick(1500)
  seen(['mid-seen'])
  mock.timers.tick(3000)
  assert.deepEqual([told, waits()], [[], ['mid-a', 'mid-b', 'mid-c', 'mid-quiet']])

  // Another agent's turn, one at rest, one in sight, one started again, one a person or the app stopped, one removed.
  end('agents')
  end('rest', 'waiting')
  looking = 'mid-seen'
  end('seen')
  end('again')
  noteStatus('mid-again', 'not-started', 'running')
  end('stopped', 'working', true)
  end('gone')
  noteStatus('mid-b', 'not-started', 'working')
  assert.equal(attentionMarks().endedMidway?.includes('mid-b'), false, 'started again, it is at work')
  noteState({ sessions: all.filter((s) => s.id !== 'mid-gone'), settings: quiet })
  mock.timers.tick(3000)
  assert.deepEqual([told, waits().length], [[], 4])

  // The app quits, or the computer shuts down, just after.
  end('quit')
  leaving = true
  mock.timers.tick(3000)
  assert.deepEqual([told, waits().length], [[], 4])
  leaving = false

  language = 'ja'
  noteState({ sessions: all, settings: { notifyFinished: 'sound' } })
  end('a')
  mock.timers.tick(3000)
  assert.deepEqual(told.splice(0), ['phone mid-a: A - Claude が途中で終了しました | shop で', 'sound'])
  noteState({ sessions: all, settings: { notifyFinished: false } })
  end('a')
  mock.timers.tick(3000)
  assert.deepEqual(told, [])
})

test('a session with only its question to see is read once it is answered; an earlier reply stays unread', () => {
  startAttention({ looking: () => false, notify: () => {}, sound: () => {}, changed: () => {}, language: () => 'en' })
  const ids = ['only', 'earlier', 'agents', 'trust', 'ends', 'finishes', 'hand']
  noteState({ sessions: ids.map((id) => ({ id: `ask-${id}`, title: id, vendor: 'claude', cwd: '/fixture' })), settings: {} })
  const bold = () => attentionMarks().unread.filter((id) => id.startsWith('ask-')).map((id) => id.slice(4)).sort()
  notePrompt('ask-earlier', 'composer')
  noteStatus('ask-earlier', 'working', 'waiting')
  noteStatus('ask-agents', 'working', 'waiting')
  for (const id of ['earlier', 'agents']) noteStatus(`ask-${id}`, 'waiting', 'working')
  noteStatus('ask-trust', 'not-started', 'needs-approval', 'trust')
  for (const id of ids.filter((id) => id !== 'trust')) noteStatus(`ask-${id}`, 'working', 'needs-approval')
  assert.deepEqual(bold(), [...ids].sort())
  setUnread('ask-hand', true)
  // Asked again before it goes on: still to be answered.
  noteStatus('ask-only', 'needs-approval', 'needs-approval')
  assert.ok(bold().includes('only'))
  for (const id of ['only', 'earlier', 'agents', 'hand']) noteStatus(`ask-${id}`, 'needs-approval', 'working')
  noteStatus('ask-trust', 'needs-approval', 'running')
  noteStatus('ask-ends', 'needs-approval', 'exited')
  assert.deepEqual(bold(), ['agents', 'earlier', 'ends', 'finishes', 'hand'])
  // Its answer is news again.
  notePrompt('ask-only', 'answer')
  noteStatus('ask-only', 'working', 'waiting')
  assert.ok(bold().includes('only'))
  noteStatus('ask-only', 'waiting', 'working')
  assert.ok(bold().includes('only'))
})

test('a reply answered in "Your turn" is read, but not one that came as the answer went', () => {
  startAttention({ looking: () => false, notify: () => {}, sound: () => {}, changed: () => {}, language: () => 'en' })
  noteState({ sessions: [{ id: 'answered', title: 'Answered', vendor: 'grok', cwd: '/fixture' }], settings: {} })
  const turn = () => {
    notePrompt('answered', 'answer')
    noteStatus('answered', 'waiting', 'working')
    noteStatus('answered', 'working', 'waiting')
  }
  turn()
  const first = replyShown('answered')
  turn()
  replyRead('answered', first)
  assert.ok(attentionMarks().unread.includes('answered'))
  replyRead('answered', replyShown('answered'))
  assert.equal(attentionMarks().unread.includes('answered'), false)
})

test('scheduled tasks that did not run are told of once for all of them, by name when it is one', () => {
  const told: string[] = []
  startAttention({ looking: () => false, changed: () => {}, language: () => 'en', notify: (note) => told.push(`${note.sessionId} ${note.title}`), sound: () => told.push('sound') })
  const [docs, api, quiet] = ['docs', 'api', 'quiet'].map((name) => ({ name, cwd: `/code/${name}` })) as [{ name: string; cwd: string }, { name: string; cwd: string }, { name: string; cwd: string }]
  const muted = { repositoryPreferences: [{ folder: '/code/quiet', muted: true }] }
  noteState({ sessions: [], settings: muted })
  notifyMissedTasks([docs, api, quiet])
  notifyMissedTasks([docs, quiet])
  notifyMissedTasks([quiet])
  assert.deepEqual(told.splice(0), ['scheduled:missed 2 scheduled tasks did not run', 'scheduled:missed docs - did not run'])
  noteState({ sessions: [], settings: { notifyNeedsYou: 'sound' } })
  notifyMissedTasks([docs, api])
  assert.deepEqual(told.splice(0), ['sound'])
  noteState({ sessions: [], settings: { notifyNeedsYou: false } })
  notifyMissedTasks([docs])
  assert.equal(told.length, 0)
})

test('a scheduled prompt that waits for its session is told of as that session, by why it waits', () => {
  const told: string[] = []
  startAttention({ looking: () => false, changed: () => {}, language: () => 'en', notify: (note) => told.push(`${note.sessionId} ${note.title} | ${note.body}`), sound: () => told.push('sound') })
  const sessions = [{ id: 'quiet', vendor: 'claude', cwd: '/code/quiet' }, { id: 'loud', vendor: 'claude', cwd: '/code/loud' }]
  const muted = { repositoryPreferences: [{ folder: '/code/quiet', muted: true }] }
  noteState({ sessions, settings: muted })
  notifyTaskWaits({ name: 'Look', sessionId: 'loud', draft: true })
  notifyTaskWaits({ name: 'Look', sessionId: 'loud', draft: false })
  notifyTaskWaits({ name: 'Look', sessionId: 'quiet', draft: true })
  notifyTaskWaits({ name: 'Look', sessionId: 'gone', draft: true })
  assert.deepEqual(told.splice(0), ['loud Look - waiting to be sent | There is unsent text in the input box', 'loud Look - waiting to be sent | It is sent once the session is free'])
  noteState({ sessions, settings: { notifyNeedsYou: 'sound' } })
  notifyTaskWaits({ name: 'Look', sessionId: 'loud', draft: true })
  noteState({ sessions, settings: { notifyNeedsYou: false } })
  notifyTaskWaits({ name: 'Look', sessionId: 'loud', draft: true })
  assert.deepEqual(told, ['sound'])
})

test('an item\'s question is told the way a session that needs the person is, and not while Your turn is in front', () => {
  const told: string[] = []
  let front = false
  startAttention({
    looking: () => false, changed: () => {}, language: () => 'en', turnShown: () => front,
    notify: (note) => told.push(`${note.sessionId} ${note.title} | ${note.body}`), sound: () => told.push('sound'),
  })
  const sessions = [{ id: 'quiet', vendor: 'claude', cwd: '/code/quiet' }, { id: 'loud', vendor: 'claude', cwd: '/code/loud' }]
  noteState({ sessions, settings: { repositoryPreferences: [{ folder: '/code/quiet', muted: true }] } })
  notifyItemAsk({ n: 3, title: 'Release', question: 'Publish today?', askedBy: 'loud' })
  assert.deepEqual(told.splice(0), ['item:3 Release - asks you | Publish today?'])
  notifyItemAsk({ n: 4, title: 'Docs', question: 'Merge?', askedBy: 'quiet' })
  assert.deepEqual(told.splice(0), [], 'a muted project is left alone')
  front = true
  notifyItemAsk({ n: 5, title: 'Docs', question: 'Merge?', askedBy: 'loud' })
  assert.deepEqual(told.splice(0), [], 'Your turn in front shows it')
  front = false
  noteState({ sessions, settings: { notifyNeedsYou: 'sound' } })
  notifyItemAsk({ n: 6, title: 'Docs', question: 'Merge?', askedBy: 'loud' })
  assert.deepEqual(told.splice(0), ['sound'], 'the chosen sound, as for a session')
  noteState({ sessions, settings: { notifyNeedsYou: false } })
  notifyItemAsk({ n: 7, title: 'Docs', question: 'Merge?' })
  assert.deepEqual(told.splice(0), [], 'switched off')
})

test('a turn its limit or an error ended is told as such, not as finished', () => {
  const told: string[] = []
  let language: 'en' | 'ja' = 'en'
  startAttention({ looking: () => false, changed: () => {}, language: () => language, notify: (note) => told.push(note.title), sound: () => {} })
  const ids = ['e_limit', 'e_failed', 'e_watching', 'j_limit', 'j_failed']
  noteState({ sessions: ids.map((id) => ({ id, vendor: 'claude', title: 'T', cwd: '/code/loud' })) })
  for (const id of ids) {
    language = id.startsWith('j') ? 'ja' : 'en'
    notePrompt(id, 'composer')
    noteStatus(id, 'working', 'waiting', undefined, id.slice(2) as 'limit' | 'failed' | 'watching')
  }
  assert.deepEqual(told, ['T - Claude reached its limit', 'T - Claude failed', 'T - Claude finished', 'T - Claude が上限で停止しました', 'T - Claude が失敗しました'])
})

test('a scheduled run that waits for its machine is told of by that machine, and opens its task', () => {
  const told: string[] = []
  startAttention({ looking: () => false, changed: () => {}, language: () => 'ja', notify: (note) => told.push(`${note.sessionId} ${note.title} | ${note.body}`), sound: () => told.push('sound') })
  noteState({ sessions: [], settings: { repositoryPreferences: [{ folder: 'ssh://box/code/quiet', muted: true }] } })
  const at = new Date(2026, 0, 5, 7, 0).getTime()
  notifyTaskApart({ id: 't_1', name: 'Look', cwd: 'ssh://box/code/api' }, at)
  notifyTaskApart({ id: 't_2', name: 'Quiet', cwd: 'ssh://box/code/quiet' }, at)
  assert.deepEqual(told.splice(0), ['scheduled:task:t_1 Look - box に接続できません | 7:00 の実行は、つながりしだい始めます'])
  notifyTaskUntrusted({ id: 't_1', name: 'Look', cwd: 'ssh://box/code/api' })
  assert.match(told.join(), /^scheduled:task:t_1 Look - 実行されませんでした \| box のフォルダー/)
})

test('sessions that end with their host are said once, to someone away from the app, and not one by one', ({ mock }) => {
  mock.timers.enable({ apis: ['setTimeout'] })
  // A second at a time: each look sets the next one.
  const pass = (seconds: number) => {
    for (let i = 0; i < seconds; i++) mock.timers.tick(1000)
  }
  const told: string[] = []
  let inApp = false
  let going = false
  let language: 'en' | 'ja' = 'en'
  const withHost = new Set<string>()
  const say = (where: string) => (note: { sessionId: string; title: string; body: string }) => told.push(`${where} ${note.sessionId}: ${note.title} | ${note.body}`)
  startAttention({ looking: () => false, notify: say('pc'), push: say('phone'), sound: () => told.push('sound'), changed: () => {}, language: () => language, leaving: (id) => going || (id !== undefined && withHost.has(id)), inApp: () => inApp })
  const ids = ['first', 'a', 'b', 'quiet']
  noteState({
    sessions: ids.map((id) => ({ id: `with-${id}`, title: id.toUpperCase(), vendor: 'claude', cwd: id === 'quiet' ? '/code/quiet' : '/code/shop' })),
    settings: { repositoryPreferences: [{ folder: '/code/quiet', muted: true }] },
  })
  const go = (...gone: string[]) => {
    for (const id of gone) withHost.add(`with-${id}`)
    notifyHostStopped(() => [...withHost])
    for (const id of gone) noteStatus(`with-${id}`, 'working', 'exited')
  }

  // One ended a moment before the host did: it is of them.
  notePrompt('with-first', 'composer')
  noteStatus('with-first', 'working', 'exited')
  go('first', 'a', 'b', 'quiet')
  pass(29)
  assert.deepEqual(told, [], 'not yet: the computer may be shutting down')
  pass(1)
  assert.deepEqual(told.splice(0), ['phone with-first: 3 sessions stopped | FIRST, A, B', 'pc with-first: 3 sessions stopped | FIRST, A, B'])
  pass(50)
  assert.deepEqual(told, [])

  language = 'ja'
  go('a')
  pass(30)
  assert.equal(told.splice(0)[0], 'phone with-first: 3 件のセッションが止まりました | FIRST、A、B')

  // Started again by then, or someone looks at the app, which says it.
  go('a')
  dropHostNote()
  pass(30)
  inApp = true
  go('a')
  pass(30)
  // Looked at for a moment only: they have seen the line.
  inApp = false
  go('a')
  pass(10)
  inApp = true
  pass(1)
  inApp = false
  pass(30)
  assert.deepEqual(told, [])

  // Some were started again meanwhile: the rest are told.
  language = 'en'
  go('a')
  pass(10)
  withHost.delete('with-first')
  pass(20)
  assert.deepEqual(told.splice(0), ['phone with-a: 2 sessions stopped | A, B', 'pc with-a: 2 sessions stopped | A, B'])

  // The app goes, or the system with it, as is said only after the host went: neither here nor on a
  // phone. Called off, it is told after all, once.
  go('a')
  pass(10)
  going = true
  pass(45)
  assert.deepEqual(told, [])
  going = false
  pass(30)
  assert.deepEqual(told.splice(0), ['phone with-a: 2 sessions stopped | A, B', 'pc with-a: 2 sessions stopped | A, B'])
  pass(90)
  assert.deepEqual(told, [])
})

test('a session back at its time is unread, unless it is in front of the person', () => {
  startAttention({ looking: (id) => id === 'back-shown', changed: () => {}, language: () => 'en', notify: () => {}, sound: () => {} })
  noteState({ sessions: [{ id: 'back-shown', vendor: 'claude' }, { id: 'back-away', vendor: 'claude' }], settings: {} })
  markReturned('back-shown')
  markReturned('back-away')
  assert.deepEqual(attentionMarks().unread.filter((id) => id.startsWith('back-')), ['back-away'])
})
