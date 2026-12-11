// A stand-in for `claude mcp ...` used by the settings check: no real server is started and no
// sign-in opens. Its servers live in the file named by FAKE_MCP_FILE.
import { readFileSync, writeFileSync } from 'node:fs'

const file = process.env.FAKE_MCP_FILE
const [group, action, ...rest] = process.argv.slice(2)
const servers = JSON.parse(readFileSync(file, 'utf8'))
const save = () => writeFileSync(file, JSON.stringify(servers))
const word = { ok: '✔ Connected', auth: '! Needs authentication', bad: '✘ Failed to connect' }
if (group !== 'mcp') process.exit(2)
if (action === 'list') {
  console.log('Checking MCP server health…')
  for (const s of servers) console.log(s.name + ': ' + s.target + ' - ' + word[s.state])
} else if (action === 'add') {
  const dash = rest.indexOf('--')
  const head = dash < 0 ? rest : rest.slice(0, dash)
  const name = head[dash < 0 ? head.length - 2 : head.length - 1]
  const target = dash < 0 ? head[head.length - 1] : rest.slice(dash + 1).join(' ')
  servers.push({ name, target, state: 'ok', args: rest })
  save()
} else if (action === 'remove') {
  servers.splice(servers.findIndex((s) => s.name === rest[rest.length - 1]), 1)
  save()
} else if (action === 'login' || action === 'logout') {
  servers.find((s) => s.name === rest[0]).state = action === 'login' ? 'ok' : 'auth'
  save()
}
