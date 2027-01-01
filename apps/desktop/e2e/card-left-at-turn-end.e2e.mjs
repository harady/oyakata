// A turn that ends while a card of the app (a secret, the browser) is still open: what is typed, and what
// was queued, goes to the agent. While the turn goes on, the session stays marked until every card is answered.
//
//   pnpm build && node e2e/card-left-at-turn-end.e2e.mjs
import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { claudeThatWaits } from './claudeThatWaits.mjs'
import { closeApp, rootArgs, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const id = '22222222-3333-4444-8555-666666666666'
let failed = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `  ${detail}`}`)
  if (!ok) failed++
}
const until = async (fn, ms = 15000) => {
  const end = Date.now() + ms
  while (Date.now() < end) {
    try { if (await fn()) return true } catch {}
    await new Promise((r) => setTimeout(r, 150))
  }
  return false
}
const data = tempFolder()
const work = join(data, 'work')
const config = join(data, 'claude-config')
const dir = join(config, 'projects', 'e2e-project')
mkdirSync(work, { recursive: true })
mkdirSync(dir, { recursive: true })
writeFileSync(join(dir, `${id}.jsonl`), JSON.stringify({ type: 'user', uuid: 'u0', message: { role: 'user', content: [{ type: 'text', text: 'Earlier' }] } }) + '\n')
// A turn that says "wait for it <name>" goes on until the file of that name is there, or it is stopped.
const script = join(data, 'agent.mjs')
writeFileSync(script, claudeThatWaits
  .replace("(text.includes('wait for it') ? 0 : setTimeout(r, 500))", "{ const look = () => (!text.includes('wait for it') || stopped || existsSync(at(text.split(' ').pop())) ? r() : setTimeout(look, 100)); stopped = false; look() }")
  .replace("if (m.type === 'control_request') out(", "if (m.type === 'control_request' && m.request.subtype === 'interrupt') stopped = true\n    if (m.type === 'control_request') out(")
  + `\nlet stopped = false\nappendFileSync(at('url'), process.env.OYAKATA_CLI_URL)\n`)
writeFileSync(join(data, 'state.json'), JSON.stringify({
  version: 2, chosenPermissions: true,
  sessions: [{ id: 's', vendor: 'claude', cwd: work, title: 'Chat', createdAt: 1, view: 'chat', chatOnly: true, vendorSessionId: id, chosenPermission: 'default', launch: { permission: 'default' } }],
  workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'pane', id: 'p', sessionId: 's' } }], activeWorkbenchId: 'wb',
  settings: { commands: { claude: `node '${script}'` } },
}))
const app = await electron.launch({ executablePath: electronPath, args: [...rootArgs, appDir], env: {
  ...process.env, CLAUDE_CONFIG_DIR: config, OYAKATA_E2E_DIR: data, OYAKATA_USER_DATA: data, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_KEEP_SESSIONS: '0', OYAKATA_CLI_URL: '', OYAKATA_SESSION_ID: '',
} })
const read = (name) => (existsSync(join(data, `s.${name}`)) ? readFileSync(join(data, `s.${name}`), 'utf8') : '')
try {
  const page = await app.firstWindow()
  const box = page.locator('.composer textarea:not([aria-label="Edit queued message"])')
  await box.waitFor({ timeout: 40000 })
  check('the agent runs', await until(() => read('url').startsWith('http'), 40000), read('url'))
  const run = (args) => fetch(read('url'), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ session: 's', args, cwd: work, polls: true }) }).then((r) => r.json(), () => null)
  const secret = (label) => run(['secret', 'request', `--label=${label}`])
  const site = () => run(['browser', 'open', 'http://docs.example.com/'])
  const cards = page.locator('.composer .secret-card')
  const marked = async () => (await page.locator('.st-needs-approval').count()) > 0
  const send = async (text) => {
    await box.fill(text)
    await box.press('Enter')
  }
  const begin = async (name) => {
    await send(`wait for it ${name}`)
    check(`${name}: a turn begins`, await until(async () => read('got').includes(`wait for it ${name}`) && (await page.getByRole('button', { name: 'Stop', exact: true }).count()) > 0, 20000), read('got'))
  }
  const answerAll = async () => {
    for (let n = await cards.count(); n > 0; n--) {
      await cards.first().getByRole('button', { name: /^(Decline|Don't allow)$/ }).click()
      await until(async () => (await cards.count()) < n, 10000)
    }
  }

  for (const [name, ask] of [['secret', () => secret('Token')], ['browser', site]]) {
    await begin(name)
    const asked = ask()
    check(`${name}: a card shows`, await until(async () => (await cards.count()) === 1, 20000))
    check(`${name}: the session is marked while its turn waits`, await until(marked), '')
    await send(`${name} typed while it asks`)
    writeFileSync(join(data, `s.${name}`), 'x')
    check(`${name}: the turn ends`, await until(() => read('done').includes(`wait for it ${name}`)), read('done'))
    check(`${name}: what was queued goes as the turn ends, with the card open`, await until(() => read('got').includes(`${name} typed while it asks`), 10000), read('got'))
    await until(() => read('done').includes(`${name} typed while it asks`))
    await send(`${name} typed after the turn`)
    check(`${name}: what is typed after the turn goes, with the card open`, await until(() => read('got').includes(`${name} typed after the turn`), 10000), read('got'))
    check(`${name}: the card is open still`, (await cards.count()) === 1)
    await until(() => read('done').includes(`${name} typed after the turn`))
    await answerAll()
    await asked
  }

  await begin('two')
  const both = [secret('One'), site()]
  check('two cards show', await until(async () => (await cards.count()) === 2, 20000))
  await cards.first().getByRole('button', { name: 'Decline' }).click()
  await until(async () => (await cards.count()) === 1)
  await page.waitForTimeout(500)
  check('with one of two answered mid-turn, the session is still marked', await marked())
  // Stopped as a phone or Esc stops it: the button is not shown while a card is open.
  await page.evaluate(() => window.oyakata.streamInterrupt('s'))
  check('the stopped turn ends', await until(() => read('done').includes('wait for it two')), read('done'))
  await send('typed after the stop')
  check('what is typed after a stop goes, with a card open', await until(() => read('got').includes('typed after the stop'), 10000), read('got'))
  await answerAll()
  await Promise.all(both)
} finally {
  await closeApp(app)
}
process.exit(failed ? 1 : 0)
