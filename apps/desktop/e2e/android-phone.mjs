// The phone's page in the Chrome of an Android device: from asking an agent to merging its pull
// request, with the device's own keyboard (Japanese), its own touches, its own back, the phone on its
// side, and the page installed on the home screen. A window of a phone's size, as the other checks
// use, has none of these. The project, the agent and GitHub are made up.
//
// It needs a running device that `adb` reaches, in Japanese, so it is not one of the screen checks.
// GitHub's machines start one (.github/workflows/android-phone.yml):
//
//   gh workflow run android-phone.yml --ref <branch>
//
// Pictures of each screen are left in .scratch/android.
import { _android as android, _electron as electron } from 'playwright-core'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { closeApp, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const shots = join(resolve(appDir, '../..'), '.scratch', 'android')
mkdirSync(shots, { recursive: true })
const data = tempFolder()
const port = 20000 + Math.floor(Math.random() * 20000)
const base = `http://127.0.0.1:${port}`
const repo = join(data, 'shop')
mkdirSync(repo)
const gitIn = (cwd, ...args) => execFileSync('git', ['--no-optional-locks', '-c', 'core.fsmonitor=false', ...args], { cwd, encoding: 'utf8', windowsHide: true }).trim()
const git = (...args) => gitIn(repo, ...args)
git('init', '-q', '-b', 'main')
git('config', 'user.name', 'Test')
git('config', 'user.email', 'test@example.com')
git('config', 'commit.gpgsign', 'false')
writeFileSync(join(repo, 'README.md'), '# Shop\n')
mkdirSync(join(repo, 'src'))
writeFileSync(join(repo, 'src', 'orders.js'), 'export const orders = (all) => all.slice(0, 10)\n')
git('add', 'README.md', 'src/orders.js')
git('commit', '-q', '-m', 'First')
const origin = join(data, 'origin')
git('init', '-q', '--bare', '-b', 'main', origin)
git('remote', 'add', 'origin', origin)
git('push', '-q', '-u', 'origin', 'main')
const hook = join(repo, '.git', 'hooks', 'pre-push')
writeFileSync(hook, '#!/bin/sh\ngit remote set-url origin https://github.com/example/shop.git\n')
chmodSync(hook, 0o755)

const file = (name, v) => { const p = join(data, name); writeFileSync(p, typeof v === 'string' ? v : JSON.stringify(v)); return p }
const pulls = file('pulls.json', '[]')
const checksFile = file('checks.json', '{}')
const create = file('create.json', { login: 'dana', repo: 'example/shop', base: 'main', url: 'https://github.com/example/shop/pull/12' })
const land = file('land.json', '{}')
const reviews = file('review.json', '{}')
const view = file('view.json', '{}')
const claudeHome = join(data, 'claude-home')
mkdirSync(join(claudeHome, 'projects', 'walk'), { recursive: true })

const agent = file('agent.mjs', `import { appendFileSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
const args = process.argv.slice(2)
if (args[0] === 'auth' || args.includes('--version')) { console.log(args[0] === 'auth' ? '{"loggedIn":true}' : '2.1.351 (Claude Code)'); process.exit(0) }
const arg = (n) => (args.includes(n) ? args[args.indexOf(n) + 1] : undefined)
appendFileSync(${JSON.stringify(join(data, 'starts.log'))}, JSON.stringify({ args, cwd: process.cwd() }) + '\\n')
if (args.includes('-p') && !args.includes('stream-json')) {
  readFileSync(0, 'utf8')
  process.stdout.write('Show more orders at once\\n\\nThe list shows 25 orders instead of 10, and the guide says so.\\n')
  process.exit(0)
}
const id = arg('--resume') ?? arg('--session-id')
const record = join(process.env.CLAUDE_CONFIG_DIR, 'projects', 'walk', id + '.jsonl')
let n = 0
const line = (o) => appendFileSync(record, JSON.stringify({ uuid: 'x' + Date.now() + '-' + ++n, timestamp: new Date().toISOString(), cwd: process.cwd(), sessionId: id, ...o }) + '\\n')
const out = (o) => process.stdout.write(JSON.stringify({ session_id: id, ...o }) + '\\n')
let hooks = {}
try { hooks = JSON.parse(readFileSync(arg('--settings'), 'utf8')).hooks ?? {} } catch {}
const hook = (name, more = {}) => {
  const url = hooks[name]?.[0]?.hooks?.[0]?.url
  return url ? fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ hook_event_name: name, session_id: id, ...more }) }).catch(() => {}) : Promise.resolve()
}
out({ type: 'system', subtype: 'init', model: 'claude-sonnet-5-6', permissionMode: 'default', slash_commands: [] })
const say = async (text) => {
  const message = { id: 'msg_' + Date.now(), model: 'claude-sonnet-5-6', role: 'assistant', content: [{ type: 'text', text }] }
  out({ type: 'assistant', parent_tool_use_id: null, message })
  line({ type: 'assistant', message: { ...message, stop_reason: 'end_turn' } })
  await hook('Stop')
  out({ type: 'result', subtype: 'success', is_error: false, result: text })
}
const input = { file_path: join(process.cwd(), 'src', 'orders.js'), old_string: 'all.slice(0, 10)', new_string: 'all.slice(0, 25)' }
let rest = ''
process.stdin.setEncoding('utf8').on('data', async (d) => {
  rest += d
  for (let i; (i = rest.indexOf('\\n')) >= 0; ) {
    const m = JSON.parse(rest.slice(0, i)); rest = rest.slice(i + 1)
    if (m.type === 'control_request') out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: m.request.subtype === 'initialize' ? { commands: [], models: [] } : {} } })
    if (m.type === 'control_response') {
      if (m.response?.response?.behavior !== 'allow') { await say('Nothing was changed.'); continue }
      writeFileSync(join(process.cwd(), 'src', 'orders.js'), 'export const orders = (all) => all.slice(0, 25)\\n')
      writeFileSync(join(process.cwd(), 'guide.md'), '# Orders\\n\\nThe list shows 25 orders.\\n')
      await new Promise((r) => setTimeout(r, 800))
      await say(${JSON.stringify('The list now shows 25 orders, and the guide says so.')})
    }
    if (m.type !== 'user') continue
    const text = m.message.content.filter((c) => c.type === 'text').map((c) => c.text).join('')
    line({ type: 'user', message: { role: 'user', content: text } })
    await hook('UserPromptSubmit', { prompt: text })
    await new Promise((r) => setTimeout(r, 1200))
    out({ type: 'control_request', request_id: 'ask-1', request: { subtype: 'can_use_tool', tool_name: 'Edit', input, tool_use_id: 'toolu_1' } })
    void hook('PermissionRequest', { tool_name: 'Edit', tool_input: input })
  }
})
`)
file('state.json', {
  version: 2, chosenPermissions: true,
  sessions: [{ id: 's_old', vendor: 'claude', cwd: repo, title: 'Earlier talk', createdAt: 1, lastActiveAt: Date.now() - 7_200_000, view: 'chat', chatOnly: true }],
  workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'pane', id: 'p', sessionId: null } }], activeWorkbenchId: 'wb',
  settings: { mobile: true, defaultSessionView: 'chat', commands: { claude: `node "${agent}"`, codex: 'oyakata-test-missing-codex' }, trustedFolders: [repo] },
})

const app = await electron.launch({
  executablePath: createRequire(join(appDir, 'package.json'))('electron'), args: [appDir],
  env: { ...process.env, OYAKATA_USER_DATA: data, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_MOBILE_PORT: String(port), CLAUDE_CONFIG_DIR: claudeHome,
    OYAKATA_E2E_PULL_REQUESTS: pulls, OYAKATA_E2E_PULL_REQUEST_CHECKS: checksFile, OYAKATA_E2E_CREATE_PR: create, OYAKATA_E2E_PULL_REQUEST_LAND: land, OYAKATA_E2E_PULL_REQUEST_REVIEW: reviews, OYAKATA_E2E_PULL_REQUEST_VIEW: view },
})
const until = async (fn, ms = 20_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 150))) if (await Promise.resolve().then(fn).catch(() => false)) return true
  return false
}
let failed = 0
const step = (name, ok, detail = '') => { if (!ok) failed++; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail === '' ? '' : `  ${String(detail).replace(/\s+/g, ' ').slice(0, 500)}`}`) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const adb = (...args) => execFileSync('adb', args, { encoding: 'utf8', timeout: 60_000, maxBuffer: 1 << 26 })
const press = (key) => adb('shell', 'input', 'keyevent', String(key))
const keyboard = () => /mInputShown=true/.test(adb('shell', 'dumpsys', 'input_method'))
const tree = () => { adb('shell', 'uiautomator', 'dump', '/sdcard/w.xml'); return adb('shell', 'cat', '/sdcard/w.xml') }
let phone
let n = 0
const shot = async (name) => {
  await wait(700)
  writeFileSync(join(shots, `${String(++n).padStart(2, '0')}-${name}.png`), execFileSync('adb', ['exec-out', 'screencap', '-p'], { maxBuffer: 1 << 26 }))
}
/** Where the page starts on the device's screen, in its own pixels. */
const place = () => {
  const at = /class="android\.webkit\.WebView"[^>]*bounds="\[(\d+),(\d+)\]/.exec(tree())
  return at ? [Number(at[1]), Number(at[2])] : [0, 275]
}
/** A touch of the device on the middle of what is found: only that brings up the keyboard. */
const tap = async (locator) => {
  const [left, top] = place()
  const [x, y] = await locator.evaluate((e) => { const r = e.getBoundingClientRect(); return [(r.left + r.width / 2) * devicePixelRatio, (r.top + r.height / 2) * devicePixelRatio] })
  adb('shell', 'input', 'tap', String(Math.round(left + x)), String(Math.round(top + y)))
}
/** The device's own back: with the keyboard up it only takes the keyboard away. */
const back = async () => { if (keyboard()) { press(4); await wait(1200) } press(4); await wait(1200) }
const inSight = (locator) => locator.evaluate((e) => {
  const r = e.getBoundingClientRect()
  const on = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
  return { seen: r.top >= 0 && r.bottom <= innerHeight && (on === e || e.contains(on)), top: Math.round(r.top), bottom: Math.round(r.bottom), page: innerHeight }
})
/** Moves the page with a finger along its left edge, until what is looked for is in sight. */
const reach = async (locator) => {
  let swipes = 0
  for (; swipes < 6 && !(await inSight(locator)).seen; swipes++) {
    adb('shell', 'input', 'swipe', '20', '1250', '20', '850', '400')
    await wait(1000)
  }
  return swipes
}
/** Touches a box, and says whether the box and the button that sends it are in sight above the keyboard. */
const withKeyboard = async (name, box, go) => {
  const before = await phone.evaluate(() => innerHeight)
  await tap(box)
  await until(() => keyboard(), 8000)
  await until(async () => (await phone.evaluate(() => innerHeight)) < before, 8000)
  await wait(1200)
  const after = await phone.evaluate(() => innerHeight)
  step(`${name}: the keyboard comes up and makes the page shorter`, keyboard() && after < before, `${before} -> ${after}`)
  const seen = [await inSight(box), await inSight(go)]
  step(`${name}: the box is in sight`, seen[0].seen, JSON.stringify(seen[0]))
  console.log(`  ${name}: its button ${seen[1].seen ? 'is' : 'is not'} in sight at first ${JSON.stringify(seen[1])}`)
  await shot(`keyboard-${name.replace(/\W+/g, '-')}`)
  if (!seen[1].seen) {
    const swipes = await reach(go)
    step(`${name}: a finger reaches its button, the keyboard still up`, (await inSight(go)).seen && keyboard(), `${swipes} swipes, ${JSON.stringify(await inSight(go))}`)
    await shot(`reached-${name.replace(/\W+/g, '-')}`)
  }
}
const button = (at, name) => at.getByRole('button', { name, exact: true })
/** Not every call ends by itself when the device is stuck: says which one did not. */
const within = (what, promise, ms = 60_000) => {
  console.log(`  .. ${what}`)
  return Promise.race([promise, wait(ms).then(() => { throw new Error(`${what}: no answer in ${ms / 1000} s`) })])
}
setTimeout(() => {
  console.log('stopped: 13 minutes')
  try { writeFileSync(join(shots, 'stopped.png'), execFileSync('adb', ['exec-out', 'screencap', '-p'], { maxBuffer: 1 << 26, timeout: 20_000 })) } catch {}
  process.exit(1)
}, 780_000).unref()
let device
try {
  const page = await within('the window', app.firstWindow())
  await page.waitForSelector('.sidebar')
  await until(async () => (await fetch(base)).status === 200)
  const code = await within('the code', page.evaluate(async () => (await window.oyakata.mobilePair())?.code))
  device = (await within('the device', android.devices()))[0]
  adb('reverse', `tcp:${port}`, `tcp:${port}`)
  // Just started, the device may close Chrome again while it settles.
  adb('shell', 'pm', 'grant', 'com.android.chrome', 'android.permission.POST_NOTIFICATIONS')
  let context
  for (let left = 3; !context; left--) context = await within('Chrome', device.launchBrowser(), 45_000).catch(async (e) => {
    await shot('no-chrome')
    if (left <= 1) throw e
  })
  phone = context.pages()[0] ?? (await context.newPage())
  phone.on('pageerror', (e) => { failed++; console.log('PAGE ERROR', String(e).slice(0, 300)) })
  phone.setDefaultTimeout(30_000)
  await within('the page', phone.goto(`${base}/#pair=${code}`))
  await phone.locator('.phone-session').first().waitFor()
  console.log(await phone.evaluate(() => `${innerWidth} x ${innerHeight}, ${navigator.userAgent}, ${navigator.language}`))
  // Chrome's own offers, over the page: then what is on the screen is Chrome's, without its address bar.
  // A page the device does not list yet is waited for: back would close Chrome.
  await wait(4000)
  for (let i = 0; i < 15; i++) {
    const seen = tree()
    if (/android\.webkit\.WebView/.test(seen)) break
    if (seen.includes('package="com.android.chrome"') && !seen.includes('com.android.chrome:id/url_bar')) press(4)
    await wait(2000)
  }
  await shot('list')

  // 1. Ask, with words written on the device.
  await tap(button(phone, 'New session'))
  const form = phone.locator('.phone-new-form')
  await form.waitFor()
  await withKeyboard('new session', form.locator('textarea'), phone.locator('.phone-start'))
  adb('shell', 'input', 'text', 'nihongo')
  await wait(1500)
  const words = () => form.locator('textarea').inputValue()
  // The word in kana, then as the keyboard turns it into kanji.
  const [KANA, KANJI] = ['\u306b\u307b\u3093\u3054', '\u65e5\u672c\u8a9e']
  step('letters typed become kana', (await words()) === KANA, JSON.stringify(await words()))
  await shot('typed')
  press(62)
  await wait(1200)
  step('and kanji', (await words()) === KANJI, JSON.stringify(await words()))
  await shot('typed-space')
  press(66)
  await wait(1200)
  step('Enter settles the word once, and sends nothing', (await words()) === KANJI && (await form.count()) === 1, JSON.stringify(await words()))
  await shot('typed-enter')
  await form.locator('textarea').fill('Show 25 orders in the list, and say so in the guide.')
  if (keyboard()) { press(4); await wait(1000) }
  step('back with the keyboard up leaves the page where it is', (await form.count()) === 1)
  const worktree = form.getByText('New worktree', { exact: true })
  step('a new worktree can be chosen', await until(async () => (await worktree.count()) > 0, 8000))
  await worktree.first().click()
  await phone.locator('.phone-start').click()
  const chat = phone.locator('.phone-chat')
  step('the chat opens', await until(async () => (await chat.count()) === 1, 40_000))
  const allow = phone.locator('.approval button, .phone-answer button').first()
  step('its question comes up in the chat', await until(async () => (await allow.count()) === 1, 40_000))
  await shot('chat-asks')
  // The question, with the phone on its side.
  const turn = async (side) => { adb('shell', 'settings', 'put', 'system', 'accelerometer_rotation', '0'); adb('shell', 'settings', 'put', 'system', 'user_rotation', side ? '1' : '0'); await wait(3000) }
  await turn(true)
  step('on its side, the answer to a question is in sight', (await inSight(allow)).seen, JSON.stringify(await inSight(allow)))
  const no = phone.locator('.approval-no button').first()
  step('and so is No, beside it', (await inSight(no)).seen, JSON.stringify(await inSight(no)))
  await shot('asks-side')
  await tap(phone.locator('.phone-chat textarea').last())
  await until(() => keyboard(), 5000)
  await wait(2500)
  await shot('asks-side-keyboard')
  if (keyboard()) { press(4); await wait(1500) }
  step('the keyboard put away, it is again', (await inSight(allow)).seen, JSON.stringify(await inSight(allow)))
  await turn(false)
  await tap(allow)
  const cwd = () => JSON.parse(readFileSync(join(data, 'starts.log'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((s) => s.args.includes('stream-json')).map((s) => JSON.stringify(s.cwd)).pop())
  step('allowed, the agent writes', await until(() => existsSync(join(cwd(), 'guide.md')), 20_000))
  await wait(3000)

  // 2. The box of the chat.
  const box = chat.locator('textarea').last()
  await tap(box)
  await until(() => keyboard(), 8000)
  adb('shell', 'input', 'text', 'nihongo')
  await wait(1500)
  step('chat: the box is in sight with the keyboard up', (await inSight(box)).seen, JSON.stringify(await inSight(box)))
  await shot('chat-typed')
  press(66)
  await wait(1200)
  step('chat: Enter settles the word, and sends nothing', (await box.inputValue()) === KANA && (await chat.locator('.chat-user').count()) === 1, JSON.stringify(await box.inputValue()))
  await shot('chat-enter')
  const kept = await box.inputValue()
  // Turned on its side, and back.
  adb('shell', 'settings', 'put', 'system', 'accelerometer_rotation', '0')
  adb('shell', 'settings', 'put', 'system', 'user_rotation', '1')
  await wait(3000)
  await shot('side')
  await tap(box)
  await until(() => keyboard(), 5000)
  await wait(2500)
  step('on its side with the keyboard up, the box is in sight', keyboard() && (await inSight(box)).seen, JSON.stringify(await inSight(box)))
  await shot('side-keyboard')
  for (let i = 1; i < 7; i++) await box.press('Shift+Enter').then(() => box.pressSequentially(`line ${i + 1}`))
  adb('shell', 'input', 'text', 'desu')
  await wait(2000)
  const end = await box.evaluate((e) => ({ bottom: Math.round(e.getBoundingClientRect().bottom), page: innerHeight, left: Math.round(e.scrollHeight - e.scrollTop - e.clientHeight), value: e.value }))
  step('with many lines, the one being written is in sight', end.bottom <= end.page && end.left < 6, JSON.stringify(end))
  await shot('side-keyboard-many')
  press(66)
  await wait(1200)
  await box.fill(kept)
  if (keyboard()) { press(4); await wait(1500) }
  step('the keyboard put away, the lines above are back', await phone.locator('.phone-chat > .phone-head').isVisible())
  await shot('side-keyboard-away')
  adb('shell', 'settings', 'put', 'system', 'user_rotation', '0')
  await wait(3000)
  step('turned and turned back, the words are kept', (await box.inputValue()) === kept, await box.inputValue())
  // Another app, and back.
  press(3)
  await wait(8000)
  await shot('home')
  adb('shell', 'monkey', '-p', 'com.android.chrome', '-c', 'android.intent.category.LAUNCHER', '1')
  await wait(3000)
  step('gone to the home screen and back, the words are kept', (await box.inputValue()) === kept && (await chat.count()) === 1, await box.inputValue())
  await shot('returned')
  await box.fill('')
  // Sent with the last word not yet settled in the keyboard, as is common: it goes once, and nothing of it stays.
  await tap(box)
  await until(() => keyboard(), 8000)
  adb('shell', 'input', 'text', 'arigatou')
  await wait(1500)
  const users = () => chat.locator('.chat-user').allInnerTexts()
  const had = (await users()).length
  await tap(button(chat, 'Send'))
  await wait(2500)
  step('sent in the middle of a word, it goes once and the box is empty', (await box.inputValue()) === '' && (await users()).length === had + 1, JSON.stringify(await users()))
  await shot('sent-composing')
  await tap(box)
  await until(() => keyboard(), 8000)
  adb('shell', 'input', 'text', 'desu')
  await wait(1500)
  step('and the next words start anew', (await box.inputValue()) === '\u3067\u3059', JSON.stringify(await box.inputValue()))
  press(66)
  await wait(1000)
  await box.fill('')
  if (keyboard()) { press(4); await wait(1500) }
  if (await until(async () => (await allow.count()) === 1, 10_000)) await tap(allow)
  await wait(4000)

  // 3. Look and commit.
  const bar = phone.locator('.phone-changes')
  await until(async () => (await bar.count()) === 1)
  await wait(1000)
  await tap(bar)
  const list = phone.getByRole('dialog', { name: 'Changes', exact: true })
  await until(async () => (await list.locator('.phone-file').count()) === 2)
  await tap(list.locator('.phone-file').first())
  await phone.locator('.phone-diff').waitFor()
  await back()
  step("the device's back leads from a file to the changes", (await phone.locator('.phone-diff').count()) === 0 && (await list.count()) === 1)
  await back()
  step('and from the changes to the chat', (await list.count()) === 0 && (await chat.count()) === 1)
  await tap(bar)
  await until(async () => (await list.locator('.phone-file').count()) === 2)
  await tap(button(list, 'Commit all changes'))
  const message = list.getByRole('textbox', { name: 'Commit message' })
  await message.waitFor()
  if (keyboard()) { press(4); await wait(1200) }
  await withKeyboard('commit', message, button(list, 'Commit'))
  adb('shell', 'input', 'text', 'Show%s25%sorders')
  await wait(1000)
  await shot('commit-typed')
  await message.fill('Show 25 orders in the list')
  await wait(500)
  await tap(button(list, 'Commit'))
  step('one touch with the keyboard up commits', await until(() => gitIn(cwd(), 'status', '--porcelain') === '', 10_000), gitIn(cwd(), 'status', '--porcelain'))
  await until(async () => (await button(list, 'Push…').count()) >= 1)
  await shot('committed')

  // 4. Push, and the pull request.
  await tap(button(list, 'Push…').first())
  const push = phone.getByRole('dialog', { name: 'Push', exact: true })
  await push.locator('.phone-push-go').waitFor()
  await tap(push.locator('.phone-push-go'))
  const makeNext = button(push, 'Create pull request…')
  step('pushed, a pull request is offered', await until(async () => (await makeNext.count()) === 1), await push.innerText())
  const head = gitIn(cwd(), 'rev-parse', 'HEAD')
  const branch = gitIn(cwd(), 'branch', '--show-current')
  file('create.json', { login: 'dana', repo: 'example/shop', base: 'main', published: head, url: 'https://github.com/example/shop/pull/12' })
  await tap(makeNext)
  const make = phone.getByRole('dialog', { name: 'Create pull request', exact: true })
  const title = make.locator('input[type=text]')
  await title.waitFor()
  await withKeyboard('pull request title', title, make.locator('.phone-start'))
  if (keyboard()) { press(4); await wait(1200) }
  await withKeyboard('pull request description', make.locator('textarea'), make.locator('.phone-start'))
  if (keyboard()) { press(4); await wait(1200) }
  await title.fill('Show more orders at once')
  await wait(1500)
  await reach(make.locator('.phone-start'))
  await tap(make.locator('.phone-start'))
  step('made', await until(async () => (await make.count()) === 0))
  file('pulls.json', [{ number: 12, title: 'Show more orders at once', state: 'OPEN', isDraft: false, url: 'https://github.com/example/shop/pull/12', headRefName: branch, baseRefName: 'main', updatedAt: new Date().toISOString() }])
  file('checks.json', { 12: [{ name: 'build', bucket: 'pass', state: 'SUCCESS' }] })
  file('land.json', { pull: { number: 12, state: 'open', merged: false, draft: false, title: 'Show more orders at once', mergeable_state: 'clean', node_id: 'PR_12', user: { login: 'alice' }, head: { sha: head, ref: branch }, base: { ref: 'main' }, auto_merge: null }, repo: { allow_merge_commit: true, allow_squash_merge: true, allow_rebase_merge: false, allow_auto_merge: true }, login: 'dana' })
  file('review.json', { answer: { data: { viewer: { login: 'dana' }, repository: { pullRequest: { headRefOid: head, state: 'OPEN', author: { login: 'alice' }, reviews: { nodes: [] } } } } } })
  await button(list, 'Refresh').click()
  await until(async () => (await button(list, 'Review…').count()) === 1)
  await shot('changes-with-pull')

  // 5. Review.
  await tap(button(list, 'Review…'))
  const review = phone.getByRole('dialog', { name: 'Review', exact: true })
  await until(async () => (await review.getByRole('radio').count()) === 3)
  await withKeyboard('review', review.locator('textarea'), review.locator('.phone-start'))
  await back()
  step("the device's back leads from the review to the changes", (await review.count()) === 0 && (await list.count()) === 1)

  // 6. Merge.
  await tap(button(list, 'Merge…'))
  const merge = phone.getByRole('dialog', { name: 'Merge pull request #12', exact: true })
  await until(async () => !(await merge.innerText()).includes('Loading…'))
  await shot('merge')
  await tap(merge.locator('.phone-start'))
  step('merged', await until(async () => (await merge.innerText()).includes('Merged into main')), await merge.innerText())
  await back()
  await back()
  await back()
  step("the device's back leads to the list of sessions", (await phone.locator('.phone-turns, .phone-session').count()) > 0 && (await chat.count()) === 0)
  await shot('list-after')

  // 7. Kept on the home screen.
  await phone.getByRole('button', { name: 'Settings' }).click()
  await wait(1500)
  await shot('settings')
  await tap(button(phone, 'Install app'))
  await wait(4000)
  await shot('install-asked')
  const yes = /resource-id="com\.android\.chrome:id\/(?:positive_button|button_primary)"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/.exec(tree())
  step('Chrome asks whether to install it', !!yes)
  if (yes) {
    adb('shell', 'input', 'tap', String((Number(yes[1]) + Number(yes[3])) >> 1), String((Number(yes[2]) + Number(yes[4])) >> 1))
    await wait(20_000)
    await shot('install-done')
    // The home screen may ask where to put it.
    const add = /text="(?:\u30db\u30fc\u30e0\u753b\u9762\u306b\u8ffd\u52a0|\u8ffd\u52a0)"[^>]*class="android\.widget\.Button"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/.exec(tree())
    if (add) { adb('shell', 'input', 'tap', String((Number(add[1]) + Number(add[3])) >> 1), String((Number(add[2]) + Number(add[4])) >> 1)); await wait(4000) }
    press(3)
    await wait(3000)
    await shot('home-installed')
    const home = tree()
    const icon = /(?:text|content-desc)="Oyakata"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/.exec(home)
    step('its icon is on the home screen', !!icon)
    if (icon) {
      adb('shell', 'input', 'tap', String((Number(icon[1]) + Number(icon[3])) >> 1), String((Number(icon[2]) + Number(icon[4])) >> 1))
      await wait(8000)
      await shot('opened-from-home')
      const own = await Promise.all(context.pages().map((p) => p.evaluate(() => matchMedia('(display-mode: standalone)').matches && document.body.innerText).catch(() => false)))
      step('opened from there, it is an app of its own, still connected', own.some((text) => text && text.includes('Connected')))
    }
  }
} catch (e) {
  failed++
  console.log(String(e.stack ?? e).slice(0, 1500))
  await shot('error').catch(() => {})
  if (phone) { console.log((await phone.locator('body').innerText({ timeout: 5000 }).catch(() => '')).replace(/\s+/g, ' ').slice(0, 500)) }
} finally {
  await Promise.race([device?.close().catch(() => {}), wait(10_000)])
  await closeApp(app)
}
console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
