// For the checks of sessions cut off in the middle of a turn as their session host ends: a stand-in for
// Claude Code whose turn can be made to last, and the end of the host.

import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { alive } from './testData.mjs'

/**
 * Claude Code, in its stream mode or a terminal. In the folder OYAKATA_E2E_DIR it notes each start (`<session>.starts`),
 * what it gets (`.got`) and has done (`.done`). A turn that says "wait for it" does not end. A file `.cue` begins
 * a turn with its words, as someone who types there would; `.quit` ends the agent.
 */
export const claudeThatWaits = `import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
const args = process.argv.slice(2)
if (args[0] === 'auth' || args.includes('--version')) {
  console.log(args[0] === 'auth' ? '{"loggedIn":true}' : '2.1.333 (Claude Code)')
  process.exit(0)
}
const value = (flag) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined)
const at = (name) => join(process.env.OYAKATA_E2E_DIR, process.env.OYAKATA_SESSION_ID + '.' + name)
appendFileSync(at('starts'), process.pid + '\\n')
const given = value('--settings')
const settings = given ? JSON.parse(given.startsWith('{') ? given : readFileSync(given, 'utf8')) : {}
const id = value('--session-id') ?? value('--resume')
const hook = async (name, extra = {}) => {
  const url = settings.hooks?.[name]?.[0]?.hooks?.[0]?.url
  if (url) await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ hook_event_name: name, session_id: id, ...extra }) }).catch(() => {})
}
const dir = join(process.env.CLAUDE_CONFIG_DIR, 'projects', 'e2e-project')
mkdirSync(dir, { recursive: true })
let last = null
const record = (type, text) => {
  const uuid = randomUUID()
  appendFileSync(join(dir, id + '.jsonl'), JSON.stringify({ sessionId: id, timestamp: new Date().toISOString(), type, uuid, parentUuid: last, message: { role: type, content: [{ type: 'text', text }] } }) + '\\n')
  last = uuid
}
setInterval(() => {
  if (existsSync(at('quit'))) {
    rmSync(at('quit'))
    process.exit(0)
  }
  if (!existsSync(at('cue'))) return
  const text = readFileSync(at('cue'), 'utf8')
  if (!text) return
  rmSync(at('cue'))
  void answer(text)
}, 100)
const chat = args.includes('-p')
const out = (o) => chat && process.stdout.write(JSON.stringify({ session_id: id, ...o }) + '\\n')
const answer = async (text) => {
  appendFileSync(at('got'), text + '\\n====\\n')
  record('user', text)
  await hook('UserPromptSubmit', { prompt: text })
  await new Promise((r) => (text.includes('wait for it') ? 0 : setTimeout(r, 500)))
  record('assistant', 'Done.')
  out({ type: 'assistant', parent_tool_use_id: null, message: { id: 'msg_' + randomUUID(), model: 'stand-in', role: 'assistant', content: [{ type: 'text', text: 'Done.' }] } })
  out({ type: 'result', subtype: 'success', is_error: false, terminal_reason: 'completed' })
  await hook('Stop')
  appendFileSync(at('done'), text + '\\n')
}
out({ type: 'system', subtype: 'init', model: 'stand-in', permissionMode: 'default', slash_commands: [] })
if (!chat) {
  process.stdout.write('\\x1b[?2004hstand-in agent ready\\r\\n')
  process.stdin.setRawMode?.(true)
  void hook('SessionStart')
}
let rest = ''
process.stdin.setEncoding('utf8').on('data', (d) => {
  rest += d
  for (let i; (i = rest.search(chat ? /\\n/ : /\\r/)) >= 0; ) {
    const line = rest.slice(0, i).replace(/\\x1b\\[20[01]~/g, '').trim()
    rest = rest.slice(i + 1)
    if (!chat) {
      if (line) void answer(line)
      continue
    }
    const m = JSON.parse(line)
    if (m.type === 'control_request') out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: m.request.subtype === 'initialize' ? { commands: [], models: [] } : {} } })
    if (m.type === 'user') void answer(m.message.content.filter((c) => c.type === 'text').map((c) => c.text).join(''))
  }
})
`

/** Ends the session host of the app whose data is in `data` with all it runs, by its number: as another program would. */
export async function endHost(data) {
  const file = join(data, 'session-host.json')
  const pid = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')).pid : 0
  if (!pid) return false
  if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true })
  else {
    const rows = spawnSync('ps', ['-axo', 'pid=,ppid='], { encoding: 'utf8' }).stdout.split('\n').map((row) => row.trim().split(/\s+/).map(Number))
    const all = [pid]
    for (const one of all) all.push(...rows.filter(([, parent]) => parent === one).map(([child]) => child))
    for (const one of all) {
      try {
        process.kill(one, 'SIGKILL')
      } catch (err) {
        // What the host ran can end by itself once the host has.
        if (err.code !== 'ESRCH') throw err
      }
    }
  }
  for (const end = Date.now() + 30_000; Date.now() < end; await new Promise((r) => setTimeout(r, 100))) if (!alive(pid)) return true
  return false
}
