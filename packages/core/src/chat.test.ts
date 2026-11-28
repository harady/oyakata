import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  addSession,
  chatInput,
  latestTodos,
  parseTodos,
  chatPastes,
  terminalDropPastes,
  isImageFile,
  createInitialState,
  parseClaudeTranscriptLine,
  parseState,
  reduceChat,
  sessionEnv,
  setSessionView,
  toolSummary,
  unshownMessages,
  type ChatEntry,
} from './index.ts'

const line = (o: object) => JSON.stringify(o)
const read = (...objs: object[]) => reduceChat([], objs.flatMap((o) => parseClaudeTranscriptLine(line(o))))

test('a plain conversation becomes user and assistant messages', () => {
  const items = read(
    { type: 'user', uuid: 'u1', message: { role: 'user', content: 'Add a table of contents' } },
    { type: 'assistant', uuid: 'a1', message: { content: [{ type: 'thinking', thinking: 'hm' }, { type: 'text', text: 'Done. | a | b |' }] } },
  )
  assert.deepEqual(items, [
    { kind: 'user', id: 'u1', text: 'Add a table of contents', images: [] },
    { kind: 'text', id: 'a1:1', text: 'Done. | a | b |' },
  ])
})

test('a tool call gets its result, matched by ID', () => {
  const items = read(
    { type: 'assistant', uuid: 'a1', message: { content: [{ type: 'tool_use', id: 'toolu_1', name: 'Read', input: { file_path: '/w/README.md' } }] } },
    { type: 'user', uuid: 'u2', message: { content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: [{ type: 'text', text: '# Title' }] }] } },
    { type: 'assistant', uuid: 'a2', message: { content: [{ type: 'tool_use', id: 'toolu_2', name: 'Bash', input: { command: 'rm x', description: 'Remove x' } }] } },
    { type: 'user', uuid: 'u3', message: { content: [{ type: 'tool_result', tool_use_id: 'toolu_2', content: 'denied', is_error: true }] } },
  )
  assert.deepEqual(items, [
    { kind: 'tool', id: 'toolu_1', name: 'Read', summary: '/w/README.md', result: '# Title', isError: false },
    { kind: 'tool', id: 'toolu_2', name: 'Bash', summary: 'Remove x', result: 'denied', isError: true },
  ])
})

test('subagents, bookkeeping and injected text are left out', () => {
  const items = read(
    { type: 'user', uuid: 's', isSidechain: true, message: { content: 'subagent prompt' } },
    { type: 'user', uuid: 'm', isMeta: true, message: { content: 'meta' } },
    { type: 'attachment', uuid: 'x' },
    { type: 'user', uuid: 'r', message: { content: [{ type: 'text', text: '<system-reminder>be nice</system-reminder>' }] } },
    { type: 'user', uuid: 'o', message: { content: '<local-command-stdout></local-command-stdout>' } },
    { type: 'system', uuid: 'e', subtype: 'local_command', content: '<local-command-stdout>  </local-command-stdout>' },
    { type: 'system', uuid: 'h', subtype: 'stop_hook_summary', content: 'hooks ran' },
  )
  assert.deepEqual(items, [])
  assert.deepEqual(parseClaudeTranscriptLine('not json'), [])
  assert.deepEqual(parseClaudeTranscriptLine('{"type":"user","message":{"content":42}}'), [])
})

test('slash commands and interruptions read as what happened', () => {
  const items = read(
    { type: 'user', uuid: 'c', message: { content: '<command-name>/model</command-name>\n<command-args>opus</command-args>' } },
    { type: 'user', uuid: 'i', message: { content: [{ type: 'text', text: '[Request interrupted by user]' }] } },
  )
  assert.deepEqual(items, [
    { kind: 'user', id: 'c', text: '/model opus', images: [] },
    { kind: 'notice', id: 'i', text: 'Interrupted' },
  ])
})

test('a command the agent runs itself shows with what it printed, as recorded by newer and older versions', () => {
  // Newer: the command and its result are system lines.
  const newer = read(
    { type: 'system', uuid: 'c', subtype: 'local_command', content: '<command-name>/rename</command-name>\n            <command-message>rename</command-message>\n            <command-args>docs review</command-args>' },
    { type: 'system', uuid: 'o', subtype: 'local_command', content: '<local-command-stdout>Session renamed to: docs review</local-command-stdout>' },
  )
  assert.deepEqual(newer, [
    { kind: 'user', id: 'c', text: '/rename docs review', images: [] },
    { kind: 'command-output', id: 'o', text: 'Session renamed to: docs review', isError: false },
  ])
  // Older: user turns, after a caveat line that is left out.
  const older = read(
    { type: 'user', uuid: 'k', isMeta: true, message: { content: '<local-command-caveat>Caveat: …</local-command-caveat>' } },
    { type: 'user', uuid: 'c', message: { content: '<command-name>/model</command-name>\n<command-args>opus</command-args>' } },
    { type: 'user', uuid: 'o', message: { content: '<local-command-stdout>Set model to \x1b[1mopus\x1b[22m</local-command-stdout>' } },
    { type: 'user', uuid: 'e', message: { content: '<local-command-stderr>Unknown model: x</local-command-stderr>' } },
  )
  assert.deepEqual(older, [
    { kind: 'user', id: 'c', text: '/model opus', images: [] },
    { kind: 'command-output', id: 'o', text: 'Set model to opus', isError: false },
    { kind: 'command-output', id: 'e', text: 'Unknown model: x', isError: true },
  ])
})

test('text pasted into the prompt is shown without its tags, apart from what was typed around it', () => {
  const paste = (id: string, text: string) => `<pasted_content id="${id}">\n${text}\n</pasted_content id="${id}">\n`
  const items = read(
    // All one paste, as a message sent from the chat's box: plain text.
    { type: 'user', uuid: 'a', origin: { kind: 'human' }, message: { role: 'user', content: `\n\n${paste('d92b', 'line one\nline two')}` } },
    // Typed words around a paste: parts.
    { type: 'user', uuid: 'b', message: { role: 'user', content: [{ type: 'text', text: `Why does this fail?\n\n${paste('4a50', 'Error: x\n  at y')}Any idea?` }] } },
    // A queued message, recorded as an attachment.
    { type: 'attachment', uuid: 'c', attachment: { type: 'queued_command', prompt: paste('fec7', 'later'), commandMode: 'prompt', origin: { kind: 'human' } } },
  )
  assert.deepEqual(items, [
    { kind: 'user', id: 'a', text: 'line one\nline two', images: [] },
    {
      kind: 'user',
      id: 'b',
      text: 'Why does this fail?\n\nError: x\n  at y\n\nAny idea?',
      images: [],
      parts: [
        { text: 'Why does this fail?', pasted: false },
        { text: 'Error: x\n  at y', pasted: true },
        { text: 'Any idea?', pasted: false },
      ],
    },
    { kind: 'user', id: 'c', text: 'later', images: [] },
  ])
})

test('turns Claude Code starts itself, such as task notifications, are not shown as the user’s', () => {
  const items = read(
    { type: 'user', uuid: 'n', origin: { kind: 'task-notification' }, message: { role: 'user', content: '<task-notification>\n<task-id>b1</task-id>\n<status>completed</status>\n</task-notification>' } },
    { type: 'user', uuid: 's', origin: { kind: 'task-notification', subkind: 'scheduled-trigger' }, message: { role: 'user', content: '<scheduled-task name="patrol">\nThis is an automated run.\n</scheduled-task>' } },
    { type: 'user', uuid: 'h', origin: { kind: 'human' }, message: { role: 'user', content: 'Mine' } },
  )
  assert.deepEqual(items, [{ kind: 'user', id: 'h', text: 'Mine', images: [] }])
})

test('pasted images are shown; anything that is not a plain image is dropped', () => {
  const items = read({
    type: 'user',
    uuid: 'p',
    message: {
      content: [
        { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'iVBORw0KGgo=' } },
        { type: 'image', source: { type: 'base64', media_type: 'image/svg+xml', data: 'PHN2Zz4=' } },
        { type: 'image', source: { type: 'base64', media_type: 'image/png', data: '"><script>' } },
        { type: 'text', text: 'What is this?' },
      ],
    },
  })
  assert.deepEqual(items, [{ kind: 'user', id: 'p', text: 'What is this?', images: ['data:image/png;base64,iVBORw0KGgo='] }])
})

test('a message sent while the agent was working is shown when the agent takes it in', () => {
  const queued = (uuid: string, attachment: object) => ({ type: 'attachment', uuid, isSidechain: false, attachment })
  const items = read(
    { type: 'queue-operation', operation: 'enqueue', content: 'Also check the docs' },
    queued('q1', { type: 'queued_command', prompt: 'Also check the docs', commandMode: 'prompt', origin: { kind: 'human' } }),
    queued('q2', { type: 'queued_command', prompt: [{ type: 'text', text: 'And the tests' }], commandMode: 'prompt', origin: { kind: 'human' } }),
    queued('q3', { type: 'queued_command', prompt: 'Older files have no origin', commandMode: 'prompt' }),
    // Not the user's: a finished background task, and a message from another session.
    queued('n1', { type: 'queued_command', prompt: '<task-notification>done</task-notification>', commandMode: 'task-notification' }),
    queued('p1', { type: 'queued_command', prompt: 'from a peer', commandMode: 'prompt', origin: { kind: 'peer' } }),
    queued('s1', { type: 'skill_listing', content: 'skills' }),
  )
  assert.deepEqual(items, [
    { kind: 'user', id: 'q1', text: 'Also check the docs', images: [] },
    { kind: 'user', id: 'q2', text: 'And the tests', images: [] },
    { kind: 'user', id: 'q3', text: 'Older files have no origin', images: [] },
  ])
})

test('a sent message waits above the message box until the conversation shows it', () => {
  const items = read(
    { type: 'user', uuid: 'u1', message: { content: 'Fix the build' } },
    { type: 'user', uuid: 'u2', message: { content: 'Fix the build' } },
  )
  const sent = [
    // Sent again after u1 was shown: only u2 counts for it.
    { id: 1, text: 'Fix the build', before: ['u1'] },
    { id: 2, text: 'Fix the build', before: ['u1'] },
    { id: 3, text: 'Also   the docs\n', before: [] },
  ]
  assert.deepEqual(unshownMessages(sent, items).map((m) => m.id), [2, 3])
  const later = reduceChat(items, parseClaudeTranscriptLine(line({ type: 'user', uuid: 'u3', message: { content: 'Also the docs' } })))
  assert.deepEqual(unshownMessages(sent, later).map((m) => m.id), [2])
})

test('reading the same lines twice does not repeat them', () => {
  const entries: ChatEntry[] = parseClaudeTranscriptLine(line({ type: 'user', uuid: 'u1', message: { content: 'hi' } }))
  const once = reduceChat([], entries)
  assert.equal(reduceChat(once, entries).length, 1)
})

test('long tool output is cut, and summaries stay on one line', () => {
  const items = read(
    { type: 'assistant', uuid: 'a', message: { content: [{ type: 'tool_use', id: 't', name: 'Bash', input: { command: 'echo 1\necho 2' } }] } },
    { type: 'user', uuid: 'u', message: { content: [{ type: 'tool_result', tool_use_id: 't', content: 'x'.repeat(5000) }] } },
  )
  const tool = items[0]!
  assert.equal(tool.kind === 'tool' && tool.summary, 'echo 1')
  assert.ok(tool.kind === 'tool' && tool.result!.length < 4100 && tool.result!.endsWith('(1000 more characters)'))
  assert.equal(toolSummary('Grep', { pattern: 'TODO' }), 'TODO')
  assert.equal(toolSummary('Unknown', {}), '')
})

test('the message box text cannot press keys or end a paste early', () => {
  assert.equal(chatInput('line 1\r\nline 2'), 'line 1\nline 2')
  assert.equal(chatInput('a\x1b[201~b\x03\tc'), 'a[201~b\tc')
  assert.equal(chatInput('  \n '), null)
})

test('the chat view is kept per session, for vendors that have one', () => {
  let { state, session } = addSession(createInitialState(), { vendor: 'claude', cwd: '/w' })
  state = setSessionView(state, session.id, 'chat')
  assert.equal(parseState(JSON.parse(JSON.stringify(state)))!.sessions[0]!.view, 'chat')
  state = setSessionView(state, session.id, 'terminal')
  assert.equal('view' in state.sessions[0]!, false)
  const grok = addSession(state, { vendor: 'grok', cwd: '/w' })
  assert.equal(setSessionView(grok.state, grok.session.id, 'chat').sessions[1]!.view, undefined)
})

test('sessions do not inherit a parent Claude Code session', () => {
  const env = sessionEnv({ PATH: '/bin', CLAUDECODE: '1', CLAUDE_CODE_CHILD_SESSION: '1', CLAUDE_CODE_USE_BEDROCK: '1', EMPTY: undefined })
  assert.deepEqual(env, { PATH: '/bin', CLAUDE_CODE_USE_BEDROCK: '1' })
})

test('attachments: Claude Code gets each image in its own paste, other files and Codex get paths in the text', () => {
  const shot = { path: 'C:\\tmp\\shot.png', image: true }
  const notes = { path: 'C:\\work\\notes.md', image: false }
  assert.deepEqual(chatPastes('claude', 'What is wrong here?', [shot, notes]), ['C:\\tmp\\shot.png', 'C:\\work\\notes.md\nWhat is wrong here?'])
  assert.deepEqual(chatPastes('claude', '', [shot]), ['C:\\tmp\\shot.png'])
  assert.deepEqual(chatPastes('codex', 'Look', [shot, notes]), ['C:\\tmp\\shot.png\nC:\\work\\notes.md\nLook'])
  assert.deepEqual(chatPastes('claude', '  ', []), [])
  assert.equal(isImageFile('Screenshot 2026-11-29.PNG'), true)
  assert.equal(isImageFile('photo.jpeg'), true)
  assert.equal(isImageFile('diagram.svg'), false)
})

test('a sent message with an image matches the conversation, which marks the image in the text', () => {
  const items = read({ type: 'user', uuid: 'u9', message: { content: [{ type: 'text', text: '[Image #1] What is wrong here?' }] } })
  assert.deepEqual(unshownMessages([{ id: 1, text: 'What is wrong here?', before: [] }], items), [])
})

test('a sent message with files matches the conversation, which puts the paths first', () => {
  const items = read({ type: 'user', uuid: 'u10', message: { content: 'C:\\tmp\\shot.png\nWhat is wrong here?' } })
  assert.deepEqual(unshownMessages([{ id: 1, text: 'What is wrong here?', files: 1, before: [] }], items), [])
})

test('files dropped on a terminal: paths quoted when they have spaces, images on their own for Claude Code', () => {
  const shot = { path: 'C:\\My Shots\\a.png', image: true }
  const plain = { path: 'C:\\tmp\\b.png', image: true }
  const notes = { path: 'C:\\work\\notes.md', image: false }
  assert.deepEqual(terminalDropPastes('claude', [shot, plain, notes]), ['"C:\\My Shots\\a.png"', 'C:\\tmp\\b.png', 'C:\\work\\notes.md '])
  assert.deepEqual(terminalDropPastes('codex', [shot, notes]), ['"C:\\My Shots\\a.png" C:\\work\\notes.md '])
  assert.deepEqual(terminalDropPastes('shell', []), [])
})

test('a task list is read from Claude Code and Codex calls, and the latest one is the one shown', () => {
  const items = read(
    { type: 'assistant', uuid: 'p1', message: { content: [{ type: 'tool_use', id: 'todo1', name: 'TodoWrite', input: { todos: [{ content: 'Read the code', status: 'completed', activeForm: 'Reading' }, { content: 'Fix the bug', status: 'in_progress' }, { content: 'Run the tests', status: 'pending' }] } }] } },
  )
  const tool = items[0]
  assert.ok(tool && tool.kind === 'tool')
  assert.deepEqual(tool.todos, [
    { text: 'Read the code', status: 'completed' },
    { text: 'Fix the bug', status: 'in_progress' },
    { text: 'Run the tests', status: 'pending' },
  ])
  assert.equal(tool.summary, '1 of 3 done')
  assert.deepEqual(parseTodos({ plan: [{ step: 'Look around', status: 'completed' }, { step: 'Write it', status: 'weird' }] }), [
    { text: 'Look around', status: 'completed' },
    { text: 'Write it', status: 'pending' },
  ])
  assert.equal(parseTodos({ todos: [] }), undefined)
  assert.equal(latestTodos(items)?.length, 3)
  assert.equal(latestTodos([]), null)
})
