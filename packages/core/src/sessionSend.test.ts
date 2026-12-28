import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  applyCliRequest,
  atRest,
  CLI_HELP,
  recordedPersonAt,
  parseSessionSend,
  sessionClearRefusal,
  sessionClearedLostText,
  cleanNote,
  parseState,
  findSession,
  lastAnswerOf,
  latestTurnsOf,
  sessionReportOf,
  sessionReportText,
  sessionWatchRefusal,
  sessionWatchStoppedText,
  parseCliArgs,
  sessionReadRefusal,
  sessionReadText,
  SESSION_SEND_MESSAGE_MAX,
  sessionListJson,
  sessionListText,
  sessionMailLostText,
  sessionMailText,
  parseSessionMail,
  sessionSendPermission,
  sessionSendRateRefusal,
  sessionSendRefusal,
  type AppState,
  type Session,
} from './index.ts'

const session = (id: string, title: string, more: Partial<Session> = {}): Session => ({ id, vendor: 'claude', cwd: `/work/${id}`, title, createdAt: 1, ...more })
const state = (sessions: Session[]): AppState => ({ version: 2, sessions, workbenches: [], activeWorkbenchId: '' })

test('session send is read with its message as words, after --message, or from a file', () => {
  assert.deepEqual(parseCliArgs(['session', 'send', '--to', 'Docs', 'The', 'tests', 'pass']), { kind: 'session-send', to: 'Docs', message: 'The tests pass' })
  assert.deepEqual(parseCliArgs(['session', 'send', 'line one\nline two', '--to=Docs']), { kind: 'session-send', to: 'Docs', message: 'line one\nline two' })
  assert.deepEqual(parseCliArgs(['session', 'send', '--to', 'Docs', '--message', '  ok  ']), { kind: 'session-send', to: 'Docs', message: 'ok' })
  assert.deepEqual(parseCliArgs(['session', 'send', '--to', 'Docs', '--', '--not-a-flag']), { kind: 'session-send', to: 'Docs', message: '--not-a-flag' })
  assert.deepEqual(parseCliArgs(['session', 'send', '--to', 'Docs', '--file', 'note.md']), { kind: 'session-send', to: 'Docs', file: 'note.md' })
  assert.deepEqual(parseCliArgs(['session', 'list']), { kind: 'session-list' })
  const refused = (args: string[], says: RegExp) => {
    const read = parseCliArgs(args)
    assert.ok('ok' in read && !read.ok, JSON.stringify(read))
    assert.match((read as { message: string }).message, says)
  }
  refused(['session', 'send', 'hello'], /--to/)
  refused(['session', 'send', '--to', 'Docs'], /give the message/)
  refused(['session', 'send', '--to', 'Docs', '   '], /give the message/)
  refused(['session', 'send', '--to', 'Docs', '--message', 'a', 'b'], /once/)
  refused(['session', 'send', '--to', 'Docs', '--file', 'a.md', 'b'], /once/)
  refused(['session', 'send', '--to', 'Docs', '--to', 'Api', 'b'], /--to once/)
  refused(['session', 'send', '--to', 'Docs', '--agent', 'codex', 'b'], /unknown option/)
  refused(['session', 'send', '--to', 'Docs', 'x'.repeat(SESSION_SEND_MESSAGE_MAX + 1)], /longer than/)
  refused(['session', 'list', '--all'], /takes only --json/)
  assert.match(CLI_HELP, /session send --to <name> <message>/)
  assert.match(CLI_HELP, /session list/)
})

test('session send can wait for a turn with a bounded timeout, including when sending from a file', () => {
  const send = (...args: string[]) => parseCliArgs(['session', 'send', '--to', 'Docs', ...args])
  assert.deepEqual(send('--wait', 'Hi'), { kind: 'session-send', to: 'Docs', message: 'Hi', waitSeconds: 1800 })
  assert.deepEqual(send('--timeout=7', '--file', 'note.md', '--compact', '--wait'), {
    kind: 'session-send', to: 'Docs', file: 'note.md', compact: true, waitSeconds: 7,
  })
  assert.deepEqual(send('--', '--wait'), { kind: 'session-send', to: 'Docs', message: '--wait' })
  for (const args of [['--timeout', '3'], ['--wait', '--wait'], ['--wait', '--timeout=1', '--timeout=2'],
    ...['0', '-1', '1.5', '1e2', '2147483647', ''].map((n) => ['--wait', '--timeout=' + n])]) {
    const reply = send('Hi', ...args)
    assert.ok('ok' in reply && !reply.ok, JSON.stringify(args))
  }
})

test('the session sent to is found by its name, its ID, or its name in any case; two of a name by ID', () => {
  const s = state([session('s_a', 'Docs'), session('s_b', 'Api'), session('s_c', 'Twin'), session('s_d', 'Twin'), session('s_e', 'Old', { archived: true }), session('s_f', 'Draft', { draft: true })])
  const found = (to: string) => {
    const r = findSession(s, to)
    return 'session' in r ? r.session.id : r.error
  }
  assert.equal(found('Docs'), 's_a')
  assert.equal(found('  Docs '), 's_a')
  assert.equal(found('s_b'), 's_b')
  assert.equal(found('api'), 's_b')
  assert.match(found('Twin'), /2 sessions are named "Twin"; give one by its ID: --to s_c or --to s_d/)
  assert.equal(found('s_c'), 's_c')
  assert.match(found('Old'), /archived/)
  assert.match(found('Draft'), /no session is named/)
  // One put away by the same name is not in the way, whatever the case, but its ID is still its own.
  const bot = state([session('s_1', 'News', { archived: true }), session('s_2', 'News', { archived: true }), session('s_3', 'News')])
  const inBot = (to: string) => {
    const r = findSession(bot, to)
    return 'session' in r ? r.session.id : r.error
  }
  assert.equal(inBot('News'), 's_3')
  assert.equal(inBot('news'), 's_3')
  assert.match(inBot('s_1'), /"News" is archived; bring it back first/)
  const away = findSession(state([session('s_1', 'News', { archived: true }), session('s_2', 'News', { archived: true })]), 'News')
  assert.match('error' in away ? away.error : '', /"News" is archived/)
  assert.match(found('Nobody'), /no session is named "Nobody" \(see/)
  // A part of a name, one cut short, or one with something else in its brackets: those close to it are named, never taken.
  assert.match(found('Do'), /no session is named "Do"; close to it: "Docs" \(s_a\) \(see/)
  assert.match(found('Tw…'), /close to it: "Twin" \(s_c\), "Twin" \(s_d\)/)
  assert.match(found('Api (Codex)'), /close to it: "Api" \(s_b\)/)
  assert.match(found('Ol'), /named "Ol" \(see/)
  assert.match(found('o'), /named "o" \(see/)
})

test('a message goes only to another agent that is running', () => {
  const me = session('s_me', 'Me')
  const other = session('s_o', 'Other', { vendor: 'codex' })
  assert.equal(sessionSendRefusal(me, other, 'working', false), null)
  assert.match(sessionSendRefusal(me, me, 'waiting', false)!, /itself/)
  assert.match(sessionSendRefusal(me, session('s_sh', 'Shell', { vendor: 'shell' }), 'running', false)!, /a shell/)
  for (const status of [undefined, 'not-started', 'exited'] as const) assert.match(sessionSendRefusal(me, other, status, false)!, /not running/)
  // Its agent ended, its shell left: what is typed there would run as a command.
  assert.match(sessionSendRefusal(me, other, 'waiting', true)!, /not running/)
})

test('a session that runs commands unasked sends only to one that may do no more than it may', () => {
  const as = (vendor: Session['vendor'], permission?: string, chosen = permission): Session =>
    session('s_x', 'X', { vendor, ...(permission ? { launch: { permission } } : {}), ...(chosen ? { chosenPermission: chosen } : {}) })
  const bypass = as('claude', 'bypassPermissions')
  const fullAccess = as('codex', 'full-access')
  const auto = as('claude', 'auto')
  const asking = as('claude', 'default')
  // The lanes' case: both may do anything.
  assert.equal(sessionSendPermission(bypass, fullAccess), null)
  assert.equal(sessionSendPermission(fullAccess, bypass), null)
  // Runs commands unasked, to one that may do more: refused, saying why.
  assert.match(sessionSendPermission(auto, bypass)!, /may do more than this session \(it runs in .+\), and this session runs commands without asking/)
  // To one that may do as much or less: fine.
  assert.equal(sessionSendPermission(auto, as('codex', 'workspace-write')), null)
  assert.equal(sessionSendPermission(bypass, asking), null)
  // Asks first: a person sees each command, and the message in it.
  assert.equal(sessionSendPermission(asking, bypass), null)
  // A shell, and a shell an agent left, count as a person typing.
  assert.equal(sessionSendPermission(as('shell'), bypass), null)
  assert.equal(sessionSendPermission(auto, bypass, true), null)
  // Codex left to its own default runs commands in its folder unasked, and a person chose nothing for it.
  assert.match(sessionSendPermission(as('codex'), bypass)!, /may do more/)
  // A mode not known counts as doing anything, for the one sent to.
  assert.match(sessionSendPermission(as('codex', 'workspace-write'), as('cursor'))!, /a mode not known/)
  // Each runs in the default its settings set when none is passed to it.
  const ownBypass = { runs: 'bypassPermissions', own: 'bypassPermissions' }
  assert.equal(sessionSendPermission(as('claude'), bypass, false, { caller: ownBypass }), null)
  assert.match(sessionSendPermission(auto, as('claude'), false, { target: ownBypass })!, /may do more than this session \(it runs in Bypass permissions\)/)
  // Set only in its folder: it runs commands unasked, yet may do no more than asking.
  assert.match(sessionSendPermission(as('claude'), fullAccess, false, { caller: { runs: 'bypassPermissions' } })!, /may do more/)
  assert.equal(sessionSendPermission(as('claude'), asking, false, { caller: { runs: 'bypassPermissions' } }), null)
})

test('a session sends at most 3 messages a minute, and all of them together 20', () => {
  const now = 100_000
  const at = (by: string, ago: number) => ({ by, at: now - ago })
  assert.equal(sessionSendRateRefusal([at('a', 1), at('a', 2)], 'a', now), null)
  assert.match(sessionSendRateRefusal([at('a', 1), at('a', 2), at('a', 3)], 'a', now)!, /this session has sent 3/)
  assert.equal(sessionSendRateRefusal([at('a', 1), at('a', 2), at('a', 61_000)], 'a', now), null)
  const many = Array.from({ length: 20 }, (_, i) => at(`s${i}`, 1000 * (i + 1)))
  assert.equal(sessionSendRateRefusal(many.slice(1), 'f', now), null)
  assert.match(sessionSendRateRefusal(many, 'f', now)!, /20 messages were sent in the last minute .*20 from all together.*try again in about 40 seconds$/)
})

test('what is typed says who it came from, how to answer, and never reads as a command', () => {
  const text = sessionMailText({ title: 'Lead "A"', vendor: 'codex' }, 'Please rebase.')
  assert.match(text, /^\[Oyakata: a message from the session "Lead \\"A\\"" \(Codex\), another agent, not the person you work for\./)
  assert.match(text, /If it asks for an answer, send one with: oyakata session send --to "Lead \\"A\\"" --message "\.\.\."\]\n\nPlease rebase\.$/)
  // From a shell: no answer to give (a shell is never sent to).
  const fromShell = sessionMailText({ title: 'Terminal', vendor: 'shell' }, '!rm -rf')
  assert.match(fromShell, /^\[Oyakata: a message sent with oyakata session send from the shell session "Terminal"\.\]\n\n!rm -rf$/)
  assert.doesNotMatch(fromShell, /answer/)
  assert.match(sessionMailLostText({ title: 'Docs' }), /^\[Oyakata: your message to the session "Docs" was not delivered/)
})

test('a message from another session is read back as who sent it and what it says', () => {
  const body = 'Line one\n\n[Oyakata: not a header]\nLine three'
  assert.deepEqual(parseSessionMail(sessionMailText({ title: 'Lead "A"', vendor: 'codex' }, body)), { from: 'Lead "A"', agent: 'Codex', vendor: 'codex', body })
  assert.deepEqual(parseSessionMail(sessionMailText({ title: 'Terminal', vendor: 'shell' }, 'ok')), { from: 'Terminal', vendor: 'shell', body: 'ok' })
  // A person's own words, and the other notices Oyakata types, are never taken for one.
  assert.equal(parseSessionMail('Please rebase.'), null)
  assert.equal(parseSessionMail('[Oyakata: a message from the session "Lead" (Claude), another agent'), null)
  assert.equal(parseSessionMail(sessionMailLostText({ title: 'Docs' })), null)
  assert.equal(parseSessionMail(`pasted: ${sessionMailText({ title: 'Lead', vendor: 'claude' }, 'x')}`), null)
})

test('the list names each session to send to, with its agent, status and folder', () => {
  const s = state([session('s_me', 'Me'), session('s_c', 'Codex lane', { vendor: 'codex', cwd: 'C:\\work\\sub3\\' }), session('s_sh', 'Logs', { vendor: 'shell' }), session('s_old', 'Old', { archived: true })])
  const text = sessionListText(s, 's_me', (id) => (id === 's_c' ? 'working' : id === 's_me' ? 'working' : undefined))
  const lines = text.split('\n')
  assert.match(lines[0]!, /^3 sessions \(send to one with: oyakata session send --to "<name or ID>"/)
  assert.equal(lines[1], '* "Me"  Claude  Working  s_me  s_me  (this session)')
  assert.equal(lines[2], '  "Codex lane"  Codex  Working  sub3  s_c')
  assert.equal(lines[3], '  "Logs"  Shell  Not started  s_sh  s_sh  (a shell: cannot be sent to)')
  assert.ok(!text.includes('Old'))
})

test('session read names the session, and how many of its latest turns', () => {
  assert.deepEqual(parseCliArgs(['session', 'read', 'Codex', 'lane']), { kind: 'session-read', name: 'Codex lane', last: 6 })
  assert.deepEqual(parseCliArgs(['session', 'read', '--last', '2', 'Docs']), { kind: 'session-read', name: 'Docs', last: 2 })
  assert.deepEqual(parseCliArgs(['session', 'read', 'Docs', '--last=40']), { kind: 'session-read', name: 'Docs', last: 40 })
  for (const [args, says] of [
    [['session', 'read'], /give the session to read/],
    [['session', 'read', 'Docs', '--last', '0'], /1 to 40/],
    [['session', 'read', 'Docs', '--last', '41'], /1 to 40/],
    [['session', 'read', 'Docs', '--last', 'x'], /1 to 40/],
    [['session', 'read', 'Docs', '--last', '2', '--last', '3'], /--last once/],
    [['session', 'read', 'Docs', '--to', 'x'], /give the name once/],
    [['session', 'read', '--to', 'Docs', '--name', 'x'], /give the name once/],
    [['session', 'read', '--to'], /--to needs a value/],
    [['session', 'read', 'Docs', '--all'], /unknown option "--all"/],
  ] as const) {
    const read = parseCliArgs([...args])
    assert.ok('ok' in read && !read.ok, JSON.stringify(read))
    assert.match((read as { message: string }).message, says)
  }
  assert.match(CLI_HELP, /session read <name> \[--last <n>\]/)
  // The name as `send` takes it, too.
  assert.deepEqual(parseCliArgs(['session', 'read', '--to', 'Codex lane', '--last', '2']), { kind: 'session-read', name: 'Codex lane', last: 2 })
  assert.deepEqual(parseCliArgs(['session', 'read', '--name=Docs']), { kind: 'session-read', name: 'Docs', last: 6 })
  assert.deepEqual(parseCliArgs(['session', 'watch', '--to', 'Docs']), { kind: 'session-watch', name: 'Docs' })
})

test('the conversations of the four agents are read, once they have one (Antigravity is found by its folder)', () => {
  assert.equal(sessionReadRefusal(session('s_a', 'A', { vendorSessionId: 'abc' })), null)
  assert.equal(sessionReadRefusal(session('s_b', 'B', { vendor: 'codex', vendorSessionId: 'abc' })), null)
  assert.match(sessionReadRefusal(session('s_c', 'C'))!, /"C" has no conversation yet/)
  assert.equal(sessionReadRefusal(session('s_d', 'D', { vendor: 'grok', vendorSessionId: 'abc' })), null)
  assert.match(sessionReadRefusal(session('s_g', 'G', { vendor: 'grok' }))!, /"G" has no conversation yet/)
  assert.equal(sessionReadRefusal(session('s_h', 'H', { vendor: 'antigravity' })), null)
  assert.match(sessionReadRefusal(session('s_e', 'E', { vendor: 'shell' }))!, /cannot be read; only those of Claude Code, Codex, Grok Build and Antigravity can/)
})

test('what session read prints: the session, how it stands, then each turn, the oldest first', () => {
  const turns = [
    { who: 'user' as const, text: 'Fix the loader' },
    { who: 'agent' as const, text: 'Done: the loader reads both.' },
  ]
  assert.equal(
    sessionReadText({ title: 'Docs', vendor: 'codex' }, 'waiting', turns),
    '"Docs" (Codex), Done: its latest 2 turns, the oldest first.\n\n--- asked ---\nFix the loader\n\n--- answered ---\nDone: the loader reads both.',
  )
  assert.match(sessionReadText({ title: 'Docs', vendor: 'claude' }, 'working', turns.slice(0, 1)), /^"Docs" \(Claude\), Working: its latest 1 turn, the oldest first\. It is at work, so the answer to the last may not be here yet\./)
  assert.equal(sessionReadText({ title: 'Docs', vendor: 'claude' }, undefined, []), '"Docs" (Claude), Not started: nothing asked or answered yet')
})

test('a conversation’s latest turns can be read longer than the History tab shows them', () => {
  const line = (role: string, text: string) => JSON.stringify({ type: role, message: { role, content: [{ type: 'text', text }] } })
  const tail = [line('user', 'Q'), line('assistant', 'A'.repeat(3000))].join('\n')
  assert.equal(latestTurnsOf('claude', tail, true)[1]!.text.length, 1201)
  assert.equal(latestTurnsOf('claude', tail, true, 6, 4000)[1]!.text.length, 3000)
  assert.equal(latestTurnsOf('claude', tail, true, 1, 4000).length, 1)
})

test('session new --report asks a new agent to report to the one that started it', () => {
  assert.deepEqual(parseCliArgs(['session', 'new', '--agent', 'codex', '--report', '--message', 'Fix it']), { kind: 'session-new', agent: 'codex', report: true, message: 'Fix it' })
  const twice = parseCliArgs(['session', 'new', '--agent', 'codex', '--report', '--report'])
  assert.ok('ok' in twice && /--report once/.test(twice.message))
  const shell = parseCliArgs(['session', 'new', '--agent', 'shell', '--report'])
  assert.ok('ok' in shell && /a shell has no turns/.test(shell.message))
  assert.match(CLI_HELP, /--report {14}Tell this session each time it finishes a turn/)
})

test('a session reports when it finishes a turn or waits for a person, once each', () => {
  assert.equal(sessionReportOf('working', 'waiting'), 'finished')
  assert.equal(sessionReportOf('background', 'waiting'), 'finished')
  assert.equal(sessionReportOf('needs-approval', 'waiting'), 'finished')
  assert.equal(sessionReportOf('working', 'quiet'), 'finished')
  assert.equal(sessionReportOf('working', 'needs-approval'), 'needs-you')
  assert.equal(sessionReportOf('needs-approval', 'needs-approval'), null)
  // Nothing done yet: started, or idle to idle.
  assert.equal(sessionReportOf(undefined, 'running'), null)
  assert.equal(sessionReportOf('running', 'waiting'), null)
  assert.equal(sessionReportOf('waiting', 'waiting'), null)
  assert.equal(sessionReportOf('working', 'working'), null)
  assert.equal(sessionReportOf('working', 'exited'), null)
})

test('a report says who finished, with its answer, cut where long', () => {
  const worker = { title: 'Worker', vendor: 'codex' as const }
  assert.equal(sessionReportText(worker, 'finished', 'Done: 3 files.'), '[Oyakata: the session "Worker" (Codex) you started finished its turn. Its answer:]\n\nDone: 3 files.')
  assert.equal(sessionReportText(worker, 'finished'), '[Oyakata: the session "Worker" (Codex) you started finished its turn. To read what it answered: oyakata session read "Worker"]')
  const long = sessionReportText(worker, 'finished', 'x'.repeat(2000))
  assert.match(long, /^\[Oyakata: the session "Worker" \(Codex\) you started finished its turn\. Its answer, cut \(all of it: oyakata session read "Worker"\):\]\n\nx{1500}…$/)
  assert.equal(sessionReportText(worker, 'needs-you'), '[Oyakata: the session "Worker" (Codex) you started is waiting for a person: a permission prompt or a question, answered in that session.]')
  // The answer is the agent's last words after what it was last asked; none when it has not answered.
  assert.equal(lastAnswerOf([{ who: 'user', text: 'Q' }, { who: 'agent', text: 'A' }]), 'A')
  assert.equal(lastAnswerOf([{ who: 'agent', text: 'A' }, { who: 'user', text: 'Q2' }]), undefined)
  assert.equal(lastAnswerOf([]), undefined)
})

test('session watch names a session to be told about once, with limits', () => {
  assert.deepEqual(parseCliArgs(['session', 'watch', 'Codex', 'lane']), { kind: 'session-watch', name: 'Codex lane' })
  assert.deepEqual(parseCliArgs(['session', 'watch', '--name', 'Codex lane']), { kind: 'session-watch', name: 'Codex lane' })
  assert.deepEqual(parseCliArgs(['session', 'watch', '--name=Docs']), { kind: 'session-watch', name: 'Docs' })
  for (const [args, says] of [
    [['session', 'watch'], /give the session to watch/],
    [['session', 'watch', '--name', 'A', 'B'], /give the name once/],
    [['session', 'watch', 'A', '--last', '2'], /unknown option/],
  ] as const) {
    const read = parseCliArgs([...args])
    assert.ok('ok' in read && !read.ok, JSON.stringify(read))
    assert.match((read as { message: string }).message, says)
  }
  assert.match(CLI_HELP, /session watch <name> {6}Be told once/)
  const lead = session('s_lead', 'Lead')
  const lane = session('s_lane', 'Lane', { vendor: 'codex' })
  const none = new Map<string, number>()
  assert.equal(sessionWatchRefusal(lead, lane, 'working', false, none), null)
  assert.match(sessionWatchRefusal(session('s_sh', 'Sh', { vendor: 'shell' }), lane, 'working', false, none)!, /a shell cannot watch/)
  assert.match(sessionWatchRefusal(lead, lead, 'working', false, none)!, /itself/)
  assert.match(sessionWatchRefusal(lead, session('s_sh', 'Sh', { vendor: 'shell' }), 'running', false, none)!, /no turns to watch/)
  assert.match(sessionWatchRefusal(lead, lane, 'exited', false, none)!, /not running/)
  assert.match(sessionWatchRefusal(lead, lane, 'waiting', true, none)!, /not running/)
  assert.match(sessionWatchRefusal(lead, lane, 'working', false, new Map([['s_lead', 5]]))!, /watches 5 sessions already/)
  assert.match(sessionWatchRefusal(lead, lane, 'working', false, new Map([['a', 5], ['b', 5], ['c', 5], ['d', 5]]))!, /20 sessions are watched already/)
  // Asked in a bot's conversation, it is the bot's watches that count, whichever of its conversations asked.
  assert.equal(sessionWatchRefusal(lead, lane, 'working', false, new Map([['s_lead', 5]]), 'bot_a'), null)
  assert.equal(sessionWatchRefusal(lead, lane, 'working', false, new Map([['bot_a', 19]]), 'bot_a'), null)
  assert.match(sessionWatchRefusal(lead, lane, 'working', false, new Map([['bot_a', 20]]), 'bot_a')!, /this bot watches 20 sessions already/)
  // The bots' are counted apart: they take no place of the sessions', nor the sessions theirs.
  assert.equal(sessionWatchRefusal(lead, lane, 'working', false, new Map([['bot_a', 20], ['bot_b', 20], ['s_lead', 4]])), null)
  assert.equal(sessionWatchRefusal(lead, lane, 'working', false, new Map([['a', 5], ['b', 5], ['c', 5], ['d', 5]]), 'bot_a'), null)
  assert.match(sessionWatchRefusal(lead, lane, 'working', false, none, 'bot_a', true)!, /its own conversations/)
  assert.equal(sessionReportText({ title: 'Lane', vendor: 'codex' }, 'finished', 'ok', 'watched'), '[Oyakata: the session "Lane" (Codex) you watch finished its turn. Its answer:]\n\nok')
  assert.equal(sessionWatchStoppedText({ title: 'Lane', vendor: 'codex' }), '[Oyakata: the session "Lane" (Codex) you watch stopped before it finished a turn.]')
})

test('session note says what a session is doing now, kept with it and shown in the list', () => {
  assert.deepEqual(parseCliArgs(['session', 'note', 'Reproduced', 'the', 'bug']), { kind: 'session-note', note: 'Reproduced the bug' })
  assert.deepEqual(parseCliArgs(['session', 'note', 'Fixed\nnext: tests']), { kind: 'session-note', note: 'Fixed\nnext: tests' })
  assert.deepEqual(parseCliArgs(['session', 'note', '--', '--verbose run']), { kind: 'session-note', note: '--verbose run' })
  assert.deepEqual(parseCliArgs(['session', 'note', '--clear']), { kind: 'session-note', note: '' })
  for (const [args, says] of [
    [['session', 'note'], /give the note/],
    [['session', 'note', '   '], /give the note/],
    [['session', 'note', 'a', '--clear'], /--clear alone/],
    [['session', 'note', '--all', 'x'], /unknown option/],
  ] as const) {
    const read = parseCliArgs([...args])
    assert.ok('ok' in read && !read.ok, JSON.stringify(read))
    assert.match((read as { message: string }).message, says)
  }
  assert.match(CLI_HELP, /session note <text> {7}Say what this session is doing now/)
  // A few lines, each folded, at most 300 characters.
  assert.equal(cleanNote('  one \t two \n\n three\r\nfour\nfive '), 'one two\nthree\nfour')
  assert.equal(cleanNote('x\u0007y'), 'x y')
  assert.equal([...cleanNote('あ'.repeat(400))].length, 300)
  // Set, replaced and taken away; kept through a save, and shown under the session in the list.
  const s = state([session('s_a', 'A'), session('s_b', 'B')])
  const noted = applyCliRequest(s, 's_a', { kind: 'session-note', note: 'Fixing the loader\nthen the docs' }, 1)
  assert.equal(noted.reply.message, 'Noted on "A": Fixing the loader\nthen the docs')
  assert.equal(noted.state.sessions[0]!.note, 'Fixing the loader\nthen the docs')
  assert.equal(noted.state.sessions[1]!.note, undefined)
  const reread = parseState(JSON.parse(JSON.stringify({ ...noted.state, workbenches: [{ id: 'w', name: 'W', layout: { kind: 'pane', id: 'p', sessionId: null } }] })))
  assert.equal(reread?.sessions[0]!.note, 'Fixing the loader\nthen the docs')
  assert.ok(sessionListText(noted.state, 's_b', () => 'working').includes('\n  "A"  Claude  Working  s_a  s_a\n      Fixing the loader\n      then the docs\n* "B"'))
  const cleared = applyCliRequest(noted.state, 's_a', { kind: 'session-note', note: '' }, 2)
  assert.equal(cleared.reply.message, 'Took the note away from "A"')
  assert.ok(!('note' in cleared.state.sessions[0]!))
})

test('help asked of any command prints the help and does nothing else', () => {
  for (const args of [
    ['session', '--help'],
    ['session', 'help'],
    ['workbench', '-h'],
    ['session', 'rename', '--help'],
    ['workbench', 'rename', '-h'],
    ['session', 'send', '--help'],
    ['session', 'read', '--help'],
    ['session', 'list', '-h'],
    ['session', 'note', '--help'],
    ['session', 'new', '--help'],
    ['ask', '--help'],
  ]) {
    assert.deepEqual(parseCliArgs(args), { ok: true, message: CLI_HELP }, args.join(' '))
  }
  // Among other words it is one of them: a name given after --name, a message after --.
  assert.deepEqual(parseCliArgs(['session', 'rename', '--name', '-h']), { kind: 'session-rename', name: '-h' })
  assert.deepEqual(parseCliArgs(['session', 'send', '--to', 'Docs', '--', '--help']), { kind: 'session-send', to: 'Docs', message: '--help' })
})

test('--clear is read, not beside --compact, and what keeps a conversation is said', () => {
  assert.deepEqual(parseSessionSend(['--to', 'Docs', '--clear', 'go']), { kind: 'session-send', to: 'Docs', message: 'go', clear: true })
  const both = parseSessionSend(['--to', 'Docs', '--clear', '--compact', 'go'])
  assert.equal('ok' in both && /not both/.test(both.message), true)
  assert.equal(
    sessionClearRefusal({ title: 'Docs' }, 'planned'),
    'oyakata: "Docs" was not cleared and nothing was sent: it has planned to wake up later, and that would run in the new conversation. Without --clear the message goes into the conversation it has',
  )
  assert.match(sessionClearedLostText({ title: 'Docs' }, 'x'.repeat(600)), /was cleared, but your message was not delivered[\s\S]*x{500}…/)
})

test('a message waits while the agent works or asks, and goes once it is at rest', () => {
  for (const status of ['waiting', 'running', 'quiet', 'background'] as const) assert.equal(atRest(status), true, status)
  for (const status of ['working', 'needs-approval', 'not-started', 'exited', undefined] as const) assert.equal(atRest(status), false, String(status))
})

test('the list says why a turn that is over is not simply done, after the status it always gave', () => {
  const s = state([session('s_l', 'L'), session('s_f', 'F'), session('s_w', 'W'), session('s_b', 'B')])
  const status = (id: string) => (id === 's_b' ? 'working' as const : 'waiting' as const)
  const end = (id: string) => (id === 's_l' ? 'limit' as const : id === 's_w' ? 'watching' as const : 'failed' as const)
  assert.deepEqual(sessionListText(s, 'x', status, end).split('\n').slice(1), [
    '  "L"  Claude  Done  s_l  s_l  (stopped at its usage limit)',
    '  "F"  Claude  Done  s_f  s_f  (its last turn failed)',
    '  "W"  Claude  Done  s_w  s_w  (a monitor goes on in the background)',
    '  "B"  Claude  Working  s_b  s_b',
  ])
  const json = JSON.parse(sessionListJson(s, 'x', status, end)) as { status: string; turnEnd?: string }[]
  assert.deepEqual(json.map((x) => [x.status, x.turnEnd]), [['waiting', 'limit'], ['waiting', 'failed'], ['waiting', 'watching'], ['working', undefined]])
})

test('the record says when a person last wrote, not agents, commands or tool results', () => {
  const line = (at: string, content: unknown, extra: object = {}) => JSON.stringify({ type: 'user', timestamp: at, message: { content }, ...extra })
  const lines = [
    line('2026-01-01T00:00:00Z', 'Plan it'),
    line('2026-01-02T00:00:00Z', '[Oyakata: a message from the session "A"]\ngo'),
    line('2026-01-03T00:00:00Z', '<command-name>/clear</command-name>'),
    line('2026-01-04T00:00:00Z', [{ type: 'tool_result', content: 'x' }], { toolUseResult: {} }),
  ]
  assert.equal(recordedPersonAt(lines), Date.parse('2026-01-01T00:00:00Z'))
  assert.equal(recordedPersonAt([...lines, line('2026-01-05T00:00:00Z', [{ type: 'tool_result' }], { toolUseResult: { answers: { q: 'a' } } })]), Date.parse('2026-01-05T00:00:00Z'))
  assert.equal(recordedPersonAt(lines.slice(1)), undefined)
})
