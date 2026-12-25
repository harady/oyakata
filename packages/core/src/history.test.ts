import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  addStartedSession,
  antigravityListed,
  applyCodexThreadNames,
  archiveSession,
  codexThreadNames,
  createInitialState,
  firstPromptOf,
  foldersOfConversations,
  latestTurnsOf,
  nestPastConversations,
  pastClaudeConversation,
  pastCodexConversation,
  pastAntigravityConversation,
  pastGrokConversation,
  pastConversationIn,
  pastConversationMatches,
  sessionNames,
  withSessionNames,
  pastConversationMetadata,
  pastConversation,
  pastHead,
  pastKept,
  openDraft,
  parseState,
  savedState,
  startDraft,
  copyPastConversation,
  resumePastConversation,
  sessionOfConversation,
  wholeLines,
  conversationOf,
  isHistoryVendor,
  type AppState,
  type Session,
} from './index.ts'

const ID = '11111111-1111-4111-8111-111111111111'
const CODEX_ID = '22222222-2222-4222-8222-222222222222'

test('Codex thread names update matching unnamed tabs and keep explicit names', () => {
  const draft = openDraft(createInitialState(), { vendor: 'codex', cwd: '/work/app' }, 'first')
  const started = startDraft(draft.state, draft.session.id, { message: 'Earlier' })
  const codex = { ...started.sessions[0]!, vendorSessionId: CODEX_ID }
  const state = parseState(savedState({ ...started, sessions: [
    codex,
    { ...codex, id: 'manual', title: 'Mine', titleSince: 3 },
    { ...codex, id: 'claude', vendor: 'claude' },
  ] }))!
  const names = [[CODEX_ID, '  Another\nthread  ']] as const
  const titled = applyCodexThreadNames(state, names)
  assert.deepEqual(titled.sessions.map((s) => s.title), ['Another thread', 'Mine', 'Earlier'])
  assert.equal(applyCodexThreadNames(titled, names), titled)
})
test('a name supplied at session creation stays ahead of the Codex name after a restart', () => {
  const start = { vendor: 'codex', cwd: '/work/app', now: 5 } as const
  const named = addStartedSession(createInitialState(), '', { ...start, id: 'explicit', title: 'The Oyakata name' }).state
  const both = addStartedSession(named, '', { ...start, id: 'automatic' }).state
  const restored = parseState(savedState(both))!
  const withIds = { ...restored, sessions: restored.sessions.map((session) => ({ ...session, vendorSessionId: CODEX_ID })) }
  assert.deepEqual(applyCodexThreadNames(withIds, [[CODEX_ID, 'The Codex title']]).sessions.map((session) => session.title),
    ['The Oyakata name', 'The Codex title'])
})

test('legacy CLI names are preserved and automatic Codex names still follow renames across restarts', () => {
  const start = { vendor: 'codex', cwd: '/work/app', now: 5 } as const
  const caller: Session = { id: 'caller', vendor: 'shell', cwd: '/work/app', title: 'Caller', createdAt: 1 }
  const state = { ...createInitialState(), sessions: [caller] }
  const named = addStartedSession(state, caller.id, { ...start, id: 'legacy-name', title: 'Legacy CLI name' }).state
  const both = addStartedSession(named, caller.id, { ...start, id: 'legacy-default' }).state
  const oldFormat = { ...both, sessions: both.sessions.map((session) => {
    const { titleSince: _missing, ...legacy } = session
    return session.id === caller.id ? legacy : { ...legacy, vendorSessionId: CODEX_ID }
  }) }
  const loaded = parseState(savedState(oldFormat))!
  const first = applyCodexThreadNames(loaded, [[CODEX_ID, 'First Codex title']])
  assert.deepEqual(first.sessions.map((session) => session.title), ['Caller', 'Legacy CLI name', 'First Codex title'])
  const restarted = parseState(savedState(first))!
  const renamed = applyCodexThreadNames(restarted, [[CODEX_ID, 'Renamed in Codex']])
  assert.deepEqual(renamed.sessions.map((session) => session.title), ['Caller', 'Legacy CLI name', 'Renamed in Codex'])
})

test('updates preserve a scheduled task name from before title tracking', () => {
  const start = { vendor: 'codex', cwd: '/work/app', now: 5 } as const
  const scheduled = addStartedSession(createInitialState(), '', { ...start, id: 'scheduled', title: 'Nightly packaging' }).state
  const both = addStartedSession(scheduled, '', { ...start, id: 'automatic' }).state
  const oldFormat = { ...both, sessions: both.sessions.map(({ titleSince: _missing, ...session }) =>
    ({ ...session, vendorSessionId: session.id === 'scheduled' ? CODEX_ID : ID })) }
  const loaded = parseState(savedState(oldFormat))!
  assert.equal(loaded.sessions[0]!.startedBy, undefined)
  assert.equal(loaded.sessions[0]!.titleSince, undefined)
  const titled = applyCodexThreadNames(loaded, [[CODEX_ID, 'Packaging thread'], [ID, 'Automatic thread']])
  const restarted = parseState(savedState(titled))!
  const renamed = applyCodexThreadNames(restarted, [[CODEX_ID, 'Renamed packaging thread'], [ID, 'Renamed automatic thread']])
  assert.deepEqual(renamed.sessions.map((session) => session.title), ['Nightly packaging', 'Renamed automatic thread'])
})

const lines = (...l: object[]) => l.map((x) => JSON.stringify(x)).join('\n') + '\n'
const user = (text: string, extra: object = {}) => ({ type: 'user', uuid: `u${text.length}`, sessionId: ID, cwd: '/work/app', gitBranch: 'main', timestamp: '2026-11-01T10:00:00Z', message: { role: 'user', content: text }, ...extra })
const reply = (text: string) => ({ type: 'assistant', uuid: `a${text.length}`, sessionId: ID, cwd: '/work/app', gitBranch: 'main', message: { id: 'msg_1', role: 'assistant', content: [{ type: 'text', text }] } })

test('what removing a session says of its conversation: one it has, maybe one, or none', () => {
  assert.equal(conversationOf({ vendor: 'grok', vendorSessionId: 'x' }), 'one')
  // With a conversation of its own, whatever else is known.
  assert.equal(conversationOf({ vendor: 'opencode', vendorSessionId: 'x' }), 'one')
  // Worked here with no ID known, as Antigravity going on with its folder's conversation.
  assert.equal(conversationOf({ vendor: 'antigravity', lastActiveAt: 5 }), 'maybe')
  assert.equal(conversationOf({ vendor: 'antigravity' }), null)
  assert.equal(conversationOf({ vendor: 'shell', lastActiveAt: 5 }), null)
  // OpenCode keeps its own, and the History tab asks it for them.
  assert.equal(conversationOf({ vendor: 'opencode', lastActiveAt: 5 }), 'maybe')
  assert.equal(conversationOf({ vendor: 'copilot', lastActiveAt: 5 }), null)
  assert.deepEqual((['claude', 'codex', 'grok', 'antigravity', 'shell', 'opencode', 'kimi', 'copilot'] as const).map(isHistoryVendor), [true, true, true, true, false, true, true, false])
})

test('a piece of a file is read in whole lines: the head loses its last, the tail its first', () => {
  assert.deepEqual(wholeLines('a\nb\nc', 'head'), ['a', 'b'])
  assert.deepEqual(wholeLines('a\nb\nc', 'tail'), ['b', 'c'])
  assert.deepEqual(wholeLines('a\r\nb\n', 'head', true), ['a', 'b'])
})

test('a Claude Code conversation: its folder and first prompt from the head, its latest title from the tail', () => {
  const text = lines(
    { type: 'last-prompt', leafUuid: 'x', sessionId: ID },
    user('Tidy the README'),
    { type: 'ai-title', aiTitle: 'README cleanup', sessionId: ID },
    reply('Done.'),
    user('And the changelog', { gitBranch: 'docs' }),
    { type: 'custom-title', customTitle: 'Readme tidy', sessionId: ID },
  )
  const c = pastClaudeConversation('/f.jsonl', text, text, true, 5000)!
  assert.deepEqual(c, {
    vendor: 'claude',
    id: ID,
    file: '/f.jsonl',
    cwd: '/work/app',
    branch: 'docs',
    title: 'Readme tidy',
    firstPrompt: 'Tidy the README',
    lastPrompt: 'And the changelog',
    createdAt: Date.parse('2026-11-01T10:00:00Z'),
    updatedAt: 5000,
  })
  // Not renamed: the agent's own title. Untitled: what was asked first.
  const own = lines(user('Tidy the README'), { type: 'ai-title', aiTitle: 'README cleanup', sessionId: ID })
  assert.equal(pastClaudeConversation('/f', own, own, true, 1)?.title, 'README cleanup')
  const none = lines(user('Tidy the README\nplease, all of it'))
  assert.equal(pastClaudeConversation('/f', none, none, true, 1)?.title, 'Tidy the README please, all of it')
})

test('of a long file only both ends are read; a subagent’s lines and a file with nothing asked are passed over', () => {
  const head = lines(user('Rewrite the parser'), reply('Starting.')) + '{"type":"user","cut off'
  const tail = 'cut off"}\n' + lines({ type: 'custom-title', customTitle: 'Parser rewrite', sessionId: ID })
  const c = pastClaudeConversation('/f', head, tail, false, 9)!
  assert.equal(c.title, 'Parser rewrite')
  assert.equal(c.firstPrompt, 'Rewrite the parser')
  // The branch from the head, when the tail names none.
  assert.equal(c.branch, 'main')
  const side = lines(user('A subagent’s task', { isSidechain: true }))
  assert.equal(pastClaudeConversation('/f', side, side, true, 1), null)
  const empty = lines({ type: 'permission-mode', permissionMode: 'default', sessionId: ID })
  assert.equal(pastClaudeConversation('/f', empty, empty, true, 1), null)
})

test('a head that has not said all asks for more of it', () => {
  // Codex's first prompt comes after what it was told first, far into the file.
  const meta = { timestamp: '2026-11-01T10:00:00Z', type: 'session_meta', payload: { id: CODEX_ID, cwd: '/work/app', source: 'cli' } }
  assert.equal(pastHead('codex', lines(meta) + '{"cut', false).done, false)
  assert.equal(pastHead('codex', lines(meta), true).done, true)
})

test('a Codex conversation: from its first line and prompts, named as Codex names it', () => {
  const text = lines(
    { timestamp: '2026-11-01T10:00:00Z', type: 'session_meta', payload: { id: CODEX_ID, cwd: '/work/app', timestamp: '2026-11-01T10:00:00Z', git: { branch: 'feature/x' }, source: 'cli' } },
    { type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'Add a dark mode' }] } },
    { type: 'response_item', payload: { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'On it.' }] } },
  )
  const c = pastCodexConversation('/r.jsonl', text, text, true, 7, new Map([[CODEX_ID, 'Dark mode']]))!
  assert.deepEqual([c.vendor, c.id, c.cwd, c.branch, c.title, c.firstPrompt], ['codex', CODEX_ID, '/work/app', 'feature/x', 'Dark mode', 'Add a dark mode'])
  assert.equal(pastCodexConversation('/r.jsonl', text, text, true, 7)?.title, 'Add a dark mode')
  // Runs no one talked with are left out: `codex exec`, a subagent, a thread Codex runs for itself.
  for (const source of ['exec', { subagent: { parent: 'x' } }, 'internal']) {
    const run = text.replace('"source":"cli"', `"source":${JSON.stringify(source)}`)
    assert.equal(pastCodexConversation('/r', run, run, true, 7), null, JSON.stringify(source))
  }
  const memory = text.replace('"source":"cli"', '"source":"cli","thread_source":"memory_consolidation"')
  assert.equal(pastCodexConversation('/r', memory, memory, true, 7), null)
})

test('what is kept of a file read is short, and gives the same conversation', () => {
  const id = '11111111-1111-4111-8111-111111111111'
  const long = 'Please  look at\nthe settings page. '.repeat(200)
  const head = { id, cwd: '/work/product', branch: 'main', createdAt: 5, first: long, done: true }
  for (const last of ['', long, 'Then the header', `Then ${long}`]) for (const title of ['', 'Settings']) {
    const tail = { id, title, branch: 'fix/page', last }
    const kept = pastKept(head, tail)
    assert.ok(kept.head.first.length <= 240 && kept.tail.last.length <= 240)
    assert.deepEqual(pastConversation('claude', 'a.jsonl', kept.head, kept.tail, 9), pastConversation('claude', 'a.jsonl', head, tail, 9))
  }
})

test('Codex’s names: the latest of each', () => {
  const index = lines({ id: 'a', thread_name: 'First', updated_at: '2026-11-01T00:00:00Z' }, { id: 'a', thread_name: 'Renamed', updated_at: '2026-11-02T00:00:00Z' }, { id: 'b', thread_name: '' })
  assert.deepEqual([...codexThreadNames(index)], [['a', 'Renamed']])
})

test('the details: the first prompt in full, and the latest turns, oldest first', () => {
  const text = lines(user('Tidy the README'), reply('Done.'), user('Thanks'), reply('Any time.'))
  assert.equal(firstPromptOf('claude', text, true), 'Tidy the README')
  assert.deepEqual(latestTurnsOf('claude', text, true, 3), [
    { who: 'agent', text: 'Done.' },
    { who: 'user', text: 'Thanks' },
    { who: 'agent', text: 'Any time.' },
  ])
})

test('found by every word typed, in its title, folder, branch or prompts; and by folder', () => {
  const c = pastClaudeConversation('/f', lines(user('Find the slow query')), lines(user('Find the slow query')), true, 1)!
  assert.equal(pastConversationMatches(c, 'slow QUERY'), true)
  assert.equal(pastConversationMatches(c, 'slow main'), true)
  assert.equal(pastConversationMatches(c, 'slow nothing'), false)
  assert.equal(pastConversationMatches({ ...c, title: 'Cafe\u0301' }, 'caf\u00e9 slow'), true)
  assert.equal(pastConversationMatches({ ...c, title: 'Caf\u00e9' }, 'cafe\u0301'), true)
  assert.equal(pastConversationIn(c, null), true)
  assert.equal(pastConversationIn(c, ['/work']), true)
  assert.equal(pastConversationIn(c, ['/work/ap', '/other']), false)
})

test('resuming: a new session on the conversation, or the one that holds it already', () => {
  const state = createInitialState()
  const c = { vendor: 'claude' as const, id: ID, cwd: '/work/app', title: 'Readme tidy' }
  const made = resumePastConversation(state, c, 's_new')!
  assert.equal(made.existing, false)
  assert.equal(made.session.chatOnly, true)
  assert.equal(made.session.view, 'chat')
  assert.deepEqual(
    (({ id, vendor, cwd, title, vendorSessionId }) => ({ id, vendor, cwd, title, vendorSessionId }))(made.session),
    { id: 's_new', vendor: 'claude', cwd: '/work/app', title: 'Readme tidy', vendorSessionId: ID },
  )
  assert.equal(sessionOfConversation(made.state, 'claude', ID)?.id, 's_new')
  // Held already: that one, never a second; brought back when archived.
  const terminalSettings = { defaultSessionView: 'terminal' as const }
  const terminal = resumePastConversation({ ...state, settings: terminalSettings }, c, 's_terminal')!
  assert.equal(terminal.session.chatOnly, undefined)
  assert.equal(resumePastConversation(state, c, 's_explicit', 'terminal')?.session.chatOnly, undefined)
  const again = resumePastConversation({ ...made.state, settings: terminalSettings }, c, 's_other')!
  assert.deepEqual([again.existing, again.session.id, again.state.sessions.length], [true, 's_new', 1])
  assert.equal(again.session.chatOnly, true)
  const archived: AppState = archiveSession(made.state, 's_new')
  const back = resumePastConversation(archived, c)!
  assert.deepEqual([back.existing, back.session.archived], [true, undefined])
  const backInTerminal = resumePastConversation(archived, c, 's_other', 'terminal')!
  assert.deepEqual([backInTerminal.session.id, backInTerminal.session.chatOnly, backInTerminal.session.view], ['s_new', undefined, undefined])
  // Only a conversation ID of the plain form is taken (it ends up on a command line).
  assert.equal(resumePastConversation(state, { ...c, id: 'x; rm -rf /' }), null)
})

test('going on in a copy: always a new session, that forks the conversation', () => {
  const c = { vendor: 'claude' as const, id: ID, cwd: '/work/app', title: 'Readme tidy' }
  const held = archiveSession(resumePastConversation(createInitialState(), c, 's_held')!.state, 's_held')
  const made = copyPastConversation(held, c, 'Readme tidy (fork)', 's_copy')!
  assert.deepEqual([made.session.id, made.session.title, made.session.forkOf, made.session.vendorSessionId], ['s_copy', 'Readme tidy (fork)', ID, undefined])
  assert.deepEqual([made.session.cwd, made.session.chatOnly], ['/work/app', true])
  assert.deepEqual(made.state.sessions.map((s) => s.id), ['s_held', 's_copy'])
  assert.equal(made.state.sessions[0], held.sessions[0])
  assert.equal(copyPastConversation(held, c, 'Copy', 's_copy', 'terminal')!.session.chatOnly, undefined)
  assert.equal(copyPastConversation(held, { ...c, id: 'x; rm -rf /' }, 'Copy'), null)
})

test('history counts text messages only when the whole transcript is available', () => {
  const answer = reply('Done')
  const sample = lines(user('Help'), { ...answer, message: { ...answer.message, model: 'fixture-model' } })
  assert.deepEqual(pastConversationMetadata('claude', sample, true), { model: 'fixture-model', messageCount: 2 })
  assert.deepEqual(pastConversationMetadata('claude', 'partial\n' + sample, false), { model: 'fixture-model' })
})

// Grok Build 1.0.92: summary.json, and chat_history.jsonl (their other fields left out).
const grokSummary = (extra: Record<string, unknown> = {}) =>
  JSON.stringify({ info: { id: ID, cwd: 'C:\\work\\api' }, created_at: '2026-11-30T08:02:12Z', updated_at: '2026-11-30T08:02:29Z', generated_title: 'Fix the login test', head_branch: 'fix/login', ...extra })
const grokChat = [
  { type: 'system', content: 'You are Grok.' },
  { type: 'user', content: [{ type: 'text', text: '<user_info>\nOS Version: windows\n</user_info>' }] },
  { type: 'user', content: [{ type: 'text', text: '<system-reminder>\nSkills\n</system-reminder>' }], synthetic_reason: 'skills' },
  { type: 'user', content: [{ type: 'text', text: '<user_query>\nWhy does the login test fail?\n</user_query>' }], prompt_index: 0 },
  { type: 'reasoning', summary: [{ type: 'summary_text', text: 'thinking' }] },
  { type: 'assistant', content: 'The token expired.' },
  { type: 'user', content: [{ type: 'text', text: '<user_query>\nFix it\n</user_query>' }], prompt_index: 1 },
  { type: 'assistant', content: 'Done.' },
]
  .map((o) => JSON.stringify(o))
  .join('\n')

test('a Grok Build conversation: its summary names it and its folder, what was said is read past what Grok was told', () => {
  const c = pastGrokConversation('C:\\g\\chat_history.jsonl', grokSummary(), grokChat, true, 1000)
  assert.equal(c?.vendor, 'grok')
  assert.equal(c?.id, ID)
  assert.equal(c?.cwd, 'C:\\work\\api')
  assert.equal(c?.title, 'Fix the login test')
  assert.equal(c?.branch, 'fix/login')
  assert.equal(c?.firstPrompt, 'Why does the login test fail?')
  assert.equal(c?.createdAt, Date.parse('2026-11-30T08:02:12Z'))
  assert.equal(firstPromptOf('grok', grokChat, true), 'Why does the login test fail?')
  assert.deepEqual(latestTurnsOf('grok', grokChat, true), [
    { who: 'user', text: 'Why does the login test fail?' },
    { who: 'agent', text: 'The token expired.' },
    { who: 'user', text: 'Fix it' },
    { who: 'agent', text: 'Done.' },
  ])
  // Untitled, it is called by what was asked first; a run no one talked with (`grok -p`) is none.
  assert.equal(pastGrokConversation('f', grokSummary({ generated_title: '', session_summary: '' }), grokChat, true, 1)?.title, 'Why does the login test fail?')
  assert.equal(pastGrokConversation('f', grokSummary({ session_kind: 'headless' }), grokChat, true, 1), null)
  assert.equal(pastGrokConversation('f', 'not json', grokChat, true, 1), null)
})

// Antigravity CLI 1.5.20: cache/conversation_metadata.json, and brain/<id>/…/transcript.jsonl.
const agyList = JSON.stringify({
  conversations: {
    [ID]: { summary: { ID, Title: '', WorkspaceURIs: ['file:///C:/work/web%20site'], AppDataDir: 'antigravity-cli', UpdatedAt: '2026-11-30T03:29:07Z', Internal: false } },
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa': { summary: { ID: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', WorkspaceURIs: ['file:///home/me/x'], AppDataDir: 'antigravity', Internal: false } },
    'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb': { summary: { ID: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', WorkspaceURIs: ['file:///home/me/x'], AppDataDir: 'antigravity-cli', Internal: true } },
    'cccccccc-cccc-4ccc-8ccc-cccccccccccc': { summary: { ID: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', WorkspaceURIs: [], AppDataDir: 'antigravity-cli' } },
  },
})
const agyTranscript = [
  { step_index: 0, source: 'USER_EXPLICIT', type: 'USER_INPUT', created_at: '2026-11-30T03:28:51Z', content: '<USER_REQUEST>\nAdd a dark theme\n</USER_REQUEST>\n<ADDITIONAL_METADATA>\nlocal time\n</ADDITIONAL_METADATA>' },
  { step_index: 1, source: 'MODEL', type: 'PLANNER_RESPONSE', created_at: '2026-11-30T03:28:52Z', content: '' },
  { step_index: 2, source: 'MODEL', type: 'GENERIC', created_at: '2026-11-30T03:28:53Z', content: 'Created At: …' },
  { step_index: 3, source: 'MODEL', type: 'PLANNER_RESPONSE', created_at: '2026-11-30T03:28:59Z', content: 'Added it.' },
]
  .map((o) => JSON.stringify(o))
  .join('\n')

test('an Antigravity conversation: its CLI lists it with its folder, what was said is in its transcript', () => {
  // Only its CLI's own, none it keeps for itself, none with no folder.
  const listed = antigravityListed(agyList)
  assert.deepEqual(listed, [{ id: ID, cwd: 'C:/work/web site', title: '', updatedAt: Date.parse('2026-11-30T03:29:07Z') }])
  const c = pastAntigravityConversation(listed[0]!, 'C:\\b\\transcript.jsonl', agyTranscript, true, 5)
  assert.equal(c?.vendor, 'antigravity')
  assert.equal(c?.title, 'Add a dark theme')
  assert.equal(c?.firstPrompt, 'Add a dark theme')
  assert.equal(c?.createdAt, Date.parse('2026-11-30T03:28:51Z'))
  assert.equal(c?.updatedAt, Date.parse('2026-11-30T03:29:07Z'))
  assert.deepEqual(latestTurnsOf('antigravity', agyTranscript, true), [
    { who: 'user', text: 'Add a dark theme' },
    { who: 'agent', text: 'Added it.' },
  ])
  // A list it can no longer be read as lists none.
  assert.deepEqual(antigravityListed('{"conversations":"changed"}'), [])
  assert.deepEqual(antigravityListed('garbage'), [])
})

test('a run of a scheduled task is told by the tag at the head of its first message', () => {
  const run = lines(user('<scheduled-task name="nightly-patrol">\nThis is an automated run.\n</scheduled-task>'), reply('Done.'))
  assert.equal(pastClaudeConversation('/f', run, run, true, 1)?.scheduledTask, 'nightly-patrol')
  // A person's conversation, even one that mentions the tag later on, is not one.
  const person = lines(user('Tidy the README'), user('what is <scheduled-task name="x"> for?'))
  assert.equal(pastClaudeConversation('/f', person, person, true, 1)?.scheduledTask, undefined)
  // Nor one whose first message quotes the tag in a sentence.
  const quoted = lines(user('Explain what <scheduled-task name="weekly-docs"> means in this example.'))
  assert.equal(pastClaudeConversation('/f', quoted, quoted, true, 1)?.scheduledTask, undefined)
  // The tag as the start of a text block of the first message counts too.
  const blocks = lines({ type: 'user', uuid: 'b', sessionId: ID, cwd: '/work/app', timestamp: '2026-11-01T10:00:00Z', message: { role: 'user', content: [{ type: 'text', text: '<scheduled-task name="blocks">\nGo.\n</scheduled-task>' }] } })
  assert.equal(pastClaudeConversation('/f', blocks, blocks, true, 1)?.scheduledTask, 'blocks')
  // A tag quoted in a later block of a person's first message is not a start.
  const later = lines({ type: 'user', uuid: 'l', sessionId: ID, cwd: '/work/app', timestamp: '2026-11-01T10:00:00Z', message: { role: 'user', content: [{ type: 'text', text: 'Please explain the following example.' }, { type: 'text', text: '<scheduled-task name="nightly-patrol">Example only.</scheduled-task>' }] } })
  assert.equal(pastClaudeConversation('/f', later, later, true, 1)?.scheduledTask, undefined)
})

test('a conversation another one started is told by the record at its head, and listed under it', () => {
  const PARENT = '33333333-3333-4333-8333-333333333333'
  const record = { type: 'derived-from', sessions: [{ type: 'claude_code_session', id: PARENT, via: 'launch' }] }
  const child = lines(record, user('Do the part'))
  const c = pastClaudeConversation('/f', child, child, true, 1)!
  assert.equal(c.parent, PARENT)
  assert.equal(pastClaudeConversation('/f', lines(user('Plain')), lines(user('Plain')), true, 1)?.parent, undefined)
  // A fork, a clear, a compaction, or another kind of source is not one that started it.
  for (const via of ['fork', 'clear', 'compact']) {
    const other = lines({ type: 'derived-from', sessions: [{ type: 'claude_code_session', id: PARENT, via }] }, user('Carry on'))
    assert.equal(pastClaudeConversation('/f', other, other, true, 1)?.parent, undefined, via)
  }
  const notClaude = lines({ type: 'derived-from', sessions: [{ type: 'other', id: PARENT, via: 'launch' }] }, user('Carry on'))
  assert.equal(pastClaudeConversation('/f', notClaude, notClaude, true, 1)?.parent, undefined)
  const p = { vendor: 'claude' as const, id: PARENT }
  const other = { vendor: 'claude' as const, id: 'x' }
  const kid = { vendor: 'claude' as const, id: 'k', parent: PARENT }
  assert.deepEqual(nestPastConversations([other, kid, p]).map((x) => `${x.child ? '>' : ''}${x.c.id}`), ['x', PARENT, '>k'])
  // One it started in turn is a step further in.
  const grand = { vendor: 'claude' as const, id: 'g', parent: 'k' }
  assert.deepEqual(nestPastConversations([p, grand, kid]).map((x) => `${x.depth}${x.c.id}`), [`0${PARENT}`, '1k', '2g'])
  // Its parent is not in the list: it stays where it is.
  assert.deepEqual(nestPastConversations([other, kid]).map((x) => x.child), [false, false])
})

test('a conversation another one launched is resumed with a note of where it came from', () => {
  const state = createInitialState()
  const PARENT = '33333333-3333-4333-8333-333333333333'
  const base = { vendor: 'claude' as const, id: ID, cwd: '/work/app', title: 'Child' }
  assert.equal(resumePastConversation(state, { ...base, parent: PARENT }, 's_c')!.session.launchedFrom, PARENT)
  assert.equal(resumePastConversation(state, base, 's_c')!.session.launchedFrom, undefined)
  assert.equal(resumePastConversation(state, { ...base, parent: ID }, 's_c')!.session.launchedFrom, undefined)
})

test('the folders of past conversations: newest first, each once, no scheduled runs or agent worktrees', () => {
  const at = (cwd: string, updatedAt: number, scheduledTask?: string) => ({ cwd, updatedAt, ...(scheduledTask ? { scheduledTask } : {}) })
  assert.deepEqual(
    foldersOfConversations([
      at('C:\\work\\api', 1),
      at('C:\\work\\web', 5),
      at('c:/work/api/', 3),
      at('C:\\work\\nightly', 9, 'nightly'),
      at('C:\\work\\api\\.claude\\worktrees\\fix', 8),
      at('', 7),
    ]),
    ['C:\\work\\web', 'c:/work/api/'],
  )
  assert.deepEqual(foldersOfConversations([]), [])
  assert.deepEqual(foldersOfConversations([
    at('/work/App', 1), at('/work/app', 2), at('/work/App/', 3),
    at('/work/a\\b', 4), at('/work/a/b', 5),
  ], 'linux'), ['/work/a/b', '/work/a\\b', '/work/App/', '/work/app'])
  assert.deepEqual(foldersOfConversations([at('/work/App', 1), at('/work/app', 2)], 'darwin'), ['/work/app'])
})

test('the latest turns as of a time leave out what was written after it', () => {
  const text = lines(
    { ...user('Ship it?'), timestamp: '2026-12-01T10:00:00.000Z' }, { ...reply('Yes, shipped.'), timestamp: '2026-12-01T10:01:00.000Z' },
    { type: 'last-prompt' },
    { ...user('An errand from another session'), timestamp: '2026-12-01T10:05:00.000Z' }, { type: 'mode' }, { ...reply('Errand done.'), timestamp: '2026-12-01T10:06:00.000Z' },
    { type: 'session-owner' },
  )
  const until = Date.parse('2026-12-01T10:01:00.500Z')
  assert.deepEqual(latestTurnsOf('claude', text, true, 1, undefined, until), [{ who: 'agent', text: 'Yes, shipped.' }])
  assert.deepEqual(latestTurnsOf('claude', text, true, 1), [{ who: 'agent', text: 'Errand done.' }])
})

test('an answer dated a few ms after the end of its turn still counts, one of the next turn does not', () => {
  const until = Date.parse('2026-12-01T10:01:00.000Z')
  const text = lines(
    { ...user('Ship it?'), timestamp: '2026-12-01T09:59:00.000Z' }, { ...reply('Earlier answer.'), timestamp: '2026-12-01T09:59:30.000Z' },
    { ...user('Ship it now?'), timestamp: '2026-12-01T10:00:50.000Z' }, { ...reply('Yes, shipped.'), timestamp: '2026-12-01T10:01:00.005Z' },
  )
  assert.deepEqual(latestTurnsOf('claude', text, true, 1, undefined, until), [{ who: 'agent', text: 'Yes, shipped.' }])
  // The next question came a moment later, and so did its answer.
  const next = lines(
    { ...user('Ship it?'), timestamp: '2026-12-01T09:59:00.000Z' }, { ...reply('Earlier answer.'), timestamp: '2026-12-01T09:59:30.000Z' },
    { ...user('And now?'), timestamp: '2026-12-01T10:01:00.200Z' }, { ...reply('Next answer.'), timestamp: '2026-12-01T10:01:00.400Z' },
  )
  assert.deepEqual(latestTurnsOf('claude', next, true, 1, undefined, until), [{ who: 'agent', text: 'Earlier answer.' }])
  // A line with no time of its own (a file-history snapshot) after the question changes nothing.
  const snap = lines(
    { ...user('Ship it?'), timestamp: '2026-12-01T09:59:00.000Z' }, { ...reply('Earlier answer.'), timestamp: '2026-12-01T09:59:30.000Z' },
    { ...user('And now?'), timestamp: '2026-12-01T10:01:00.200Z' }, { type: 'file-history-snapshot' }, { ...reply('Next answer.'), timestamp: '2026-12-01T10:01:00.400Z' },
  )
  assert.deepEqual(latestTurnsOf('claude', snap, true, 1, undefined, until), [{ who: 'agent', text: 'Earlier answer.' }])
  // Past the slack, nothing is let in.
  const late = lines({ ...user('Q'), timestamp: '2026-12-01T10:00:00.000Z' }, { ...reply('Too late.'), timestamp: '2026-12-01T10:01:02.000Z' })
  assert.deepEqual(latestTurnsOf('claude', late, true, 1, undefined, until), [{ who: 'user', text: 'Q' }])
})

test('a conversation no command resumes opens as a chat even where terminals are the default', () => {
  const state = { ...createInitialState(), settings: { defaultSessionView: 'terminal' as const } }
  const id = 'session_0b7c3f4e-1d2a-4c5b-9e8f-0a1b2c3d4e5f'
  const kimi = resumePastConversation(state, { vendor: 'kimi', id, cwd: '/w', title: 'Plan' })!
  assert.equal(kimi.session.chatOnly, true)
  assert.equal(kimi.session.vendorSessionId, id)
  const opencode = resumePastConversation(state, { vendor: 'opencode', id: 'ses_abc', cwd: '/w', title: 'Plan' })!
  assert.equal(opencode.session.chatOnly, undefined)
})

test('what was told of the work on the way is not one of the last turns, nor counted as a message', () => {
  const said = (content: object[], more = {}) => JSON.stringify({ type: 'assistant', uuid: String(Math.random()), ...more, message: { content } })
  const text = [
    JSON.stringify({ type: 'user', uuid: 'u', message: { role: 'user', content: 'Go' } }),
    said([{ type: 'text', text: 'Done.' }]),
    said([{ type: 'thinking', thinking: 'Checking once more.' }], { thinkingDisplay: 'updates' }),
  ].join('\n') + '\n'
  assert.deepEqual(latestTurnsOf('claude', text, true, 1), [{ who: 'agent', text: 'Done.' }])
  assert.equal(pastConversationMetadata('claude', text, true).messageCount, 2)
})

test('a conversation is listed under the name its session was given, and found by its own title too', () => {
  const c = pastClaudeConversation('/f', lines(user('Find the slow query')), lines(user('Find the slow query')), true, 1)!
  const session = (more: object) => ({ id: 's', vendor: 'claude' as const, cwd: '/work/app', title: 'Reports', titleSince: 5, createdAt: 1, vendorSessionId: c.id, ...more })
  const listed = (...sessions: object[]) => withSessionNames([c], sessionNames(sessions.map(session), (s) => s.id === 'bot'))[0]!
  assert.equal(listed({}).title, 'Reports')
  assert.equal(pastConversationMatches(listed({}), 'reports'), true)
  assert.equal(pastConversationMatches(listed({}), 'slow query'), true)
  // Named after its first words were taken for a name, or put away since.
  assert.equal(listed({ titleTracksClaude: true }).title, 'Reports')
  assert.equal(listed({ archived: true }).title, 'Reports')
  assert.equal(listed({}, { id: 's2', title: 'Older', archived: true }).title, 'Reports')
  // A bot's conversations all start under its name, which tells none of them apart; one renamed since is.
  assert.equal(listed({ id: 'bot', createdAt: 5, titleSince: 5, archived: true }), c)
  assert.equal(listed({ id: 'bot', createdAt: 5, titleSince: 6 }).title, 'Reports')
  // No name anyone gave.
  for (const more of [{ titleSince: undefined }, { titleSince: undefined, titleTracksClaude: true }, { vendorSessionId: 'other' }, { draft: true }]) assert.equal(listed(more), c, JSON.stringify(more))
})
