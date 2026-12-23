import { appendFileSync, readFileSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { join } from 'node:path'
const args = process.argv.slice(2)
if (args[0] === 'auth' || args.includes('--version')) { console.log(args[0] === 'auth' ? '{"loggedIn":true}' : '2.1.351 (Claude Code)'); process.exit(0) }
const log = (o) => appendFileSync(join(process.env.WALK_DATA, 'heard.log'), JSON.stringify({ at: new Date().toISOString(), session: process.env.OYAKATA_SESSION_ID, ...o }) + '\n')
log({ start: args.join(' ').slice(0, 300), cwd: process.cwd() })
const out = (o) => process.stdout.write(JSON.stringify({ session_id: 'stand-in', ...o }) + '\n')
out({ type: 'system', subtype: 'init', model: 'stand-in', permissionMode: 'default', slash_commands: [] })
const say = async (text) => {
  out({ type: 'assistant', parent_tool_use_id: null, message: { id: 'msg_' + Date.now(), model: 'stand-in', role: 'assistant', content: [{ type: 'text', text }] } })
  await hook('Stop')
  out({ type: 'result', subtype: 'success', is_error: false, terminal_reason: 'completed', result: text })
}
const at = args.indexOf('--settings')
const hooks = at >= 0 ? (() => { try { return JSON.parse(readFileSync(args[at + 1], 'utf8')).hooks ?? {} } catch { return {} } })() : {}
const hook = (name, more = {}) => {
  const url = hooks[name]?.[0]?.hooks?.[0]?.url
  return url ? fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ hook_event_name: name, session_id: 'stand-in', ...more }) }).catch(() => {}) : Promise.resolve()
}
let rest = ''
process.stdin.setEncoding('utf8').on('data', async (d) => {
  rest += d
  for (let i; (i = rest.indexOf('\n')) >= 0; ) {
    const m = JSON.parse(rest.slice(0, i)); rest = rest.slice(i + 1)
    if (m.type === 'control_request') out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: m.request.subtype === 'initialize' ? { commands: [], models: [] } : {} } })
    if (m.type === 'control_response') { log({ decision: m.response }); say('The guide is written: ' + m.response?.response?.behavior) }
    if (m.type !== 'user') continue
    const text = m.message.content.filter((c) => c.type === 'text').map((c) => c.text).join('')
    log({ heard: text })
    await hook('UserPromptSubmit', { prompt: text })
    if (text.includes('Write the guide')) {
      out({ type: 'control_request', request_id: 'ask-1', request: { subtype: 'can_use_tool', tool_name: 'Write', input: { file_path: 'guide.md', content: '# Guide' }, tool_use_id: 'toolu_1' } })
      void hook('PermissionRequest', { tool_name: 'Write', tool_input: { file_path: 'guide.md', content: '# Guide' } })
    } else if (text.includes('Check the docs')) {
      const p = spawn(`oyakata session new --agent claude --view chat --name Writer --cwd "${process.env.WALK_WORK}" --report --message "Write the guide"`, { shell: true, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
      let said = ''
      p.stdout.on('data', (b) => { said += b }); p.stderr.on('data', (b) => { said += b })
      p.on('close', (code) => { log({ asked: said, code }); say('I asked Writer to write the guide.') })
    } else say('Noted.')
  }
})
