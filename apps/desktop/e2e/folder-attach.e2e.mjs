// End-to-end check of a folder given to a chat: it waits in the box as a folder, with where it is, and
// only that is sent, never what is in it. It is kept with the draft over a restart, one that is gone is
// said and not sent, and a session on another machine does not take it, as it is not there.
// Hidden like layout.e2e.mjs. No real agent is started.
//
//   pnpm build && pnpm e2e folder-attach

import { _electron as electron } from 'playwright-core'
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { captureWindow } from './captureWindow.mjs'
import { closeApp, rootArgs, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const shots = join(resolve(appDir, '../..'), '.scratch', 'e2e')
mkdirSync(shots, { recursive: true })
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const userData = realpathSync.native(tempFolder())
const work = join(userData, 'work')
const docs = join(work, 'docs')
const outside = join(userData, 'design files')
const claudeConfig = join(userData, 'claude-config')
for (const folder of [docs, outside, claudeConfig]) mkdirSync(folder, { recursive: true })
writeFileSync(join(docs, 'inside.md'), 'a')
writeFileSync(join(outside, 'inside.md'), 'b')
writeFileSync(join(work, 'notes.md'), 'c')

// Claude Code as a chat runs it: it notes what it is given, and answers.
const got = join(userData, 'got.jsonl')
const agent = join(userData, 'claude-stand-in.mjs')
writeFileSync(agent, `
import { appendFileSync } from 'node:fs'
const args = process.argv.slice(2)
if (args[0] === '--version') { console.log('2.1.333 (Claude Code)'); process.exit(0) }
if (!args.includes('-p')) { console.log(JSON.stringify({ loggedIn: true })); process.exit(0) }
const id = args[args.indexOf(args.includes('--session-id') ? '--session-id' : '--resume') + 1]
const out = (o) => process.stdout.write(JSON.stringify({ session_id: id, ...o }) + '\\n')
let rest = ''
process.stdin.setEncoding('utf8').on('data', (d) => {
  rest += d
  let i
  while ((i = rest.indexOf('\\n')) >= 0) {
    const m = JSON.parse(rest.slice(0, i))
    rest = rest.slice(i + 1)
    if (m.type === 'control_request') out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: m.request.subtype === 'initialize' ? { commands: [], models: [] } : {} } })
    else if (m.type === 'user') {
      const content = m.message.content
      appendFileSync(${JSON.stringify(got)}, JSON.stringify(typeof content === 'string' ? content : content.map((c) => c.text ?? c.type).join('')) + '\\n')
      out({ type: 'assistant', parent_tool_use_id: null, message: { id: 'msg_1', model: 'stand-in', role: 'assistant', content: [{ type: 'text', text: 'Read.' }] } })
      out({ type: 'result', subtype: 'success', is_error: false, terminal_reason: 'completed' })
    }
  }
}).on('end', () => process.exit(0))
`)
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2, chosenPermissions: true,
  sessions: [
    { id: 's_here', vendor: 'claude', cwd: work, title: 'Tidy the docs', createdAt: 1, chatOnly: true, view: 'chat' },
    { id: 's_there', vendor: 'claude', cwd: 'ssh://dev-box/home/me/app', title: 'On dev-box', createdAt: 2, chatOnly: true, view: 'chat' },
  ],
  workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: 's_here', tabs: ['s_here', 's_there'] } }],
  activeWorkbenchId: 'wb_main',
  settings: { commands: { claude: `node "${agent}"` }, trustedFolders: [work] },
}))

let failed = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `  ${detail}`}`)
  if (!ok) failed++
}
const until = async (fn, ms = 20_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 150))) if (await Promise.resolve().then(fn).catch(() => false)) return true
  return false
}
let app, page
const launch = async (language) => {
  app = await electron.launch({ executablePath: electronPath, args: [appDir, ...rootArgs], env: { ...process.env, HOME: userData, USERPROFILE: userData, CLAUDE_CONFIG_DIR: claudeConfig, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: language, OYAKATA_KEEP_SESSIONS: '0' } })
  page = await app.firstWindow({ timeout: 40_000 })
  page.setDefaultTimeout(30_000)
  await page.locator('.chat .composer textarea').first().waitFor({ timeout: 40_000 })
}
/** As the system drops them, so that each has its path. */
const drop = async (box, files) => {
  const cdp = await page.context().newCDPSession(page)
  const { x, y, width, height } = await box.boundingBox()
  for (const type of ['dragEnter', 'dragOver', 'drop']) await cdp.send('Input.dispatchDragEvent', { type, x: x + width / 2, y: y + height / 2, data: { items: [], files, dragOperationsMask: 1 } })
  await cdp.detach()
}
const box = () => page.locator('.composer textarea').first()
const chips = (all = '') => page.locator(`.composer-attachments .attachment${all}`)
const names = async (marked = '') => (await page.locator(`.composer-attachments .attachment${marked} .attachment-name`).allInnerTexts()).sort().join()
const marked = ':has(.attachment-folder)'
const sent = () => (existsSync(got) ? readFileSync(got, 'utf8').trim().split('\n').map((line) => JSON.parse(line)) : [])

try {
  await launch('en')
  await drop(box(), [docs, outside, join(work, 'notes.md')])
  check('two folders and a file wait in the box', await until(async () => (await names()) === 'design files,docs,notes.md'), await names())
  check('the folders are marked as folders, the file is not', await until(async () => (await names(marked)) === 'design files,docs'), await names(marked))
  const title = await chips(marked).filter({ hasText: 'design files' }).getAttribute('title')
  check('one says where it is, and that what is in it is not sent', title === `${outside}\nOnly its location is sent, not what is in it.`, title)
  check('nothing in it was copied', !readdirSync(join(userData, 'draft-attachments'), { recursive: true }).some((name) => String(name).endsWith('inside.md')))
  await captureWindow(app, join(shots, 'folder-attach.png')).catch(() => {})
  await box().fill('Look through these')
  await box().press('Enter')
  check('the agent is given where they are, and nothing more', await until(() => sent().length === 1) && sent()[0].split('\n').sort().join('|') === [docs, outside, join(work, 'notes.md'), 'Look through these'].sort().join('|'), JSON.stringify(sent()))
  check('the box is empty then', await until(async () => (await chips().count()) === 0))

  await drop(box(), [docs, outside])
  await until(async () => (await names(marked)) === 'design files,docs')
  await closeApp(app)
  await launch('en')
  check('they are kept with the draft when the app starts again', await until(async () => (await names(marked)) === 'design files,docs'), await names())
  rmSync(outside, { recursive: true })
  await box().fill('Once more')
  await until(async () => (await page.locator('.composer .stop').count()) === 0)
  await box().press('Enter')
  check('one that is gone is said', await until(async () => (await page.locator('.composer').first().innerText()).includes('design files could not be read, so nothing was sent.')), await page.locator('.composer').first().innerText())
  check('and nothing was sent', sent().length === 1 && (await box().inputValue()) === 'Once more', JSON.stringify(sent()))
  await closeApp(app)
  await launch('ja')
  check('started again, only the one still there waits', await until(async () => (await names()) === 'docs'), await names())
  check('its words are in Japanese', (await chips().first().getAttribute('title')) === `${docs}\n場所だけを送信します。中身は送信しません。`)
  await captureWindow(app, join(shots, 'folder-attach-ja.png')).catch(() => {})

  await page.locator('.tab', { hasText: 'On dev-box' }).click()
  const far = page.locator('.chat[data-session-id="s_there"]')
  await far.locator('.composer textarea').waitFor()
  await drop(far.locator('.composer textarea'), [docs])
  const why = 'docs はフォルダーです。dev-box に送れるのはファイルだけです。'
  check('a session on another machine says that it takes no folder of this computer', await until(async () => (await far.innerText()).includes(why)), await far.innerText())
  check('and does not attach it', (await far.locator('.attachment').count()) === 0)
  await captureWindow(app, join(shots, 'folder-attach-elsewhere-ja.png')).catch(() => {})
  await drop(far.locator('.composer textarea'), [join(work, 'notes.md')])
  check('a file it takes, and says no more of the folder', await until(async () => (await far.locator('.attachment').count()) === 1 && !(await far.innerText()).includes(why)), await far.innerText())

  await page.locator('.pane .tab-new').first().click()
  const start = page.locator('.new-page')
  await start.locator('textarea').first().waitFor()
  await drop(start.locator('textarea').first(), [docs])
  // Opened from that session, it is set to run in its folder.
  check('a New session page set to run there takes none either', await until(async () => (await start.innerText()).includes(why)) && (await start.locator('.attachment').count()) === 0, await start.innerText())
  await start.getByText(work, { exact: true }).click()
  check('set to run here, it has the folder, marked', await until(async () => (await start.locator(`.attachment${marked} .attachment-name`).allInnerTexts()).join() === 'docs' && !(await start.innerText()).includes(why)), await start.innerText())
} catch (error) {
  check('the check ran to its end', false, String(error?.message ?? error))
} finally {
  await closeApp(app)
}
console.log(failed ? `${failed} failed` : 'all passed')
process.exitCode = failed ? 1 : 0
