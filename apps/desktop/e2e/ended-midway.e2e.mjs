// End-to-end check of agents that end by themselves in the middle of a turn: said once, all that end
// together in one notification, and waiting in "Your turn" here and on a phone, where a reply starts
// them again. One stopped by the person, or by the session host's restart, is not said, nor are those
// at work as the computer went off, when the app opens again.
//
//   pnpm build && node e2e/ended-midway.e2e.mjs
//
// Runs hidden like layout.e2e.mjs, in English and then in Japanese, with a stand-in for Claude Code.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { copyFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { claudeStandIn } from './featureStandIns.mjs'
import { closeApp, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const shots = join(resolve(appDir, '../..'), '.scratch', 'e2e')
mkdirSync(shots, { recursive: true })
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const sleep = (ms) => new Promise((done) => setTimeout(done, ms))
const until = async (fn, ms = 20_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(150)) if (await Promise.resolve().then(fn).catch(() => false)) return true
  return false
}
let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok || !detail ? '' : ` (${detail})`}`)
}

/** Two that end at once are named in either order. */
const either = (said) => said.replace(/Returns guide(, |、)Orders page/, 'Orders page$1Returns guide')

/** Longer than the app waits before it says that agents ended (attention.ts). */
const SAID_BY_MS = 6000
const WORDS = {
  en: {
    one: 'Order tests - Claude stopped before finishing | In shop', two: '2 sessions stopped before finishing | Orders page, Returns guide',
    exited: 'Exited', turn: 'Your turn', note: 'Claude stopped before finishing. Your message starts it again.',
  },
  ja: {
    one: 'Order tests - Claude が途中で終了しました | shop で', two: '2 件のセッションが途中で終了しました | Orders page、Returns guide',
    exited: '終了', turn: 'あなたの番', note: 'Claude は途中で終了しました。メッセージを送ると、もう一度始まります。',
  },
}

async function run(language) {
  const words = WORDS[language]
  const userData = tempFolder()
  const homes = { CLAUDE_CONFIG_DIR: 'claude', CODEX_HOME: 'codex', GROK_HOME: 'grok' }
  for (const [k, name] of Object.entries(homes)) mkdirSync((homes[k] = join(userData, name)), { recursive: true })
  const clock = join(userData, 'clock')
  writeFileSync(clock, '0')
  writeFileSync(`${clock}-from`, String(Date.now()))
  const shop = join(userData, 'shop')
  mkdirSync(shop)
  // Ends when its time comes; started again, it finishes instead, or works on.
  const ends = (say, at, ...then) => [[{ say }, { gone: true, at }, ...then]]
  const list = [
    { id: 's_front', title: 'In front', story: [[{ say: 'I will look at it.' }, { hold: true }]] },
    { id: 's_one', title: 'Order tests', story: ends('Two of the tests fail now and then. I will look at why.', 100) },
    { id: 's_two', title: 'Orders page', story: ends('I will add the page first.', 200, { hold: true }) },
    { id: 's_three', title: 'Returns guide', story: ends('I will read the old guide.', 200, { hold: true }) },
    { id: 's_long', title: 'Long build', story: [[{ say: 'I will build it.' }, { hold: true }]] },
    { id: 's_stopped', title: 'Stopped by hand', story: [[{ say: 'I will look at it.' }, { hold: true }]] },
  ]
  const standIn = claudeStandIn({ stories: Object.fromEntries(list.map((s) => [s.id, s.story])), clock })
  const hold = '\n    if (s.hold) return'
  if (!standIn.includes(hold)) throw new Error('The stand-in changed')
  const agent = join(userData, 'claude.mjs')
  writeFileSync(agent, standIn.replace(hold, () => `\n    if (s.gone && !args.includes('--resume')) process.exit(1)${hold}`))
  const port = 20000 + Math.floor(Math.random() * 20000)
  writeFileSync(join(userData, 'state.json'), JSON.stringify({
    version: 2, chosenPermissions: true,
    sessions: list.map((s, i) => ({ id: s.id, vendor: 'claude', cwd: shop, title: s.title, createdAt: Date.now() - 60_000 + i, view: 'chat', chatOnly: true })),
    workbenches: [{ id: 'wb', name: 'Shop', layout: { kind: 'pane', id: 'p', sessionId: 's_front', tabs: list.map((s) => s.id) } }], activeWorkbenchId: 'wb',
    settings: { theme: 'light', commands: { claude: process.platform === 'win32' ? `node "${agent}"` : `node '${agent}'` }, mobile: true },
  }))
  const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'CLAUDECODE' && !/^(CLAUDE_CODE_|ANTHROPIC_)/.test(k)))
  const launch = (data = userData) => electron.launch({ executablePath: electronPath, args: [appDir], env: { ...clean, OYAKATA_USER_DATA: data, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: language, OYAKATA_MOBILE_PORT: String(port), ...homes } })
  let app = await launch()
  try {
    const page = await app.firstWindow({ timeout: 60_000 })
    await page.locator('.sidebar').waitFor()
    const shot = async (name, phone = false) => {
      const png = await app.evaluate(async ({ BrowserWindow }, phone) => {
        const c = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().startsWith('http:') === phone).webContents
        c.invalidate()
        await new Promise((r) => setTimeout(r, 500))
        return (await c.capturePage()).toPNG().toString('base64')
      }, phone)
      writeFileSync(join(shots, `ended-midway-${language}-${name}.png`), Buffer.from(png, 'base64'))
    }
    const told = async () => (await app.evaluate(() => globalThis.oyakataTestNotifications ?? [])).map((n) => `${n.title} | ${n.body}`)
    const row = (id) => page.locator(`.sidebar .session[data-session-id="${id}"]`).first()
    const has = async (id, status) => (await row(id).locator(`.st-${status}`).count()) === 1
    const tab = (title) => page.locator('.pane .tab', { hasText: title }).first()
    const turn = page.locator('.sidebar .side-turn')
    const waiting = async () => (await turn.count()) ? (await turn.innerText()).replace(/\D/g, '') : '0'

    for (const s of list) {
      await tab(s.title).click()
      const box = page.locator('.pane .composer textarea:visible').first()
      await until(() => box.isEnabled(), 90_000)
      await box.fill('Please go on.')
      await box.press('Enter')
      check(`${language}: ${s.title} is at work`, await until(() => has(s.id, 'working'), 40_000))
    }
    await tab('In front').click()
    await sleep(1000)
    check(`${language}: nothing is said yet`, (await told()).length === 0, (await told()).join('; '))

    writeFileSync(clock, '100')
    check(`${language}: one that ended is said, by its name`, await until(async () => (await told()).join('; ') === words.one), (await told()).join('; '))
    check(`${language}: its row says it ended, in bold`, (await has('s_one', 'exited')) && (await row('s_one').innerText()).includes(words.exited) && (await row('s_one').getAttribute('class')).includes('unread'))
    check(`${language}: and it waits for the person`, await until(async () => (await waiting()) === '1'), await waiting())

    writeFileSync(clock, '200')
    await until(async () => (await told()).length > 1)
    await sleep(SAID_BY_MS)
    check(`${language}: two that end together are said in one notification`, either((await told()).slice(1).join('; ')) === words.two, (await told()).join('; '))
    check(`${language}: and all three wait`, await until(async () => (await waiting()) === '3'), await waiting())

    if (language === 'en') {
      await page.evaluate(() => window.oyakata.endProcess('s_stopped'))
      check('one stopped by the person shows that it ended', await until(() => has('s_stopped', 'exited')))
      await sleep(SAID_BY_MS)
      check('but is not said, nor waits', (await told()).length === 2 && (await waiting()) === '3', `${(await told()).join('; ')} / ${await waiting()}`)
      const again = await page.evaluate(() => window.oyakata.restartSessionHost())
      check('the session host is restarted under one at work', again.ok === true, JSON.stringify(again))
      await sleep(SAID_BY_MS)
      check('which is not said either', (await told()).length === 2 && (await waiting()) === '3', `${(await told()).join('; ')} / ${await waiting()}`)
      check('and goes on', await until(() => has('s_front', 'working'), 40_000))
    }
    await shot('1-sidebar')

    // The phone says the same of them.
    const code = await page.evaluate(async () => (await window.oyakata.mobilePair())?.code)
    const opened = app.waitForEvent('window')
    await app.evaluate(({ BrowserWindow }, url) => {
      const w = new BrowserWindow({ width: 390, height: 900, x: -32000, y: -32000, show: false, skipTaskbar: true, focusable: false, webPreferences: { backgroundThrottling: false } })
      w.once('ready-to-show', () => w.showInactive())
      void w.loadURL(url)
    }, `http://127.0.0.1:${port}/#pair=${code}`)
    const phone = await opened
    await phone.locator('.phone-session').first().waitFor()
    const phoneRow = phone.locator('.phone-session', { hasText: 'Order tests' }).first()
    check(`${language}: the phone says that it ended, not that it never started`, await until(async () => (await phoneRow.innerText()).includes(words.exited)), await phoneRow.innerText())
    check(`${language}: and lists the same three`, await until(async () => (await phone.locator('.phone-turns .turn-count').innerText()) === '3'))
    check(`${language}: with how to go on`, await until(async () => (await phone.locator('.phone-turns').innerText()).includes(words.note)))
    await shot('2-phone', true)
    await phone.evaluate(() => document.querySelector('.phone-sessions')?.scrollIntoView())
    await shot('3-phone-list', true)

    // Answered from "Your turn", it is started again and gets the words.
    await turn.click()
    const box = page.getByRole('dialog', { name: words.turn })
    check(`${language}: "Your turn" says how to go on`, await until(async () => (await box.locator('.turn-note').innerText()) === words.note), await box.innerText())
    check(`${language}: under what it said last`, await until(async () => (await box.locator('.turn-last').innerText()).includes('Two of the tests')))
    await shot('4-your-turn')
    await box.locator('textarea').fill('Go on with it.')
    await box.locator('textarea').press('Enter')
    check(`${language}: a reply starts it again, and it finishes`, await until(() => has('s_one', 'waiting'), 60_000), await row('s_one').innerText())
    check(`${language}: the next one is open`, await until(async () => ['Orders page', 'Returns guide'].includes(await box.locator('li.open .turn-title').innerText())), await box.innerText())

    // From the phone too. Answered, it is read: at work again, its row is bold no more.
    await page.keyboard.press('Escape')
    const first = phone.locator('.phone-turns li.open')
    await until(async () => ['Orders page', 'Returns guide'].includes(await first.locator('.turn-title').innerText()))
    const title = await first.locator('.turn-title').innerText()
    const { id } = list.find((s) => s.title === title) ?? {}
    check(`${language}: ${title} is bold until it is answered`, (await row(id).getAttribute('class')).includes('unread'))
    await first.locator('textarea').fill('Go on with it.')
    await first.locator('.turn-write button').click()
    check(`${language}: a reply from the phone starts it again`, await until(() => has(id, 'working'), 60_000), await row(id).innerText())
    check(`${language}: and it is read on the computer`, await until(async () => !(await row(id).getAttribute('class')).includes('unread')))

    if (language === 'en') {
      // The computer goes off with two at work: the app first, so it hears of nothing, then the host and its agents.
      // The one behind goes on after the host's restart when its turn comes, a while after the one in front.
      check('the one behind goes on too', await until(() => has('s_long', 'working'), 120_000), await row('s_long').innerText())
      await sleep(3000)
      const waitedBefore = await waiting()
      const working = JSON.parse(readFileSync(join(userData, 'working-sessions.json'), 'utf8')).flatMap((w) => (typeof w === 'string' ? [w] : [w.waits ?? w.background]))
      check('two are written down as at work', ['s_front', 's_long'].every((id) => working.includes(id)), working.join())
      const host = JSON.parse(readFileSync(join(userData, 'session-host.json'), 'utf8')).pid
      // The app's own process (the one the driver started can be a shell around it), then its windows and helpers.
      const pids = await app.evaluate(({ app }) => [process.pid, ...app.getAppMetrics().map((p) => p.pid).filter((pid) => pid !== process.pid)])
      const send = (pid, signal) => {
        try {
          return process.kill(pid, signal)
        } catch {
          return false
        }
      }
      for (const pid of pids) send(pid, 'SIGKILL')
      check('the app is gone', await until(() => !pids.some((pid) => send(pid, 0))))
      send(host, 'SIGKILL')
      await sleep(2000)
      // On what was written by then, in another folder: the driver does not take an app killed and started again in one.
      const left = tempFolder()
      for (const f of readdirSync(userData, { withFileTypes: true })) if (f.isFile() && f.name.endsWith('.json')) copyFileSync(join(userData, f.name), join(left, f.name))
      app = await launch(left)
      const back = await app.firstWindow({ timeout: 60_000 })
      await back.locator('.sidebar').waitFor()
      const backRow = (title) => back.locator('.sidebar .session', { hasText: title }).first()
      check('back, the one at work in front goes on', await until(async () => (await backRow('In front').locator('.st-working').count()) === 1, 60_000), await backRow('In front').innerText())
      await sleep(SAID_BY_MS)
      const said = (await app.evaluate(() => globalThis.oyakataTestNotifications ?? [])).map((n) => n.title)
      check('none is said to have stopped', said.length === 0, said.join('; '))
      const waits = back.locator('.sidebar .side-turn')
      check('those that waited before still do', (await waits.innerText()).replace(/\D/g, '') === waitedBefore, `${waitedBefore} before, ${await waits.innerText()}`)
      await waits.click()
      const list = back.getByRole('dialog', { name: words.turn })
      // (Its agent may run again by then, so no line says that a message starts it.)
      check('with what it said last', await until(async () => /I will (read the old guide|add the page first)\./.test(await list.innerText())), await list.innerText())
      check('neither of the two is in it', !/In front|Long build/.test(await list.innerText()), await list.innerText())
    }
  } finally {
    await closeApp(app)
  }
}

for (const language of ['en', 'ja']) await run(language)
console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
