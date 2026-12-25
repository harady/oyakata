import { mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { acpEnterPlan } from './main/acpSessions.ts'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { reduceChat, setCustomAgents, unshownMessages, type ChatAttachment, type ChatEntry, type ChatItem } from '@oyakata/core'
import { acpAskAside, acpAtRest, acpCancel, acpChatItems, acpCommandNames, acpEnded, acpSend, acpSetOptions, acpStarted, acpTakesPictures, acpUnwatchPage, acpWatch } from './main/acpSessions.ts'
import { onApprovals, pendingApprovals } from './main/approvals.ts'
import type { Terminal } from './main/sessionHost.ts'

function fakeTerminal() {
  const written: string[] = []
  const terminal = {
    pid: 1,
    write: (data: string) => {
      written.push(data)
    },
    resize: () => {},
    kill: () => {},
    onData: () => {},
    onExit: () => {},
    onStatus: () => {},
    statusHook: () => {},
    approvalAnswered: () => {},
    replay: () => true,
  } as unknown as Terminal
  const sent = () => written.flatMap((chunk) => chunk.trim().split('\n').filter(Boolean).map((line) => JSON.parse(line) as Record<string, unknown>))
  return { terminal, sent }
}

const rpc = (o: Record<string, unknown>) => JSON.stringify({ jsonrpc: '2.0', ...o }) + '\n'

test('planning needs confirmation from the running agent before a prompt can go', async () => {
  for (const vendor of ['antigravity', 'grok'] as const) {
    const { terminal, sent } = fakeTerminal()
    const id = 'planning'
    const feed = acpStarted(id, terminal, { vendor, cwd: '/repo', version: '1' }, {
      onSession() {}, onStatus() {}, onInfo() {}, onCommands() {}, onFailed: assert.fail,
    })
    feed(rpc({ id: sent().at(-1)!.id, result: { protocolVersion: 1 } }))
    feed(rpc({ id: sent().at(-1)!.id, result: { sessionId: 'sample' } }))
    const first = acpEnterPlan(id)
    assert.equal(sent().at(-1)!.method, 'session/set_mode')
    assert.deepEqual(sent().at(-1)!.params, { sessionId: 'sample', modeId: 'plan' })
    feed(rpc({ id: sent().at(-1)!.id, error: { code: -32602, message: 'not available' } }))
    assert.equal(await first, false)
    const second = acpEnterPlan(id)
    feed(rpc({ id: sent().at(-1)!.id, result: {} }))
    assert.equal(await second, true)
    const last = acpEnterPlan(id)
    acpEnded(id, terminal)
    assert.equal(await last, false)
  }
})

test('Copilot explains sign-in when it refuses to open a session, without retrying or sending the prompt', () => {
  const { terminal, sent } = fakeTerminal()
  const id = 's_copilot'
  let failure = ''
  const feed = acpStarted(id, terminal, { vendor: 'copilot', cwd: '/repo', version: '0.1.0' }, {
    onSession: () => assert.fail(), onStatus: () => {}, onCommands: () => {}, onInfo: () => {},
    onFailed: (message) => { failure = message },
  })
  try {
    acpSend(id, 'first message', [])
    feed(rpc({ id: sent()[0]!.id, result: { protocolVersion: 1 } }))
    feed(rpc({ id: sent().at(-1)!.id, error: { code: -32000, message: 'Authentication required' } }))
    assert.match(failure, /GitHub Copilot is not signed in.*copilot login in a terminal/)
    assert.deepEqual(sent().map((m) => m.method), ['initialize', 'session/new'])
  } finally {
    acpEnded(id, terminal)
  }
})

test('OpenCode 1.19.6 stops before new or load and explains how to continue', () => {
  for (const resume of [undefined, 'ses_test']) {
    const { terminal, sent } = fakeTerminal()
    const id = 's_old'
    let failure = ''
    const feed = acpStarted(id, terminal, { vendor: 'opencode', cwd: '/repo', version: '0.1.0', resume }, {
      onSession: () => assert.fail(), onStatus: () => {}, onCommands: () => {}, onInfo: () => {},
      onFailed: (message) => { failure = message },
    })
    try {
      feed(rpc({ id: sent()[0]!.id, result: { agentInfo: { version: '1.19.6' } } }))
      assert.match(failure, /1.19.6.*2.6.1.*terminal/)
      assert.deepEqual(sent().map((m) => m.method), ['initialize'])
    } finally {
      acpEnded(id, terminal)
    }
  }
})

test('an agent not signed in says which command signs in', () => {
  for (const [vendor, command] of [['opencode', 'opencode auth login'], ['antigravity', 'agy'], ['grok', 'grok']] as const) {
    const { terminal, sent } = fakeTerminal()
    const id = `s_signed_out_${vendor}`
    let failure = ''
    const feed = acpStarted(id, terminal, { vendor, cwd: '/repo', version: '0.1.0' }, {
      onSession: () => assert.fail(), onStatus: () => {}, onCommands: () => {}, onInfo: () => {},
      onFailed: (message) => { failure = message },
    })
    feed(rpc({ id: sent().at(-1)!.id, result: { protocolVersion: 1 } }))
    feed(rpc({ id: sent().at(-1)!.id, error: { code: -32000, message: 'Authentication required' } }))
    assert.match(failure, new RegExp(`Run ${command} in a terminal`))
    acpEnded(id, terminal)
  }
})

test('OpenCode accepts only choices from this session and follows changes reported by the agent', () => {
  const { terminal, sent } = fakeTerminal()
  const id = 's_open'
  const current: string[] = []
  const feed = acpStarted(id, terminal, { vendor: 'opencode', cwd: '/repo', version: '0.1.0' }, {
    onSession: () => {}, onStatus: () => {}, onCommands: () => {}, onFailed: (m) => assert.fail(m),
    onInfo: (info) => { if (info.acpOptions) current.push(info.acpOptions[0]?.current ?? '') },
  })
  const config = (currentValue: string) => [{
    id: 'effort', name: 'Effort', type: 'select', currentValue,
    options: [{ value: 'low', name: 'Low' }, { value: 'high', name: 'High' }],
  }]
  const change = (value: string) => acpSetOptions(id, { config: [{ configId: 'effort', value }] })
  try {
    feed(rpc({ id: sent().at(-1)!.id, result: { protocolVersion: 1 } }))
    feed(rpc({ id: sent().at(-1)!.id, result: { sessionId: 'ses_1', configOptions: config('low') } }))
    assert.equal(change('unlisted'), false)
    assert.equal(change('high'), true)
    assert.deepEqual(current, ['low'])
    feed(rpc({ id: sent().at(-1)!.id, result: { configOptions: config('high') } }))
    feed(rpc({ method: 'session/update', params: { sessionId: 'ses_1', update: { sessionUpdate: 'config_option_update', configOptions: [] } } }))
    assert.deepEqual(current, ['low', 'high', ''])
    assert.equal(change('low'), false)
  } finally {
    acpEnded(id, terminal)
  }
})

test('mid-turn sends queue behind the active turn, notify queued state, and keep turn order', async () => {
  const { terminal, sent } = fakeTerminal()
  const statuses: string[] = []
  const queuedEvents: boolean[] = []
  const watched: { entries: ChatEntry[]; reset: boolean }[] = []

  const feed = acpStarted('s_queue', terminal, { vendor: 'antigravity', cwd: '/repo', version: '0.1.0' }, {
    onSession: () => {},
    onStatus: (e) => statuses.push(e.name),
    onInfo: () => {},
    onCommands: () => {},
    onQueued: (pending) => queuedEvents.push(pending),
    onFailed: (m) => assert.fail(`unexpected failure: ${m}`),
  })
  acpWatch('s_queue', 'win-1', (entries, reset) => watched.push({ entries, reset }))

  // Complete initialize and session/new.
  const initId = sent().find((m) => m.method === 'initialize')!.id as number
  feed(rpc({ id: initId, result: { protocolVersion: 1 } }))
  const newId = sent().find((m) => m.method === 'session/new')!.id as number
  feed(rpc({ id: newId, result: { sessionId: 'acp-1' } }))

  // First turn starts immediately.
  assert.equal(acpSend('s_queue', 'first', []), true)
  const prompts1 = sent().filter((m) => m.method === 'session/prompt')
  assert.equal(prompts1.length, 1)
  const p1Id = prompts1[0]!.id as number

  // Agent streams part of reply 1.
  feed(rpc({ method: 'session/update', params: { sessionId: 'acp-1', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'part 1 ' } } } }))

  // Two messages arrive mid-turn: both must queue without sending session/prompt yet or splitting reply 1.
  assert.equal(acpSend('s_queue', 'second', []), true)
  assert.equal(acpSend('s_queue', 'third', []), true)
  assert.deepEqual(queuedEvents, [true])
  assert.equal(sent().filter((m) => m.method === 'session/prompt').length, 1)

  // Finish reply 1.
  feed(rpc({ method: 'session/update', params: { sessionId: 'acp-1', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'part 2' } } } }))
  feed(rpc({ id: p1Id, result: { stopReason: 'end_turn' } }))

  // Turn 2 ("second") starts immediately after turn 1, keeping status active and queued=true (because "third" remains).
  assert.deepEqual(queuedEvents, [true])
  assert.deepEqual(statuses, ['UserPromptSubmit', 'UserPromptSubmit'])
  const prompts2 = sent().filter((m) => m.method === 'session/prompt')
  assert.equal(prompts2.length, 2)
  assert.deepEqual(prompts2[1]!.params, { sessionId: 'acp-1', prompt: [{ type: 'text', text: 'second' }] })
  const p2Id = prompts2[1]!.id as number

  feed(rpc({ method: 'session/update', params: { sessionId: 'acp-1', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'reply 2' } } } }))
  feed(rpc({ id: p2Id, result: { stopReason: 'end_turn' } }))

  // Turn 3 ("third") starts and drains the queue (queued=false).
  assert.deepEqual(queuedEvents, [true, false])
  const prompts3 = sent().filter((m) => m.method === 'session/prompt')
  assert.equal(prompts3.length, 3)
  const p3Id = prompts3[2]!.id as number
  feed(rpc({ method: 'session/update', params: { sessionId: 'acp-1', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'reply 3' } } } }))
  feed(rpc({ id: p3Id, result: { stopReason: 'end_turn' } }))

  assert.deepEqual(statuses, ['UserPromptSubmit', 'UserPromptSubmit', 'UserPromptSubmit', 'Stop'])

  await new Promise((r) => setTimeout(r, 200))
  // Re-attach watcher to snapshot the full chat items in order.
  let snapshot: ChatEntry[] = []
  acpWatch('s_queue', 'win-2', (entries) => { snapshot = entries })
  assert.deepEqual(
    snapshot.map((item) => ('text' in item ? `${item.kind}:${item.text}` : item.kind)),
    ['user:first', 'text:part 1 part 2', 'user:second', 'text:reply 2', 'user:third', 'text:reply 3'],
  )
  assert.ok(watched.length > 0)

  acpEnded('s_queue', terminal)
})

test('pre-open queued messages run one turn at a time, and cancelling a turn drains the next queued message', () => {
  const { terminal, sent } = fakeTerminal()
  const queuedEvents: boolean[] = []

  const feed = acpStarted('s_pre', terminal, { vendor: 'antigravity', cwd: '/repo', version: '0.1.0' }, {
    onSession: () => {},
    onStatus: () => {},
    onInfo: () => {},
    onCommands: () => {},
    onQueued: (pending) => queuedEvents.push(pending),
    onFailed: (m) => assert.fail(`unexpected failure: ${m}`),
  })

  // Queue two messages before the ACP session opens.
  assert.equal(acpSend('s_pre', 'first', []), true)
  assert.equal(acpSend('s_pre', 'second', []), true)
  assert.deepEqual(queuedEvents, [true])
  assert.equal(sent().filter((m) => m.method === 'session/prompt').length, 0)

  const initId = sent().find((m) => m.method === 'initialize')!.id as number
  feed(rpc({ id: initId, result: { protocolVersion: 1 } }))
  const newId = sent().find((m) => m.method === 'session/new')!.id as number
  feed(rpc({ id: newId, result: { sessionId: 'acp-2' } }))

  // Only "first" starts when opened; "second" stays queued until turn 1 finishes or is cancelled.
  const prompts1 = sent().filter((m) => m.method === 'session/prompt')
  assert.equal(prompts1.length, 1)
  assert.deepEqual(queuedEvents, [true])

  // Cancel turn 1 (as Send now does): "second" drains immediately after turn 1 resolves cancelled.
  assert.equal(acpCancel('s_pre'), true)
  assert.equal(sent().some((m) => m.method === 'session/cancel'), true)
  feed(rpc({ id: prompts1[0]!.id, result: { stopReason: 'cancelled' } }))

  assert.deepEqual(queuedEvents, [true, false])
  const prompts2 = sent().filter((m) => m.method === 'session/prompt')
  assert.equal(prompts2.length, 2)
  assert.deepEqual(prompts2[1]!.params, { sessionId: 'acp-2', prompt: [{ type: 'text', text: 'second' }] })

  let snapshot: ChatEntry[] = []
  acpWatch('s_pre', 'win-1', (entries) => { snapshot = entries })
  assert.deepEqual(
    snapshot.map((item) => ('text' in item ? `${item.kind}:${item.text}` : item.kind)),
    ['user:first', 'notice:Interrupted', 'user:second'],
  )

  // Queue another message while turn 2 runs, then end the process: queued state clears cleanly.
  assert.equal(acpSend('s_pre', 'third', []), true)
  assert.deepEqual(queuedEvents, [true, false, true])
  acpEnded('s_pre', terminal)
  assert.deepEqual(queuedEvents, [true, false, true, false])
})

for (const takes of [false, true]) {
  test(`an image sent before the hello is answered is built once the agent says whether it takes images (${takes})`, () => {
    const png = join(mkdtempSync(join(tmpdir(), 'acp-img-')), 'shot.png')
    writeFileSync(png, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64'))
    const id = `s_img_${takes}`
    const { terminal, sent } = fakeTerminal()
    const feed = acpStarted(id, terminal, { vendor: 'antigravity', cwd: '/repo', version: '0.1.0' }, {
      onSession: () => {},
      onStatus: () => {},
      onInfo: () => {},
      onCommands: () => {},
      onQueued: () => {},
      onFailed: (m) => assert.fail(`unexpected failure: ${m}`),
    })
    assert.equal(acpSend(id, 'look', [{ path: png, image: true } as ChatAttachment]), true)
    assert.equal(sent().filter((m) => m.method === 'session/prompt').length, 0)
    const initId = sent().find((m) => m.method === 'initialize')!.id as number
    feed(rpc({ id: initId, result: { protocolVersion: 1, agentCapabilities: { promptCapabilities: { image: takes } } } }))
    const newId = sent().find((m) => m.method === 'session/new')!.id as number
    feed(rpc({ id: newId, result: { sessionId: 'acp-img' } }))
    const prompt = (sent().find((m) => m.method === 'session/prompt')!.params as { prompt: { type: string; text?: string }[] }).prompt
    assert.equal(prompt.some((p) => p.type === 'image'), takes)
    assert.equal(prompt.some((p) => p.type === 'text' && p.text?.includes('shot.png')), !takes)
    acpEnded(id, terminal)
  })
}

test('the commands an agent takes are known only once it has said them', () => {
  const { terminal, sent } = fakeTerminal()
  const feed = acpStarted('s_names', terminal, { vendor: 'antigravity', cwd: '/repo', version: '0.1.0' }, { onSession: () => {}, onStatus: () => {}, onInfo: () => {}, onCommands: () => {}, onFailed: () => {} })
  assert.equal(acpCommandNames('s_names'), null)
  feed(rpc({ id: sent().find((m) => m.method === 'initialize')!.id, result: { protocolVersion: 1 } }))
  feed(rpc({ id: sent().find((m) => m.method === 'session/new')!.id, result: { sessionId: 'acp-5' } }))
  assert.equal(acpCommandNames('s_names'), null)
  feed(rpc({ method: 'session/update', params: { sessionId: 'acp-5', update: { sessionUpdate: 'available_commands_update', availableCommands: [{ name: 'compact', description: 'Summarize' }] } } }))
  assert.deepEqual(acpCommandNames('s_names'), ['compact'])
  assert.equal(acpCommandNames('s_nobody'), null)
})

/** A chat open and at rest, whose agent takes `/usage`, with what it wrote, showed and said of its status. */
function openChat(id: string) {
  const { terminal, sent } = fakeTerminal()
  const statuses: string[] = []
  const failed: string[] = []
  let shown: ChatEntry[] = []
  const feed = acpStarted(id, terminal, { vendor: 'antigravity', cwd: '/repo', version: '0.1.0' }, {
    onSession: () => {},
    onStatus: (e) => statuses.push(e.name),
    onInfo: () => {},
    onCommands: () => {},
    onFailed: (m) => failed.push(m),
  })
  const update = (u: Record<string, unknown>) => feed(rpc({ method: 'session/update', params: { sessionId: 'acp-1', update: u } }))
  const says = (text: string) => update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } })
  const prompts = () => sent().filter((m) => m.method === 'session/prompt').map((m) => ({ id: m.id as number, text: (m.params as { prompt: { text: string }[] }).prompt[0]!.text }))
  const ends = (stopReason = 'end_turn') => feed(rpc({ id: prompts().at(-1)!.id, result: { stopReason } }))
  feed(rpc({ id: sent().find((m) => m.method === 'initialize')!.id, result: { protocolVersion: 1 } }))
  feed(rpc({ id: sent().find((m) => m.method === 'session/new')!.id, result: { sessionId: 'acp-1' } }))
  const offers = (...names: string[]) => update({ sessionUpdate: 'available_commands_update', availableCommands: names.map((name) => ({ name, description: name })) })
  /** What a page that comes now is shown. */
  const chat = () => {
    acpWatch(id, 'page', (entries) => (shown = entries))
    return JSON.stringify(shown)
  }
  return { terminal, sent, statuses, failed, update, says, prompts, ends, offers, chat }
}

test("a command of the app's own is answered aside: not in the chat, not in the status, and what is sent meanwhile follows it", async () => {
  const c = openChat('s_aside')
  const any = () => true
  assert.equal(await acpAskAside('usage', any), null, 'an agent that did not say it takes the command is not asked')
  c.offers('compact', 'usage')
  assert.equal(await acpAskAside('usage', () => false), null)
  assert.equal(c.prompts().length, 0)

  const answer = acpAskAside('usage', (id) => id === 's_aside')
  assert.equal(acpAtRest('s_aside'), false)
  assert.deepEqual(c.prompts().map((p) => p.text), ['/usage'])
  assert.equal(await acpAskAside('usage', any), null, 'one at a time')
  c.says('### Quota')
  assert.equal(acpCancel('s_aside'), false, 'no turn of the conversation to stop')
  // Sent while it is answered: it waits that moment, and its reply is the chat's.
  assert.equal(acpSend('s_aside', 'hello', []), true)
  assert.equal(c.prompts().length, 1)
  // What the agent does outside a turn is still the conversation's.
  c.update({ sessionUpdate: 'tool_call', toolCallId: 'call_1', status: 'completed', kind: 'execute', title: 'left running' })
  c.says(' 99%')
  assert.deepEqual(c.statuses, [])
  c.ends()
  assert.equal(await answer, '### Quota 99%')
  assert.deepEqual(c.prompts().map((p) => p.text), ['/usage', 'hello'])
  assert.deepEqual(c.statuses, ['UserPromptSubmit'])
  assert.equal(await acpAskAside('usage', any), null, 'a chat at work is not asked')
  c.says('hi there')
  c.ends()
  assert.deepEqual(c.statuses, ['UserPromptSubmit', 'Stop'])
  const chat = c.chat()
  assert.ok(chat.includes('hello') && chat.includes('hi there') && chat.includes('left running'), chat)
  assert.ok(!chat.includes('Quota') && !chat.includes('/usage') && !chat.includes('99%'), chat)
  assert.deepEqual(c.failed, [])
  acpEnded('s_aside', c.terminal)
})

test("a command of the app's own that is not answered is cancelled, and lets go of what waits", async () => {
  mock.timers.enable({ apis: ['setTimeout'] })
  try {
    const c = openChat('s_late')
    c.offers('usage')
    const refused = acpAskAside('usage', () => true)
    c.says('half of')
    mock.timers.tick(5_000)
    assert.deepEqual(c.sent().at(-1), { jsonrpc: '2.0', method: 'session/cancel', params: { sessionId: 'acp-1' } })
    c.ends('cancelled')
    assert.equal(await refused, null, 'half an answer is none')

    // It does not even say it cancelled it.
    const silent = acpAskAside('usage', () => true)
    acpSend('s_late', 'are you there?', [])
    mock.timers.tick(5_000)
    assert.equal(c.prompts().at(-1)!.text, '/usage')
    mock.timers.tick(2_000)
    assert.equal(await silent, null)
    assert.equal(c.prompts().at(-1)!.text, 'are you there?')
    c.ends()

    // Its process ends in the middle.
    const gone = acpAskAside('usage', () => true)
    acpEnded('s_late', c.terminal)
    assert.equal(await gone, null)
  } finally {
    mock.timers.reset()
  }
})

/** Opens a read-back chat whose mode is refused; says whether it failed, and whether it went on to open. */
function readBackWithMode(id: string, modeOptional: boolean) {
  const { terminal, sent } = fakeTerminal()
  const failures: string[] = []
  const opened: string[] = []
  const feed = acpStarted(id, terminal, { vendor: 'grok', cwd: '/repo', resume: 'acp-9', mode: 'agent', ...(modeOptional ? { modeOptional } : {}), version: '0.1.0' }, {
    onSession: (acpId) => opened.push(acpId),
    onStatus: () => {},
    onInfo: () => {},
    onCommands: () => {},
    onFailed: (m) => failures.push(m),
  })
  try {
    feed(rpc({ id: sent().find((m) => m.method === 'initialize')!.id, result: { protocolVersion: 1 } }))
    feed(rpc({ id: sent().find((m) => m.method === 'session/load')!.id, result: {} }))
    feed(rpc({ id: sent().find((m) => m.method === 'session/set_mode')!.id, error: { code: -32602, message: 'unknown mode id' } }))
    return { failures, opened }
  } finally {
    // The fake terminal never reports an exit to clear the session-open timer after a refusal.
    acpEnded(id, terminal)
  }
}

test('a silent command cut off by a limit does not say it was done, and any reason lets the turn end', () => {
  const { terminal, sent } = fakeTerminal()
  const statuses: string[] = []
  const feed = acpStarted('s_cut', terminal, { vendor: 'antigravity', cwd: '/repo', version: '0.1.0' }, {
    onSession: () => {}, onStatus: (e) => statuses.push(e.name), onInfo: () => {}, onCommands: () => {}, onFailed: (m) => assert.fail(m),
  })
  const answer = (result: unknown) => feed(rpc({ id: sent().at(-1)!.id, result }))
  const shown = () => {
    let all: ChatEntry[] = []
    acpWatch('s_cut', 'page', (entries) => (all = entries))
    return all
  }
  answer({ protocolVersion: 1 })
  answer({ sessionId: 'acp-1' })
  feed(rpc({ method: 'session/update', params: { sessionId: 'acp-1', update: { sessionUpdate: 'available_commands_update', availableCommands: [{ name: 'compact', description: '' }] } } }))
  for (const [stopReason, says] of [['end_turn', /compacted/], ['max_tokens', /cut off/], ['max_turn_requests', /limit of steps/], [['max_tokens'], /compacted/], [{ toString: null }, /compacted/]] as const) {
    const before = shown().length
    acpSend('s_cut', '/compact', [])
    answer({ stopReason })
    const notices = shown().slice(before).flatMap((i) => (i.kind === 'notice' ? [i.text] : []))
    assert.equal(notices.length, 1)
    assert.match(notices[0]!, says)
    assert.equal(statuses.at(-1), 'Stop')
  }
  assert.equal(statuses.filter((n) => n === 'Stop').length, 5)
  acpEnded('s_cut', terminal)
})

test('a mode the agent refuses fails the chat when it was chosen', () => {
  const r = readBackWithMode('s_mode_required', false)
  assert.equal(r.failures.length, 1)
  assert.deepEqual(r.opened, [])
})

test('a mode that only undoes a remembered one is let be when the agent refuses it', () => {
  const r = readBackWithMode('s_mode_optional', true)
  assert.deepEqual(r.failures, [])
  assert.deepEqual(r.opened, ['acp-9'])
})

test('a chat that forks asks the agent to copy the session, then loads the copy and opens it', () => {
  const { terminal, sent } = fakeTerminal()
  const opened: string[] = []
  const feed = acpStarted('s_fork', terminal, { vendor: 'antigravity', cwd: '/repo', fork: 'acp-1', version: '0.1.0' }, { onSession: (id) => opened.push(id), onStatus: () => {}, onInfo: () => {}, onCommands: () => {}, onFailed: (m) => assert.fail(m) })
  feed(rpc({ id: sent().find((m) => m.method === 'initialize')!.id, result: { protocolVersion: 1 } }))
  const fork = sent().find((m) => m.method === 'session/fork')!
  assert.equal((fork.params as { sessionId: string }).sessionId, 'acp-1')
  assert.ok(!sent().some((m) => m.method === 'session/new' || m.method === 'session/load'))
  feed(rpc({ id: fork.id, result: { sessionId: 'acp-copy' } }))
  const load = sent().find((m) => m.method === 'session/load')!
  assert.equal((load.params as { sessionId: string }).sessionId, 'acp-copy')
  feed(rpc({ id: load.id, result: {} }))
  assert.deepEqual(opened, ['acp-copy'])
})

test('a permission waits for the person past nine minutes, and stopping the turn answers it as cancelled', ({ mock }) => {
  mock.timers.enable({ apis: ['setTimeout'] })
  onApprovals({ request: () => {}, cleared: () => {} })
  const { terminal, sent } = fakeTerminal()
  const feed = acpStarted('s_ask', terminal, { vendor: 'antigravity', cwd: '/repo', version: '0.1.0' }, {
    onSession: () => {}, onStatus: () => {}, onInfo: () => {}, onCommands: () => {}, onQueued: () => {},
    onFailed: (m) => assert.fail(`unexpected failure: ${m}`),
  })
  feed(rpc({ id: sent().find((m) => m.method === 'initialize')!.id as number, result: { protocolVersion: 1 } }))
  feed(rpc({ id: sent().find((m) => m.method === 'session/new')!.id as number, result: { sessionId: 'acp-ask' } }))
  assert.equal(acpSend('s_ask', 'write a file', []), true)
  feed(rpc({ id: 77, method: 'session/request_permission', params: { sessionId: 'acp-ask', toolCall: { toolCallId: 't1', title: 'Write a.txt' }, options: [{ optionId: 'yes', name: 'Yes', kind: 'allow_once' }, { optionId: 'no', name: 'No', kind: 'reject_once' }] } }))
  const answers = () => sent().filter((m) => m.id === 77)
  mock.timers.tick(10 * 60 * 60_000)
  assert.deepEqual(answers(), [])
  assert.equal(pendingApprovals().filter((r) => r.sessionId === 's_ask').length, 1)
  assert.equal(acpCancel('s_ask'), true)
  assert.deepEqual(answers().map((m) => m.result), [{ outcome: { outcome: 'cancelled' } }])
  assert.deepEqual(pendingApprovals().filter((r) => r.sessionId === 's_ask'), [])
  acpEnded('s_ask', terminal)
})

/** A session whose agent runs, ends and is started again, and pages that show its chat. */
function chatOf(id: string) {
  const update = (role: string, text: string) => rpc({ method: 'session/update', params: { sessionId: 'acp-1', update: { sessionUpdate: `${role}_message_chunk`, content: { type: 'text', text } } } })
  const start = (resume?: string) => {
    const { terminal, sent } = fakeTerminal()
    const failures: string[] = []
    const feed = acpStarted(id, terminal, { vendor: 'antigravity', cwd: '/repo', version: '0.1.0', resume }, {
      onSession: () => {}, onStatus: () => {}, onInfo: () => {}, onCommands: () => {}, onFailed: (m) => failures.push(m),
    })
    const answer = (o: object) => feed(rpc({ id: sent().at(-1)!.id, ...o }))
    answer({ result: { protocolVersion: 1 } })
    return { answer, failures, says: (role: string, text: string) => feed(update(role, text)), end: () => acpEnded(id, terminal) }
  }
  const page = (key: string) => {
    const got = { items: [] as ChatEntry[], times: 0 }
    acpWatch(id, key, (entries, reset) => {
      got.times++
      got.items = reset ? [...entries] : [...got.items, ...entries]
    })
    return { texts: () => got.items.map((i) => ('text' in i ? i.text : i.kind)), times: () => got.times }
  }
  /** Its agent opens a session, says one thing and ends. */
  const ran = (text: string) => {
    const agent = start()
    agent.answer({ result: { sessionId: 'acp-1' } })
    agent.says('agent', text)
    agent.end()
  }
  return { start, page, ran }
}

test('a restart that fails to load the conversation leaves the one shown, until one that loads it', () => {
  const chat = chatOf('s_refused')
  const first = chat.page('win-1')
  chat.ran('Last words.')
  assert.deepEqual(first.texts(), ['Last words.'])

  const refused = chat.start('acp-1')
  const second = chat.page('win-2')
  refused.says('agent', 'Half')
  refused.answer({ error: { code: -32000, message: 'Authentication required' } })
  refused.end()
  assert.equal(refused.failures.length, 1)
  for (const page of [first, second, chat.page('win-3')]) assert.deepEqual(page.texts(), ['Last words.'])
  assert.deepEqual(acpChatItems('s_refused')?.map((i) => i.kind), ['text'])

  const loaded = chat.start('acp-1')
  loaded.says('user', 'do it')
  loaded.says('agent', 'Last words, as kept.')
  // Not half of it, while it loads.
  assert.deepEqual(acpChatItems('s_refused')?.length, 1)
  loaded.answer({ result: null })
  assert.deepEqual(acpChatItems('s_refused')?.length, 2)
  loaded.end()
  for (const page of [first, second]) assert.deepEqual(page.texts(), ['do it', 'Last words, as kept.'])
})

test('a page that has gone follows no chat, and one whose chat was let go of gets the loaded one whole', () => {
  const chat = chatOf('s_let_go')
  const stays = chat.page('win-1')
  const goes = chat.page('win-2')
  chat.ran('Old words.')
  acpUnwatchPage('win-2')
  // More chats end than are kept.
  for (let i = 0; i < 20; i++) chatOf(`s_other_${i}`).ran('Other.')
  assert.equal(acpChatItems('s_let_go'), null)
  const [shown, before] = [stays.texts(), goes.times()]
  assert.deepEqual(shown, ['Old words.'])

  // Refused partway, it has nothing whole to give: the page keeps what it shows.
  const refused = chat.start('acp-1')
  refused.says('agent', 'Half')
  assert.equal(acpChatItems('s_let_go'), null)
  refused.answer({ error: { code: -32000, message: 'Authentication required' } })
  refused.end()
  assert.deepEqual(stays.texts(), ['Old words.'])
  assert.equal(acpChatItems('s_let_go'), null)

  const loaded = chat.start('acp-1')
  const live = chat.page('win-3')
  acpUnwatchPage('win-3')
  const told = live.times()
  loaded.says('agent', 'Old words, as kept.')
  loaded.answer({ result: null })
  loaded.end()
  assert.deepEqual(stays.texts(), ['Old words, as kept.'])
  assert.deepEqual([goes.times(), live.times()], [before, told])
})

test('an agent that ends in the middle of a turn leaves its last words, for the pages that show the chat and those that come later', () => {
  const id = 's_ended'
  const start = { vendor: 'antigravity' as const, cwd: '/repo', version: '0.1.0' }
  const callbacks = { onSession: () => {}, onStatus: () => {}, onInfo: () => {}, onCommands: () => {}, onFailed: (m: string) => assert.fail(m) }
  const update = (u: Record<string, unknown>) => rpc({ method: 'session/update', params: { sessionId: 'acp-1', update: u } })
  const page = () => {
    let items: ChatEntry[] = []
    const send = (entries: ChatEntry[], reset: boolean) => {
      items = reset ? [...entries] : [...items, ...entries]
    }
    return { send, texts: () => items.map((i) => ('text' in i ? i.text : i.kind === 'tool' ? `${i.summary}${i.stopped ? ' (stopped)' : ''}` : i.kind)) }
  }
  const first = fakeTerminal()
  const open = page()
  const feed = acpStarted(id, first.terminal, start, callbacks)
  acpWatch(id, 'win-1', open.send)
  feed(rpc({ id: first.sent().at(-1)!.id, result: { protocolVersion: 1 } }))
  feed(rpc({ id: first.sent().at(-1)!.id, result: { sessionId: 'acp-1' } }))
  assert.equal(acpSend(id, 'do it', []), true)
  feed(update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'On it.' } }))
  feed(update({ sessionUpdate: 'tool_call', toolCallId: 'c1', status: 'in_progress', kind: 'execute', title: 'sleep 600' }))
  // It ends before the pages were told of any of it.
  acpEnded(id, first.terminal)
  const left = ['do it', 'On it.', 'sleep 600 (stopped)']
  assert.deepEqual(open.texts(), left)
  const later = page()
  acpWatch(id, 'win-2', later.send)
  assert.deepEqual(later.texts(), left)

  // Started again, it loads the conversation, and both pages go on with what it says.
  const second = fakeTerminal()
  const again = acpStarted(id, second.terminal, { ...start, resume: 'acp-1' }, callbacks)
  again(rpc({ id: second.sent().at(-1)!.id, result: { protocolVersion: 1 } }))
  again(update({ sessionUpdate: 'user_message_chunk', content: { type: 'text', text: 'do it' } }))
  again(rpc({ id: second.sent().at(-1)!.id, result: null }))
  acpEnded(id, second.terminal)
  assert.deepEqual(open.texts(), ['do it'])
  assert.deepEqual(later.texts(), ['do it'])
})

// An agent added in the settings with a chat command (see CustomAgent).
const withTalker = (run: () => void) => {
  setCustomAgents([{ id: 'custom-talker', label: 'Talker', command: 'talker', acp: 'talker acp' }])
  try {
    run()
  } finally {
    setCustomAgents(undefined)
  }
}
const quiet = { onStatus: () => {}, onCommands: () => {}, onInfo: () => {} }

test('an agent of one’s own that does not load its conversation opens a new one, and is not asked to go on with a turn cut short', () => withTalker(() => {
  const { terminal, sent } = fakeTerminal()
  const id = 's_talker_fresh'
  const opened: string[] = []
  const feed = acpStarted(id, terminal, { vendor: 'custom-talker', cwd: '/repo', version: '0.1.0', resume: 'talk-old' }, {
    ...quiet, onSession: (s) => opened.push(s), onFailed: (m) => assert.fail(m),
  })
  try {
    feed(rpc({ id: sent()[0]!.id, result: { protocolVersion: 1, agentCapabilities: {} } }))
    assert.equal(sent().at(-1)!.method, 'session/new')
    feed(rpc({ id: sent().at(-1)!.id, result: { sessionId: 'talk-new' } }))
    assert.deepEqual(opened, ['talk-new'])
    assert.equal(acpSend(id, 'Go on.', [], 'restart'), false)
    assert.equal(sent().some((m) => m.method === 'session/prompt'), false)
    assert.equal(acpSend(id, 'a message of the person', [], 'chat'), true)
    assert.equal(sent().filter((m) => m.method === 'session/prompt').length, 1)
  } finally {
    acpEnded(id, terminal)
  }
}))

test('an agent of one’s own that loads its conversation loads it, and goes on with a turn cut short', () => withTalker(() => {
  const { terminal, sent } = fakeTerminal()
  const id = 's_talker_load'
  const feed = acpStarted(id, terminal, { vendor: 'custom-talker', cwd: '/repo', version: '0.1.0', resume: 'talk-old' }, {
    ...quiet, onSession: () => {}, onFailed: (m) => assert.fail(m),
  })
  try {
    feed(rpc({ id: sent()[0]!.id, result: { protocolVersion: 1, agentCapabilities: { loadSession: true } } }))
    const load = sent().at(-1)!
    assert.equal(load.method, 'session/load')
    feed(rpc({ id: load.id, result: {} }))
    assert.equal(acpSend(id, 'Go on.', [], 'restart'), true)
    assert.equal(sent().filter((m) => m.method === 'session/prompt').length, 1)
  } finally {
    acpEnded(id, terminal)
  }
}))

test('a turn cut short that is asked to go on before the hello is answered waits, and is let go of if the conversation is new', () => withTalker(() => {
  for (const loads of [false, true]) {
    const { terminal, sent } = fakeTerminal()
    const id = 's_talker_early_' + loads
    const feed = acpStarted(id, terminal, { vendor: 'custom-talker', cwd: '/repo', version: '0.1.0', resume: 'talk-old' }, {
      ...quiet, onSession: () => {}, onFailed: (m) => assert.fail(m),
    })
    try {
      assert.equal(acpSend(id, 'Go on.', [], 'restart'), true)
      assert.equal(acpSend(id, 'a message of the person', [], 'chat'), true)
      feed(rpc({ id: sent()[0]!.id, result: { protocolVersion: 1, agentCapabilities: loads ? { loadSession: true } : {} } }))
      const open = sent().at(-1)!
      assert.equal(open.method, loads ? 'session/load' : 'session/new')
      feed(rpc({ id: open.id, result: loads ? {} : { sessionId: 'talk-new' } }))
      const prompts = () => sent().filter((m) => m.method === 'session/prompt')
      const words = (m: Record<string, unknown>) => JSON.stringify(m.params)
      assert.equal(prompts().length, 1)
      if (loads) {
        assert.match(words(prompts()[0]!), /Go on\./)
        feed(rpc({ id: prompts()[0]!.id, result: { stopReason: 'end_turn' } }))
        assert.equal(prompts().length, 2)
        assert.match(words(prompts()[1]!), /a message of the person/)
      } else {
        assert.match(words(prompts()[0]!), /a message of the person/)
        assert.match(words(prompts()[0]!), /talk-new/)
        feed(rpc({ id: prompts()[0]!.id, result: { stopReason: 'end_turn' } }))
        assert.equal(prompts().length, 1)
      }
    } finally {
      acpEnded(id, terminal)
    }
  }
}))

test('a session the app cannot keep the ID of stops the chat before anything is sent', () => withTalker(() => {
  for (const sessionId of ['chat/42', '']) {
    const { terminal, sent } = fakeTerminal()
    const id = 's_talker_odd'
    let failure = ''
    const feed = acpStarted(id, terminal, { vendor: 'custom-talker', cwd: '/repo', version: '0.1.0' }, {
      ...quiet, onSession: () => assert.fail('kept ' + sessionId), onFailed: (m) => { failure = m },
    })
    try {
      acpSend(id, 'first message', [])
      feed(rpc({ id: sent()[0]!.id, result: { protocolVersion: 1 } }))
      feed(rpc({ id: sent().at(-1)!.id, result: { sessionId } }))
      assert.match(failure, /cannot keep/, sessionId)
      assert.equal(sent().some((m) => m.method === 'session/prompt'), false, sessionId)
    } finally {
      acpEnded(id, terminal)
    }
  }
}))

// The blocks of each prompt sent: the typed text, then the note when one went with it.
const promptTexts = (sent: () => Record<string, unknown>[]) =>
  sent().filter((m) => m.method === 'session/prompt').map((m) => ((m.params as { prompt: { type: string; text?: string }[] }).prompt).filter((b) => b.type === 'text').map((b) => b.text))

function noteSession(name: string, extra: Record<string, unknown> = {}) {
  const { terminal, sent } = fakeTerminal()
  const feed = acpStarted(name, terminal, { vendor: 'antigravity', cwd: '/repo', version: '0.1.0', ...extra }, { onSession: () => {}, onStatus: () => {}, onInfo: () => {}, onCommands: () => {}, onFailed: (m) => assert.fail(m) })
  feed(rpc({ id: sent().find((m) => m.method === 'initialize')!.id, result: { protocolVersion: 1 } }))
  const open = sent().find((m) => m.method === 'session/new' || m.method === 'session/load')!
  feed(rpc({ id: open.id, result: { sessionId: 'acp-1' } }))
  const finish = () => feed(rpc({ id: sent().filter((m) => m.method === 'session/prompt').at(-1)!.id, result: { stopReason: 'end_turn' } }))
  return { sent, finish }
}

test('the note that says the agent runs inside Oyakata goes with the first message only', () => {
  const { sent, finish } = noteSession('s_note1')
  acpSend('s_note1', 'first', [])
  finish()
  acpSend('s_note1', 'second', [])
  const texts = promptTexts(sent)
  assert.equal(texts[0]!.length, 2)
  assert.equal(texts[0]![0], 'first')
  assert.deepEqual(texts[1], ['second'])
})

test('a slash command first is put off, and the note goes with the next message', () => {
  const { sent, finish } = noteSession('s_note2')
  acpSend('s_note2', '/help', [])
  finish()
  acpSend('s_note2', 'then this', [])
  const texts = promptTexts(sent)
  assert.deepEqual(texts[0], ['/help'])
  assert.equal(texts[1]!.length, 2)
})

test('a message that is only an image does not use up the note', () => {
  const { sent, finish } = noteSession('s_note3')
  const png = join(mkdtempSync(join(tmpdir(), 'acp-note-')), 'shot.png')
  writeFileSync(png, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64'))
  acpSend('s_note3', '', [{ path: png, image: true } as ChatAttachment])
  finish()
  acpSend('s_note3', 'now words', [])
  const texts = promptTexts(sent)
  assert.ok(texts[0]!.every((t) => !t || !t.includes('oyakata')))
  assert.equal(texts[1]!.length, 2)
})

test('a resumed conversation is not told again', () => {
  const { sent, finish } = noteSession('s_note4', { resume: 'acp-old' })
  acpSend('s_note4', 'back again', [])
  finish()
  assert.deepEqual(promptTexts(sent)[0], ['back again'])
})

test('an agent on another machine is not told of the command here, and a file it names there is not looked for here', async () => {
  const home = mkdtempSync(join(tmpdir(), 'oyakata-far-image-'))
  const folder = join(home, 'sessions', 'repo', '0a0b0c0d-2222-7222-8333-944455566677', 'images')
  mkdirSync(folder, { recursive: true })
  const made = join(folder, '1.png')
  writeFileSync(made, 'a file of this computer')
  const before = process.env.GROK_HOME
  process.env.GROK_HOME = home
  for (const far of [undefined, true as const]) {
    const { terminal, sent } = fakeTerminal()
    const id = `s_far_${far}`
    const feed = acpStarted(id, terminal, { vendor: 'grok', cwd: '/repo', version: '0.1.0', ...(far ? { far } : {}) }, {
      onSession: () => {}, onStatus: () => {}, onCommands: () => {}, onInfo: () => {}, onFailed: (m) => assert.fail(m),
    })
    try {
      feed(rpc({ id: sent().at(-1)!.id, result: { protocolVersion: 1 } }))
      assert.equal(acpTakesPictures(id), false, 'not known before it opens')
      feed(rpc({ id: sent().at(-1)!.id, result: { sessionId: '0a0b0c0d-2222-7222-8333-944455566677' } }))
      assert.equal(acpTakesPictures(id), true)
      feed(rpc({ method: 'session/update', params: { sessionId: '0a0b0c0d-2222-7222-8333-944455566677', update: { sessionUpdate: 'available_commands_update', availableCommands: [{ name: 'usage', description: 'usage' }] } } }))
      // Its account may be another one: what is asked for this computer's is not asked there.
      const usage = acpAskAside('usage', (one) => one === id)
      assert.equal(sent().at(-1)?.method === 'session/prompt', !far)
      if (!far) feed(rpc({ id: sent().at(-1)!.id, result: { stopReason: 'end_turn' } }))
      await usage
      acpSend(id, 'hello', [])
      const words = JSON.stringify(sent().at(-1))
      assert.equal(words.includes('oyakata'), !far, words)
      feed(rpc({ method: 'session/update', params: { sessionId: '0a0b0c0d-2222-7222-8333-944455566677', update: { sessionUpdate: 'tool_call', toolCallId: 'c1', status: 'completed', kind: 'other', title: 'image_gen', rawOutput: { type: 'ImageGen', path: made, filename: '1.png' } } } }))
      const tool = acpChatItems(id)?.find((item) => item.kind === 'tool')
      assert.equal(JSON.stringify(tool).includes('oyakata-image:'), !far, JSON.stringify(tool))
    } finally {
      acpEnded(id, terminal)
    }
  }
  if (before === undefined) delete process.env.GROK_HOME
  else process.env.GROK_HOME = before
})

/** An agent that works on its requests side by side: each option set is answered when the check says so. */
function sideBySide(id: string, extra: Partial<Parameters<typeof acpStarted>[2]>) {
  const { terminal, sent } = fakeTerminal()
  const failures: string[] = []
  const statuses: string[] = []
  const feed = acpStarted(id, terminal, { vendor: 'antigravity', cwd: '/repo', version: '0.1.0', ...extra }, {
    onSession: () => {}, onStatus: (e) => statuses.push(e.name), onInfo: () => {}, onCommands: () => {}, onFailed: (m) => failures.push(m),
  })
  const answer = (o: Record<string, unknown>) => feed(rpc({ id: sent().at(-1)!.id, ...o }))
  return {
    feed, answer, failures, statuses, terminal, sent,
    /** What it was told since it opened, in short. */
    told: () => sent().flatMap((m) => {
      const p = m.params as { configId?: string; value?: string; modeId?: string; prompt?: { text: string }[] }
      return m.method === 'session/set_config_option' ? [`${p.configId}=${p.value}`] : m.method === 'session/set_mode' ? [`mode=${p.modeId}`] : m.method === 'session/prompt' ? [p.prompt!.at(-1)!.text] : []
    }),
  }
}
const CHOSEN = [{ configId: 'model', value: 'm' }, { configId: 'thought_level', value: 'xhigh' }]

test('planning waits behind the model and effort and before another message', async () => {
  const id = 'plan-order'
  const a = sideBySide(id, { config: CHOSEN })
  try {
    a.answer({ result: { protocolVersion: 1 } })
    a.answer({ result: { sessionId: 'acp-1' } })
    const ready = acpEnterPlan(id)
    acpSend(id, '/hello', [])
    assert.deepEqual(a.told(), ['model=m'])
    a.answer({ result: {} })
    assert.deepEqual(a.told(), ['model=m', 'thought_level=xhigh'])
    a.answer({ result: {} })
    assert.deepEqual(a.told(), ['model=m', 'thought_level=xhigh', 'mode=plan'])
    a.answer({ result: {} })
    assert.equal(await ready, true)
    assert.deepEqual(a.told(), ['model=m', 'thought_level=xhigh', 'mode=plan', '/hello'])
    assert.equal(await acpEnterPlan(id), 'busy')
  } finally {
    acpEnded(id, a.terminal)
  }
})

test('an unanswered planning request times out without sending a prompt', async () => {
  mock.timers.enable({ apis: ['setTimeout'] })
  const id = 'plan-timeout'
  const a = sideBySide(id, {})
  try {
    a.answer({ result: { protocolVersion: 1 } })
    a.answer({ result: { sessionId: 'acp-1' } })
    const ready = acpEnterPlan(id)
    mock.timers.tick(5_000)
    assert.equal(await ready, false)
    assert.deepEqual(a.told(), ['mode=plan'])
  } finally {
    acpEnded(id, a.terminal)
    mock.timers.reset()
  }
})

test('the mode, the model and the effort are set one at a time, and a message waits for them: a new chat, one gone on with, a copy, and one on another machine', () => {
  for (const extra of [{}, { resume: 'acp-1' }, { fork: 'acp-0' }, { far: true as const }, { far: true as const, resume: 'acp-1' }]) {
    const id = `s_order_${JSON.stringify(extra)}`
    const a = sideBySide(id, { ...extra, mode: 'plan', config: CHOSEN })
    try {
      a.answer({ result: { protocolVersion: 1 } })
      a.answer({ result: { sessionId: 'acp-1' } })
      if (extra.fork) a.answer({ result: null })
      assert.equal(acpSend(id, '/hello', []), true)
      assert.deepEqual(a.told(), ['mode=plan'])
      a.answer({ result: {} })
      assert.deepEqual(a.told(), ['mode=plan', 'model=m'])
      // One refused does not keep the rest.
      a.answer({ error: { code: -32602, message: 'unknown model' } })
      assert.deepEqual(a.told(), ['mode=plan', 'model=m', 'thought_level=xhigh'])
      a.answer({ result: {} })
      assert.deepEqual(a.told(), ['mode=plan', 'model=m', 'thought_level=xhigh', '/hello'])
      assert.deepEqual(a.failures, [])
    } finally {
      acpEnded(id, a.terminal)
    }
  }
})

test('options changed as a chat runs are set one at a time too, and a message sent meanwhile runs with them', () => {
  const a = sideBySide('s_live', {})
  try {
    assert.equal(acpAtRest('s_live'), false)
    a.answer({ result: { protocolVersion: 1 } })
    a.answer({ result: { sessionId: 'acp-1' } })
    assert.equal(acpAtRest('s_live'), true)
    assert.equal(acpSetOptions('s_live', { config: CHOSEN }), true)
    assert.equal(acpAtRest('s_live'), false)
    assert.equal(acpSetOptions('s_live', { config: [], mode: 'plan' }), true)
    assert.equal(acpSend('s_live', '/hello', []), true)
    assert.equal(acpAtRest('s_live'), false)
    assert.deepEqual(a.told(), ['model=m'])
    a.answer({ result: {} })
    a.answer({ result: {} })
    assert.deepEqual(a.told(), ['model=m', 'thought_level=xhigh', 'mode=plan'])
    a.answer({ result: {} })
    assert.deepEqual(a.told(), ['model=m', 'thought_level=xhigh', 'mode=plan', '/hello'])
    // Changed in the middle of a turn: set at once, and the turn's end is told as ever.
    const turn = a.sent().at(-1)!.id
    assert.equal(acpSetOptions('s_live', { config: [{ configId: 'thought_level', value: 'low' }] }), true)
    assert.equal(a.told().at(-1), 'thought_level=low')
    a.feed(rpc({ id: turn, result: { stopReason: 'end_turn' } }))
    assert.deepEqual(a.statuses, ['UserPromptSubmit', 'Stop'])
    assert.equal(acpAtRest('s_live'), false, 'the setting still awaits an answer')
    a.answer({ result: {} })
    assert.equal(acpAtRest('s_live'), true)
  } finally {
    acpEnded('s_live', a.terminal)
  }
})

test('an agent that does not answer an option set does not keep the messages', () => {
  mock.timers.enable({ apis: ['setTimeout'] })
  const a = sideBySide('s_silent', { config: CHOSEN })
  try {
    a.answer({ result: { protocolVersion: 1 } })
    a.answer({ result: { sessionId: 'acp-1' } })
    acpSend('s_silent', '/hello', [])
    mock.timers.tick(5_000)
    assert.deepEqual(a.told(), ['model=m', 'thought_level=xhigh'])
    mock.timers.tick(5_000)
    assert.deepEqual(a.told(), ['model=m', 'thought_level=xhigh', '/hello'])
  } finally {
    acpEnded('s_silent', a.terminal)
    mock.timers.reset()
  }
})

test('started again before the end of the one before was heard, the page goes on with the new one, and what is sent then shows', () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'] })
  try {
    for (const vendor of ['antigravity', 'grok'] as const) {
      const id = `s_overtaken_${vendor}`
      const session = '0a0b0c0d-2222-7222-8333-944455566677'
      const chunk = (role: string, text: string) => rpc({ method: 'session/update', params: { sessionId: session, update: { sessionUpdate: `${role}_message_chunk`, content: { type: 'text', text } } } })
      let items: ChatItem[] = []
      const turn = (a: ReturnType<typeof sideBySide>, text: string) => {
        assert.equal(acpSend(id, text, []), true)
        a.feed(chunk('agent', `Got it: ${text}`))
        a.answer({ result: { stopReason: 'end_turn' } })
      }
      const first = sideBySide(id, { vendor })
      acpWatch(id, 'win-1', (entries, reset) => { items = reduceChat(reset ? [] : items, entries) })
      first.answer({ result: { protocolVersion: 1 } })
      first.answer({ result: { sessionId: session } })
      turn(first, 'one')
      turn(first, 'two')
      mock.timers.tick(200)
      // What the person sees as they send the next.
      const before = items.filter((i) => i.kind === 'user').map((i) => i.id)

      const second = sideBySide(id, { vendor, resume: session })
      second.answer({ result: { protocolVersion: 1 } })
      // The end of the first is heard only now: it is not the second's.
      acpEnded(id, first.terminal)
      second.feed(chunk('user', 'one'))
      second.feed(chunk('agent', 'Got it: one'))
      second.answer({ result: null })
      // Its count starts afresh: the message gets no ID that the page has seen on another.
      turn(second, 'three')
      mock.timers.tick(200)
      assert.deepEqual(items.map((i) => ('text' in i ? i.text : i.kind)), ['one', 'Got it: one', 'three', 'Got it: three'], vendor)
      assert.deepEqual(unshownMessages([{ id: 1, text: 'three', before }], items), [], vendor)
      acpEnded(id, second.terminal)
    }
  } finally {
    mock.timers.reset()
  }
})
