// A stand-in for the parts of Codex that keep its MCP servers: `codex mcp list|login|logout` and the
// settings of `codex app-server`. It starts no server and opens no sign-in. What it holds is in the file
// named by FAKE_CODEX_MCP: { version, user: {name: table}, project: {name: table}, auth, asked, refuse, lost }.
// With `refuse` it changes nothing and says why; with `lost` it makes the change and answers with an error.
// With a fake-mcp.json in CODEX_HOME, that one is used: each account has its own.
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'

const own = join(process.env.CODEX_HOME ?? '', 'fake-mcp.json')
const file = existsSync(own) ? own : process.env.FAKE_CODEX_MCP
const read = () => JSON.parse(readFileSync(file, 'utf8'))
// The app runs `mcp list` and `app-server` side by side, and the check reads the file too: written
// elsewhere and put in its place, it is never read half written.
const save = (all) => {
  const next = `${file}.${process.pid}`
  writeFileSync(next, JSON.stringify(all, null, 1))
  for (let tries = 0; ; tries++) {
    try {
      return renameSync(next, file)
    } catch (why) {
      // Windows may refuse while another program has the file open for a moment.
      if (tries >= 50 || why.code !== 'EPERM' && why.code !== 'EACCES' && why.code !== 'EBUSY') throw why
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20)
    }
  }
}
const [group, action, name] = process.argv.slice(2)

if (group === 'mcp') {
  const all = read()
  all.asked.push(process.argv.slice(2).join(' '))
  if (action === 'login') all.auth[name] = 'o_auth'
  if (action === 'logout') all.auth[name] = 'not_logged_in'
  save(all)
  if (action === 'list') {
    console.log(JSON.stringify(Object.entries({ ...all.user, ...all.project }).map(([key, table]) => ({
      name: key,
      enabled: table.enabled !== false,
      transport: table.url
        ? { type: 'streamable_http', url: table.url, http_headers: table.http_headers ?? null }
        : { type: 'stdio', command: table.command, args: table.args ?? [], env: table.env ?? null, env_vars: table.env_vars ?? [] },
      auth_status: all.auth[key] ?? 'unsupported',
    }))))
  }
} else if (group === 'app-server') {
  const say = (message) => process.stdout.write(JSON.stringify(message) + '\n')
  createInterface({ input: process.stdin }).on('line', (line) => {
    const { id, method, params } = JSON.parse(line)
    if (id === undefined) return
    const all = read()
    if (method === 'initialize') return say({ id, result: {} })
    if (method === 'config/read') return say({ id, result: { config: {}, layers: [
      { name: { type: 'project', dotCodexFolder: all.projectFolder }, version: 'p1', config: { mcp_servers: all.project } },
      { name: { type: 'user', file: 'config.toml', profile: null }, version: `v${all.version}`, config: { mcp_servers: all.user } },
    ] } })
    if (method !== 'config/batchWrite') return say({ id, error: { code: -32601, message: 'not here' } })
    all.asked.push(params)
    if (all.refuse) {
      save(all)
      return say({ id, error: { code: -32600, message: `Invalid configuration: ${all.refuse}`, data: { config_write_error_code: 'configValidationError' } } })
    }
    for (const { keyPath, value } of params.edits) {
      const [, key, enabled] = /^mcp_servers\."([^"]+)"(\.enabled)?$/.exec(keyPath)
      if (enabled) all.user[key].enabled = value
      else if (value === null) delete all.user[key]
      else all.user[key] = value
    }
    all.version++
    save(all)
    if (all.lost) return say({ id, error: { code: -32603, message: 'late' } })
    say({ id, result: { status: 'ok', version: `v${all.version}` } })
  })
} else process.exit(2)
