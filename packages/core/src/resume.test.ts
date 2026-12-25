import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  addSession,
  claudeLeftFiles,
  claudeTrackedFile,
  claudeWorktreeLine,
  continueInTerminal,
  conversationIdFromHook,
  createInitialState,
  parseCodexSessionMeta,
  parseState,
  pickCodexSession,
  planLaunch,
  sameFolder,
  setVendorSessionId,
  VENDORS,
  type Session,
} from './index.ts'

const ID = '6f1e2d3c-4b5a-4987-8765-0123456789ab'
const NEW = '01a2107d-e304-7431-b729-441c8a4ce22a'

function session(vendor: Session['vendor'], vendorSessionId?: string): Session {
  return { id: 's_1', vendor, cwd: '/w', title: 't', createdAt: 0, ...(vendorSessionId ? { vendorSessionId } : {}) }
}

test('a session with a known conversation resumes it', () => {
  assert.deepEqual(planLaunch(session('claude', ID), NEW), { command: `claude --resume ${ID}`, resumed: true })
  assert.deepEqual(planLaunch(session('codex', ID), NEW), { command: `codex resume ${ID}`, resumed: true })
  assert.deepEqual(planLaunch(session('grok', ID), NEW), { command: `grok --resume ${ID}`, resumed: true })
})

test('a new session starts fresh; only Grok gets an ID up front', () => {
  assert.deepEqual(planLaunch(session('claude'), NEW), { command: 'claude', resumed: false })
  assert.deepEqual(planLaunch(session('codex'), NEW), { command: 'codex', resumed: false })
  assert.deepEqual(planLaunch(session('grok'), NEW), { command: `grok --session-id ${NEW}`, resumed: false, assignedId: NEW })
  assert.deepEqual(planLaunch(session('shell', ID), NEW), { command: '', resumed: false })
})

test('anything that is not a plain ID never reaches the command line', () => {
  const evil = `${ID}; rm -rf ~`
  assert.equal(planLaunch(session('claude', evil), NEW).command, 'claude')
  assert.equal(planLaunch(session('grok'), 'not-a-uuid').command, 'grok')
  assert.equal(setVendorSessionId(createInitialState(), 's_1', evil).sessions.length, 0)
  const raw = { ...createInitialState(), sessions: [session('claude', evil)] }
  assert.equal(parseState(raw)!.sessions[0]!.vendorSessionId, undefined)
  const ok = { ...createInitialState(), sessions: [session('claude', ID)] }
  assert.equal(parseState(ok)!.sessions[0]!.vendorSessionId, ID)
})

test('only hooks that follow a prompt prove a Claude conversation exists', () => {
  assert.equal(conversationIdFromHook({ name: 'UserPromptSubmit', vendorSessionId: ID }), ID)
  assert.equal(conversationIdFromHook({ name: 'Stop', vendorSessionId: ID }), ID)
  assert.equal(conversationIdFromHook({ name: 'Notification', notificationType: 'idle_prompt', vendorSessionId: ID }), null)
  assert.equal(conversationIdFromHook({ name: 'SessionEnd', vendorSessionId: ID }), null)
  assert.equal(conversationIdFromHook({ name: 'Stop' }), null)
})

test('setVendorSessionId stores, replaces and forgets', () => {
  const { state, session: s } = addSession(createInitialState(), { vendor: 'claude', cwd: '/w' })
  const stored = setVendorSessionId(state, s.id, ID)
  assert.equal(stored.sessions[0]!.vendorSessionId, ID)
  assert.equal(setVendorSessionId(stored, s.id, ID), stored, 'no change keeps the same object')
  assert.equal(setVendorSessionId(stored, s.id, NEW).sessions[0]!.vendorSessionId, NEW)
  assert.equal('vendorSessionId' in setVendorSessionId(stored, s.id, null).sessions[0]!, false)
})

test('an agent whose chat is experimental keeps the chat ID across restarts without sharing it with a terminal', () => {
  const agents = VENDORS.filter((v) => v.chat && v.experimentalChat)
  assert.ok(agents.length >= 10)
  for (const { id, command } of agents) {
    const chat = { ...session(id, ID), chatOnly: true as const }
    const saved = parseState({ ...createInitialState(), sessions: [chat] })!
    assert.equal(saved.sessions[0]?.vendorSessionId, ID, id)
    assert.equal(saved.sessions[0]?.chatOnly, true, id)
    assert.equal(continueInTerminal(saved, chat.id), null, id)
    assert.deepEqual(planLaunch(session(id), NEW), { command, resumed: false }, id)
  }
})

test('an agent spoken to only over ACP keeps an ID of its own form through a restart', () => {
  // The ones the app resumes or reads by ID on their own terms have tests of their own.
  const ownForm = new Set<string>(['claude', 'codex', 'grok', 'antigravity', 'opencode', 'shell'])
  const vendors = [...VENDORS.map((v) => v.id).filter((id) => !ownForm.has(id)), 'custom-my-agent' as const]
  for (const known of ['copilot', 'kimi', 'qwen', 'goose']) assert.ok(vendors.some((v) => v === known), known)
  const ids = [ID, `session_${ID}`, `ses_${ID}`, '20260101_1', 'thread:42.a-b', '7']
  for (const vendor of vendors) {
    for (const id of ids) {
      const { state, session: s } = addSession(createInitialState(), { vendor, cwd: '/w' })
      const saved = setVendorSessionId(state, s.id, id)
      assert.equal(parseState(saved)?.sessions[0]?.vendorSessionId, id, `${vendor} ${id}`)
      for (const invalid of ['', '-flag', 'one two', 'a/b', 'x'.repeat(129)]) {
        assert.equal(setVendorSessionId(saved, s.id, invalid), saved, `${vendor} ${invalid}`)
      }
    }
  }
})

test('only OpenCode takes an OpenCode ID among the agents it resumes by command', () => {
  const { state, session: s } = addSession(createInitialState(), { vendor: 'opencode', cwd: '/w' })
  const id = 'ses_123abcABC'
  const saved = setVendorSessionId(state, s.id, id)
  assert.equal(parseState(saved)?.sessions[0]?.vendorSessionId, id)
  for (const invalid of ['ses_', 'ses_1/other', 'ses_one two', ID]) {
    assert.equal(setVendorSessionId(saved, s.id, invalid), saved)
  }
  const other = addSession(createInitialState(), { vendor: 'claude', cwd: '/w' })
  assert.equal(setVendorSessionId(other.state, other.session.id, id), other.state)
})

test('OpenCode opens a separate, validated copy when continuing a chat in a terminal', () => {
  const chat = { ...session('opencode', 'ses_original'), chatOnly: true as const }
  const state = { ...createInitialState(), sessions: [chat] }
  for (const copy of [undefined, 'ses_original', 'ses_other --flag', ID]) {
    assert.equal(continueInTerminal(state, chat.id, 's_term', copy), null)
  }
  const moved = continueInTerminal(state, chat.id, 's_term', 'ses_copy')!
  assert.equal(moved.state.sessions[0]?.vendorSessionId, 'ses_original')
  assert.deepEqual(planLaunch(moved.session, NEW), { command: 'opencode --session ses_copy', resumed: true })
  assert.equal(planLaunch(session('opencode', 'ses_bad --flag'), NEW).command, 'opencode')
})

test('Codex session files are matched to the launch that created them', () => {
  const line = JSON.stringify({
    timestamp: '2026-01-02T03:04:06.000Z',
    type: 'session_meta',
    payload: { id: NEW, cwd: 'C:\\Work\\API', timestamp: '2026-01-02T03:04:05.000Z' },
  })
  const meta = parseCodexSessionMeta(line)
  assert.deepEqual(meta, { id: NEW, cwd: 'C:\\Work\\API', startedAt: Date.parse('2026-01-02T03:04:05.000Z') })
  assert.equal(parseCodexSessionMeta('{"type":"response_item"}'), null)
  assert.equal(parseCodexSessionMeta('not json'), null)

  const launch = { cwd: 'c:/work/api/', startedAt: Date.parse('2026-01-02T03:04:04.000Z') }
  const older = { id: ID, cwd: 'C:\\Work\\API', startedAt: launch.startedAt - 60_000 }
  const elsewhere = { id: ID, cwd: 'C:\\Work\\docs', startedAt: launch.startedAt + 1000 }
  assert.equal(pickCodexSession([older, elsewhere, meta!], launch, new Set(), 'win32')?.id, NEW)
  assert.equal(pickCodexSession([meta!], launch, new Set([NEW]), 'win32'), null, 'taken by another session')
  assert.equal(pickCodexSession([meta!], launch, new Set(), 'linux'), null, 'case matters outside Windows')
})

test('sameFolder ignores slashes, trailing separators and (on Windows) case', () => {
  assert.ok(sameFolder('C:\\a\\B\\', 'c:/a/b', 'win32'))
  assert.ok(!sameFolder('/a/B', '/a/b', 'darwin'))
})

test('a worktree Claude entered by itself is told from its conversation', () => {
  const line = (worktreeSession: unknown) => JSON.stringify({ type: 'worktree-state', sessionId: ID, ...(worktreeSession === undefined ? {} : { worktreeSession }) })
  assert.equal(claudeWorktreeLine(line({ worktreePath: '/w/.claude/worktrees/a' })), true)
  assert.equal(claudeWorktreeLine(line(null)), false)
  assert.equal(claudeWorktreeLine(line(undefined)), false)
  assert.equal(claudeWorktreeLine(JSON.stringify({ type: 'user', message: { content: 'about "worktree-state" records' } })), null)
  assert.equal(claudeWorktreeLine('{"type":"worktree-state"'), null)
})

test('files Claude Code left as they are by a rewind are told from what it printed', () => {
  assert.equal(claudeLeftFiles(`Files rewound to state at message ${NEW}`), false)
  assert.equal(claudeLeftFiles(`Files rewound to state at message ${NEW}\nWarning: 1 tracked path was skipped: its directory changed`), true)
  assert.equal(claudeLeftFiles(`Files rewound to state at message ${NEW}\nWarning: 12 tracked paths were skipped: their directory changed`), true)
})

test('a conversation names the files Claude Code can put back', () => {
  const backup = (realParentDir?: string) => ({ backupFileName: 'x@v1', version: 1, backupTime: '2026-12-25T10:00:00.000Z', ...(realParentDir ? { realParentDir } : {}) })
  const line = (entry: object) => JSON.stringify(entry)
  assert.deepEqual(
    claudeTrackedFile(line({ type: 'file-history-snapshot', messageId: 'm', snapshot: { messageId: 'm', trackedFileBackups: { 'a.txt': backup('/w'), 'sub/b.txt': backup() } }, isSnapshotUpdate: false })),
    [{ path: 'a.txt', parent: '/w' }, { path: 'sub/b.txt' }],
  )
  assert.deepEqual(claudeTrackedFile(line({ type: 'file-history-delta', messageId: 'm', trackingPath: '/other/c.txt', backup: backup('/other') })), [{ path: '/other/c.txt', parent: '/other' }])
  // Said in a message, or in a form not known, it names nothing.
  for (const other of [line({ type: 'user', message: { content: '{"type":"file-history-delta"}' } }), line({ type: 'file-history-snapshot' }), line({ type: 'file-history-delta', trackingPath: 1 }), '{"type":"file-history-snap', '']) assert.deepEqual(claudeTrackedFile(other), [])
})
