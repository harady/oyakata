// End-to-end check of chat-only Codex sessions: Codex run through `codex app-server` (JSON-RPC
// over its standard input and output), with no terminal. Drives a build of the app with
// Playwright, hidden like layout.e2e.mjs.
//
// No real agent is started: the Codex command is set to a small stand-in (written below) that
// answers the app-server's requests the way Codex does and writes its conversation file (in a
// temporary CODEX_HOME). It answers a message with a reply written in pieces; asks to run a
// command for "run"; asks a question for "ask"; and holds its reply for "slow" until stopped.
//
//   pnpm build && pnpm e2e codex-chat-only

import { _electron as electron, chromium } from 'playwright-core'
import { createRequire } from 'node:module'
import { execFileSync, spawn } from 'node:child_process'
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { rootArgs, tempFolder } from './testData.mjs'
import { command, mac, shownKeys } from './commandKey.mjs'
import { captureWindow } from './captureWindow.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const repo = resolve(appDir, '../..')
const shotsDir = join(repo, '.scratch', 'e2e')
mkdirSync(shotsDir, { recursive: true })
const userData = tempFolder()
const codexHome = join(userData, 'codex-home')
const local = join(userData, 'local')
const worktree = join(userData, 'worktree')
const work = join(local, 'project')
const destination = join(worktree, 'project')
const helperFolder = join(userData, 'helper')
const callerUrl = join(userData, 'caller-url')
mkdirSync(helperFolder)
mkdirSync(work, { recursive: true })
const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', '-c', 'commit.gpgSign=false', ...args], { cwd, windowsHide: true, encoding: 'utf8' }).trim()
writeFileSync(join(work, 'tracked.txt'), 'example\n')
git(local, 'init', '-b', 'main')
git(local, 'add', 'project/tracked.txt')
git(local, 'commit', '-m', 'Fixture')
git(local, 'worktree', 'add', '-b', 'feature', worktree)
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const argsLog = join(userData, 'args.log')
const sentLog = join(userData, 'sent.log')
const badResume = join(userData, 'bad-resume')
const activeOnRead = join(userData, 'thread-active')
const releaseFollowUps = join(userData, 'release-follow-ups')
const finishFirstCompaction = join(userData, 'finish-first-compaction')
const finishFailedCompaction = join(userData, 'finish-failed-compaction')
const finishLimit = join(userData, 'finish-limit')
const networkBack = join(userData, 'network-back')
const commandGo = join(userData, 'command-go')
const finishLookup = join(userData, 'finish-lookup')
const finishIndex = join(userData, 'finish-index')
const finishHello = join(userData, 'finish-hello')
const finishOrdinaryCompactPrompt = join(userData, 'finish-ordinary-compact-prompt')
const finishRecordedChanges = join(userData, 'finish-recorded-changes')
const hooksKnown = join(userData, 'hooks-known.json')
const finishHelper = join(userData, 'finish-helper')
const finishLongTests = join(userData, 'finish-long-tests')
const finishRest = join(userData, 'finish-rest')
const recordSlow = join(userData, 'record-slow')
const sendThirdApproval = join(userData, 'send-third-approval')
const sendFourthApproval = join(userData, 'send-fourth-approval')
const sendHeldApproval = join(userData, 'send-held-approval')
// An administrator's requirements, while the file is there; without it, a Codex that does not know the request.
const requirements = join(userData, 'requirements.json')
const ordinaryCompactPrompt = '/compact is a command I want to learn about'
const usageReset = Math.floor(Date.now() / 1000) + 7 * 24 * 60 * 60
const THREAD = '0a0b0c0d-1111-7222-8333-944455566677'
const FORK = '0a0b0c0d-1111-7222-8333-944455566678'
const REWOUND = '0a0b0c0d-1111-7222-8333-944455566679'
const EDITED = '0a0b0c0d-1111-7222-8333-944455566681'
const SIDE = '0a0b0c0d-1111-7222-8333-944455566680'
const rejectEphemeral = join(userData, 'reject-ephemeral')
// While this is there, the conversation reads back as Codex leaves one whose turn failed (a usage
// limit): systemError, until a turn starts again.
const errorOnRead = join(userData, 'thread-system-error')
const permissionMethod = 'item/permissions/requestApproval'
const requestedAccess = {
  network: { enabled: true },
  fileSystem: {
    read: [join(work, 'reference')],
    write: null,
    entries: [{ access: 'write', path: { type: 'path', path: join(work, 'output') } }],
  },
}

const fake = join(userData, 'fake-codex.mjs')
const codexCommand = process.platform === 'win32' ? `node "${fake}"` : `node '${fake}'`
writeFileSync(
  fake,
  `import { appendFileSync, copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
const args = process.argv.slice(2)
appendFileSync(${JSON.stringify(argsLog)}, JSON.stringify(args) + '\\n')
if (args.join(' ') === 'login status') {
  console.log('Logged in using ChatGPT')
  process.exit(0)
}
// Started in a terminal (Continue in terminal): it only says how it was started.
if (!args.includes('app-server')) {
  console.log('terminal codex ' + args.join(' '))
  setInterval(() => {}, 1000)
}
const dir = join(process.env.CODEX_HOME, 'sessions', '2026', '11', '30')
mkdirSync(dir, { recursive: true })
const rollout = (id) => join(dir, 'rollout-2026-11-30T09-00-00-' + id + '.jsonl')
let threadId = process.cwd() === ${JSON.stringify(helperFolder)} ? randomUUID() : '${THREAD}'
let file = rollout(threadId)
const record = (payload, at = Date.now()) => appendFileSync(file, JSON.stringify({ timestamp: new Date(at).toISOString(), type: 'response_item', payload }) + '\\n')
const recordEvent = (payload) => appendFileSync(file, JSON.stringify({ timestamp: new Date().toISOString(), type: 'event_msg', payload }) + '\\n')
const out = (o) => process.stdout.write(JSON.stringify(o) + '\\n')
const rateLimits = (usedPercent) => ({ limitId: 'codex', primary: { usedPercent, windowDurationMins: 10080, resetsAt: ${usageReset} }, secondary: null })
let n = 0
let turn = null
let previousDiffTurn = null
let held = null
let cutBySteer = false
let compactions = 0
const asked = new Map()
const waitForSignal = async (file) => {
  while (!existsSync(file)) await new Promise((r) => setTimeout(r, 50))
}
const reply = async (text, waitAfterOpening, plan = false) => {
  // A process number is given again, and the chat shows a record of one name once.
  const item = 'msg_' + randomUUID()
  for (const [index, w] of text.split(/(?<= )/).entries()) {
    out({ method: plan ? 'item/plan/delta' : 'item/agentMessage/delta', params: { threadId, turnId: turn, itemId: item, delta: w } })
    // Keep the opening words on screen until the streaming check has seen them.
    if (waitAfterOpening && index === 1) await waitForSignal(waitAfterOpening)
    else await new Promise((r) => setImmediate(r))
  }
  record({ type: 'message', role: 'assistant', id: plan ? null : item, content: [
    { type: 'output_text', text: plan ? '<proposed_plan>\\n' + text + '\\n</proposed_plan>' : text },
  ] })
  recordEvent({ type: 'token_count', info: { last_token_usage: { total_tokens: 24000 }, model_context_window: 100000 } })
  out({ method: 'account/rateLimits/updated', params: { rateLimits: rateLimits(35) } })
  const done = turn
  turn = null
  recordEvent({ type: 'task_complete', turn_id: done })
  out({ method: 'turn/completed', params: { threadId, turn: { id: done, status: 'completed', error: null } } })
}
let rest = ''
if (args.includes('app-server')) process.stdin.setEncoding('utf8').on('data', async (d) => {
  rest += d
  let i
  while ((i = rest.indexOf('\\n')) >= 0) {
    const m = JSON.parse(rest.slice(0, i))
    rest = rest.slice(i + 1)
    appendFileSync(${JSON.stringify(sentLog)}, JSON.stringify({ ...m, processCwd: process.cwd() }) + '\\n')
    if (m.method === 'initialize') out({ id: m.id, result: { userAgent: 'stand-in/0.172.0 (fixtures)' } })
    else if (m.method === 'configRequirements/read') out(existsSync(${JSON.stringify(requirements)}) ? { id: m.id, result: { requirements: JSON.parse(readFileSync(${JSON.stringify(requirements)}, 'utf8')) } } : { id: m.id, error: { code: -32600, message: 'Invalid request: unknown variant' } })
    else if (m.method === 'account/read') out({ id: m.id, result: { account: { type: 'chatgpt' } } })
    else if (m.method === 'account/rateLimits/read') out({ id: m.id, result: { rateLimits: rateLimits(10) } })
    else if (m.method === 'thread/start' || m.method === 'thread/resume') {
      if (process.env.OYAKATA_SESSION_ID === 's_codex') writeFileSync(${JSON.stringify(callerUrl)}, process.env.OYAKATA_CLI_URL)
      if (m.method === 'thread/resume') {
        threadId = m.params.threadId
        file = rollout(threadId)
      }
      if (m.method === 'thread/resume' && m.params.cwd !== ${JSON.stringify(work)} && existsSync(${JSON.stringify(badResume)})) {
        await new Promise((r) => setTimeout(r, 350))
        out({ id: m.id, result: { thread: { id: threadId, cwd: ${JSON.stringify(work)} } } })
      } else {
        const sandbox = { 'workspace-write': 'workspaceWrite', 'read-only': 'readOnly', 'danger-full-access': 'dangerFullAccess' }
        out({ id: m.id, result: { thread: { id: threadId, cwd: m.params.cwd }, model: 'stand-in', sandbox: { type: sandbox[m.params.sandbox] ?? 'workspaceWrite' }, approvalPolicy: m.params.approvalPolicy ?? 'on-request' } })
      }
    } else if (m.method === 'thread/read') {
      const active = turn || existsSync(${JSON.stringify(activeOnRead)})
      const status = m.params.threadId !== threadId ? 'notLoaded' : active ? 'active' : existsSync(${JSON.stringify(errorOnRead)}) ? 'systemError' : 'idle'
      out({ id: m.id, result: { thread: { id: m.params.threadId, cwd: process.cwd(), modelProvider: 'stand-in', status: { type: status } } } })
    } else if (m.method === 'hooks/list') {
      out({ id: m.id, result: { data: [{ cwd: m.params.cwds[0], hooks: existsSync(${JSON.stringify(hooksKnown)}) ? JSON.parse(readFileSync(${JSON.stringify(hooksKnown)}, 'utf8')) : [], warnings: [], errors: [] }] } })
    } else if (m.method === 'config/batchWrite') {
      writeFileSync(${JSON.stringify(hooksKnown)}, readFileSync(${JSON.stringify(hooksKnown)}, 'utf8').replace('modified', 'trusted'))
      out({ id: m.id, result: {} })
    } else if (m.method === 'config/read') {
      out({ id: m.id, result: { config: { mcp_servers: { sample: { enabled: true } } } } })
    } else if (m.method === 'thread/fork') {
      const source = rollout(m.params.threadId)
      if (m.params.ephemeral) {
        const ephemeral = !existsSync(${JSON.stringify(rejectEphemeral)})
        threadId = '${SIDE}'
        out({ id: m.id, result: { thread: { id: threadId, ephemeral, path: ephemeral ? null : rollout(threadId) }, model: m.params.model, modelProvider: 'stand-in', sandbox: { type: 'readOnly' }, approvalPolicy: 'never' } })
        continue
      }
      if (m.params.beforeTurnId) {
        const lines = readFileSync(source, 'utf8').trimEnd().split('\\n')
        const at = lines.findIndex((line) => {
          const { type, payload } = JSON.parse(line)
          return type === 'event_msg' && payload.type === 'task_started' && payload.turn_id === m.params.beforeTurnId
        })
        if (at < 0) {
          out({ id: m.id, error: { code: -32602, message: 'Unknown rewind turn.' } })
          continue
        }
        threadId = existsSync(rollout('${REWOUND}')) ? '${EDITED}' : '${REWOUND}'
        file = rollout(threadId)
        writeFileSync(file, lines.slice(0, at).map((line) => line + '\\n').join(''))
      } else {
        threadId = '${FORK}'
        file = rollout(threadId)
        copyFileSync(source, file)
      }
      out({ id: m.id, result: { thread: { id: threadId, cwd: m.params.cwd, forkedFromId: m.params.threadId } } })
    } else if (m.method === 'thread/compact/start') {
      compactions++
      if (compactions === 2) {
        out({ id: m.id, error: { code: -32600, message: 'Compaction rejected by the server.' } })
        continue
      }
      out({ id: m.id, result: {} })
      turn = 'compact-' + ++n
      out({ method: 'turn/started', params: { threadId, turn: { id: turn, status: 'inProgress' } } })
      const compactingTurn = turn
      const fails = compactions === 3
      const finish = () => {
        turn = null
        if (!fails) appendFileSync(file, JSON.stringify({ type: 'compacted', payload: { message: '', replacement_history: [] } }) + '\\n')
        out({ method: 'turn/completed', params: { threadId, turn: { id: compactingTurn, status: fails ? 'failed' : 'completed', error: fails ? { message: 'Compaction failed during the turn.' } : null } } })
      }
      const signal = fails ? ${JSON.stringify(finishFailedCompaction)} : ${JSON.stringify(finishFirstCompaction)}
      void waitForSignal(signal).then(finish)
    } else if (m.method === 'thread/backgroundTerminals/terminate') {
      out({ id: m.id, result: { terminated: m.params.processId === 'p-bg' } })
      out({ method: 'item/completed', params: { threadId, turnId: 'bg-turn', item: { type: 'commandExecution', id: 'exec-bg', processId: 'p-bg', source: 'unifiedExecStartup', command: 'watch tests', commandActions: [{ type: 'unknown', command: 'watch tests' }], status: 'failed', exitCode: -1, aggregatedOutput: 'tick 1\\nstopped' } } })
    } else if (m.method === 'turn/interrupt') {
      out({ id: m.id, result: {} })
      if (held) {
        clearTimeout(held)
        held = null
        recordEvent({ type: 'task_complete', turn_id: turn })
        out({ method: 'turn/completed', params: { threadId, turn: { id: turn, status: 'interrupted', error: null } } })
        turn = null
      }
    } else if (m.method === 'turn/steer') {
      if (!turn || turn !== m.params.expectedTurnId) {
        out({ id: m.id, error: { code: -32602, message: 'The active turn did not match.' } })
        continue
      }
      const text = m.params.input.filter((x) => x.type === 'text').map((x) => x.text).join('')
      record({ type: 'message', role: 'user', id: 'steer-' + randomUUID() + '-' + m.id, content: [{ type: 'input_text', text }] })
      out({ id: m.id, result: { turnId: turn } })
      if (cutBySteer) {
        // Codex leaves the reply it was writing there, tells of no end of it, and answers the message.
        cutBySteer = false
        out({ method: 'item/started', params: { threadId, turnId: turn, item: { type: 'userMessage', id: 'taken-' + m.id, content: [] } } })
        void reply('Changed course.')
      }
    } else if (m.method === 'turn/start') {
      turn = randomUUID()
      n++
      rmSync(${JSON.stringify(errorOnRead)}, { force: true })
      const text = m.params.input.filter((x) => x.type === 'text').map((x) => x.text).join('')
      const lateStart = text === 'late start answer'
      const started = { id: m.id, result: { turn: { id: turn, status: 'inProgress' } } }
      if (!lateStart) out(started)
      out({ method: 'turn/started', params: { threadId, turn: { id: turn, status: 'inProgress' } } })
      if (threadId === '${SIDE}') {
        out({ method: 'item/completed', params: { threadId, turnId: turn, item: { type: 'agentMessage', text: 'Side answer only', phase: 'final_answer' } } })
        out({ method: 'turn/completed', params: { threadId, turn: { id: turn, status: 'completed' } } })
        continue
      }
      if (text === 'hello') {
        out({ method: 'configWarning', params: { summary: 'Machine settings' } })
        out({ method: 'warning', params: { threadId, message: 'Machine settings' } })
        out({ method: 'warning', params: { threadId: 'other', message: 'Another chat' } })
        out({ method: 'warning', params: { message: 'Machine warning' } })
        for (let i = 0; i < 2; i++) out({ method: 'warning', params: { threadId, message: 'The catalog is using cached data.' } })
        out({ method: 'configWarning', params: { summary: 'The project configuration includes an unknown catalog option. Check the spelling of the option in the project settings before refreshing the index.', path: join(process.cwd(), '.codex', 'config.toml') } })
      }
      if (text === 'hello') appendFileSync(file, JSON.stringify({ type: 'turn_context', payload: { model: 'stand-in' } }) + '\\n')
      recordEvent({ type: 'task_started', turn_id: turn })
      const images = m.params.input.filter((x) => x.type === 'localImage').length
      // The preceding turn was minutes ago. Let the next turn start before the file has its prompt.
      if (text === 'slow') await waitForSignal(${JSON.stringify(recordSlow)})
      // The turn ID stays unique when a new stand-in resumes the conversation.
      record({ type: 'message', role: 'user', id: 'u-' + turn, content: [{ type: 'input_text', text }] }, text === 'rest' ? Date.now() - 120_000 : undefined)
      if (text === 'Change the accent color') {
        const itemId = 'edit-color'
        const patch = '*** Begin Patch\\n*** Update File: colors.js\\n@@\\n-const accent = "gray"\\n+const accent = "teal"\\n*** End Patch'
        record({ type: 'custom_tool_call', name: 'exec', call_id: itemId, input: 'text(await tools.apply_patch(' + JSON.stringify(patch) + '))' })
        const changes = [{ path: 'colors.js', kind: { type: 'update', move_path: null }, diff: '@@ -1 +1 @@\\n-const accent = "gray"\\n+const accent = "teal"\\n' }]
        out({ method: 'item/started', params: { threadId, turnId: turn, item: { id: itemId, type: 'fileChange', changes } } })
        asked.set(itemId, 'edit-color')
        out({ method: 'item/fileChange/requestApproval', id: itemId, params: { threadId, turnId: turn, itemId } })
      } else if (lateStart) {
        await reply('Got it: ' + text)
        out(started)
      } else if (text === 'Check both catalogs') {
        const tools = [['lookup', 'search'], ['index', 'sync']]
        for (const [id, tool] of tools) {
          record({ type: 'function_call', call_id: id, name: 'mcp__catalog__' + tool, arguments: '{}' })
          out({ method: 'item/started', params: { threadId, turnId: turn, item: { type: 'mcpToolCall', id, server: 'catalog', tool } } })
        }
        const report = (itemId, message) => out({ method: 'item/mcpToolCall/progress', params: { threadId, turnId: turn, itemId, message } })
        report('lookup', 'Reading page 1')
        report('index', 'Indexing 6 of 12')
        report('lookup', 'Reading page 2')
        await waitForSignal(${JSON.stringify(finishLookup)})
        const end = (id) => out({ method: 'item/completed', params: { threadId, turnId: turn, item: { type: 'mcpToolCall', id } } })
        end('lookup')
        report('lookup', 'Already finished')
        await waitForSignal(${JSON.stringify(finishIndex)})
        end('index')
        for (const [call_id] of tools) record({ type: 'function_call_output', call_id, output: 'Done' })
        await reply('Both catalogs are ready.')
      } else if (text === 'Show recorded changes') {
        const note = (diff, thread = threadId) => out({ method: 'turn/diff/updated', params: { threadId: thread, turnId: turn, diff } })
        const added = (path, value) => [
          'diff --git a/' + path + ' b/' + path, 'new file mode 100644',
          '--- /dev/null', '+++ b/' + path, '@@ -0,0 +1 @@', '+' + value, '',
        ].join('\\n')
        note(added('outdated.txt', 'Earlier part of the turn'))
        const mode = ['diff --git a/mode only.sh b/mode only.sh', 'old mode 100644', 'new mode 100755', ''].join('\\n')
        const rename = ['diff --git a/a/old name.txt b/new name.txt', 'similarity index 100%', 'rename from a/old name.txt', 'rename to new name.txt', ''].join('\\n')
        const empty = ['diff --git a/empty file.txt b/empty file.txt', 'new file mode 100644', 'index 0000000..e69de29', ''].join('\\n')
        const deleted = ['diff --git a/deleted.txt b/deleted.txt', 'deleted file mode 100644', 'index e69de29..0000000', ''].join('\\n')
        const copy = ['diff --git a/source.txt b/copy.txt', 'similarity index 100%', 'copy from source.txt', 'copy to copy.txt', ''].join('\\n')
        note(added('recorded notes.txt', 'A recorded change') + added('recorded second.txt', 'The second file') + mode + rename + empty + deleted + copy)
        note(added('other thread.txt', 'From another conversation'), 'different-thread')
        previousDiffTurn = turn
        await waitForSignal(${JSON.stringify(finishRecordedChanges)})
        await reply('Here are the changes I recorded for this turn.')
      } else if (text === 'Edit two files') {
        // The whole diff, from the top of the repository, as codex-cli 0.177.3 reports it.
        const top = (name) => 'project/' + name
        writeFileSync('undo one.txt', 'first\\nagent\\nlast\\n')
        writeFileSync('undo new.txt', 'made\\n')
        out({ method: 'turn/diff/updated', params: { threadId, turnId: turn, diff: [
          'diff --git a/' + top('undo one.txt') + ' b/' + top('undo one.txt'), '--- a/' + top('undo one.txt'), '+++ b/' + top('undo one.txt'), '@@ -1,3 +1,3 @@', ' first', '-middle', '+agent', ' last',
          'diff --git a/' + top('undo new.txt') + ' b/' + top('undo new.txt'), 'new file mode 100644', 'index 0000000000000000000000000000000000000000..c5f1b8eaf85917b894fea0c18c228e380290308a', '--- /dev/null', '+++ b/' + top('undo new.txt'), '@@ -0,0 +1 @@', '+made', '',
        ].join('\\n') } })
        await reply('Two files edited.')
      } else if (text === 'Report an oversized diff') {
        out({ method: 'turn/diff/updated', params: { threadId, turnId: turn, diff: 'Earlier readable snapshot.' } })
        out({ method: 'turn/diff/updated', params: { threadId, turnId: turn, diff: 'x'.repeat(4_200_000) } })
        await reply('The latest snapshot was too large.')
      } else if (text === 'No files need changing' && previousDiffTurn) {
        out({ method: 'turn/diff/updated', params: { threadId, turnId: previousDiffTurn, diff: 'A stale snapshot.' } })
        await reply('No edits in this turn.')
      } else if (text === 'lose the network') {
        // As Codex says a request failed and it will try again, until the network is back.
        out({ method: 'error', params: { threadId, turnId: turn, willRetry: true, error: { message: 'Reconnecting... 2/5', codexErrorInfo: 'other', additionalDetails: null } } })
        await waitForSignal(${JSON.stringify(networkBack)})
        // Back, it runs a command before it writes a word.
        out({ method: 'item/started', params: { threadId, turnId: turn, item: { type: 'commandExecution', id: 'exec-net', processId: 'p-net', source: 'agent', command: 'node --version', commandActions: [{ type: 'unknown', command: 'node --version' }], status: 'inProgress', cwd: process.cwd(), aggregatedOutput: null, exitCode: null, durationMs: null } } })
        await waitForSignal(${JSON.stringify(commandGo)})
        await reply('Back online.')
      } else if (text === 'the network is gone') {
        // As Codex ends a turn once it has stopped trying to reconnect.
        const error = { message: 'stream disconnected before completion', codexErrorInfo: { responseTooManyFailedAttempts: { httpStatusCode: null } }, additionalDetails: null }
        const done = turn
        turn = null
        recordEvent({ type: 'task_complete', turn_id: done })
        out({ method: 'turn/completed', params: { threadId, turn: { id: done, status: 'failed', error } } })
      } else if (text === 'nobody signed in') {
        // As codex-cli 0.177.3 ends a turn when nobody signed in to it.
        const error = { message: 'unexpected status 401 Unauthorized: Missing bearer or basic authentication in header, url: https://api.openai.com/v1/responses, cf-ray: example', codexErrorInfo: { httpConnectionFailed: { httpStatusCode: 401 } }, additionalDetails: null }
        out({ method: 'error', params: { threadId, turnId: turn, willRetry: false, error } })
        const done = turn
        turn = null
        recordEvent({ type: 'task_complete', turn_id: done })
        out({ method: 'turn/completed', params: { threadId, turn: { id: done, status: 'failed', error } } })
      } else if (text === 'hit limit') {
        await waitForSignal(${JSON.stringify(finishLimit)})
        // As codex-cli 0.177.3 ends a turn its usage limit stops: it says its limits first, here
        // the five-hour one used up and resetting a few seconds from now, and the turn fails.
        const resetsAt = Math.ceil(Date.now() / 1000) + 3
        out({ method: 'account/rateLimits/updated', params: { rateLimits: { limitId: 'codex', primary: { usedPercent: 100, windowDurationMins: 300, resetsAt }, secondary: { usedPercent: 40, windowDurationMins: 10080, resetsAt: ${usageReset} }, rateLimitReachedType: 'rate_limit_reached' } } })
        const error = { message: 'You’ve hit your usage limit. Try again later.', codexErrorInfo: 'usageLimitExceeded', additionalDetails: null }
        out({ method: 'error', params: { threadId, turnId: turn, willRetry: false, error } })
        const done = turn
        turn = null
        recordEvent({ type: 'task_complete', turn_id: done })
        out({ method: 'turn/completed', params: { threadId, turn: { id: done, status: 'failed', error } } })
      } else if (text === 'long tests') {
        // A command the turn waits for, printing as it runs, as codex-cli 0.177.3 sends it: its call
        // is in the conversation's file, its item has the call's ID.
        record({ type: 'function_call', name: 'shell_command', call_id: 'exec-long', arguments: JSON.stringify({ command: 'npm test', workdir: process.cwd() }) })
        out({ method: 'item/started', params: { threadId, turnId: turn, item: { type: 'commandExecution', id: 'exec-long', processId: 'p-long', source: 'agent', command: 'npm test', commandActions: [{ type: 'unknown', command: 'npm test' }], status: 'inProgress', cwd: process.cwd(), aggregatedOutput: null, exitCode: null, durationMs: null } } })
        let ran = 0
        const ticking = setInterval(() => out({ method: 'item/commandExecution/outputDelta', params: { threadId, turnId: turn, itemId: 'exec-long', delta: 'test ' + ++ran + ' passed\\n' } }), 300)
        await waitForSignal(${JSON.stringify(finishLongTests)})
        clearInterval(ticking)
        out({ method: 'item/completed', params: { threadId, turnId: turn, item: { type: 'commandExecution', id: 'exec-long', processId: 'p-long', source: 'agent', command: 'npm test', commandActions: [{ type: 'unknown', command: 'npm test' }], status: 'completed', aggregatedOutput: 'all ' + ran + ' passed', exitCode: 0 } } })
        record({ type: 'function_call_output', call_id: 'exec-long', output: 'Exit code: 0\\nOutput:\\nall ' + ran + ' passed' })
        await reply('The tests pass.')
      } else if (text === 'background') {
        // As codex-cli 0.173.0 sends them: a command left running, and an agent it starts, whose
        // turn names the turn it came from and whose words are not the chat's.
        const item = (phase, value, thread = threadId, turnId = turn) => out({ method: 'item/' + phase, params: { threadId: thread, turnId, item: value } })
        item('started', { type: 'commandExecution', id: 'exec-bg', processId: 'p-bg', source: 'unifiedExecStartup', command: 'watch tests', commandActions: [{ type: 'unknown', command: 'watch tests' }], status: 'inProgress' })
        out({ method: 'item/commandExecution/outputDelta', params: { threadId, turnId: turn, itemId: 'exec-bg', delta: 'tick 1\\n' } })
        // Codex waits a few seconds for a command before it goes on without it.
        await new Promise((r) => setTimeout(r, 2500))
        const agent = { type: 'subAgentActivity', agentThreadId: 'agent-thread-1', agentPath: '/root/helper' }
        item('started', { ...agent, id: 'call-1', kind: 'started' })
        out({ method: 'turn/started', params: { threadId: 'agent-thread-1', turn: { id: 'agent-turn-1', rootTurnId: turn, status: 'inProgress' } } })
        out({ method: 'item/agentMessage/delta', params: { threadId: 'agent-thread-1', turnId: 'agent-turn-1', itemId: 'msg-agent', delta: 'Words of the helper' } })
        item('completed', { type: 'agentMessage', id: 'msg-agent', text: 'Words of the helper', phase: 'final_answer' }, 'agent-thread-1', 'agent-turn-1')
        await waitForSignal(${JSON.stringify(finishHelper)})
        out({ method: 'turn/completed', params: { threadId: 'agent-thread-1', turn: { id: 'agent-turn-1', rootTurnId: turn, status: 'completed', error: null } } })
        item('started', { ...agent, id: 'done-1', kind: 'completed' })
        await reply('Started them.')
      } else if (text === 'review two changes') {
        out({ method: 'item/started', params: { threadId, turnId: turn, item: { type: 'subAgentActivity', id: 'edit-child', kind: 'started', agentThreadId: 'edit-thread', agentPath: '/root/editor' } } })
        asked.set('first-command', 'first')
        asked.set('second-change', 'second')
        out({ method: 'item/commandExecution/requestApproval', id: 'first-command', params: { threadId, turnId: turn, itemId: 'cmd', command: 'echo first', reason: 'Check the first command' } })
        out({ method: 'item/fileChange/requestApproval', id: 'second-change', params: { threadId: 'edit-thread', turnId: turn, itemId: 'patch', reason: 'Check the second change' } })
        await waitForSignal(${JSON.stringify(sendThirdApproval)})
        asked.set('later-command', 'later')
        out({ method: 'item/commandExecution/requestApproval', id: 'later-command', params: { threadId, turnId: turn, itemId: 'later', command: 'echo later', reason: 'Check the later command' } })
        await waitForSignal(${JSON.stringify(sendHeldApproval)})
        asked.set('held-change', 'last')
        out({ method: 'item/fileChange/requestApproval', id: 'held-change', params: { threadId, turnId: turn, itemId: 'patch-h', reason: 'Check the held change' } })
        await waitForSignal(${JSON.stringify(sendFourthApproval)})
        asked.set('fourth-change', 'fourth')
        out({ method: 'item/fileChange/requestApproval', id: 'fourth-change', params: { threadId, turnId: turn, itemId: 'patch-2', reason: 'Check the fourth change' } })
      } else if (text === 'run' || text === 'skip command' || text === 'give a long reason') {
        asked.set(100 + n, 'run')
        out({ method: 'item/commandExecution/requestApproval', id: 100 + n, params: { kind: 'command', threadId, turnId: turn, itemId: 'exec-' + turn, startedAtMs: 1, command: 'echo hi > c.txt', cwd: text === 'skip command' ? join(process.cwd(), 'src') : process.cwd(), reason: text === 'run' ? 'Do you want to write the greeting to c.txt?' : text === 'skip command' ? null : ('The greeting goes in c.txt, for the next step to read it from there. '.repeat(30) + 'Write it now?'), availableDecisions: ['accept', 'cancel'] } })
      } else if (text === 'save rule') {
        const prefix = ['git', 'status']
        asked.set('save-rule', 'save-rule')
        out({ method: 'item/commandExecution/requestApproval', id: 'save-rule', params: {
          kind: 'command', threadId, turnId: turn, itemId: 'status', startedAtMs: 1, command: 'git status --short',
          cwd: process.cwd(), proposedExecpolicyAmendment: prefix,
          availableDecisions: ['accept', { acceptWithExecpolicyAmendment: { execpolicy_amendment: prefix } }, 'cancel'],
        } })
      } else if (text === 'use a server tool' || text === 'fill in a form') {
        const tool = text === 'use a server tool'
        const id = tool ? 'mcp-tool' : 'mcp-form'
        asked.set(id, id)
        out({ method: 'mcpServer/elicitation/request', id, params: { threadId, turnId: turn, serverName: 'notes', environmentId: null, mode: 'form',
          _meta: tool ? { codex_approval_kind: 'mcp_tool_call', persist: ['session', 'always'], tool_name: 'add_note', tool_params: { text: 'Buy milk' } } : null,
          message: tool ? 'Allow the notes MCP server to run tool "add_note"?' : 'Which color?',
          requestedSchema: { type: 'object', properties: tool ? {} : { color: { type: 'string', enum: ['Red', 'Blue'] } } } } })
      } else if (text === 'open a page' || text === 'sign in to a site') {
        const link = text === 'open a page'
        const id = link ? 'mcp-link' : 'mcp-sign-in'
        asked.set(id, id)
        const params = link ? { mode: 'url', _meta: null, message: 'Confirm on the page.', url: 'https://notes.example/confirm?id=1', elicitationId: 'e1' }
          : { mode: 'form', _meta: { codex_approval_kind: 'browser_auth', origin: 'https://example.com', fields: [{ id: 'password', type: 'password' }] }, message: 'Sign in.', requestedSchema: { type: 'object', properties: { user: { type: 'string' } } } }
        out({ method: 'mcpServer/elicitation/request', id, params: { threadId, turnId: turn, serverName: 'notes', environmentId: null, ...params } })
        // A kind of request the app does not know.
        if (!link) out({ method: 'item/ask/inANewWay', id: 'new-way', params: { threadId, turnId: turn } })
      } else if (text === 'retry once' || text === 'stop retry') {
        const params = { kind: 'command', threadId, turnId: turn, itemId: 'cmd-' + turn, startedAtMs: 1,
          command: 'echo sample', cwd: process.cwd(), environmentId: null, availableDecisions: ['accept', 'cancel'] }
        const id = 'initial-' + turn
        asked.set(id, { params })
        out({ method: 'item/commandExecution/requestApproval', id, params })
      } else if (text === 'ask') {
        asked.set('q' + n, 'ask')
        out({ method: 'item/tool/requestUserInput', id: 'q' + n, params: { threadId, turnId: turn, itemId: 'ask-1', isBlocking: true, questions: [{ id: 'color', header: 'Color', question: 'Which color?', isOther: true, isSecret: false, options: [{ label: 'Red', description: 'r' }, { label: 'Blue', description: 'b' }] }] } })
      } else if (text === 'hold for follow-ups') {
        const timer = setInterval(() => {
          if (!existsSync(${JSON.stringify(releaseFollowUps)})) return
          clearInterval(timer)
          void reply('The current turn is done.')
        }, 50)
      } else if (text === 'allow access' || text === 'deny access' || text === 'stale access') {
        asked.set(text, text)
        out({ id: text, method: '${permissionMethod}', params: {
          threadId, turnId: text === 'stale access' ? 'old-turn' : turn, itemId: 'permissions-1',
          environmentId: null, startedAtMs: 1, cwd: ${JSON.stringify(work)},
          reason: 'Read the reference and save the result', permissions: ${JSON.stringify(requestedAccess)},
        } })
      } else if (text === 'rest') {
        // It rests in its turn, as the sleep tool of persistent mode says it, then goes on.
        const rest = { type: 'sleep', id: 'sleep-1', durationMs: 600000 }
        out({ method: 'item/started', params: { threadId, turnId: turn, item: rest } })
        await waitForSignal(${JSON.stringify(finishRest)})
        out({ method: 'item/completed', params: { threadId, turnId: turn, item: rest } })
        await reply('Rested and went on.')
      } else if (text === 'Map the steps for a new search filter') {
        await reply('Index the filters and test the results.', undefined, true)
      } else if (text === 'write at length') {
        // Told by a clock a little behind the one its message was recorded by: it still stands below that message.
        out({ method: 'item/started', params: { threadId, turnId: turn, item: { type: 'agentMessage', id: 'msg_cut', text: '', startedAtMs: Date.now() - 20 } } })
        out({ method: 'item/agentMessage/delta', params: { threadId, turnId: turn, itemId: 'msg_cut', delta: 'The first half of a long' } })
        cutBySteer = true
      } else if (text === 'slow') {
        out({ method: 'item/agentMessage/delta', params: { threadId, turnId: turn, itemId: 'msg_slow', delta: 'Thinking for a long while' } })
        held = setTimeout(() => {}, 600_000)
      } else {
        if (text === ${JSON.stringify(ordinaryCompactPrompt)}) await waitForSignal(${JSON.stringify(finishOrdinaryCompactPrompt)})
        await reply('Got it: ' + text + (images ? ' (with ' + images + ' image)' : '') + '. This reply came in pieces.',
          text === 'hello' ? ${JSON.stringify(finishHello)} : undefined)
      }
    } else if (m.id !== undefined && asked.has(m.id)) {
      const was = asked.get(m.id)
      asked.delete(m.id)
      if (was.params) {
        // Codex 0.179 retries outside the sandbox with another request for the same command item.
        if (m.result?.decision !== 'accept') throw new Error('Expected approval for the sandboxed command')
        const id = 'retry-' + turn
        asked.set(id, 'retry')
        out({ method: 'item/commandExecution/requestApproval', id, params: { ...was.params,
          startedAtMs: 2, approvalId: randomUUID(), reason: 'command failed; retry without sandbox?' } })
        out({ method: 'serverRequest/resolved', params: { threadId, requestId: m.id } })
        continue
      }
      if (was === 'edit-color') {
        record({ type: 'custom_tool_call_output', call_id: m.id, output: 'Script failed: declined' })
        out({ method: 'item/completed', params: { threadId, turnId: turn, item: { id: m.id, type: 'fileChange', status: 'declined' } } })
        await reply('Edit decision: ' + m.result?.decision + '.')
      }
      if (was === 'retry') await reply('Retry decision: ' + m.result?.decision + '.')
      if (was === 'run') await reply('Command decision: ' + m.result?.decision + '.')
      if (was.startsWith('mcp-')) await reply('The server heard: ' + m.result?.action + '.')
      if (was === 'save-rule') await reply('Received the rule decision.')
      if (was === 'last') await reply('Reviewed the requests.')
      if (was === 'ask') await reply('You chose ' + (m.result?.answers?.color?.answers ?? []).join(', ') + '.')
      if (was.endsWith(' access')) await reply('Received the decision.')
    }
  }
})
`,
)

const initialState = {
  version: 2,
  chosenPermissions: true,
  sessions: [{ id: 's_codex', vendor: 'codex', cwd: work, title: 'Codex chat only', createdAt: 1, view: 'chat', chatOnly: true }],
  workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: 's_codex' } },
    { id: 'wb_away', name: 'Away', layout: { kind: 'pane', id: 'p_away', sessionId: null } }],
  activeWorkbenchId: 'wb_main',
  settings: { commands: { codex: codexCommand } },
}
writeFileSync(join(userData, 'state.json'), JSON.stringify(initialState))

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
// Only the rows near the view are drawn: a chat's whole history is read by scrolling it from the top
// down, and the view is left at its end, following it again.
const wholeHistory = (list) =>
  list.evaluate(async (el) => {
    const drawn = () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
    let text = ''
    el.scrollTop = 0
    el.dispatchEvent(new Event('scroll'))
    for (let i = 0; i < 400; i++) {
      await drawn()
      text += `${el.innerText}\n`
      if (el.scrollTop + el.clientHeight >= el.scrollHeight - 1) break
      el.scrollTop += Math.max(100, Math.round(el.clientHeight * 0.8))
      el.dispatchEvent(new Event('scroll'))
    }
    el.scrollTop = el.scrollHeight
    el.dispatchEvent(new Event('scroll'))
    await drawn()
    return text
  })
const sent = () => (existsSync(sentLog) ? readFileSync(sentLog, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : [])
// The short-lived usage reader also starts app-server, with the client version "0".
const appServers = () => sent().filter((m) => m.method === 'initialize' && m.params.clientInfo.version !== '0').length
const settled = (page) => until(async () => (await page.locator('.chat-streaming').count()) === 0 && (await page.locator('.composer .stop').count()) === 0)

async function checkBackgroundApprovals(app, page) {
  // Start a background chat as the CLI does, with no explicit permission mode. Its two pending
  // requests should still be there when the person switches to its tab.
  const chip = page.locator('.pane .permission-chip')
  const started = await fetch(readFileSync(callerUrl, 'utf8'), {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ args: ['session', 'new', '--agent', 'codex', '--view', 'chat', '--cwd', helperFolder, '--name', 'Review helper', '--message', 'review two changes'] }),
  }).then((r) => r.json())
  check('the CLI says which mode the new chat was given', started.ok && started.message.includes('(Codex, Workspace)'), started.message)
  check('the helper starts in that workspace mode', await until(() => sent().some((m) => m.method === 'thread/start' && m.params.cwd === helperFolder && m.params.sandbox === 'workspace-write' && m.params.approvalPolicy === 'on-request')))
  const hasDecision = (id) => sent().find((m) => m.id === id && m.result?.decision)
  const helperTab = page.locator('.pane .tab', { hasText: 'Review helper' })
  check('its approval is pending while the caller stays visible', await until(async () =>
    (await page.evaluate(() => window.oyakata.pendingApprovals())).some((r) => r.reason?.includes('Check the first command'))) && !await helperTab.evaluate((el) => el.classList.contains('on')))
  await helperTab.click()
  const approvalCard = page.locator('.composer .approval')
  await approvalCard.filter({ hasText: 'Check the first command' }).waitFor()
  check('both decisions wait for a person in the background chat', !hasDecision('first-command') && !hasDecision('second-change') && await chip.innerText() === 'Workspace')
  await approvalCard.getByRole('button', { name: 'Review pending requests' }).click()
  const reviewed = approvalCard.getByRole('listitem')
  check('only the child edit names its author in the batch', await reviewed.first().locator('.prompt-source').count() === 0 &&
    (await reviewed.last().locator('.prompt-source').allTextContents()).join() === 'editor')
  check('the batch shows each command or change before asking for consent', await reviewed.count() === 2 &&
    (await reviewed.first().innerText()).includes('echo first') && (await reviewed.last().innerText()).includes('Check the second change'))
  check('each request in the batch is headed as its own card is', (await reviewed.first().innerText()).startsWith('Codex wants to use Shell') &&
    (await reviewed.last().innerText()).includes('wants to use'), JSON.stringify(await reviewed.allInnerTexts()))
  await captureWindow(app, join(shotsDir, 'codex-pending-approval.png'))
  writeFileSync(sendThirdApproval, '')
  check('a request arriving during review is held separately', await until(() => page.evaluate(() =>
    window.oyakata.pendingApprovals().then((open) => open.some((r) => r.followingApprovals?.some((item) => item.detail.includes('echo later')))))) &&
    await reviewed.count() === 2)
  await approvalCard.getByRole('button', { name: 'Allow listed requests (2)', exact: true }).click()
  await approvalCard.filter({ hasText: 'Check the later command' }).waitFor()
  check('the batch only approves the two listed requests', await until(() => hasDecision('first-command')?.result.decision === 'accept' &&
    hasDecision('second-change')?.result.decision === 'accept') && !hasDecision('later-command'))
  // Full access chosen as the turn runs: the request shown still waits for the person, who saw it
  // under Workspace; what the turn asks after that is allowed as it comes.
  const serverCount = appServers()
  // Where an administrator allows no full access, it is not taken, and the person is still asked.
  writeFileSync(requirements, JSON.stringify({ allowedApprovalPolicies: ['on-request'], allowedSandboxModes: ['read-only', 'workspace-write'], allowedPermissionProfiles: null }))
  await chip.click()
  await page.locator('.options-menu').getByRole('menuitemradio', { name: /Full access/ }).click()
  await until(() => sent().some((m) => m.method === 'configRequirements/read'))
  writeFileSync(sendHeldApproval, '')
  const heldAsk = () => page.evaluate(() => window.oyakata.pendingApprovals().then((open) => open.flatMap((r) => [r, ...(r.followingApprovals ?? [])]).find((r) => r.detail.includes('Check the held change'))?.id))
  check('full access an administrator refuses allows nothing', await until(async () => !!(await heldAsk())) && !hasDecision('held-change'))
  check('and is not said to come with the next turn', await until(async () => !(await page.getByText('Next turn: Full access', { exact: true }).count())))
  check('and the chat says that it is not allowed', await until(() => page.locator('.chat-notice', { hasText: 'Your organization’s settings do not allow Full access.' }).isVisible()))
  rmSync(requirements)
  await chip.click()
  await page.locator('.options-menu').getByRole('menuitemradio', { name: /Full access/ }).click()
  await page.getByText('Next turn: Full access', { exact: true }).waitFor()
  check('changing permissions keeps the shown request for review in the same chat',
    appServers() === serverCount && !hasDecision('later-command') &&
    await approvalCard.filter({ hasText: 'Check the later command' }).isVisible() &&
    !await page.locator('.composer').getByText(/answer it in the terminal/i).count())
  writeFileSync(sendFourthApproval, '')
  check('a request that comes after full access was chosen is allowed for the rest of the turn',
    await until(() => hasDecision('fourth-change')?.result.decision === 'accept') && !hasDecision('later-command') &&
    !await approvalCard.filter({ hasText: 'Check the fourth change' }).count())
  check('the chat says why it was allowed', await until(() =>
    page.locator('.chat-notice', { hasText: 'Allowed, as full access was turned on' }).isVisible()))
  check('a decision without a message field offers no denial reason', !(await approvalCard.getByRole('button', { name: 'Decline with reason' }).count()))
  await approvalCard.getByRole('button', { name: 'No', exact: true }).click()
  check('the remaining request receives its own decision', await until(() => hasDecision('later-command')?.result.decision === 'decline'))
  await approvalCard.filter({ hasText: 'Check the held change' }).getByRole('button', { name: 'No', exact: true }).click()
  check('and so does the one kept for the person', await until(() => hasDecision('held-change')?.result.decision === 'decline'))
}

async function checkAdoptedHandoff() {
  const data = join(userData, 'adopted')
  mkdirSync(data)
  const stateFile = join(data, 'state.json')
  // The caller may delegate workspace access. The child is still created without --permission.
  const caller = { ...initialState.sessions[0], chosenPermission: 'workspace-write', launch: { permission: 'workspace-write' } }
  writeFileSync(stateFile, JSON.stringify({ ...initialState, sessions: [caller] }))
  const session = () => JSON.parse(readFileSync(stateFile, 'utf8')).sessions[0]
  const host = () => JSON.parse(readFileSync(join(data, 'session-host.json'), 'utf8')).pid
  const env = { ...process.env, OYAKATA_USER_DATA: data, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', CODEX_HOME: codexHome }
  const port = 9700 + Math.floor(Math.random() * 500)
  // Use the debugging port so closing this app does not make the driver kill its retained host.
  const retained = spawn(electronPath, [appDir, ...rootArgs, `--remote-debugging-port=${port}`], {
    env: { ...env, OYAKATA_KEEP_SESSIONS: '1' },
    stdio: 'ignore',
    windowsHide: true,
  })
  let browser, reopened
  try {
    if (!(await until(async () => {
      browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`, { timeout: 900 }).catch(() => null)
      return !!browser
    }, 30000))) throw new Error('Could not reach the app with a retained host')
    let first
    if (!(await until(() => first = browser.contexts()[0]?.pages().find((p) => !p.url().endsWith('previous.html')), 20000))) throw new Error('No first window')
    await first.waitForSelector('.chat')
    if (!(await until(() => session()?.vendorSessionId === THREAD && host()))) throw new Error('The original chat did not open')
    const hostPid = host()
    const starts = appServers()
    // Electron can exit before the renderer answers. Watch the app's process as it quits.
    void first.evaluate(() => window.oyakata.menuAction('quit')).catch(() => {})
    if (!(await until(() => retained.exitCode !== null || retained.signalCode !== null, 20000))) throw new Error('The first app did not quit')
    // The process has exited. Do not wait for the remote debugger's close handshake.
    void browser.close().catch(() => {})
    browser = null
    // Its last turn failed before the restart (a usage limit): Codex reads it back as systemError,
    // and a message from another session was held for it across the restart.
    const heldMail = '[Oyakata: a message held while its turn had failed]'
    writeFileSync(errorOnRead, '')
    writeFileSync(join(data, 'held-messages.json'), JSON.stringify({
      savedAt: Date.now(),
      messages: [{ to: caller.id, text: heldMail, id: 'held-after-error', at: Date.now() }],
    }))
    reopened = await electron.launch({ executablePath: electronPath, args: [appDir], env: { ...env, OYAKATA_KEEP_SESSIONS: '0' } })
    const page = await reopened.firstWindow()
    const dialog = page.getByRole('dialog', { name: 'Change working location' })
    const move = dialog.getByRole('button', { name: 'Move conversation' })
    await page.waitForSelector('.chat')
    check('a message held for a conversation whose turn failed goes in once the app takes it up',
      await until(() => sent().some((m) => m.method === 'turn/start' && m.params.threadId === THREAD &&
        m.params.input.some((item) => item.text?.includes(heldMail))), 30000) && host() === hostPid && appServers() === starts)
    await settled(page)
    await page.locator('.chat-list').getByText('first follow-up', { exact: true }).waitFor()
    const composer = page.locator('.composer textarea')
    await composer.press('ArrowUp')
    check('a reopened chat recalls its previous prompt from the conversation', await composer.inputValue() === 'first follow-up')
    await composer.fill('Continue the adopted chat')
    await composer.press('Enter')
    check('the adopted server can start another turn in the saved conversation',
      await until(() => sent().some((m) => m.method === 'turn/start' &&
        m.params.threadId === THREAD && m.params.input.some((item) => item.text === 'Continue the adopted chat'))) &&
      host() === hostPid && appServers() === starts)
    await page.locator('.chat-list').getByText('Got it: Continue the adopted chat. This reply came in pieces.', { exact: true }).waitFor()
    check('the adopted conversation is at rest again', await settled(page))
    await page.locator('.pane .tab.on, .pane .pane-title').first().click({ button: 'right' })
    await page.locator('.tab-menu').getByText('Change working location…').click()
    check('the restarted app takes up the same host and Codex server', await until(() => move.isEnabled()) && host() === hostPid && appServers() === starts)

    writeFileSync(activeOnRead, '')
    await move.click()
    check('the adopted server must report the conversation idle before moving', await until(() =>
      dialog.getByText('Wait for Codex to finish and try again.').isVisible()) && session()?.cwd === work && appServers() === starts)
    rmSync(activeOnRead)
    await move.click()
    check('an idle adopted conversation can move to its worktree', await until(() => session()?.cwd === destination && session()?.vendorSessionId === THREAD))
    check('the adopted thread was checked without loading turns', sent().some((m) =>
      m.method === 'thread/read' && m.params.threadId === THREAD && m.params.includeTurns === false))
    await dialog.waitFor({ state: 'hidden' })
    await checkBackgroundApprovals(reopened, page)
  } finally {
    if (browser) await browser.close().catch(() => {})
    if (retained.exitCode === null && retained.signalCode === null) retained.kill()
    if (reopened) await reopened.close().catch(() => {})
  }
}

// Room on the computer, for what the app sends at a limit's reset (see goOnTurns.ts).
const roomFile = join(userData, 'room.json')
writeFileSync(roomFile, JSON.stringify({ freeMB: 20_000, totalMB: 60_000, busy: 0.1 }))
const app = await electron.launch({
  executablePath: electronPath,
  args: [appDir],
  env: { ...process.env, OYAKATA_MOBILE_PORT: '0', OYAKATA_TEST_SYSTEM_ROOM: roomFile, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', CODEX_HOME: codexHome, OYAKATA_KEEP_SESSIONS: '0' },
})
const capture = (name) => captureWindow(app, join(shotsDir, name))
try {
  const page = await app.firstWindow()
  page.setDefaultTimeout(20000)
  await page.waitForSelector('.chat', { timeout: 40000 })
  check('it starts codex app-server, with no shell', await until(() => appServers() === 1))
  check('and opens a conversation in the session’s folder', await until(() => sent().some((m) => m.method === 'thread/start' && m.params.cwd === work)), JSON.stringify(sent()).slice(0, 300))
  const chip = page.locator('.pane .permission-chip')
  check('the chat shows the permissions its server reported on open', await until(async () => await chip.innerText() === 'Workspace'))
  check('it shows as a chat, with no terminal', (await page.locator('.pane .xterm:visible').count()) === 0)
  check('the conversation’s ID is kept', await until(() => JSON.parse(readFileSync(join(userData, 'state.json'), 'utf8')).sessions[0].vendorSessionId === THREAD))

  const box = page.locator('.composer textarea')
  const clipboard = () => app.evaluate(() => globalThis.oyakataTestClipboard)
  await app.evaluate(() => { globalThis.oyakataTestClipboard = 'existing clipboard' })
  await box.fill('A selected draft')
  await box.evaluate((el) => el.select())
  await box.press(command('Control+Shift+c'))
  check('the working directory shortcut leaves selected draft text alone', await clipboard() === 'existing clipboard' && await box.inputValue() === 'A selected draft')
  await box.fill('')
  await box.press(command('Control+Shift+c'))
  check('Ctrl+Shift+C in the chat copies the session’s working directory', await until(async () => await clipboard() === work))
  const contextMenu = page.getByRole('menu', { name: 'Context' })
  await box.fill('/status')
  await box.press('Enter')
  check('status opens the context details before the first turn', await until(() => contextMenu.isVisible()))
  check('status distinguishes unknown context from zero usage', await until(() => contextMenu.getByText('Context usage has not been reported yet').isVisible()))
  check('status did not send a turn', !sent().some((m) => m.method === 'turn/start'))
  await page.keyboard.press('Escape')
  // Finish the startup usage read before testing the session's distinct live update.
  const codexUsage = page.locator('footer.usage-bar .usage-vendor[data-vendor="codex"]')
  if (!(await until(async () => /Week\s*10%/.test(await codexUsage.innerText())))) throw new Error('The initial usage reading did not appear')
  await box.fill('hello')
  await box.press('Enter')
  check('a message starts a turn', await until(() => sent().some((m) => m.method === 'turn/start' && m.params.threadId === THREAD)))
  check('the opening words appear before the rest of the reply', await until(async () => {
    const partial = await page.locator('.chat-streaming').innerText()
    return partial.includes('Got it') && !partial.includes('This reply came in pieces.')
  }))
  writeFileSync(finishHello, '')
  // Read one render. Between two calls the streaming text can disappear before
  // the conversation file supplies the saved turn.
  check('then from the conversation file, once', await until(() => page.evaluate(() =>
    !document.querySelector('.chat-streaming') &&
    document.querySelector('.chat-list')?.innerText.includes('This reply came in pieces.') &&
    [...document.querySelectorAll('.chat-user')].some((row) => row.innerText.includes('hello')))))
  await page.waitForTimeout(500)
  const text = await page.locator('.chat-list').innerText()
  check('the reply is not shown twice', text.split('This reply came in pieces.').length === 2, text.slice(-300))
  const warnings = page.locator('.chat-warning')
  check('only this chat and project appear, each warning once', await until(async () =>
    await warnings.count() === 2 && await warnings.filter({ hasText: 'using cached data' }).count() === 1 && await warnings.filter({ hasText: 'project configuration' }).count() === 1))
  check('the full warning fits without horizontal scrolling', await warnings.last().evaluate((el) => el.scrollWidth <= el.clientWidth && el.innerText.includes('refreshing the index.')))
  const warningArea = await page.locator('.chat-list').boundingBox()
  if (warningArea) await captureWindow(app, join(shotsDir, 'codex-chat-warnings.png'), Object.fromEntries(Object.entries(warningArea).map(([key, n]) => [key, Math.round(n)])))
  const turnsBeforeRecall = sent().filter((m) => m.method === 'turn/start' || m.method === 'turn/steer').length
  await box.press('ArrowUp')
  check('Up recalls the previous prompt into an empty composer', await box.inputValue() === 'hello')
  check('recalling the prompt does not send it', sent().filter((m) => m.method === 'turn/start' || m.method === 'turn/steer').length === turnsBeforeRecall)
  await box.fill('draft in progress')
  await box.press('ArrowUp')
  check('Up leaves a draft already in the composer alone', await box.inputValue() === 'draft in progress')
  await box.fill('')
  await box.dispatchEvent('keydown', { key: 'ArrowUp', isComposing: true })
  check('Up does not recall a prompt while an input method is composing', await box.inputValue() === '')
  check('the usage bar shows its limits', await until(async () => /Week\s*35%/.test(await codexUsage.innerText())), await codexUsage.innerText().catch(() => 'none'))
  await settled(page)
  await box.fill('/status')
  await box.press('Enter')
  check('status shows the native conversation ID with a copy action', await until(() => contextMenu.getByRole('menuitem', { name: /Copy conversation ID/ }).getByText(THREAD, { exact: true }).isVisible()))
  check('status shows the current rate limit from the usage bar', await until(() => contextMenu.getByText('Week · 35% used').isVisible()))
  await page.screenshot({ path: join(shotsDir, 'codex-status.png') })
  await page.keyboard.press('Escape')

  await box.fill('Check both catalogs')
  await box.press('Enter')
  const run = page.locator('.chat-tool-run.running').last()
  await run.locator(':scope > summary').click()
  const calls = run.locator('.tool-run-calls .chat-tool')
  const progressOf = (name) => calls.filter({ hasText: name }).locator('.tool-progress')
  check('each running tool shows its own latest update', await until(async () =>
    await progressOf('catalog search').innerText() === 'Reading page 2' && await progressOf('catalog sync').innerText() === 'Indexing 6 of 12'))
  const area = await page.locator('.chat-list').boundingBox()
  if (area) await captureWindow(app, join(shotsDir, 'codex-mcp-progress.png'), Object.fromEntries(Object.entries(area).map(([key, n]) => [key, Math.round(n)])))
  writeFileSync(finishLookup, '')
  check('ending one call clears only its update before the log catches up', await until(async () =>
    await progressOf('catalog search').count() === 0 && await progressOf('catalog sync').isVisible()))
  writeFileSync(finishIndex, '')
  check('progress disappears when both calls finish', await until(async () =>
    await page.getByText('Both catalogs are ready.', { exact: true }).isVisible() && await page.locator('.tool-progress').count() === 0))
  await settled(page)

  const originalRollout = join(codexHome, 'sessions', '2026', '11', '30', 'rollout-2026-11-30T09-00-00-' + THREAD + '.jsonl')
  const originalBytes = readFileSync(originalRollout)
  const side = page.getByRole('region', { name: 'Side chat' })
  await box.fill('/side')
  await box.press('Enter')
  await side.getByRole('textbox', { name: 'Ask a side question' }).fill('Which sample was it?')
  await side.getByRole('button', { name: 'Ask', exact: true }).click()
  check('the answer appears in a separate side panel', await until(() => side.getByText('Side answer only', { exact: true }).isVisible()))
  const sideFork = sent().find(m => m.method === 'thread/fork' && m.params.ephemeral)
  const sideTurn = sent().find(m => m.method === 'turn/start' && m.params.threadId === SIDE)
  check('the fork uses the same model and a read-only sandbox with no approvals or configured MCP tools',
    sideFork?.params.threadId === THREAD && sideFork.params.model === 'stand-in' && sideFork.params.sandbox === 'read-only' &&
    sideFork.params.approvalPolicy === 'never' && sideFork.params.config.mcp_servers.sample.enabled === false &&
    sideFork.params.config['features.shell_tool'] === false && sideTurn?.params.sandboxPolicy.type === 'readOnly')
  check('the side question and answer never enter the original record or rendered conversation',
    originalBytes.equals(readFileSync(originalRollout)) && !(await page.locator('.chat-list').innerText()).includes('Side answer only') &&
    !sent().some(m => m.params?.threadId === THREAD && m.params.input?.some(input => input.text?.includes('Which sample was it?'))))
  await side.getByRole('textbox', { name: 'Ask a side question' }).fill('And the one after it?')
  await side.getByRole('button', { name: 'Ask', exact: true }).click()
  check('the next question is asked of the same fork', await until(async () => (await side.getByText('Side answer only', { exact: true }).count()) === 2) &&
    sent().filter(m => m.method === 'thread/fork' && m.params.ephemeral).length === 1)
  await capture('codex-side-question.png')
  await side.getByRole('button', { name: 'Start over' }).click()
  await side.locator('textarea').press('Escape')
  writeFileSync(rejectEphemeral, '')
  await box.fill('/side another question')
  await box.press('Enter')
  check('an unsupported fork sends no side turn and never falls back to the main chat', await until(() => side.getByRole('alert').isVisible()) &&
    sent().filter(m => m.method === 'turn/start' && m.params.threadId === SIDE).length === 2 &&
    !sent().some(m => m.params?.threadId === THREAD && m.params.input?.some(input => input.text?.includes('another question'))))
  check('the earlier fork is unsubscribed as another side chat starts', await until(() => sent().some(m => m.method === 'thread/unsubscribe' && m.params.threadId === SIDE)))
  await side.locator('textarea').fill('')
  await side.locator('textarea').press('Escape')
  rmSync(rejectEphemeral)

  const compactRequests = () => sent().filter((m) => m.method === 'thread/compact/start')
  const compacting = page.getByText('Compacting the session', { exact: true })
  const openCompact = async () => {
    await page.locator('.context-chip').click()
    await page.getByText('Compact the conversation', { exact: true }).click()
  }
  // Hold just the first start notice to simulate sending while the main process already knows
  // the thread is compacting but the composer has not learned it yet.
  await app.evaluate(({ BrowserWindow }) => {
    const contents = BrowserWindow.getAllWindows()[0].webContents
    const send = contents.send
    contents.send = function (channel, ...args) {
      if (channel === 'stream:event' && args[1]?.kind === 'compaction') {
        contents.send = send
        globalThis.releaseCompactionNotice = () => send.call(contents, channel, ...args)
      } else send.call(contents, channel, ...args)
    }
  })
  await box.fill('/compact')
  await box.press('Enter')
  check('the composer requests compaction for the thread', await until(() => compactRequests().length === 1 && compactRequests()[0].params.threadId === THREAD))
  check('the main process has the compaction before the composer sees it', await until(() => app.evaluate(() => typeof globalThis.releaseCompactionNotice === 'function')) && !(await compacting.isVisible()))
  const duringCompaction = 'Send when compaction is done'
  const received = () => sent().filter((m) => m.params?.input?.some((item) => item.text === duringCompaction))
  await box.fill(duringCompaction)
  await box.press('Enter')
  check('a message sent before the notice waits for compaction', await until(async () => (await box.inputValue()) === '') && received().length === 0)
  await app.evaluate(() => {
    globalThis.releaseCompactionNotice?.()
    delete globalThis.releaseCompactionNotice
  })
  check('progress is shown for the compaction', await until(() => compacting.isVisible()))
  await openCompact()
  await capture('codex-chat-compacting.png')
  check('a repeated request does not start a second compaction', compactRequests().length === 1)
  check('the command is not sent as text', !sent().some((m) => m.params?.input?.some((x) => x.text === '/compact')))
  check('it is not left waiting to appear in the conversation', (await page.locator('.chat-sent-text').filter({ hasText: '/compact' }).count()) === 0)
  writeFileSync(finishFirstCompaction, '')
  check('progress clears when the compaction ends', await until(async () => !(await compacting.isVisible())))
  const completed = page.locator('.chat-list .chat-compaction')
  check('the completed compaction is shown once', await until(async () => (await completed.count()) === 1 && (await completed.innerText()) === 'Session compacted'))
  check('the queued message starts a normal turn after compaction', await until(() => received()[0]?.method === 'turn/start'))
  check('its reply is shown', await until(async () => (await page.locator('.chat-list').innerText()).includes(`Got it: ${duringCompaction}`)))
  await settled(page)
  check('the queued message was sent exactly once', received().length === 1)

  await openCompact()
  check('the context ring requests the same operation', await until(() => compactRequests().length === 2))
  const compactAlert = page.locator('.chat-list [role="alert"]')
  check('a rejected request shows why', await until(async () => (await compactAlert.innerText()).includes('Compaction rejected by the server.')))
  check('a rejected request clears progress', !(await compacting.isVisible()))
  await openCompact()
  check('an accepted compaction shows progress before it fails', await until(() => compacting.isVisible()))
  writeFileSync(finishFailedCompaction, '')
  check('an accepted but failed compaction shows why', await until(async () => (await compactAlert.innerText()).includes('Compaction failed during the turn.')))
  check('a failed turn clears progress too', !(await compacting.isVisible()))

  await box.fill(ordinaryCompactPrompt)
  await box.press('Enter')
  check('a prompt starting with /compact and more words is still a message', await until(() => sent().some((m) => m.method === 'turn/start' && m.params.input.some((item) => item.text === ordinaryCompactPrompt))))
  const working = page.locator('.chat-list .chat-working')
  const recordedPrompt = page.locator('.chat-list').getByText(ordinaryCompactPrompt, { exact: true })
  check('after reading that prompt from history, the chat shows normal progress', await until(async () => {
    return (await recordedPrompt.isVisible()) && (await working.innerText()).includes('Thinking')
  }))
  writeFileSync(finishOrdinaryCompactPrompt, '')
  await settled(page)

  const allow = page.locator('.composer .approval').filter({ hasText: 'wants to use' })
  for (const [prompt, button, decision] of [['run', 'Yes', 'accept'], ['skip command', 'No', 'decline']]) {
    await box.fill(prompt)
    await box.press('Enter')
    await allow.waitFor()
    check('an ordinary command offers only Yes and No', (await allow.getByRole('button').allInnerTexts()).join('|') === 'Yes|No')
    // Yes with Enter in the empty message box, once the card shows that it would. The other runs in another folder.
    if (button === 'Yes') {
      await allow.locator('.approval-yes kbd').waitFor()
      check('the reason for a command stands beside it, and the frame holds the command alone', (await allow.locator('.approval-why').innerText()) === 'Reason: Do you want to write the greeting to c.txt?' &&
        (await allow.locator('.approval-detail').innerText()) === 'echo hi > c.txt')
      await captureWindow(app, join(shotsDir, 'codex-reason.png'))
      await box.press('Enter')
    } else {
      await page.waitForTimeout(900)
      await box.press('Enter')
      await page.waitForTimeout(300)
      check('a command for another folder is not answered by Enter', await allow.isVisible() && (await allow.locator('kbd').count()) === 0)
      await allow.getByRole('button', { name: button, exact: true }).click()
    }
    check('an ordinary command receives ' + decision, await until(async () =>
      (await page.locator('.chat-list').innerText()).includes('Command decision: ' + decision + '.')))
    await settled(page)
  }

  // A long reason in a low pane scrolls in its own place: the command and the buttons stay in view,
  // and Enter waits until all of it has been on screen.
  const whyFits = (card) => card.evaluate((el) => {
    const why = el.querySelector('.approval-why')
    const yes = el.querySelector('.approval-yes, .primary').getBoundingClientRect()
    const frame = el.querySelector('.approval-detail').getBoundingClientRect()
    const r = el.getBoundingClientRect()
    return { cut: why.scrollHeight > why.clientHeight + 2, why: why.clientHeight, yes: yes.height > 0 && yes.top >= r.top && yes.bottom <= Math.min(r.bottom, innerHeight), command: frame.top >= r.top && frame.bottom <= r.bottom, whole: el.scrollHeight <= el.clientHeight + 1 }
  })
  const sized = (height) => app.evaluate(({ BrowserWindow }, height) => {
    const w = BrowserWindow.getAllWindows()[0]
    const [width, was] = w.getContentSize()
    w.setMinimumSize(200, 200)
    w.setContentSize(width, height)
    return was
  }, height)
  const wasHigh = await sized(395)
  await box.fill('give a long reason')
  await box.press('Enter')
  await allow.waitFor()
  await until(async () => (await page.locator('.pane').first().boundingBox()).height < 345)
  const low = await whyFits(allow)
  check('in a low pane a long reason scrolls, with the command and Yes in view', low.cut && low.yes && low.command && low.whole, JSON.stringify([await page.locator('.pane').first().boundingBox(), low]))
  await page.waitForTimeout(900)
  await captureWindow(app, join(shotsDir, 'codex-long-reason-low.png'))
  await box.press('Enter')
  await page.waitForTimeout(300)
  check('Enter does not answer before all of the reason was on screen', await allow.isVisible() && (await allow.locator('kbd').count()) === 0)
  await allow.locator('.approval-why').evaluate((el) => el.scrollTo(0, el.scrollHeight))
  await allow.locator('.approval-yes kbd').waitFor()
  const decisions = () => page.locator('.chat-list').innerText().then((words) => words.split('Command decision: accept.').length - 1)
  const decidedBefore = await decisions()
  await box.press('Enter')
  check('and answers once it was', await until(async () => (await decisions()) === decidedBefore + 1))
  await settled(page)
  await sized(wasHigh)

  // A paired phone answers the same card. Only the stand-in receives the proposed rule.
  const address = await page.evaluate(async () => {
    const { port } = await window.oyakata.mobileOpen(true)
    const { code } = await window.oyakata.mobilePair()
    return 'http://127.0.0.1:' + port + '/#pair=' + code
  })
  const opening = app.waitForEvent('window')
  await app.evaluate(({ BrowserWindow }, url) => {
    const w = new BrowserWindow({ width: 375, height: 812, x: -32000, y: -32000, show: false, skipTaskbar: true, focusable: false, webPreferences: { backgroundThrottling: false } })
    w.once('ready-to-show', () => w.showInactive())
    void w.loadURL(url)
  }, address)
  const phone = await opening
  const captureCards = async (name) => {
    for (const [target, file] of [[page, name + '.png'], [phone, name + '-phone.png']]) {
      const window = await app.browserWindow(target)
      try {
        const png = await window.evaluate(async (w) => {
          w.webContents.invalidate()
          await new Promise((done) => setTimeout(done, 300))
          return (await w.webContents.capturePage()).toPNG().toString('base64')
        })
        writeFileSync(join(shotsDir, file), Buffer.from(png, 'base64'))
      } finally {
        await window.dispose()
      }
    }
  }
  try {
    await phone.locator('.phone-session', { hasText: 'Codex chat only' }).click()
    await box.fill('Change the accent color')
    await page.locator('.composer button.send:not(.stop)').click()
    for (const target of [page, phone]) {
      const card = target.locator('.composer .approval')
      await card.locator('.approval-summary').filter({ hasText: 'colors.js' }).waitFor()
      const detail = await card.locator('.approval-detail').innerText()
      check('the edit shows both changed lines', detail.includes('- const accent = "gray"') && detail.includes('+ const accent = "teal"'))
      await target.locator('.chat-tool .tool-summary').filter({ hasText: /^colors\.js$/ }).first().waitFor()
    }
    await captureCards('codex-edit')
    await phone.locator('.approval').getByRole('button', { name: 'No', exact: true }).click()
    check('declining the edit answers its request', await until(async () => (await page.locator('.chat-list').innerText()).includes('Edit decision: decline.')))
    await settled(page)
    await box.fill('give a long reason')
    await box.press('Enter')
    const phoneCard = phone.locator('.composer .approval')
    await phoneCard.locator('.approval-why').waitFor()
    for (const height of [812, 420]) {
      await app.evaluate(({ BrowserWindow }, height) => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().startsWith('http://127.0.0.1')).setContentSize(375, height), height)
      await until(() => phone.evaluate((height) => innerHeight === height, height))
      const fits = await whyFits(phoneCard)
      check('on a phone ' + height + ' high a long reason scrolls, with the command and Yes in view', fits.cut && fits.yes && fits.command && fits.whole, JSON.stringify(fits))
      await captureCards('codex-long-reason-' + height)
    }
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().startsWith('http://127.0.0.1')).setContentSize(375, 812))
    await phoneCard.getByRole('button', { name: 'Yes', exact: true }).click()
    await settled(page)
    await box.fill('save rule')
    await box.press('Enter')
    const label = /don't ask again for commands that start with “git status” \(saved in Codex settings across chats and folders\)/
    const save = phone.locator('.phone-chat .approval').getByRole('button', { name: label })
    await save.waitFor()
    check('both cards name the exact prefix and say where it will be saved',
      await allow.getByRole('button', { name: label }).isVisible() &&
      await save.evaluate((b) => b.scrollWidth <= b.clientWidth && b.getBoundingClientRect().right <= innerWidth))
    await captureCards('codex-command-prefix')
    await save.click()
    check('the phone returns the offered rule to the waiting command', await until(() =>
      JSON.stringify(sent().find((m) => m.id === 'save-rule')?.result?.decision) ===
        JSON.stringify({ acceptWithExecpolicyAmendment: { execpolicy_amendment: ['git', 'status'] } })))
    await settled(page)
    // A tool of an MCP server: Codex asks for it in a way of its own.
    await box.fill('use a server tool')
    await box.press('Enter')
    const forSession = "Yes, and don't ask again this session for notes add_note"
    for (const target of [page, phone]) {
      const card = target.locator('.composer .approval')
      await card.getByRole('button', { name: forSession }).waitFor()
      const words = await card.innerText()
      check('an MCP tool is asked about by its server, its name and what it is given', words.includes('notes add_note') && words.includes('Buy milk'), words)
    }
    await captureCards('codex-mcp-tool')
    await phone.locator('.composer .approval').getByRole('button', { name: forSession }).click()
    check('a yes for the session goes back to Codex', await until(() =>
      JSON.stringify(sent().find((m) => m.id === 'mcp-tool')?.result) === JSON.stringify({ action: 'accept', content: {}, _meta: { persist: 'session' } })))
    await settled(page)
    // What the server itself asks has the card a Claude chat has.
    await box.fill('fill in a form')
    await box.press('Enter')
    for (const target of [page, phone]) {
      const card = target.locator('.composer .mcp-ask')
      await card.waitFor()
      const words = await card.innerText()
      check('a form of an MCP server shows, with the server and what it asks', words.includes('The MCP server notes asks') && words.includes('Which color?'), words)
    }
    await captureCards('codex-mcp-form')
    await phone.locator('.composer .mcp-ask').getByRole('button', { name: 'Red' }).click()
    await phone.locator('.composer .mcp-ask').getByRole('button', { name: 'Submit' }).click()
    check('its values go back to Codex', await until(() =>
      JSON.stringify(sent().find((m) => m.id === 'mcp-form')?.result) === JSON.stringify({ content: { color: 'Red' }, _meta: null, action: 'accept' })), JSON.stringify(sent().find((m) => m.id === 'mcp-form')))
    await settled(page)
    await box.fill('open a page')
    await box.press('Enter')
    const link = page.locator('.composer .mcp-ask')
    await link.waitFor()
    check('a page it wants opened shows its address', (await link.innerText()).includes('https://notes.example/confirm?id=1'))
    await captureCards('codex-mcp-link')
    await link.getByRole('button', { name: 'Decline' }).click()
    check('and can be declined', await until(() => sent().find((m) => m.id === 'mcp-link')?.result?.action === 'decline'))
    await settled(page)
    // What it has no card for is let go of, and the chat says so.
    await box.fill('sign in to a site')
    await box.press('Enter')
    await page.locator('.chat-list', { hasText: 'The MCP server notes asked for something that this chat cannot show, so it was not answered.' }).waitFor()
    check('a sign-in it cannot show is not answered for the person', await until(() => sent().find((m) => m.id === 'mcp-sign-in')?.result?.action === 'cancel'))
    await page.locator('.chat-list', { hasText: 'Codex asked for something that this chat cannot show (item/ask/inANewWay), so it was not answered.' }).waitFor()
    check('nor is a request of a kind the app does not know', await until(() => sent().some((m) => m.id === 'new-way' && m.error)))
    await settled(page)
  } finally {
    await phone.close()
    await page.evaluate(() => window.oyakata.mobileOpen(false))
  }

  for (const [prompt, button, decision] of [['retry once', 'Yes', 'accept'], ['stop retry', 'No', 'decline']]) {
    await box.fill(prompt)
    await box.press('Enter')
    const command = allow.filter({ hasText: 'echo sample' })
    await command.waitFor()
    const original = await page.evaluate(async () => (await window.oyakata.pendingApprovals()).find((r) => r.detail.includes('echo sample')).id)
    if (button === 'Yes') await capture('codex-command-initial.png')
    await command.getByRole('button', { name: 'Yes', exact: true }).click()
    const retry = command.filter({ hasText: 'retry without sandbox?' })
    await retry.waitFor()
    check('the retry waits for its own decision and offers no session grant', (await retry.getByRole('button').count()) === 2 &&
      !(await page.evaluate((id) => window.oyakata.answerApproval(id, { behavior: 'allow' }), original)) && await retry.isVisible())
    if (button === 'Yes') await capture('codex-command-retry.png')
    await retry.getByRole('button', { name: button, exact: true }).click()
    check('the retry receives ' + decision + ' by its own request ID', await until(async () =>
      (await page.locator('.chat-list').innerText()).includes('Retry decision: ' + decision + '.')))
    await settled(page)
  }

  // A command the turn waits for: its row, opened while it runs, shows what it printed so far.
  await box.fill('long tests')
  await box.press('Enter')
  const testsRow = page.locator('.chat-tool', { hasText: 'npm test' }).last()
  check('a command the turn waits for shows as running', await until(async () => (await testsRow.count()) === 1 && (await testsRow.getAttribute('class')).includes('running')))
  const liveTests = testsRow.locator('.tool-live .tool-result')
  check('closed, its row shows nothing of what it prints', (await liveTests.count()) === 0)
  await testsRow.locator('summary .tool-name').click()
  check('opened while it runs, it shows what the command printed so far', await until(async () => /test \d+ passed/.test(await liveTests.innerText().catch(() => ''))))
  const testsSeen = await liveTests.innerText()
  check('and more as it comes', await until(async () => (await liveTests.innerText()).length > testsSeen.length, 10_000))
  writeFileSync(finishLongTests, '')
  check('once it ends, its result takes the place of what it printed', await until(async () =>
    (await liveTests.count()) === 0 && (await testsRow.innerText()).includes('passed') && !(await testsRow.getAttribute('class')).includes('running')))
  await settled(page)

  await box.fill('background')
  await box.press('Enter')
  const tasksToggle = page.locator('.chat-tasks-toggle')
  check('a command left running and an agent it started are its background tasks', await until(async () =>
    (await tasksToggle.count()) === 1 && (await tasksToggle.innerText()).includes('2 running')))
  await tasksToggle.click()
  const taskRow = (name) => page.locator('.chat-task').filter({ has: page.locator('.chat-task-name-text', { hasText: name }) })
  check('the agent is listed by its name while it works', await until(async () => (await taskRow('helper').count()) === 1))
  await taskRow('helper').locator('.chat-task-name').click()
  check('…and opens to what it wrote', await until(async () => (await taskRow('helper').innerText()).includes('Words of the helper')))
  writeFileSync(finishHelper, '')
  check('once it ends, it leaves the list', await until(async () =>
    (await taskRow('helper').count()) === 0 && (await tasksToggle.innerText()).includes('1 running')))
  check('the agent’s words stay out of the chat, and its reply comes in full', await until(async () => {
    const chat = await page.locator('.chat-list').innerText()
    return chat.includes('Started them.') && !chat.includes('Words of the helper')
  }), await page.locator('.chat-list').innerText())
  await taskRow('watch tests').locator('.chat-task-name').click()
  check('the command shows what it printed', await until(async () => (await taskRow('watch tests').innerText()).includes('tick 1')))
  await taskRow('watch tests').getByRole('button', { name: 'Stop task watch tests' }).click()
  check('and stops by its process, leaving no work to show', await until(async () => (await tasksToggle.count()) === 0))
  check('asked of Codex as the protocol says', sent().some((m) => m.method === 'thread/backgroundTerminals/terminate' && m.params.processId === 'p-bg' && m.params.threadId))
  await settled(page)

  await box.fill('ask')
  await box.press('Enter')
  const card = page.locator('.question-card')
  check('a question shows as a card', await until(async () => (await card.count()) === 1))
  await card.getByRole('button', { name: /Blue/ }).click()
  check('its answer goes back by question', await until(async () => (await page.locator('.chat-list').innerText()).includes('You chose Blue.')))
  await settled(page)

  // The network is lost in the middle of a turn: the chat says it is trying again, and goes on once it is back.
  await box.fill('lose the network')
  await box.press('Enter')
  check('a turn that cannot reach the service says it tries again', await until(async () => (await page.locator('.chat-working').innerText()).includes('Cannot reach the service, trying again (2 of 5)')), await page.locator('.chat-working').innerText().catch(() => 'none'))
  writeFileSync(networkBack, '')
  check('once it is back and runs a command, the note goes before any words', await until(async () => (await page.locator('.chat-working').count()) === 1 && !(await page.locator('.chat-working').innerText()).includes('Cannot reach'), 3000), await page.locator('.chat-working').innerText().catch(() => 'none'))
  writeFileSync(commandGo, '')
  check('and once it is back the reply comes and the note goes', await until(async () => (await page.locator('.chat-list').innerText()).includes('Back online.') && (await page.locator('.chat-working').count()) === 0))
  await settled(page)

  await box.fill('nobody signed in')
  await box.press('Enter')
  const signInBar = page.locator('.sign-in-bar')
  check('a turn refused because nobody is signed in offers the sign-in', await until(async () => (await signInBar.innerText().catch(() => '')).includes('Codex is not signed in.')) && await signInBar.getByRole('button', { name: 'Sign in', exact: true }).isVisible())
  await page.locator('.composer .stop').waitFor({ state: 'hidden' })
  await settled(page)

  // A turn that got no reply: the pane says so, and goes on only when asked.
  const unreached = page.locator('.sign-in-bar.unreached')
  await box.fill('the network is gone')
  await box.press('Enter')
  check('a turn that got no reply offers to go on', await until(async () => (await unreached.innerText().catch(() => '')).includes('Could not get a reply from Codex.')), await unreached.innerText().catch(() => 'no bar'))
  await unreached.getByRole('button', { name: 'Continue', exact: true }).click()
  check('and Continue asks Codex to go on', await until(async () => (await unreached.count()) === 0 && (await page.locator('.chat').last().innerText()).includes('Please continue from where you left off.')))
  await page.locator('.composer .stop').waitFor({ state: 'hidden' })

  // Codex's usage limit ends a turn: the pane says which and when it resets, and goes on then if asked.
  // The page's clock is moved on from here, for the app's own wait of several seconds.
  await page.clock.install()
  const pageTime = () => page.evaluate(() => Date.now())
  await box.fill('hit limit')
  await box.press('Enter')
  await page.locator('.composer .stop').waitFor()
  await box.fill('wait behind the limit')
  await box.press(command('Control+Enter'))
  const pausedRow = page.locator('.codex-follow-ups li').filter({ hasText: 'wait behind the limit' })
  await pausedRow.waitFor()
  await box.fill('taken back before the reset')
  await box.press(command('Control+Enter'))
  const takenRow = page.locator('.codex-follow-ups li').filter({ hasText: 'taken back before the reset' })
  await takenRow.waitFor()
  const limitedAt = await pageTime()
  writeFileSync(finishLimit, '')
  const limitBar = page.locator('.usage-limit')
  check('a usage limit reached shows which one and when it resets', await until(async () => /Codex hit its 5-hour limit\. It resets at /.test(await limitBar.innerText().catch(() => ''))))
  const resumeQueue = page.locator('.composer-note').getByRole('button', { name: 'Resume', exact: true })
  await resumeQueue.waitFor()
  check('the failed turn explains why the follow-up is still queued', await pausedRow.isVisible() &&
    !sent().some((m) => m.method === 'turn/start' && m.params.input.some((x) => x.text === 'wait behind the limit')))
  await takenRow.getByRole('button', { name: 'Delete' }).click()
  await takenRow.waitFor({ state: 'hidden' })
  await limitBar.getByRole('button', { name: 'Continue when it resets' }).click()
  const goneOn = () => sent().filter((m) => m.method === 'turn/start' && m.params.input.some((x) => x.text === 'Continue where you left off.'))
  // It resets three seconds after it was reached, and the app sends five seconds after that.
  await page.clock.fastForward(Math.max(0, limitedAt + 6_000 - (await pageTime())))
  check('nothing is sent before the reset', (await limitBar.count()) === 1 && goneOn().length === 0)
  const limitNotes = () => app.evaluate(() => (globalThis.oyakataTestNotifications ?? []).filter((n) => n.sessionId === 's_codex').length)
  const beforeContinue = await limitNotes()
  const waitingTurn = page.locator('.sidebar .side-turn')
  check('the interrupted turn has been seen', (await waitingTurn.count()) === 0)
  await page.locator('.workbench', { hasText: 'Away' }).first().click()
  await page.locator('.chat').waitFor({ state: 'hidden' })
  await page.clock.fastForward(6_000)
  check('the chosen continuation calls for the person out of sight', await until(async () => (await waitingTurn.count()) === 1 && (await limitNotes()) > beforeContinue, 20_000))
  await page.locator('.workbench', { hasText: 'Main' }).first().click()
  await page.locator('.composer textarea').waitFor()
  check('at the reset the app sends the one message, and the bar goes', await until(async () => goneOn().length === 1 && (await limitBar.count()) === 0, 20_000))
  await settled(page)
  check('and sends it only once', goneOn().length === 1)
  const startsWith = (text) => sent().filter((m) => m.method === 'turn/start' && m.params.input.some((x) => x.text === text))
  const turnTexts = () => sent().filter((m) => m.method === 'turn/start').flatMap((m) => m.params.input.map((x) => x.text))
  check('the follow-up kept through the limit goes after the continuation, once', await until(async () => startsWith('wait behind the limit').length === 1 &&
    turnTexts().indexOf('wait behind the limit') > turnTexts().indexOf('Continue where you left off.') && (await pausedRow.count()) === 0, 20_000))
  check('the one taken back is never sent', startsWith('taken back before the reset').length === 0)
  await settled(page)

  const permissionCard = page.getByRole('alertdialog', { name: 'Codex requests additional permissions' })
  const permissionReply = (id) => sent().find((m) => m.id === id && m.result)
  for (const [message, choice, permissions] of [
    ['allow access', 'Allow for this turn', requestedAccess],
    ['deny access', 'No', {}],
  ]) {
    await box.fill(message)
    await box.press('Enter')
    await permissionCard.waitFor()
    if (message === 'allow access') {
      const detail = await permissionCard.locator('.approval-detail').innerText()
      check('the permissions card shows the reason, network and exact read/write paths',
        ['Network access', 'Read access to ' + join(work, 'reference'), 'Write access to ' + join(work, 'output'),
          'Reason: Read the reference and save the result'].every((line) => detail.includes(line)), detail)
      await captureWindow(app, join(shotsDir, 'codex-additional-permissions.png'))
      await page.waitForTimeout(900)
      await box.press('Enter')
      await page.waitForTimeout(300)
      check('access for the whole turn is not allowed by Enter', !permissionReply(message) && (await permissionCard.locator('kbd').count()) === 0)
    }
    await permissionCard.getByRole('button', { name: choice, exact: true }).click()
    check(`${choice} sends only the selected grant for this turn`, await until(() =>
      JSON.stringify(permissionReply(message)?.result) === JSON.stringify({ permissions, scope: 'turn' })))
    await settled(page)
  }
  await box.fill('stale access')
  await box.press('Enter')
  check('a request for a previous turn is declined without a card', await until(() =>
    JSON.stringify(permissionReply('stale access')?.result) === JSON.stringify({ permissions: {}, scope: 'turn' })) &&
    (await permissionCard.count()) === 0)
  await settled(page)

  // Resting in its turn (persistent mode) says so, with how long, in place of Thinking.
  await box.fill('rest')
  await box.press('Enter')
  const restingRow = page.locator('.chat-list .chat-working')
  check('resting in its turn shows, with for how long', await until(async () => (await restingRow.innerText()).includes('Resting (10m 00s)')), await restingRow.innerText().catch(() => ''))
  writeFileSync(finishRest, '')
  check('and goes once it goes on', await until(async () => (await page.locator('.chat-list').innerText()).includes('Rested and went on.') && !(await page.locator('.chat-list').innerText()).includes('Resting')))
  await settled(page)

  await box.fill('slow')
  await box.press('Enter')
  const elapsed = page.locator('.chat-working-time')
  const time = await elapsed.innerText({ timeout: 10000 }).catch(() => '')
  check('before the new prompt is recorded, its timer excludes the preceding turn', /^\d+s$/.test(time), time)
  await captureWindow(app, join(shotsDir, 'codex-turn-start.png'))
  writeFileSync(recordSlow, '')
  check('a long reply shows as it comes', await until(async () => (await page.locator('.chat-streaming').innerText()).includes('Thinking for a long while')))
  const rewindButton = (prompt) => page.locator('.chat-user').filter({ has: page.getByText(prompt, { exact: true }) }).getByRole('button', { name: 'Rewind to here' })
  check('rewind is unavailable while Codex is working', await until(() => rewindButton('slow').isDisabled({ timeout: 1500 })))
  const workingMessage = page.locator('.chat-user').filter({ has: page.getByText('slow', { exact: true }) })
  check('edit and fork wait for Codex to finish too', await workingMessage.getByRole('button', { name: 'Edit message' }).isDisabled() &&
    await workingMessage.getByRole('button', { name: 'Fork from here' }).isDisabled())
  // A permission mode chosen in the middle of the turn: the turn goes on (the session is not
  // started again, which would end it with nothing to say so); the next turn takes it.
  const serversBefore = appServers()
  await page.locator('.pane .permission-chip').click()
  await page.locator('.options-menu').getByRole('menuitemradio', { name: /Full access/ }).click()
  await page.waitForTimeout(1500)
  check('a permission chosen mid-turn does not start it again', appServers() === serversBefore, String(appServers()))
  check('nor stop the turn', !sent().some((m) => m.method === 'turn/interrupt') && (await page.locator('.composer .stop').count()) === 1)
  check('the chip still shows the active mode and labels the selection for the next turn', await chip.innerText() === 'Workspace' && await page.getByText('Next turn: Full access', { exact: true }).isVisible())
  await page.locator('.composer .stop').click()
  check('Stop interrupts the turn', await until(() => sent().some((m) => m.method === 'turn/interrupt' && m.params.threadId === THREAD)))
  check('what it had written stays, though Codex keeps none of it', await until(async () => (await page.locator('.chat-streaming').count()) === 0 &&
    (await page.locator('.chat-list').innerText()).includes('Thinking for a long while')))
  check('its status is done again', await until(async () => (await page.locator('.composer .stop').count()) === 0))
  check('and, stopped by the person, the turn reads Idle: its tab has no mark', await until(async () => (await page.locator('.pane .tab.on .tab-status').count()) === 0))
  await box.fill('after')
  await box.press('Enter')
  const afterTurn = () => sent().find((m) => m.method === 'turn/start' && m.params.input.some((x) => x.text === 'after'))
  check(
    'the next turn takes the permission chosen',
    await until(() => afterTurn()?.params.approvalPolicy === 'never' && afterTurn()?.params.sandboxPolicy?.type === 'dangerFullAccess'),
    JSON.stringify(afterTurn()?.params),
  )
  // The reply can be shown before Codex's file has the turn: the message waits above the box until
  // then, and goes into its place in the list. It is to be seen in one or the other all along.
  let unseen = ''
  check('and is where it was, before the next message', await until(async () => {
    // Above the box first: one that has left it is in the list by the time the list is read.
    const waiting = await page.locator('.composer').innerText().catch(() => '')
    const list = await page.locator('.chat-list').innerText()
    const row = /(^|\n)after(\n|$)/
    if (!row.test(list.split('Thinking for a long while').at(-1) ?? '') && !row.test(waiting)) unseen ||= JSON.stringify({ list: list.slice(-200), waiting: waiting.slice(0, 200) })
    return /slow[^]*Thinking for a long while[^]*after[^]*Got it: after/.test(list) && (await settled(page))
  }), (await page.locator('.chat-list').innerText()).slice(-400))
  check('and is shown all the while, above the box until the list has it', !unseen, unseen)
  await box.fill('write at length')
  await box.press('Enter')
  check('a reply is being written', await until(async () => (await page.locator('.chat-streaming').innerText()).includes('The first half of a long')))
  await box.fill('go another way')
  await box.press('Enter')
  check('a message that cuts the reply short leaves what was written above it', await until(async () =>
    /write at length[^]*The first half of a long[^]*go another way[^]*Changed course\./.test(await page.locator('.chat-list').innerText()) && (await page.locator('.chat-streaming').count()) === 0),
    (await page.locator('.chat-list').innerText()).slice(-400))
  await settled(page)
  check('the new mode becomes current once the server accepts the turn', await until(async () => await chip.innerText() === 'Full access' && !await page.getByText('Next turn: Full access', { exact: true }).count()))
  await box.fill('later')
  await box.press('Enter')
  const laterTurn = () => sent().find((m) => m.method === 'turn/start' && m.params.input.some((x) => x.text === 'later'))
  check('and only that one carries it (Codex keeps it for the turns after)', await until(() => laterTurn() && !('approvalPolicy' in laterTurn().params)), JSON.stringify(laterTurn()?.params))
  await settled(page)
  await page.screenshot({ path: join(shotsDir, 'codex-chat-only.png') })
  await page.reload()
  check('what was cut short is where it was once the page is opened again', await until(async () =>
    /slow[^]*Thinking for a long while[^]*after[^]*write at length[^]*The first half of a long[^]*go another way[^]*Changed course\./.test(await page.locator('.chat-list').innerText())),
    (await page.locator('.chat-list').innerText().catch(() => '')).slice(-600))

  const currentChat = () => JSON.parse(readFileSync(join(userData, 'state.json'), 'utf8')).sessions.find((s) => s.id === 's_codex')
  const menu = page.locator('.tab-menu')
  const worktreeDialog = page.getByRole('dialog', { name: 'Change working location' })
  const moveButton = worktreeDialog.getByRole('button', { name: 'Move conversation' })
  const openMove = async () => {
    await page.locator('.pane .tab.on, .pane .pane-title').first().click({ button: 'right' })
    await menu.getByText('Change working location…').click()
    await worktreeDialog.getByRole('button', { name: 'Cancel' }).waitFor()
  }
  const dirty = join(destination, 'untracked.txt')
  writeFileSync(dirty, 'not committed\n')
  await openMove()
  check('a dirty destination is shown and the move is unavailable', await until(() => worktreeDialog.getByText('feature · Has uncommitted changes').isVisible()) && await moveButton.isDisabled())
  await worktreeDialog.getByRole('button', { name: 'Cancel' }).click()
  rmSync(dirty)
  git(worktree, 'commit', '--allow-empty', '-m', 'Different commit')
  await openMove()
  check('different commits block a move', await until(() => worktreeDialog.getByText('Both locations must be on the same commit.').isVisible()) && await moveButton.isDisabled())
  await worktreeDialog.getByRole('button', { name: 'Cancel' }).click()
  git(worktree, 'switch', '--detach', 'HEAD^')

  await openMove()
  check('a clean destination shows its detached commit', await until(async () => await moveButton.isEnabled() && (await worktreeDialog.innerText()).includes(git(worktree, 'rev-parse', '--short=12', 'HEAD'))))
  await capture('codex-worktree-handoff.png')
  writeFileSync(dirty, 'changed after confirmation\n')
  const resumes = () => sent().filter((m) => m.method === 'thread/resume' && m.params.threadId === THREAD)
  const beforeMove = resumes().length
  await moveButton.click()
  check('a change made after preview is found before stopping Codex', await until(() => worktreeDialog.getByText('The worktrees changed. Review them again before moving.').isVisible()) && resumes().length === beforeMove && currentChat()?.cwd === work)
  await worktreeDialog.getByRole('button', { name: 'Cancel' }).click()
  rmSync(dirty)

  writeFileSync(badResume, '')
  const rejected = await page.evaluate(async (path) => {
    const id = 's_codex'
    const plan = await window.oyakata.workLocationPlan(id, path)
    const started = window.oyakata.changeWorkLocation(id, path, plan.revision)
    const duplicate = await window.oyakata.changeWorkLocation(id, path, plan.revision)
    const sent = await window.oyakata.streamSend(id, 'do not send during the move', [])
    const queued = await window.oyakata.editCodexFollowUp(id, { kind: 'add', text: 'do not queue during the move', attachments: [] })
    return { first: await started, duplicate, sent, queued }
  }, worktree)
  check('a concurrent move and a send during it are refused', rejected.duplicate.error === 'This conversation is already moving.' && !rejected.sent)
  check('queuing a follow-up during a move is refused', !rejected.queued)
  check('a resume in the wrong folder reopens the original conversation', rejected.first.error === 'The move failed. The conversation reopened in its original folder.' && resumes().at(-1)?.processCwd === work && currentChat()?.cwd === work)
  rmSync(badResume)

  await openMove()
  await moveButton.click()
  check('the same session and thread move into the corresponding subfolder', await until(() => currentChat()?.cwd === destination && currentChat()?.vendorSessionId === THREAD && currentChat()?.existingWorktree?.path === worktree))
  check('Codex starts in that folder and resumes the same thread there', resumes().at(-1)?.processCwd === destination && resumes().at(-1)?.params.cwd === destination)
  // Asked for its goal each time it opened, which this stand-in never answers: a read left waiting
  // does not keep the conversation from moving.
  check('a goal read left unanswered does not hold the move up', sent().filter((m) => m.method === 'thread/goal/get').length >= 2)
  await worktreeDialog.waitFor({ state: 'hidden' })
  const queuedMove = await page.evaluate(async (path) => {
    const id = 's_codex'
    const queued = await window.oyakata.editCodexFollowUp(id, { kind: 'add', text: 'pending follow-up', attachments: [] })
    const plan = await window.oyakata.workLocationPlan(id, path)
    const move = await window.oyakata.changeWorkLocation(id, path, plan.revision)
    const [followUp] = await window.oyakata.codexFollowUps(id)
    if (followUp) await window.oyakata.editCodexFollowUp(id, { kind: 'delete', id: followUp.id })
    return { queued, move, followUp }
  }, local)
  check('a waiting follow-up blocks a move and stays queued', queuedMove.queued && !queuedMove.move.ok &&
    queuedMove.followUp?.text === 'pending follow-up' && currentChat()?.cwd === destination)
  await box.fill('after handoff')
  await box.press('Enter')
  check('the next turn runs from the new working directory', await until(() => sent().some((m) => m.method === 'turn/start' && m.processCwd === destination && m.params.threadId === THREAD && m.params.input.some((x) => x.text === 'after handoff'))))
  await settled(page)
  await openMove()
  await moveButton.click()
  check('the same tab can move back to Local', await until(() => currentChat()?.cwd === work && currentChat()?.vendorSessionId === THREAD && !currentChat()?.existingWorktree) && resumes().at(-1)?.processCwd === work)
  await worktreeDialog.waitFor({ state: 'hidden' })

  // To a folder of another project, outside git, and back: a change not committed does not hold it up.
  const elsewhere = join(userData, 'elsewhere')
  mkdirSync(elsewhere)
  const leftBehind = join(work, 'left-behind.txt')
  writeFileSync(leftBehind, 'not committed\n')
  const moveTo = (path) => page.evaluate(async (target) => {
    const plan = await window.oyakata.workLocationPlan('s_codex', target)
    return plan && window.oyakata.changeWorkLocation('s_codex', target, plan.revision)
  }, path)
  const away = await moveTo(elsewhere)
  check('the thread goes on in another project', away?.ok && currentChat()?.cwd === elsewhere && currentChat()?.vendorSessionId === THREAD &&
    resumes().at(-1)?.processCwd === elsewhere && resumes().at(-1)?.params.cwd === elsewhere, JSON.stringify(away))
  const home = await moveTo(work)
  check('and comes back when moved again', home?.ok && currentChat()?.cwd === work && !currentChat()?.existingWorktree && resumes().at(-1)?.processCwd === work, JSON.stringify(home))

  // To a new worktree, with that change.
  const toFresh = () => page.evaluate(async (folder) => {
    const plan = await window.oyakata.workLocationPlan('s_codex', folder, 'changes')
    return plan && window.oyakata.changeWorkLocation('s_codex', folder, plan.revision, undefined, 'changes')
  }, work)
  const checkouts = () => git(local, 'worktree', 'list')
  const checkoutsBefore = checkouts()
  writeFileSync(badResume, '')
  const notFresh = await toFresh()
  check('a new worktree Codex does not open in is taken away again', notFresh?.ok === false && !notFresh.left && checkouts() === checkoutsBefore && currentChat()?.cwd === work && resumes().at(-1)?.processCwd === work, JSON.stringify(notFresh))
  rmSync(badResume)
  const isFresh = await toFresh()
  check('the thread goes on in a new worktree', isFresh?.ok && isFresh.left === work && currentChat()?.cwd === isFresh.cwd && currentChat()?.worktree?.path === isFresh.made.tree.path && resumes().at(-1)?.processCwd === isFresh.cwd && resumes().at(-1)?.params.threadId === THREAD, JSON.stringify(isFresh))
  check('with the change, which is still where it was too', readFileSync(join(isFresh.cwd, 'left-behind.txt'), 'utf8').trim() === 'not committed' && existsSync(leftBehind))
  rmSync(join(isFresh.cwd, 'left-behind.txt'))
  rmSync(leftBehind)
  const homeAgain = await moveTo(local)
  check('and comes back from there', homeAgain?.ok && currentChat()?.cwd === work && !currentChat()?.worktree, JSON.stringify(homeAgain))
  // Only one worktree is left to choose, as before.
  git(local, 'worktree', 'remove', '--force', isFresh.made.tree.path)

  await box.fill('late start answer')
  await box.press('Enter')
  check('the turn ends before its start response arrives', await until(async () => (await page.locator('.chat-list').innerText()).includes('Got it: late start answer')))
  await settled(page)
  await box.fill('after the late answer')
  await box.press('Enter')
  check('a late start response does not steer the next message into the ended turn', await until(() => sent().some((m) => m.method === 'turn/start' && m.params.input.some((x) => x.text === 'after the late answer'))))
  await settled(page)

  const planMode = page.getByText('Plan mode', { exact: true })
  // Keep the mode reply back long enough to cancel or edit the request.
  for (const action of ['stop', 'escape', 'edit']) {
    await app.evaluate(({ ipcMain }) => {
      const channel = 'stream:enter-plan'
      const prepare = ipcMain._invokeHandlers.get(channel)
      ipcMain.removeHandler(channel)
      ipcMain.handle(channel, () => new Promise((resolve) => {
        ipcMain.removeHandler(channel)
        ipcMain.handle(channel, prepare)
        globalThis.finishPlanning = () => { delete globalThis.finishPlanning; resolve({}) }
      }))
    })
    const draft = '/plan Keep this request ' + action
    await box.fill(draft)
    await box.press('Enter')
    const stop = page.locator('.composer .stop')
    await stop.waitFor()
    if (action === 'stop') {
      await page.locator('.chat[data-session-id="s_codex"]').screenshot({ path: join(shotsDir, 'codex-plan-pending.png') })
      await stop.click()
    } else if (action === 'escape') await box.press('Escape')
    else await box.fill('A changed request')
    await app.evaluate(() => globalThis.finishPlanning())
    await page.locator('.composer .send:not(.stop):enabled').waitFor()
    check('a planning request stays in the box after ' + action, await box.inputValue() === (action === 'edit' ? 'A changed request' : draft))
  }
  await box.fill('/plan Map the steps for a new search filter')
  await box.press('Enter')
  check('a planning request starts a plan turn with the request alone', await until(() => sent().some((m) =>
    m.method === 'turn/start' && m.params.collaborationMode?.mode === 'plan' &&
    m.params.input.some((x) => x.text === 'Map the steps for a new search filter'))))
  await settled(page)
  await planMode.waitFor()
  const planText = await page.locator('.chat[data-session-id="s_codex"]').innerText()
  check('the saved plan appears once without its markers', planText.split('Index the filters and test the results.').length === 2 && !planText.includes('proposed_plan'))
  check('no cancelled or edited planning request went through', !sent().some((m) =>
    m.method === 'turn/start' && m.params.input.some((x) => x.text?.includes('Keep this request'))))
  await page.locator('.chat[data-session-id="s_codex"]').screenshot({ path: join(shotsDir, 'codex-plan-request.png') })
  await box.fill('/plan')
  await box.press('Enter')
  await planMode.waitFor({ state: 'hidden' })
  await box.fill('/plan')
  await box.press('Enter')
  check('the plan command shows the selected mode without starting a turn', await until(() => planMode.isVisible()) && !sent().some((m) => m.method === 'turn/start' && m.params.input.some((x) => x.text === '/plan')))
  const pickOptions = await page.evaluate(() => window.oyakata.codexSetTurnOptions('s_codex', {
    model: 'chosen-model', effort: 'high', approvalPolicy: 'on-request', sandboxPolicy: { type: 'readOnly' },
  }))
  check('a new model, effort and permission can be supplied before the next turn', pickOptions)
  const turnFor = (prompt) => sent().find((m) => m.method === 'turn/start' && m.params.input.some((x) => x.text === prompt))?.params
  await box.fill('/plan plan the task')
  await box.press('Enter')
  check('the next turn uses plan mode and keeps the chosen model, effort and permission', await until(() => {
    const p = turnFor('plan the task')
    return p?.collaborationMode?.mode === 'plan' && p.collaborationMode.settings.model === 'chosen-model' &&
      p.collaborationMode.settings.reasoning_effort === 'high' && p.approvalPolicy === 'on-request' && p.sandboxPolicy?.type === 'readOnly'
  }))
  await settled(page)
  await box.fill('/plan')
  await box.press('Enter')
  check('the same command returns to implementation', await until(async () => !(await planMode.isVisible())))
  await box.fill('implement the plan')
  await box.press('Enter')
  check('the next turn restores the default collaboration mode and keeps the model and effort', await until(() => {
    const mode = turnFor('implement the plan')?.collaborationMode
    return mode?.mode === 'default' && mode.settings.model === 'chosen-model' && mode.settings.reasoning_effort === 'high'
  }))
  await settled(page)

  await box.fill('hold for follow-ups')
  await box.press('Enter')
  check('the current turn is active before queuing', await until(() => !!turnFor('hold for follow-ups')))
  const deferredPlan = '/plan Outline the tests'
  await box.fill(deferredPlan)
  await box.press('Enter')
  await page.getByText('Wait for the current turn to finish, then try again.', { exact: true }).waitFor()
  check('a refused mode change leaves the entire planning request in the box',
    await box.inputValue() === deferredPlan && !sent().some((m) => m.params?.input?.some?.((x) => x.text?.includes('Outline the tests'))))
  await page.locator('.chat[data-session-id="s_codex"]').screenshot({ path: join(shotsDir, 'codex-plan-wait.png') })
  const pending = page.getByRole('list', { name: 'Queued follow-ups' })
  const interrupts = () => sent().filter((m) => m.method === 'turn/interrupt').length
  const beforeShortcut = interrupts()
  const immediate = 'read this in the current turn'
  await box.fill(immediate)
  check('the box has no button beside Send for the other way of sending', (await page.getByRole('button', { name: 'Queue', exact: true }).count()) === 0)
  await page.locator('.chat[data-session-id="s_codex"]').screenshot({ path: join(shotsDir, 'codex-composer-working.png') })
  check('the composer names the two shortcuts for the running Codex turn',
    (await box.getAttribute('title')) === shownKeys('Steer (Enter) · Queue (Ctrl+Enter)'))
  await box.press('Enter')
  check('Enter steers the running turn directly, as Codex does unless chosen otherwise', await until(() => sent().some((m) =>
    m.method === 'turn/steer' && m.params.threadId === THREAD && m.params.expectedTurnId &&
    m.params.input.some((x) => x.text === immediate))))
  check('the steered message is recorded in the conversation', await until(() =>
    page.locator('.chat-list').getByText(immediate, { exact: true }).isVisible()))
  check('Enter neither queues a follow-up nor interrupts the turn', (await pending.count()) === 0 && !turnFor(immediate) && interrupts() === beforeShortcut)
  // A reply queued as a follow-up: what it answers is not changed until the queue has taken it,
  // and goes with it although the box was written in meanwhile.
  const sentOwn = page.locator('.chat-user', { hasText: immediate })
  await sentOwn.hover()
  await sentOwn.getByRole('button', { name: 'Reply', exact: true }).click()
  await box.fill('queued as a reply')
  await box.evaluate((box, { own, onMac }) => {
    box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: !onMac, metaKey: onMac, bubbles: true, cancelable: true }))
    // Another message's Reply, pressed before the queue answers.
    const other = [...document.querySelectorAll('.chat-user')].find((el) => !el.textContent.includes(own))
    other?.querySelector('.chat-reply-button')?.click()
    const setValue = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set
    setValue.call(box, 'typed meanwhile')
    box.dispatchEvent(new Event('input', { bubbles: true }))
  }, { own: immediate, onMac: mac })
  await pending.getByText('queued as a reply').waitFor()
  check('a queued reply carries the quote of the message it answers', (await pending.innerText()).includes(`> ${immediate}`), await pending.innerText())
  check('and the reply is done with, while what was typed meanwhile stays', await until(async () =>
    (await page.getByRole('group', { name: 'Replying to your message' }).count()) === 0) && await box.inputValue() === 'typed meanwhile')
  await pending.getByRole('button', { name: 'Delete' }).click()
  await until(async () => (await pending.count()) === 0)
  await box.fill('')
  const nextDraft = 'a draft written while queuing'
  await box.fill('first follow-up')
  // The queue reply cannot run in the renderer until this evaluation yields.
  await box.evaluate((box, { draft, onMac }) => {
    // Twice over: the second finds the first still being queued.
    box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: !onMac, metaKey: onMac, bubbles: true, cancelable: true }))
    box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: !onMac, metaKey: onMac, bubbles: true, cancelable: true }))
    const setValue = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set
    setValue.call(box, draft)
    box.dispatchEvent(new Event('input', { bubbles: true }))
  }, { draft: nextDraft, onMac: mac })
  await pending.getByText('first follow-up').waitFor()
  await page.locator('.chat[data-session-id="s_codex"] .composer button.send').click({ trial: true })
  check('a draft edited while the queue reply is pending stays in the box', await box.inputValue() === nextDraft)
  // Ctrl+Enter does the other of Enter: it queues.
  await box.fill('second follow-up')
  await box.press(command('Control+Enter'))
  check('Ctrl+Enter queues a follow-up', await until(async () => (await pending.getByText('second follow-up').count()) === 1 && (await box.inputValue()) === ''))
  await box.fill('removed follow-up')
  await box.press(command('Control+Enter'))
  await until(async () => (await box.inputValue()) === '')
  const records = pending.getByRole('listitem')
  check('queued messages stay in the list while the turn runs', (await records.count()) === 3 && !sent().some((m) => m.params?.input?.some((x) => x.text === 'first follow-up')))
  const second = records.filter({ hasText: 'second follow-up' })
  await second.getByRole('button', { name: 'Move queued message up' }).click()
  check('moving the second follow-up puts it first', await until(async () => (await records.first().innerText()).includes('second follow-up')))
  await second.getByRole('button', { name: 'Edit', exact: true }).click()
  await pending.getByRole('textbox', { name: 'Edit queued message' }).fill('edited follow-up')
  await pending.getByRole('button', { name: 'Save', exact: true }).click()
  await records.filter({ hasText: 'removed follow-up' }).getByRole('button', { name: 'Delete', exact: true }).click()
  check('follow-ups can be reordered, edited and removed', await until(async () => (await records.count()) === 2 && (await records.first().innerText()).includes('edited follow-up')))
  // Another is changed before the change of one is saved: what was written goes into the box, and it leaves the queue.
  await box.fill('left follow-up')
  await box.press(command('Control+Enter'))
  await records.filter({ hasText: 'left follow-up' }).getByRole('button', { name: 'Edit', exact: true }).click()
  await pending.getByRole('textbox', { name: 'Edit queued message' }).fill('left follow-up, changed')
  await records.first().getByRole('button', { name: 'Edit', exact: true }).click()
  await pending.getByRole('button', { name: 'Cancel', exact: true }).click()
  check('a change of a follow-up that is left goes into the box', await until(async () => (await box.inputValue()) === 'left follow-up, changed' && (await records.count()) === 2), `${await box.inputValue()} / ${(await records.allInnerTexts()).join(' | ')}`)
  await box.fill('')
  // Ctrl+Enter in an empty box sends the first follow-up as its Steer button does, and only that one.
  await box.fill('key follow-up')
  await box.press(command('Control+Enter'))
  await records.filter({ hasText: 'key follow-up' }).waitFor()
  await records.filter({ hasText: 'key follow-up' }).getByRole('button', { name: 'Move queued message up' }).click()
  await records.filter({ hasText: 'key follow-up' }).getByRole('button', { name: 'Move queued message up' }).click()
  check('the follow-up to send by key is first', await until(async () => (await records.first().innerText()).includes('key follow-up')))
  // A key held down repeats: it sends nothing more.
  await box.evaluate((el, onMac) => el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: !onMac, metaKey: onMac, repeat: true, bubbles: true, cancelable: true })), mac)
  await page.waitForTimeout(500)
  check('a repeated Ctrl+Enter sends nothing', (await records.count()) === 3 && !sent().some((m) => m.method === 'turn/steer' && m.params.input.some((x) => x.text === 'key follow-up')))
  await box.focus()
  await box.press(command('Control+Enter'))
  check('Ctrl+Enter in an empty box steers the first follow-up into the running turn', await until(() => sent().some((m) =>
    m.method === 'turn/steer' && m.params.input.some((x) => x.text === 'key follow-up'))))
  check('and the others stay queued', await until(async () => (await records.count()) === 2 && (await records.first().innerText()).includes('edited follow-up')))
  // The turn ends while the first is being edited: it waits, with those after it, until that is done.
  await records.first().getByRole('button', { name: 'Edit', exact: true }).click()
  const openEdit = pending.getByRole('textbox', { name: 'Edit queued message' })
  await openEdit.fill('edited as the turn ended')
  writeFileSync(releaseFollowUps, '')
  await page.waitForTimeout(3_000)
  const keptEdit = await openEdit.inputValue({ timeout: 1_000 }).catch(() => null)
  check('a follow-up being edited is not sent as the turn ends', keptEdit === 'edited as the turn ended' &&
    !sent().some((m) => m.method === 'turn/start' && m.params.input.some((x) => x.text === 'edited follow-up')), String(keptEdit))
  if (keptEdit !== null) await pending.getByRole('button', { name: 'Save', exact: true }).click()
  check('the next two turns start in queue order after completion', await until(() => {
    const turns = sent().filter((m) => m.method === 'turn/start')
    const first = turns.findIndex((m) => m.params.input.some((x) => x.text === 'edited as the turn ended'))
    return first > 0 && turns[first + 1]?.params.input.some((x) => x.text === 'first follow-up') &&
      !turns.some((m) => m.params.input.some((x) => x.text === 'removed follow-up'))
  }))
  await settled(page)
  const firstFollowUp = sent().filter((m) => m.params?.input?.some((x) => x.text === 'first follow-up'))
  check('Ctrl+Enter before the queue reply sends the same draft only on its queued turn', firstFollowUp.length === 1 && firstFollowUp[0].method === 'turn/start')

  // Continue in terminal: a copy of the conversation (codex fork), in a new tab; the chat stays.
  await page.locator('.pane .tab, .pane .pane-title').first().click({ button: 'right' })
  await menu.waitFor({ timeout: 5000 })
  check('its tab offers Continue in terminal, not Show as', (await menu.getByText('Continue in terminal').count()) === 1 && (await menu.getByText('Show as').count()) === 0, await menu.innerText())
  await menu.getByText('Continue in terminal').click()
  const launches = () => readFileSync(argsLog, 'utf8').trim().split('\n').map((l) => JSON.parse(l))
  check('Continue in terminal starts codex fork with this conversation', await until(() => launches().some((a) => a[0] === 'fork' && a[1] === THREAD)), JSON.stringify(launches()))
  check('in a new tab beside the chat', await until(async () => (await page.locator('.pane .tab').count()) === 2))
  check('the chat stays chat-only', JSON.parse(readFileSync(join(userData, 'state.json'), 'utf8')).sessions.find((s) => s.id === 's_codex')?.chatOnly === true)

  // Continue in chat, from that terminal tab: its codex stops, and it goes on through app-server.
  const before = appServers()
  await page.locator('.pane .tab.on').click({ button: 'right' })
  await menu.waitFor({ timeout: 5000 })
  check('a terminal tab offers Continue in chat', (await menu.getByText('Continue in chat').count()) === 1, await menu.innerText())
  await menu.getByText('Continue in chat').click()
  check('Continue in chat starts it through app-server', await until(() => appServers() === before + 1), JSON.stringify(launches()))
  const moved = () => JSON.parse(readFileSync(join(userData, 'state.json'), 'utf8')).sessions.find((s) => s.id !== 's_codex')
  check('and it is chat-only now, shown as a chat', await until(() => moved()?.chatOnly === true && moved()?.view === 'chat'), JSON.stringify(moved()))
  check('with no terminal shown', await until(async () => (await page.locator('.pane .xterm:visible').count()) === 0))

  const originalTab = page.locator('.pane .tab').first()
  await originalTab.click({ button: 'right' })
  await menu.waitFor({ timeout: 5000 })
  check('the fork menu explains that files are shared', (await menu.innerText()).includes('Both chats use the same files.'))
  await capture('codex-chat-fork-menu.png')
  await menu.getByText('Fork conversation', { exact: true }).click()
  const forkRequest = () => sent().find((m) => m.method === 'thread/fork' && !m.params.ephemeral)
  check('a fork asks to copy the original conversation in the same folder', await until(() => forkRequest()?.params.threadId === THREAD && forkRequest()?.params.cwd === work))
  check('the new tab has a distinct title', await until(async () => (await page.locator('.pane .tab.on').innerText()).includes('Codex chat only (fork)')))
  const sessions = () => JSON.parse(readFileSync(join(userData, 'state.json'), 'utf8')).sessions
  const forked = () => sessions().find((s) => s.vendorSessionId === FORK)
  check('the saved fork is a separate chat in the same folder', await until(() => forked()?.chatOnly === true && forked()?.cwd === work && !forked()?.forkOf))
  check('the new chat shows the copied history', await until(async () => (await wholeHistory(page.locator('.chat-list'))).includes('Got it: hello')))
  await box.fill('only in the fork')
  await box.press('Enter')
  check('further conversation goes to the fork', await until(() => sent().some((m) => m.method === 'turn/start' && m.params.threadId === FORK && m.params.input.some((x) => x.text === 'only in the fork'))))
  check('the fork gets its answer', await until(async () => (await page.locator('.chat-list').innerText()).includes('Got it: only in the fork')))
  await box.press('ArrowUp')
  check('the fork recalls its own last prompt', await box.inputValue() === 'only in the fork')
  await box.fill('')
  await originalTab.click()
  check('the original stays in its own tab and keeps its own history', await until(async () => {
    const original = page.locator('.chat[data-session-id="s_codex"] .chat-list')
    const history = await wholeHistory(original)
    return history.includes('Got it: hello') && !history.includes('only in the fork')
  }))
  await box.press('ArrowUp')
  const recalledOriginal = await box.inputValue()
  check('the original recalls its own last prompt', recalledOriginal === 'first follow-up', recalledOriginal)
  await box.fill('')

  // Use the existing fork so the adopted-host check later can reopen the original as it was.
  const rewindSourceTab = page.locator('.pane .tab').filter({
    has: page.getByText('Codex chat only (fork)', { exact: true }),
  })
  await rewindSourceTab.click()
  await page.locator('.chat-list').getByText('Got it: only in the fork. This reply came in pieces.', { exact: true }).waitFor()
  if (!(await settled(page))) throw new Error('The rewind source chat did not finish its previous turn')
  for (const prompt of ['Edit this prompt', 'Later prompt to leave behind']) {
    await box.fill(prompt)
    await box.press('Enter')
    check('the source chat answers ' + prompt, await until(() => page.getByText('Got it: ' + prompt + '. This reply came in pieces.', { exact: true }).isVisible()))
    await settled(page)
  }
  const currentFile = join(work, 'tracked.txt')
  const initialContents = readFileSync(currentFile, 'utf8')
  const currentContents = 'The latest working file.\n'
  writeFileSync(currentFile, currentContents)
  const rewindMenu = page.locator('.chat-rewind-menu')
  const rewind = rewindButton('Edit this prompt')
  await rewind.click()
  check('rewind explains that the files will stay as they are', await rewindMenu.getByText('Files stay as they are. Both chats use the same files.').isVisible())
  check('rewind offers the conversation only', (await rewindMenu.getByRole('menuitem').allTextContents()).join(',') === 'Restore conversation,Never mind')
  await capture('codex-chat-rewind.png')
  await rewindMenu.getByRole('menuitem', { name: 'Never mind' }).click()
  check('cancel keeps the original open', await rewind.isVisible() && !sent().some((m) => m.method === 'thread/fork' && m.params.beforeTurnId))
  await box.fill('the original draft')
  await rewind.click()
  await rewindMenu.getByRole('menuitem', { name: 'Restore conversation' }).click()
  const rewound = () => sessions().find((s) => s.vendorSessionId === REWOUND)
  const history = page.locator('.chat-list')
  check('rewind opens a separate chat in the same folder', await until(() => rewound()?.cwd === work && !rewound()?.forkOf && !rewound()?.forkAt))
  check('the rewound chat keeps earlier turns and omits the selected and later turns', await until(async () => {
    const text = await history.innerText()
    return text.includes('Got it: only in the fork') && !text.includes('Edit this prompt') && !text.includes('Later prompt to leave behind')
  }))
  check('rewinding restores the chosen prompt as an unsent draft', (await box.inputValue()) === 'Edit this prompt' &&
    !sent().some((m) => m.method === 'turn/start' && m.params.threadId === REWOUND))
  check('rewind leaves the working file alone', readFileSync(currentFile, 'utf8') === currentContents)
  writeFileSync(currentFile, initialContents)
  await rewindSourceTab.click()
  check('rewind keeps the original history and its draft', await until(async () =>
    (await history.innerText()).includes('Later prompt to leave behind') && (await box.inputValue()) === 'the original draft'))
  // Edit a past message without using the draft or sending to the original thread.
  const editable = history.locator('.chat-user').filter({ has: page.getByText('Edit this prompt', { exact: true }) })
  const pencil = editable.getByRole('button', { name: 'Edit message' })
  await editable.hover()
  await pencil.click()
  const editor = history.locator('.chat-user').getByRole('region', { name: 'Editing message' })
  const editedPrompt = 'Summarize the changes in two sentences.'
  check('the editor starts with the selected text', await editor.getByRole('textbox').inputValue() === 'Edit this prompt')
  await editor.getByRole('textbox').fill('   ')
  check('an empty edit cannot be sent', await editor.getByRole('button', { name: 'Send', exact: true }).isDisabled())
  await editor.getByRole('textbox').fill(editedPrompt)
  // Another window with this chat keeps its edit of the same message in the same place.
  const keptEdits = () => page.evaluate(() => Object.values(JSON.parse(localStorage.getItem('oyakata.chatEdits') ?? '{}')).map(([, words]) => words))
  const key = await page.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('oyakata.chatEdits')))[0])
  const cancel = editor.getByRole('button', { name: 'Cancel' })
  await cancel.click()
  check('cancelled, what was written over a sent message is not kept', (await keptEdits()).length === 0)
  await page.evaluate((key) => localStorage.setItem('oyakata.chatEdits', JSON.stringify({ [key]: ['Edit this prompt', 'written in another window'] })), key)
  await editable.hover()
  await pencil.click()
  check('the pencil starts from the message, and leaves the other window’s edit', await editor.getByRole('textbox').inputValue() === 'Edit this prompt' &&
    (await keptEdits()).join() === 'written in another window')
  await cancel.click()
  check('cancelled without a word of its own, too', (await keptEdits()).join() === 'written in another window')
  await editable.hover()
  await pencil.click()
  await editor.getByRole('textbox').fill(editedPrompt)
  await originalTab.click()
  await rewindSourceTab.click()
  check('what was written over a sent message is there after another tab', await until(async () => (await editor.getByRole('textbox').inputValue({ timeout: 1000 })) === editedPrompt))
  await editor.getByRole('button', { name: 'Send', exact: true }).click()
  check('the edited chat answers the new message', await until(async () => (await history.innerText()).includes('Got it: ' + editedPrompt)))
  const editedTurns = sent().filter((m) => m.method === 'turn/start' && m.params.input.some((x) => x.text === editedPrompt))
  check('the edit was sent once, to the new thread only', editedTurns.length === 1 && editedTurns[0].params.threadId === EDITED)
  check('the new chat omits the replaced message and later turns', !(await history.innerText()).includes('Edit this prompt') &&
    !(await history.innerText()).includes('Later prompt to leave behind'))
  await rewindSourceTab.click()
  check('editing kept the original messages and the original draft', await until(async () =>
    (await history.innerText()).includes('Later prompt to leave behind') && (await box.inputValue()) === 'the original draft'))
  check('sent, the edit is not brought back', (await editor.count()) === 0)
  await page.keyboard.press(command('Control+Shift+D'))
  const right = page.locator('.right-side')
  const comparison = right.getByRole('combobox', { name: 'Compare changes with' })
  await comparison.selectOption({ label: 'Last turn' })
  check('a turn whose diff was never recorded has an empty record', await until(() => right.getByText('No recorded diff for this turn.').isVisible()))
  await box.fill('Show recorded changes')
  await box.press('Enter')
  check('last turn waits while the current turn is still working', await until(() => right.getByText('Wait for the current turn to finish.').isVisible()))
  writeFileSync(finishRecordedChanges, '')
  const recorded = right.getByRole('region', { name: 'Last turn', exact: true })
  await recorded.waitFor()
  check('last turn uses the latest diff for this conversation, replacing any earlier update', await until(async () =>
    (await recorded.locator('.changes-name').allTextContents()).join(',') === 'recorded notes.txt,recorded second.txt,mode only.sh,new name.txt,empty file.txt,deleted.txt,copy.txt'))
  await recorded.getByRole('button', { name: /recorded notes.txt/ }).click()
  check('the recorded lines open in the existing diff view', await recorded.getByText('A recorded change', { exact: false }).isVisible())
  check('a mode-only change shows its file and change type', await recorded.locator('.changes-file', { hasText: 'mode only.sh' }).getByText('File mode changed').isVisible())
  for (const [file, operation] of [['new name.txt', 'File renamed'], ['empty file.txt', 'File added'], ['deleted.txt', 'File deleted'], ['copy.txt', 'File copied']]) {
    const row = recorded.locator('.changes-file', { has: page.getByText(file, { exact: true }) })
    check(operation + ' is shown for ' + file + ' with no text hunks', await row.getByText(operation, { exact: true }).isVisible())
  }
  const newTags = (file) => recorded.locator('.changes-file', { has: page.getByText(file, { exact: true }) }).locator('.changes-tag', { hasText: 'New' }).count()
  check('a file added in the turn with lines is marked New', await newTags('recorded notes.txt') === 1 && await newTags('new name.txt') === 0 && await newTags('empty file.txt') === 0)
  check('a header-only rename preserves the actual old path',await recorded.getByRole('button', { name: /new name\.txt/ }).getAttribute('title') === 'a/old name.txt → new name.txt')
  check('recognized header-only changes are not marked unsupported', !(await right.getByText('Some changes in this turn cannot be shown.').isVisible()))
  await capture('codex-chat-last-turn.png')
  await originalTab.click()
  await comparison.selectOption({ label: 'Last turn' })
  check('a different conversation in the same folder does not inherit the diff', await until(() => right.getByText('No recorded diff for this turn.').isVisible()))
  await rewindSourceTab.click()
  await comparison.selectOption({ label: 'Last turn' })
  await recorded.waitFor()
  await box.fill('Report an oversized diff')
  await box.press('Enter')
  check('a diff larger than the JSON line limit invalidates the earlier snapshot', await until(async () =>
    (await right.getByText('The recorded turn diff is too large to show.').isVisible()) && (await recorded.count()) === 0))
  await box.fill('No files need changing')
  await box.press('Enter')
  check('the next turn without a diff clears the old recorded files', await until(async () =>
    (await right.getByText('No recorded diff for this turn.').isVisible()) && (await recorded.count()) === 0))
  const undoOne = join(work, 'undo one.txt')
  const undoNew = join(work, 'undo new.txt')
  writeFileSync(undoOne, 'first\nmiddle\nlast\n')
  await box.fill('Edit two files')
  await box.press('Enter')
  const undoTurn = right.getByRole('button', { name: "Undo this turn's changes…" })
  await undoTurn.waitFor()
  writeFileSync(undoOne, 'first\nmine\nlast\n')
  await undoTurn.click()
  check('a turn whose lines were changed since is not undone, and the file is named', await until(async () =>
    (await right.getByRole('alert').innerText()).includes('undo one.txt')) && readFileSync(undoOne, 'utf8') === 'first\nmine\nlast\n' && existsSync(undoNew))
  writeFileSync(undoOne, 'first\nagent\nlast\nmine\n')
  await undoTurn.click()
  const undone = right.getByText("The turn's changes were undone in 2 files.")
  await undone.waitFor()
  check('undoing the turn takes back what it edited and made, and leaves the line written since', readFileSync(undoOne, 'utf8') === 'first\nmiddle\nlast\nmine\n' && !existsSync(undoNew))
  check('an undone turn is not offered to be undone again', await undoTurn.count() === 0)
  check('it asked first, with the files and what it does not undo', await page.evaluate(() => {
    const asked = globalThis.oyakataTestDialogs.at(-1)
    return asked.includes('undo one.txt') && asked.includes('undo new.txt') && asked.includes('shell commands')
  }))
  await right.getByRole('button', { name: 'Redo', exact: true }).click()
  await undone.waitFor({ state: 'detached' })
  check('and that can be undone', readFileSync(undoOne, 'utf8') === 'first\nagent\nlast\nmine\n' && readFileSync(undoNew, 'utf8') === 'made\n')
  check('and undone again after that', await until(() => undoTurn.isVisible()))
  // The folder as it was, for the move that follows.
  rmSync(undoOne)
  rmSync(undoNew)
  const hook = (currentHash, trustStatus) => writeFileSync(hooksKnown, JSON.stringify([{ key: 'hooks.json:pre_tool_use:0:0', currentHash, trustStatus, enabled: true, isManaged: false, source: 'project', eventName: 'preToolUse', matcher: 'Bash', command: 'node check.mjs \u202e\u200b--all' }]))
  const hooksNote = page.locator('.codex-hooks-note')
  const answered = async (text) => { await box.fill(text); await box.press('Enter'); await until(async () => (await history.innerText()).includes('Got it: ' + text)) }
  check('nothing is said of hooks where there is none', (await hooksNote.count()) === 0)
  hook('sha256:1', 'untrusted')
  await answered('One hook now')
  check('a hook Codex leaves out until it is reviewed is said, with the way to its review', await until(async () =>
    (await hooksNote.innerText()).includes('1 Codex hook does not run until you review it.') && await hooksNote.getByRole('button', { name: 'Review hooks' }).isVisible()))
  await capture('codex-chat-hooks.png')
  await hooksNote.getByRole('button', { name: 'Close' }).click()
  await answered('The same hook')
  await page.waitForTimeout(500)
  check('closed, the same hook is not said again', (await hooksNote.count()) === 0)
  hook('sha256:2', 'modified')
  await answered('The hook changed')
  check('a changed hook is said again', await until(() => hooksNote.getByText('1 Codex hook does not run until you review it.').isVisible()))
  await hooksNote.getByRole('button', { name: 'Review hooks' }).click()
  const review = page.getByRole('dialog', { name: 'Review hooks' })
  const shown = await review.innerText()
  check('the review shows when it runs and what, with unseen letters as codes, and that it changed', ['PreToolUse · Bash', 'node check.mjs <U+202E><U+200B>--all', 'Changed since you trusted it'].every((words) => shown.includes(words)), shown)
  await capture('codex-chat-hooks-review.png')
  check('nothing is trusted before the person presses for it', !sent().some((m) => m.method === 'config/batchWrite'))
  await review.getByRole('button', { name: 'Trust', exact: true }).click()
  check('Codex is asked to trust the hook as it was shown', await until(() => sent().some((m) => m.method === 'config/batchWrite' &&
    JSON.stringify(m.params.edits) === JSON.stringify([{ keyPath: 'hooks.state', value: { 'hooks.json:pre_tool_use:0:0': { trusted_hash: 'sha256:2' } }, mergeStrategy: 'upsert' }]))))
  check('the review closes, and one changed meanwhile is said to run in new chats', await until(async () =>
    (await review.count()) === 0 && await hooksNote.getByText('The hooks you trusted run in new chats, not in this one.').isVisible()))
  // Codex's server knows no commands: what its own terminal does for these, the app does.
  const said = () => sent().flatMap((m) => (m.params?.input ?? []).map((x) => x.text ?? ''))
  await box.fill('/init')
  await box.press('Enter')
  check('/init asks for an AGENTS.md in words', await until(() => said().some((words) => words.startsWith('Write an AGENTS.md for this folder'))) && !said().includes('/init'))
  await settled(page)
  const threadsThen = sent().filter((m) => m.method === 'thread/start').length
  const startsBeforeNew = appServers()
  await box.fill('/new')
  await box.press('Enter')
  check('/new starts another conversation in the session', await until(() => sent().filter((m) => m.method === 'thread/start').length === threadsThen + 1) &&
    await until(async () => !(await history.innerText()).includes('Write an AGENTS.md')) && appServers() === startsBeforeNew + 1)
  check('and is not sent as words, nor left in the box', !said().includes('/new') && (await box.inputValue()) === '')
  await app.close()
  await checkAdoptedHandoff()
} finally {
  await app.close().catch(() => {})
}
console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
