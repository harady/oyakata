// End-to-end check of what a chat says when the settings of an organization refuse what was chosen:
// a Claude Code whose settings turn Bypass permissions off and allow some models only, and a Codex
// whose requirements allow no full access. Each says so in one line of the conversation. Hidden like
// layout.e2e.mjs; the agents are stand-ins that answer as Claude Code 2.1.358 and codex-cli 0.180.0 do.
//
//   pnpm build && node e2e/option-refused.e2e.mjs

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { closeApp, rootArgs, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')

let failed = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `  ${detail}`}`)
  if (!ok) failed++
}
const until = async (fn, ms = 30000) => {
  const end = Date.now() + ms
  while (Date.now() < end) {
    try {
      if (await fn()) return true
    } catch {
      // Not there yet.
    }
    await new Promise((r) => setTimeout(r, 150))
  }
  return false
}

const userData = tempFolder()
const shotsDir = resolve(appDir, '../../.scratch/e2e')
mkdirSync(shotsDir, { recursive: true })
const work = join(userData, 'work')
mkdirSync(work)
const lines = `const each = (then) => {
  let rest = ''
  process.stdin.setEncoding('utf8').on('data', (d) => {
    rest += d
    for (let i; (i = rest.indexOf('\\n')) >= 0; rest = rest.slice(i + 1)) then(JSON.parse(rest.slice(0, i)))
  })
}
const say = (o) => console.log(JSON.stringify(o))
setInterval(() => {}, 1000)
`
const claude = join(userData, 'fake-claude.mjs')
writeFileSync(claude, `import { appendFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
${lines}
if (process.argv.includes('--version')) { console.log('2.1.358 (Claude Code)'); process.exit(0) }
if (process.argv.includes('auth')) { console.log(JSON.stringify({ loggedIn: true })); process.exit(0) }
const at = Math.max(process.argv.indexOf('--session-id'), process.argv.indexOf('--resume'))
const session_id = process.argv[at + 1]
const dir = join(process.env.CLAUDE_CONFIG_DIR, 'projects', 'e2e-project')
mkdirSync(dir, { recursive: true })
let n = 0
const record = (role, text) => appendFileSync(join(dir, session_id + '.jsonl'), JSON.stringify({ type: role, uuid: 'r' + ++n, sessionId: session_id, cwd: process.cwd(), timestamp: new Date().toISOString(), message: { role, content: [{ type: 'text', text }] } }) + '\\n')
const restricted = 'Model "opus" is restricted by your organization\\'s settings. Using claude-sonnet-5-6 instead.'
each((m) => {
  if (m.type === 'user') {
    record('user', 'Go')
    say({ type: 'system', subtype: 'init', session_id, model: 'claude-sonnet-5-6', permissionMode: 'default' })
    say({ type: 'system', subtype: 'informational', session_id, content: restricted, level: 'warning', model_restriction: { requested_model: 'opus', effective_model: 'claude-sonnet-5-6', at: 'switch' } })
    record('assistant', 'Done.')
    say({ type: 'result', subtype: 'success', is_error: false, session_id, result: 'Done' })
  }
  if (m.type !== 'control_request') return
  const answer = (response) => say({ type: 'control_response', response: { request_id: m.request_id, ...response } })
  if (m.request.subtype === 'set_permission_mode' && m.request.mode === 'auto') answer({ subtype: 'error', error: 'Cannot set permission mode to auto: auto mode disabled by settings' })
  else answer({ subtype: 'success', response: m.request.subtype === 'initialize' ? { commands: [], current_permission_mode: 'default' } : {} })
})
`)
const codex = join(userData, 'fake-codex.mjs')
writeFileSync(codex, `${lines}
if (process.argv.includes('--version')) { console.log('codex-cli 0.180.0'); process.exit(0) }
const id = '0a0b0c0d-1111-7222-8333-944455566699'
const refused = (what) => 'Configured value for \`' + what + '\` is disallowed by requirements; falling back to required value'
if (process.argv.includes('app-server')) each((m) => {
  if (m.method === 'initialize') say({ id: m.id, result: {} })
  else if (m.method === 'thread/start') {
    for (const what of ['approval_policy', 'permission_profile']) say({ method: 'configWarning', params: { summary: refused(what), details: null } })
    say({ id: m.id, result: { thread: { id, cwd: m.params.cwd }, approvalPolicy: 'on-request', sandbox: { type: 'readOnly' } } })
    for (const what of ['approval_policy', 'permission_profile']) say({ method: 'warning', params: { threadId: id, message: refused(what) } })
  } else if (m.id !== undefined && m.method) say({ id: m.id, error: { code: -32600, message: 'Invalid request: unknown' } })
})
`)
const session = (id, vendor, title, createdAt, launch) => ({ id, vendor, cwd: work, title, createdAt, view: 'chat', chatOnly: true, launch, chosenPermission: launch.permission })
writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    chosenPermissions: true,
    sessions: [session('s_claude', 'claude', 'Chat one', 1, { permission: 'bypassPermissions', model: 'opus' }), session('s_codex', 'codex', 'Chat two', 2, { permission: 'full-access' })],
    workbenches: [{ id: 'wb_a', name: 'Main', layout: { kind: 'split', id: 'sp', direction: 'row', sizes: [0.5, 0.5], children: [{ kind: 'pane', id: 'p_1', sessionId: 's_claude' }, { kind: 'pane', id: 'p_2', sessionId: 's_codex' }] } }],
    activeWorkbenchId: 'wb_a',
    settings: { commands: { claude: `node '${claude}'`, codex: `node '${codex}'` }, trustedFolders: [work], allowSkippingPermissions: true },
  }),
)

const app = await electron.launch({
  executablePath: electronPath,
  args: [...rootArgs, appDir],
  env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: process.env.OYAKATA_LANGUAGE ?? 'en', OYAKATA_KEEP_SESSIONS: '0', CODEX_HOME: join(userData, 'codex-home') },
})
const shot = async (name) => {
  const png = await app.evaluate(async ({ BrowserWindow }) => {
    const contents = BrowserWindow.getAllWindows()[0].webContents
    contents.invalidate()
    await new Promise((r) => setTimeout(r, 400))
    return (await contents.capturePage()).toPNG().toString('base64')
  })
  writeFileSync(join(shotsDir, `${name}.png`), Buffer.from(png, 'base64'))
}

try {
  const page = await app.firstWindow()
  const notices = (nth) => page.locator('.chat').nth(nth).locator('.chat-notice').allInnerTexts()
  const box = page.locator('.composer textarea').first()
  await until(async () => box.isEnabled())
  if (process.env.OYAKATA_LANGUAGE) {
    // To look at it in another language: the picture alone.
    await box.fill('Go')
    await box.press('Enter')
    await until(async () => (await notices(0)).length > 1 && (await notices(1)).length > 0, 15000)
  } else {
    const claudeLine = 'Bypass permissions is not allowed by the settings of Claude Code, your organization’s or your own.'
    check('a chat started in Bypass permissions its settings turn off says so', await until(async () => (await notices(0)).includes(claudeLine)), JSON.stringify(await notices(0)))
    check('a Codex chat whose requirements allow no full access says so once', await until(async () => (await notices(1)).filter((n) => n === 'Your organization’s settings do not allow Full access.').length === 1), JSON.stringify(await notices(1)))
    await box.fill('Go')
    await box.press('Enter')
    check('a model that is refused is named, with the one used instead', await until(async () => (await notices(0)).some((n) => /^Your organization’s settings do not allow Opus\. Sonnet 5\.6 is used instead\.$/.test(n))), JSON.stringify(await notices(0)))
    await page.evaluate(() => window.oyakata.streamSetOptions('s_claude', { permission: 'auto' }))
    check('a mode refused as it runs is said too', await until(async () => (await notices(0)).some((n) => n.startsWith('Auto is not allowed by the settings of Claude Code'))), JSON.stringify(await notices(0)))
  }
  await until(async () => (await page.getByText('Done.', { exact: true }).count()) > 0 && !(await page.locator('.composer').first().getByText('Go', { exact: true }).count()), 15000)
  await shot(`option-refused${process.env.OYAKATA_LANGUAGE ? `-${process.env.OYAKATA_LANGUAGE}` : ''}`)
} finally {
  await closeApp(app)
}
process.exit(failed ? 1 : 0)
