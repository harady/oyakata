import { test } from 'node:test'
import assert from 'node:assert/strict'
import { codexToolSummary, hasChatView, isCodexInjected, parseCodexRolloutLine, reduceChat, streamingReplyText } from './index.ts'

const item = (payload: object) => JSON.stringify({ timestamp: '2026-01-01T00:00:00Z', type: 'response_item', payload })
const read = (...lines: string[]) => reduceChat([], lines.flatMap((l, i) => parseCodexRolloutLine(l, `@${i}`)))

test('the saved plan replaces the streamed body even when the file omits its item ID', () => {
  const body = '# Steps\n\n1. Read\n2. Check'
  const plan = item({ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: '<proposed_plan>\r\n' + body + '\n</proposed_plan>\n' }] })
  const saved = read(plan)
  assert.equal(saved[0]?.kind === 'text' && saved[0].text, body)
  const reply = { messageId: 'plan-1', blocks: [{ index: 0, text: body + '\n' }], ended: true as const }
  assert.deepEqual(streamingReplyText(reply, saved), [])
  const next = item({ type: 'message', role: 'user', content: [{ type: 'input_text', text: 'Again' }] })
  assert.deepEqual(streamingReplyText(reply, read(plan, next)), [body + '\n'])
  assert.deepEqual(streamingReplyText({ ...reply, blocks: [{ index: 0, text: '# Steps\n\n3. Other' }] }, saved), ['# Steps\n\n3. Other'])
})

test('only a whole plan in an assistant reply loses its delimiters', () => {
  const plan = '<proposed_plan>\nExample\n</proposed_plan>'
  for (const text of ['Example:\n' + plan, plan + '\nMore', '<proposed_plan>\nUnfinished', '<proposed_plan>\n</proposed_plan>']) {
    const [message] = read(item({ type: 'message', role: 'assistant', content: [{ type: 'output_text', text }] }))
    assert.equal(message?.kind === 'text' && message.text, text)
  }
  const code = '    <proposed_plan>\n    keep indentation\n    </proposed_plan>\n\n~~~xml\n' + plan + '\n~~~'
  const [wrapped] = read(item({ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: '<proposed_plan>\r\n' + code + '\r\n</proposed_plan>' }] }))
  assert.equal(wrapped?.kind === 'text' && wrapped.text, code)
  const quoted = 'Explain this:\n' + plan
  const [user] = read(item({ type: 'message', role: 'user', content: [{ type: 'input_text', text: quoted }] }))
  assert.equal(user?.kind === 'user' && user.text, quoted)
})

test('Codex has a chat view', () => {
  assert.equal(hasChatView('codex'), true)
  assert.equal(hasChatView('grok'), false)
})

test('user and assistant messages, without the text Codex adds', () => {
  const items = read(
    JSON.stringify({ type: 'session_meta', payload: { id: 'x', cwd: '/w' } }),
    item({ type: 'message', role: 'developer', content: [{ type: 'input_text', text: '<permissions instructions>…' }] }),
    item({
      type: 'message',
      role: 'user',
      content: [
        { type: 'input_text', text: '# AGENTS.md instructions for /w\n\n<INSTRUCTIONS>…</INSTRUCTIONS>' },
        { type: 'input_text', text: '<environment_context>\n  <cwd>/w</cwd>\n</environment_context>' },
      ],
    }),
    item({
      type: 'message',
      id: 'u1',
      role: 'user',
      content: [
        { type: 'input_text', text: '<image name=[Image #1] path="a.png">' },
        { type: 'input_image', image_url: 'data:image/png;base64,iVBORw0K' },
        { type: 'input_text', text: '</image>' },
        { type: 'input_text', text: 'What is in this picture?' },
      ],
    }),
    item({ type: 'reasoning', id: 'r1', summary: [], encrypted_content: 'zzz' }),
    item({ type: 'message', id: 'a1', role: 'assistant', phase: 'final_answer', content: [{ type: 'output_text', text: 'A **cat**.' }] }),
  )
  assert.deepEqual(items, [
    { kind: 'user', id: 'u1', text: 'What is in this picture?', images: ['data:image/png;base64,iVBORw0K'], at: Date.parse('2026-01-01T00:00:00Z') },
    { kind: 'text', id: 'a1', text: 'A **cat**.', messageId: 'a1' },
  ])
})

test('a user message keeps when Codex recorded it, when the line says', () => {
  const message = { type: 'response_item', payload: { type: 'message', id: 'u', role: 'user', content: [{ type: 'input_text', text: 'Hi' }] } }
  const [stamped] = parseCodexRolloutLine(JSON.stringify({ timestamp: '2026-05-25T10:52:59.123Z', ...message }))
  assert.equal(stamped?.kind === 'user' && stamped.at, Date.parse('2026-05-25T10:52:59.123Z'))
  for (const timestamp of [undefined, 'not a time']) {
    const [plain] = parseCodexRolloutLine(JSON.stringify({ timestamp, ...message }))
    assert.equal(plain?.kind === 'user' && 'at' in plain, false)
  }
})

test('a message the user wrote in tags is kept unless it is wholly one tag', () => {
  assert.equal(isCodexInjected('<turn_aborted>\nThe user interrupted.\n</turn_aborted>'), true)
  assert.equal(isCodexInjected('<b>bold</b> is HTML'), false)
  assert.equal(isCodexInjected('Fix the <div> layout'), false)
})

test('only the first user message of a known Codex turn can be used to rewind', () => {
  const id = '0a0b0c0d-1111-7222-8333-944455566677'
  const event = (type: string) => parseCodexRolloutLine(JSON.stringify({ type: 'event_msg', payload: { type, turn_id: id } }))
  const user = (id: string, text: string) => parseCodexRolloutLine(item({ type: 'message', id, role: 'user', content: [{ type: 'input_text', text }] }))
  const turn = { firstUserIn: null }
  const earlier = reduceChat([], [...user('legacy', 'Old history'), ...event('task_started')], turn)
  const messages = reduceChat(earlier, [
    ...user('injected', '<environment_context>x</environment_context>'),
    ...user('first', 'A fresh prompt'),
    ...user('steer', 'A message sent into the same turn'),
    ...event('turn_started'),
    ...user('mail', '[Oyakata: a message from another session]'),
    ...user('steer-again', 'A follow-up'),
    ...event('task_started'),
    ...event('task_complete'),
    ...user('unmarked', 'No turn boundary'),
  ], turn)
  assert.deepEqual(messages.map((m) => m.kind === 'user' && [m.id, m.codexTurnId]), [
    ['legacy', undefined], ['first', id], ['steer', undefined], ['mail', undefined], ['steer-again', undefined], ['unmarked', undefined],
  ])
})

test('a call that failed or did not run is told from one that worked', () => {
  const isError = (output: string) => read(
    item({ type: 'custom_tool_call', name: 'apply_patch', input: '*** Begin Patch\n*** Add File: a.txt\n+hi\n*** End Patch', call_id: 'c1' }),
    item({ type: 'custom_tool_call_output', call_id: 'c1', output }),
  ).some((entry) => entry.kind === 'tool' && entry.isError)
  for (const output of ['Command blocked by PreToolUse hook: use the test script', 'Tool call blocked by PreToolUse hook: no. Tool: mcp__docs__write', 'patch rejected by user', 'exec command rejected by user',
    'aborted by user after 3.2s', 'Wall time: 5.8 seconds\naborted by user', 'Patch rejected because it is empty',
    'Chunk ID: 9468f9\nWall time: 0.6277 seconds\nProcess exited with code 3\nOriginal token count: 0\nOutput:\n', 'apply_patch verification failed: Failed to find expected lines in a.txt']) assert.equal(isError(output), true, output)
  for (const output of ['Exit code: 0\nWall time: 0 seconds\nOutput:\nCommand blocked by PreToolUse hook: as a test prints it',
    'Chunk ID: 9468f9\nWall time: 0.6 seconds\nProcess exited with code 0\nOriginal token count: 9\nOutput:\nExit code: 1', 'Chunk ID: 9468f9\nWall time: 1.0 seconds\nProcess running with session ID 7\nOutput:\n', 'Success. Updated the following files:\nA a.txt']) assert.equal(isError(output), false, output)
})

test('tool calls get their output, matched by call ID', () => {
  const items = read(
    item({ type: 'function_call', name: 'shell_command', arguments: '{"command":"git status","workdir":"/w"}', call_id: 'c1' }),
    item({ type: 'function_call_output', call_id: 'c1', output: 'Exit code: 0\nWall time: 0.1 seconds\nOutput:\nclean' }),
    item({ type: 'custom_tool_call', name: 'apply_patch', input: '*** Begin Patch\n*** Update File: src/a.ts\n@@\n-x\n+y\n*** End Patch', call_id: 'c2' }),
    item({ type: 'custom_tool_call_output', call_id: 'c2', output: [{ type: 'input_text', text: 'Exit code: 1\nOutput:\n\u001b[31mfailed\u001b[0m' }] }),
  )
  assert.deepEqual(items, [
    { kind: 'tool', id: 'c1', name: 'Shell', summary: 'git status', result: 'Exit code: 0\nWall time: 0.1 seconds\nOutput:\nclean', isError: false },
    {
      kind: 'tool',
      id: 'c2',
      name: 'Edit',
      summary: 'src/a.ts',
      result: 'Exit code: 1\nOutput:\nfailed',
      isError: true,
      edits: [{ path: 'src/a.ts', added: 1, removed: 1, lines: [{ kind: 'del', text: 'x' }, { kind: 'add', text: 'y' }] }],
    },
  ])
})

test('the edit row and its diff point to the destination of a moved file', () => {
  const patch = '*** Begin Patch\n*** Update File: src/old.ts\n*** Move to: src/new name.ts\n@@\n-old\n+new\n*** End Patch'
  for (const call of [
    { type: 'custom_tool_call', input: patch },
    { type: 'custom_tool_call', name: 'exec', input: 'await tools.apply_patch(' + JSON.stringify(patch) + ')' },
    { type: 'function_call', arguments: JSON.stringify({ input: patch }) },
  ]) {
    const [edit] = read(item({ name: 'apply_patch', ...call, call_id: 'edit' }))
    assert.ok(edit?.kind === 'tool')
    assert.equal(edit.edits?.[0]?.path, 'src/new name.ts')
    assert.equal(edit.summary, 'src/new name.ts')
  }
})

test('a literal code-mode patch shows its file and the lines to change', () => {
  const patch = '*** Begin Patch\n*** Update File: colors.js\n@@\n-gray\n+teal\n*** End Patch'
  const direct = item({ type: 'custom_tool_call', name: 'apply_patch', input: patch, call_id: 'p' })
  const script = (input: string) => item({ type: 'custom_tool_call', name: 'exec', input, call_id: 'p' })
  const wrapped = 'text(await tools.apply_patch(' + JSON.stringify(patch) + '))'
  assert.deepEqual(read(script(wrapped)), read(direct))
  assert.deepEqual(read(script('await tools.apply_patch(' + JSON.stringify(patch) + ')')), read(direct))
  const [dynamic] = read(script('await tools.apply_patch(variable)'))
  assert.ok(dynamic?.kind === 'tool' && !dynamic.edits)
  const [more] = read(script(wrapped + '; other()'))
  assert.ok(more?.kind === 'tool' && !more.edits)
})

test('code mode scripts are named by the tool they call', () => {
  assert.deepEqual(codexToolSummary('exec', 'const r = await tools.shell_command({"command":"ls -la\\nwc"})'), { name: 'Shell', summary: 'ls -la' })
  assert.deepEqual(codexToolSummary('exec', 'text(await tools.image_gen__imagegen({prompt: "x"}))'), { name: 'Image generation', summary: 'x' })
  assert.deepEqual(codexToolSummary('shell', '{"command":["bash","-lc","npm test"]}'), { name: 'Shell', summary: 'npm test' })
  assert.deepEqual(codexToolSummary('exec', "await tools.mcp__node_repl__js({code: 'x', title: 'Check files'})"), { name: 'node_repl js', summary: 'Check files' })
  assert.deepEqual(codexToolSummary('view_image', '{"path":"/w/a.png"}'), { name: 'View image', summary: '/w/a.png' })
})

test('web searches and interruptions', () => {
  const items = read(
    item({ type: 'web_search_call', id: 'ws1', status: 'completed', action: { type: 'search', query: 'node streams' } }),
    JSON.stringify({ type: 'event_msg', payload: { type: 'turn_aborted', turn_id: 't1', reason: 'interrupted' } }),
    JSON.stringify({ type: 'event_msg', payload: { type: 'agent_message', message: 'shown once, from the response item' } }),
  )
  assert.deepEqual(items, [
    { kind: 'tool', id: 'ws1', name: 'Web search', summary: 'node streams', result: 'node streams', isError: false },
    { kind: 'notice', id: 't1', text: 'Interrupted' },
  ])
})

test('a failed turn says why in Codex\'s words; a finished one adds nothing', () => {
  const limit = 'You have hit your usage limit. Try again at 4:38 PM.'
  const items = read(
    JSON.stringify({ type: 'event_msg', payload: { type: 'task_complete', turn_id: 't1', last_agent_message: null, error: { message: limit, codex_error_info: 'usage_limit_exceeded' } } }),
    JSON.stringify({ type: 'event_msg', payload: { type: 'task_complete', turn_id: 't2', last_agent_message: 'done', error: null } }),
    JSON.stringify({ type: 'event_msg', payload: { type: 'task_complete', turn_id: 't3', error: { message: '  ' } } }),
    JSON.stringify({ type: 'event_msg', payload: { type: 'task_complete', turn_id: 't4', error: { message: '{"error":{"message":"Not with this account.","type":"invalid_request_error"}}' } } }),
    JSON.stringify({ type: 'event_msg', payload: { type: 'task_complete', turn_id: 't5', error: { message: '{ not JSON' } } }),
  )
  const failed = (id: string, text: string) => ({ kind: 'command-output', id: `${id}:error`, text, isError: true })
  // The service's own answer is JSON: only its sentence is shown.
  assert.deepEqual(items, [failed('t1', limit), failed('t4', 'Not with this account.'), failed('t5', '{ not JSON')])
})

test('a line read twice is shown once, and broken lines are skipped', () => {
  const line = item({ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'hi' }] })
  const once = parseCodexRolloutLine(line, '@10')
  assert.equal(reduceChat(reduceChat([], once), parseCodexRolloutLine(line, '@10')).length, 1)
  assert.deepEqual(parseCodexRolloutLine('{not json'), [])
  assert.deepEqual(parseCodexRolloutLine(item({ type: 'message', role: 'user', content: 'odd' })), [])
})

test('an image a tool gave is kept with the call, not as "[image]" in its output', () => {
  const png = 'data:image/png;base64,iVBORw0KGgo='
  const [tool] = read(
    item({ type: 'custom_tool_call', call_id: 'c1', name: 'exec', input: 'generatedImage(await tools.image_gen__imagegen({prompt: "a girl jumping"}))' }),
    item({
      type: 'custom_tool_call_output',
      call_id: 'c1',
      output: [
        { type: 'input_text', text: 'Script completed' },
        { type: 'input_image', image_url: png, detail: 'original' },
        { type: 'input_image', image_url: 'https://example.com/x.png' },
      ],
    }),
  )
  assert.ok(tool?.kind === 'tool')
  assert.equal(tool.name, 'Image generation')
  assert.deepEqual(tool.images, [png])
  // One that is not an image's data still says it was there.
  assert.equal(tool.result, 'Script completed\n[image]')
})

test('the file Codex saved an image it made to goes with the image', () => {
  const png = 'data:image/png;base64,iVBORw0KGgo='
  const saved = 'Generated images are saved to C:\\home\\.codex\\generated_images\\019a as C:\\home\\.codex\\generated_images\\019a\\exec-1.png by default.\nIf you need to use a generated image at another path, copy it.'
  const [result] = parseCodexRolloutLine(item({ type: 'custom_tool_call_output', call_id: 'c1', output: [{ type: 'input_image', image_url: png }, { type: 'input_text', text: saved }] }))
  assert.ok(result?.kind === 'tool-result')
  assert.deepEqual(result.imageFiles, ['C:\\home\\.codex\\generated_images\\019a\\exec-1.png'])
  // Two images and one file: which is which is not known, so neither says.
  const [two] = parseCodexRolloutLine(item({ type: 'custom_tool_call_output', call_id: 'c1', output: [{ type: 'input_image', image_url: png }, { type: 'input_image', image_url: png }, { type: 'input_text', text: saved }] }))
  assert.ok(two?.kind === 'tool-result' && two.imageFiles === undefined)
})

test("an image generation call's own image is kept", () => {
  const [tool] = read(item({ type: 'image_generation_call', id: 'ig', status: 'completed', revised_prompt: 'a girl', result: 'iVBORw0KGgo=' }))
  assert.ok(tool?.kind === 'tool' && tool.images?.[0] === 'data:image/png;base64,iVBORw0KGgo=')
  const [bad] = read(item({ type: 'image_generation_call', id: 'ig', status: 'completed', revised_prompt: 'a girl', result: 'not base64!' }))
  assert.ok(bad?.kind === 'tool' && bad.images === undefined)
})

test('Codex questions to the user are answered by the call output, by question ID', () => {
  const items = read(
    item({ type: 'function_call', name: 'request_user_input', arguments: JSON.stringify({ questions: [{ id: 'layout', header: 'Layout', question: 'Tabs or one page?', options: [] }, { id: 'names', question: 'Keep the old names?', options: [], isSecret: true }] }), call_id: 'c1' }),
    item({ type: 'function_call_output', call_id: 'c1', output: JSON.stringify({ answers: { layout: { answers: ['Tabs'] } } }) }),
  )
  const tool = items[0]
  assert.ok(tool && tool.kind === 'tool')
  assert.deepEqual(tool.asks, [
    { question: 'Tabs or one page?', id: 'layout', answer: 'Tabs' },
    { question: 'Keep the old names?', id: 'names', secret: true },
  ])
})

test('where Codex compacted the conversation, one notice says so, and the history it kept is not shown again', () => {
  const compacted = JSON.stringify({ timestamp: '2026-05-25T10:52:59Z', type: 'compacted', payload: { message: '', replacement_history: [{ type: 'message', role: 'user', content: [{ type: 'input_text', text: 'an earlier message' }] }] } })
  assert.deepEqual(parseCodexRolloutLine(compacted, 'line-9'), [{ kind: 'notice', id: 'line-9', text: 'Session compacted', compaction: { fromTokens: 0 } }])
  // Its event says the same: not shown twice.
  assert.deepEqual(parseCodexRolloutLine(JSON.stringify({ type: 'event_msg', payload: { type: 'context_compacted' } })), [])
})
