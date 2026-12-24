// Run only on a fresh GitHub-hosted Windows runner (.github/workflows/existing-setup.yml).
// Someone who has used Claude Code and Codex for a while starts using Oyakata, and later stops: the
// real CLIs, with settings and conversations of their own, then the published installer, then its
// uninstaller. No one is signed in: the CLIs' settings name a stand-in for the model services on this
// computer (standInModels.mjs), which also shows what reached the model.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { dirname, join, relative } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { chromium } from 'playwright-core'
import { codexHookIdentity } from '../../../packages/core/src/codexHooks.ts'
import { spawnHidden, spawnSyncHidden } from '../src/shared/hiddenChild.ts'
import { standInModels } from './standInModels.mjs'

const require = createRequire(import.meta.url)
const pty = require('node-pty')
const { Terminal } = require('@xterm/headless')

const { RUNNER_ENVIRONMENT, GITHUB_ACTIONS, CHECK_ROOT: root, APPDATA, LOCALAPPDATA } = process.env
assert(GITHUB_ACTIONS === 'true' && RUNNER_ENVIRONMENT === 'github-hosted' && process.platform === 'win32' && root)
const home = homedir()
/** One of the two for a run of its own, or both. */
const agents = process.env.CHECK_AGENT ? [process.env.CHECK_AGENT] : ['claude', 'codex']
const data = join(APPDATA, 'Oyakata')
const installed = join(LOCALAPPDATA, 'Programs', 'oyakata')
const exe = join(installed, 'Oyakata.exe')
const project = join(home, 'example-shop')
const shots = join(root, 'shots')
const hookLog = join(root, 'hooks.jsonl')
mkdirSync(shots, { recursive: true })
assert(!existsSync(data) && !existsSync(installed), 'Expected a clean runner')
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(ci$|oyakata_|node_|github_|gh_|actions_|runner_|claude|codex|anthropic|openai)/i.test(name)))
Object.assign(env, { CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', DISABLE_AUTOUPDATER: '1' })
const sh = (line, cwd = project, timeout = 120000) => {
  const ran = spawnSyncHidden('cmd.exe', ['/d', '/s', '/c', `"${line}"`], { cwd, env, encoding: 'utf8', timeout, windowsVerbatimArguments: true })
  return `${ran.stdout ?? ''}${ran.stderr ?? ''}`.trim()
}
const put = (file, content) => {
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, typeof content === 'string' ? content : JSON.stringify(content, null, 2))
}
async function until(test, reason, seconds = 60) {
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await wait(250)) {
    const found = await test()
    if (found) return found
  }
  // Said as it is by then, not as it was when the wait began.
  throw Error(typeof reason === 'function' ? reason() : reason)
}

const results = []
const note = (name, value, detail = '') => {
  results.push([name, value, detail])
  console.log(`${value === true ? 'YES ' : value === false ? 'NO  ' : 'INFO'} ${name}${value === true || value === false ? '' : `: ${value}`}${detail ? ` (${detail})` : ''}`)
}
/** One step of the way: what stops it is written down, and the next one goes on. */
async function step(name, run) {
  console.log(`--- ${name}`)
  try {
    return await run()
  } catch (err) {
    note(name, false, String(err?.message ?? err).slice(0, 1500))
  }
}

// ---- What they had before: settings of their own for both agents.

const models = await standInModels()
mkdirSync(project)
sh('git init -q -b main && git config user.email example@example.com && git config user.name Example')
const slash = (path) => path.replaceAll('\\', '/')
const server = join(root, 'mcp-server.mjs')
put(server, `import { createInterface } from 'node:readline'
const name = process.argv[2]
createInterface({ input: process.stdin }).on('line', (line) => {
  const m = JSON.parse(line)
  if (m.id === undefined) return
  const result = m.method === 'initialize' ? { protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name, version: '1' } }
    : m.method === 'tools/list' ? { tools: [{ name: name + '_lookup', description: 'Looks up ' + name, inputSchema: { type: 'object', properties: {} } }] } : {}
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: m.id, result }) + '\\n')
})
`)
const hook = join(root, 'hook.mjs')
put(hook, `import { appendFileSync } from 'node:fs'
let text = ''
process.stdin.on('data', (d) => (text += d)).on('end', () => appendFileSync(${JSON.stringify(hookLog)}, JSON.stringify({ agent: process.argv[2], ...JSON.parse(text) }) + '\\n'))
`)
const mcp = (name) => ({ command: 'node', args: [slash(server), name] })
const skill = (name) => `---\nname: ${name}\ndescription: Checks the tides for the example shop\n---\nSay the tide.\n`

const claude = join(home, '.claude')
put(join(claude, 'CLAUDE.md'), 'Their own word is USER-NOTE.\n')
put(join(project, 'CLAUDE.md'), 'The project word is PROJECT-NOTE.\n')
put(join(claude, 'skills', 'tide-check', 'SKILL.md'), skill('tide-check'))
put(join(claude, 'agents', 'lamp-keeper.md'), '---\nname: lamp-keeper\ndescription: Keeps the lamp\n---\nKeep the lamp.\n')
put(join(claude, 'commands', 'ship-it.md'), 'The command said SHIP-IT-TEXT.\n')
put(join(project, '.mcp.json'), { mcpServers: { harbor: mcp('harbor') } })
put(join(claude, 'settings.json'), {
  env: { ANTHROPIC_BASE_URL: models.url, ANTHROPIC_AUTH_TOKEN: 'stand-in' },
  model: 'claude-sonnet-5-6',
  enabledMcpjsonServers: ['harbor'],
  permissions: { defaultMode: 'acceptEdits', allow: ['Bash(git --version)'], deny: ['Bash(git status:*)'] },
  hooks: { UserPromptSubmit: [{ hooks: [{ type: 'command', command: `node "${slash(hook)}" claude` }] }] },
})
const trusted = { hasTrustDialogAccepted: true, hasCompletedProjectOnboarding: true }
put(join(home, '.claude.json'), {
  hasCompletedOnboarding: true, theme: 'dark', mcpServers: { lantern: mcp('lantern') },
  projects: { [project]: trusted, [slash(project)]: trusted },
})

const codex = join(home, '.codex')
const codexConfig = join(codex, 'config.toml')
const codexHook = `node ${slash(hook)} codex`
const codexTrust = createHash('sha256').update(codexHookIdentity('user_prompt_submit', codexHook, 10)).digest('hex')
put(join(codex, 'AGENTS.md'), 'Their own word is USER-NOTE.\n')
put(join(project, 'AGENTS.md'), 'The project word is PROJECT-NOTE.\n')
put(join(codex, 'skills', 'tide-check', 'SKILL.md'), skill('tide-check'))
put(join(codex, 'rules', 'default.rules'), 'prefix_rule(pattern=["git", "status"], decision="forbidden")\nprefix_rule(pattern=["git", "--version"], decision="allow")\n')
put(codexConfig, `model = "gpt-6.2-sol"
model_provider = "standin"
approval_policy = "on-request"
sandbox_mode = "read-only"

[model_providers.standin]
name = "Stand-in"
base_url = "${models.url}/v1"
wire_api = "responses"
experimental_bearer_token = "stand-in"

[mcp_servers.lantern]
command = "node"
args = ["${slash(server)}", "lantern"]

[[hooks.UserPromptSubmit]]
[[hooks.UserPromptSubmit.hooks]]
type = "command"
command = "${codexHook}"
timeout = 10

[hooks.state.'${codexConfig}:user_prompt_submit:0:0']
trusted_hash = "sha256:${codexTrust}"

[projects.'${project}']
trust_level = "trusted"
`)
sh('git add -A && git commit -q -m Start')

// ---- What reached the model with a message, and what their settings did about it.

const hooksRan = () => existsSync(hookLog) ? readFileSync(hookLog, 'utf8').trim().split('\n').map((line) => JSON.parse(line)) : []
const sent = (agent, message) => models.requests.filter((one) => one.agent === agent && one.texts?.includes(message) && (agent === 'codex' || (one.body.tools ?? []).length))
async function reached(where, agent, message, before = []) {
  const request = await until(() => sent(agent, message).at(-1), `"${message}" did not reach the model`, 40)
  const body = JSON.stringify(request.body)
  note(`${where}: their own instructions (CLAUDE.md / AGENTS.md)`, body.includes('USER-NOTE'))
  note(`${where}: the project's instructions`, body.includes('PROJECT-NOTE'))
  note(`${where}: their own MCP server's tool`, body.includes('lantern_lookup') || body.includes('lantern'), body.includes('lantern_lookup') ? '' : 'named only')
  if (agent === 'claude') note(`${where}: the project's MCP server's tool`, body.includes('harbor_lookup'))
  if (agent === 'claude') note(`${where}: their own subagent`, body.includes('lamp-keeper'))
  note(`${where}: their skill`, body.includes('tide-check'))
  note(`${where}: the model of their settings`, request.body.model === (agent === 'claude' ? 'claude-sonnet-5-6' : 'gpt-6.2-sol'), request.body.model)
  for (const text of before) note(`${where}: knows what was said before ("${text}")`, body.includes(text))
  const ran = hooksRan().filter((one) => one.agent === agent && one.prompt === message)
  note(`${where}: their hook ran, once`, ran.length === 1, `${ran.length} times${ran[0]?.permission_mode ? `, in ${ran[0].permission_mode}` : ''}`)
  if (agent === 'codex') note(`${where}: sandbox told to the model`, /sandbox_mode[^.]{0,60}?(read-only|workspace-write|danger-full-access)/.exec(body)?.[1] ?? 'not found')
}
/** What came of a command it was made to run. */
async function commandResult(agent, message, seconds = 40) {
  await until(() => sent(agent, message).length, () => `"${message}" did not reach the model: ${JSON.stringify(models.requests.slice(-4).map((one) => [one.agent, one.asked]))}`, 60)
  const from = models.requests.indexOf(sent(agent, message).at(-1))
  return until(() => models.requests.slice(from + 1).find((one) => one.agent === agent && one.result)?.result, 'no result', seconds).catch(() => null)
}

// ---- The plain CLIs, in a terminal.

function terminal(line, file = 'cmd.exe', args = ['/d', '/c', line], extra = {}) {
  const screen = new Terminal({ cols: 140, rows: 45, allowProposedApi: true })
  const p = pty.spawn(file, args, { cols: 140, rows: 45, cwd: project, env: { ...env, ...extra } })
  let over = false
  let raw = ''
  p.onData((d) => { raw += d; screen.write(d) })
  screen.onData((d) => { if (!over) p.write(d) })
  p.onExit(() => (over = true))
  const text = () => Array.from({ length: 45 }, (_, i) => screen.buffer.active.getLine(screen.buffer.active.viewportY + i)?.translateToString(true) ?? '').join('\n')
  return {
    text,
    over: () => over,
    raw: () => raw,
    async say(message) {
      p.write(message)
      await wait(1500)
      p.write('\r')
    },
    press: (key) => p.write(key),
    async shows(what, seconds = 60) {
      await until(() => what.test(text()), () => `The terminal does not show ${what}:\n${text().trim()}\n${over ? 'ended' : 'running'}, wrote ${JSON.stringify(raw.slice(-600))}`, seconds)
    },
    async end() {
      for (const key of ['\x03', '\x03', '\x03']) {
        if (over) return
        p.write(key)
        await wait(700)
      }
      if (!over) p.kill()
      await wait(1000)
    },
  }
}
const READY = { claude: /Claude Code v/, codex: /›|OpenAI Codex/ }
async function inTerminal(line, agent, messages, reply = true) {
  const t = terminal(line)
  try {
    await t.shows(READY[agent], 45)
    await wait(5000)
    // Claude Code asks this once: they keep what they have.
    if (/Make auto mode your/.test(t.text())) {
      note(`${line}: Claude Code asked about auto mode, and they said no`, 'yes')
      t.press('\x1b')
      await wait(3000)
    }
    console.log(`[${line}]\n${t.text().trim()}`)
    for (const message of messages) {
      await t.say(message)
      if (reply) await until(() => sent(agent, message).length, () => `"${message}" was not sent:\n${t.text().trim()}`, 60)
      await wait(3000)
    }
  } finally {
    await t.end()
  }
}

// The first terminal of a process can stay silent here: one is opened for nothing.
const first = terminal('echo ready')
await wait(5000)
await first.end()
console.log(`Claude Code ${sh('claude --version')}; ${sh('codex --version')}`)
for (const agent of agents) {
  await step(`Before, ${agent} in a terminal`, async () => {
    await inTerminal(agent, agent, [`Paint the ${agent} boat blue`])
    await reached(`Before, ${agent} in a terminal`, agent, `Paint the ${agent} boat blue`)
  })
}

// ---- Other programs run the same agents through a pipe, and their conversations are kept in the same
// place, marked with where they began. One is had that way here, and left open.

function otherProgram(agent) {
  const args = agent === 'claude' ? ['claude', '-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose'] : ['codex', 'app-server']
  const p = spawnHidden('cmd.exe', ['/d', '/c', ...args], { cwd: project, env: { ...env, ...(agent === 'claude' ? { CLAUDE_CODE_ENTRYPOINT: 'claude-desktop' } : {}) }, stdio: ['pipe', 'pipe', 'pipe'] })
  const said = []
  let rest = ''
  p.stdout.setEncoding('utf8').on('data', (d) => {
    const parts = (rest + d).split('\n')
    rest = parts.pop()
    for (const line of parts) try { said.push(JSON.parse(line)) } catch {}
  })
  let errors = ''
  p.stderr.on('data', (d) => (errors += d))
  let count = 0
  const write = (message) => p.stdin.write(JSON.stringify(message) + '\n')
  const ask = async (method, params) => {
    const id = ++count
    write({ id, method, params })
    const answer = await until(() => said.find((one) => one.id === id && !one.method), () => `${method} was not answered: ${errors.slice(-400)}`, 40)
    if (answer.error) throw Error(`${method}: ${JSON.stringify(answer.error)}`)
    return answer.result
  }
  let thread = null
  return {
    async say(text) {
      if (agent === 'claude') write({ type: 'user', message: { role: 'user', content: [{ type: 'text', text }] } })
      else {
        if (!thread) {
          await ask('initialize', { clientInfo: { name: 'other_program', title: 'Other program', version: '1.0.0' } })
          write({ method: 'initialized' })
          thread = (await ask('thread/start', { cwd: project })).thread.id
        }
        await ask('turn/start', { threadId: thread, input: [{ type: 'text', text }] })
      }
      await until(() => sent(agent, text).length, () => `"${text}" was not sent: ${errors.slice(-400)} ${JSON.stringify(said.slice(-3)).slice(0, 800)}`, 40)
      await wait(2500)
    },
    name: async (name) => { if (agent === 'codex') await ask('thread/name/set', { threadId: thread, name }) },
    id: () => thread ?? said.find((one) => one.session_id)?.session_id,
    end: async () => { p.stdin.end(); await wait(2500); if (p.exitCode === null) p.kill() },
  }
}
const recordOf = (agent, id) => {
  const found = []
  const walk = (path) => { for (const one of readdirSync(path, { withFileTypes: true })) one.isDirectory() ? walk(join(path, one.name)) : one.name.includes(id) && one.name.endsWith('.jsonl') && found.push(join(path, one.name)) }
  walk(agent === 'claude' ? join(claude, 'projects') : join(codex, 'sessions'))
  return found
}
const others = {}
for (const agent of agents) {
  await step(`Before, ${agent} in another program`, async () => {
    others[agent] = otherProgram(agent)
    await others[agent].say(`Moor the ${agent} ferry`)
    await others[agent].name('Ferry plans')
    note(`${agent}: the other program's conversation has one record`, recordOf(agent, others[agent].id()).length === 1)
  })
}

/** Every file of the two agents' own, by what it holds. */
function files() {
  const found = new Map()
  const walk = (path) => {
    if (!existsSync(path)) return
    if (statSync(path).isDirectory()) return readdirSync(path).forEach((name) => walk(join(path, name)))
    try { found.set(slash(relative(home, path)), createHash('sha256').update(readFileSync(path)).digest('hex')) } catch {}
  }
  for (const name of ['.claude', '.claude.json', '.codex', '.agents']) walk(join(home, name))
  walk(join(project))
  return found
}
const settingsBefore = files()

// ---- Oyakata, installed and used.

const run = (file, args) => spawnSyncHidden(file, args, { env, stdio: 'ignore', timeout: 180000 }).status
assert.equal(run(join(root, 'setup.exe'), ['/S']), 0, 'Silent installation failed')
const state = () => JSON.parse(readFileSync(join(data, 'state.json'), 'utf8'))
spawnHidden(exe, ['--remote-debugging-port=9222', '--remote-debugging-address=127.0.0.1'], { env, cwd: home, stdio: 'ignore', detached: true }).unref()
let browser = null
await until(async () => !!(browser = await chromium.connectOverCDP('http://127.0.0.1:9222').catch(() => null)), 'The installed app did not open')
let page
await until(() => (page = browser.contexts()[0].pages().find((one) => !/^$|^about:blank$|\/previous\.html$/.test(one.url()))), 'The window did not open')
page.setDefaultTimeout(20000)
let shotCount = 0
const shot = (name) => page.screenshot({ path: join(shots, `${String(++shotCount).padStart(2, '0')}-${name}.png`) }).catch(() => {})
const visible = (locator, timeout = 15000) => locator.waitFor({ timeout }).then(() => true, () => false)
const form = page.locator('.new-page')
await step('Oyakata opens', async () => {
  await form.waitFor()
  await wait(8000)
  await shot('first-open')
  console.log(await form.innerText())
})

const side = page.locator('.right-side')
const rows = side.locator('.history-row')
const pane = page.locator('.pane .chat:visible').last()
async function say(message) {
  const box = pane.locator('.composer-box textarea')
  await box.waitFor()
  await box.fill(message)
  await box.press('Enter')
}
async function trustIfAsked() {
  const button = page.getByRole('button', { name: /trust/i }).last()
  if (!await visible(button, 3000)) return false
  await shot('trust')
  await button.click()
  return true
}
const made = {}
for (const agent of agents) {
  await step(`Oyakata, ${agent}'s conversation that another program has open`, async () => {
    const original = others[agent].id()
    const first = `Moor the ${agent} ferry`
    const resume = async () => {
      if (!await side.isVisible()) await page.keyboard.press('Control+Shift+L')
      await side.getByRole('tab', { name: 'History' }).click()
      await side.getByRole('radio', { name: 'All' }).click()
      const row = rows.filter({ hasText: agent === 'claude' ? first : 'Ferry plans', hasNotText: '(fork)' }).first()
      note(`Oyakata: the other program's ${agent} conversation is in History, by its name`, await visible(row, 30000))
      const head = row.locator('.history-head')
      if (await head.getAttribute('aria-expanded') !== 'true') await head.click()
      await row.getByRole('button', { name: 'Resume' }).click()
    }
    const body = async (message) => {
      await until(() => sent(agent, message).length, `"${message}" did not reach the model`, 40)
      await wait(2500)
      return JSON.stringify(sent(agent, message).at(-1).body)
    }
    const question = page.locator('dialog.open-elsewhere')
    const inCopy = (agent === 'claude' ? question : pane).getByRole('button', { name: 'Continue in a copy' })

    await resume()
    note(`Oyakata: says that ${agent}'s conversation is open somewhere else`, await visible(inCopy, 40000))
    await shot(`elsewhere-${agent}`)
    await inCopy.click()
    const inOyakata = `Paint the ${agent} ferry green`
    await say(inOyakata)
    await reached(`Oyakata, a copy of the ${agent} conversation`, agent, inOyakata, [first])
    note(`Oyakata: the copy of the ${agent} conversation shows what was said before`, await visible(pane.getByText(`Heard: ${first}`, { exact: true }).first()))
    await shot(`copy-${agent}`)
    const copy = await until(() => state().sessions.filter((s) => s.vendor === agent && s.vendorSessionId && s.vendorSessionId !== original).sort((a, b) => b.createdAt - a.createdAt)[0]?.vendorSessionId, 'The copy has no ID', 30)
    Object.assign(made, { [`${agent} original`]: original, [`${agent} copy`]: copy })

    const there = `Load the ${agent} ferry`
    await others[agent].say(there)
    const known = JSON.stringify(sent(agent, there).at(-1).body)
    note(`${agent}: the other program goes on with the original, without what the copy was told`, known.includes(first) && !known.includes(inOyakata))
    const again = `Count the ${agent} ferry seats`
    await say(again)
    const knownInCopy = await body(again)
    note(`${agent}: the copy goes on, without what the original was told`, knownInCopy.includes(inOyakata) && !knownInCopy.includes(there))

    // Closed there, as the guide says, the original goes on here with nothing asked.
    await others[agent].end()
    await resume()
    note(`Oyakata: ${agent}'s conversation closed there is gone on with, nothing asked`, !await visible(inCopy, 8000))
    const last = `Sail the ${agent} ferry`
    await say(last)
    const knownAtLast = await body(last)
    note(`Oyakata: the ${agent} original knows what was said in the other program`, knownAtLast.includes(first) && knownAtLast.includes(there) && !knownAtLast.includes(inOyakata))
    await shot(`original-${agent}`)
    // Codex's copy names the original, and where in it the copy goes on from, instead of what was said before.
    for (const [name, id, holds, lacks] of [['original', original, [first, there, last], [inOyakata, again]], ['copy', copy, [...(agent === 'claude' ? [first] : [original]), inOyakata, again], [there, last]]]) {
      const files = recordOf(agent, id)
      note(`${agent}: the ${name} has one record`, files.length === 1, `${files.length}`)
      const text = files.map((file) => readFileSync(file, 'utf8')).join('\n')
      const broken = text.split('\n').filter((line) => { try { return line.trim() && !JSON.parse(line) } catch { return true } })
      note(`${agent}: the record of the ${name} is whole, and holds what was said there only`, !broken.length && holds.every((one) => text.includes(one)) && !lacks.some((one) => text.includes(one)),
        [...holds.filter((one) => !text.includes(one)).map((one) => `lacks "${one}"`), ...lacks.filter((one) => text.includes(one)).map((one) => `holds "${one}"`), ...(broken.length ? [`${broken.length} broken lines`] : [])].join(', '))
    }
  })
}
for (const agent of agents) {
  await step(`Oyakata, ${agent} found in History`, async () => {
    if (!await side.isVisible()) await page.keyboard.press('Control+Shift+L')
    await side.getByRole('tab', { name: 'History' }).click()
    await side.getByRole('radio', { name: 'All' }).click()
    const row = rows.filter({ hasText: `Paint the ${agent} boat blue` }).first()
    const listed = await visible(row, 30000)
    await shot(`history-${agent}`)
    note(`Oyakata: the ${agent} conversation from before is in History`, listed, listed ? '' : await side.innerText())
    await row.locator('.history-head').click()
    await row.getByRole('button', { name: 'Resume' }).click()
    note(`Oyakata: ${agent} resumed does not ask to trust the folder again`, !await trustIfAsked())
    await visible(pane.getByText(`Heard: Paint the ${agent} boat blue`).first(), 30000)
    await shot(`resumed-${agent}`)
    await say(`Now paint the ${agent} mast red`)
    await reached(`Oyakata, ${agent} resumed as a chat`, agent, `Now paint the ${agent} mast red`, [`Paint the ${agent} boat blue`])
    note(`Oyakata: the ${agent} answer shows`, await visible(pane.getByText(`Heard: Now paint the ${agent} mast red`).first()))
    await shot(`answered-${agent}`)
    for (const [command, meant] of [['git status', 'refuses'], ['git --version', 'allows']]) {
      await say(`run: ${command}`)
      const said = await commandResult(agent, `run: ${command}`, 25)
      const asks = said === null && await visible(pane.locator('.approval'), 1000)
      await shot(`run-${agent}-${meant}`)
      note(`Oyakata, ${agent}: a command their rules ${meant === 'refuses' ? 'refuse is refused' : 'allow runs without asking'}`, said !== null && (meant === 'refuses' ? !/On branch|nothing to commit/.test(said) : /git version/.test(said)), said?.slice(0, 200) ?? (asks ? 'it asks' : 'no answer'))
      if (asks) await pane.locator('.approval').getByRole('button', { name: /^No/ }).first().click().catch(() => {})
      await wait(2000)
    }
  })
  for (const [kind, button] of [['chat', /^Start chat/], ['terminal', /Start in the terminal/]]) {
    await step(`Oyakata, ${agent} started new in a ${kind}`, async () => {
      await page.keyboard.press('Escape')
      await page.getByRole('button', { name: 'New session', exact: true }).first().click()
      await form.waitFor()
      await form.locator(`.agent[data-vendor="${agent}"]`).click()
      const folder = form.locator('.pick-item[title]', { hasText: 'example-shop' }).first()
      note(`New session offers their project folder (${agent})`, await visible(folder, 5000))
      await folder.click()
      await wait(2000)
      const message = `Name the ${agent} ${kind} harbour`
      await form.locator('textarea').fill(message)
      await shot(`new-${agent}-${kind}`)
      console.log(await form.locator('.new-foot').innerText())
      await form.getByRole('button', { name: button }).first().click()
      note(`Oyakata: a new ${agent} ${kind} does not ask to trust the folder again`, !await trustIfAsked())
      await wait(8000)
      await shot(`started-${agent}-${kind}`)
      if (/Make auto mode your/.test(await page.locator('.pane .xterm-rows:visible').last().innerText().catch(() => ''))) {
        note('Oyakata, claude in a terminal: asked about auto mode', 'yes')
        await page.locator('.pane .xterm:visible').last().click()
        await page.keyboard.press('Escape')
      }
      await reached(`Oyakata, ${agent} new in a ${kind}`, agent, message)
      await wait(3000)
      made[`${agent} ${kind}`] = await until(() => state().sessions.filter((s) => s.vendor === agent && s.vendorSessionId).sort((a, b) => b.createdAt - a.createdAt).find((s) => !Object.values(made).includes(s.vendorSessionId))?.vendorSessionId, 'No conversation ID', 30)
    })
  }
}
console.log(JSON.stringify(state().sessions.map(({ id, vendor, title, vendorSessionId, chatOnly, options, permission }) => ({ id, vendor, title, vendorSessionId, chatOnly, options, permission }))))

// ---- They stop using it: uninstalled as it runs.

await browser.close().catch(() => {})
assert.equal(run(join(installed, 'Uninstall Oyakata.exe'), ['/S']), 0, 'Uninstaller failed')
await until(() => !existsSync(exe), 'The app is still there')
await wait(10000)
await step('What is left', async () => {
  const places = { app: installed, updates: join(LOCALAPPDATA, 'oyakata-updater'), host: join(LOCALAPPDATA, 'Oyakata'), 'data (sessions, settings, logs)': data, '~/.oyakata': join(home, '.oyakata'), '~/Oyakata': join(home, 'Oyakata'), 'Documents/Oyakata': join(home, 'Documents', 'Oyakata') }
  for (const [name, path] of Object.entries(places)) note(`After uninstalling, ${name}`, existsSync(path) ? `kept: ${readdirSync(path).join(', ').slice(0, 600)}` : 'gone')
  const now = files()
  const changed = [...now].filter(([name, hash]) => settingsBefore.get(name) !== hash).map(([name]) => name)
  const own = ['.claude/settings.json', '.claude/CLAUDE.md', '.codex/config.toml', '.codex/AGENTS.md', '.codex/rules/default.rules', 'example-shop/CLAUDE.md', 'example-shop/AGENTS.md', 'example-shop/.mcp.json']
  for (const name of own) note(`${name} is as it was`, now.get(name) === settingsBefore.get(name))
  note('Files of theirs that went (the CLIs clear their own temporary ones)', [...settingsBefore.keys()].filter((name) => !now.has(name)).join(', ') || 'none')
  for (const name of changed) {
    const text = readFileSync(join(home, name), 'latin1')
    const at = text.search(/oyakata/i)
    console.log(`changed or new: ${name}${at >= 0 ? `   NAMES OYAKATA: …${JSON.stringify(text.slice(Math.max(0, at - 120), at + 120))}…` : ''}`)
  }
  note('Nothing was added to the project', sh('git status --short') === '', sh('git status --short'))
  note('Their own MCP servers are as they were', JSON.stringify(JSON.parse(readFileSync(join(home, '.claude.json'), 'utf8')).mcpServers) === JSON.stringify({ lantern: mcp('lantern') }))
})

// ---- The plain CLIs again.

for (const agent of agents) {
  await step(`After, ${agent}'s own list`, async () => {
    const t = terminal(agent === 'claude' ? 'claude --resume' : 'codex resume')
    try {
      await t.shows(agent === 'claude' ? /Resume session/ : /Resume a previous/, 40)
      await wait(2000)
      const text = t.text()
      console.log(text)
      note(`After: ${agent}'s own list of conversations shows the one resumed in Oyakata`, new RegExp(`(paint the ${agent})`, 'i').test(text))
      for (const kind of ['chat', 'terminal']) {
        const listed = text.includes(`Name the ${agent} ${kind}`)
        // Claude Code leaves out what was started with `claude -p`, as a chat is (docs/history.md says so): it is gone on with by its ID, below.
        note(`After: ${agent}'s own list shows the one started in Oyakata in a ${kind}`, agent === 'claude' && kind === 'chat' ? (listed ? 'listed now: docs/history.md says it is not' : 'left out, as Claude Code says') : listed)
      }
      t.press('\x1b')
    } finally {
      await t.end()
    }
  })
  for (const kind of ['chat', 'terminal']) {
    await step(`After, ${agent} goes on with Oyakata's ${kind}`, async () => {
      const id = made[`${agent} ${kind}`]
      assert(id, 'It was not made')
      const message = `Go on with the ${agent} ${kind}`
      await inTerminal(agent === 'claude' ? `claude --resume ${id}` : `codex resume ${id}`, agent, [message])
      await reached(`After, ${agent} going on with Oyakata's ${kind}`, agent, message, [`Name the ${agent} ${kind} harbour`])
    })
  }
}
models.close()
put(join(root, 'results.json'), results)
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `| What | Result |\n| --- | --- |\n${results.map(([name, value, detail]) => `| ${name} | ${value === true ? 'yes' : value === false ? '**no**' : value}${detail ? ` (${String(detail).replace(/\s+/g, ' ').replaceAll('|', '\\|').slice(0, 300)})` : ''} |`).join('\n')}\n`)
const failed = results.filter(([, value]) => value === false).length
console.log(`${failed} of ${results.length} are no`)
process.exit(failed ? 1 : 0)
