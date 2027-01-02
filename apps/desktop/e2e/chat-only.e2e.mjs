// End-to-end check of chat-only Claude sessions: Claude Code run in its stream mode (`claude -p`
// with stream-json, as the Agent SDK runs it), with no terminal. Drives a build of the app with
// Playwright, hidden like layout.e2e.mjs.
//
// No real agent is started: the Claude Code command is set to a small stand-in (written below)
// that speaks stream-json on its standard input and output, writes its conversation file the way
// Claude Code does (in a temporary CLAUDE_CONFIG_DIR) and posts to the hooks it is given. It
// answers a message with a reply written in pieces; asks a question for "ask"; asks to go ahead
// with a plan for "plan"; and holds its reply for "slow" until it is stopped.
//
//   pnpm build && node e2e/chat-only.e2e.mjs

import { _electron as electron } from 'playwright-core'
import { execFileSync } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, truncateSync, utimesSync, writeFileSync } from 'node:fs'
import { basename, delimiter, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'
import { questionsOf } from './dialogs.mjs'
import { captureWindow } from './captureWindow.mjs'
import { command } from './commandKey.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const repo = resolve(appDir, '../..')
const shotsDir = join(repo, '.scratch', 'e2e')
mkdirSync(shotsDir, { recursive: true })
const userData = tempFolder()
const claudeConfig = join(userData, 'claude-config')
const work = join(userData, 'work')
mkdirSync(work, { recursive: true })
// Claude Code's model catalog: what the aliases are now (opus is Opus 5.5, sonnet Sonnet 5.5).
mkdirSync(join(claudeConfig, 'cache', 'model-catalog'), { recursive: true })
const catalogModel = (id, name, short) => ({ id, name, short_name: short, section: 'main', runtime: { effort_levels: ['low', 'medium', 'high'], default_effort: 'medium' } })
writeFileSync(join(claudeConfig, 'cache', 'model-catalog', 'test-org-0000-cc.json'), JSON.stringify({
  version: 2,
  catalog: {
    surface: 'cc',
    config: {
      id: 'cc',
      models: [catalogModel('claude-opus-5-5', 'Opus 5.5', 'Opus'), catalogModel('claude-sonnet-5-5', 'Sonnet 5.5', 'Sonnet')],
      provider_alias_targets: { opus: { default: 'claude-opus-5-5' }, sonnet: { default: 'claude-sonnet-5-5' } },
    },
    state: { id: 'cc', model: 'claude-opus-5-5' },
  },
}))
execFileSync('git', ['init', '--quiet'], { cwd: work, windowsHide: true })
mkdirSync(join(work, 'guide', 'chapter'), { recursive: true })
writeFileSync(join(work, 'guide', 'chapter', 'intro.md'), '# Introduction\n')
mkdirSync(join(work, '資料'), { recursive: true })
writeFileSync(join(work, '資料', 'intro.md'), '# Introduction\n')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const argsLog = join(userData, 'args.log')
const movedPrompt = join(userData, 'moved-prompt.txt')
const resumedInputs = join(userData, 'resumed-inputs.txt')
const midTurnPrompt = join(userData, 'mid-turn-prompt.txt')
const imagesLog = join(userData, 'images.log')
const finishHello = join(userData, 'finish-hello')
const finishCompact = join(userData, 'finish-compact')
const finishWaiting = join(userData, 'finish-waiting')
const appTemp = join(userData, 'tmp')
mkdirSync(appTemp, { recursive: true })

const fake = join(userData, 'fake-claude.mjs')
writeFileSync(
  fake,
  `import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createHash, randomUUID } from 'node:crypto'
import { join } from 'node:path'
const args = process.argv.slice(2)
// Its own sign-in, as run in a shell.
if (args[0] === 'auth' && args[1] === 'login') {
  console.log('Login successful.')
  process.exit(0)
}
// Asked its version (to know which options it takes), as one answers that is asked for its thoughts at its start (see progress-updates.e2e.mjs for a newer one).
if (args.length === 1 && args[0] === '--version') {
  console.log('2.1.290 (Claude Code)')
  process.exit(0)
}
appendFileSync(${JSON.stringify(argsLog)}, JSON.stringify(args) + '\\n')
const value = (flag) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined)
// Whether it was started keeping its edits to be put back.
appendFileSync(${JSON.stringify(join(userData, 'checkpoints.log'))}, (process.env.CLAUDE_CODE_ENABLE_SDK_FILE_CHECKPOINTING ?? '-') + '\\n')
// Asked to put its files back (Claude Code's own rewind of files): it says so and ends.
if (args.includes('--rewind-files')) {
  if (existsSync('note.txt')) writeFileSync('note.txt', 'as it was before\\n')
  console.log('Files rewound to state at message ' + value('--rewind-files'))
  process.exit(0)
}
if (args.includes('--no-session-persistence')) {
  // Side questions: it answers them in the copy it was given, and leaves no record.
  let rest = ''
  process.stdin.setEncoding('utf8').on('data', (d) => {
    rest += d
    for (let i; (i = rest.indexOf('\\n')) >= 0; rest = rest.slice(i + 1)) {
      const question = JSON.parse(rest.slice(0, i)).message.content[0].text
      console.log(JSON.stringify({ type: 'result', is_error: false, result: 'Side answer: ' + question.trim().split('\\n').pop() + (question.includes('\\n> ') ? ' (lines quoted: ' + question.split('\\n').filter((l) => l.startsWith('>')).length + ')' : '') }))
    }
  }).on('end', () => process.exit(0))
} else if (!args.includes('-p')) {
  // Started in a terminal (Continue in terminal): it only says how it was started.
  console.log('terminal claude ' + args.join(' '))
  setInterval(() => {}, 1000)
} else {
  const id = value('--session-id') ?? value('--resume') ?? 'none'
  const dir = join(process.env.CLAUDE_CONFIG_DIR, 'projects', 'e2e-project')
  mkdirSync(dir, { recursive: true })
  const file = join(dir, id + '.jsonl')
  // Records named as Claude Code names them (UUIDs), each saying the one it follows.
  const uuidOf = (name) => {
    const h = createHash('md5').update(String(name)).digest('hex')
    return h.slice(0, 8) + '-' + h.slice(8, 12) + '-4' + h.slice(13, 16) + '-8' + h.slice(17, 20) + '-' + h.slice(20, 32)
  }
  // Going on in a conversation: after its last record.
  let last = null
  if (!args.includes('--fork-session') && existsSync(file)) {
    const lines = readFileSync(file, 'utf8').trim().split('\\n').filter(Boolean)
    for (const l of lines) last = JSON.parse(l).uuid ?? last
  }
  // Taken back (--resume … --resume-session-at … --fork-session): a copy of the conversation up to there.
  if (args.includes('--fork-session') && value('--resume')) {
    const from = readFileSync(join(dir, value('--resume') + '.jsonl'), 'utf8').trim().split('\\n')
    const at = value('--resume-session-at')
    const kept = []
    for (const l of from) {
      kept.push(l)
      if (at && JSON.parse(l).uuid === at) break
    }
    for (const l of kept) appendFileSync(file, JSON.stringify({ ...JSON.parse(l), sessionId: id }) + '\\n')
    last = at ?? null
  }
  const run = randomUUID()
  const record = (o) => {
    const line = { sessionId: id, timestamp: new Date().toISOString(), ...o }
    if (o.uuid) {
      // Each run of the stand-in names its own, as a resumed or copied conversation goes on (not by its
      // process number, which the system gives again).
      line.uuid = uuidOf(run + o.uuid)
      line.parentUuid = last
      last = line.uuid
    }
    appendFileSync(file, JSON.stringify(line) + '\\n')
  }
  // The hooks the app passed, as Claude Code calls them.
  const hooks = (() => {
    try {
      return JSON.parse(readFileSync(value('--settings'), 'utf8')).hooks ?? {}
    } catch {
      return {}
    }
  })()
  const hook = (name, extra = {}) => {
    const url = hooks[name]?.[0]?.hooks?.[0]?.url
    if (!url) return Promise.resolve()
    return fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ hook_event_name: name, session_id: id, transcript_path: file, ...extra }) }).catch(() => {})
  }
  const out = (o) => process.stdout.write(JSON.stringify({ session_id: id, ...o }) + '\\n')
  out({ type: 'system', subtype: 'init', model: 'stand-in', permissionMode: 'default', slash_commands: ['compact'] })
  let n = 0
  let held = null
  const waiting = []
  let hookSaid = ''
  const asked = new Map()
  const taskDir = join(${JSON.stringify(appTemp)}, 'claude', '0123456789abcdef', id, 'tasks')
  const shellFile = join(taskDir, 'shell-proof.output')
  const foreignFile = join(${JSON.stringify(appTemp)}, 'outside-proof.output')
  let stops = 0
  let backgrounds = 0
  const waitForSignal = async (file) => {
    while (!existsSync(file)) await new Promise((r) => setTimeout(r, 50))
  }
  const reply = async (text, waitAfterOpening) => {
    // Two messages can arrive together. Keep each reply's identity across awaits.
    const serial = ++n
    const mid = 'msg_' + serial
    out({ type: 'stream_event', event: { type: 'message_start', message: { id: mid } } })
    const words = text.split(/(?<= )/)
    for (const [index, w] of words.entries()) {
      out({ type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: w } } })
      // The first turn stays open until the check has seen the two opening words.
      if (waitAfterOpening && index === 1) await waitForSignal(waitAfterOpening)
      else await new Promise((r) => setImmediate(r))
    }
    // What it thought, written out only when it was asked to (with no text otherwise, as Claude Code keeps it).
    const thought = { type: 'thinking', thinking: args.includes('--thinking-display') ? 'Weighing how to answer this.' : '', signature: 'sig' }
    record({ type: 'assistant', uuid: 'a' + serial, message: { id: mid, role: 'assistant', content: [thought, { type: 'text', text }] } })
    // What it sent in (as Claude Code says it in each reply), the limits, and the model's window.
    out({ type: 'assistant', parent_tool_use_id: null, message: { id: mid, model: text.includes('switch model please') ? 'claude-fallback-model' : 'claude-stand-in', role: 'assistant', content: [{ type: 'text', text }], usage: { input_tokens: 2, cache_creation_input_tokens: 30000, cache_read_input_tokens: 20000, output_tokens: 9 } } })
    const now = Math.floor(Date.now() / 1000)
    const weekReset = now + 7 * 24 * 3600
    out({ type: 'rate_limit_event', rate_limit_info: { status: 'allowed', rateLimitType: 'seven_day', resetsAt: weekReset, unifiedWindows: { five_hour: { utilization: 0.12, resetsAt: now + 5 * 3600 }, seven_day: { utilization: 0.38, resetsAt: weekReset } } } })
    out({ type: 'result', subtype: 'success', is_error: false, terminal_reason: 'completed', modelUsage: { 'claude-stand-in': { contextWindow: 1000000 } } })
    // Asked to (--prompt-suggestions), it says what it thinks the person sends next, after the turn.
    if (args.includes('--prompt-suggestions') && text.startsWith('Got it: hello')) out({ type: 'prompt_suggestion', suggestion: 'Now say it in one line', uuid: 'ps' + n, session_id: id })
    await hook('Stop')
  }
  const mcpServers = [{ name: 'docs-tool', status: 'connected', scope: 'project' }, { name: 'notes-tool', status: 'needs-auth' }, { name: 'build-tool', status: 'failed', error: 'spawn failed' }]
  let rest = ''
  process.stdin.setEncoding('utf8').on('data', async (d) => {
    rest += d
    let i
    while ((i = rest.indexOf('\\n')) >= 0) {
      const m = JSON.parse(rest.slice(0, i))
      rest = rest.slice(i + 1)
      if (m.type === 'control_request' && (m.request.subtype === 'set_model' || m.request.subtype === 'set_permission_mode')) {
        appendFileSync(${JSON.stringify(join(userData, 'controls.log'))}, JSON.stringify(m.request) + '\\n')
        // Like Claude Code, a set_model answer names the model it now runs. An older one reads opus as 5.4.
        const runs = m.request.subtype === 'set_model' ? { model: m.request.model === 'opus' ? 'claude-opus-5-4' : 'claude-sonnet-5-5' } : {}
        out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: runs } })
        continue
      }
      if (m.type === 'control_request' && m.request.subtype === 'get_context_usage') {
        // Opening after compaction gives a newer count than the compaction event's estimate.
        const used = existsSync(${JSON.stringify(finishCompact)}) ? 8000 : 50000
        const categories = [
          { name: 'System prompt', tokens: 3500 },
          { name: 'MCP tools (deferred)', tokens: 18600, isDeferred: true },
          { name: 'Messages', tokens: used - 3500 },
          { name: 'Free space', tokens: 180000 - used },
        ]
        // The agent reports progress toward compaction, which happens before the window is full.
        const response = { totalTokens: used, rawMaxTokens: 200000, maxTokens: 180000, percentage: Math.round(used / 180000 * 100), categories }
        // It takes a moment, as the real one does: the first count waits for it.
        setTimeout(() => out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response } }), 400)
        continue
      }
      // Its hello is answered with what it takes: its built-in commands, and a plugin's skill.
      if (m.type === 'control_request' && m.request.subtype === 'initialize') {
        appendFileSync(${JSON.stringify(join(userData, 'controls.log'))}, JSON.stringify(m.request) + '\\n')
        const commands = [
          { name: 'compact', description: 'Free up context', argumentHint: '', builtin: true },
          { name: 'model', description: 'Set the AI model', argumentHint: '<model>', builtin: true },
          { name: 'stand-in:helper', description: '(stand-in) Helps with the stand-in work', argumentHint: '<what>' },
        ]
        out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: { commands, models: [] } } })
        continue
      }
      // It looks for skills anew, and names all it takes when one was added.
      if (m.type === 'control_request' && m.request.subtype === 'reload_skills') {
        appendFileSync(${JSON.stringify(join(userData, 'controls.log'))}, JSON.stringify(m.request) + '\\n')
        out({ type: 'system', subtype: 'commands_changed', commands: [
          { name: 'stand-in:helper', description: '(stand-in) Helps with the stand-in work', argumentHint: '<what>' },
          { name: 'just-written', description: 'As Claude Code read it (project)', argumentHint: '', descriptionEnding: ' (project)' },
        ] })
        out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: { skills: [] } } })
        continue
      }
      // Which files putting the code back would change: one it edited earlier too, changed by hand since.
      if (m.type === 'control_request' && m.request.subtype === 'rewind_files' && m.request.dry_run) {
        // An older one gives no answer.
        if (existsSync(${JSON.stringify(join(userData, 'no-files-answer'))})) continue
        const filesChanged = [join(process.cwd(), 'note.txt'), join(process.cwd(), 'earlier.txt')]
        out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: { canRewind: true, filesChanged, insertions: 1, deletions: 1 } } })
        continue
      }
      // Its settings, asked before a folder is added, and the change that adds it.
      if (m.type === 'control_request' && m.request.subtype === 'get_settings') {
        appendFileSync(${JSON.stringify(join(userData, 'settings-asks.log'))}, '.')
        const sources = [{ source: 'flagSettings', settings: { permissions: { additionalDirectories: [${JSON.stringify(join(userData, 'from-the-start'))}] } } }]
        out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: { effective: {}, sources, ...(existsSync(${JSON.stringify(join(userData, 'settings-errors.json'))}) ? { errors: JSON.parse(readFileSync(${JSON.stringify(join(userData, 'settings-errors.json'))}, 'utf8')) } : {}) } } })
        continue
      }
      if (m.type === 'control_request' && m.request.subtype === 'apply_flag_settings') {
        appendFileSync(${JSON.stringify(join(userData, 'controls.log'))}, JSON.stringify(m.request) + '\\n')
        out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: {} } })
        continue
      }
      // Its MCP servers: asked how they stand, connected again, turned on or off.
      if (m.type === 'control_request' && /^mcp_/.test(m.request.subtype)) {
        appendFileSync(${JSON.stringify(join(userData, 'controls.log'))}, JSON.stringify(m.request) + '\\n')
        const named = mcpServers.find((s) => s.name === m.request.serverName)
        if (m.request.subtype === 'mcp_toggle' && named) named.status = m.request.enabled ? 'connected' : 'disabled'
        if (m.request.subtype === 'mcp_reconnect' && named && named.status === 'failed') named.status = 'connected'
        out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: m.request.subtype === 'mcp_status' ? { mcpServers } : {} } })
        continue
      }
      // A command the turn waits for, moved to the background by the tool call that started it, as Ctrl+B does.
      if (m.type === 'control_request' && m.request.subtype === 'background_tasks') {
        appendFileSync(${JSON.stringify(join(userData, 'controls.log'))}, JSON.stringify(m.request) + '\\n')
        // The first is refused, as one sent before the command runs is.
        const moved = m.request.tool_use_id === 'toolu_build' && ++backgrounds > 1
        if (moved) {
          out({ type: 'system', subtype: 'task_started', task_id: 'build-proof', task_type: 'local_bash', description: 'Long build', tool_use_id: 'toolu_build', is_backgrounded: true })
          record({ type: 'user', uuid: 'lbr' + ++n, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_build', content: 'Command running in background with ID: build-proof.' }] } })
        }
        out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: { backgrounded: moved } } })
        continue
      }
      if (m.type === 'control_request' && m.request.subtype === 'stop_task') {
        appendFileSync(${JSON.stringify(join(userData, 'controls.log'))}, JSON.stringify(m.request) + '\\n')
        if (++stops === 1) {
          out({ type: 'control_response', response: { subtype: 'error', request_id: m.request_id, error: 'Try again' } })
          continue
        }
        out({ type: 'system', subtype: 'task_updated', task_id: m.request.task_id, patch: { status: 'killed' } })
        out({ type: 'system', subtype: 'task_notification', task_id: m.request.task_id, status: 'stopped', output_file: shellFile, summary: 'Shell stopped' })
        out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: {} } })
        continue
      }
      if (m.type === 'control_request' && m.request.subtype === 'interrupt') {
        out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: {} } })
        if (held) {
          clearTimeout(held)
          held = null
          record({ type: 'user', uuid: 'i' + ++n, message: { role: 'user', content: [{ type: 'text', text: '[Request interrupted by user]' }] } })
          out({ type: 'result', subtype: 'error_during_execution', is_error: true, terminal_reason: 'aborted_streaming' })
          // What was sent while it worked is not dropped: as Claude Code does, it takes it all at
          // once, as one message with a block for each, and works on it (until the check lets it end).
          const texts = waiting.splice(0)
          if (texts.length) {
            record({ type: 'user', uuid: 'q' + ++n, message: { role: 'user', content: texts.map((t, k) => ({ type: 'text', text: k < texts.length - 1 ? t + '\\n' : t })) } })
            void hook('UserPromptSubmit', { prompt: texts.join('\\n') })
              .then(() => waitForSignal(${JSON.stringify(finishWaiting)}))
              .then(() => reply('Took the waiting messages.'))
          }
        }
        continue
      }
      if (m.type === 'control_response') {
        const was = asked.get(m.response.request_id)
        asked.delete(m.response.request_id)
        const r = m.response.response
        if (was === 'ask') await reply(r.behavior === 'allow' ? 'You chose ' + Object.values(r.updatedInput?.answers ?? {}).join(', ') + '.' : 'No answer given.')
        // An empty reply (or an empty object) is no decision.
        const hookDecided = hookSaid.trim() && hookSaid.trim() !== '{}'
        // Allowed, the write is kept in the conversation as Claude Code keeps it: the call and its result.
        if (was === 'write' && r.behavior === 'allow') {
          const kept = () => {
            const call = 'toolu_w' + ++n
            record({ type: 'file-history-delta', trackingPath: 'note.txt', backup: { backupFileName: null, version: 1, realParentDir: process.cwd() } })
            record({ type: 'assistant', uuid: 'w' + n, message: { role: 'assistant', content: [{ type: 'tool_use', id: call, name: 'Write', input: { file_path: join(process.cwd(), 'note.txt'), content: 'hi' } }] } })
            record({ type: 'user', uuid: 'wr' + n, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: call, content: 'File created successfully' }] }, toolUseResult: { type: 'create', filePath: join(process.cwd(), 'note.txt'), content: 'hi', structuredPatch: [], originalFile: null } })
          }
          // Held back, it comes into the conversation only after the turn is over.
          if (existsSync(${JSON.stringify(join(userData, 'hold-write'))})) void waitForSignal(${JSON.stringify(join(userData, 'write-kept'))}).then(kept)
          else kept()
        }
        if (was === 'write') await reply((r.behavior === 'allow' ? 'Wrote it' : 'Did not write it: ' + r.message) + (hookDecided ? ' (the hook decided: ' + hookSaid + ').' : ' (the hook left it).'))
        if (was === 'background') await reply(r.behavior === 'allow' ? 'The background agent wrote it.' : 'The background agent was told: ' + r.message)
        if (was === 'plan') await reply(r.behavior === 'allow' ? 'Plan approved (' + (r.updatedPermissions?.[0]?.mode ?? 'as it was') + ').' : 'Back to planning: ' + r.message)
        continue
      }
      if (m.type !== 'user') continue
      const text = m.message.content.filter((c) => c.type === 'text').map((c) => c.text).join('')
      if (held && text === 'update the running reply') {
        appendFileSync(${JSON.stringify(midTurnPrompt)}, text)
        continue
      }
      // Anything else sent while a long reply runs waits for that reply to end.
      if (held) {
        waiting.push(text)
        continue
      }
      const images = m.message.content.filter((c) => c.type === 'image').length
      if (images || text === 'Describe the picture') appendFileSync(${JSON.stringify(resumedInputs)}, images + ':' + text + '\\n')
      for (const c of m.message.content.filter((c) => c.type === 'image'))
        appendFileSync(${JSON.stringify(imagesLog)}, c.source.media_type + ' ' + createHash('sha256').update(Buffer.from(c.source.data, 'base64')).digest('hex') + '\\n')
      if (text.endsWith('Read the moved file')) appendFileSync(${JSON.stringify(movedPrompt)}, text)
      record({ type: 'user', uuid: 'u' + ++n, message: { role: 'user', content: m.message.content } })
      await hook('UserPromptSubmit', { prompt: text })
      if (text === 'long build') {
        record({ type: 'assistant', uuid: 'lb' + ++n, message: { role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_build', name: 'Bash', input: { command: 'npm run build', description: 'Long build of every package, then the app, its installer and the checks that run after it' } }] } })
        out({ type: 'system', subtype: 'task_started', task_id: 'build-proof', task_type: 'local_bash', description: 'Long build', tool_use_id: 'toolu_build', is_backgrounded: false })
        // As Claude Code does, it writes what the command prints to the task's file as it runs; a task
        // of the same ID in another conversation has a file of its own.
        mkdirSync(taskDir, { recursive: true })
        const elsewhere = join(${JSON.stringify(appTemp)}, 'claude', '0123456789abcdef', 'another-conversation', 'tasks')
        mkdirSync(elsewhere, { recursive: true })
        writeFileSync(join(elsewhere, 'build-proof.output'), 'Output of another conversation')
        const buildFile = join(taskDir, 'build-proof.output')
        writeFileSync(buildFile, '')
        let built = 0
        const building = setInterval(() => built < 80 ? appendFileSync(buildFile, 'Compiling package ' + ++built + ' of 80\\n') : clearInterval(building), 300)
        held = setTimeout(() => {}, 600_000)
        continue
      }
      if (text === 'background work') {
        mkdirSync(taskDir, { recursive: true })
        appendFileSync(shellFile, 'Shell output, still running')
        appendFileSync(foreignFile, 'File outside the task directory')
        out({ type: 'system', subtype: 'task_started', task_id: 'shell-proof', task_type: 'local_bash', description: 'Check build', is_backgrounded: true })
        out({ type: 'user', tool_use_result: { backgroundTaskId: 'shell-proof' }, message: { content: [
          { type: 'tool_result', content: 'Command running in background with ID: shell-proof. Output is being written to: ' + shellFile + '. You will be notified when it completes.' },
        ] } })
        out({ type: 'system', subtype: 'background_tasks_changed', tasks: [
          { task_id: 'agent-proof', task_type: 'local_agent', description: 'Review notes' },
        ] })
        out({ type: 'system', subtype: 'task_started', task_id: 'outside-proof', task_type: 'local_bash', description: 'Other shell' })
        out({ type: 'system', subtype: 'task_notification', task_id: 'outside-proof', status: 'failed', output_file: foreignFile })
        out({ type: 'assistant', agent_id: 'agent-proof', parent_tool_use_id: 'tool_agent', message: { content: [{ type: 'text', text: 'Subagent found a result' }] } })
        await reply('The parent is done.')
        continue
      }
      if (text === 'finish review') {
        out({ type: 'system', subtype: 'task_updated', task_id: 'agent-proof', patch: { status: 'completed' } })
        await reply('The parent also received this message.')
        continue
      }
      if (text === 'show a figure' || text === 'show no figure') {
        // The app's own tool, kept in the conversation as Claude Code keeps a call and its result.
        const call = 'toolu_v' + ++n
        record({ type: 'assistant', uuid: 'v' + n, message: { role: 'assistant', content: [{ type: 'tool_use', id: call, name: 'mcp__oyakata__show_html', input: { title: 'Sizes', html: text === 'show no figure' ? ' ' : '<table><tr><th>File</th><th>Lines</th></tr><tr><td>roadmap.md</td><td>120</td></tr></table><script>document.title="ran"</script>' } }] } })
        record({ type: 'user', uuid: 'vr' + n, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: call, content: 'Shown to the person in the chat.' }] } })
        await reply('Here is the figure.')
        continue
      }
      if (text === 'fill finished tasks') {
        out({ type: 'system', subtype: 'task_started', task_id: 'long-completed', task_type: 'local_agent', description: 'Long review' })
        out({ type: 'system', subtype: 'task_started', task_id: 'long-stopped', task_type: 'local_agent', description: 'Long check' })
        for (let i = 0; i < 30; i++) {
          const task_id = 'short-' + i
          out({ type: 'system', subtype: 'task_started', task_id, task_type: 'local_agent', description: 'Short task ' + i })
          out({ type: 'system', subtype: 'task_updated', task_id, patch: { status: 'completed' } })
        }
        out({ type: 'system', subtype: 'task_notification', task_id: 'long-completed', status: 'completed', summary: 'The long review is done' })
        await reply('The work history now contains completed tasks.')
        continue
      }
      if (text === 'long work') {
        // It compacts by itself in the middle of the turn, saying so with its hooks, and goes on.
        await hook('PreCompact', { trigger: 'auto', custom_instructions: null })
        const go = join(process.env.CLAUDE_CONFIG_DIR, 'compacted-go')
        await waitForSignal(go)
        await hook('PostCompact', { trigger: 'auto' })
        await reply('Went on after compacting.')
        continue
      }
      if (text === 'hit limit') {
        await waitForSignal(join(process.env.CLAUDE_CONFIG_DIR, 'finish-limit'))
        // As Claude Code says the plan's limit was reached: it resets a few seconds from now.
        const resetsAt = Math.floor(Date.now() / 1000) + 3
        out({ type: 'rate_limit_event', rate_limit_info: { status: 'rejected', rateLimitType: 'five_hour', resetsAt, unifiedWindows: { five_hour: { utilization: 1, resetsAt } } } })
        out({ type: 'result', subtype: 'success', is_error: true, terminal_reason: 'completed' })
        continue
      }
      if (text === 'lose the network') {
        // As Claude Code says a request failed and it will try again, until the network is back.
        out({ type: 'system', subtype: 'api_retry', attempt: 2, max_retries: 10, retry_delay_ms: 4000, error_status: null, error: 'unknown' })
        await waitForSignal(join(process.env.CLAUDE_CONFIG_DIR, 'network-back'))
        await reply('Back online.')
        continue
      }
      if (text === 'old sign-in') {
        await waitForSignal(join(process.env.CLAUDE_CONFIG_DIR, 'finish-sign-in'))
        // As Claude Code says a request failed on the sign-in; no hook reports the turn's end.
        out({ type: 'assistant', error: 'authentication_failed', parent_tool_use_id: null, message: { id: 'msg_x' + ++n, model: '<synthetic>', role: 'assistant', content: [{ type: 'text', text: 'Login reached its time limit · Please run /login' }] } })
        out({ type: 'result', subtype: 'success', is_error: true, terminal_reason: 'completed' })
        continue
      }
      if (text === 'background write') {
        // A subagent in the background asks, and the session's own turn ends meanwhile.
        const rid = 'r' + ++n
        asked.set(rid, 'background')
        const input = { file_path: 'later.txt', content: 'hi' }
        await hook('SubagentStart', { agent_id: 'agent-bg', agent_type: 'general-purpose' })
        await hook('PermissionRequest', { tool_name: 'Write', tool_input: input, agent_id: 'agent-bg', agent_type: 'general-purpose' })
        out({ type: 'control_request', request_id: rid, request: { subtype: 'can_use_tool', tool_name: 'Write', input, tool_use_id: 'toolu_' + rid, agent_id: 'agent-bg' } })
        await reply('It works in the background.')
        continue
      }
      if (text === 'ask' || text === 'ask two') {
        const rid = 'r' + ++n
        asked.set(rid, 'ask')
        const color = { question: 'Which color?', header: 'Color', options: [{ label: 'Red', description: 'r' }, { label: 'Blue', description: 'b' }], multiSelect: false }
        const sizes = { question: 'Which sizes?', header: 'Sizes', options: [{ label: 'Small' }, { label: 'Large' }, { label: 'Huge' }], multiSelect: true }
        const input = { questions: text === 'ask' ? [color] : [color, sizes] }
        const child = text === 'ask two' ? { agent_id: 'agent-colors' } : {}
        if (child.agent_id) {
          mkdirSync(join(dir, id, 'subagents'), { recursive: true })
          appendFileSync(join(dir, id, 'subagents', 'agent-agent-colors.meta.json'), JSON.stringify({ description: 'Check theme settings' }))
          await hook('SubagentStart', { ...child, agent_type: 'Explore' })
        }
        out({ type: 'control_request', request_id: rid, request: { subtype: 'can_use_tool', tool_name: 'AskUserQuestion', input, tool_use_id: 'toolu_' + rid, requires_user_interaction: true, ...child } })
      } else if (text === 'plan' || text === 'plan the rest') {
        const rid = 'r' + ++n
        const input = { plan: '# The plan\\n1. Write hello.txt' }
        asked.set(rid, 'plan')
        record({ type: 'assistant', uuid: 'plan' + rid, message: { id: 'msg_plan' + rid, role: 'assistant', content: [
          { type: 'tool_use', id: 'older_' + rid, name: 'ExitPlanMode', input: { plan: 'Older plan' } },
          { type: 'tool_use', id: 'toolu_' + rid, name: 'ExitPlanMode', input },
        ] } })
        await hook('SubagentStart', { agent_id: 'agent-plan', agent_type: 'Planner' })
        out({ type: 'control_request', request_id: rid, request: { subtype: 'can_use_tool', tool_name: 'ExitPlanMode', input, tool_use_id: 'toolu_' + rid, agent_id: 'agent-plan' } })
      } else if (text === 'read a file') {
        const rid = 'r' + ++n
        asked.set(rid, 'write')
        out({ type: 'control_request', request_id: rid, request: { subtype: 'can_use_tool', tool_name: 'Read', input: { file_path: join(process.cwd(), 'sub', 'read.txt') }, tool_use_id: 'toolu_' + rid } })
      } else if (text === 'write' || text === 'review another edit') {
        // As Claude Code does in its stream mode, both its hook and the stream are asked. The hook
        // is asked first here, so what it was told is known (it must not hold the prompt).
        const url = hooks.PermissionRequest?.[0]?.hooks?.[0]?.url
        hookSaid = url ? await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ hook_event_name: 'PermissionRequest', session_id: id, tool_name: 'Write', tool_input: { file_path: 'note.txt', content: 'hi' } }) }).then((r) => r.text()).catch(() => 'failed') : 'none'
        const rid = 'r' + ++n
        asked.set(rid, 'write')
        out({ type: 'control_request', request_id: rid, request: { subtype: 'can_use_tool', tool_name: 'Write', input: { file_path: text === 'write' ? 'note.txt' : join(process.cwd(), 'sub', 'note.txt'), content: 'hi' }, permission_suggestions: [{ type: 'setMode', mode: 'acceptEdits', destination: 'session' }], tool_use_id: 'toolu_' + rid } })
      } else if (text === '/compact') {
        // Keep the turn open until the check has seen the compacting state.
        await waitForSignal(${JSON.stringify(finishCompact)})
        record({ type: 'system', subtype: 'compact_boundary', content: 'Conversation compacted', uuid: 'c' + ++n, compactMetadata: { trigger: 'manual', preTokens: 107800 } })
        record({ type: 'user', isCompactSummary: true, uuid: 'cs' + n, message: { role: 'user', content: 'This session is being continued from a previous conversation that ran out of context.' } })
        out({ type: 'system', subtype: 'compact_boundary', compact_metadata: { trigger: 'manual', pre_tokens: 107800, post_tokens: 6000 } })
        out({ type: 'result', subtype: 'success', is_error: false, terminal_reason: 'completed' })
        await hook('Stop')
      } else if (text === 'slow') {
        out({ type: 'stream_event', event: { type: 'message_start', message: { id: 'msg_slow' } } })
        out({ type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Thinking for a long while' } } })
        held = setTimeout(() => {}, 600_000)
      } else {
        if (text === 'hello') {
          const calls = ['first.txt', 'second.txt'].map((file_path, index) => ({ type: 'tool_use', id: 'read_' + index, name: 'Read', input: { file_path } }))
          record({ type: 'assistant', uuid: 'reading', message: { role: 'assistant', content: calls } })
          record({ type: 'user', uuid: 'reading-results', message: { role: 'user', content: calls.map((call) => ({ type: 'tool_result', tool_use_id: call.id, content: 'Sample file' })) } })
        }
        await reply('Got it: ' + text + (images ? ' (with ' + images + ' image)' : '') + '. This reply came in pieces.',
          text === 'hello' ? ${JSON.stringify(finishHello)} : undefined)
      }
    }
  })
}
`,
)

// The stand-in is `claude` on PATH, as Claude Code is installed (npm's .cmd file
// on Windows): only Claude Code itself is asked its version, never a command of the user's own.
const claudeProgram = join(userData, process.platform === 'win32' ? 'claude.cmd' : 'claude')
const pathKey = Object.keys(process.env).find((k) => k.toUpperCase() === 'PATH') ?? 'PATH'
writeFileSync(
  claudeProgram,
  process.platform === 'win32' ? '@ECHO off\r\nSET dp0=%~dp0\r\nnode "%dp0%\\fake-claude.mjs" %*\r\n' : `#!/bin/sh\nexec node '${fake}' "$@"\n`,
  { mode: 0o755 },
)
writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    chosenPermissions: true,
    sessions: [
      { id: 's_chat', vendor: 'claude', cwd: work, title: 'Chat only', createdAt: 1, view: 'chat', chatOnly: true },
      { id: 's_shell', vendor: 'shell', cwd: work, title: 'Shell', createdAt: 2 },
    ],
    workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: 's_chat' } },
      { id: 'wb_away', name: 'Away', layout: { kind: 'pane', id: 'p_away', sessionId: null } }],
    activeWorkbenchId: 'wb_main',
    settings: { mobile: true, commands: { claude: 'claude' } },
  }),
)

let failed = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `  ${detail}`}`)
  if (!ok) failed++
}
const until = async (fn, ms = 15000) => {
  const start = Date.now()
  const end = start + ms
  while (Date.now() < end) {
    try {
      if (await fn()) return true
    } catch {
      // Not there yet.
    }
    await new Promise((r) => setTimeout(r, Math.min(150, 20 + (Date.now() - start))))
  }
  return false
}
/** A copied conversation's records, once the copy is whole: the stand-in says it was started first, then writes them one by one, up to `lastUuid`. */
const copiedRecords = async (id, lastUuid) => {
  let records = []
  await until(() => {
    records = readFileSync(join(claudeConfig, 'projects', 'e2e-project', id + '.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l))
    return records.some((r) => r.uuid === lastUuid)
  })
  return records
}
const launches = () => (existsSync(argsLog) ? readFileSync(argsLog, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : [])

// Room on the computer, for what the app sends at a limit's reset (see goOnTurns.ts).
const roomFile = join(userData, 'room.json')
writeFileSync(roomFile, JSON.stringify({ freeMB: 20_000, totalMB: 60_000, busy: 0.1 }))
// The phone's page, which answers a plan too.
const phonePort = 20000 + Math.floor(Math.random() * 20000)
const phoneBase = `http://127.0.0.1:${phonePort}`
const launch = () => electron.launch({
  executablePath: electronPath,
  args: [appDir],
  env: {
    ...process.env,
    [pathKey]: userData + delimiter + (process.env[pathKey] ?? ''),
    OYAKATA_TEST_SYSTEM_ROOM: roomFile,
    OYAKATA_USER_DATA: userData,
    OYAKATA_HIDDEN: '1',
    OYAKATA_LANGUAGE: 'en',
    OYAKATA_MOBILE_PORT: String(phonePort),
    CLAUDE_CONFIG_DIR: claudeConfig,
    TMP: appTemp,
    TEMP: appTemp,
    TMPDIR: appTemp,
  },
})
let previewServer
let app = await launch()
try {
  const page = await app.firstWindow()
// Every share the context ring shows, in order.
await page.evaluate(() => {
  window.e2eRings = []
  new MutationObserver(() => {
    const share = document.querySelector('.context-chip')?.textContent.trim()
    if (share && share !== window.e2eRings.at(-1)) window.e2eRings.push(share)
  }).observe(document.body, { subtree: true, childList: true, characterData: true })
})
  await page.waitForSelector('.chat', { timeout: 40000 })

  check('it starts Claude Code in its stream mode, with no shell', await until(() => launches().some((a) => a.includes('-p') && a.includes('stream-json'))), JSON.stringify(launches()))
  // The session's first start (a sign-in check may run before it, as the system times it).
  const first = launches().find((a) => a.includes('stream-json')) ?? []
  check('a new conversation gets its ID at the start', first.includes('--session-id'), JSON.stringify(first))
  check('with the app’s hooks', first.includes('--settings'))
  check('it shows as a chat, with no terminal', (await page.locator('.pane .xterm:visible').count()) === 0)

  const chatTitle = page.locator('.pane .tab.on .tab-rename')
  const originalTitle = await chatTitle.innerText()
  await chatTitle.click()
  const titleInput = page.getByRole('textbox', { name: 'Session name' })
  check('one click on the selected chat title opens its name for editing', await titleInput.inputValue() === originalTitle)
  await captureWindow(app, join(shotsDir, 'chat-only-rename-title.png'))
  await titleInput.fill('A name to leave unsaved')
  await titleInput.press('Escape')
  check('Escape cancels renaming from the title', await until(async () =>
    (await titleInput.count()) === 0 && await chatTitle.innerText() === originalTitle))
  check('the title regains keyboard focus after Escape', await until(() =>
    chatTitle.evaluate((el) => el === document.activeElement)))
  await page.keyboard.press('Enter')
  await titleInput.fill('Project review')
  await titleInput.press('Enter')
  check('the name changes in the title and on disk', await until(async () =>
    await chatTitle.innerText() === 'Project review' &&
    JSON.parse(readFileSync(join(userData, 'state.json'), 'utf8')).sessions.find((s) => s.id === 's_chat')?.title === 'Project review'))
  check('the renamed title regains keyboard focus after Enter', await until(() =>
    chatTitle.evaluate((el) => el === document.activeElement)))

  const box = page.locator('.composer textarea')
  await box.type('Read @chapt')
  const folderPicker = page.getByRole('listbox', { name: 'Files and folders' })
  const firstPath = folderPicker.locator('.picker-label').first()
  check('@ offers a nested folder before the files in it', await until(async () => (await firstPath.innerText()) === 'guide/chapter/'))
  await captureWindow(app, join(shotsDir, 'chat-folder-picker.png'))
  await box.press('Tab')
  check('Tab puts the relative folder reference in the draft', await until(async () => (await box.inputValue()) === 'Read @guide/chapter '))
  await box.fill('Read @資')
  check('Git folder names are shown with their original characters', await until(async () => (await firstPath.innerText()) === '資料/'))
  await box.press('Tab')
  check('the inserted folder name retains those characters', await until(async () => (await box.inputValue()) === 'Read @資料 '))
  // Watched from before the message goes: the newest words of a reply are drawn faint for a moment.
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.evaluate(() => {
    window.__replyFaded = false
    const watch = setInterval(() => {
      if (![0, 1, 2, 3, 4].some((i) => CSS.highlights.get(`reply-fade-${i}`)?.size)) return
      window.__replyFaded = true
      clearInterval(watch)
    }, 5)
  })
  await box.fill('hello')
  await box.press('Enter')
  check('the first pieces are visible before the rest of the reply arrives', await until(async () => {
    const partial = await page.locator('.chat-streaming').innerText()
    return partial.includes('Got it') && !partial.includes('This reply came in pieces.')
  }))
  check('the words of a reply being written come in faint, then are fully drawn', await until(async () => page.evaluate(() =>
    window.__replyFaded && [0, 1, 2, 3, 4].every((i) => !CSS.highlights.get(`reply-fade-${i}`)?.size))))
  await page.emulateMedia({ reducedMotion: null })
  writeFileSync(finishHello, '')
  // Read one render. Between two calls the streaming text can disappear before
  // the conversation file supplies the saved turn.
  check('then from the conversation file, once', await until(() => page.evaluate(() =>
    !document.querySelector('.chat-streaming') &&
    document.querySelector('.chat-list')?.innerText.includes('This reply came in pieces.') &&
    [...document.querySelectorAll('.chat-user')].some((row) => row.innerText.includes('hello')))))
  check('the message shows as the user’s', (await page.locator('.chat-user', { hasText: 'hello' }).count()) === 1)
  await page.waitForTimeout(500)
  const text = await page.locator('.chat-list').innerText()
  check('the reply is not shown twice', text.split('This reply came in pieces.').length === 2, text.slice(-300))
  // The next message it predicts shows faintly in the empty box, and Tab (or →) takes it into the box without sending.
  check('it was asked to predict the next message', first.includes('--prompt-suggestions'), JSON.stringify(first))
  check('the predicted next message shows faintly in the empty box', await until(async () => (await box.getAttribute('placeholder')) === 'Now say it in one line' && (await box.inputValue()) === ''), String(await box.getAttribute('placeholder')))
  await box.focus()
  await box.press('Tab')
  check('Tab takes it into the box, and nothing is sent', await until(async () => (await box.inputValue()) === 'Now say it in one line') && (await page.locator('.chat-user', { hasText: 'Now say it' }).count()) === 0)
  await box.fill('')
  check('once taken it is not offered again', (await box.getAttribute('placeholder')) !== 'Now say it in one line')
  // Up in the empty box brings back the previous prompt, as it does for every agent; a draft or
  // an input method in the middle of composing is left alone.
  await box.press('ArrowUp')
  check('Up recalls the previous prompt into an empty box', (await box.inputValue()) === 'hello', await box.inputValue())
  await box.fill('draft in progress')
  await box.press('ArrowUp')
  check('Up leaves a draft already in the box alone', (await box.inputValue()) === 'draft in progress')
  await box.fill('')
  await box.dispatchEvent('keydown', { key: 'ArrowUp', isComposing: true })
  check('Up does not recall a prompt while an input method is composing', (await box.inputValue()) === '')
  // An input method that is on but composing nothing can hand Up over as its own key.
  await box.dispatchEvent('keydown', { key: 'Process', code: 'ArrowUp', keyCode: 229 })
  check('Up recalls it too when an input method that composes nothing hands the key over', await until(async () => (await box.inputValue()) === 'hello'), await box.inputValue())
  await box.fill('')
  // What it thought: asked for, as its version takes it, and shown as one folded row that opens to it.
  check('it was asked to write what it thinks, its version taking it', first.includes('--thinking-display') && first[first.indexOf('--thinking-display') + 1] === 'summarized', JSON.stringify(first))
  check('nothing but its launch was asked of it: its version, once, is not a session', launches().filter((a) => a.includes('--version')).length === 0, JSON.stringify(launches()))
  const thoughtRow = page.locator('.chat-thinking').first()
  const transcriptMenu = page.locator('.tab-menu[aria-label="Tab"]')
  const tabHint = (await page.locator('.pane .tab').first().getAttribute('title')) ?? ''
  check('its tab does not offer the terminal it does not have', tabHint.includes('Double-click to rename') && !tabHint.includes('as its terminal'), tabHint)
  const sessionTab = page.locator('.pane .tab, .pane .pane-title').first()
  await sessionTab.click({ button: 'right' })
  check('Normal is selected and hides the thinking rows', await transcriptMenu.getByRole('menuitemradio', { name: 'Normal', exact: true }).getAttribute('aria-checked') === 'true' && (await thoughtRow.count()) === 0)
  await transcriptMenu.getByRole('menuitemradio', { name: 'Thinking summaries', exact: true }).click()
  check('what it thought shows as a folded row', await until(async () => (await thoughtRow.count()) === 1 && (await thoughtRow.locator('summary').innerText()).includes('Thought') && !(await thoughtRow.evaluate((d) => d.open))), await page.locator('.chat-list').innerText())
  await thoughtRow.locator('summary').click()
  check('which opens to what it thought', await until(async () => (await thoughtRow.innerText()).includes('Weighing how to answer this.')), await thoughtRow.innerText())
  await captureWindow(app, join(shotsDir, 'chat-only-thought.png'))
  await thoughtRow.locator('summary').click()
  await box.press(command('Control+o'))
  const reads = page.locator('.chat-list .chat-tool .tool-name', { hasText: /^Read$/ })
  check('Ctrl+O switches to Verbose and shows each call', await until(async () =>
    (await reads.count()) === 2 && (await page.locator('.chat-list .chat-tool-run').count()) === 0 && (await thoughtRow.count()) === 1))
  await box.press(command('Control+o'))
  check('Ctrl+O cycles back to Normal and groups the calls', await until(async () =>
    (await page.locator('.chat-list .chat-tool-run').count()) === 1 && (await thoughtRow.count()) === 0))
  // With no status line, the stream says how full the context is and how much of the limits is used.
  const contextChip = page.locator('.context-chip')
  check('the ring counts against the size the agent compacts within, not the full window', await until(async () => (await contextChip.innerText()).includes('28%')), await contextChip.innerText().catch(() => 'none'))
  check('and never shows a share of another size first', (await page.evaluate(() => window.e2eRings.join(','))) === '28%', await page.evaluate(() => window.e2eRings.join(',')))
  await contextChip.click()
  const breakdown = page.locator('.options-menu .context-breakdown')
  await breakdown.waitFor()
  const contextRows = await breakdown.locator('.context-row').allTextContents()
  check('the menu shows the count and shares in descending order, with deferred tools counted separately',
    (await contextChip.innerText()).trim() === '28%' && (await breakdown.locator('.context-heading').textContent()).includes('50k/180k (28%)') &&
    (await breakdown.locator('.context-track > div').evaluate((bar) => bar.style.width)) === '28%' &&
    contextRows.join('|') === 'Free space72.2%|Messages25.8%|System prompt1.9%|MCP tools (deferred)18.6k' &&
    (await breakdown.locator('.context-deferred').innerText()).includes('Loaded on demand. Not included in usage.'), contextRows.join('|'))
  const compactAction = page.locator('.options-menu .menu-item', { hasText: 'Compact conversation' })
  check('only compaction is offered, on one line below the breakdown', await compactAction.evaluate((item) =>
    item.previousElementSibling?.tagName === 'HR' && item.parentElement.querySelectorAll('.menu-item').length === 1 &&
    Math.abs(item.querySelector('.mi-label').getBoundingClientRect().top - item.querySelector('.mi-hint').getBoundingClientRect().top) < 3))
  await captureWindow(app, join(shotsDir, 'chat-only-context.png'))
  await page.keyboard.press('Escape')
  const claudeUsage = page.locator('footer.usage-bar .usage-vendor[data-vendor="claude"]')
  check('the usage bar shows the limits', await until(async () => /5h\s*12%/.test(await claudeUsage.innerText()) && /Week\s*38%/.test(await claudeUsage.innerText())), await claudeUsage.innerText().catch(() => 'none'))

  // The / picker offers no command that opens Claude Code's own screen: there is none to answer in.
  await box.click()
  await box.type('/')
  const picker = page.locator('.chat .picker')
  await picker.waitFor({ timeout: 15000 }).catch(() => {})
  const listed = await picker.locator('.picker-label').allInnerTexts().catch(() => [])
  check('/ offers the commands that work in a chat', listed.includes('/compact'), listed.join(' '))
  check('and none that opens its own screen (the chips do those)', !listed.includes('/model') && !listed.includes('/config') && !listed.includes('/permissions'), listed.join(' '))
  // What Claude Code said it takes when it started: its plugins' and MCP servers' skills too.
  await box.type('stand')
  const pluginSkill = picker.locator('[role="option"]', { hasText: '/stand-in:helper' })
  check('/ offers the skills Claude Code said it takes, a plugin’s among them', await until(async () => (await pluginSkill.count()) === 1), (await picker.locator('.picker-label').allInnerTexts().catch(() => [])).join(' '))
  check('with what they do', ((await pluginSkill.innerText().catch(() => '')).includes('Helps with the stand-in work')))
  // A skill written while the chat is open: Claude Code is asked to look for it, once.
  await box.fill('')
  const writtenSkill = join(work, '.claude', 'skills', 'just-written')
  mkdirSync(writtenSkill, { recursive: true })
  writeFileSync(join(writtenSkill, 'SKILL.md'), '---\nname: just-written\ndescription: As it is on disk\n---\nDo it.\n')
  const looked = () => readFileSync(join(userData, 'controls.log'), 'utf8').split('reload_skills').length - 1
  for (const opening of ['first', 'second']) {
    await box.fill('/just')
    check(`a skill just written is offered, as Claude Code takes it (${opening} opening)`, await until(async () =>
      (await picker.locator('[role="option"]', { hasText: '/just-written' }).allInnerTexts()).some((text) => text.includes('As Claude Code read it'))), (await picker.innerText().catch(() => '')))
    await box.fill('')
  }
  check('and Claude Code was asked to look for it once', looked() === 1, String(looked()))
  rmSync(writtenSkill, { recursive: true })
  await box.fill('/')
  // A resting pointer under the list does not take the choice from the keys; a moving one does.
  const options = picker.locator('[role="option"]')
  if ((await options.count()) > 2) {
    const third = await options.nth(2).boundingBox()
    await page.mouse.move(third.x + 4, third.y + third.height / 2)
    await page.mouse.move(third.x + 12, third.y + third.height / 2 + 2)
    check('a pointer that moves over an entry chooses it', await until(async () => (await options.nth(2).getAttribute('aria-selected')) === 'true'))
    await box.press('ArrowUp')
    await box.press('ArrowUp')
    await options.nth(2).dispatchEvent('mouseenter')
    await options.nth(2).dispatchEvent('mousemove', { movementX: 0, movementY: 0 })
    check('a pointer that did not move leaves the choice alone', (await options.nth(2).getAttribute('aria-selected')) === 'false')
  }
  // Emptied, the box closes the picker (Esc would also stop the agent).
  await box.fill('')

  // A new model or permission mode goes to it as it runs: it is not started again.
  const controls = () => (existsSync(join(userData, 'controls.log')) ? readFileSync(join(userData, 'controls.log'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : [])
  const started = launches().length
  await page.locator('.pane .model-chip').click()
  const modelMenu = page.locator('.options-menu').first()
  await modelMenu.locator('.mi-label', { hasText: /^Sonnet/ }).first().click()
  check('a model picked from its chip goes to it as it runs', await until(() => controls().some((c) => c.subtype === 'set_model' && c.model === 'sonnet')), JSON.stringify(controls()))
  await page.locator('.pane .permission-chip').click()
  await page.locator('.options-menu').getByRole('menuitemradio', { name: /Accept edits/ }).click()
  check('so does a permission mode', await until(() => controls().some((c) => c.subtype === 'set_permission_mode' && c.mode === 'acceptEdits')), JSON.stringify(controls()))
  check('it is not started again', launches().length === started, JSON.stringify(launches()))
  check('the chips show the new options', await until(async () => (await page.locator('.pane .permission-chip').innerText()) === 'Accept edits' && /Sonnet/.test(await page.locator('.pane .model-chip').innerText())),
    `${await page.locator('.pane .permission-chip').innerText()} / ${await page.locator('.pane .model-chip').innerText()}`)

  // A folder is added to it as it runs: named with those it was started with, and said in the chat.
  const added = join(userData, 'another folder')
  await app.evaluate(({ dialog }, folder) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] })
  }, added)
  await page.locator('.pane .plus-button').click()
  await page.getByRole('menuitem', { name: 'Add working folder…' }).click()
  await page.locator('.pane .folder-trust').getByRole('button', { name: 'Trust and add' }).click()
  const folders = () => controls().find((c) => c.subtype === 'apply_flag_settings')?.settings.permissions.additionalDirectories
  check('a folder picked from ＋ is added as it runs, keeping those it had',
    await until(() => JSON.stringify(folders()) === JSON.stringify([join(userData, 'from-the-start'), added])), JSON.stringify(controls()))
  check('the chat says which folder was added', await until(async () => (await page.locator('.pane .chat-notice', { hasText: added }).count()) === 1))
  check('nothing is written in the message box, and it is not started again', (await box.inputValue()) === '' && launches().length === started)

  // A settings file with a mistake in it is left out as a whole: a line says so until it is mended.
  const brokenSettings = join(userData, 'elsewhere', '.claude', 'settings.json')
  mkdirSync(join(brokenSettings, '..'), { recursive: true })
  const settingsErrors = (errors) => {
    writeFileSync(join(userData, 'settings-errors.json'), JSON.stringify(errors))
    writeFileSync(brokenSettings, JSON.stringify({ errors: errors.length }) + ' '.repeat(errors.length))
  }
  const settingsAsks = () => readFileSync(join(userData, 'settings-asks.log'), 'utf8').length
  const settingsNote = page.locator('.pane .claude-settings-note')
  check('nothing is said of settings files that are right', (await settingsNote.count()) === 0)
  const mistake = { file: brokenSettings, path: 'hooks.PreToolUse', message: 'Must be an array of matchers \u2014 nothing it sits in is applied' }
  settingsErrors([mistake, { ...mistake, message: 'Expected array, but received string' }])
  await box.fill('After the settings changed')
  await box.press('Enter')
  check('a settings file Claude Code leaves out is named once, with what is wrong', await until(async () =>
    (await settingsNote.allInnerTexts()).filter((text) => /The settings in .*elsewhere\/\.claude\/settings\.json .* have no effect/.test(text) && /hooks\.PreToolUse: Must be an array of matchers\s*×/.test(text)).length === 1 && (await settingsNote.count()) === 1), JSON.stringify(await settingsNote.allInnerTexts()))
  await page.waitForTimeout(1000)
  const askedSoFar = settingsAsks()
  await page.waitForTimeout(4000)
  check('while the file stays as it is, its settings are not asked for again', settingsAsks() === askedSoFar)
  settingsErrors([])
  check('once mended, the line goes with nothing sent', await until(async () => (await settingsNote.count()) === 0, 15_000))
  settingsErrors([mistake])
  await box.fill('After the settings broke again')
  await box.press('Enter')
  check('broken again, it is said again', await until(async () => (await settingsNote.count()) === 1))
  await settingsNote.getByRole('button', { name: 'Close' }).click()
  check('closed, the line goes', await until(async () => (await settingsNote.count()) === 0))
  settingsErrors([])

  // An alias the running Claude Code reads as an older model (it answers claude-opus-5-4 for opus, which
  // the list says is Opus 5.5): the chat is started again so the installed one reads it, once idle.
  await page.locator('.pane .model-chip').click()
  await page.locator('.options-menu').first().locator('.mi-label', { hasText: /^Opus 5\.5$/ }).first().click()
  check('an alias answered as another model starts the chat again', await until(() => launches().length > started, 15_000), JSON.stringify(launches().length - started))
  // What the older one answered is not what was chosen: the alias stays, for this start and the next ones.
  await page.waitForTimeout(1500)
  const savedModel = () => JSON.parse(readFileSync(join(userData, 'state.json'), 'utf8')).sessions.find((s) => s.id === 's_chat')?.launch?.model
  check('and the alias stays chosen, on its chip and in what is saved', savedModel() === 'opus' && /Opus 5\.5/.test(await page.locator('.pane .model-chip').innerText()),
    `${savedModel()} / ${await page.locator('.pane .model-chip').innerText()}`)
  await page.locator('.pane .model-chip').click()
  await page.locator('.options-menu').first().locator('.mi-label', { hasText: /^Sonnet 5\.5$/ }).first().click()
  const startedAgain = launches().length
  await page.waitForTimeout(1500)
  check('an alias answered as the model the list names does not', launches().length === startedAgain)

  // A reply from another model than the one asked for (Claude Code moves a request its safety checks
  // hold back): the chip names the model that answered, and the next reply from the first one names it again.
  await box.fill('switch model please')
  await box.press('Enter')
  check('the chip names the model that answered when it was another', await until(async () => /claude-fallback-model/.test(await page.locator('.pane .model-chip').innerText())), await page.locator('.pane .model-chip').innerText())
  await box.fill('and back')
  await box.press('Enter')
  check('and the one that answers next, when it is back to the first', await until(async () => /claude-stand-in/.test(await page.locator('.pane .model-chip').innerText())), await page.locator('.pane .model-chip').innerText())

  // Its tab's menu: no terminal view to switch to, a way to continue in one instead.
  await page.locator('.pane .tab, .pane .pane-title').first().click({ button: 'right' })
  const menu = page.locator('.tab-menu')
  await menu.waitFor({ timeout: 5000 })
  check('its tab offers Continue in terminal, not Show as', (await menu.getByText('Continue in terminal').count()) === 1 && (await menu.getByText('Show as').count()) === 0, await menu.innerText())
  await page.keyboard.press('Escape')

  await box.fill('ask')
  await box.press('Enter')
  const card = page.locator('.question-card')
  check('a question asked in the stream shows as a card', await until(async () => (await card.count()) === 1))
  check('a parent question has no subagent line', await card.locator('.prompt-source').count() === 0)
  check('with no terminal to show', (await card.getByText('Show terminal').count()) === 0)
  check('its choices are numbered, with nothing to press after picking one', (await card.locator('.question-badge').allInnerTexts()).join(',') === '1,2' && (await card.getByRole('button', { name: 'Submit' }).count()) === 0)
  // Picked again at once (before the card goes on), a pick is taken back.
  await card.getByRole('button', { name: /Red/ }).evaluate((b) => {
    b.click()
    b.click()
  })
  await page.waitForTimeout(600)
  check('a pick picked again at once is taken back, nothing sent', (await card.count()) === 1 && (await card.locator('.question-option.on').count()) === 0)
  // Number keys pick an option, but never take a key meant for typing.
  const message = page.getByRole('textbox', { name: 'Message Claude' })
  const chosen = () => card.locator('.question-option.on').count()
  const blur = () => page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur())
  await message.click()
  await page.keyboard.press('2')
  await page.waitForTimeout(500)
  check('a number typed in the message box types it and picks nothing', (await message.inputValue()) === '2' && (await chosen()) === 0 && (await card.count()) === 1)
  await blur()
  await page.keyboard.press('2')
  await page.waitForTimeout(500)
  check('with a draft in the message box a number picks nothing, keyboard elsewhere', (await chosen()) === 0 && (await card.count()) === 1 && (await message.inputValue()) === '2')
  await message.fill('')
  await blur()
  await page.evaluate(() => document.dispatchEvent(new KeyboardEvent('keydown', { key: '2', isComposing: true, keyCode: 229, bubbles: true, cancelable: true })))
  await page.waitForTimeout(500)
  check('a key of an input method that is composing picks nothing', (await chosen()) === 0 && (await card.count()) === 1)
  await page.keyboard.press('Control+2')
  await page.keyboard.press('3')
  await page.waitForTimeout(500)
  check('a number with Ctrl, or one with no such option, picks nothing', (await chosen()) === 0 && (await card.count()) === 1)
  // A card out of sight (its pane behind a maximized one) takes no number and does not count as a card.
  const hide = (on) => page.evaluate((hidden) => {
    const chat = document.querySelector('.question-card')?.closest('.chat')
    if (chat) chat.style.display = hidden ? 'none' : ''
  }, on)
  await hide(true)
  await page.keyboard.press('2')
  await page.waitForTimeout(600)
  await hide(false)
  check('a question out of sight picks nothing', (await chosen()) === 0 && (await card.count()) === 1)
  await page.evaluate(() => {
    const decoy = document.createElement('div')
    decoy.className = 'question-card'
    decoy.id = 'decoy-card'
    decoy.style.display = 'none'
    document.body.append(decoy)
  })
  await page.keyboard.press('2')
  check('and one out of sight does not stop the shown one from taking it', await until(async () => (await page.locator('.chat-list').innerText()).includes('You chose Blue.')))
  await page.evaluate(() => document.getElementById('decoy-card')?.remove())
  check('the number of an option picks it, as a click does', await until(async () => (await page.locator('.chat-list').innerText()).includes('You chose Blue.')))
  check('picking one answers: it goes back to the stream', await until(async () => (await page.locator('.chat-list').innerText()).includes('You chose Blue.')))
  // The turn ends before the next message (the stand-in does not queue messages as Claude Code does).
  const turnEnded = () => until(async () => (await page.locator('.chat-streaming').count()) === 0 && (await page.locator('.composer .stop').count()) === 0)
  await turnEnded()

  const tasks = page.locator('.chat-tasks')
  check('with no work running, nothing of background work shows', (await tasks.count()) === 0)
  await box.fill('background work')
  await box.press('Enter')
  const taskToggle = tasks.getByRole('button', { name: 'Background tasks (2 running)', exact: true })
  await taskToggle.click()
  check('the parent can finish while two tasks remain active', await until(async () => (await page.locator('.chat-list').innerText()).includes('The parent is done.') && (await taskToggle.count()) === 1))
  const shell = tasks.locator('.chat-task', { hasText: 'Check build' })
  const child = tasks.locator('.chat-task', { hasText: 'Review notes' })
  const taskOutput = (id) => page.evaluate((taskId) => window.oyakata.streamTaskOutput('s_chat', taskId), id)
  check('only the tasks running are listed: one that failed is not', (await tasks.locator('.chat-task').count()) === 2 && (await tasks.locator('.chat-task', { hasText: 'Other shell' }).count()) === 0)
  // A small chip over the left of the composer's column, with no line across the pane.
  // Read together: the list may get its scroll bar between two readings, which moves both.
  const { column, bar } = await tasks.evaluate((el) => {
    const place = (of) => {
      const { x, y, width, height } = of.getBoundingClientRect()
      return { x, y, width, height }
    }
    return { column: place(el.closest('.chat').querySelector('.composer-box')), bar: place(el) }
  })
  check('the chip lines up with the composer’s column, with no line above it', Math.abs(bar.x - column.x) <= 1 && Math.abs(bar.width - column.width) <= 1 &&
    await tasks.evaluate((el) => getComputedStyle(el).borderTopStyle === 'none'), JSON.stringify({ bar, column }))
  await shell.getByRole('button', { name: /Check build.*Shell command/ }).click()
  check('the running shell output is displayed', await until(async () => (await shell.locator('pre').innerText()).includes('Shell output, still running')))
  const stopTask = shell.getByRole('button', { name: 'Stop task Check build' })
  await stopTask.click()
  check('a failed stop leaves the task running and allows retry', await until(async () => (await shell.getByRole('alert').count()) === 1 && await stopTask.isEnabled()))
  await stopTask.click()
  check('only the selected task stops, by its Claude task ID, and leaves the list', await until(async () => {
    const stoppedIds = controls().filter((c) => c.subtype === 'stop_task').map((c) => c.task_id)
    return (await shell.count()) === 0 && (await child.count()) === 1 && stoppedIds.join(',') === 'shell-proof,shell-proof' &&
      (await tasks.getByRole('button', { name: 'Background tasks (1 running)', exact: true }).count()) === 1
  }))
  check('stopping the task preserves its output', ((await taskOutput('shell-proof')) ?? '').includes('Shell output, still running'))
  check('a path outside the owning task directory is excluded', (await taskOutput('outside-proof')) === null)
  await child.getByRole('button', { name: /Review notes.*Subagent/ }).click()
  check('the subagent output appears only in its task', await until(async () => (await child.locator('pre').innerText()).includes('Subagent found a result') && !(await page.locator('.chat-list').innerText()).includes('Subagent found a result')))
  const shotTasks = (name) => captureWindow(app, join(shotsDir, name))
  await shotTasks('chat-background-tasks.png')
  await box.fill('finish review')
  await box.press('Enter')
  check('the parent accepts another message, and once the other task completes nothing of background work shows', await until(async () => (await tasks.count()) === 0 && (await page.locator('.chat-list').innerText()).includes('The parent also received this message.')))
  await turnEnded()

  await box.fill('fill finished tasks')
  await box.press('Enter')
  const listedTasks = () => page.evaluate(() => window.oyakata.streamTasks('s_chat'))
  check('a task started first and completed last retains its result at the limit', await until(async () => {
    const list = await listedTasks()
    return list.find((task) => task.id === 'long-completed')?.output === 'The long review is done' &&
      list.filter((task) => task.status !== 'running').length === 30 && !list.some((task) => task.id === 'short-0')
  }))
  // Left open when the last work ended, the list starts closed again with the next.
  const oneRunning = tasks.getByRole('button', { name: 'Background tasks (1 running)', exact: true })
  check('work starting again shows the chip closed, and only what runs', await until(async () => (await oneRunning.getAttribute('aria-expanded')) === 'false') && (await tasks.locator('.chat-task').count()) === 0)
  await shotTasks('chat-background-tasks-closed.png')
  await oneRunning.click()
  check('opened, it lists the one task running, none of the finished ones kept',(await tasks.locator('.chat-task').allInnerTexts()).map((text) => text.split('\n')[0]).join(',') === 'Long check', (await tasks.locator('.chat-task').allInnerTexts()).join(' | '))
  await tasks.getByRole('button', { name: 'Stop task Long check', exact: true }).click()
  check('a newly stopped task is retained and evicts the earliest completed row', await until(async () => {
    const list = await listedTasks()
    return list.find((task) => task.id === 'long-stopped')?.status === 'stopped' &&
      list.length === 30 && !list.some((task) => task.id === 'short-1')
  }))
  check('and with nothing running, the chip goes', await until(async () => (await tasks.count()) === 0))
  await turnEnded()

  // A command the turn waits for can be moved to the background from its row, as Ctrl+B does in the terminal.
  check('the chat asks Claude Code to leave tasks moved to the background running when it is stopped',
    controls().some((c) => c.subtype === 'initialize' && c.perTaskStopAffordance === true), JSON.stringify(controls().filter((c) => c.subtype === 'initialize')))
  await box.fill('long build')
  await box.press('Enter')
  const buildRow = page.locator('.chat-tool', { hasText: 'Long build' }).first()
  const toBackground = buildRow.getByRole('button', { name: 'Run in background', exact: true })
  check('the command the turn waits for shows as running', await until(async () => (await buildRow.count()) === 1 && (await buildRow.getAttribute('class')).includes('running')))
  const rowPlace = () => buildRow.evaluate((el) => {
    const row = el.querySelector('summary').getBoundingClientRect()
    const name = el.querySelector('summary').firstElementChild.getBoundingClientRect()
    return { top: Math.round(row.top), height: Math.round(row.height), nameLeft: Math.round(name.left), nameTop: Math.round(name.top) }
  })
  const placeBefore = await rowPlace()
  check('a command that has just started shows no button yet', (await toBackground.count()) === 0)
  check('after a moment it shows one, at the end of its row', await until(async () => (await toBackground.count()) === 1))
  const placeAfter = await rowPlace()
  check('and nothing on the row or above it moves as it shows', JSON.stringify(placeBefore) === JSON.stringify(placeAfter), JSON.stringify({ placeBefore, placeAfter }))
  // In a narrow pane, a long command is cut short before the button, which covers none of its words.
  const paneStyle = await buildRow.evaluate((el) => {
    const pane = el.closest('.pane')
    const was = pane.style.cssText
    pane.style.cssText += ';width:380px;max-width:380px;flex:0 0 380px'
    return was
  })
  const clear = () => buildRow.evaluate((el) => {
    const words = el.querySelector('summary .tool-summary').getBoundingClientRect()
    const button = el.querySelector('summary .tool-background').getBoundingClientRect()
    return words.right <= button.left + 0.5 && button.right <= el.querySelector('summary').getBoundingClientRect().right + 0.5
  })
  check('in a pane 380 wide, the button covers none of a long command', await until(async () => (await buildRow.evaluate((el) => Math.round(el.closest('.pane').getBoundingClientRect().width))) === 380 && await clear()),
    String(await buildRow.evaluate((el) => el.closest('.pane').getBoundingClientRect().width)))
  for (const scheme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme: scheme })
    await until(async () => (await page.evaluate(() => document.documentElement.dataset.theme)) === scheme)
    await captureWindow(app, join(shotsDir, 'chat-run-in-background-' + scheme + '.png'))
  }
  await page.emulateMedia({ colorScheme: null })
  await buildRow.evaluate((el, was) => { el.closest('.pane').style.cssText = was }, paneStyle)
  // Opened while it runs, the row shows what the command has written so far, and more as it comes.
  const live = buildRow.locator('.tool-live .tool-result')
  check('closed, the row shows nothing of what the command writes', (await live.count()) === 0)
  // Read a little way up the chat: what comes in the opened row moves nothing in view.
  const chatList = page.locator('.chat-list')
  const readingUp = () => chatList.evaluate((el) => ({
    top: el.scrollTop,
    row: Math.round([...el.querySelectorAll('.chat-tool')].find((r) => r.textContent.includes('Long build'))?.getBoundingClientRect().top ?? NaN),
    room: el.scrollHeight - el.clientHeight,
  }))
  await chatList.evaluate((el) => { el.scrollTop = Math.max(0, el.scrollHeight - el.clientHeight - 80) })
  const upBefore = await readingUp()
  // Clicked in the page, so that only the app could move the view.
  await buildRow.locator('summary .tool-name').evaluate((el) => el.click())
  check('opened while it runs, it shows what the command has written so far', await until(async () => /Compiling package \d+ of 80/.test(await live.innerText().catch(() => ''))))
  const sawFirst = await live.innerText()
  check('and more as it comes, with its end in view', await until(async () => (await live.innerText()).length > sawFirst.length &&
    await live.evaluate((el) => el.scrollHeight > el.clientHeight && el.scrollHeight - el.scrollTop - el.clientHeight < 4), 20_000), String(sawFirst.length))
  const upAfter = await readingUp()
  check('read a way up the chat, the view does not move as the output comes', upBefore.room >= 80 &&
    Math.abs(upAfter.row - upBefore.row) <= 2, JSON.stringify([upBefore, upAfter]))
  check('only what this conversation\'s command wrote', !(await live.innerText()).includes('another conversation'))
  // Scrolled up in it to read, it stays there as more comes.
  await live.evaluate((el) => { el.scrollTop = 0 })
  const sawUp = await live.innerText()
  await until(async () => (await live.innerText()).length > sawUp.length, 10_000)
  check('scrolled up in it to read, it stays there as more comes', await live.evaluate((el) => el.scrollTop) === 0)
  await live.evaluate((el) => { el.scrollTop = el.scrollHeight })
  // Opened while reading the end of the chat, the whole of it shows, above the message box.
  await buildRow.locator('summary .tool-name').evaluate((el) => el.click())
  await until(async () => (await live.count()) === 0)
  await chatList.evaluate((el) => { el.scrollTop = el.scrollHeight })
  // As a person would: once the chat takes it to be at its end, its button to go there gone.
  await until(async () => (await page.locator('.chat-latest-dock').count()) === 0)
  await buildRow.locator('summary .tool-name').evaluate((el) => el.click())
  const wholeAboveBox = () => live.evaluate((el) => {
    const box = el.getBoundingClientRect()
    const composer = document.querySelector('.composer').getBoundingClientRect()
    const list = el.closest('.chat-list').getBoundingClientRect()
    return { bottom: Math.round(box.bottom), composer: Math.round(composer.top), list: Math.round(list.bottom), full: el.clientHeight >= 200 }
  })
  check('opened at the end of the chat, its end shows above the message box', await until(async () => {
    const at = await wholeAboveBox()
    return at.full && at.bottom <= at.composer && at.bottom <= at.list
  }, 10_000), JSON.stringify(await wholeAboveBox().catch(() => null)))
  for (const scheme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme: scheme })
    await until(async () => (await page.evaluate(() => document.documentElement.dataset.theme)) === scheme)
    await captureWindow(app, join(shotsDir, 'chat-live-output-' + scheme + '.png'))
  }
  await page.emulateMedia({ colorScheme: null })
  const widePane = await buildRow.evaluate((el) => {
    const pane = el.closest('.pane')
    const was = pane.style.cssText
    pane.style.cssText += ';width:380px;max-width:380px;flex:0 0 380px'
    return was
  })
  check('in a pane 380 wide, the output stays within the row', await until(async () => await live.evaluate((el) => {
    const row = el.closest('.chat-tool').getBoundingClientRect()
    const box = el.getBoundingClientRect()
    return Math.round(el.closest('.pane').getBoundingClientRect().width) === 380 && box.right <= row.right + 0.5
  })))
  await captureWindow(app, join(shotsDir, 'chat-live-output-narrow.png'))
  await buildRow.evaluate((el, was) => { el.closest('.pane').style.cssText = was }, widePane)
  await buildRow.locator('summary .tool-name').click()
  check('closed again, what it wrote goes from the row', await until(async () => (await live.count()) === 0))
  await toBackground.click()
  check('pressed, it asks Claude Code to move the very call that runs', await until(() => controls().some((c) => c.subtype === 'background_tasks' && c.tool_use_id === 'toolu_build')))
  const refused = buildRow.getByRole('alert')
  check('refused, it says so, and the button stays to be pressed again', await until(async () => (await refused.count()) === 1 && await toBackground.isEnabled()))
  await toBackground.click()
  check('pressed again, it asks again, and what was said goes', await until(async () => controls().filter((c) => c.subtype === 'background_tasks').length === 2 && (await refused.count()) === 0))
  const movedChip = tasks.getByRole('button', { name: 'Background tasks (1 running)', exact: true })
  check('the command is listed under the background tasks, and its button goes', await until(async () => (await movedChip.count()) === 1 && (await toBackground.count()) === 0))
  check('the turn goes on meanwhile', (await page.locator('.composer .stop').count()) === 1)
  await page.locator('.composer .stop').click()
  await turnEnded()
  check('stopping the turn leaves the command running in the background, where it can be stopped', await until(async () => (await movedChip.count()) === 1))
  if ((await movedChip.getAttribute('aria-expanded')) !== 'true') await movedChip.click()
  await tasks.getByRole('button', { name: 'Stop task Long build', exact: true }).click()
  check('and stopped there, it goes', await until(async () => (await tasks.count()) === 0))

  // A figure the agent showed is drawn in the chat, in a frame that runs nothing; messages after it still show.
  // The same call with nothing to draw: a plain row, and the next message still goes.
  await box.fill('show no figure')
  await box.press('Enter')
  await until(async () => (await page.locator('.chat-user-text', { hasText: 'show no figure' }).count()) === 1)
  await turnEnded()
  await box.fill('after no figure')
  await box.press('Enter')
  check('a message sent after a call with nothing to draw still shows', await until(async () => (await page.evaluate(() => [...document.querySelectorAll('.chat-user-text')].at(-1)?.textContent)) === 'after no figure'), await page.evaluate(() => [...document.querySelectorAll('.chat-user-text')].slice(-3).map((el) => el.textContent).join(' | ')))
  await turnEnded()
  await box.fill('show a figure')
  await box.press('Enter')
  const visual = page.locator('.chat-visual')
  check('a figure the agent showed is drawn in the chat, with its title', await until(async () => (await visual.count()) === 1 && (await visual.locator('figcaption span').innerText()) === 'Sizes'), String(await visual.count()))
  const visualFrame = visual.locator('iframe')
  check('in a frame with no script and no way out', (await visualFrame.getAttribute('sandbox')) === 'allow-same-origin')
  check('showing its table', await until(async () => (await visualFrame.evaluate((f) => f.contentDocument?.body.innerText ?? '')).includes('roadmap.md')))
  check('with its script not run', (await visualFrame.evaluate((f) => f.contentDocument?.title ?? '')) !== 'ran')
  const visualHeight = (await visualFrame.boundingBox())?.height ?? 0
  check('and the frame as tall as the table, not the default', visualHeight >= 40 && visualHeight < 110, String(visualHeight))
  // Opened in a tab: the figure's page is kept in the app's data and shown in the preview tab, named for its title.
  const openFigure = visual.getByRole('button', { name: 'Open in a new tab' })
  check('the figure keeps its height in a long chat, not squeezed to its border', ((await visual.boundingBox())?.height ?? 0) >= visualHeight, String((await visual.boundingBox())?.height))
  await openFigure.click()
  check('a figure opens in a preview tab named for it', await until(async () => (await page.locator('.tab.file-tab', { hasText: 'Preview of Sizes-' }).count()) === 1 && (await page.locator('.html-preview-page webview').count()) === 1), (await page.locator('.tab').allInnerTexts()).join(' | '))
  const figureFiles = existsSync(join(userData, 'figures')) ? readdirSync(join(userData, 'figures')) : []
  check('its page is a file in the app data', figureFiles.length === 1 && /^Sizes-[0-9a-f]{12}\.html$/.test(figureFiles[0]), figureFiles.join(','))
  await visual.getByRole('button', { name: 'Open in a new tab' }).click()
  check('asking again shows the same tab, not another', await until(async () => (await page.locator('.tab.file-tab', { hasText: 'Preview of Sizes-' }).count()) === 1))
  // When a pane is left over: each pane with its tabs and what it shows, to tell an empty pane from a tab come back.
  const panesSaid = () => page.evaluate(() => JSON.stringify([...document.querySelectorAll('.pane')].map((pane) => ({
    tabs: [...pane.querySelectorAll('.tab')].map((tab) => tab.textContent.trim()),
    shows: [...pane.children].map((el) => el.className).join(' '),
    hidden: pane.closest('[hidden], .away') !== null,
  }))))
  // Closing its tab closes the pane it was in, leaving the chat alone as the rest of the run expects.
  await page.locator('.tab.file-tab', { hasText: 'Preview of Sizes-' }).click({ button: 'middle' })
  check('closing the preview tab leaves the chat alone', await until(async () => (await page.locator('.tab.file-tab').count()) === 0 && (await page.locator('.pane').count()) === 1), await panesSaid())
  // Asked for once more and closed before its page is written, it stays closed. Asked for after that, it opens.
  const figureTab = page.locator('.tab.file-tab', { hasText: 'Preview of Sizes-' })
  await openFigure.click()
  check('asked for after it was closed, the figure opens again', await until(async () => (await figureTab.count()) === 1))
  await app.evaluate(({ ipcMain }) => {
    const save = ipcMain._invokeHandlers.get('html-preview:save-figure')
    ipcMain.removeHandler('html-preview:save-figure')
    ipcMain.handle('html-preview:save-figure', async (...args) => {
      globalThis.figureAsked = true
      await new Promise((go) => { globalThis.writeFigure = go })
      const path = await save(...args)
      globalThis.figureWritten = true
      return path
    })
    globalThis.figureSaveBack = () => { ipcMain.removeHandler('html-preview:save-figure'); ipcMain.handle('html-preview:save-figure', save) }
  })
  await openFigure.click()
  await until(() => app.evaluate(() => globalThis.figureAsked === true))
  await figureTab.click({ button: 'middle' })
  await until(async () => (await figureTab.count()) === 0)
  await app.evaluate(() => globalThis.writeFigure())
  await until(() => app.evaluate(() => globalThis.figureWritten === true))
  await new Promise((r) => setTimeout(r, 500))
  check('closed while its page is being written, its tab does not come back', (await figureTab.count()) === 0 && (await page.locator('.pane').count()) === 1, await panesSaid())
  await app.evaluate(() => globalThis.figureSaveBack())
  await turnEnded()
  // The reply being written must not go away and come back as its turn ends: the chat jumped.
  await page.evaluate(() => {
    const seen = (window.__turnEnd = { reverted: false, shrank: 0, started: false, top: 0 })
    const tick = () => {
      const list = document.querySelector('.chat-list')
      const last = [...(list?.querySelectorAll('.md') ?? [])].at(-1)?.textContent ?? ''
      if (last.startsWith('Got')) seen.started = true
      else if (seen.started) seen.reverted = true
      if (seen.started && list) {
        seen.shrank = Math.max(seen.shrank, seen.top - list.scrollHeight)
        seen.top = Math.max(seen.top, list.scrollHeight)
      }
      seen.frame = requestAnimationFrame(tick)
    }
    tick()
  })
  await box.fill('after the figure')
  await box.press('Enter')
  const afterShown = await until(async () => (await page.evaluate(() => [...document.querySelectorAll('.chat-user-text')].at(-1)?.textContent)) === 'after the figure')
  if (!afterShown) await shotTasks('chat-after-figure.png')
  const afterState = await page.evaluate(() => JSON.stringify({ users: [...document.querySelectorAll('.chat-user-text')].slice(-3).map((el) => el.textContent), composer: (document.querySelector('.composer')?.textContent ?? '').slice(0, 200), streaming: document.querySelectorAll('.chat-streaming').length, stop: document.querySelectorAll('.composer .stop').length, tail: [...(document.querySelector('.chat-list')?.children ?? [])].slice(-5).map((el) => el.className) }))
  check('a message sent after the figure still shows', afterShown, afterState)
  await turnEnded()
  await new Promise((r) => setTimeout(r, 1500))
  const turnEnd = await page.evaluate(() => (cancelAnimationFrame(window.__turnEnd.frame), window.__turnEnd))
  check('the reply does not go and come back as its turn ends', turnEnd.started && !turnEnd.reverted, JSON.stringify(turnEnd))
  check('and the chat does not get shorter', turnEnd.shrank <= 2, JSON.stringify(turnEnd))
  // The chat is longer now: a figure is not squeezed to its border by what is added below it.
  check('the figure keeps its height as the chat grows', ((await visual.boundingBox())?.height ?? 0) >= visualHeight, String((await visual.boundingBox())?.height))
  await turnEnded()

  // Two questions: one at a time, the way between them at the top.
  await box.fill('ask two')
  await box.press('Enter')
  check('of several questions, the first shows, saying where it is', await until(async () => (await card.count()) === 1 && (await card.locator('.question-steps').innerText()).includes('1 of 2')))
  check('the question names its subagent and task', await until(async () => (await card.locator('.prompt-source').allTextContents()).join() === 'Explore · Check theme settings'))
  await card.getByRole('button', { name: /Red/ }).click()
  check('picking an answer goes on to the next', await until(async () => (await card.locator('.question-text').innerText()) === 'Which sizes?'))
  await card.getByRole('button', { name: /Small/ }).click()
  await card.getByRole('button', { name: /Huge/ }).click()
  check('several marked show a check each', (await card.locator('.question-option.on .question-badge').allInnerTexts()).join(',') === '✓,✓')
  await card.screenshot({ path: join(shotsDir, 'chat-only-question.png') })
  // Another workbench looked at meanwhile: the answer being written is as it was left.
  const lookAway = async () => {
    await page.locator('.workbench', { hasText: 'Away' }).first().click()
    await page.locator('.chat').waitFor({ state: 'hidden' })
    await page.locator('.workbench', { hasText: 'Main' }).first().click()
    await page.locator('.chat').waitFor()
  }
  const ownAnswer = card.getByRole('textbox', { name: 'Something else…' })
  await ownAnswer.fill('and one in between')
  await lookAway()
  await card.waitFor()
  check('after a look at another workbench, the question left open is the one shown', (await card.locator('.question-text').innerText()) === 'Which sizes?', await card.locator('.question-text').innerText())
  check('with what was picked and written for it', (await chosen()) === 2 && (await ownAnswer.inputValue().catch(() => 'none')) === 'and one in between', `${await chosen()} / ${await ownAnswer.inputValue().catch(() => 'none')}`)
  await ownAnswer.fill('')
  await card.getByRole('button', { name: 'Previous question' }).click()
  check('the arrows go back, the answer kept', await until(async () => (await card.locator('.question-option.on').innerText()).includes('Red')))
  await card.getByRole('button', { name: 'Next question' }).click()
  await card.getByRole('button', { name: 'Submit' }).click()
  check('Submit on the last sends every answer', await until(async () => (await page.locator('.chat-list').innerText()).includes('You chose Red, Small, Huge.')), (await page.locator('.chat-list').innerText()).slice(-200))
  await turnEnded()

  // The × sets the question aside, as Esc does.
  await box.fill('ask')
  await box.press('Enter')
  await until(async () => (await card.count()) === 1)
  check('the same question asked again starts with no answer', (await chosen()) === 0 && (await ownAnswer.inputValue()) === '')
  await ownAnswer.fill('Not sent')
  await card.getByRole('button', { name: 'Dismiss' }).click()
  check('× sets the question aside', await until(async () => (await page.locator('.chat-list').innerText()).includes('No answer given.')))
  await turnEnded()

  // /compact: said while it compacts, and where it did once done, with how much it held before.
  await contextChip.click()
  await compactAction.click()
  const working = page.locator('.chat-working')
  check('while it compacts, the working line says so', await until(async () => (await working.count()) === 1 && (await working.innerText()).includes('Compacting the session')), (await working.allInnerTexts()).join('|'))
  check('with how long it usually takes', (await working.innerText()).includes('usually 1–2 min'))
  await page.locator('.chat-list').screenshot({ path: join(shotsDir, 'chat-only-compacting.png') })
  writeFileSync(finishCompact, '')
  const compacted = page.locator('.chat-compaction')
  check('once done, one line says where it compacted, from how many tokens', await until(async () => (await compacted.count()) === 1 && (await compacted.innerText()) === 'Session compacted · compacted from 108K tokens'), (await compacted.allInnerTexts()).join('|'))
  check('the context chip shows what the compaction left, before any reply', await until(async () => (await contextChip.innerText()).trim() === '3%'), await contextChip.innerText().catch(() => 'none'))
  await contextChip.click()
  check('the ring follows the fresh count in the open menu', await until(async () =>
    (await breakdown.textContent()).includes('8k/180k (4%)') && (await contextChip.innerText()).trim() === '4%'))
  await page.keyboard.press('Escape')
  check('the summary it goes on from is not shown as the user’s', !(await page.locator('.chat-list').innerText()).includes('continued from a previous conversation'))
  await page.locator('.chat-list').screenshot({ path: join(shotsDir, 'chat-only-compacted.png') })
  await until(async () => (await page.locator('.chat-streaming').count()) === 0 && (await page.locator('.composer .stop').count()) === 0)
  // Loaded again (View → Reload), the page is told nothing new by the chat till its next reply: it
  // asks the app what the chat said of itself, its context among it.
  const ringBefore = (await contextChip.innerText()).trim()
  await page.reload()
  await contextChip.waitFor({ timeout: 30_000 }).catch(() => {})
  check('loaded again, its context ring shows what it showed', /^\d+%$/.test(ringBefore) && await until(async () => (await contextChip.innerText()).trim() === ringBefore), `${ringBefore} then ${await contextChip.innerText().catch(() => 'none')}`)

  // One that begins by itself, in the middle of a turn: said while its hooks say it goes on.
  await box.fill('long work')
  await box.press('Enter')
  check('a compaction that begins by itself is said while it goes on', await until(async () => (await working.innerText()).includes('Compacting the session')), (await working.allInnerTexts()).join('|'))
  writeFileSync(join(claudeConfig, 'compacted-go'), '')
  check('and the turn goes on once it is done', await until(async () => (await page.locator('.chat-list').innerText()).includes('Went on after compacting.')) && !(await page.locator('.chat-list').innerText()).includes('Compacting the session'))
  await until(async () => (await page.locator('.chat-streaming').count()) === 0 && (await page.locator('.composer .stop').count()) === 0)

  // Asking each time, chosen on its chip, before a plan approved in another mode.
  const permissionChip = page.locator('.pane .permission-chip')
  await permissionChip.click()
  await page.locator('.options-menu').getByRole('menuitemradio', { name: /Ask permissions/ }).click()
  await until(() => controls().some((c) => c.subtype === 'set_permission_mode' && c.mode === 'manual'))
  await box.fill('plan')
  await box.press('Enter')
  const plan = page.locator('.plan-card')
  check('a plan asked in the stream shows with its choices', await until(async () => (await plan.getByRole('button', { name: 'Yes, and auto-accept edits' }).count()) === 1))
  check('the plan is shown', (await plan.innerText()).includes('Write hello.txt'))
  check('the plan names its own subagent', await until(async () => (await plan.locator('.prompt-source').allTextContents()).join() === 'Planner'))
  await plan.getByRole('button', { name: 'No, keep planning' }).click()
  const planWords = plan.getByRole('textbox', { name: 'What should change?' })
  await planWords.fill('Name the file first')
  await lookAway()
  await plan.waitFor()
  check('what was being written about a plan stays too', (await planWords.count()) === 1 && (await planWords.inputValue()) === 'Name the file first')
  if (await planWords.count()) await plan.getByRole('button', { name: 'Back' }).click()
  await plan.getByRole('button', { name: 'Yes, and auto-accept edits' }).click()
  check('approving it goes back to the stream, in the mode chosen', await until(async () => (await page.locator('.chat-list').innerText()).includes('Plan approved (acceptEdits).')), (await page.locator('.chat-list').innerText()).slice(-400))
  check('the permission chip follows the mode the approval put it in', await until(async () => (await permissionChip.innerText()) === 'Accept edits'), await permissionChip.innerText())
  const chatSaved = () => JSON.parse(readFileSync(join(userData, 'state.json'), 'utf8')).sessions.find((s) => s.id === 's_chat')
  check('its next start is still no looser than the one chosen', await until(() => chatSaved()?.launch?.permission === 'acceptEdits' && chatSaved()?.chosenPermission === 'manual'), JSON.stringify(chatSaved()))
  // Planning begun from a mode that never asks: the plan's card offers that one, as Claude Code's own prompt does.
  for (const [name, mode] of [[/Bypass permissions/, 'bypassPermissions'], [/Plan mode/, 'plan']]) {
    await permissionChip.click()
    await page.locator('.options-menu').getByRole('menuitemradio', { name }).click()
    await until(() => controls().some((c) => c.subtype === 'set_permission_mode' && c.mode === mode))
  }
  // Other words than the plan before: the same ones again at once are taken for a second press.
  await box.fill('plan the rest')
  await box.press('Enter')
  await plan.waitFor()
  check('a plan made from Bypass permissions offers to go back to it', (await plan.getByRole('button').allInnerTexts()).join('|') === 'Yes, and switch to Bypass permissions (no further prompts)|Yes, and manually approve edits|No, keep planning', (await plan.getByRole('button').allInnerTexts()).join('|'))
  await captureWindow(app, join(shotsDir, 'chat-only-plan-back-to-bypass.png'))
  // The phone shows the same card, and is where this one is answered.
  await until(async () => (await fetch(phoneBase)).status === 200)
  const code = await page.evaluate(async () => (await window.oyakata.mobilePair())?.code)
  const opened = app.waitForEvent('window')
  const phoneId = await app.evaluate(({ BrowserWindow }, url) => {
    const w = new BrowserWindow({ width: 390, height: 844, x: -32000, y: -32000, show: false, skipTaskbar: true, focusable: false, webPreferences: { backgroundThrottling: false } })
    w.once('ready-to-show', () => w.showInactive())
    void w.loadURL(url)
    return w.id
  }, `${phoneBase}/#pair=${code}`)
  const phone = await opened
  await phone.locator('.phone-session .ps-title').getByText(await chatTitle.innerText(), { exact: true }).click()
  const phonePlan = phone.locator('.phone-chat .plan-card')
  await phonePlan.waitFor()
  check('the phone offers the same', (await phonePlan.getByRole('button').allInnerTexts()).join('|') === (await plan.getByRole('button').allInnerTexts()).join('|'), (await phonePlan.getByRole('button').allInnerTexts()).join('|'))
  const phoneShot = await app.evaluate(async ({ BrowserWindow }, id) => {
    const { webContents } = BrowserWindow.fromId(id)
    webContents.invalidate()
    await new Promise((r) => setTimeout(r, 300))
    return (await webContents.capturePage()).toPNG().toString('base64')
  }, phoneId)
  writeFileSync(join(shotsDir, 'chat-only-plan-on-phone.png'), Buffer.from(phoneShot, 'base64'))
  await phonePlan.getByRole('button', { name: 'Yes, and switch to Bypass permissions (no further prompts)' }).click()
  check('and approving it does', await until(async () => (await page.locator('.chat-list').innerText()).includes('Plan approved (bypassPermissions).')) && await until(async () => (await permissionChip.innerText()) === 'Bypass permissions'), await permissionChip.innerText())
  await app.evaluate(({ BrowserWindow }, id) => BrowserWindow.fromId(id)?.destroy(), phoneId)
  // Default chosen: the chip names the mode the agent then says it runs in, and the choice stays Default.
  await permissionChip.click()
  await page.locator('.options-menu').getByRole('menuitemradio', { name: /^Default/ }).click()
  await until(() => controls().some((c) => c.subtype === 'set_permission_mode' && c.mode === 'default'))
  await page.waitForTimeout(1500)
  check('Default picked on the chip shows the mode the agent runs in', (await permissionChip.innerText()) === 'Ask permissions', await permissionChip.innerText())
  check('and leaves the mode to the agent’s settings at its next start', await until(() => chatSaved() && !chatSaved().launch?.permission && !chatSaved().chosenPermission), JSON.stringify(chatSaved()))
  const latestPlan = page.locator('.composer .task-panel').filter({ hasText: 'Latest plan' })
  await latestPlan.waitFor()
  check('the latest plan can be reopened above the prompt after approval', !(await latestPlan.locator('.task-panel-body').isVisible()))
  await latestPlan.locator('summary').click()
  check('the disclosure shows the newest plan as Markdown', (await latestPlan.getByRole('heading', { name: 'The plan' }).isVisible()) &&
    (await latestPlan.locator('.task-panel-body').innerText()).includes('Write hello.txt') &&
    !(await latestPlan.locator('.task-panel-body').innerText()).includes('Older plan'))
  await captureWindow(app, join(shotsDir, 'chat-latest-plan.png'))
  await latestPlan.locator('summary').click()

  await until(async () => (await page.locator('.chat-streaming').count()) === 0 && (await page.locator('.composer .stop').count()) === 0)

  // A card with nothing but its file says it on a line of its own.
  await box.fill('read a file')
  await box.press('Enter')
  const readAsk = page.locator('.composer .approval').filter({ hasText: 'wants to use Read' })
  const alone = readAsk.locator('.approval-detail')
  check('so is the file that is all a card says', await until(async () => (await alone.innerText()).trim() === join('sub', 'read.txt')) && (await alone.getAttribute('title') ?? '').endsWith(join('work', 'sub', 'read.txt')) && (await readAsk.locator('.approval-summary').count()) === 0, await alone.innerText())
  await readAsk.getByRole('button', { name: 'Yes', exact: true }).click()
  await until(async () => (await readAsk.count()) === 0 && (await page.locator('.chat-streaming').count()) === 0 && (await page.locator('.composer .stop').count()) === 0)

  await box.fill('review another edit')
  await box.press('Enter')
  const allow = page.locator('.composer .approval').filter({ hasText: 'wants to use' })
  const explain = allow.getByRole('button', { name: 'Decline with reason' })
  await explain.waitFor()
  const named = allow.locator('.approval-summary')
  check('a file in the folder is named by its path there, with the whole path on hover', await until(async () => (await named.innerText()).trim() === '— ' + join('sub', 'note.txt')) && (await named.getAttribute('title')).endsWith(join('work', 'sub', 'note.txt')), await named.innerText())
  await box.fill('A separate follow-up')
  await box.press(command('Control+Enter'))
  const followUp = page.locator('.chat-sent-card').filter({ hasText: 'A separate follow-up' })
  await followUp.waitFor()
  await explain.click()
  const reason = allow.getByRole('textbox', { name: 'What should change?' })
  await reason.fill('Discard this draft')
  await lookAway()
  await explain.or(reason).first().waitFor()
  check('what was being written as the reason to decline stays too', (await reason.count()) === 1 && (await reason.inputValue()) === 'Discard this draft')
  if (!(await reason.count())) await explain.click()
  await reason.press('Escape')
  await explain.click()
  check('back leaves the approval pending and drops only the reason', (await reason.inputValue()) === '' &&
    await explain.isDisabled() && await followUp.isVisible())
  await reason.fill('Show the diff first.')
  await shotTasks('chat-decline-reason.png')
  await followUp.getByRole('button', { name: 'Cancel queued message' }).click()
  check('taking back a queued message leaves the denial reason alone', (await reason.inputValue()) === 'Show the diff first.')
  await explain.click()
  check('the stream receives the denial reason with the decision', await until(async () =>
    (await page.locator('.chat-list').innerText()).includes('Did not write it: The user declined this in Oyakata and said: Show the diff first. (the hook left it).')))
  await until(async () => (await page.locator('.chat-streaming').count()) === 0 && (await page.locator('.composer .stop').count()) === 0)

  // A subagent in the background asks: the session's turns end, and its question waits.
  const backgroundText = () => page.locator('.chat-list').innerText()
  const statusWord = () => page.locator('.pane .tab.on .tab-status').first().getAttribute('title', { timeout: 2000 }).catch(() => 'not shown')
  await box.fill('background write')
  await box.press('Enter')
  await until(async () => (await backgroundText()).includes('It works in the background.'))
  const later = page.locator('.composer .approval').filter({ hasText: 'later.txt' })
  await page.waitForTimeout(1500)
  check('what a background agent asks stays when the turn ends', (await later.count()) === 1 && !(await backgroundText()).includes('was told'), (await backgroundText()).slice(-300))
  check('the permission still names the background agent', (await later.locator('.prompt-source').allTextContents()).join() === 'general-purpose')
  check('and the session still needs the person', (await statusWord()) === 'Needs you', await statusWord())
  await later.getByRole('button', { name: 'Yes', exact: true }).click()
  check('allowing it then reaches the background agent', await until(async () => (await backgroundText()).includes('The background agent wrote it.')), (await backgroundText()).slice(-300))
  check('and the session is done again', await until(async () => (await statusWord()) !== 'Needs you'), await statusWord())
  await until(async () => (await page.locator('.chat-streaming').count()) === 0 && (await page.locator('.composer .stop').count()) === 0)

  writeFileSync(join(userData, 'hold-write'), '')
  await box.fill('write')
  await box.press('Enter')
  check('a tool asked about in the stream shows as an approval', await until(async () => (await allow.count()) === 1))
  check('with its own suggestion', (await allow.getByRole('button', { name: 'Yes, and auto-accept edits' }).count()) === 1)
  await allow.getByRole('button', { name: 'Yes', exact: true }).click()
  check('allowing it goes back to the stream, and the hook asked at the same time is let go', await until(async () => (await page.locator('.chat-list').innerText()).includes('Wrote it (the hook left it).')), (await page.locator('.chat-list').innerText()).slice(-200))
  await until(async () => (await page.locator('.chat-streaming').count()) === 0 && (await page.locator('.composer .stop').count()) === 0)

  // Going back right after the reply: the edit is not in the conversation yet when the menu opens.
  const justWritten = page.locator('.chat-user').filter({ has: page.locator('.chat-user-text', { hasText: /^write$/ }) })
  await justWritten.hover()
  await justWritten.getByRole('button', { name: 'Rewind to here' }).click()
  const early = justWritten.locator('.chat-rewind-menu')
  await early.waitFor()
  check('a menu opened before the edit is read has no code to put back', (await early.getByRole('menuitem', { name: 'Restore code', exact: true }).count()) === 0, await early.innerText())
  writeFileSync(join(userData, 'write-kept'), '')
  check('and offers it once the edit is read, still open', await until(async () => (await early.getByRole('menuitem', { name: 'Restore code', exact: true }).count()) === 1 && (await early.innerText()).includes('note.txt')), await early.innerText())
  await early.getByRole('menuitem', { name: 'Never mind' }).click()
  rmSync(join(userData, 'hold-write'))

  await box.fill('slow')
  await box.press('Enter')
  check('a long reply shows as it comes', await until(async () => (await page.locator('.chat-streaming').innerText()).includes('Thinking for a long while')))
  await box.fill('update the running reply')
  await box.press(command('Control+Enter'))
  const queuedUpdate = page.locator('.chat-sent-card').filter({ hasText: 'update the running reply' })
  await queuedUpdate.getByRole('button', { name: 'Cancel queued message' }).click()
  check('the default shortcut queues a follow-up and taking it back restores the draft',
    await box.inputValue() === 'update the running reply' && !existsSync(midTurnPrompt))
  await box.press('Enter')
  check('by default Enter gives the draft to Claude Code during the same reply', await until(() => existsSync(midTurnPrompt)))
  // Given to Claude Code but not read yet: not one the app still holds, which shows as queued.
  const handedState = queuedUpdate.locator('.chat-sent-state')
  const handedLabel = () => handedState.innerText().catch(() => 'not shown')
  check('a message given to Claude Code shows as waiting to be read until it reads it',
    await until(async () => (await handedLabel()) === 'Waiting to be read'), await handedLabel())
  check('and says when it is read', (await handedState.getAttribute('title').catch(() => null)) === 'Handed to Claude Code. It reads this when its current step ends.',
    await handedState.getAttribute('title').catch(() => 'no title'))
  await page.locator('.composer .stop').click()
  check('Stop interrupts it, and what it had written goes', await until(async () => (await page.locator('.chat-streaming').count()) === 0))
  check('the interruption shows', await until(async () => (await page.locator('.chat-list').innerText()).includes('Interrupted')))

  // A limit reached: the pane says which and when it resets, and goes on by itself only if asked.
  // The page's clock is moved on from here, for the app's own waits of several seconds.
  await page.clock.install()
  const pageTime = () => page.evaluate(() => Date.now())
  await box.fill('hit limit')
  await box.press('Enter')
  await page.locator('.composer .stop').waitFor()
  await box.fill('After the limit')
  await box.press(command('Control+Enter'))
  const behindLimit = page.locator('.chat-sent-card').filter({ hasText: 'After the limit' })
  const cancelBehindLimit = behindLimit.getByRole('button', { name: 'Cancel queued message' })
  await cancelBehindLimit.waitFor()
  const limitedAt = await pageTime()
  writeFileSync(join(claudeConfig, 'finish-limit'), '')
  const limitBar = page.locator('.usage-limit')
  await turnEnded()
  const resumeQueue = page.locator('.composer-note').getByRole('button', { name: 'Resume', exact: true })
  await resumeQueue.waitFor()
  await captureWindow(app, join(shotsDir, 'chat-queue-limit.png'))
  check('a failed turn leaves the next message queued and cancellable', await cancelBehindLimit.isVisible(),
    (await page.locator('.chat-list').innerText()).slice(-200))
  check('a limit reached shows which one and when it resets', await until(async () => /Claude hit its 5-hour limit\. It resets at /.test(await limitBar.innerText().catch(() => ''))))
  check('it does not go on by itself unless chosen', !(await limitBar.innerText()).includes('The app will continue then.') && (await page.locator('.chat-list').innerText()).split('Continue where you left off.').length === 1)
  await limitBar.getByRole('button', { name: 'Continue when it resets' }).click()
  check('choosing it says so', (await limitBar.innerText()).includes('The app will continue then.'))
  // It resets two or three seconds after it was reached, and the app sends five seconds after that.
  await page.clock.fastForward(Math.max(0, limitedAt + 6_000 - (await pageTime())))
  check('nothing is sent before the reset', (await limitBar.count()) === 1 && !(await page.locator('.chat-list').innerText()).includes('Continue where you left off.'))
  check('the queue waits too', await cancelBehindLimit.isVisible() && !(await page.locator('.chat-list').innerText()).includes('After the limit'))
  // What the stop dropped says so once the agent has been quiet for eight seconds, to be sent again.
  const droppedUpdate = page.locator('.chat-sent-card.lost').filter({ hasText: 'update the running reply' })
  check('a message the stop dropped is not said to be lost while it may still be on its way', (await queuedUpdate.count()) === 1 && (await droppedUpdate.count()) === 0)
  await page.clock.fastForward(5_000)
  check('at the reset the app sends the one message, and the bar goes', await until(async () => (await page.locator('.chat-list').innerText()).includes('Continue where you left off.') && (await limitBar.count()) === 0, 20_000))
  check('only a successful continuation releases the queue, once', await until(async () => {
    const log = await page.locator('.chat-list').innerText()
    return log.includes('Got it: After the limit.') && log.indexOf('After the limit') > log.indexOf('Got it: Continue where you left off.') &&
      log.split('Got it: After the limit.').length === 2 && !await resumeQueue.isVisible()
  }))
  await page.screenshot({ path: join(shotsDir, 'chat-only.png') })
  // The turn just sent may have begun the eight seconds anew.
  await turnEnded()
  await page.clock.fastForward(8_000)
  check('a message the stop dropped says it seems not delivered', await until(async () => (await droppedUpdate.count()) === 1, 20_000))
  await droppedUpdate.getByRole('button', { name: 'Put back in the box' }).click()
  check('and goes back to the box', await until(async () => (await box.inputValue()) === 'update the running reply' && (await droppedUpdate.count()) === 0))
  await box.fill('')

  // Messages sent while it works, then Stop: the agent takes them at once, as one message. Each
  // shows as delivered, none left waiting as queued while it works on them.
  const sentMeanwhile = ['Make the first draft shorter, it runs too long.', 'Or start it again.', 'And keep the title as it was.']
  await box.fill('slow')
  await box.press('Enter')
  await until(async () => (await page.locator('.chat-streaming').innerText()).includes('Thinking for a long while'))
  // The reply comes on the agent's output at once, but its own message only once the app reads the
  // conversation's file again (every 600 ms): until then that message still shows as a card.
  check('the long reply’s own message leaves the queue once the conversation has it',
    await until(async () => (await page.locator('.chat-sent-card').count()) === 0),
    JSON.stringify(await page.locator('.chat-sent-card').allInnerTexts()))
  for (const words of sentMeanwhile) {
    await box.fill(words)
    await box.press('Enter')
    await until(async () => (await page.locator('.chat-sent-card').filter({ hasText: words }).count()) === 1)
  }
  const cardsMeanwhile = await page.locator('.chat-sent-card').allInnerTexts()
  check('messages sent while it works wait as queued',
    cardsMeanwhile.length === sentMeanwhile.length && sentMeanwhile.every((words) => cardsMeanwhile.some((card) => card.includes(words))),
    JSON.stringify(cardsMeanwhile))
  await page.locator('.composer .stop').click()
  check('stopped, it takes them all as one message', await until(async () => (await page.locator('.chat-user').filter({ hasText: sentMeanwhile[1] }).count()) === 1), (await page.locator('.chat-list').innerText()).slice(-300))
  check('and none of them is left waiting while it works on them',
    await until(async () => (await page.locator('.chat-sent-card').count()) === 0 && (await page.locator('.composer .stop').count()) === 1),
    JSON.stringify(await page.locator('.chat-sent-card').allInnerTexts()))
  writeFileSync(finishWaiting, '')
  check('it answers them', await until(async () => (await page.locator('.chat-list').innerText()).includes('Took the waiting messages.')))
  await until(async () => (await page.locator('.chat-streaming').count()) === 0 && (await page.locator('.composer .stop').count()) === 0)

  // The network is lost in the middle of a turn: the chat says it is trying again, and goes on once it is back.
  await box.fill('lose the network')
  await box.press('Enter')
  check('a turn that cannot reach the service says it tries again', await until(async () => (await page.locator('.chat-working').innerText()).includes('Cannot reach the service, trying again (2 of 10)')), await page.locator('.chat-working').innerText().catch(() => 'none'))
  writeFileSync(join(claudeConfig, 'network-back'), '')
  check('and once it is back the reply comes and the note goes', await until(async () => (await page.locator('.chat-list').innerText()).includes('Back online.') && (await page.locator('.chat-working').count()) === 0))

  // A sign-in that no longer works: signed in at a shell beside the chat, then gone on with.
  const signInBar = page.locator('.pane .sign-in-bar')
  await box.fill('old sign-in')
  await box.press('Enter')
  await page.locator('.composer .stop').waitFor()
  await box.fill('Keep until signed in')
  await box.press(command('Control+Enter'))
  const cancelAfterFailure = page.locator('.chat-sent-card').filter({ hasText: 'Keep until signed in' }).getByRole('button', { name: 'Cancel queued message' })
  await cancelAfterFailure.waitFor()
  await page.locator('.workbench', { hasText: 'Away' }).first().click()
  await page.locator('.chat').waitFor({ state: 'hidden' })
  writeFileSync(join(claudeConfig, 'finish-sign-in'), '')
  check('the sign-in failure ends the turn out of sight', await until(() => page.evaluate(async () =>
    new Map(await window.oyakata.agentStatuses()).get('s_chat') === 'waiting')))
  await page.locator('.workbench', { hasText: 'Main' }).first().click()
  await resumeQueue.waitFor()
  await cancelAfterFailure.click()
  check('a queue held off screen can be taken back after returning', await box.inputValue() === 'Keep until signed in' &&
    !await resumeQueue.isVisible() && !(await page.locator('.chat-list').innerText()).includes('Keep until signed in'))
  await box.fill('')
  check('a chat with no terminal says its sign-in failed', await until(async () => (await signInBar.getByRole('button', { name: 'Sign in' }).count()) === 1))
  await signInBar.getByRole('button', { name: 'Sign in' }).click()
  check('pressed, a shell opens beside it', await until(async () => (await page.locator('.pane').count()) === 2))
  check('runs the agent’s own sign-in there, then says signed in', await until(async () => (await signInBar.getByRole('button', { name: 'Continue' }).count()) === 1, 30_000))
  await page.screenshot({ path: join(shotsDir, 'chat-only-sign-in.png') })
  await signInBar.getByRole('button', { name: 'Continue' }).click()
  check('Continue asks it to go on', await until(async () => (await page.locator('.chat-user', { hasText: 'Please continue from where you left off.' }).count()) === 1))
  check('and the bar goes', await until(async () => (await signInBar.count()) === 0))
  await until(async () => (await page.locator('.chat-streaming').count()) === 0 && (await page.locator('.composer .stop').count()) === 0)
  check('and puts away the shell it signed in at, its pane with it', await until(async () => (await page.locator('.pane').count()) === 1),
    String(await page.locator('.pane').count()))
  check('a notice says so, with a way back', (await page.locator('.archive-undo').innerText().catch(() => '')).includes('Archived'))
  await page.screenshot({ path: join(shotsDir, 'chat-only-signed-in.png') })

  // A side question: answered in a panel from a copy that has no tools and is saved nowhere. The
  // conversation itself and its messages stay as they were.
  const sideConversation = first[first.indexOf('--session-id') + 1]
  const sideFile = join(claudeConfig, 'projects', 'e2e-project', sideConversation + '.jsonl')
  const recordsBeforeSide = readFileSync(sideFile, 'utf8')
  const userMessagesBeforeSide = await page.locator('.chat-user').count()
  await box.fill('/btw which file was it?')
  await box.press('Enter')
  const sidePanel = page.locator('section.side-question')
  check('a side question is answered at the right', await until(async () => (await sidePanel.innerText().catch(() => '')).includes('Side answer: which file was it?')), await sidePanel.innerText().catch(() => 'no panel'))
  const sideLaunch = launches().find((a) => a.includes('--no-session-persistence'))
  check('from a copy of the conversation with no tools, saved nowhere', !!sideLaunch && sideLaunch[sideLaunch.indexOf('--resume') + 1] === sideConversation && sideLaunch.includes('--fork-session') && sideLaunch[sideLaunch.indexOf('--tools') + 1] === '', JSON.stringify(sideLaunch))
  check('and the conversation is not changed', readFileSync(sideFile, 'utf8') === recordsBeforeSide && (await page.locator('.chat-user').count()) === userMessagesBeforeSide)
  await page.screenshot({ path: join(shotsDir, 'chat-only-side-question.png') })
  const messageBox = page.getByRole('textbox', { name: 'Message Claude' })
  // A question about a long part of a reply: the part is a line over the box, which is the message box's own kind.
  const sideTyping = sidePanel.locator('textarea')
  const longQuote = Array.from({ length: 12 }, (_, i) => `Line ${i + 1} of the part of the reply that the question is about, long enough to take more than one line of a narrow box.`).join('\n')
  await page.evaluate((quote) => window.dispatchEvent(new CustomEvent('oyakata:side-question', { detail: { sessionId: 's_chat', quote } })), longQuote)
  await until(async () => (await sideTyping.evaluate((el) => el === document.activeElement)))
  await sideTyping.press(process.platform === 'darwin' ? 'Meta+ArrowDown' : 'Control+End')
  await sideTyping.pressSequentially('What does this part mean?')
  await captureWindow(app, join(shotsDir, 'side-chat-quote.png'))
  const quoteRow = sidePanel.locator('.composer-reply')
  check('a part quoted in a side chat is one line over its box', (await quoteRow.innerText().catch(() => '')).includes('Line 1 of') && (await quoteRow.evaluate((el) => el.offsetHeight).catch(() => 99)) < 34, await sidePanel.innerText())
  check('and the box holds only what is typed', (await sideTyping.inputValue()) === 'What does this part mean?', await sideTyping.inputValue())
  const lookOf = (el) => { const s = getComputedStyle(el); return [s.fontFamily, s.fontSize, s.lineHeight, s.resize, el.closest('form, .composer-box').querySelector('.send').innerText].join('|') }
  const looks = [await sideTyping.evaluate(lookOf), await messageBox.evaluate(lookOf)]
  check('which looks as the message box does', looks[0] === looks[1], looks.join(' and '))
  const oneLine = await sideTyping.evaluate((el) => el.offsetHeight)
  await sideTyping.fill(Array.from({ length: 6 }, (_, i) => `typed ${i}`).join('\n'))
  const sixLines = await sideTyping.evaluate((el) => ({ height: el.offsetHeight, hidden: el.scrollHeight - el.clientHeight }))
  check('it grows with what is typed, all of it in view', sixLines.height > oneLine * 4 && sixLines.hidden <= 1, JSON.stringify({ oneLine, ...sixLines }))
  await captureWindow(app, join(shotsDir, 'side-chat-six-lines.png'))
  await quoteRow.getByRole('button', { name: 'Remove quote' }).click()
  check('the quote can be taken out, and what is typed stays', (await quoteRow.count()) === 0 && (await sideTyping.inputValue()).startsWith('typed 0'))
  await page.evaluate((quote) => window.dispatchEvent(new CustomEvent('oyakata:side-question', { detail: { sessionId: 's_chat', quote } })), longQuote)
  await quoteRow.waitFor()
  await sideTyping.fill('What does this part mean?')
  // The Enter that settles a word of an input method does not ask.
  await sideTyping.dispatchEvent('keydown', { key: 'Enter', isComposing: true })
  check('Enter in an input method does not ask', (await sideTyping.inputValue()) === 'What does this part mean?')
  await sideTyping.press('Enter')
  check('asked, the box is empty for the next question', (await until(async () => (await sideTyping.inputValue()) === '')) && (await quoteRow.count()) === 0)
  check('the agent gets the quote before the question', await until(async () => (await sidePanel.innerText()).includes('Side answer: What does this part mean? (lines quoted: 12)')), await sidePanel.innerText())
  check('and what was asked stays over the answer', (await sidePanel.locator('.side-asked').last().innerText()).includes('What does this part mean?') && (await sidePanel.locator('.side-asked-quote').last().innerText()).includes('Line 1 of'), await sidePanel.innerText())
  await captureWindow(app, join(shotsDir, 'side-chat-answer.png'))
  // Another question goes to the same copy; each answer can be copied, or put in the message box.
  const sideBox = sidePanel.getByRole('textbox', { name: 'Ask a side question' })
  await sideBox.fill('and the other one?')
  await sideBox.press('Enter')
  check('the next answer is given under the ones before', (await until(async () => (await sidePanel.innerText().catch(() => '')).includes('Side answer: and the other one?'))) && (await sidePanel.innerText()).includes('Side answer: which file was it?'), await sidePanel.innerText().catch(() => 'no panel'))
  check('by the same copy', launches().filter((a) => a.includes('--no-session-persistence')).length === 1)
  check('each answer can be copied', (await sidePanel.getByRole('button', { name: 'Copy answer' }).count()) === 3)
  // What is typed first and quoted after can be too long together: it says so, and nothing is lost.
  const typedFirst = 'long '.repeat(1500).trim()
  await sideBox.fill(typedFirst)
  await page.evaluate((quote) => window.dispatchEvent(new CustomEvent('oyakata:side-question', { detail: { sessionId: 's_chat', quote } })), longQuote)
  await quoteRow.waitFor()
  await sideBox.press('Enter')
  check('one too long with its quote is told as that, and stays in the box',
    (await until(async () => (await sidePanel.getByRole('alert').innerText().catch(() => '')).startsWith('A side question can have up to 8,000 characters'))) && (await sideBox.inputValue()) === typedFirst && (await quoteRow.count()) === 1, await sidePanel.getByRole('alert').innerText().catch(() => 'nothing said'))
  // Text that long fills the box: the words are in sight over it, not under the end of the list.
  const inSight = await sidePanel.getByRole('alert').evaluate((el) => {
    const words = el.getBoundingClientRect()
    const list = el.parentElement.getBoundingClientRect()
    return words.height > 0 && words.top >= list.top - 1 && words.bottom <= list.bottom + 1
  }).catch(() => false)
  check('and those words are in sight', inSight)
  await captureWindow(app, join(shotsDir, 'side-chat-too-long.png'))
  await quoteRow.getByRole('button', { name: 'Remove quote' }).click()
  await sideBox.fill('')
  await messageBox.fill('')
  await sidePanel.getByRole('button', { name: 'Put in the message box' }).first().click()
  check('Put in the message box quotes the question and answer in the box', (await until(async () => (await messageBox.inputValue()).startsWith('> which file was it?'))) && (await messageBox.inputValue()).includes('Side answer: which file was it?'), await messageBox.inputValue())
  await messageBox.fill('')
  await sideBox.press('Escape')
  check('Escape closes the side chat', await until(async () => (await sidePanel.count()) === 0))
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+;' : 'Control+;')
  check('Ctrl+; opens it again, with the earlier answers kept', await until(async () => (await sidePanel.locator('.side-exchange').count()) === 3))
  await sideBox.press('Escape')
  await until(async () => (await sidePanel.count()) === 0)

  // /mcp: how its MCP servers stand in this chat, and turning one off and on, and connecting one again.
  const controlsLog = () => readFileSync(join(userData, 'controls.log'), 'utf8')
  await box.fill('/mcp')
  await box.press('Enter')
  const mcpPanel = page.locator('section.mcp-panel')
  const mcpRow = (name) => mcpPanel.locator('.mcp-rows li', { has: page.getByText(name, { exact: true }) })
  check('/mcp shows how each of its servers stands', await until(async () => (await mcpRow('docs-tool').innerText().catch(() => '')).includes('Connected') && (await mcpRow('notes-tool').innerText().catch(() => '')).includes('Sign-in needed') && (await mcpRow('build-tool').innerText().catch(() => '')).includes('spawn failed')))
  // Not by how many messages are drawn: the list draws those near what is in view, and the pane's width changes with the side chat.
  check('and does not go to the agent as a message', readFileSync(sideFile, 'utf8') === recordsBeforeSide && (await page.locator('.chat-user', { hasText: '/mcp' }).count()) === 0, (await page.locator('.chat-user').allInnerTexts()).join(' | '))
  check('a server that needs sign-in offers it', (await mcpRow('notes-tool').getByRole('button', { name: 'Sign in' }).count()) === 1)
  await page.screenshot({ path: join(shotsDir, 'chat-only-mcp.png') })
  await mcpRow('docs-tool').getByRole('button', { name: 'Turn off' }).click()
  check('turning a server off is done by the chat, and shows', await until(async () => (await mcpRow('docs-tool').innerText().catch(() => '')).includes('Off')) && controlsLog().includes('"subtype":"mcp_toggle","serverName":"docs-tool","enabled":false'))
  await mcpRow('docs-tool').getByRole('button', { name: 'Turn on' }).click()
  check('and on again', await until(async () => (await mcpRow('docs-tool').innerText().catch(() => '')).includes('Connected')))
  await mcpRow('build-tool').getByRole('button', { name: 'Reconnect' }).click()
  check('a server that failed is connected again', await until(async () => (await mcpRow('build-tool').innerText().catch(() => '')).includes('Connected')) && controlsLog().includes('"subtype":"mcp_reconnect","serverName":"build-tool"'))
  await mcpPanel.getByRole('button', { name: 'Close MCP servers' }).click()
  check('closing it takes the panel away', await until(async () => (await mcpPanel.count()) === 0))

  // Continue in terminal: a copy of the conversation, in a new tab; the chat stays.
  await page.locator('.pane .tab, .pane .pane-title').first().click({ button: 'right' })
  await menu.waitFor({ timeout: 5000 })
  await menu.getByText('Continue in terminal').click()
  check('Continue in terminal starts the copy in a terminal', await until(() => launches().some((a) => !a.includes('-p') && a.includes('--fork-session'))), JSON.stringify(launches()))
  const conv = first[first.indexOf('--session-id') + 1]
  check('from this conversation', launches().some((a) => a.includes('--fork-session') && a[a.indexOf('--resume') + 1] === conv))
  check('in a new tab beside the chat', await until(async () => (await page.locator('.pane .tab').count()) === 2))
  const saved = JSON.parse(readFileSync(join(userData, 'state.json'), 'utf8'))
  check('the chat stays chat-only', saved.sessions.find((s) => s.id === 's_chat')?.chatOnly === true)

  // Rewind to here: the chat goes on from before its last message, in a copy of its conversation
  // up to there, and the message goes back in the box. The conversation as it was stays.
  await page.locator('.pane .tab').first().click()
  const last = page.locator('.chat-user', { hasText: 'Please continue from where you left off.' })
  await last.hover()
  // What is being written over a sent message is still there after another tab was looked at.
  await last.getByRole('button', { name: 'Edit message' }).click()
  const changing = page.getByRole('textbox', { name: 'Edit message' })
  const rewritten = 'Please continue, and say what is left.'
  await changing.fill(rewritten)
  await page.locator('.pane .tab').nth(1).click()
  await page.locator('.pane .tab').first().click()
  check('what was written over a sent message is there after another tab', await until(async () => (await changing.inputValue({ timeout: 1000 })) === rewritten))
  await page.locator('.chat-edit').getByRole('button', { name: 'Cancel', exact: true }).click()
  await page.locator('.pane .tab').nth(1).click()
  await page.locator('.pane .tab').first().click()
  check('cancelled, it is not brought back', (await until(async () => (await last.count()) === 1)) && (await changing.count()) === 0)
  await last.hover()
  const rewindButton = last.getByRole('button', { name: 'Rewind to here' })
  check('a message typed in the chat offers Rewind to here', (await rewindButton.count()) === 1 && (await rewindButton.isEnabled()))
  await rewindButton.click()
  const rewindMenu = page.locator('.chat-rewind-menu')
  check('which says what it does and offers to restore the conversation', (await rewindMenu.innerText()).includes('stays in the history') && (await rewindMenu.getByRole('menuitem', { name: 'Restore conversation' }).count()) === 1)
  check('and that files stay as they are, where no code can be put back', (await rewindMenu.innerText()).includes('Files stay as they are.'), await rewindMenu.innerText())
  await page.locator('.chat-list').screenshot({ path: join(shotsDir, 'chat-only-rewind.png') })
  const conversationFile = join(claudeConfig, 'projects', 'e2e-project', conv + '.jsonl')
  const recordsBefore = readFileSync(conversationFile, 'utf8')
  const typed = recordsBefore.trim().split('\n').map((l) => JSON.parse(l)).filter((r) => r.type === 'user' && JSON.stringify(r.message?.content ?? '').includes('Please continue from where you left off.'))
  const before = typed[typed.length - 1]?.parentUuid
  await rewindMenu.getByRole('menuitem', { name: 'Restore conversation' }).click()
  const forked = () => launches().find((a) => a.includes('-p') && a.includes('--fork-session') && !a.includes('--no-session-persistence'))
  check('it goes on in a copy of the conversation, up to before that message', await until(() => !!forked()), JSON.stringify(launches().slice(-2)))
  const f = forked() ?? []
  const copyId = f[f.indexOf('--session-id') + 1]
  check('copied from this conversation, at the record before the message, with an ID of its own', f[f.indexOf('--resume') + 1] === conv && !!before && f[f.indexOf('--resume-session-at') + 1] === before && !!copyId && copyId !== conv, JSON.stringify(f))
  check('the message is back in the box', await until(async () => (await box.inputValue()).includes('Please continue from where you left off.')), await box.inputValue())
  check('the chat shows the conversation up to before it', await until(async () => (await page.locator('.chat-user', { hasText: 'Please continue from where you left off.' }).count()) === 0 && (await page.locator('.chat-user', { hasText: 'old sign-in' }).count()) === 1), await page.locator('.chat-list').innerText())
  check('the session now holds the copy', await until(() => JSON.parse(readFileSync(join(userData, 'state.json'), 'utf8')).sessions.find((s) => s.id === 's_chat')?.vendorSessionId === copyId))
  check('and the conversation as it was is left as it was', readFileSync(conversationFile, 'utf8') === recordsBefore)
  check('a chat is started keeping its edits to be put back', readFileSync(join(userData, 'checkpoints.log'), 'utf8').trim().split('\n').at(-1) === '1')

  // Back to before a message whose turn wrote a file: the code can be put back too. Which files
  // change is shown first, with what is not put back.
  await until(async () => (await page.locator('.composer .stop').count()) === 0)
  const writeMessage = page.locator('.chat-user').filter({ has: page.locator('.chat-user-text', { hasText: /^write$/ }) })
  // The list draws only the messages near the view: on a window that is not tall (a Mac's here) the
  // message is not drawn until the list has been scrolled to it. Down from the top, half a view at a time.
  for (let step = 0; step < 40 && (await writeMessage.count()) !== 1; step++) {
    await page.locator('.chat-list').evaluate((el, n) => { el.scrollTop = (n * el.clientHeight) / 2 }, step)
    await page.waitForTimeout(250)
  }
  await writeMessage.hover()
  await writeMessage.getByRole('button', { name: 'Rewind to here' }).click()
  await rewindMenu.waitFor()
  check('a message whose turn wrote a file offers to restore the code too', (await rewindMenu.getByRole('menuitem').allInnerTexts()).join('|') === 'Restore code and conversation|Restore conversation|Restore code|Fork from here|Never mind', (await rewindMenu.getByRole('menuitem').allInnerTexts()).join('|'))
  check('and says which files change, and what is not put back', (await rewindMenu.innerText()).includes('note.txt') && (await rewindMenu.innerText()).includes('not put back'), await rewindMenu.innerText())
  check('nor that files stay as they are, where they can be put back', !(await rewindMenu.innerText()).includes('Files stay as they are'), await rewindMenu.innerText())
  check('a file it only edited earlier is named too, as Claude Code says it changes', (await rewindMenu.innerText()).includes('earlier.txt') && !(await rewindMenu.innerText()).includes('Other files may'), await rewindMenu.innerText())
  await page.locator('.chat-list').screenshot({ path: join(shotsDir, 'chat-only-rewind-code.png') })
  const copyRecords = await copiedRecords(copyId, before)
  const writeRecord = copyRecords.filter((r) => r.type === 'user' && JSON.stringify(r.message?.content ?? '') === JSON.stringify([{ type: 'text', text: 'write' }])).at(-1)
  const launchesBefore = launches().length
  const rewound = () => launches().slice(launchesBefore).find((a) => a.includes('--rewind-files'))
  const restoring = questionsOf(page)
  await restoring.clear()
  await restoring.sayNoTo('Restore code')
  for (const name of ['Restore code and conversation', 'Restore code']) {
    // The second time Claude Code does not say which files change.
    if (name === 'Restore code') writeFileSync(join(userData, 'no-files-answer'), '')
    await rewindMenu.getByRole('menuitem', { name, exact: true }).click()
    await until(async () => (await restoring.asked()).some((q) => q.startsWith(name + '?')) && (await rewindMenu.getByRole('menuitem', { name, exact: true }).isEnabled()))
  }
  const said = await restoring.asked()
  check('either way of putting the code back asks once, naming the files and what is lost', said.length === 2 && said.every((q) => q.includes('note.txt') && q.includes('you or other sessions') && q.includes('for 7 days')) && said[0].includes('earlier.txt'), JSON.stringify(said))
  check('only when Claude Code did not name them does it say that other files may go back too', !said[0]?.includes('Other files may') && !!said[1]?.includes('Other files may'), JSON.stringify(said))
  rmSync(join(userData, 'no-files-answer'))
  check('and nothing is put back after a no', !rewound() && (await rewindMenu.count()) === 1, JSON.stringify(rewound()))
  // A chat that is not running cannot say either: the list and the question both tell that it may miss some.
  await rewindMenu.getByRole('menuitem', { name: 'Never mind' }).click()
  check('the chat is ended', await page.evaluate(() => window.oyakata.endProcess('s_chat')))
  await page.getByRole('button', { name: 'Restart', exact: true }).first().waitFor()
  await restoring.clear()
  await writeMessage.hover()
  await writeMessage.getByRole('button', { name: 'Rewind to here' }).click()
  await rewindMenu.waitFor()
  check('with the chat not running, the list says that other files may go back too', (await rewindMenu.innerText()).includes('note.txt') && (await rewindMenu.innerText()).includes('Other files may go back too.'), await rewindMenu.innerText())
  await rewindMenu.getByRole('menuitem', { name: 'Restore code', exact: true }).click()
  check('and so does the question', await until(async () => (await restoring.asked()).some((q) => q.startsWith('Restore code?') && q.includes('note.txt') && q.includes('Other files may go back too.'))), JSON.stringify(await restoring.asked()))
  await until(() => rewindMenu.getByRole('menuitem', { name: 'Never mind' }).isEnabled())
  await rewindMenu.getByRole('menuitem', { name: 'Never mind' }).click()
  const beforeRestart = launches().length
  const restart = page.getByRole('button', { name: 'Restart', exact: true }).first()
  // A settings file with a mistake is named from the start, and no longer once the agent has ended.
  settingsErrors([{ ...mistake, path: 'model' }])
  await restart.click()
  check('it is started again', await until(() => launches().length > beforeRestart))
  check('a mistake there from the start is named before anything is sent', await until(async () => (await settingsNote.count()) === 1))
  await page.evaluate(() => window.oyakata.endProcess('s_chat'))
  await restart.waitFor()
  check('the line goes as the agent ends', await until(async () => (await settingsNote.count()) === 0))
  settingsErrors([])
  await restart.click()
  await until(async () => (await page.getByRole('button', { name: 'Restart', exact: true }).count()) === 0)
  await writeMessage.hover()
  await until(() => writeMessage.getByRole('button', { name: 'Rewind to here' }).isEnabled())
  // The person has written in that file since: that goes too, and can be brought back.
  const note = join(work, 'note.txt')
  writeFileSync(note, 'by the agent\nand by me\n')
  await writeMessage.getByRole('button', { name: 'Rewind to here' }).click()
  await rewindMenu.waitFor()
  check('the list marks a file others changed too, with how many lines', (await rewindMenu.locator('li', { hasText: 'note.txt' }).innerText()).replace(/\s+/g, ' ').includes('Changes not by Claude +2 −1'), await rewindMenu.innerText())
  await page.locator('.chat').first().screenshot({ path: join(shotsDir, 'chat-only-rewind-others.png') })
  await restoring.sayNoTo(null)
  await rewindMenu.getByRole('menuitem', { name: 'Restore code and conversation' }).click()
  check("the question names what others wrote in it, by the line", await until(async () => (await restoring.asked()).some((q) => q.includes('"note.txt" +2 −1'))), JSON.stringify(await restoring.asked()))
  check('the files are put back by Claude Code itself, to before that message', await until(() => !!rewound()), JSON.stringify(launches().slice(launchesBefore)))
  check('in this conversation, at that message', JSON.stringify(rewound()) === JSON.stringify(['-p', '--resume', copyId, '--rewind-files', writeRecord?.uuid]), JSON.stringify(rewound()))
  const refork = () => launches().slice(launchesBefore).find((a) => a.includes('--fork-session'))
  check('then the conversation goes on from before it', await until(() => !!refork()) && refork()[refork().indexOf('--resume-session-at') + 1] === writeRecord?.parentUuid, JSON.stringify(refork()))
  check('the menu closes once done', await until(async () => (await rewindMenu.count()) === 0))
  const restoredNote = page.locator('.code-restored')
  check('a note says how many files changed', await until(async () => (await restoredNote.count()) === 1 && (await restoredNote.innerText()).includes('1 file changed')) && readFileSync(note, 'utf8') === 'as it was before\n', readFileSync(note, 'utf8'))
  const undoFiles = restoredNote.getByRole('button', { name: 'Undo file changes' })
  await until(() => undoFiles.isEnabled())
  await page.locator('.chat').first().screenshot({ path: join(shotsDir, 'chat-only-code-restored.png') })
  writeFileSync(note, 'changed again\n')
  await restoring.clear()
  await restoring.sayNoTo('Undo the file changes')
  await undoFiles.click()
  check('a file changed again since is asked about, by name', await until(async () => (await restoring.asked()).some((q) => q.includes('note.txt'))), JSON.stringify(await restoring.asked()))
  check('and left alone after a no', await until(() => undoFiles.isEnabled()) && readFileSync(note, 'utf8') === 'changed again\n')
  await restoring.sayNoTo(null)
  await undoFiles.click()
  check('Undo brings back what the file held, with what the person wrote', await until(() => readFileSync(note, 'utf8') === 'by the agent\nand by me\n'), readFileSync(note, 'utf8'))
  check('then the note goes, and so do the copies', await until(async () => (await restoredNote.count()) === 0 && readdirSync(join(userData, 'files-before')).length === 0))

  // Fork from here: a copy of the conversation up to before the message in a new tab, the
  // message in its box, and the chat as it was left alone.
  await until(async () => (await page.locator(".composer .stop").count()) === 0)
  // The conversation the chat holds now: where the last rewind above went on from.
  const forkSource = refork()?.[refork().indexOf('--session-id') + 1]
  const savedSource = () => JSON.parse(readFileSync(join(userData, 'state.json'), 'utf8')).sessions.find((s) => s.id === 's_chat')?.vendorSessionId
  check('the chat holds the conversation the last rewind made', await until(() => savedSource() === forkSource), JSON.stringify([savedSource(), forkSource]))
  const forkRecords = await copiedRecords(forkSource, writeRecord?.parentUuid)
  const oldTyped = page.locator('.chat-user').last()
  // The message before "write", once the chat has read the whole copy too.
  check('the chat shows the whole copy', await until(async () => (await oldTyped.locator('.chat-user-text').first().innerText()).trim() === 'background write'))
  const oldText = (await oldTyped.locator('.chat-user-text').first().innerText()).trim()
  const oldMessage = forkRecords.find((r) => r.type === 'user' && JSON.stringify(r.message?.content ?? '').includes(oldText))
  await oldTyped.hover()
  await oldTyped.getByRole('button', { name: 'Rewind to here' }).click()
  const forkTabs = await page.locator('.pane .tab').count()
  const launchesAtFork = launches().length
  await rewindMenu.getByRole('menuitem', { name: 'Fork from here' }).click()
  check('Fork from here in the rewind menu opens a new tab', await until(async () => (await page.locator('.pane .tab').count()) === forkTabs + 1), String(forkTabs))
  const forkLaunch = () => launches().slice(launchesAtFork).find((a) => a.includes('--fork-session') && a.includes('--resume-session-at'))
  check('it starts from this conversation, at the record before the message', await until(() => !!oldMessage && !!forkLaunch()) && forkLaunch()[forkLaunch().indexOf('--resume') + 1] === forkSource && forkLaunch()[forkLaunch().indexOf('--resume-session-at') + 1] === oldMessage.parentUuid, JSON.stringify([forkSource, oldText, oldMessage?.parentUuid, launches().slice(launchesAtFork)]))
  check('the chat it was made from is left as it was', JSON.parse(readFileSync(join(userData, 'state.json'), 'utf8')).sessions.find((s) => s.id === 's_chat')?.vendorSessionId === forkSource, savedSource())
  check('the new chat has the message in its box', await until(async () => (await box.inputValue()).includes(oldText)), await box.inputValue())
  await page.locator('.pane .tab').first().click()

  // A text edit is separate from both the original conversation and the current draft.
  await oldTyped.getByRole('button', { name: 'Fork from here' }).click()
  check('the shortcut forks the same message without sending it', await until(async () =>
    (await page.locator('.pane .tab').count()) === forkTabs + 2 && (await box.inputValue()) === oldText &&
    launches().slice(launchesAtFork).filter((a) => a.includes('--resume-session-at') && a[a.indexOf('--resume-session-at') + 1] === oldMessage.parentUuid).length === 2))
  await page.locator('.pane .tab').first().click()
  await box.fill('A separate draft')
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.locator('.modal.settings').locator('.settings-nav').getByRole('button', { name: 'Appearance', exact: true }).click()
  await page.locator('.modal.settings').getByRole('radio', { name: '日本語' }).click()
  await page.keyboard.press('Escape')
  const editButton = oldTyped.getByRole('button', { name: 'メッセージを編集' })
  // The pointer stays where the last hover left it: on a window that is not tall it can be over this message.
  await page.mouse.move(0, 0)
  check('edit stays hidden until the message is hovered or focused', await editButton.evaluate((el) => getComputedStyle(el).opacity === '0'))
  await oldTyped.hover()
  check('the message offers edit and fork together', await editButton.evaluate((el) => getComputedStyle(el).opacity === '1') &&
    await oldTyped.getByRole('button', { name: 'ここから分岐' }).isVisible())
  const rect = await oldTyped.boundingBox()
  const actionWidth = Math.min(280, Math.floor(rect.width))
  await captureWindow(app, join(shotsDir, 'chat-sent-actions.png'), {
    x: Math.ceil(rect.x + rect.width) - actionWidth + 8, y: Math.floor(rect.y) - 8, width: actionWidth, height: Math.ceil(rect.height) + 16,
  })
  const editsBefore = launches().length
  await editButton.click()
  const inlineEdit = oldTyped.getByRole('region', { name: 'メッセージを編集中' })
  const editBox = inlineEdit.getByRole('textbox')
  await editBox.waitFor()
  check('the editor replaces the message in place', !(await page.locator('dialog[open]').count()) &&
    !(await oldTyped.locator('.chat-user-text, .chat-user-actions').count()) && await box.inputValue() === 'A separate draft')
  check('editing focuses the selected message', await editBox.inputValue() === oldText && await editBox.evaluate((el) => el === document.activeElement))
  await editBox.fill('Do not send this')
  await page.keyboard.press('Escape')
  check('Escape discards the edit without rewinding or touching the draft', await until(async () =>
    !(await inlineEdit.count()) && await editButton.evaluate((el) => el === document.activeElement)) &&
    launches().length === editsBefore && await box.inputValue() === 'A separate draft')
  await editButton.click()
  check('reopening the edit starts again from the original', await editBox.inputValue() === oldText)
  await editBox.fill('Discard this too')
  await inlineEdit.getByRole('button', { name: 'キャンセル' }).click()
  check('Cancel restores the original bubble', await oldTyped.locator('.chat-user-text').innerText() === oldText && launches().length === editsBefore)
  await editButton.click()
  const changedPrompt = 'Explain the latest change.'
  await editBox.fill(changedPrompt)
  check('the inline editor clears the jump button', await until(() => inlineEdit.evaluate((el) => {
    const jump = el.closest('.chat').querySelector('.chat-latest')
    return !jump || el.getBoundingClientRect().bottom <= jump.getBoundingClientRect().top
  })))
  const editRect = await inlineEdit.boundingBox()
  await captureWindow(app, join(shotsDir, 'chat-edit-message.png'), {
    x: Math.floor(editRect.x) - 24, y: Math.floor(editRect.y) - 24, width: Math.ceil(editRect.width) + 48, height: Math.ceil(editRect.height) + 48,
  })
  const listRect = await page.locator('.chat-list').boundingBox()
  await captureWindow(app, join(shotsDir, 'chat-edit-in-place.png'), {
    x: Math.ceil(listRect.x), y: Math.ceil(listRect.y), width: Math.floor(listRect.width), height: Math.floor(listRect.height),
  })
  await inlineEdit.getByRole('button', { name: '送信', exact: true }).click()
  check('the edited message gets an answer', await until(async () => (await page.locator('.chat-list').innerText()).includes('Got it: ' + changedPrompt)))
  const editLaunch = launches().slice(editsBefore).find((a) => a.includes('--resume-session-at'))
  check('editing resumes at the record before that message, leaving files alone', !!editLaunch &&
    editLaunch[editLaunch.indexOf('--resume') + 1] === forkSource && editLaunch[editLaunch.indexOf('--resume-session-at') + 1] === oldMessage.parentUuid &&
    !launches().slice(editsBefore).some((a) => a.includes('--rewind-files')))
  check('the old message was replaced once and the draft was not sent', await until(async () =>
    (await page.locator('.chat-user').getByText(changedPrompt, { exact: true }).count()) === 1 &&
    (await page.locator('.chat-user').getByText(oldText, { exact: true }).count()) === 0) &&
    !(await page.locator('.chat-list').innerText()).includes('A separate draft') && await box.inputValue() === 'A separate draft')
  await page.getByRole('button', { name: '設定', exact: true }).click()
  await page.locator('.modal.settings').locator('.settings-nav').getByRole('button', { name: '外観', exact: true }).click()
  await page.locator('.modal.settings').getByRole('radiogroup', { name: '言語' }).getByRole('radio', { name: 'システムに合わせる' }).click()
  await page.keyboard.press('Escape')

  // A turn begun with the menu open closes it: what it offers is never done to a working chat.
  await until(async () => (await page.locator('.composer .stop').count()) === 0)
  const anyTyped = page.locator('.chat-user').last()
  await anyTyped.hover()
  await anyTyped.getByRole('button', { name: 'Rewind to here' }).click()
  check('the menu is open again', await until(async () => (await rewindMenu.count()) === 1))
  await box.fill('slow')
  await box.press('Enter')
  check('a turn begun meanwhile closes the menu', await until(async () => (await rewindMenu.count()) === 0 && (await page.locator('.composer .stop').count()) === 1))
  check('and Rewind to here waits for the chat to be idle', await page.locator('.chat-rewind-button').first().isDisabled())
  await page.locator('.composer .stop').click()

  // Reply to a message of one's own: what goes to the agent quotes it over the words typed.
  await until(async () => (await page.locator('.composer .stop').count()) === 0)
  const answered = page.locator('.chat-user').last()
  // The message just stopped may not be the last one shown yet: read too early, it was the one before it.
  await until(async () => (await answered.locator('.chat-user-text').innerText()).trim() === 'slow')
  const answeredText = (await answered.locator('.chat-user-text').innerText()).trim()
  await answered.hover()
  await answered.getByRole('button', { name: 'Reply', exact: true }).click()
  await box.fill('going on from that')
  await box.press('Enter')
  const repliedText = page.locator('.chat-user').last().locator('.chat-user-text')
  check('a reply goes with the message it answers quoted', await until(async () => {
    const sent = (await repliedText.innerText()).trim()
    return sent.startsWith(`> ${answeredText.split('\n')[0]}`) && sent.endsWith('going on from that')
  }), await repliedText.innerText())
  check('and the line over the box goes with it', (await page.getByRole('group', { name: 'Replying to your message' }).count()) === 0 && (await box.inputValue()) === '')

  let previewRequests = 0
  previewServer = createServer((request, response) => {
    if (request.url === '/preview') previewRequests++
    response.end('Local preview')
  })
  previewServer.listen(0, '127.0.0.1')
  await once(previewServer, 'listening')
  const previewUrl = `http://127.0.0.1:${previewServer.address().port}/preview`
  const startedFile = join(work, 'preview-started')
  const stopFile = join(work, 'preview-stop')
  const previewPidFile = join(work, 'preview-pids')
  writeFileSync(join(work, 'preview-command.mjs'), `
    import { appendFileSync, existsSync, writeFileSync } from 'node:fs'
    writeFileSync('preview-started', process.cwd())
    appendFileSync('preview-pids', String(process.pid) + '\\n')
    const active = setInterval(() => { if (existsSync('preview-stop')) clearInterval(active) }, 100)
  `)
  const chatTab = page.locator('.pane .tab').first()
  // The branch and the name to send messages to are read as the menu opens. However late they come, the items
  // stay where they are: the one pointed at would be another, and the list it opened would close.
  await app.evaluate(({ ipcMain }) => {
    globalThis.slowReads = []
    for (const channel of ['folder:head', 'agent:messageName']) {
      const read = ipcMain._invokeHandlers.get(channel)
      ipcMain.removeHandler(channel)
      ipcMain.handle(channel, async (...args) => {
        await new Promise((resolve) => setTimeout(resolve, 1000))
        globalThis.slowReads.push(channel)
        return read(...args)
      })
      globalThis.slowReads['restore ' + channel] = () => { ipcMain.removeHandler(channel); ipcMain.handle(channel, read) }
    }
  })
  await chatTab.click({ button: 'right' })
  const terminalItem = page.locator('.tab-menu').getByRole('menuitem', { name: 'Terminal', exact: true })
  const quickCommandsItem = page.locator('.tab-menu').getByText('Quick commands…', { exact: true })
  await terminalItem.hover()
  await quickCommandsItem.waitFor()
  const pointedAt = await terminalItem.boundingBox()
  const lateReads = await until(() => app.evaluate(() => globalThis.slowReads.includes('folder:head') && globalThis.slowReads.includes('agent:messageName')))
  await page.waitForTimeout(300)
  check('what its tab’s menu reads late neither moves its items nor closes the list pointed at', lateReads && (await terminalItem.boundingBox()).y === pointedAt.y && await quickCommandsItem.isVisible())
  await app.evaluate(() => { for (const channel of ['folder:head', 'agent:messageName']) globalThis.slowReads['restore ' + channel]() })
  await terminalItem.hover()
  await quickCommandsItem.click()
  const commands = page.getByRole('dialog', { name: 'Quick commands' })
  const launchFile = join(work, '.claude', 'launch.json')
  check('opening Quick commands does not create the launch file', !existsSync(launchFile))
  await commands.getByRole('button', { name: 'Add command…' }).click()
  await commands.getByRole('textbox', { name: 'Name', exact: true }).fill('Local preview command')
  await commands.getByRole('textbox', { name: 'Shell command' }).fill('node preview-command.mjs')
  const address = commands.getByRole('textbox', { name: 'Local preview address' })
  const saveCommand = commands.getByRole('button', { name: 'Save', exact: true })
  for (const invalid of ['https://example.invalid', 'http://name:password@localhost/', 'http://localhost/?token=example']) {
    await address.fill(invalid)
    check('a preview address must be local and omit credentials and query data', await saveCommand.isDisabled(), invalid)
  }
  await address.fill(previewUrl)
  await saveCommand.click()
  check('saving a local preview does not start the command', !existsSync(startedFile) && previewRequests === 0)
  await commands.getByRole('button', { name: 'Run Local preview command', exact: true }).click()
  check('running the command starts it in the chat folder', await until(() =>
    existsSync(startedFile) && realpathSync(readFileSync(startedFile, 'utf8')) === realpathSync(work)))
  await chatTab.click()
  const localPreviews = page.getByRole('region', { name: 'Local previews' })
  await localPreviews.getByText(previewUrl, { exact: true }).waitFor()
  check('the preview card does not connect until opened', previewRequests === 0)
  await captureWindow(app, join(shotsDir, 'chat-local-command-preview.png'))
  await localPreviews.getByRole('button', { name: 'Open in browser' }).click()
  check('opening the card connects to its configured address', await until(() => previewRequests > 0))
  await chatTab.click()
  writeFileSync(stopFile, '')
  check('the preview card goes away when its command ends', await until(async () => (await localPreviews.count()) === 0))
  const previewTabs = page.locator('.pane .tab-title').filter({ hasText: /^Local preview command$/ })
  const existingPreviewTabs = await previewTabs.count()
  rmSync(stopFile)
  const pids = () => readFileSync(previewPidFile, 'utf8').trim().split('\n').map(Number)
  const pidIsRunning = (pid) => {
    try {
      process.kill(pid, 0)
      return true
    } catch (error) {
      return error.code !== 'ESRCH'
    }
  }
  const startPreview = async (total) => {
    await chatTab.click({ button: 'right' })
    await page.locator('.tab-menu').getByRole('menuitem', { name: 'Terminal', exact: true }).hover()
    await page.locator('.tab-menu').getByText('Quick commands…', { exact: true }).click()
    await commands.getByRole('button', { name: 'Run Local preview command', exact: true }).click()
    if (!(await until(() => pids().length === total))) throw new Error('The preview shell did not start')
    await chatTab.click()
  }
  await startPreview(2)
  await startPreview(3)
  const stopPreview = localPreviews.getByRole('button', { name: 'Stop preview Local preview command', exact: true })
  await stopPreview.first().click()
  const [, firstPreview, otherPreview] = pids()
  check('stopping one preview ends its shell, closes its tab and keeps the other running', await until(async () =>
    !pidIsRunning(firstPreview) && pidIsRunning(otherPreview) && (await stopPreview.count()) === 1 &&
      (await previewTabs.count()) === existingPreviewTabs + 1))
  await startPreview(4)
  const latestPreview = pids()[3]
  await localPreviews.getByRole('button', { name: 'Stop all previews', exact: true }).click()
  check('stopping all previews ends the remaining shells and closes their tabs and preview list', await until(async () =>
    !pidIsRunning(otherPreview) && !pidIsRunning(latestPreview) && (await localPreviews.count()) === 0 &&
      (await previewTabs.count()) === existingPreviewTabs))
  check('the chat remains available after stopping its previews', await box.isEditable())

  const appFolder = join(work, 'sample app')
  mkdirSync(appFolder)
  writeFileSync(join(appFolder, 'package.json'), JSON.stringify({ scripts: { dev: 'node serve.mjs' } }))
  mkdirSync(dirname(launchFile), { recursive: true })
  writeFileSync(join(appFolder, 'serve.mjs'), `
    import { existsSync, writeFileSync } from 'node:fs'
    import { createServer } from 'node:http'
    const port = Number(process.env.PORT)
    // Make the first connection arrive before the server listens.
    while (process.argv[2] !== 'api' && !existsSync('listen')) await new Promise((r) => setTimeout(r, 50))
    createServer((_req, res) => {
      writeFileSync('visited', process.env.PREVIEW_LABEL + ':' + process.argv[2])
      res.end('Project preview')
    }).listen(port, '127.0.0.1', () => writeFileSync(process.argv[2] === 'api' ? 'api.json' : 'app.json', JSON.stringify({ port, pid: process.pid })))
  `)
  const launchContents = '// Project preview\n' + JSON.stringify({
    version: '0.0.1',
    configurations: [{
      name: 'Sample app', runtimeExecutable: 'npm', runtimeArgs: ['run', 'dev', '--', 'two words'],
      cwd: 'sample app', port: previewServer.address().port, autoPort: true, env: { PREVIEW_LABEL: 'example' },
    }, {
      name: 'Sample API', program: 'serve.mjs', args: ['api'],
      cwd: 'sample app', port: previewServer.address().port, autoPort: true, url: 'http://api.localhost:' + previewServer.address().port,
    }],
  })
  writeFileSync(launchFile, launchContents)
  const startProjectPreview = async (name, file, host = 'localhost') => {
    await chatTab.click({ button: 'right' })
    await page.locator('.tab-menu').getByRole('menuitem', { name: 'Terminal', exact: true }).hover()
    await page.locator('.tab-menu').getByText('Quick commands…', { exact: true }).click()
    const start = commands.getByRole('button', { name: 'Start project preview ' + name, exact: true })
    await start.waitFor()
    const info = join(appFolder, file)
    check(name + ' is listed without running it', !existsSync(info))
    await start.click()
    if (name === 'Sample app') {
      await chatTab.click()
      await localPreviews.getByRole('button', { name: 'Open in browser' }).click()
      await page.locator('.web-failed-reason:visible').filter({ hasText: 'ERR_CONNECTION_REFUSED' }).waitFor({ timeout: 8000 })
      writeFileSync(join(appFolder, 'listen'), 'ready')
      check('a preview opened before the server listens loads without a manual retry', await until(() => existsSync(join(appFolder, 'visited'))))
    }
    const read = () => JSON.parse(readFileSync(info, 'utf8'))
    if (!(await until(() => read().port > 0))) throw new Error(name + ' did not listen')
    const { port, pid } = read()
    check(name + ' uses an available port instead of the occupied one', port !== previewServer.address().port, port)
    await chatTab.click()
    const row = localPreviews.locator('.chat-command-preview').filter({ hasText: name })
    await row.getByText('http://' + host + ':' + port, { exact: true }).waitFor()
    return { port, pid, row }
  }
  const site = await startProjectPreview('Sample app', 'app.json')
  const visited = join(appFolder, 'visited')
  check('the browser opens the assigned port and the launch uses the project folder, arguments and environment', await until(() =>
    existsSync(visited) && readFileSync(visited, 'utf8') === 'example:two words'))
  await chatTab.click()
  const api = await startProjectPreview('Sample API', 'api.json', 'api.localhost')
  const readPreview = async (url) => (await fetch(url, { signal: AbortSignal.timeout(2000) })).text()
  check('both project previews are listed on distinct ports', site.port !== api.port && await site.row.isVisible() && await api.row.isVisible())
  await captureWindow(app, join(shotsDir, 'chat-project-previews.png'))
  await localPreviews.getByRole('button', { name: 'Stop preview Sample app' }).click()
  check('stopping one project preview removes only its server, card and terminal', await until(async () =>
    !pidIsRunning(site.pid) && !(await site.row.count()) && !(await page.locator('.pane .tab-title').filter({ hasText: /^Sample app$/ }).count()) &&
    await api.row.isVisible() && await readPreview('http://127.0.0.1:' + api.port) === 'Project preview'))
  await localPreviews.getByRole('button', { name: 'Stop preview Sample API' }).click()
  check('stopping the last project preview removes the list and leaves the original listener alone', await until(async () =>
    !pidIsRunning(api.pid) && !(await localPreviews.count()) && await readPreview(previewUrl) === 'Local preview'))
  check('running a project preview leaves the launch file intact', readFileSync(launchFile, 'utf8') === launchContents)

  const previewRepo = join(userData, 'preview repository')
  const previewCheckout = join(userData, 'linked preview checkout')
  const emptyHooks = join(userData, 'preview-empty-hooks')
  mkdirSync(previewRepo)
  mkdirSync(emptyHooks)
  const git = (...args) => execFileSync('git', ['-c', 'core.hooksPath=' + emptyHooks, '-c', 'user.name=Example',
    '-c', 'user.email=example@example.test', '-C', previewRepo, ...args], { windowsHide: true })
  git('init', '--quiet')
  git('commit', '--quiet', '--allow-empty', '-m', 'Initial')
  git('worktree', 'add', '--quiet', '-b', 'preview', previewCheckout)
  mkdirSync(join(previewCheckout, '.claude'))
  const previewSubfolder = join(previewCheckout, 'nested')
  mkdirSync(previewSubfolder)
  writeFileSync(join(previewCheckout, '.claude', 'launch.json'), launchContents.replace('Sample app', 'Checkout app'))
  const checkoutPreviews = await page.evaluate((folder) => window.oyakata.projectPreviews(folder), previewSubfolder)
  check('a linked checkout uses its own launch configuration even from a subfolder',
    checkoutPreviews.entries.length === 2 && checkoutPreviews.entries[0].name === 'Checkout app' && checkoutPreviews.entries[1].name === 'Sample API')
  await turnEnded()

  const sessionId = 's_chat'
  const source = join(work, 'draft-note.txt')
  writeFileSync(source, 'Notes to read later')
  const attach = (view, path) => view.evaluate(({ sessionId, path }) => {
    window.dispatchEvent(new CustomEvent('oyakata:attach-to-chat', { detail: { sessionId, paths: [path] } }))
  }, { sessionId, path })
  const savedAttachments = (view) => view.evaluate((id) => window.oyakata.draftAttachments(id), sessionId)
  const sentPathsFor = (draft) => {
    const folder = join(userData, 'sent-draft-attachments', basename(dirname(dirname(draft.path))))
    return existsSync(folder) ? readdirSync(folder).map((dir) => join(folder, dir, draft.name)) : []
  }

  // An input method can put the words it committed back in the box as the box is emptied, and the
  // next Enter, a moment later, would send them a second time. The same words that soon go once.
  const repeated = 'Only once, please.'
  const repeatedAsked = () => page.locator('.chat-user').filter({ hasText: repeated }).count()
  const repeatedAnswered = async () => (await page.locator('.chat-list').innerText()).split('Got it: ' + repeated).length - 1
  await box.fill(repeated)
  await box.press('Enter')
  const repeatedAt = Date.now()
  await until(async () => (await box.inputValue()) === '')
  await box.fill(repeated)
  await box.press('Enter')
  check('the same words entered again at once leave the box, not sent again', (await box.inputValue()) === '', await box.inputValue())
  await until(async () => (await repeatedAnswered()) === 1)
  // The answer comes as it is written; what was sent, once its conversation's file is read, a moment later.
  await until(async () => (await repeatedAsked()) === 1)
  // Twice the time the first took to be answered: a second one would be in by then.
  await page.waitForTimeout(Math.max(500, 2 * (Date.now() - repeatedAt)))
  // When it fails, what tells "sent twice" from "not sent yet": the counts, what waits in the app's queue, and how long it has been.
  const onceDetail = async () => JSON.stringify({
    asked: await repeatedAsked(), answered: await repeatedAnswered(), ms: Date.now() - repeatedAt,
    queued: await page.locator('.queued-message-row').allInnerTexts(), working: await page.locator('.composer .stop').count(),
  }) + ' ' + (await page.locator('.chat-list').innerText()).slice(-300)
  check('they reach the agent once', (await repeatedAsked()) === 1 && (await repeatedAnswered()) === 1, await onceDetail())
  // Sent again on purpose later, they go.
  await page.clock.fastForward(2_500)
  await box.fill(repeated)
  await box.press('Enter')
  check('the same words sent again later go again', await until(async () => (await repeatedAsked()) === 2 && (await repeatedAnswered()) === 2), (await page.locator('.chat-list').innerText()).slice(-300))
  await until(async () => (await page.locator('.chat-streaming').count()) === 0 && (await page.locator('.composer .stop').count()) === 0)
  // The same short words typed again on purpose, at once, go both times.
  const typedTwice = 'Yep'
  const typedTwiceAnswers = async () => (await page.locator('.chat-list').innerText()).split('Got it: ' + typedTwice + '.').length - 1
  await box.pressSequentially(typedTwice)
  await box.press('Enter')
  await until(async () => (await box.inputValue()) === '')
  await box.pressSequentially(typedTwice)
  await box.press('Enter')
  check('the same short words typed again at once go both times', await until(async () => (await typedTwiceAnswers()) === 2), (await page.locator('.chat-list').innerText()).slice(-300))
  await until(async () => (await page.locator('.chat-streaming').count()) === 0 && (await page.locator('.composer .stop').count()) === 0)

  // A sidebar drop works when the destination chat's composer is not mounted.
  await box.fill('Keep this draft')
  const sidebar = page.locator('section.side-section[aria-label="Sessions"]')
  const shellRow = sidebar.locator('.session[data-session-id="s_shell"]')
  const chatRow = sidebar.locator('.session[data-session-id="s_chat"]')
  await shellRow.click()
  await page.locator('.pane .tab.on', { hasText: 'Shell' }).waitFor()
  await page.locator('.chat').waitFor({ state: 'hidden' })
  await page.evaluate(() => {
    const input = document.createElement('input')
    input.id = 'sidebar-drop-file'
    input.type = 'file'
    input.hidden = true
    document.body.append(input)
  })
  await page.locator('#sidebar-drop-file').setInputFiles(source)
  const dragOn = (row, type) => row.evaluate((el, type) => {
    const dataTransfer = new DataTransfer()
    dataTransfer.items.add(document.querySelector('#sidebar-drop-file').files[0])
    return !el.dispatchEvent(new DragEvent(type, { dataTransfer, bubbles: true, cancelable: true }))
  }, type)
  check('a shell row does not accept a file drop into a chat', !(await dragOn(shellRow, 'dragover')))
  check('dragging a file onto a sidebar chat marks its row', await dragOn(chatRow, 'dragover') && await chatRow.getAttribute('data-file-drop') === 'true')
  const { x, y, width, height } = await chatRow.boundingBox()
  const rowShot = await app.evaluate(async ({ BrowserWindow }, area) => {
    const wc = BrowserWindow.getAllWindows()[0].webContents
    wc.invalidate()
    await new Promise((done) => setTimeout(done, 250))
    return (await wc.capturePage(area)).toPNG().toString('base64')
  }, { x: Math.floor(x), y: Math.floor(y), width: Math.ceil(width), height: Math.ceil(height) })
  writeFileSync(join(shotsDir, 'sidebar-chat-file-drop.png'), Buffer.from(rowShot, 'base64'))
  await dragOn(chatRow, 'drop')
  await page.locator('#sidebar-drop-file').evaluate((el) => el.remove())
  const dropped = page.getByRole('button', { name: 'Remove draft-note.txt', exact: true })
  await dropped.waitFor()
  check('dropping opens that chat and attaches without sending its draft', await box.inputValue() === 'Keep this draft' &&
    (await savedAttachments(page)).length === 1 &&
    await page.locator('.chat-user', { hasText: 'Keep this draft' }).count() === 0)
  await dropped.click()
  check('the dropped file can be removed from the draft', await until(async () => (await savedAttachments(page)).length === 0))
  await box.fill('')

  // A file of the file list dragged over the chat: attached in its middle and always over its message box,
  // even at the pane's edge; opened in a pane split off only near another edge (see fileDrop.tsx).
  writeFileSync(join(work, 'listed-note.txt'), 'From the list')
  await page.keyboard.press(command('Control+Shift+L'))
  const listedRow = page.locator('.right-side .file-row[data-path="listed-note.txt"]')
  await listedRow.waitFor()
  const chatPaneCount = await page.locator('.pane').count()
  // The system hands the page the file itself, with its place on the disk: one picked here is such a file.
  await page.evaluate(() => {
    const input = document.createElement('input')
    input.id = 'listed-drop-file'
    input.type = 'file'
    input.hidden = true
    document.body.append(input)
  })
  await page.locator('#listed-drop-file').setInputFiles(join(work, 'listed-note.txt'))
  await listedRow.evaluate((row) => {
    row.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: new DataTransfer() }))
    row.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: new DataTransfer() }))
  })
  const chatDropTarget = page.locator('.pane:has(.chat[data-session-id="s_chat"]) .file-drop-target')
  await chatDropTarget.waitFor()
  /** Over the chat's pane at a point, in shares of the target (or, with `onBox`, of the message box); with `drop`, let go there. */
  const overChat = (x, y, onBox = false, drop = false) => chatDropTarget.evaluate(async (target, [x, y, onBox, drop]) => {
    const r = (onBox ? target.closest('.pane').querySelector('.chat .composer') : target).getBoundingClientRect()
    const data = new DataTransfer()
    data.items.add(document.querySelector('#listed-drop-file').files[0])
    const event = (kind) => new DragEvent(kind, { bubbles: true, cancelable: true, dataTransfer: data, clientX: r.left + r.width * x, clientY: r.top + r.height * y })
    target.dispatchEvent(event('dragover'))
    await new Promise((drawn) => setTimeout(drawn, 60))
    const says = target.querySelector('.drop-zone, .chat-drop')?.textContent ?? null
    if (drop) target.dispatchEvent(event('drop'))
    return says
  }, [x, y, onBox, drop])
  check('a file of the list over the chat is attached in its middle', (await overChat(0.5, 0.4)) === 'Drop to attach')
  check('near the chat’s edge it opens beside it instead', (await overChat(0.95, 0.4)) === 'Open here')
  check('the chat’s edge is narrower than a tab’s', (await overChat(0.8, 0.4)) === 'Drop to attach')
  check('over the message box it is attached, even at the pane’s edge', (await overChat(0.99, 0.95, true)) === 'Drop to attach')
  await overChat(0.99, 0.95, true, true)
  await page.locator('#listed-drop-file').evaluate((el) => el.remove())
  const listedChip = page.getByRole('button', { name: 'Remove listed-note.txt', exact: true })
  check('dropped on the message box at the edge, it is attached and no pane is split', await listedChip.waitFor({ timeout: 10_000 }).then(() => true, () => false) && (await page.locator('.pane').count()) === chatPaneCount)
  check('and nothing is sent', await page.locator('.chat-user', { hasText: 'listed-note.txt' }).count() === 0)
  await listedChip.click()
  check('the attached file can be removed again', await until(async () => (await savedAttachments(page)).length === 0))
  await page.keyboard.press(command('Control+Shift+L'))
  await page.locator('.right-side').waitFor({ state: 'detached', timeout: 5_000 }).catch(() => {})
  await box.fill('')

  // A locally attached file can disappear while the same composer is still open.
  const moved = join(work, 'moved-note.txt')
  writeFileSync(moved, 'Use the saved copy')
  await attach(page, moved)
  await page.getByRole('button', { name: 'Remove moved-note.txt', exact: true }).waitFor()
  const movedDraft = (await savedAttachments(page)).find((file) => file.name === 'moved-note.txt')
  rmSync(moved)
  await box.fill('Read the moved file')
  await page.locator('.composer').getByRole('button', { name: 'Send', exact: true }).click()
  check('a file removed before restart reaches the agent through its saved copy', await until(() => {
    const prompt = existsSync(movedPrompt) ? readFileSync(movedPrompt, 'utf8') : ''
    return sentPathsFor(movedDraft).some((path) => prompt.includes(path) && existsSync(path) && readFileSync(path, 'utf8') === 'Use the saved copy')
  }, 30_000))
  check('the accepted file is removed from the draft', await until(() => !existsSync(movedDraft.path)))
  await turnEnded()

  const longPaste = 'First line\n' + '資料の行\n'.repeat(3000)
  const pasteText = (text, inline = false) => box.evaluate((el, { text, inline, mac }) => {
    const keys = { key: 'V', ctrlKey: !mac, metaKey: mac, shiftKey: true, bubbles: true }
    if (inline) el.dispatchEvent(new KeyboardEvent('keydown', keys))
    const clipboardData = new DataTransfer()
    clipboardData.setData('text/plain', text)
    const handled = !el.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }))
    if (inline) el.dispatchEvent(new KeyboardEvent('keyup', keys))
    return handled
  }, { text, inline, mac: process.platform === 'darwin' })
  check('a short text paste keeps the normal inline behavior', !(await pasteText('short example')))
  check('the alternate paste shortcut keeps long text inline', !(await pasteText(longPaste, true)))
  await box.fill('Existing draft')
  check('a long UTF-8 paste goes to an attachment', await pasteText(longPaste))
  const pasted = page.getByRole('button', { name: 'Remove pasted.txt', exact: true })
  await pasted.waitFor()
  const pastedDraft = (await savedAttachments(page)).find((file) => file.name === 'pasted.txt')
  check('clipboard text is saved intact with the existing draft', !!pastedDraft && !pastedDraft.image &&
    readFileSync(pastedDraft.path, 'utf8') === longPaste && await box.inputValue() === 'Existing draft')
  const { x: clipX, y: clipY, width: clipWidth, height: clipHeight } = await page.locator('.composer-box').boundingBox()
  const pasteShot = await app.evaluate(async ({ BrowserWindow }, area) => {
    const wc = BrowserWindow.getAllWindows()[0].webContents
    wc.invalidate()
    await new Promise((done) => setTimeout(done, 250))
    return (await wc.capturePage(area)).toPNG().toString('base64')
  }, { x: Math.floor(clipX), y: Math.floor(clipY), width: Math.ceil(clipWidth), height: Math.ceil(clipHeight) })
  writeFileSync(join(shotsDir, 'long-paste-attachment.png'), Buffer.from(pasteShot, 'base64'))
  await pasted.click()
  check('removing the attached paste clears its copy', await until(async () => (await savedAttachments(page)).length === 0))
  await box.fill('')

  const pastePicture = () => box.evaluate((el) => {
    const png = atob('iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAIAAAACUFjqAAAAEklEQVR4nGP4z8CAB+GTG8HSALfKY52fTcuYAAAAAElFTkSuQmCC')
    const clipboardData = new DataTransfer()
    clipboardData.items.add(new File([Uint8Array.from(png, (c) => c.charCodeAt(0))], 'clipboard.png', { type: 'image/png' }))
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }))
  })

  // Refuse the first queued picture once, before the agent receives it.
  writeFileSync(resumedInputs, '')
  await box.fill('slow')
  await box.press('Enter')
  await page.locator('.chat-streaming').filter({ hasText: 'Thinking for a long while' }).waitFor()
  await pastePicture()
  await page.locator('.composer-attachments img').waitFor()
  const queuedTexts = page.locator('.queued-message-row .chat-sent-text')
  await box.press(command('Control+Enter'))
  await queuedTexts.first().waitFor()
  await box.fill('Describe the picture')
  await box.press(command('Control+Enter'))
  await queuedTexts.nth(1).waitFor()
  await app.evaluate(({ ipcMain }, id) => {
    const channel = 'stream:send'
    const send = ipcMain._invokeHandlers.get(channel)
    ipcMain.removeHandler(channel)
    ipcMain.handle(channel, (event, session, text, files, ...rest) => {
      if (session !== id || !files?.length) return send(event, session, text, files, ...rest)
      ipcMain.removeHandler(channel)
      ipcMain.handle(channel, send)
      return false
    })
  }, sessionId)
  const queuePictures = async (stage) => {
    const chat = page.locator('.chat[data-session-id="s_chat"]')
    await chat.screenshot({ path: join(shotsDir, 'chat-queue-' + stage + '.png') })
    const previous = await chat.evaluate((el) => {
      const before = el.style.maxWidth
      el.style.maxWidth = '390px'
      return before
    })
    try {
      await chat.screenshot({ path: join(shotsDir, 'chat-queue-' + stage + '-narrow.png') })
    } finally {
      await chat.evaluate((el, width) => { el.style.maxWidth = width }, previous)
    }
  }
  await page.locator('.composer .stop').click()
  await resumeQueue.waitFor()
  check('a refused picture stays ahead of the next message with a reason and a way to resume',
    await page.locator('.composer-note', { hasText: 'The message could not be sent.' }).isVisible() &&
    (await queuedTexts.allTextContents()).join('|') === 'Attachments (1)|Describe the picture')
  await queuePictures('refused')
  await resumeQueue.click()
  const bothReplies = await until(async () => {
    const log = await page.locator('.chat-list').innerText()
    const picture = '(with 1 image). This reply came in pieces.'
    const answer = 'Got it: Describe the picture. This reply came in pieces.'
    return log.split(picture).length === 2 && log.split(answer).length === 2 &&
      !await resumeQueue.isVisible() && !await queuedTexts.count()
  })
  await turnEnded()
  const delivered = readFileSync(resumedInputs, 'utf8')
  check('resuming delivers the picture and the next message once each, in order', delivered === '1:\n0:Describe the picture\n', delivered)
  check('both replies appear and the queue clears', bothReplies, (await page.locator('.chat-list').innerText()).slice(-260))
  await queuePictures('resumed')

  // Unsent files and pasted images are restored from snapshots, even if the original is gone.
  await attach(page, source)
  await box.waitFor()
  await pastePicture()
  const attachments = page.locator('.composer-attachments .attachment')
  check('a file and clipboard image are copied into the draft', await until(async () => (await attachments.count()) === 2))
  await box.fill('Read the attached draft')
  const copies = await savedAttachments(page)
  const draftFile = copies.find((a) => a.name === 'draft-note.txt')
  const draftImage = copies.find((a) => a.image)
  check('the file copy contains the selected bytes', !!draftFile && readFileSync(draftFile.path, 'utf8') === 'Notes to read later')
  rmSync(source)

  const oversized = join(work, 'oversized.bin')
  writeFileSync(oversized, '')
  truncateSync(oversized, 20 * 1024 * 1024 + 1)
  check('the draft store refuses an oversized file', await page.evaluate(({ sessionId, oversized }) =>
    window.oyakata.addDraftAttachment(sessionId, { path: oversized }), { sessionId, oversized }) === null)

  const agedSource = join(work, 'expired.txt')
  writeFileSync(agedSource, 'Old draft')
  const oldCopy = await page.evaluate(({ sessionId, agedSource }) =>
    window.oyakata.addDraftAttachment(sessionId, { path: agedSource }), { sessionId, agedSource })
  const eightDaysAgo = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000)
  utimesSync(oldCopy.path, eightDaysAgo, eightDaysAgo)
  await app.close()
  app = await launch()
  const again = await app.firstWindow()
  const restored = again.locator('.chat[data-session-id="s_chat"]')
  const restoredBox = restored.locator('.composer textarea')
  check('the unsent text, file and image return after restarting the app', await until(async () =>
    await restoredBox.inputValue() === 'Read the attached draft' &&
    await restored.locator('.composer-attachments .attachment-name').innerText() === 'draft-note.txt' &&
    await restored.locator('.composer-attachments img').count() === 1))
  check('a draft past its expiry is removed from disk', !existsSync(oldCopy.path))
  await captureWindow(app, join(shotsDir, 'chat-restored-draft-attachments.png'))

  // When a send fails after preparation, its copy is discarded and the draft stays available.
  const unsentCopy = await again.evaluate(({ sessionId, id }) => window.oyakata.prepareDraftAttachment(sessionId, id),
    { sessionId, id: draftFile.id })
  await again.evaluate(({ sessionId, id }) => window.oyakata.finishDraftSend(sessionId, [id], false),
    { sessionId, id: unsentCopy.id })
  check('a failed send discards its prepared copy and retains the draft', !existsSync(unsentCopy.path) && existsSync(draftFile.path))

  // The file is still readable at the path given to the agent after the draft has been cleared.
  // Drafts may have loaded before the restarted agent is ready to receive a message.
  await restored.getByRole('button', { name: 'Send', exact: true }).click({ timeout: 40_000 })
  check('the restored image reaches the agent', await until(async () =>
    (await restored.locator('.chat-list').innerText()).includes('Read the attached draft (with 1 image)'), 30_000),
    (await restored.locator('.composer').innerText()).slice(-250))
  check('accepted attachments are removed from the draft store', await until(async () =>
    (await savedAttachments(again)).length === 0 && !existsSync(draftFile.path) && !existsSync(draftImage.path)))
  check('a distinct sent copy preserves the original filename and bytes',
    sentPathsFor(draftFile).some((path) => existsSync(path) && readFileSync(path, 'utf8') === 'Notes to read later'))

  // Pasted pictures reach the agent as they were pasted: not encoded again, scaled or turned. A
  // see-through PNG, a JPEG that says in its EXIF to be turned, and a photo of 4000 by 3000.
  await until(async () => (await restored.locator('.chat-list').innerText()).includes('This reply came in pieces.'), 30_000)
  const received = () => (existsSync(imagesLog) ? readFileSync(imagesLog, 'utf8').split('\n').filter(Boolean) : [])
  const picturesBefore = received().length
  const pastedPictures = await restoredBox.evaluate(async (el) => {
    const draw = async (width, height, type) => {
      const canvas = new OffscreenCanvas(width, height)
      const g = canvas.getContext('2d')
      g.fillStyle = 'rgba(200, 40, 40, 0.5)'
      g.fillRect(0, 0, width / 2, height)
      g.fillStyle = '#2060c0'
      g.fillRect(width / 2, 0, width / 4, height / 2)
      return new Uint8Array(await (await canvas.convertToBlob({ type, quality: 0.9 })).arrayBuffer())
    }
    // An EXIF block with one entry, orientation 6 (turn right), put after the JPEG's start mark.
    const exif = [0xff, 0xe1, 0, 34, 69, 120, 105, 102, 0, 0, 77, 77, 0, 42, 0, 0, 0, 8, 0, 1, 1, 18, 0, 3, 0, 0, 0, 1, 0, 6, 0, 0, 0, 0, 0, 0]
    const plain = await draw(800, 600, 'image/jpeg')
    const turned = new Uint8Array([...plain.subarray(0, 2), ...exif, ...plain.subarray(2)])
    const pictures = [
      ['image/png', await draw(640, 480, 'image/png')],
      ['image/jpeg', turned],
      ['image/jpeg', await draw(4000, 3000, 'image/jpeg')],
    ]
    const clipboardData = new DataTransfer()
    const sent = []
    for (const [type, bytes] of pictures) {
      clipboardData.items.add(new File([bytes], 'clipboard', { type }))
      const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
      sent.push(type + ' ' + [...digest].map((b) => b.toString(16).padStart(2, '0')).join(''))
    }
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }))
    return sent.sort()
  })
  check('three pasted pictures are attached', await until(async () => (await restored.locator('.composer-attachments img').count()) === 3))
  await restoredBox.fill('Keep these pictures as they are')
  await restored.getByRole('button', { name: 'Send', exact: true }).click()
  const arrived = () => received().slice(picturesBefore).sort()
  await until(() => arrived().length === 3, 30_000)
  check('the agent gets each pasted picture byte for byte, with its own type',
    arrived().join() === pastedPictures.join(), JSON.stringify({ pasted: pastedPictures, arrived: arrived() }))
  await until(async () => (await savedAttachments(again)).length === 0)

  // Two large pictures, each small enough to go in the message, together longer than one line to the
  // session host may be: they arrive whole, and the session goes on.
  const largeBefore = received().length
  const largePictures = ['large-1.png', 'large-2.png'].map((name) => {
    const bytes = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), randomBytes(8 * 1024 * 1024)])
    writeFileSync(join(work, name), bytes)
    return `image/png ${createHash('sha256').update(bytes).digest('hex')}`
  })
  for (const name of ['large-1.png', 'large-2.png']) await attach(again, join(work, name))
  check('two large pictures are attached', await until(async () => (await restored.locator('.composer-attachments .attachment').count()) === 2))
  await restoredBox.fill('Look at both large pictures')
  await restored.getByRole('button', { name: 'Send', exact: true }).click()
  await until(() => received().length === largeBefore + 2, 30_000)
  check('two large pictures in one message reach the agent whole', received().slice(largeBefore).sort().join() === largePictures.sort().join(),
    JSON.stringify(received().slice(largeBefore)))
  check('and it answers them', await until(async () => (await restored.locator('.chat-list').innerText()).includes('Got it: Look at both large pictures (with 2 image). This reply came in pieces'), 30_000))
  await until(async () => (await savedAttachments(again)).length === 0)

  // A picture over the size the chat puts in a message is said as it is attached, on its chip and
  // under the box: it reaches the agent by its path, for the agent to open, not as the picture.
  const bigPicture = join(work, 'big-picture.png')
  writeFileSync(bigPicture, Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(10 * 1024 * 1024)]))
  await attach(again, bigPicture)
  check('a picture over 10 MB says, before it is sent, that it goes by its path', await until(async () =>
    (await restored.locator('.composer-note', { hasText: 'big-picture.png is over 10 MB, so Claude gets its file path, not the picture.' }).count()) === 1))
  check('and its chip is marked with the reason', await until(async () =>
    /^Over 10 MB: Claude gets its file path, not the picture\n/.test(await restored.locator('.composer-attachments .attachment.warn').getAttribute('title').catch(() => '') ?? '')))
  const picturesBeforeBig = received().length
  await restoredBox.fill('Open the big picture')
  await restored.getByRole('button', { name: 'Send', exact: true }).click()
  check('the agent gets the big picture by its path, not as a picture', await until(async () =>
    /Got it: [^\n]*big-picture\.png\s*Open the big picture\. This reply came in pieces/.test(await restored.locator('.chat-list').innerText()), 30_000) &&
    received().length === picturesBeforeBig)
  check('the note goes with the picture', await until(async () => (await restored.locator('.composer-note', { hasText: 'over 10 MB' }).count()) === 0))
  await until(async () => (await savedAttachments(again)).length === 0)

  // A pasted file too large to keep says why it was not attached.
  await restoredBox.evaluate((el) => {
    const clipboardData = new DataTransfer()
    clipboardData.items.add(new File([new Uint8Array(20 * 1024 * 1024 + 1)], 'clipboard', { type: 'image/png' }))
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }))
  })
  check('a pasted file over 20 MB says why it is not attached', await until(async () =>
    (await restored.locator('.composer-note', { hasText: 'A pasted file over 20 MB cannot be attached' }).count()) === 1))
  check('and nothing is attached for it', (await restored.locator('.composer-attachments li').count()) === 0)

  await attach(again, agedSource)
  const remove = restored.getByRole('button', { name: 'Remove expired.txt' })
  await remove.waitFor()
  const removed = (await savedAttachments(again)).find((file) => file.name === 'expired.txt')
  await remove.click()
  check('removing the attachment also deletes its draft copy', await until(() => !existsSync(removed.path)))
  await attach(again, agedSource)
  await remove.waitFor()
  const closed = (await savedAttachments(again)).find((file) => file.name === 'expired.txt')
  again.on('dialog', (dialog) => void dialog.accept())
  // The handed-off session can have the same title. Name the selected tab before using its
  // sidebar action so it is the session that actually owns this draft.
  const title = 'Draft attachments session'
  const selectedTab = again.locator('.pane .tab.on')
  await selectedTab.dblclick()
  const rename = selectedTab.getByRole('textbox', { name: 'Session name' })
  await rename.fill(title)
  await rename.press('Enter')
  await again.locator('.sidebar .session').getByText(title, { exact: true }).hover()
  await again.getByRole('button', { name: 'Remove ' + title, exact: true }).click()
  check('stopping and removing the session deletes its draft copies', await until(() => !existsSync(closed.path)))
} finally {
  await app.close().catch(() => {})
  previewServer?.close()
}
console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
