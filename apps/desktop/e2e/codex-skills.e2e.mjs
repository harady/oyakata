// End-to-end check that a Codex chat's message box offers the skills of its folder: `/` lists those
// Codex says are on (`skills/list`), `$` lists them alone, and a pick writes `$name`, which is what
// Codex runs (it takes `/name` for words). The list is read again when Codex says it changed. A Codex
// that does not know the request gets those found on disk. No real agent is started: the Codex command
// is a stand-in. Runs hidden.
//
//   pnpm build && pnpm e2e codex-skills

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'
import { captureWindow } from './captureWindow.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const shotsDir = join(resolve(appDir, '../..'), '.scratch', 'e2e')
mkdirSync(shotsDir, { recursive: true })
const userData = tempFolder()
const codexHome = join(userData, 'codex-home')
const work = join(userData, 'project')
const older = join(userData, 'older')
const skill = (dir, name, description) => {
  mkdirSync(join(dir, name), { recursive: true })
  writeFileSync(join(dir, name, 'SKILL.md'), `---\nname: ${name}\ndescription: ${description}\n---\nDo it.\n`)
}
mkdirSync(work, { recursive: true })
mkdirSync(join(older, '.git'), { recursive: true })
mkdirSync(join(older, 'packages', 'web'), { recursive: true })
skill(join(older, '.agents', 'skills'), 'from-the-root', 'A skill of the repository')
skill(join(older, 'packages', 'web', '.agents', 'skills'), 'from-the-package', 'A skill of the package')
skill(join(codexHome, 'skills'), 'my-own', 'A skill of the person')
const sentLog = join(userData, 'sent.log')
const changed = join(userData, 'changed')
const fake = join(userData, 'fake-codex.mjs')
writeFileSync(fake, `import { appendFileSync, existsSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
const args = process.argv.slice(2)
if (args.join(' ') === 'login status') { console.log('Logged in using ChatGPT'); process.exit(0) }
if (args.join(' ') === 'debug models') { console.log(JSON.stringify({ models: [] })); process.exit(0) }
if (!args.includes('app-server')) { console.log('stand-in 1.2.3'); process.exit(0) }
const out = (o) => process.stdout.write(JSON.stringify(o) + '\\n')
const threadId = randomUUID()
const knows = !process.cwd().includes('older')
let told = false
setInterval(() => {
  if (!knows || told || !existsSync(${JSON.stringify(changed)})) return
  told = true
  out({ method: 'skills/changed', params: {} })
}, 100)
let rest = ''
process.stdin.setEncoding('utf8').on('data', (d) => {
  rest += d
  for (let i; (i = rest.indexOf('\\n')) >= 0; rest = rest.slice(i + 1)) {
    const m = JSON.parse(rest.slice(0, i))
    appendFileSync(${JSON.stringify(sentLog)}, JSON.stringify(m) + '\\n')
    if (m.method === 'initialize') out({ id: m.id, result: { userAgent: 'stand-in/0.177.3 (fixtures)' } })
    else if (m.method === 'skills/list') {
      if (!knows) { out({ id: m.id, error: { code: -32600, message: 'unknown variant' } }); continue }
      const skills = [
        { name: 'add-model', description: 'Add a model and its tests', scope: 'repo', enabled: true },
        { name: 'draw', description: 'A long text for the agent', scope: 'system', enabled: true, interface: { shortDescription: 'Draw pictures' } },
        { name: 'turned-off', description: 'Not to be offered', scope: 'user', enabled: false },
        ...(told ? [{ name: 'just-made', description: 'Made while the chat was open', scope: 'repo', enabled: true }] : []),
      ]
      out({ id: m.id, result: { data: [{ cwd: process.cwd(), skills, errors: [] }] } })
    } else if (m.method === 'thread/start' || m.method === 'thread/resume') out({ id: m.id, result: { thread: { id: threadId, cwd: m.params.cwd }, model: 'stand-in', sandbox: { type: 'workspaceWrite' }, approvalPolicy: 'on-request' } })
    else if (m.method === 'turn/start') {
      const turn = { id: randomUUID(), status: 'inProgress' }
      out({ id: m.id, result: { turn } })
      out({ method: 'turn/started', params: { threadId, turn } })
      setTimeout(() => out({ method: 'turn/completed', params: { threadId, turn: { ...turn, status: 'completed', error: null } } }), 50)
    } else if (m.id !== undefined && m.method) out({ id: m.id, result: {} })
  }
})
`)
const session = (id, cwd) => ({ id, vendor: 'codex', cwd, title: id, createdAt: 1, view: 'chat', chatOnly: true, launch: {} })
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2,
  chosenPermissions: true,
  sessions: [session('s_new', work), session('s_old', join(older, 'packages', 'web'))],
  workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'split', id: 'sp', direction: 'row', sizes: [0.5, 0.5], children: [{ kind: 'pane', id: 'p_1', sessionId: 's_new' }, { kind: 'pane', id: 'p_2', sessionId: 's_old' }] } }],
  activeWorkbenchId: 'wb_main',
  settings: { commands: { codex: process.platform === 'win32' ? `node "${fake}"` : `node '${fake}'` }, trustedFolders: [work, older, join(older, 'packages', 'web')] },
}))

let failed = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
  if (!ok) failed++
}
const until = async (fn, ms = 20_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 100))) if (await fn().catch(() => false)) return true
  return false
}
const sent = () => (existsSync(sentLog) ? readFileSync(sentLog, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : [])

const app = await electron.launch({
  executablePath: createRequire(join(appDir, 'package.json'))('electron'),
  args: [appDir],
  env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: process.env.OYAKATA_LANGUAGE ?? 'en', CODEX_HOME: codexHome, OYAKATA_KEEP_SESSIONS: '0' },
})
try {
  const page = await app.firstWindow()
  page.setDefaultTimeout(20_000)
  await page.waitForSelector('.chat', { timeout: 40_000 })
  const chat = page.locator('.pane').nth(0)
  const box = chat.locator('.composer textarea')
  const labels = (pane = chat) => pane.locator('.picker .picker-label').allInnerTexts()
  const type = async (text, into = box) => {
    await into.fill('')
    await into.click()
    await into.pressSequentially(text)
  }
  check('Codex is asked for its skills once the chat is open', await until(async () => sent().some((m) => m.method === 'skills/list')))
  await type('/')
  check('/ lists the skills Codex says are on, by the name it runs them by', await until(async () => (await labels()).includes('$add-model')), (await labels()).join(' '))
  const all = await labels()
  check('its commands stay, a skill turned off is not offered, nor those found on disk', all.includes('/compact') && all.includes('$draw') && !all.includes('$turned-off') && !all.includes('$my-own'), all.join(' '))
  check('a skill says in short what it does', (await chat.locator('.picker li', { hasText: '$draw' }).innerText()).includes('Draw pictures'))
  await captureWindow(app, join(shotsDir, 'codex-skills-list.png'))
  await type('/add')
  await until(async () => (await labels())[0] === '$add-model')
  await box.press('Enter')
  check('a pick writes the name Codex runs', await until(async () => (await box.inputValue()) === '$add-model '), await box.inputValue())
  await type('/add-model')
  await until(async () => (await labels())[0] === '$add-model')
  await box.press('Enter')
  check('also one typed in full after a /', await until(async () => (await box.inputValue()) === '$add-model '), await box.inputValue())
  await box.pressSequentially('please')
  await box.press('Enter')
  check('and it is sent so', await until(async () => sent().some((m) => m.method === 'turn/start' && m.params.input.some((x) => x.text === '$add-model please'))))
  await type('then use $')
  check('$ lists the skills alone, also after other words', await until(async () => (await labels()).join(' ') === '$add-model $draw'), (await labels()).join(' '))
  await captureWindow(app, join(shotsDir, 'codex-skills-dollar.png'))
  await box.press('Escape')
  await type('it costs US$5')
  check('a dollar inside a word opens nothing', (await labels()).length === 0)
  writeFileSync(changed, '')
  await type('$just')
  check('a skill made while the chat is open is offered', await until(async () => (await labels()).includes('$just-made')), (await labels()).join(' '))
  await box.fill('')

  const other = page.locator('.pane').nth(1)
  await type('$', other.locator('.composer textarea'))
  check('with a Codex that does not list them, those on disk are: the folder’s, the repository’s and the person’s', await until(async () => {
    const found = await labels(other)
    return ['$from-the-package', '$from-the-root', '$my-own'].every((x) => found.includes(x))
  }), (await labels(other)).join(' '))
} catch (err) {
  check('the check ran to its end', false, String(err))
} finally {
  await app.close().catch(() => {})
}
if (failed) {
  console.log(`${failed} check(s) failed`)
  process.exit(1)
}
console.log('all checks passed')
