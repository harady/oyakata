import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  archiveSession,
  codexThreadNames,
  createInitialState,
  firstPromptOf,
  latestTurnsOf,
  pastClaudeConversation,
  pastCodexConversation,
  pastConversationIn,
  pastConversationMatches,
  pastHead,
  resumePastConversation,
  sessionOfConversation,
  wholeLines,
  type AppState,
} from './index.ts'

const ID = '11111111-1111-4111-8111-111111111111'
const CODEX_ID = '22222222-2222-4222-8222-222222222222'
const lines = (...l: object[]) => l.map((x) => JSON.stringify(x)).join('\n') + '\n'
const user = (text: string, extra: object = {}) => ({ type: 'user', uuid: `u${text.length}`, sessionId: ID, cwd: '/work/app', gitBranch: 'main', timestamp: '2026-11-01T10:00:00Z', message: { role: 'user', content: text }, ...extra })
const reply = (text: string) => ({ type: 'assistant', uuid: `a${text.length}`, sessionId: ID, cwd: '/work/app', gitBranch: 'main', message: { id: 'msg_1', role: 'assistant', content: [{ type: 'text', text }] } })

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
  assert.equal(pastConversationIn(c, null), true)
  assert.equal(pastConversationIn(c, ['/work']), true)
  assert.equal(pastConversationIn(c, ['/work/ap', '/other']), false)
})

test('resuming: a new session on the conversation, or the one that holds it already', () => {
  const state = createInitialState()
  const c = { vendor: 'claude' as const, id: ID, cwd: '/work/app', title: 'Readme tidy' }
  const made = resumePastConversation(state, c, 's_new')!
  assert.equal(made.existing, false)
  assert.deepEqual(
    (({ id, vendor, cwd, title, vendorSessionId }) => ({ id, vendor, cwd, title, vendorSessionId }))(made.session),
    { id: 's_new', vendor: 'claude', cwd: '/work/app', title: 'Readme tidy', vendorSessionId: ID },
  )
  assert.equal(sessionOfConversation(made.state, 'claude', ID)?.id, 's_new')
  // Held already: that one, never a second; brought back when archived.
  const again = resumePastConversation(made.state, c, 's_other')!
  assert.deepEqual([again.existing, again.session.id, again.state.sessions.length], [true, 's_new', 1])
  const archived: AppState = archiveSession(made.state, 's_new')
  const back = resumePastConversation(archived, c)!
  assert.deepEqual([back.existing, back.session.archived], [true, undefined])
  // Only a conversation ID of the plain form is taken (it ends up on a command line).
  assert.equal(resumePastConversation(state, { ...c, id: 'x; rm -rf /' }), null)
})
