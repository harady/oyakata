import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  addSession,
  answerAsks,
  chatInput,
  contextReportStart,
  latestTodos,
  parseTodos,
  chatPastes,
  picturesByPath,
  withoutLines,
  terminalDropPastes,
  isImageFile,
  createInitialState,
  parseClaudeTranscriptLine,
  beginCompaction,
  isCompactCommand,
  parseState,
  reduceChat,
  foldFinishedTurns,
  groupToolRuns,
  HTML_LIMIT,
  steeredIn,
  sessionEnv,
  setSessionView,
  toolSummary,
  undelivered,
  unshownMessages,
  type ChatEntry,
  type ChatItem,
  type ChatTool,
  shedEntryDetail,
  shedToolDetail,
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
    { kind: 'thinking', id: 'a1:0', text: 'hm' },
    { kind: 'text', id: 'a1:1', text: 'Done. | a | b |' },
  ])
})

test('a typed message says where the conversation stood before it, to be taken back there', () => {
  const items = read(
    { type: 'user', uuid: 'u1', parentUuid: null, message: { role: 'user', content: 'First' } },
    { type: 'assistant', uuid: 'a1', parentUuid: 'u1', message: { content: [{ type: 'text', text: 'One' }] } },
    { type: 'user', uuid: 'u2', parentUuid: 'a1', message: { role: 'user', content: 'Second' } },
  )
  const users = items.filter((i) => i.kind === 'user')
  assert.deepEqual(
    users.map((u) => (u.kind === 'user' ? u.after : 'x')),
    [null, 'a1'],
  )
  // A file that does not say leaves it unset.
  const [plain] = read({ type: 'user', uuid: 'u9', message: { role: 'user', content: 'Hi' } })
  assert.ok(plain?.kind === 'user' && !('after' in plain))
})

test('a thought kept with no text (the agent not started to show it) shows nothing', () => {
  const items = read({ type: 'assistant', uuid: 'a1', message: { content: [{ type: 'thinking', thinking: '', signature: 'abc' }, { type: 'text', text: 'Done.' }] } })
  assert.deepEqual(items, [{ kind: 'text', id: 'a1:1', text: 'Done.' }])
})

test('what it tells the person before a call is read as words only where the line names that display', () => {
  const line = (thinkingDisplay?: string) => ({ type: 'assistant', uuid: 'a1', ...(thinkingDisplay ? { thinkingDisplay } : {}), message: { id: 'msg_1', content: [{ type: 'thinking', thinking: 'Reading the settings first.', signature: 'abc' }] } })
  assert.deepEqual(read(line('updates')), [{ kind: 'text', id: 'a1:0', text: 'Reading the settings first.', update: true }])
  // Read twice (the conversation loaded again), it is there once.
  assert.equal(read(line('updates'), line('updates')).length, 1)
  // An odd one without end is cut, as a thought is.
  const [long] = read({ ...line('updates'), message: { content: [{ type: 'thinking', thinking: 'x'.repeat(1_000_000) }] } })
  assert.ok(long?.kind === 'text' && long.text.length < 100_000)
  // Asked for summaries, or a version that does not say: it may be what it thinks.
  for (const other of ['summarized', 'omitted', 'later', undefined]) assert.deepEqual(read(line(other)), [{ kind: 'thinking', id: 'a1:0', text: 'Reading the settings first.' }])
  assert.deepEqual(read({ ...line('updates'), message: { content: [{ type: 'thinking', thinking: '', signature: 'abc' }] } }), [])
})

test("an image in a tool's result (a screenshot, an image file read) is kept with the call", () => {
  const image = (media_type: string, data: string) => ({ type: 'image', source: { type: 'base64', media_type, data } })
  const [tool] = read(
    { type: 'assistant', uuid: 'a1', message: { content: [{ type: 'tool_use', id: 't1', name: 'Read', input: { file_path: '/w/shot.png' } }] } },
    { type: 'user', uuid: 'u1', message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: [image('image/png', 'iVBORw0KGgo='), image('image/svg+xml', 'PHN2Zz4=')] }] } },
  )
  assert.ok(tool?.kind === 'tool')
  assert.deepEqual(tool.images, ['data:image/png;base64,iVBORw0KGgo='])
  // A kind that is not shown still says it was there.
  assert.equal(tool.result, '[image]')
  assert.equal(tool.imagesAt, undefined)
  // When it was recorded is kept: a file read before then and not changed since still holds the picture.
  const [timed] = read(
    { type: 'assistant', uuid: 'a1', message: { content: [{ type: 'tool_use', id: 't1', name: 'Read', input: { file_path: '/w/shot.png' } }] } },
    { type: 'user', uuid: 'u1', timestamp: '2026-12-15T01:02:03.000Z', message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: [image('image/png', 'iVBORw0KGgo=')] }] } },
  )
  assert.ok(timed?.kind === 'tool')
  assert.equal(timed.imagesAt, Date.parse('2026-12-15T01:02:03.000Z'))
})

test('a figure the agent shows is kept with its call, as a row of its own, and a too-long or empty one is not', () => {
  const show = (id: string, input: object) => ({ type: 'assistant', uuid: `a-${id}`, message: { content: [{ type: 'tool_use', id, name: 'mcp__oyakata__show_html', input }] } })
  const items = read(show('v1', { html: '<b>hi</b>', title: 'Sizes\n' }), show('v2', { html: '   ' }), show('v3', { html: 'x'.repeat(HTML_LIMIT + 1) }))
  const [one, two, three] = items as ChatTool[]
  assert.equal(one!.html, '<b>hi</b>')
  assert.equal(one!.summary, 'Sizes')
  assert.equal(two!.html, undefined)
  assert.equal(three!.html, undefined)
  // Calls around it fold into runs; the figure stays between them, not in either.
  const read1: ChatItem = { kind: 'tool', id: 'r1', name: 'Read', summary: 'a' }
  const read2: ChatItem = { kind: 'tool', id: 'r2', name: 'Read', summary: 'b' }
  const shown = groupToolRuns([read1, read2, one!, read1, read2])
  assert.deepEqual(shown.map((b) => b.kind), ['tool-run', 'tool', 'tool-run'])
  const done = reduceChat([], [{ kind: 'text', id: 't1', text: 'Here' }, { kind: 'tool', id: 'v1', name: 'mcp__oyakata__show_html', summary: 'Sizes', html: '<b>hi</b>' }])
  assert.equal(shedToolDetail({ ...(done[1] as ChatTool), result: 'Shown.'.repeat(50) }).html, '<b>hi</b>', 'old calls keep the figure')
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

test('the reply Claude Code writes itself on resuming is left out, its errors are not', () => {
  const said = (uuid: string, text: string) => ({ type: 'assistant', uuid, message: { model: '<synthetic>', content: [{ type: 'text', text }] } })
  assert.deepEqual(read(said('n', 'No response requested.')), [])
  assert.equal(read(said('e', 'API Error: Overloaded')).length, 1)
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

test('an interruption the app caused to send a message now is told apart from the user’s', () => {
  // As Claude Code records Send now: the interruption, then the queued message as a user turn.
  const t0 = Date.parse('2026-11-29T10:00:00.000Z')
  const at = (ms: number) => new Date(t0 + ms).toISOString()
  const items = read(
    { type: 'user', uuid: 'q', timestamp: at(0), message: { content: 'Fix the build' } },
    { type: 'assistant', uuid: 'a', timestamp: at(1000), message: { content: [{ type: 'text', text: 'Looking.' }] } },
    { type: 'user', uuid: 'i1', timestamp: at(5200), message: { content: '[Request interrupted by user]' } },
    { type: 'queue-operation', operation: 'dequeue', timestamp: at(5201) },
    { type: 'user', uuid: 's', timestamp: at(5202), origin: { kind: 'human' }, message: { content: 'Use the other script' } },
    { type: 'assistant', uuid: 'b', timestamp: at(9000), message: { content: [{ type: 'text', text: 'Done.' }] } },
    // Later the user presses Esc themselves.
    { type: 'user', uuid: 'i2', timestamp: at(60_000), message: { content: '[Request interrupted by user]' } },
    { type: 'user', uuid: 'n', timestamp: at(70_000), message: { content: 'Try again' } },
  )
  assert.equal(items.find((i) => i.id === 'i1')?.kind === 'notice' && (items.find((i) => i.id === 'i1') as { at?: number }).at, t0 + 5200)
  const { interruptions, messages } = steeredIn(items, [t0 + 5000])
  assert.deepEqual([...interruptions], ['i1'])
  assert.deepEqual([...messages], ['s'])
  // Without the app's own Esc, every interruption is the user's.
  assert.equal(steeredIn(items, []).interruptions.size, 0)
  // An Esc long before is not this one, nor is the user's own Esc a few seconds after the app's.
  assert.equal(steeredIn(items, [t0 - 60_000]).interruptions.size, 0)
  assert.deepEqual([...steeredIn(items, [t0 + 5000, t0 + 55_000]).interruptions], ['i1'])
  // The app's Esc that brought nothing in leaves its interruption shown, and a message typed
  // minutes later is not marked.
  const nothingIn = read(
    { type: 'user', uuid: 'e1', timestamp: at(200), message: { content: '[Request interrupted by user]' } },
    { type: 'user', uuid: 'later', timestamp: at(180_000), message: { content: 'Next thing' } },
  )
  assert.deepEqual(steeredIn(nothingIn, [t0]), { interruptions: new Set(), messages: new Set() })
  // An answer between the interruption and the message: not what Send now does.
  const answered = read(
    { type: 'user', uuid: 'e2', timestamp: at(200), message: { content: '[Request interrupted by user]' } },
    { type: 'assistant', uuid: 'r', timestamp: at(1000), message: { content: [{ type: 'text', text: 'Stopped.' }] } },
    { type: 'user', uuid: 'm', timestamp: at(2000), message: { content: 'Go on' } },
  )
  assert.equal(steeredIn(answered, [t0]).interruptions.size, 0)
  // The app's Esc stopped nothing; the user's own Esc two seconds later still shows.
  const own = read({ type: 'user', uuid: 'e3', timestamp: at(2000), message: { content: '[Request interrupted by user]' } }, { type: 'assistant', uuid: 'r2', timestamp: at(3000), message: { content: [{ type: 'text', text: 'Ok.' }] } })
  assert.equal(steeredIn(own, [t0]).interruptions.size, 0)
  // A second press stopping the turn the message started: that interruption shows.
  const twicePressed = read(
    { type: 'user', uuid: 'f1', timestamp: at(100), message: { content: '[Request interrupted by user]' } },
    { type: 'user', uuid: 'f2', timestamp: at(150), message: { content: 'Use the other script' } },
    { type: 'user', uuid: 'f3', timestamp: at(600), message: { content: '[Request interrupted by user]' } },
  )
  assert.deepEqual(steeredIn(twicePressed, [t0, t0 + 500]), { interruptions: new Set(['f1']), messages: new Set(['f2']) })
  // One Esc of the app's accounts for one interruption only.
  const twice = read(
    { type: 'user', uuid: 'x1', timestamp: at(100), message: { content: '[Request interrupted by user]' } },
    { type: 'user', uuid: 'x2', timestamp: at(900), message: { content: '[Request interrupted by user]' } },
  )
  // (with no message brought in, neither counts as the app's)
  assert.deepEqual([...steeredIn(twice, [t0]).interruptions], [])
})

test('what a command answered shows, and that it did nothing', () => {
  const said = (text: string, more: Record<string, unknown> = {}) => read({ type: 'system', uuid: 'o', subtype: 'local_command', content: `<local-command-stdout>${text}</local-command-stdout>`, ...more })
  const run = (command: string) => ({ commandRun: { command, args: '' } })
  assert.deepEqual(said('/hooks isn\'t available in this environment.', { commandOutcome: { kind: 'unavailable_headless' } }),
    [{ kind: 'command-output', id: 'o', text: '/hooks isn\'t available in this environment.', isError: false, command: 'hooks', needsTerminal: true }])
  assert.deepEqual(read({ type: 'system', uuid: 'o', subtype: 'local_command', commandRun: { command: 'theme' }, commandOutcome: { kind: 'failed' }, content: '<local-command-stderr>No such theme</local-command-stderr>' }),
    [{ kind: 'command-output', id: 'o', text: 'No such theme', isError: true, command: 'theme' }])
  for (const [command, text] of [['reload-skills', 'Reloaded skills: 13 skills available.'], ['agents', 'The /agents wizard has been removed.'], ['compact', 'Not enough messages to compact.'], ['compact', 'Compacted, but the messages alone are still 210k tokens.']] as const)
    assert.deepEqual(said(text, run(command)), [{ kind: 'command-output', id: 'o', text, isError: false, command }])
  for (const [command, text] of [['model', 'Set model to Sonnet'], ['effort', 'Set effort level to high'], ['usage', 'Settings dialog dismissed'], ['compact', 'Compacted (ctrl+o to see full summary)'], ['compact', 'Compacted']] as const)
    assert.deepEqual(said(text, run(command)), [])
  assert.deepEqual(said('Compacted (ctrl+o to see full summary)\nPreCompact [note.sh] failed: no disk', run('compact')), [{ kind: 'command-output', id: 'o', text: 'PreCompact [note.sh] failed: no disk', isError: false, command: 'compact' }])
})

test('a command the agent runs itself shows as sent; only a reporting command’s result is shown', () => {
  // Newer versions: the command and its result are system lines, the result naming its command.
  const newer = read(
    { type: 'system', uuid: 'c', subtype: 'local_command', content: '<command-name>/rename</command-name>\n            <command-message>rename</command-message>\n            <command-args>docs review</command-args>' },
    { type: 'system', uuid: 'o', subtype: 'local_command', commandRun: { command: 'rename', args: 'docs review' }, content: '<local-command-stdout>Session renamed to: docs review</local-command-stdout>' },
    { type: 'system', uuid: 'r', subtype: 'local_command', content: '<command-name>/recap</command-name>' },
    {
      type: 'system',
      uuid: 'p',
      subtype: 'local_command',
      commandRun: { command: 'recap' },
      content: '<local-command-stdout>\x1b[1mSo far\x1b[22m: see \x1b]8;;https://example.com\x07the notes\x1b]8;;\x07 and \x1b]8;;https://example.org\x1b\\the plan\x1b]8;;\x1b\\</local-command-stdout>',
    },
  )
  assert.deepEqual(newer, [
    { kind: 'user', id: 'c', text: '/rename docs review', images: [] },
    { kind: 'user', id: 'r', text: '/recap', images: [] },
    { kind: 'command-output', id: 'p', text: 'So far: see the notes and the plan', isError: false, command: 'recap' },
  ])
  // Older versions: user turns after a caveat line; what was printed names no command and is left out.
  const older = read(
    { type: 'user', uuid: 'k', isMeta: true, message: { content: '<local-command-caveat>Caveat: ...</local-command-caveat>' } },
    { type: 'user', uuid: 'c', message: { content: '<command-name>/model</command-name>\n<command-args>opus</command-args>' } },
    { type: 'user', uuid: 'o', message: { content: '<local-command-stdout>Set model to opus</local-command-stdout>' } },
    { type: 'user', uuid: 'e', message: { content: '<local-command-stderr>Unknown model: x</local-command-stderr>' } },
  )
  assert.deepEqual(older, [{ kind: 'user', id: 'c', text: '/model opus', images: [] }])
})

test('a conversation /clear started shows the /clear, then a line saying the context was cleared', () => {
  // As Claude Code 2.1 writes the head of the conversation /clear starts: the command as a user
  // turn after a caveat line, and what it printed (nothing) as a system line naming it.
  const items = read(
    { type: 'user', uuid: 'k', parentUuid: 'h', isMeta: true, message: { role: 'user', content: '<local-command-caveat>Caveat: ...</local-command-caveat>' } },
    { type: 'user', uuid: 'c', parentUuid: 'k', timestamp: '2026-12-06T06:25:20.646Z', message: { role: 'user', content: '<command-name>/clear</command-name>\n            <command-message>clear</command-message>\n            <command-args></command-args>' } },
    { type: 'system', uuid: 'o', subtype: 'local_command', commandRun: { command: 'clear', args: '' }, content: '<local-command-stdout></local-command-stdout>' },
    { type: 'user', uuid: 'u', parentUuid: 'o', origin: { kind: 'human' }, message: { role: 'user', content: 'Start on the docs' } },
  )
  assert.deepEqual(items, [
    { kind: 'user', id: 'c', text: '/clear', images: [], at: Date.parse('2026-12-06T06:25:20.646Z'), after: 'k' },
    { kind: 'notice', id: 'c:cleared', text: 'Context cleared', cleared: true },
    { kind: 'user', id: 'u', text: 'Start on the docs', images: [], after: 'o' },
  ])
  // The command as a system line, as other commands are recorded in newer versions.
  assert.deepEqual(read({ type: 'system', uuid: 's', subtype: 'local_command', content: '<command-name>/clear</command-name>' }), [
    { kind: 'user', id: 's', text: '/clear', images: [] },
    { kind: 'notice', id: 's:cleared', text: 'Context cleared', cleared: true },
  ])
  // Only /clear itself: not another command, nor words about it.
  assert.deepEqual(read(
    { type: 'user', uuid: 'm', message: { content: '<command-name>/compact</command-name>' } },
    { type: 'user', uuid: 'w', message: { content: '/clearly not a command, but words' } },
    { type: 'user', uuid: 'x', message: { content: 'Run /clear when done' } },
  ).map((i) => i.kind), ['user', 'user', 'user'])
})

test('a message is a slash command only when it starts with the command’s tags', () => {
  const items = read(
    { type: 'user', uuid: 's', message: { content: '<command-message>voice-check is running…</command-message>\n<command-name>/voice-check</command-name>' } },
    { type: 'user', uuid: 'p', message: { content: 'Why is this logged?\n\n<pasted_content id="ab12">\n<command-name>/foo</command-name>\n</pasted_content id="ab12">' } },
  )
  assert.deepEqual(items, [
    { kind: 'user', id: 's', text: '/voice-check', images: [] },
    {
      kind: 'user',
      id: 'p',
      text: 'Why is this logged?\n\n<command-name>/foo</command-name>',
      images: [],
      parts: [
        { text: 'Why is this logged?', pasted: false },
        { text: '<command-name>/foo</command-name>', pasted: true },
      ],
    },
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

test('a paste ends only at the closing tag with its own ID', () => {
  const partsOf = (content: string) => {
    const [item] = read({ type: 'user', uuid: 'u', message: { role: 'user', content } })
    return item?.kind === 'user' ? (item.parts ?? [{ text: item.text, pasted: false }]) : []
  }
  // A closing tag with another ID inside the paste is part of the pasted text.
  assert.deepEqual(partsOf('<pasted_content id="aaaa">\nx </pasted_content id="bbbb"> y\n</pasted_content id="aaaa">\nok'), [
    { text: 'x </pasted_content id="bbbb"> y', pasted: true },
    { text: 'ok', pasted: false },
  ])
  // A paste nested in a paste stays as it was, inside the outer one.
  assert.deepEqual(partsOf('<pasted_content id="aaaa">\nout <pasted_content id="bbbb">\nin\n</pasted_content id="bbbb">\n back\n</pasted_content id="aaaa">\nok'), [
    { text: 'out <pasted_content id="bbbb">\nin\n</pasted_content id="bbbb">\n back', pasted: true },
    { text: 'ok', pasted: false },
  ])
  // Not closed, or closed with another ID: no paste, and the words are kept as written.
  assert.deepEqual(partsOf('look <pasted_content id="aaaa">\nnever closed'), [{ text: 'look <pasted_content id="aaaa">\nnever closed', pasted: false }])
  assert.deepEqual(partsOf('<pasted_content id="aaaa">\nx\n</pasted_content id="bbbb">'), [{ text: '<pasted_content id="aaaa">\nx\n</pasted_content id="bbbb">', pasted: false }])
})

test('turns Claude Code starts itself show as a notice that starts a turn, not as the user’s words', () => {
  const items = read(
    { type: 'user', uuid: 'n', origin: { kind: 'task-notification' }, message: { role: 'user', content: '<task-notification>\n<task-id>b1</task-id>\n<status>completed</status>\n</task-notification>' } },
    { type: 'user', uuid: 's', origin: { kind: 'task-notification', subkind: 'scheduled-trigger' }, message: { role: 'user', content: '<scheduled-task name="patrol">\nThis is an automated run.\n</scheduled-task>' } },
    { type: 'user', uuid: 'h', origin: { kind: 'human' }, message: { role: 'user', content: 'Mine' } },
  )
  assert.deepEqual(items, [
    { kind: 'notice', id: 'n', text: 'A background task reported back', startsTurn: true },
    { kind: 'notice', id: 's', text: 'A scheduled task ran', startsTurn: true },
    { kind: 'user', id: 'h', text: 'Mine', images: [] },
  ])
})

test('a message from another session is a notice naming the sender, and starts a turn', () => {
  // As Claude Code 2.1 records it: meta (the user did not type it), with the sender in its origin.
  const body = 'Another Claude session sent a message:\n<cross-session-message from="pipe" from-name="reviewer">\nPR #4 is in.\n</cross-session-message>'
  const items = read(
    { type: 'user', uuid: 'p', isMeta: true, origin: { kind: 'peer', name: 'reviewer', body: 'PR #4 is in.' }, message: { role: 'user', content: body } },
    { type: 'user', uuid: 'q', isMeta: true, origin: { kind: 'peer' }, message: { role: 'user', content: body } },
    // Other meta lines stay hidden.
    { type: 'user', uuid: 'm', isMeta: true, message: { role: 'user', content: 'Caveat: generated by the app' } },
  )
  assert.deepEqual(items, [
    { kind: 'notice', id: 'p', text: 'A message from {name}', from: 'reviewer', startsTurn: true },
    { kind: 'notice', id: 'q', text: 'A message from another session', startsTurn: true },
  ])
})

test('the answer before a message from another session stays shown when the turns fold', () => {
  // The user asks, the agent works and answers, then another session's message arrives
  // and the agent answers it briefly: the first answer must not fold into the second turn.
  const items = read(
    { type: 'user', uuid: 'u', origin: { kind: 'human' }, message: { role: 'user', content: 'Add the plan to the roadmap' } },
    { type: 'assistant', uuid: 'a1', message: { content: [{ type: 'tool_use', id: 't1', name: 'Edit', input: { file_path: 'plans/roadmap.md', old_string: 'a', new_string: 'b' } }] } },
    { type: 'user', uuid: 'r1', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'ok' }] } },
    { type: 'assistant', uuid: 'a2', message: { content: [{ type: 'text', text: 'Added it to the roadmap.' }] } },
    { type: 'user', uuid: 'p', isMeta: true, origin: { kind: 'peer', name: 'reviewer' }, message: { role: 'user', content: 'Another Claude session sent a message: …' } },
    { type: 'assistant', uuid: 'a3', message: { content: [{ type: 'tool_use', id: 't2', name: 'Bash', input: { command: 'git log' } }] } },
    { type: 'user', uuid: 'r2', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't2', content: 'ok' }] } },
    { type: 'assistant', uuid: 'a4', message: { content: [{ type: 'text', text: 'Passed it on.' }] } },
  )
  const shown = foldFinishedTurns(groupToolRuns(items), false)
  const texts = shown.flatMap((b) => (b.kind === 'text' ? [b.text] : []))
  assert.deepEqual(texts, ['Added it to the roadmap.', 'Passed it on.'])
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

test('messages that waited together and were recorded as one each count as shown', () => {
  // As Claude Code records what it queued while it worked, taken in at once: one message, a block each.
  const items = read({ type: 'user', uuid: 'u1', message: { content: [
    { type: 'text', text: 'This is less a clean-up than a remake with the same features.\n' },
    { type: 'text', text: 'Or generate it again.\n' },
    { type: 'text', text: 'Also, the face looks too relaxed.' },
  ] } })
  const sent = [
    { id: 1, text: 'This is less a clean-up than a remake with the same features.', before: [] },
    { id: 2, text: 'Or generate it again.', before: [] },
    { id: 3, text: 'Also, the face looks too relaxed.', before: [] },
    { id: 4, text: 'One more thing', before: [] },
  ]
  // The one in the middle too; only the one that never came still waits.
  assert.deepEqual(unshownMessages(sent, items).map((m) => m.id), [4])
  // Each line counts for one message: the same words sent twice and recorded once leave one waiting.
  const once = read({ type: 'user', uuid: 'u2', message: { content: [{ type: 'text', text: 'yes\n' }, { type: 'text', text: 'go on' }] } })
  assert.deepEqual(unshownMessages([{ id: 1, text: 'yes', before: [] }, { id: 2, text: 'yes', before: [] }, { id: 3, text: 'go on', before: [] }], once).map((m) => m.id), [2])
  // In a terminal they are joined by lines; a message of several lines is found as a whole run of them.
  const joined = read({ type: 'user', uuid: 'u3', message: { content: 'first thing\nsecond thing\nthird, line one\nthird, line two' } })
  assert.deepEqual(unshownMessages([
    { id: 1, text: 'first thing', before: [] },
    { id: 2, text: 'second thing', before: [] },
    { id: 3, text: 'third, line one\n\nthird, line two', before: [] },
  ], joined), [])
  // Not found inside a line of another message.
  const other = read({ type: 'user', uuid: 'u4', message: { content: 'look at the docs' } })
  assert.deepEqual(unshownMessages([{ id: 1, text: 'ok', before: [] }, { id: 2, text: 'at the', before: [] }], other).map((m) => m.id), [1, 2])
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
  // An image sent by its path stays text in Claude Code, which takes a line that is only an image's path as the image.
  const named = { path: 'C:\\chat\\seen.png', image: false }
  assert.deepEqual(chatPastes('claude', 'Look', [named]), ['`C:\\chat\\seen.png`\nLook'])
  assert.deepEqual(chatPastes('claude', '', [named, shot]), ['C:\\tmp\\shot.png', '`C:\\chat\\seen.png`'])
  assert.deepEqual(chatPastes('codex', 'Look', [named]), ['C:\\chat\\seen.png\nLook'])
  assert.equal(isImageFile('Screenshot 2026-11-29.PNG'), true)
  assert.equal(isImageFile('photo.jpeg'), true)
  assert.equal(isImageFile('diagram.svg'), false)
})

test('pictures sent by their paths are found again at the top of the message, which stays as it was sent', () => {
  const win = { path: 'C:\\my chat\\seen one.png', image: false }
  const unix = { path: '/home/dev/my chat/seen.webp', image: false }
  const notes = { path: 'C:\\work\\notes.md', image: false }
  for (const vendor of ['claude', 'codex', 'grok']) {
    for (const [folder, picture] of [['C:\\work', win], ['/home/dev/work', unix]] as const) {
      const sent = chatPastes(vendor, 'Look\n\nat this', [picture])[0]!
      assert.deepEqual(picturesByPath(sent, folder), [{ path: picture.path, line: 0 }], vendor)
      assert.equal(withoutLines(sent, [0]), 'Look\n\nat this')
      assert.equal(withoutLines(sent, []), sent)
    }
    // Two, a file between them, and no words.
    const several = chatPastes(vendor, '', [win, notes, { ...win, path: 'D:/b.jpg' }])[0]!
    assert.deepEqual(picturesByPath(several, 'C:\\work').map((p) => [p.path, p.line]), [[win.path, 0], ['D:/b.jpg', 2]])
    assert.equal(withoutLines(several, [0, 2]), notes.path)
    assert.equal(withoutLines(chatPastes(vendor, '', [win])[0]!, [0]), '')
  }
})

test('words that are no picture’s whole path at the top stay words', () => {
  const none = ['Look at C:\\a\\b.png', 'C:\\a\\b.png is wrong', 'C:\\a\\b.png or C:\\a\\c.png', 'Look\nC:\\a\\b.png', '\nC:\\a\\b.png', '"C:\\a\\b.png"', 'b.png', '.\\b.png', '~/b.png',
    '\\\\server\\share\\b.png', '//server/share/b.png', '\\\\?\\C:\\b.png', '`\\\\server\\b.png`', 'file:///C:/a/b.png', 'https://example.com/a/b.png', 'C:\\a\\b.svg', 'C:\\a\\b.png:c.png', '/review docs/b.png', '/b.png', '', `C:\\${'a'.repeat(1100)}.png`]
  for (const text of none) assert.equal(picturesByPath(text).length, 0, text)
  // Of the other kind of system: another machine's.
  assert.equal(picturesByPath('/home/dev/b.png', 'C:\\work').length, 0)
  assert.equal(picturesByPath('C:\\a\\b.png', '/home/dev').length, 0)
  assert.equal(picturesByPath(Array.from({ length: 50 }, (_, i) => `C:\\a\\${i}.png`).join('\n')).length, 20)
})

test('a sent message with an image matches the conversation, which marks the image in the text', () => {
  const items = read({ type: 'user', uuid: 'u9', message: { content: [{ type: 'text', text: '[Image #1] What is wrong here?' }] } })
  assert.deepEqual(unshownMessages([{ id: 1, text: 'What is wrong here?', before: [] }], items), [])
})

test('the marker Claude Code writes for an attached image is not shown with the picture', () => {
  const picture = { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } }
  const textOf = (uuid: string, content: unknown[]): unknown => {
    const user = read({ type: 'user', uuid, message: { content } }).find((i) => i.kind === 'user')
    return user?.kind === 'user' ? user.text : undefined
  }
  assert.equal(textOf('u9b', [picture, { type: 'text', text: '[Image #23]Can this be done?' }]), 'Can this be done?')
  assert.equal(textOf('u9c', [picture, { type: 'text', text: '[Image #1]' }]), '')
  // Only the marker at the start goes: a picture number the user wrote in the text stays.
  assert.equal(textOf('u9e', [picture, { type: 'text', text: '[Image #23] Compare this with [Image #7] in the manual.' }]), 'Compare this with [Image #7] in the manual.')
  // Markers in blocks of their own come off; a number the user typed at the start of a later block stays.
  assert.equal(textOf('u9f', [picture, picture, { type: 'text', text: '[Image #1]' }, { type: 'text', text: '[Image #2]' }, { type: 'text', text: 'See these' }, { type: 'text', text: '[Image #7] is the one I mean' }]), 'See these\n\n[Image #7] is the one I mean')
  // Text typed with no picture attached is left as written.
  assert.equal(textOf('u9d', [{ type: 'text', text: 'see [Image #1] above' }]), 'see [Image #1] above')
})

test('a sent message with files matches the conversation, which puts the paths first', () => {
  const items = read({ type: 'user', uuid: 'u10', message: { content: 'C:\\tmp\\shot.png\nWhat is wrong here?' } })
  assert.deepEqual(unshownMessages([{ id: 1, text: 'What is wrong here?', files: 1, before: [] }], items), [])
})

test('a short message sent with files matches the conversation too', () => {
  const items = read({ type: 'user', uuid: 'u11', message: { content: 'C:\\tmp\\notes.md\nSee' } })
  assert.deepEqual(unshownMessages([{ id: 1, text: 'See', files: 1, before: [] }], items), [])
})

test('a message still not shown once the agent stops counts as not delivered, when it can be told', () => {
  const items = read(
    { type: 'user', uuid: 'u1', message: { content: 'go ahead' } },
    { type: 'user', uuid: 'u2', message: { content: 'any answer?' } },
    { type: 'user', uuid: 'u3', message: { content: 'first thing\nsecond thing' } },
  )
  const sent = (text: string, before: string[] = [], files = 0) => ({ id: 1, text, files, before })
  // Another message came in after it; this one never did.
  assert.equal(undelivered(sent('please', ['u1']), items), true)
  // Shown only before it was sent: that was an earlier one.
  assert.equal(undelivered(sent('go ahead', ['u1', 'u2', 'u3']), items), true)
  // Recorded together with another that waited with it.
  assert.equal(undelivered(sent('second thing', ['u1', 'u2']), items), false)
  // A command may record nothing, and files sent alone cannot be told while the agent runs.
  assert.equal(undelivered(sent('/config'), items), false)
  assert.equal(undelivered(sent('!ls'), items), false)
  assert.equal(undelivered(sent('', [], 1), items), false)
  // It ended with nothing said after them: they went with it. A message after them may be them.
  const ended = { ...sent('', items.map((i) => i.id), 1), gone: true }
  assert.equal(undelivered(ended, items), true)
  assert.equal(undelivered({ ...ended, before: [] }, items), false)
  assert.equal(undelivered({ ...sent('/config'), gone: true }, items), false)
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

test('what /context reports is shown in the chat, as its tables, in place of what it printed', () => {
  const lines = [
    { type: 'system', uuid: 'c', subtype: 'local_command', content: '<command-name>/context</command-name>\n            <command-message>context</command-message>\n            <command-args></command-args>' },
    { type: 'system', uuid: 'o', subtype: 'local_command', commandRun: { command: 'context', args: '' }, content: '<local-command-stdout> \x1b[1mContext usage\x1b[22m\n\x1b[38;2;136;136;136m⛁ ⛁\x1b[39m  12k/200k tokens (6%)</local-command-stdout>' },
    { type: 'user', uuid: 'r', isMeta: true, message: { content: '## Context Usage\n\n**Tokens:** 12k / 200k (6%)\n\n| Category | Tokens |\n|---|---|\n| Messages | 9k |' } },
  ]
  const entries = lines.flatMap((l) => parseClaudeTranscriptLine(JSON.stringify(l)))
  assert.deepEqual(entries.map((e) => e.kind), ['user', 'command-output', 'command-output'])
  // Shown one after the other, the report replaces the printed lines.
  const items = reduceChat([], entries)
  assert.deepEqual(items, [
    { kind: 'user', id: 'c', text: '/context', images: [] },
    { kind: 'command-output', id: 'r', text: '## Context Usage\n\n**Tokens:** 12k / 200k (6%)\n\n| Category | Tokens |\n|---|---|\n| Messages | 9k |', isError: false, command: 'context', markdown: true },
  ])
  // Read a line at a time, as the chat does as the file grows: the same.
  assert.deepEqual(entries.reduce((acc, e) => reduceChat(acc, [e]), [] as ChatItem[]), items)
  // Without the report (other versions), what it printed is shown, without the terminal's colors.
  assert.deepEqual(reduceChat([], entries.slice(0, 2))[1], { kind: 'command-output', id: 'o', text: 'Context usage\n⛁ ⛁  12k/200k tokens (6%)', isError: false, command: 'context' })
  // Other lines Claude Code writes for itself stay out.
  assert.deepEqual(parseClaudeTranscriptLine(JSON.stringify({ type: 'user', uuid: 'm', isMeta: true, message: { content: 'Caveat: the messages below…' } })), [])
  // With no terminal (the stream mode), what it prints is the report in Markdown itself.
  const streamed = { type: 'system', uuid: 's', subtype: 'local_command', commandRun: { command: 'context', args: '' }, content: '<local-command-stdout>## Context Usage\n\n| Category | Tokens |\n|---|---|\n| Messages | 9k |</local-command-stdout>' }
  assert.deepEqual(parseClaudeTranscriptLine(JSON.stringify(streamed)), [
    { kind: 'command-output', id: 's', text: '## Context Usage\n\n| Category | Tokens |\n|---|---|\n| Messages | 9k |', isError: false, command: 'context', markdown: true },
  ])
})

test('of a long /context report, what comes first ends with the table of what fills it', () => {
  const start = '## Context Usage\n\n**Tokens:** 98k / 400k (24%)\n\n### Estimated usage by category\n\n| Category | Tokens |\n|---|---|\n| Messages | 9k |'
  assert.equal(contextReportStart(start + '\n\n### MCP Tools\n\n| Tool | Tokens |\n|---|---|\n| a | 1k |'), start)
  // Nothing after it, or no such table (another version's): all of it.
  assert.equal(contextReportStart(start + '\n\n'), start + '\n\n')
  const other = '## Context Usage\n\n| Tool | Tokens |\n|---|---|\n| a | 1k |\n\nMore'
  assert.equal(contextReportStart(other), other)
})

test('an old call is kept short: a long result and its edit lines go, what its row shows stays', () => {
  const long: ChatItem = { kind: 'tool', id: 't1', name: 'Read', summary: 'a.ts', result: 'x'.repeat(5000) }
  const short = shedToolDetail(long as ChatTool)
  assert.equal(short.result, '')
  assert.equal(short.cut, true)
  assert.equal(short.summary, 'a.ts')
  // A short result is kept as it is: nothing to let go.
  const small: ChatTool = { kind: 'tool', id: 't2', name: 'Bash', summary: 'ls', result: 'a.ts' }
  assert.equal(shedToolDetail(small), small)
  // An edit keeps its counts, not its lines.
  const edit: ChatTool = { kind: 'tool', id: 't3', name: 'Edit', summary: 'a.ts', result: 'ok', edits: [{ path: 'a.ts', added: 2, removed: 1, lines: [{ kind: 'add', text: 'b', newNo: 1 }] }] }
  const edited = shedToolDetail(edit)
  assert.deepEqual(edited.edits, [{ path: 'a.ts', added: 2, removed: 1, lines: [] }])
  assert.equal(edited.result, 'ok')
  assert.equal(edited.cut, true)
  // One still running has nothing to let go; one kept short already stays as it is.
  const running: ChatTool = { kind: 'tool', id: 't4', name: 'Bash', summary: 'npm test' }
  assert.equal(shedToolDetail(running), running)
  assert.equal(shedToolDetail(short), short)
})

test('entries sent to a phone hold each finished call in one, kept short, and make the same rows', () => {
  const entries: ChatEntry[] = [
    { kind: 'tool-result', toolId: 'before', text: 'y'.repeat(5000), isError: false },
    { kind: 'user', id: 'u', text: 'Go', images: [] },
    { kind: 'tool', id: 'long', name: 'Read', summary: 'a.ts' },
    { kind: 'tool', id: 'edit', name: 'Edit', summary: 'a.ts', edits: [{ path: 'a.ts', added: 1, removed: 0, lines: [{ kind: 'add', text: 'b', newNo: 1 }] }] },
    { kind: 'tool-result', toolId: 'long', text: 'x'.repeat(5000), isError: true },
    { kind: 'tool-result', toolId: 'edit', text: 'ok', isError: false, patch: { added: 3, removed: 2, lines: [{ kind: 'add', text: 'c', newNo: 9 }] } },
    { kind: 'tool', id: 'small', name: 'Bash', summary: 'ls' },
    { kind: 'tool-result', toolId: 'small', text: 'a.ts', isError: false },
    { kind: 'tool', id: 'running', name: 'Bash', summary: 'npm test' },
  ]
  const sent = shedEntryDetail(entries)
  assert.ok(!JSON.stringify(sent.slice(1)).includes('xxx'))
  const items = reduceChat([], sent)
  assert.deepEqual(items, reduceChat([], entries).map((i) => (i.kind === 'tool' ? shedToolDetail(i) : i)))
  const edit = items.find((i) => i.id === 'edit') as ChatTool
  assert.deepEqual(edit.edits, [{ path: 'a.ts', added: 3, removed: 2, lines: [] }])
  // Its result coming later, a call sent running is filled in as before.
  assert.equal((reduceChat(items, [{ kind: 'tool-result', toolId: 'running', text: 'passed', isError: false }]).at(-1) as ChatTool).result, 'passed')
})

test('a question put to the user keeps its questions, answered by its result', () => {
  const items = read(
    { type: 'assistant', uuid: 'a1', message: { content: [{ type: 'tool_use', id: 'q1', name: 'AskUserQuestion', input: { questions: [{ question: 'Tabs or one page?', header: 'Layout', options: [{ label: 'Tabs' }, { label: 'One page' }] }, { question: 'Keep the old names?', header: 'Names', options: [] }] } }] } },
    { type: 'user', uuid: 'r1', message: { content: [{ type: 'tool_result', tool_use_id: 'q1', content: 'User has answered your questions: "Tabs or one page?"="Tabs", "Keep the old names?"="No, rename them". You can now continue with the user\'s answers in mind.' }] } },
  )
  const tool = items[0]
  assert.ok(tool && tool.kind === 'tool')
  assert.deepEqual(tool.asks, [
    { question: 'Tabs or one page?', options: ['Tabs', 'One page'], answer: 'Tabs' },
    { question: 'Keep the old names?', answer: 'No, rename them' },
  ])
  // What the person types stands there as it is, quotes too.
  const typed = read(
    { type: 'assistant', uuid: 'a1', message: { content: [{ type: 'tool_use', id: 'q1', name: 'AskUserQuestion', input: { questions: [{ question: 'Keep the "old" names?', options: [{ label: 'Yes' }] }, { question: 'Layout?', options: [{ label: 'Tabs' }] }, { question: 'More?' }] } }] } },
    { type: 'user', uuid: 'r1', message: { content: [{ type: 'tool_result', tool_use_id: 'q1', content: 'The user answered: "Keep the "old" names?"="No: "old" goes", "Layout?"="Tabs", "More?"="Say "hi". Then stop". Read the answers carefully — they may request clarification, changes, or that you not proceed — and follow what they actually say.' }] } },
  )[0]
  assert.deepEqual(typed?.kind === 'tool' && typed.asks?.map((a) => a.answer), ['No: "old" goes', 'Tabs', 'Say "hi". Then stop'])
  // Several choices, and more said of an answer than itself: the next one still begins at its question.
  const several = answerAsks([{ question: 'A?', options: ['x', 'y'] }, { question: 'B?', options: ['z'] }, { question: 'C?', options: ['w'] }], 'The user answered: "A?"="x, y", "B?"="z, small" note: "try it", "C?"="w". Read the answers carefully — and follow what they actually say.')
  assert.deepEqual(several.map((a) => a.answer), ['x, y', 'z, small" note: "try it', 'w'])
  // Declined: no answers.
  const declined = read(
    { type: 'assistant', uuid: 'a1', message: { content: [{ type: 'tool_use', id: 'q1', name: 'AskUserQuestion', input: { questions: [{ question: 'Tabs?' }] } }] } },
    { type: 'user', uuid: 'r1', message: { content: [{ type: 'tool_result', tool_use_id: 'q1', is_error: true, content: 'The user doesn\'t want to proceed with this tool use.' }] } },
  )[0]
  assert.ok(declined && declined.kind === 'tool')
  assert.deepEqual(declined.asks, [{ question: 'Tabs?' }])
  // Who kept a call from going on is recorded beside its result.
  const no = read(
    { type: 'assistant', uuid: 'a1', message: { content: [{ type: 'tool_use', id: 'b1', name: 'Bash', input: { command: 'git push' } }] } },
    { type: 'user', uuid: 'r1', toolDenialKind: 'user-rejected', toolDenialBeforeRun: true, message: { content: [{ type: 'tool_result', tool_use_id: 'b1', is_error: true, content: 'No.' }] } },
  )[0]
  assert.deepEqual(no?.kind === 'tool' && no.denial, { kind: 'user-rejected', beforeRun: true })
})

test('a plan the agent asks to go ahead with is kept with its call', () => {
  const tool = read({ type: 'assistant', uuid: 'a1', message: { content: [{ type: 'tool_use', id: 'p1', name: 'ExitPlanMode', input: { plan: '## Plan\n1. Split the settings into tabs\n2. Rename the fields' } }] } })[0]
  assert.ok(tool && tool.kind === 'tool')
  assert.equal(tool.plan, '## Plan\n1. Split the settings into tabs\n2. Rename the fields')
  // Other calls have none.
  const other = read({ type: 'assistant', uuid: 'a1', message: { content: [{ type: 'tool_use', id: 't1', name: 'Read', input: { file_path: 'a.ts' } }] } })[0]
  assert.ok(other && other.kind === 'tool')
  assert.equal(other.plan, undefined)
  assert.equal(other.asks, undefined)
})

test('where Claude Code compacted the conversation, one notice says so, with the tokens it held before', () => {
  const boundary = JSON.stringify({ type: 'system', subtype: 'compact_boundary', content: 'Conversation compacted', uuid: 'b1', timestamp: '2026-11-30T14:36:00Z', compactMetadata: { trigger: 'manual', preTokens: 107_800 } })
  assert.deepEqual(parseClaudeTranscriptLine(boundary), [{ kind: 'notice', id: 'b1', text: 'Session compacted', compaction: { fromTokens: 107_800 } }])
  // One that does not say how many: the notice alone.
  const bare = JSON.stringify({ type: 'system', subtype: 'compact_boundary', uuid: 'b2' })
  assert.deepEqual(parseClaudeTranscriptLine(bare), [{ kind: 'notice', id: 'b2', text: 'Session compacted', compaction: { fromTokens: 0 } }])
  // The summary written after it is the agent's, not the user's words.
  const summary = JSON.stringify({ type: 'user', isCompactSummary: true, uuid: 's1', message: { role: 'user', content: 'This session is being continued from a previous conversation.' } })
  assert.deepEqual(parseClaudeTranscriptLine(summary), [])
  // /compact as the user sent it shows as theirs.
  const sent = JSON.stringify({ type: 'user', uuid: 'u1', message: { role: 'user', content: '<command-name>/compact</command-name>\n<command-message>compact</command-message>\n<command-args></command-args>' } })
  const shown = parseClaudeTranscriptLine(sent)[0]
  assert.ok(shown && shown.kind === 'user' && isCompactCommand(shown.text))
})

test('once a compaction asked for begins, its /compact is no longer waiting', () => {
  const sent = [
    { id: 1, text: 'one thing first', before: [], order: 10 },
    { id: 2, text: '/compact keep the plan', before: [], order: 20 },
    { id: 3, text: '/compact', before: [], order: 30 },
  ]
  const begun = beginCompaction(sent, 40)
  assert.deepEqual(begun.map((m) => !!m.begun), [false, true, false])
  // The same list when there is nothing more to mark.
  assert.equal(beginCompaction(begun, 40), begun)
  const plain = [sent[0]!]
  assert.equal(beginCompaction(plain, 40), plain)
  // One sent while a compaction begun some other way goes on did not ask for it: it waits, and
  // is marked when the one it asked for begins.
  const later = [{ id: 4, text: '/compact', before: [], order: 41 }]
  assert.equal(beginCompaction(later, 40), later)
  assert.equal(beginCompaction(later, 60)[0]!.begun, true)
  // The very next place before it began, however close in time, counts as sent before.
  assert.equal(beginCompaction([{ id: 7, text: '/compact', before: [], order: 39 }], 40)[0]!.begun, true)
  // One whose place was not noted counts as sent before.
  assert.equal(beginCompaction([{ id: 5, text: '/compact', before: [] }], 40)[0]!.begun, true)
  // One that seems not to have arrived stays as it is.
  const lost = [{ id: 6, text: '/compact', before: [], lost: true }]
  assert.equal(beginCompaction(lost, 40), lost)
})

test('/compact is told from other messages, with or without words for the summary', () => {
  assert.equal(isCompactCommand('/compact'), true)
  assert.equal(isCompactCommand(' /compact keep the plan '), true)
  assert.equal(isCompactCommand('/compactor'), false)
  assert.equal(isCompactCommand('please /compact'), false)
})

test('what a command that ran apart from the conversation printed is shown, in Markdown', () => {
  const read = (entry: unknown) => parseClaudeTranscriptLine(JSON.stringify(entry))
  const line = (content: string, more: Record<string, unknown> = {}) => read({ type: 'system', uuid: 'o', subtype: 'local_command', content, ...more })
  const findings = 'src/cart.js:3 — important — the loop runs one past the end.\nsrc/cart.js:8 — nit — no case for an empty cart.'
  assert.deepEqual(line(`<local-command-stdout>${findings}</local-command-stdout>`), [{ kind: 'command-output', id: 'o', text: findings, isError: false, markdown: true }])
  // With nothing found, it says so.
  assert.equal(line('<local-command-stdout>(none)</local-command-stdout>').length, 1)
  // One that failed says why, rather than leave the turn looking done with nothing in it.
  assert.deepEqual(line('<local-command-stderr>The review could not finish</local-command-stderr>'), [{ kind: 'command-output', id: 'o', text: 'The review could not finish', isError: true }])
  // Claude Code's own commands name themselves or say how they ended, and their short notices stay out.
  for (const [command, text] of [['model', 'Set model to Sonnet'], ['rename', 'Session renamed to: docs'], ['clear', 'Cleared'], ['compact', 'Compacted']] as const)
    assert.deepEqual(line(`<local-command-stdout>${text}</local-command-stdout>`, { commandRun: { command, args: '' } }), [])
  assert.equal((line('<local-command-stdout>/btw isn\'t available in this environment.</local-command-stdout>', { commandOutcome: { kind: 'unavailable_headless' } })[0] as { markdown?: boolean }).markdown, undefined)
  // Older versions recorded a command's output as the user's turn: it stays out, as does the name line.
  assert.deepEqual(read({ type: 'user', uuid: 'u', message: { content: '<local-command-stdout>Set model to Sonnet</local-command-stdout>' } }), [])
  assert.deepEqual(line('<command-name>/code-review</command-name>\n<command-message>code-review</command-message>').filter((e) => e.kind === 'command-output'), [])
  // The findings come once: not from the command's own agent as well.
  assert.deepEqual(read({ type: 'assistant', uuid: 'a', isSidechain: true, message: { content: [{ type: 'text', text: findings }] } }), [])
})
