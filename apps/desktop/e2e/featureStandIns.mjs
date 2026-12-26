// The agents of the pictures of features (feature-shots.mjs): small stand-ins for Claude Code, Codex and
// Grok Build that speak their protocols and act out a story written for each session, so that a picture
// has the same words every time and no real agent, account or usage is in it.
//
// A story is a list of turns by the ID of the session (`new claude` for a session started in the scene), and a turn is a list of steps:
//   { read | edit | write | run }   something the agent did, shown as such ({ edit, patch }, { run, says })
//   { say }                         an answer, there at once
//   { type, at, rate }              an answer that appears as it is written: from the tick `at` of the
//                                   clock, `rate` characters a tick
//   { ask, reason, at }             asks to run a command, and waits. With steps after it, goes on with them once answered
//   { pause }                       waits so many milliseconds
//   { hold }                        goes on working: the turn does not end
// The clock is a file with a number in it, which the picture taker moves on between two frames. So the
// words of a frame do not depend on how long the frames before it took.

/** What the three share: the story of this session, the clock, and the steps in order. */
const common = (stories, clock, vendor) => `
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { homedir } from 'node:os'
import { join } from 'node:path'
const story = (${JSON.stringify(stories)})[process.env.OYAKATA_SESSION_ID] ?? (${JSON.stringify(stories[`new ${vendor}`] ?? [])})
const sleep = (ms) => new Promise((done) => setTimeout(done, ms))
const tick = () => { try { return Number(readFileSync(${JSON.stringify(clock)}, 'utf8')) || 0 } catch { return 0 } }
/** The time of a record: the film's own while one is taken, as the page goes by that too. */
const stamp = () => { let from = 0; try { from = Number(readFileSync(${JSON.stringify(`${clock}-from`)}, 'utf8')) } catch { /* No film. */ } return new Date(from ? from + tick() * 100 : Date.now()).toISOString() }
const reach = async (n = 0) => { while (n && tick() < n) await sleep(15) }
const idOf = (name) => { const h = createHash('md5').update(String(name)).digest('hex'); return h.slice(0, 8) + '-' + h.slice(8, 12) + '-4' + h.slice(13, 16) + '-8' + h.slice(17, 20) + '-' + h.slice(20, 32) }
/** Hands an answer over as it is written, and returns once it is whole. */
const typed = async (step, give) => {
  const letters = [...step.type]
  for (let sent = 0; sent < letters.length; await sleep(15)) {
    const due = Math.min(letters.length, Math.floor((tick() - (step.at ?? 0)) * (step.rate ?? 3)))
    if (due > sent) give(letters.slice(sent, sent = due).join(''))
  }
}
const lines = (take) => {
  let rest = ''
  process.stdin.setEncoding('utf8').on('data', (d) => {
    rest += d
    for (let i; (i = rest.indexOf('\\n')) >= 0; rest = rest.slice(i + 1)) if (rest.slice(0, i).trim()) take(JSON.parse(rest.slice(0, i)))
  })
}
let turns = 0
/** Settles once the question asked just before has its answer. */
let answer = () => {}
const answered = () => new Promise((done) => { answer = done })
`

/** Claude Code in its stream mode. \`usage\` is what its bar says of the plan: [five hours, seven days]. */
export const claudeStandIn = ({ stories, clock, where, usage }) => `${common(stories, clock, 'claude')}
const args = process.argv.slice(2)
if (args[0] === 'auth') { console.log(JSON.stringify({ loggedIn: true, authMethod: 'claude.ai', apiProvider: 'firstParty' })); process.exit(0) }
if (args.length === 1 && args[0] === '--version') { console.log('2.1.333 (Claude Code)'); process.exit(0) }
if (${JSON.stringify(where ?? '')} && process.env.OYAKATA_CLI_URL) writeFileSync(join(${JSON.stringify(where ?? '')}, 'where-' + process.env.OYAKATA_SESSION_ID), process.env.OYAKATA_CLI_URL)
const value = (flag) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined)
const id = value('--session-id') ?? value('--resume') ?? 'none'
const dir = join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'), 'projects', 'sample')
mkdirSync(dir, { recursive: true })
const file = join(dir, id + '.jsonl')
let last = null
let n = 0
const record = (o) => {
  const line = { sessionId: id, timestamp: stamp(), cwd: process.cwd(), ...o, uuid: idOf(id + o.type + ++n), parentUuid: last }
  last = line.uuid
  appendFileSync(file, JSON.stringify(line) + '\\n')
}
const hooks = (() => { try { return JSON.parse(readFileSync(value('--settings'), 'utf8')).hooks ?? {} } catch { return {} } })()
const hook = async (name, more = {}) => {
  const h = hooks[name]?.[0]?.hooks?.[0]
  if (!h?.url) return
  const headers = { 'content-type': 'application/json' }
  for (const [k, v] of Object.entries(h.headers ?? {})) headers[k] = v.replace(/\\$\\{?([A-Z_][A-Z0-9_]*)\\}?/g, (all, name) => ((h.allowedEnvVars ?? []).includes(name) ? process.env[name] ?? '' : all))
  await fetch(h.url, { method: 'POST', headers, body: JSON.stringify({ hook_event_name: name, session_id: id, transcript_path: file, ...more }) }).catch(() => {})
}
const out = (o) => process.stdout.write(JSON.stringify({ session_id: id, ...o }) + '\\n')
if (args.includes('-p')) out({ type: 'system', subtype: 'init', model: 'claude-opus-5-6', permissionMode: 'default', slash_commands: [] })
else setInterval(() => {}, 1000)
const tool = (name, input, result, extra = {}) => {
  const t = 't' + ++n
  record({ type: 'assistant', message: { id: 'm' + n, role: 'assistant', content: [{ type: 'tool_use', id: t, name, input }] } })
  record({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: t, content: result }] }, toolUseResult: extra })
}
const begin = () => { const m = 'm' + ++n; out({ type: 'stream_event', event: { type: 'message_start', message: { id: m } } }); return m }
const more = (text) => out({ type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } } })
const whole = (m, text) => {
  record({ type: 'assistant', message: { id: m, role: 'assistant', content: [{ type: 'text', text }] } })
  out({ type: 'assistant', parent_tool_use_id: null, message: { id: m, model: 'claude-opus-5-6', role: 'assistant', content: [{ type: 'text', text }], usage: { input_tokens: 2, cache_read_input_tokens: 41000, output_tokens: 90 } } })
}
const play = async (steps) => {
  for (const s of steps) {
    if (s.pause) await sleep(s.pause)
    if (s.type === undefined) await reach(s.at)
    if (s.read) tool('Read', { file_path: s.read }, '…')
    if (s.edit) tool('Edit', { file_path: s.edit, old_string: 'a', new_string: 'b' }, 'updated', { structuredPatch: s.patch })
    if (s.write) tool('Write', { file_path: s.write, content: s.text }, 'written')
    if (s.run) tool('Bash', { command: s.run, description: s.reason }, s.says ?? '')
    if (s.say) { const m = begin(); more(s.say); whole(m, s.say) }
    if (s.type !== undefined) { const m = begin(); await typed(s, more); whole(m, s.type) }
    if (s.ask) { const yes = answered(); out({ type: 'control_request', request_id: 'ask-' + ++n, request: { subtype: 'can_use_tool', tool_name: 'Bash', input: { command: s.ask, description: s.reason }, tool_use_id: 'toolu_' + n } }); await hook('Notification', { notification_type: 'permission_prompt' }); if (s === steps.at(-1)) return; await yes }
    if (s.hold) return
  }
  const now = Math.floor(Date.now() / 1000)
  const [five, seven] = ${JSON.stringify(usage ?? [0.18, 0.42])}
  out({ type: 'rate_limit_event', rate_limit_info: { status: 'allowed', rateLimitType: 'seven_day', resetsAt: now + 4 * 86400, unifiedWindows: { five_hour: { utilization: five, resetsAt: now + 3 * 3600 }, seven_day: { utilization: seven, resetsAt: now + 4 * 86400 } } } })
  out({ type: 'result', subtype: 'success', is_error: false, terminal_reason: 'completed', modelUsage: { 'claude-opus-5-6': { contextWindow: 200000 } } })
  await hook('Stop')
}
lines(async (m) => {
  if (m.type === 'control_request') return out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: m.request.subtype === 'initialize' ? { commands: [], models: [] } : {} } })
  if (m.type === 'control_response') return answer()
  if (m.type !== 'user') return
  const text = typeof m.message.content === 'string' ? m.message.content : m.message.content.filter((c) => c.type === 'text').map((c) => c.text).join('')
  record({ type: 'user', message: { role: 'user', content: text } })
  await hook('UserPromptSubmit')
  await play(story[turns++] ?? [{ hold: true }])
})
`

/** Codex through its app-server. */
export const codexStandIn = ({ stories, clock, where, usage }) => `${common(stories, clock, 'codex')}
const args = process.argv.slice(2)
if (args.join(' ') === 'login status') { console.log('Logged in using ChatGPT'); process.exit(0) }
if (!args.includes('app-server')) setInterval(() => {}, 1000)
if (${JSON.stringify(where ?? '')} && process.env.OYAKATA_CLI_URL) writeFileSync(join(${JSON.stringify(where ?? '')}, 'where-' + process.env.OYAKATA_SESSION_ID), process.env.OYAKATA_CLI_URL)
const dir = join(process.env.CODEX_HOME, 'sessions', '2026', '12', '08')
mkdirSync(dir, { recursive: true })
const threadId = idOf('thread ' + process.env.OYAKATA_SESSION_ID)
const record = (payload, type = 'response_item') => appendFileSync(join(dir, 'rollout-2026-12-08T09-00-00-' + threadId + '.jsonl'), JSON.stringify({ timestamp: stamp(), type, payload }) + '\\n')
const send = (o) => process.stdout.write(JSON.stringify(o) + '\\n')
let n = 0
const play = async (steps, turn, cwd) => {
  const call = (name, input, output) => {
    const call_id = 'c' + ++n
    record(name === 'apply_patch' ? { type: 'custom_tool_call', name, call_id, input } : { type: 'function_call', name, call_id, arguments: JSON.stringify(input) })
    record({ type: name === 'apply_patch' ? 'custom_tool_call_output' : 'function_call_output', call_id, output })
  }
  const item = () => 'a' + ++n + '-' + turn
  const more = (itemId, delta) => send({ method: 'item/agentMessage/delta', params: { threadId, turnId: turn, itemId, delta } })
  const whole = (id, text) => record({ type: 'message', role: 'assistant', id, content: [{ type: 'output_text', text }] })
  for (const s of steps) {
    if (s.pause) await sleep(s.pause)
    if (s.type === undefined) await reach(s.at)
    if (s.read) call('shell', { command: ['cat', s.read] }, '…')
    if (s.run) call('shell', { command: ['bash', '-lc', s.run] }, s.says ?? '')
    if (s.edit) call('apply_patch', '*** Begin Patch\\n*** Update File: ' + s.edit + '\\n@@\\n' + s.patch + '\\n*** End Patch', 'Success.')
    if (s.say) { const id = item(); whole(id, s.say); more(id, s.say) }
    if (s.type !== undefined) { const id = item(); await typed(s, (text) => more(id, text)); whole(id, s.type) }
    if (s.ask) { const yes = answered(); send({ method: 'item/commandExecution/requestApproval', id: 900 + ++n, params: { kind: 'command', threadId, turnId: turn, itemId: 'exec-' + n, startedAtMs: Date.now(), command: s.ask, cwd, reason: s.reason } }); if (s === steps.at(-1)) return; await yes }
    if (s.hold) return
  }
  record({ type: 'task_complete', turn_id: turn }, 'event_msg')
  send({ method: 'turn/completed', params: { threadId, turn: { id: turn, rootTurnId: turn, status: 'completed' } } })
}
lines((m) => {
  if (m.method === 'initialize') send({ id: m.id, result: { userAgent: 'sample/0.173.0' } })
  else if (m.method === 'account/read') send({ id: m.id, result: { account: { type: 'chatgpt' } } })
  else if (m.method === 'account/rateLimits/read') send({ id: m.id, result: { rateLimits: { limitId: 'codex', primary: { usedPercent: ${usage ?? 27}, windowDurationMins: 10080, resetsAt: Math.floor(Date.now() / 1000) + 5 * 86400 }, secondary: null } } })
  else if (m.method === 'thread/start' || m.method === 'thread/resume') {
    record({ id: threadId, cwd: m.params.cwd, originator: 'codex_cli_rs', cli_version: '0.173.0' }, 'session_meta')
    send({ id: m.id, result: { thread: { id: threadId, cwd: m.params.cwd }, model: 'gpt-6.2-sol', sandbox: { type: 'workspaceWrite' }, approvalPolicy: 'on-request' } })
  } else if (m.method === 'turn/start') {
    const turn = idOf(threadId + ' turn ' + turns)
    const text = m.params.input.filter((x) => x.type === 'text').map((x) => x.text).join('')
    send({ id: m.id, result: { turn: { id: turn, status: 'inProgress' } } })
    send({ method: 'turn/started', params: { threadId, turn: { id: turn, rootTurnId: turn, status: 'inProgress' } } })
    record({ type: 'turn_context', turn_id: turn, model: 'gpt-6.2-sol' }, 'turn_context')
    record({ type: 'task_started', turn_id: turn }, 'event_msg')
    record({ type: 'message', role: 'user', id: 'u-' + turn, content: [{ type: 'input_text', text }] })
    void play(story[turns++] ?? [{ hold: true }], turn, m.params.cwd ?? '')
  } else if (m.id !== undefined && !m.method) answer()
})
`

/** Grok Build over the Agent Client Protocol. */
export const grokStandIn = ({ stories, clock }) => `${common(stories, clock, 'grok')}
if (process.argv[2] === 'models') { console.log('You are logged in with grok.com.'); process.exit(0) }
const sessionId = idOf('grok ' + process.env.OYAKATA_SESSION_ID)
const out = (o) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...o }) + '\\n')
const update = (u) => out({ method: 'session/update', params: { sessionId, update: u } })
let n = 0
const did = (kind, title) => update({ sessionUpdate: 'tool_call', toolCallId: 'c' + ++n, status: 'completed', kind, title })
const more = (text) => update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } })
const play = async (steps) => {
  for (const s of steps) {
    if (s.pause) await sleep(s.pause)
    if (s.type === undefined) await reach(s.at)
    if (s.read) did('read', s.read)
    if (s.edit) did('edit', s.edit)
    if (s.run) did('execute', s.run)
    if (s.say) more(s.say)
    if (s.type !== undefined) await typed(s, more)
    if (s.hold) return false
  }
  return true
}
lines(async (m) => {
  if (m.method === 'initialize') out({ id: m.id, result: { protocolVersion: 1, agentCapabilities: { loadSession: true } } })
  else if (m.method === 'session/new') out({ id: m.id, result: { sessionId } })
  else if (m.method === 'session/prompt') { if (await play(story[turns++] ?? [{ hold: true }])) out({ id: m.id, result: { stopReason: 'end_turn' } }) }
  else if (m.id !== undefined && m.method) out({ id: m.id, result: null })
})
`
