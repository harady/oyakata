// End-to-end check of using a reset of Codex's limits: how many an account holds and when the first
// ends show in the usage list; the button only once a limit is used up; a press always asks first, with
// Cancel chosen; a yes spends one, of that account only; pressed twice, or tried again after its answer
// was lost, it spends no more; nothing is spent when the account signed in is not the one shown; and a
// chat its limit stopped offers it too, and says no more of the limit once it is used. Drives a build
// of the app with Playwright, then again in Japanese for its pictures.
//
// No real agent is started and no real reset is used: Codex's command is a stand-in (written below)
// that keeps each account's limits and resets in a file of its folder, and notes each reset asked for.
//
//   pnpm build && pnpm e2e reset-credit

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const shotsDir = join(resolve(appDir, '../..'), '.scratch', 'e2e')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const userData = tempFolder('reset-credit-')
mkdirSync(shotsDir, { recursive: true })
const usual = join(userData, 'codex-home')
const work = join(userData, 'codex-work')
const folder = join(userData, 'project')
for (const f of [usual, work, folder]) mkdirSync(f, { recursive: true })

/** What the stand-in holds for an account: its 5 hours used, its resets, and which account Codex says it is. */
const limits = (home, change) => {
  const file = join(home, 'limits.json')
  const now = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {}
  if (change) writeFileSync(file, JSON.stringify({ ...now, ...change }))
  return { ...now, ...change }
}
/** The resets the stand-in was asked to use, with the key of each. */
/** How many times the stand-in was asked for the usage. */
const reads = (home) => (existsSync(join(home, 'reads.log')) ? readFileSync(join(home, 'reads.log'), 'utf8').split('\n').filter(Boolean).length : 0)
const asked = (home) => (existsSync(join(home, 'asked.log')) ? readFileSync(join(home, 'asked.log'), 'utf8').split('\n').filter(Boolean) : [])
limits(usual, { used: 50, credits: 2, accountId: 'acct-1', userId: 'user-1', email: 'one@example.com', redeemed: [] })
limits(work, { used: 100, credits: 3, accountId: 'acct-2', userId: 'user-2', email: 'two@example.com', redeemed: [] })

const codex = join(userData, 'codex.mjs')
writeFileSync(codex, `import { appendFileSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
const args = process.argv.slice(2)
if (args.join(' ') === 'login status') { console.log('Logged in using ChatGPT'); process.exit(0) }
if (!args.includes('app-server')) { console.log('codex-cli 0.177.3'); process.exit(0) }
const home = process.env.CODEX_HOME
const file = join(home, 'limits.json')
const held = () => JSON.parse(readFileSync(file, 'utf8'))
const keep = (l) => writeFileSync(file, JSON.stringify(l))
const out = (o) => console.log(JSON.stringify(o))
const day = 86400
const now = () => Math.floor(Date.now() / 1000)
const windows = (used) => ({ limitId: 'codex', primary: { usedPercent: used, windowDurationMins: 300, resetsAt: now() + 2 * 3600 }, secondary: { usedPercent: 40, windowDurationMins: 10080, resetsAt: now() + 5 * day } })
const reading = () => {
  const l = held()
  const credits = Array.from({ length: l.credits }, (_, i) => ({ id: 'c' + i, resetType: 'codexRateLimits', status: 'available', grantedAt: now() - day, expiresAt: now() + (12 + i) * day + 3600, title: null, description: null }))
  return { ordinaryUsageAllowed: l.used < 100, rateLimits: windows(l.used), rateLimitsByLimitId: null, rateLimitResetCredits: { availableCount: l.credits, credits }, accountId: l.accountId, rateLimitUpsell: null }
}
const threadId = '12345678-1111-4222-8333-0123456789ab'
createInterface({ input: process.stdin }).on('line', async (line) => {
  const m = JSON.parse(line)
  if (m.method === 'initialize') out({ id: m.id, result: { userAgent: 'stand-in/0.177.3' } })
  else if (m.method === 'account/read') out({ id: m.id, result: { account: { type: 'chatgpt', email: held().email ?? null, planType: 'pro', workspaceName: null }, userId: held().userId ?? null, requiresOpenaiAuth: true } })
  // Offline: the usage cannot be read.
  else if (m.method === 'account/rateLimits/read') appendFileSync(join(home, 'reads.log'), 'read\\n'), out(existsSync(join(home, 'no-read')) ? { id: m.id, error: { code: -32000, message: 'offline' } } : { id: m.id, result: reading() })
  else if (m.method === 'account/rateLimitResetCredit/consume') {
    const key = m.params.idempotencyKey
    appendFileSync(join(home, 'asked.log'), key + '\\n')
    const l = held()
    // As Codex's backend does: the same attempt asked again says what came of it, and spends no more.
    if (l.redeemed.includes(key)) return out({ id: m.id, result: { outcome: 'reset' } })
    if (l.credits < 1) return out({ id: m.id, result: { outcome: 'noCredit' } })
    if (l.used < 100) return out({ id: m.id, result: { outcome: 'nothingToReset' } })
    keep({ ...l, credits: l.credits - 1, used: 0, redeemed: [...l.redeemed, key] })
    // Spent, and the answer lost on its way.
    if (existsSync(join(home, 'lose-answer'))) { rmSync(join(home, 'lose-answer')); process.exit(1) }
    if (existsSync(join(home, 'slow'))) await new Promise((r) => setTimeout(r, 1500))
    out({ id: m.id, result: { outcome: 'reset' } })
  } else if (m.method === 'thread/start' || m.method === 'thread/resume') {
    out({ id: m.id, result: { thread: { id: threadId, cwd: m.params.cwd }, model: 'stand-in', sandbox: { type: 'workspaceWrite' }, approvalPolicy: 'on-request' } })
  } else if (m.method === 'turn/start') {
    // Any turn finds the five hours used up, as codex-cli 0.177.3 ends one its limit stops.
    const turn = 'turn-' + Date.now()
    out({ id: m.id, result: { turn: { id: turn, status: 'inProgress' } } })
    out({ method: 'turn/started', params: { threadId, turn: { id: turn, status: 'inProgress' } } })
    keep({ ...held(), used: 100 })
    out({ method: 'account/rateLimits/updated', params: { rateLimits: { ...windows(100), rateLimitReachedType: 'rate_limit_reached' } } })
    const error = { message: 'You’ve hit your usage limit. Try again later.', codexErrorInfo: 'usageLimitExceeded', additionalDetails: null }
    out({ method: 'error', params: { threadId, turnId: turn, willRetry: false, error } })
    out({ method: 'turn/completed', params: { threadId, turn: { id: turn, status: 'failed', error } } })
  } else if (m.id !== undefined && m.method) out({ id: m.id, error: { code: -32601, message: 'not in the stand-in' } })
})
`)

const stateFile = join(userData, 'state.json')
writeFileSync(stateFile, JSON.stringify({
  version: 2,
  chosenPermissions: true,
  sessions: [{ id: 's_codex', vendor: 'codex', cwd: folder, title: 'api', createdAt: 1, view: 'chat', chatOnly: true }],
  workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'pane', id: 'p1', sessionId: 's_codex' } }],
  activeWorkbenchId: 'wb',
  settings: { accounts: { codex: [{ name: 'Work', folder: work }] }, commands: { codex: `node "${codex}"`, claude: 'no-such-agent', grok: 'no-such-agent', antigravity: 'no-such-agent', copilot: 'no-such-agent' } },
}))

let failed = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `  ${detail}`}`)
  if (!ok) failed++
}
const until = async (fn, ms = 20_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 100))) {
    try {
      if (await fn()) return true
    } catch {
      // Not there yet.
    }
  }
  return false
}

const launch = (language) => electron.launch({
  executablePath: electronPath,
  args: [appDir],
  env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: language, OYAKATA_TRUST_ALL_FOLDERS: '1', CODEX_HOME: usual },
})
const shooter = (app) => async (name) => {
  const b64 = await app.evaluate(async ({ BrowserWindow }) => {
    const wc = BrowserWindow.getAllWindows()[0].webContents
    wc.invalidate()
    await new Promise((r) => setTimeout(r, 400))
    return (await wc.capturePage()).toPNG().toString('base64')
  })
  writeFileSync(join(shotsDir, name), Buffer.from(b64, 'base64'))
}

let app = await launch('en')
try {
  const page = await app.firstWindow()
  const shot = shooter(app)
  const panel = page.locator('.usage-panel')
  const card = (name) => (name ? panel.locator(`.usage-card[data-vendor="codex"][data-account="${name}"]`) : panel.locator('.usage-card[data-vendor="codex"]:not([data-account])'))
  const row = (name) => card(name).locator('.reset-credit')
  const use = (name) => row(name).getByRole('button', { name: 'Use reset', exact: true })
  const dialog = page.locator('dialog.reset-credit-ask')
  const openPanel = async () => {
    if (await panel.count()) return
    await page.locator('.usage-summary').click()
    await panel.waitFor()
  }
  const refresh = async () => {
    await openPanel()
    await panel.getByRole('button', { name: 'Refresh', exact: true }).click()
    await until(async () => (await panel.getByRole('button', { name: 'Refresh', exact: true }).isEnabled()))
  }
  /** Codex is read again at most every ten seconds: refresh is pressed until it shows what it now holds. */
  const refreshUntil = async (shown) => {
    for (const end = Date.now() + 40_000; Date.now() < end; await new Promise((r) => setTimeout(r, 2000))) {
      await refresh()
      if (await shown().catch(() => false)) return true
    }
    return false
  }

  await page.locator('.usage-summary').waitFor({ timeout: 40_000 })
  await refresh()
  check('an account with resets says how many, and when the first ends', await until(async () => {
    const text = await row().innerText()
    return text.includes('2 resets available') && text.includes('Earliest expires in 12 days')
  }), await row().innerText().catch(() => ''))
  check('with room left it offers none to use', (await use().count()) === 0)
  check('the other account says its own', await until(async () => (await row('Work').innerText()).includes('3 resets available')))
  check('and, its limit used up, offers one', await use('Work').isVisible())
  check('which says how many there are', (await use('Work').getAttribute('title')) === 'Uses 1 of your 3 resets')

  // A press asks first, with Cancel chosen: Enter alone uses nothing.
  await use('Work').click()
  await dialog.waitFor()
  check('a press asks first', (await dialog.innerText()).includes('This cannot be undone.') && (await dialog.innerText()).includes('Using it also changes when your limits next reset.'))
  check('saying what is left after it', (await dialog.innerText()).includes('3 left → 2 after this'), await dialog.innerText())
  check('with Cancel chosen', await page.evaluate(() => document.activeElement?.textContent) === 'Cancel')
  check('which shows, opened by the mouse', await page.evaluate(() => getComputedStyle(document.activeElement).outlineStyle) === 'solid')
  await shot('reset-credit-1-ask.png')
  await page.keyboard.press('Enter')
  await dialog.waitFor({ state: 'hidden' })
  check('Enter at once uses none', asked(work).length === 0 && limits(work).credits === 3)

  await use('Work').click()
  await dialog.getByRole('button', { name: 'Use reset', exact: true }).click()
  check('a yes uses one', await until(async () => (await row('Work').innerText()).includes('Codex limits were reset.')), await row('Work').innerText().catch(() => ''))
  check('once, of that account only', asked(work).length === 1 && limits(work).credits === 2 && asked(usual).length === 0 && limits(usual).credits === 2)
  check('and the usage is read again with it', await until(async () => (await row('Work').innerText()).includes('2 resets available') && (await use('Work').count()) === 0))
  await shot('reset-credit-2-used.png')

  /** Who the app last read as signed in with the usual account, as the question holds it. */
  const who = () => page.evaluate(() => window.oyakata.codexResetWho())
  const whoOne = await who()
  check('who is signed in is told', typeof whoOne === 'string')
  const lastKey = () => asked(usual).at(-1)
  const yes = async () => {
    await dialog.waitFor()
    await until(() => dialog.getByRole('button', { name: 'Use reset', exact: true }).isEnabled())
    await dialog.getByRole('button', { name: 'Use reset', exact: true }).click()
  }
  const says = (words) => until(async () => (await row().innerText()).includes(words))

  // Pressed while the usage cannot be read: nothing was asked, it says so, and it can be pressed again.
  limits(usual, { used: 100 })
  check('used up, the usual account offers one too', await refreshUntil(() => use().isVisible()))
  writeFileSync(join(usual, 'no-read'), '')
  const askedBefore = asked(usual).length
  await use().click()
  await yes()
  check('pressed when the usage cannot be read, it says none was used', await says("No reset was used: Codex's usage could not be read."), await row().innerText().catch(() => ''))
  check('and offers the same button again, with nothing asked', await use().isVisible() && !(await row().getByRole('button', { name: 'Try again', exact: true }).isVisible()) && asked(usual).length === askedBefore)
  rmSync(join(usual, 'no-read'))

  // Pressed twice while it is on its way, it is asked for once.
  writeFileSync(join(usual, 'slow'), '')
  const pressing = page.evaluate(async () => {
    const signedIn = await window.oyakata.codexResetWho()
    return Promise.all([window.oyakata.spendCodexResetCredit(undefined, signedIn), window.oyakata.spendCodexResetCredit(undefined, signedIn)])
  })
  // Asked, with its answer on its way: the attempt is on disk already, should the app end now.
  const keptFile = join(userData, 'codex-reset-attempts.json')
  check('the attempt is kept on disk before its answer comes', await until(() => asked(usual).length === 1 && existsSync(keptFile) && readFileSync(keptFile, 'utf8').includes(asked(usual)[0])))
  const both = await pressing
  check('pressed twice, one is used', both.join() === 'reset,reset' && asked(usual).length === 1 && limits(usual).credits === 1, JSON.stringify([both, asked(usual), limits(usual)]))
  rmSync(join(usual, 'slow'))

  // Spent, with its answer lost: tried again, it is the same attempt and spends no more, even after a
  // try again that could not read the usage.
  limits(usual, { used: 100, credits: 2 })
  writeFileSync(join(usual, 'lose-answer'), '')
  await refreshUntil(() => use().isVisible())
  await use().click()
  await yes()
  const tryAgain = row().getByRole('button', { name: 'Try again', exact: true })
  check('an answer that did not come says so, and that trying again uses no more', await until(async () => (await row().innerText()).includes('Trying again uses no more resets.') && await tryAgain.isVisible()), await row().innerText().catch(() => ''))
  const lost = lastKey()
  writeFileSync(join(usual, 'no-read'), '')
  await tryAgain.click()
  await dialog.waitFor()
  check('trying again asks first too', asked(usual).length === 2)
  const readsBefore = reads(usual)
  await yes()
  await until(async () => reads(usual) > readsBefore && await tryAgain.isVisible())
  check('offline, a try again asks nothing', reads(usual) > readsBefore && asked(usual).length === 2, JSON.stringify(asked(usual)))
  rmSync(join(usual, 'no-read'))
  await tryAgain.click()
  await yes()
  check('tried again, it says what came of it', await says('Codex limits were reset.'), await row().innerText().catch(() => ''))
  check('with the same attempt, spending one only', asked(usual).length === 3 && lastKey() === lost && limits(usual).credits === 1, JSON.stringify([asked(usual), limits(usual)]))

  // An answer lost, then another account signed in with the same folder: its press is its own, and
  // the first account's attempt waits for it.
  limits(usual, { used: 100, credits: 2 })
  writeFileSync(join(usual, 'lose-answer'), '')
  await refreshUntil(() => use().isVisible())
  await use().click()
  await yes()
  await until(() => tryAgain.isVisible())
  const lostOfOne = lastKey()
  limits(usual, { accountId: 'acct-7', userId: 'user-7', email: 'seven@example.com', used: 100, credits: 2 })
  await refreshUntil(async () => (await who()) !== whoOne)
  check('signed in as another, the first one’s try again is no longer offered', await until(async () => !(await tryAgain.isVisible()) && await use().isVisible() && !(await row().innerText()).includes('Trying again uses no more resets.')), await row().innerText().catch(() => ''))
  const notTheirs = await page.evaluate(async () => window.oyakata.spendCodexResetCredit(undefined, await window.oyakata.codexResetWho(), true))
  check('a try again for one who has no attempt uses none', notTheirs === 'otherAccount' && asked(usual).length === 4, JSON.stringify([notTheirs, asked(usual)]))
  await use().click()
  await yes()
  await until(() => asked(usual).length === 5)
  await says('Codex limits were reset.')
  check('another account in the same folder is never tried as the first one’s attempt', lastKey() !== lostOfOne && limits(usual).credits === 1, JSON.stringify([asked(usual), limits(usual)]))
  limits(usual, { accountId: 'acct-1', userId: 'user-1', email: 'one@example.com', used: 100, credits: 2 })
  await refreshUntil(async () => (await who()) === whoOne && await use().isVisible())
  await use().click()
  await yes()
  await until(() => asked(usual).length === 6)
  check('back, the first account tries its own attempt, and spends no more', lastKey() === lostOfOne && limits(usual).credits === 2, JSON.stringify([asked(usual), limits(usual)]))

  // Another account signed in while the question is open: it closes, and nothing is used.
  limits(usual, { used: 100 })
  await refreshUntil(() => use().isVisible())
  const before = asked(usual).length
  await use().click()
  await dialog.waitFor()
  limits(usual, { accountId: 'acct-8', userId: 'user-8', email: 'eight@example.com' })
  const command = `node "${codex}"`
  await until(async () => {
    await page.evaluate((c) => window.oyakata.readUsage({ codex: c }, true), command)
    return (await dialog.count()) === 0
  }, 40_000)
  check('another account signed in closes the question', (await dialog.count()) === 0 && await says('the usage shown was not current') && asked(usual).length === before, await row().innerText().catch(() => ''))

  // Signed in to an account the question cannot be told apart from another by: nothing is used.
  const whoEight = await who()
  limits(usual, { accountId: null, userId: null, email: 'a@example.com' })
  await refreshUntil(async () => { const now = await who(); return now !== null && now !== whoEight && await use().isVisible() })
  await use().click()
  await dialog.waitFor()
  limits(usual, { email: 'b@example.com' })
  await yes()
  await until(async () => (await row().innerText()).includes('the usage shown was not current'))
  check('with no account id, another email is another account', asked(usual).length === before, JSON.stringify(asked(usual)))
  limits(usual, { email: null })
  await refreshUntil(async () => (await who()) === null)
  await use().click()
  await until(async () => (await dialog.count()) === 0)
  check('an account Codex does not name is never used', asked(usual).length === before && limits(usual).credits === 2)
  limits(usual, { accountId: 'acct-1', userId: 'user-1', email: 'one@example.com' })
  await refreshUntil(async () => (await who()) === whoOne)
  await page.keyboard.press('Escape')

  // A chat its limit stopped offers one too, and says no more of the limit once it is used.
  const box = page.locator('.chat[data-session-id="s_codex"] .composer textarea')
  await box.fill('Add a dark mode switch')
  await box.press('Enter')
  const band = page.locator('.limit-bar')
  const bandUse = band.getByRole('button', { name: 'Use reset', exact: true })
  check('a chat its limit stopped offers a reset', await until(async () => (await band.innerText()).includes('Codex hit its 5-hour limit') && await bandUse.isVisible()), await band.innerText().catch(() => ''))
  check('beside the choice to go on at the reset', await band.getByRole('button', { name: 'Continue when it resets' }).isVisible())
  await shot('reset-credit-3-band.png')
  const spent = asked(usual).length
  const left = limits(usual).credits
  await bandUse.click()
  await dialog.waitFor()
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
  check('Cancel there uses none', asked(usual).length === spent && (await band.count()) === 1)
  await bandUse.click()
  await dialog.getByRole('button', { name: 'Use reset', exact: true }).click()
  check('a yes there resets it, and the chat says no more of the limit', await until(async () => (await band.count()) === 0) && limits(usual).credits === left - 1 && asked(usual).length === spent + 1, JSON.stringify(limits(usual)))
  // The last reset, spent with its answer lost: none is left, and the try again can still be pressed.
  limits(usual, { used: 100, credits: 1 })
  writeFileSync(join(usual, 'lose-answer'), '')
  check('the last reset is offered', await refreshUntil(() => use().isVisible()))
  const beforeLast = asked(usual).length
  await use().click()
  await yes()
  check('its answer lost, a try again is offered', await until(() => tryAgain.isVisible()) && limits(usual).credits === 0, JSON.stringify(limits(usual)))
  // Read again, the account holds none.
  check('read again, none is left and the try again stays', await refreshUntil(async () => !(await row().innerText()).includes('reset available') && await tryAgain.isVisible()), await row().innerText().catch(() => ''))
  const lastOne = lastKey()
  await tryAgain.click()
  await dialog.waitFor()
  const confirm = dialog.getByRole('button', { name: 'Use reset', exact: true })
  const enabled = await until(() => confirm.isEnabled())
  check('with none left, the try again can be confirmed', enabled, await dialog.innerText())
  if (enabled) await confirm.click()
  else await page.keyboard.press('Escape')
  check('and says what came of it', await says('Codex limits were reset.'), await row().innerText().catch(() => ''))
  check('as the same attempt, with no other offered', asked(usual).length === beforeLast + 2 && lastKey() === lastOne && limits(usual).credits === 0 && (await use().count()) === 0, JSON.stringify([asked(usual), limits(usual)]))

} finally {
  await app.close()
}

// The same in Japanese, for its pictures.
limits(usual, { used: 100, credits: 2 })
app = await launch('ja')
try {
  const page = await app.firstWindow()
  const shot = shooter(app)
  await page.locator('.usage-summary').waitFor({ timeout: 40_000 })
  await page.locator('.usage-summary').click()
  const panel = page.locator('.usage-panel')
  await panel.waitFor()
  const use = panel.locator('.usage-card[data-vendor="codex"]:not([data-account]) .reset-credit').getByRole('button', { name: 'リセットを使用', exact: true })
  let shown = false
  for (const end = Date.now() + 40_000; !shown && Date.now() < end; await new Promise((r) => setTimeout(r, 2000))) {
    await panel.getByRole('button', { name: '更新', exact: true }).click().catch(() => {})
    shown = await until(() => use.isVisible(), 3000)
  }
  check('in Japanese too', shown && (await panel.innerText()).includes('リセットが 2 回利用可能'), await panel.innerText().catch(() => ''))
  await shot('reset-credit-ja-1-list.png')
  await use.click()
  const dialog = page.locator('dialog.reset-credit-ask')
  await dialog.waitFor()
  check('its question says the next reset moves too', (await dialog.innerText()).includes('使うと、次にリセットされる日時も変わります。'), await dialog.innerText())
  await shot('reset-credit-ja-2-ask.png')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  const box = page.locator('.chat[data-session-id="s_codex"] .composer textarea')
  await box.fill('続けて')
  await box.press('Enter')
  const band = page.locator('.limit-bar')
  await until(() => band.getByRole('button', { name: 'リセットを使用', exact: true }).isVisible())
  await shot('reset-credit-ja-3-band.png')
  check('nothing is used for the pictures', limits(usual).credits === 2)
} finally {
  await app.close()
}

console.log(failed ? `${failed} check(s) failed` : 'All checks passed')
process.exit(failed ? 1 : 0)
