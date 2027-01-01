import { test } from 'node:test'
import assert from 'node:assert/strict'
import { NEW_ACP_CHAT, acpChatChanges, acpChatCutOff, acpChatTurnEnded, acpChatUserMessage, latestTodos, parseAcpLine, reduceAcpChat, reduceChat, acpPromptLine, type AcpChat } from './index.ts'
import { foldFinishedTurns, groupToolRuns } from './toolRuns.ts'
import type { AcpUpdate } from './acp.ts'

// Lines as Antigravity CLI 1.5.20's `agy acp` wrote them for one turn, cut down.
const TURN = [
  '{"jsonrpc":"2.0","method":"session/update","params":{"sessionId":"s-1","update":{"sessionUpdate":"agent_thought_chunk","content":{"type":"text","text":"Planning"}}}}',
  '{"jsonrpc":"2.0","method":"session/update","params":{"sessionId":"s-1","update":{"sessionUpdate":"tool_call","toolCallId":"call_1","status":"in_progress","kind":"execute","title":"Set-Content note.txt hi"}}}',
  '{"jsonrpc":"2.0","method":"session/update","params":{"sessionId":"s-1","update":{"sessionUpdate":"tool_call_update","toolCallId":"call_1","status":"pending","kind":"execute"}}}',
  '{"jsonrpc":"2.0","method":"session/update","params":{"sessionId":"s-1","update":{"sessionUpdate":"tool_call_update","toolCallId":"call_1","status":"completed","kind":"execute","content":[{"type":"content","content":{"type":"text","text":"Command exited with code 0."}}]}}}',
  '{"jsonrpc":"2.0","method":"session/update","params":{"sessionId":"s-1","update":{"sessionUpdate":"agent_message_chunk","content":{"type":"text","text":"do"}}}}',
  '{"jsonrpc":"2.0","method":"session/update","params":{"sessionId":"s-1","update":{"sessionUpdate":"agent_message_chunk","content":{"type":"text","text":"ne"}}}}',
]

const follow = (chat: AcpChat, lines: readonly string[]) =>
  lines.flatMap(parseAcpLine).reduce((c, e) => (e.kind === 'update' ? reduceAcpChat(c, e.update) : c), chat)

test('a turn becomes the chat’s items: the user’s message, the tool call with its result, the reply', () => {
  let chat = acpChatUserMessage(NEW_ACP_CHAT, 'Create note.txt', [], 5)
  chat = follow(chat, TURN)
  chat = acpChatTurnEnded(chat, 'Stop')
  assert.deepEqual(
    chat.items.map((i) => ({ ...i, id: i.kind === 'tool' ? i.id : '' })),
    [
      { kind: 'user', id: '', text: 'Create note.txt', images: [], at: 5 },
      { kind: 'tool', id: 'call_1', name: 'Shell', summary: 'Set-Content note.txt hi', result: 'Command exited with code 0.' },
      { kind: 'text', id: '', text: 'done' },
    ],
  )
  assert.equal(chat.open, null)
})

test('a finished turn lists the files its successful calls changed, also when replayed', () => {
  const line = (fields: object) => JSON.stringify({
    jsonrpc: '2.0', method: 'session/update',
    params: { sessionId: 's', update: { sessionUpdate: 'tool_call_update', toolCallId: 'edit', ...fields } },
  })
  const before = 'unchanged\n'.repeat(500)
  const content = [
    { type: 'diff', path: 'page.txt', oldText: before + 'old', newText: before + 'new' },
    { type: 'diff', path: 'notes.txt', oldText: null, newText: 'first\nsecond\n' },
    { type: 'diff', path: 'missing.txt' },
  ]
  const files = (chat: AcpChat) => foldFinishedTurns(groupToolRuns(chat.items), false).find((i) => i.kind === 'turn-changes')?.files
  const start = line({ sessionUpdate: 'tool_call', status: 'pending', kind: 'edit', content })
  const done = line({ status: 'completed' })
  const running = follow(NEW_ACP_CHAT, [start])
  assert.equal(files(running), undefined)
  assert.equal(files(follow(running, [line({ status: 'failed' })])), undefined)
  assert.equal(files(acpChatTurnEnded(running, 'Interrupt')), undefined)
  assert.equal(files(follow(running, [line({ content: [] }), done])), undefined)
  const changed = files(follow(running, [done]))!
  assert.deepEqual(changed.map((f) => [f.path, f.added, f.removed]), [['page.txt', 1, 1], ['notes.txt', 2, 0]])
  assert.deepEqual(changed[0]!.edits[0]!.lines.slice(-2), [{ kind: 'del', text: 'old' }, { kind: 'add', text: 'new' }])
  assert.deepEqual(files(follow(NEW_ACP_CHAT, [line({ status: 'completed', content })])), changed)
  assert.deepEqual(files(follow(NEW_ACP_CHAT, [done, line({ content })])), changed)
  const revised = line({ content: [{ type: 'diff', path: 'gone.txt', oldText: 'gone', newText: '' }] })
  assert.deepEqual(files(follow(running, [revised, done]))?.map((f) => [f.path, f.removed]), [['gone.txt', 1]])
})

test('tool output and the final status can arrive in separate updates', () => {
  const line = (fields: object) => JSON.stringify({
    jsonrpc: '2.0', method: 'session/update',
    params: { sessionId: 's-1', update: { sessionUpdate: 'tool_call_update', toolCallId: 'call_1', ...fields } },
  })
  const output = (text: string) => line({ content: [{ type: 'content', content: { type: 'text', text } }] })
  const running = follow(NEW_ACP_CHAT, [TURN[1]!, output('first'), output('latest'), line({ title: 'Updated' })])
  const tool = (chat: AcpChat) => chat.items.find((i) => i.kind === 'tool')!
  assert.equal(tool(running).result, undefined)
  for (const status of ['completed', 'failed']) {
    const done = follow(running, [line({ status })])
    assert.equal(tool(done).result, 'latest')
    assert.equal(!!tool(done).isError, status === 'failed')
    assert.equal(tool(follow(done, [output('final')])).result, 'final')
  }
  assert.equal(tool(follow(running, [TURN[3]!])).result, 'Command exited with code 0.')
  assert.equal(tool(follow(running, [line({ status: 'completed', content: [] })])).result, '')
})

test('a replayed history shows the user’s words and the replies, each in its chunks', () => {
  const replay = [
    '{"jsonrpc":"2.0","method":"session/update","params":{"sessionId":"s-1","update":{"sessionUpdate":"user_message_chunk","content":{"type":"text","text":"Hel"}}}}',
    '{"jsonrpc":"2.0","method":"session/update","params":{"sessionId":"s-1","update":{"sessionUpdate":"user_message_chunk","content":{"type":"text","text":"lo"}}}}',
    '{"jsonrpc":"2.0","method":"session/update","params":{"sessionId":"s-1","update":{"sessionUpdate":"agent_message_chunk","content":{"type":"text","text":"Hi."}}}}',
    '{"jsonrpc":"2.0","method":"session/update","params":{"sessionId":"s-1","update":{"sessionUpdate":"user_message_chunk","content":{"type":"text","text":"Again"}}}}',
  ]
  const chat = follow(NEW_ACP_CHAT, replay)
  assert.deepEqual(
    chat.items.map((i) => [i.kind, 'text' in i ? i.text : '']),
    [
      ['user', 'Hello'],
      ['text', 'Hi.'],
      ['user', 'Again'],
    ],
  )
})

test('a turn cut off by a limit says so, and one that ended by itself does not', () => {
  for (const [stopReason, words] of [['max_tokens', /cut off/], ['max_turn_requests', /limit of steps/]] as const) {
    const last = acpChatCutOff(NEW_ACP_CHAT, { stopReason })?.items.at(-1)
    assert.ok(last?.kind === 'notice' && words.test(last.text))
  }
  for (const result of [{ stopReason: 'end_turn' }, { stopReason: 'cancelled' }, { stopReason: 'constructor' }, { stopReason: ['max_tokens'] }, { stopReason: { toString: null } }, {}, null, undefined]) assert.equal(acpChatCutOff(NEW_ACP_CHAT, result), null)
})

test('a failed tool call is marked, and a stopped or failed turn says so', () => {
  const failed = follow(NEW_ACP_CHAT, [
    '{"jsonrpc":"2.0","method":"session/update","params":{"sessionId":"s-1","update":{"sessionUpdate":"tool_call","toolCallId":"c","status":"in_progress","kind":"edit","title":"a.txt"}}}',
    '{"jsonrpc":"2.0","method":"session/update","params":{"sessionId":"s-1","update":{"sessionUpdate":"tool_call_update","toolCallId":"c","status":"failed","content":[{"type":"content","content":{"type":"text","text":"Denied"}}]}}}',
  ])
  assert.deepEqual(failed.items[0], { kind: 'tool', id: 'c', name: 'Edit', summary: 'a.txt', result: 'Denied', isError: true })
  assert.equal(acpChatTurnEnded(failed, 'Interrupt').items.at(-1)?.kind, 'notice')
  // A call under way is stopped with the turn; one that ended keeps its result.
  const underWay = follow(failed, ['{"jsonrpc":"2.0","method":"session/update","params":{"sessionId":"s-1","update":{"sessionUpdate":"tool_call","toolCallId":"d","status":"in_progress","kind":"execute","title":"sleep 600"}}}'])
  const stoppedIn = (chat: AcpChat) => chat.items.flatMap((i) => (i.kind === 'tool' && i.stopped ? [i.id] : []))
  for (const end of ['Interrupt', 'StopFailure'] as const) assert.deepEqual(stoppedIn(acpChatTurnEnded(underWay, end)), ['d'])
  assert.deepEqual(stoppedIn(acpChatTurnEnded(underWay, 'Stop')), [])
  // A result that comes after all holds; a title alone does not set it going again.
  const said = (more: object) => [JSON.stringify({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 's-1', update: { sessionUpdate: 'tool_call_update', toolCallId: 'd', ...more } } })]
  for (const end of ['Interrupt', 'StopFailure'] as const) {
    const titled = follow(acpChatTurnEnded(underWay, end), said({ title: 'sleep 600 (cancelled)' }))
    assert.deepEqual(stoppedIn(titled), ['d'])
    for (const status of ['completed', 'failed']) assert.deepEqual(stoppedIn(follow(titled, said({ status }))), [])
  }
  const error = acpChatTurnEnded(failed, 'StopFailure', 'Quota exhausted').items.at(-1)
  assert.deepEqual(error && { kind: error.kind, text: 'text' in error ? error.text : '' }, { kind: 'command-output', text: 'Quota exhausted' })
})

test('only what changed is sent: new items, and those written again as revisions', () => {
  const first = follow(acpChatUserMessage(NEW_ACP_CHAT, 'Create note.txt', [], 5), TURN.slice(0, 2))
  const later = follow(first, TURN.slice(2))
  const changes = acpChatChanges(first.items, later.items)!
  // The tool call that ended is written again; the reply is new; the user's message is not sent again.
  assert.deepEqual(
    changes.map((c) => (c.kind === 'revision' ? `revision:${c.item.kind}` : c.kind)),
    ['revision:tool', 'text'],
  )
  // Followed on the page, the result is the same as everything sent at once.
  assert.deepEqual(reduceChat(reduceChat([], first.items), changes), later.items)
  // A reply that grows is written again, not added twice.
  const grown = follow(later, ['{"jsonrpc":"2.0","method":"session/update","params":{"sessionId":"s-1","update":{"sessionUpdate":"agent_message_chunk","content":{"type":"text","text":"!"}}}}'])
  const more = acpChatChanges(later.items, grown.items)!
  assert.equal(more.length, 1)
  assert.equal(more[0]!.kind, 'revision')
  assert.equal(reduceChat(later.items, more).at(-1)?.kind === 'text' && (reduceChat(later.items, more).at(-1) as { text: string }).text, 'done!')
  // Nothing changed: nothing to send. Items gone: all afresh.
  assert.deepEqual(acpChatChanges(grown.items, grown.items), [])
  assert.equal(acpChatChanges(grown.items, grown.items.slice(1)), null)
})

test('the plan is one task list, kept up to date', () => {
  const plan = (status: string) =>
    `{"jsonrpc":"2.0","method":"session/update","params":{"sessionId":"s-1","update":{"sessionUpdate":"plan","entries":[{"content":"Write it","status":"${status}","priority":"high"},{"content":"Check it","status":"pending","priority":"low"}]}}}`
  const chat = follow(NEW_ACP_CHAT, [plan('in_progress'), plan('completed')])
  assert.equal(chat.items.filter((i) => i.kind === 'tool').length, 1)
  assert.deepEqual(latestTodos(chat.items), [
    { text: 'Write it', status: 'completed' },
    { text: 'Check it', status: 'pending' },
  ])
})

test('the images a tool gave are kept on its call, once it has ended', () => {
  const call = (line: string) => {
    const event = parseAcpLine(line)[0]!
    assert.ok(event.kind === 'update')
    return event.update
  }
  let chat: AcpChat = NEW_ACP_CHAT
  chat = reduceAcpChat(chat, { type: 'tool-call', toolCallId: 'c1', started: true, title: 'read_file', kind: 'read', status: 'in_progress' })
  chat = reduceAcpChat(chat, { ...call('{"jsonrpc":"2.0","method":"session/update","params":{"sessionId":"s","update":{"sessionUpdate":"tool_call_update","toolCallId":"c1","status":"completed","content":[{"type":"content","content":{"type":"text","text":"a picture"}}]}}}'), images: ['oyakata-image://chat/x.jpeg'] } as never)
  const tool = chat.items.find((i) => i.kind === 'tool')
  assert.ok(tool && tool.kind === 'tool')
  assert.deepEqual(tool.images, ['oyakata-image://chat/x.jpeg'])
  assert.equal(tool.result, 'a picture')
})

test('a /compact that ended well says the conversation was compacted; one stopped or failed says nothing of the kind', () => {
  const chat = acpChatUserMessage(NEW_ACP_CHAT, '/compact', [], 1)
  const done = acpChatTurnEnded(chat, 'Stop', undefined, { text: '/compact', listed: true }).items.at(-1)
  assert.equal(done?.kind, 'notice')
  assert.ok(done?.kind === 'notice' && done.compaction)
  assert.ok(!acpChatTurnEnded(chat, 'Interrupt', undefined, { text: '/compact', listed: true }).items.some((i) => i.kind === 'notice' && i.compaction))
  assert.ok(!acpChatTurnEnded(chat, 'StopFailure', 'x', { text: '/compact', listed: true }).items.some((i) => i.kind === 'notice' && i.compaction))
  assert.ok(!acpChatTurnEnded(chat, 'Stop', undefined, { text: 'compact the code', listed: true }).items.some((i) => i.kind === 'notice'))
})

test('a /context that ended well says how much of the context is used, when the agent said', () => {
  const chat = acpChatUserMessage(NEW_ACP_CHAT, '/context', [], 1)
  const context = { used: 31000, size: 256000, percent: 12 }
  const done = acpChatTurnEnded(chat, 'Stop', undefined, { text: '/context', listed: true, context }).items.at(-1)
  assert.ok(done?.kind === 'notice' && done.contextUsed?.percent === 12)
  assert.ok(!acpChatTurnEnded(chat, 'Stop', undefined, { text: '/context', listed: true }).items.some((i) => i.kind === 'notice'))
})

test('no line says it was compacted or measured when the agent does not list the command, or answered in words', () => {
  const asked = acpChatUserMessage(NEW_ACP_CHAT, '/compact', [], 1)
  assert.ok(!acpChatTurnEnded(asked, 'Stop', undefined, { text: '/compact', listed: false }).items.some((i) => i.kind === 'notice'))
  const answered = reduceAcpChat(asked, { type: 'chunk', role: 'agent', text: 'I cannot do that.' })
  assert.ok(!acpChatTurnEnded(answered, 'Stop', undefined, { text: '/compact', listed: true }).items.some((i) => i.kind === 'notice'))
  const context = { used: 1, size: 2, percent: 50 }
  const said = reduceAcpChat(acpChatUserMessage(NEW_ACP_CHAT, '/context', [], 1), { type: 'chunk', role: 'agent', text: 'Used 50%.' })
  assert.ok(!acpChatTurnEnded(said, 'Stop', undefined, { text: '/context', listed: true, context }).items.some((i) => i.kind === 'notice'))
})

test('a replayed first message drops the note sent with it, whole or split over chunks, and whatever it said then', () => {
  const user = (text: string) => '{"jsonrpc":"2.0","method":"session/update","params":{"sessionId":"s-1","update":{"sessionUpdate":"user_message_chunk","content":{"type":"text","text":' + JSON.stringify(text) + '}}}}'
  const sent = (words: string) => acpPromptLine(1, 's-1', 'Fix the typo', [], words)
  const note = (words: string) => (JSON.parse(sent(words)).params.prompt[1].text as string)
  for (const words of ['This session runs inside Oyakata.', 'An older wording of the note,\nover two lines.']) {
    const n = note(words)
    const half = Math.floor(n.length / 2)
    for (const chunks of [['Fix the typo' + n], ['Fix the typo', n], ['Fix the typo', n.slice(0, half), n.slice(half)]]) {
      const chat = follow(NEW_ACP_CHAT, chunks.map(user))
      assert.deepEqual(chat.items.map((i) => [i.kind, 'text' in i ? i.text : '']), [['user', 'Fix the typo']])
    }
  }
})

test('two messages replayed with nothing between them stay two, by their IDs', () => {
  const said = (messageId: string | undefined, text: string): AcpUpdate => ({ type: 'chunk', role: 'user', ...(messageId ? { messageId } : {}), text })
  const chat = [said('m1', 'read '), said('m1', 'part A'), said('m2', 'read part B'), said(undefined, ', please')].reduce(reduceAcpChat, NEW_ACP_CHAT)
  assert.deepEqual(chat.items.map((item) => item.kind === 'user' && [item.id, item.text]), [['m1', 'read part A'], ['m2', 'read part B, please']])
})

test('a tool’s pictures stay whether they come before its end or after, and go with content given without them', () => {
  const tool = (more: Partial<Extract<AcpUpdate, { type: 'tool-call' }>>): AcpUpdate => ({ type: 'tool-call', toolCallId: 'c1', started: false, ...more })
  const picture = { text: 'a picture', images: ['oyakata-image://chat/1'] }
  const done = { status: 'completed' as const }
  const shown = (...updates: AcpUpdate[]) => {
    const item = [tool({ started: true, status: 'in_progress' }), ...updates].reduce(reduceAcpChat, NEW_ACP_CHAT).items[0]!
    return item.kind === 'tool' ? item.images : null
  }
  assert.deepEqual(shown(tool(picture), tool(done)), picture.images)
  assert.deepEqual(shown(tool(done), tool(picture)), picture.images)
  assert.equal(shown(tool({ ...picture, ...done }), tool({ text: '' })), undefined)
  // One made and saved to a file is not among the content, which leaves it.
  assert.deepEqual(shown(tool({ images: picture.images, imagesMade: true }), tool({ text: 'Saved.', ...done })), picture.images)
})

test('a reply that is a picture has it', () => {
  const chat = reduceAcpChat(NEW_ACP_CHAT, { type: 'chunk', role: 'agent', messageId: 'image-1', image: 'oyakata-image://chat/1' })
  assert.deepEqual(chat.items, [{ kind: 'text', id: 'image-1', text: '', images: ['oyakata-image://chat/1'] }])
})
