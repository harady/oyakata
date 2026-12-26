// A trial, not to be merged: from the home page to the first answer, as someone new. SITE part then APP part.
import { appendFileSync, mkdirSync, statSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { chromium } from 'playwright-core'
const { CHECK_ROOT: root, WALK_LANG: lang, AGENT: agent, PART: part, RUNNER_OS: os } = process.env
const ja = lang === 'ja'
const shots = join(root, 'shots'); mkdirSync(shots, { recursive: true })
const began = Date.now()
let n = 0, failed = 0
const flat = (s) => s.replace(/\n\s*/g, ' / ')
const step = async (page, name, run) => {
  const from = Date.now(); let ok = true, said = ''
  try { said = (await run()) ?? '' } catch (e) { ok = false; failed++; said = String(e?.message ?? e).split('\n').slice(0, 3).join(' ') }
  const label = `${part}-${String(++n).padStart(2, '0')}`
  console.log(`${ok ? 'ok  ' : 'STOP'} [${Math.round((from - began) / 1000)}s +${((Date.now() - from) / 1000).toFixed(1)}s] ${label} ${name}${said ? '\n       ' + flat(String(said)).slice(0, 2500) : ''}`)
  await page().screenshot({ path: join(shots, label + '.png') }).catch(() => {})
}

if (part === 'site') {
  const browser = await chromium.launch({ channel: os === 'Windows' ? 'msedge' : 'chrome', headless: true })
  const context = await browser.newContext({ locale: ja ? 'ja-JP' : 'en-US', viewport: { width: 1366, height: 768 }, acceptDownloads: true })
  // This visit is not a visitor's.
  let stopped = 0
  await context.route(/cloudflareinsights\.com/, (r) => { stopped++; return r.abort() })
  let page = await context.newPage()
  const on = () => page
  const go = async (link) => { const was = page.url(); const [to] = await Promise.all([page.waitForURL((u) => u.href !== was, { timeout: 15000 }).then(() => page.url()), link.click()]); await page.waitForLoadState(); return to }
  const inView = () => page.evaluate(() => [...document.querySelectorAll('a,button')].filter((e) => { const r = e.getBoundingClientRect(); return r.width && r.top < innerHeight && r.bottom > 0 }).map((e) => e.innerText.trim().replace(/\s+/g, ' ') + ' → ' + (e.getAttribute('href') ?? 'button')).join(' | '))
  const landing = ja ? '/ja/claude-code-multiple-projects/' : '/claude-code-with-codex/'
  await step(on, 'A page a search leads to: ' + landing, async () => { await page.goto('https://getoyakata.com' + landing); return `title: ${await page.title()} · in view: ${await inView()}` })
  await step(on, 'Links of that page to Oyakata itself', async () => page.evaluate(() => [...document.querySelectorAll('main a, article a, body > * a')].map((a) => a.innerText.trim().slice(0, 50) + ' → ' + a.getAttribute('href')).filter((x, i, all) => all.indexOf(x) === i).join(' | ')))
  await step(on, 'From there to the home page', async () => { await go(page.locator(`a[href="../"], a[href="/"], a[href="/ja/"], a[href="../../ja/"], a[href="../"]`).filter({ visible: true }).first()); return `${page.url()} · in view: ${await inView()}` })
  if (ja !== page.url().includes('/ja/')) await step(on, 'The other language', async () => { await page.goto('https://getoyakata.com/' + (ja ? 'ja/' : '')); return page.url() })
  await step(on, 'Download, pressed in the page', async () => {
    const first = page.locator('a[href="#download"]').filter({ visible: true }).first()
    const word = await first.innerText().catch(() => null)
    if (word !== null) { await first.click(); await wait(1200) }
    return `the button says "${word}" · in view now: ${await inView()}`
  })
  await step(on, 'The file for this computer', async () => {
    const link = page.locator(`a[href="/download/${{ Windows: 'windows', macOS: 'mac-arm64', Linux: 'linux-deb' }[os]}"]`).filter({ visible: true }).first()
    const around = await link.evaluate((a) => (a.closest('li, article, section > div > div, .dl-card') ?? a.parentElement.parentElement).innerText)
    if (process.env.INSTALLER) return `not downloaded again · ${await link.getAttribute('href')} · around it: ${around}`
    const [download] = await Promise.all([page.waitForEvent('download', { timeout: 60000 }), link.click()])
    const name = download.suggestedFilename(), file = join(root, name)
    await download.saveAs(file)
    appendFileSync(process.env.GITHUB_ENV, `INSTALLER=${file.replaceAll('\\', '/')}\n`)
    return `${name}, ${(statSync(file).size / 1e6).toFixed(0)} MB · what the page says around it: ${around}`
  })
  await step(on, 'How to start (/start/)', async () => {
    const link = page.locator('a[href$="start/"]').filter({ visible: true }).first()
    const word = await link.innerText(); await go(link)
    await page.screenshot({ path: join(shots, 'start-whole.png'), fullPage: true })
    writeFileSync(join(shots, 'start.txt'), await page.locator('body').innerText())
    return `"${word}" leads to ${page.url()} · titles: ${(await page.locator('h1:visible, h2:visible, h3:visible').allInnerTexts()).join(' | ')}`
  })
  await step(on, 'Install and update, from that page', async () => {
    const link = page.locator('a[href*="install-and-update"]').filter({ visible: true }).first()
    const word = await link.innerText(), to = await link.getAttribute('href')
    return `"${word}" → ${to}`
  })
  await step(on, 'The documentation, from the home page', async () => {
    await page.goto('https://getoyakata.com/' + (ja ? 'ja/' : ''))
    const link = page.locator('a[href$="/docs/"]').filter({ visible: true }).first()
    const word = await link.innerText(), box = await link.boundingBox()
    await go(link)
    await page.screenshot({ path: join(shots, 'docs-whole.png'), fullPage: true })
    return `"${word.trim()}" at ${Math.round(box.y)} px from the top → ${page.url()} · ${(await page.locator('main').innerText()).slice(0, 1800)}`
  })
  await step(on, 'Its first page about beginning', async () => {
    const link = page.locator(ja ? 'main a[href*="/docs/"]' : 'main a[href*="getting-started"]').filter({ visible: true }).first()
    const word = await link.innerText(); await go(link)
    return `"${word}" → ${page.url()} · ${await page.title()} · ${(await page.locator('main').innerText()).slice(0, 700)}`
  })
  console.log(`requests to the visitor counter stopped: ${stopped}`)
  await browser.close()
} else {
  process.env.OYAKATA_LANGUAGE = lang
  const { env, withApp, until, terminal, enter, home } = await import('./installedWalk.mjs')
  const { standInModels } = await import('./standInModels.mjs')
  env.OYAKATA_LANGUAGE = lang
  const w = (en, jp) => (ja ? jp : en)
  const W = { install: w('Install', 'インストール'), signIn: w('Sign in', 'サインイン'), again: w('Check again', '再確認'), fresh: w('New session', '新しいセッション'), none: w('No project', 'プロジェクト無し'), trust: w('Trust this folder', 'このフォルダーを信頼する') }
  let page; const on = () => page
  const next = () => page.locator('.new-page .agent-next')
  const row = () => page.locator(`.new-page .agent[data-vendor="${agent}"]`)
  const button = (name) => next().getByRole('button', { name, exact: true })
  const form = async () => (await page.locator('.new-page').innerText())
  const newPage = async () => { await page.getByRole('button', { name: W.fresh, exact: true }).first().click(); await row().waitFor(); if (await row().getAttribute('aria-checked') !== 'true') await row().click(); await wait(6000) }
  let found = false
  await withApp('walk-1', async (p) => {
    page = p
    await step(on, 'Oyakata opens', async () => { await page.locator('.new-page').waitFor({ timeout: 20000 }); await wait(6000); return flat(await page.locator('body').innerText()) })
    await step(on, `${agent} picked`, async () => { await row().click(); await wait(2500); return `the row: ${await row().innerText()} · below the list: ${await next().innerText()}` })
    await step(on, 'Install, pressed', async () => { await button(W.install).click(); await wait(5000); return `the pane: ${flat(await page.locator('.pane:visible').first().innerText()).slice(0, 900)}` })
    await step(on, 'Enter in the terminal, until the installer ends', async () => {
      await enter(page)
      let last = '', since = Date.now()
      await until(async () => {
        const now = await terminal(page)
        if (now !== last) { last = now; since = Date.now() }
        if (/\[y\/N\]:?\s*$/i.test(now)) { console.log('       the installer asks:', now.split('\n').at(-1)); await page.keyboard.press('Enter'); await wait(2000) }
        return Date.now() - since > 15000 && /(^PS [^>]*>|[$%#])$/.test(now.split('\n').at(-1).trim())
      }, 360)
      return await terminal(page)
    })
    await step(on, 'What the window says once it has ended', async () => flat(await page.locator('.workspace, main, body').first().innerText()).slice(0, 1500))
    await step(on, 'Back to New session', async () => { await newPage(); found = !(await button(W.install).isVisible()); if (!found) { await button(W.again).click(); await wait(9000); found = !(await button(W.install).isVisible()); console.log('       Check again was needed') } return `found: ${found} · the row: ${await row().innerText()} · below: ${await next().innerText().catch(() => '(nothing)')}` })
    await step(on, 'Sign in, up to the maker’s own screen', async () => { await button(W.signIn).click(); await enter(page); const got = await until(async () => /Select login method|Choose the text style|auth\.openai\.com|Paste code|Let's get started|Browser didn't open/i.test(await terminal(page)), 45); if (!got) throw Error('not reached: ' + (await terminal(page)).slice(-600)); return await terminal(page) })
  }).catch((e) => { failed++; console.log('STOP', e.message) })

  // From here on a stand-in for the model answers: no account is used.
  const models = await standInModels()
  if (agent === 'claude') {
    mkdirSync(join(home, '.claude'), { recursive: true })
    writeFileSync(join(home, '.claude', 'settings.json'), JSON.stringify({ env: { ANTHROPIC_BASE_URL: models.url, ANTHROPIC_AUTH_TOKEN: 'stand-in' } }))
    writeFileSync(join(home, '.claude.json'), JSON.stringify({ hasCompletedOnboarding: true, theme: 'dark' }))
  } else {
    mkdirSync(join(home, '.codex'), { recursive: true })
    writeFileSync(join(home, '.codex', 'config.toml'), `model_provider = "standin"\n[model_providers.standin]\nname = "Stand-in"\nbase_url = "${models.url}/v1"\nwire_api = "responses"\nexperimental_bearer_token = "stand-in"\n`)
  }
  const project = join(homedir(), 'my-first-app-' + lang); mkdirSync(project, { recursive: true }); writeFileSync(join(project, 'notes.txt'), 'Hello\n')
  const git = (...args) => execFileSync('git', ['-C', project, ...args], { encoding: 'utf8' }).trim()
  git('init', '-q', '-b', 'main'); git('config', 'user.name', 'A Newcomer'); git('config', 'user.email', 'newcomer@example.com'); git('add', 'notes.txt'); git('commit', '-q', '-m', 'Start')
  await withApp('walk-2', async (p) => {
    page = p
    await step(on, 'Opened again, signed in (a stand-in)', async () => { await newPage(); return flat(await form()) })
    await step(on, 'The folders offered', async () => flat(await page.locator('.new-page .new-card').nth(1).innerText()))
    const send = async (text) => {
      const box = page.locator('.new-page textarea').first(); await box.fill(text)
      console.log('       buttons:', flat(await page.locator('.new-page .new-foot').innerText()))
      await box.press('Enter')
    }
    const answered = async (text) => {
      const got = await until(() => models.requests.some((r) => r.texts?.includes(text)), 60)
      await wait(5000)
      if (!got) throw Error('it did not reach the model · ' + flat(await page.locator('.pane:visible').last().innerText()).slice(0, 900))
      return flat(await page.locator('.pane:visible').last().innerText()).slice(0, 1200)
    }
    await step(on, 'No project, and the first message', async () => { await page.locator('.new-page .pick-item.more', { hasText: W.none }).click(); await send(ja ? 'このフォルダーに何があるか教えて' : 'Tell me what is in this folder'); for (let i = 1; i <= 6; i++) { await wait(1000); const still = await page.locator('.new-page textarea').first().inputValue().catch(() => null); console.log('       after', i, 's the box holds:', JSON.stringify(still)); if (still === null) break; if (i === 3) await page.screenshot({ path: join(shots, 'first-send-3s.png') }) }; return flat(await page.locator('body').innerText()).slice(-1200) })
    await step(on, 'The first answer', async () => answered(ja ? 'このフォルダーに何があるか教えて' : 'Tell me what is in this folder'))
    await step(on, 'A folder of their own, given as the picker gives it', async () => {
      const { spawnHidden } = await import('../src/shared/hiddenChild.ts')
      spawnHidden(process.env.APP_EXE, [project], { env: { ...env, OYAKATA_USER_DATA: join(root, 'data') }, stdio: 'ignore' })
      await page.locator('.new-page').waitFor({ timeout: 20000 }); await wait(3000)
      if (await row().getAttribute('aria-checked') !== 'true') await row().click()
      return flat(await page.locator('.new-page .new-card').nth(1).innerText())
    })
    const second = ja ? 'notes.txt を直して' : 'Fix notes.txt'
    await step(on, 'The first message there', async () => { await send(second); await wait(5000); return flat(await page.locator('.pane:visible').last().innerText()).slice(0, 1200) })
    await step(on, 'The question about trust, answered', async () => {
      const yes = page.getByRole('button', { name: W.trust }).last()
      if (!(await yes.isVisible().catch(() => false))) return 'nothing was asked'
      await yes.click(); return 'pressed'
    })
    await step(on, 'The answer there', async () => answered(second))
    await step(on, 'A change made by the agent', async () => {
      const box = page.locator('.pane:visible textarea').last(); await box.fill((agent === 'codex' ? 'ask' : 'run') + ': echo changed>>notes.txt'); await box.press('Enter'); await wait(8000)
      const said = flat(await page.locator('.pane:visible').last().innerText()).slice(-900)
      const yes = page.getByRole('button', { name: w('Yes', 'はい'), exact: true }).last()
      if (await yes.isVisible().catch(() => false)) { const word = await yes.innerText(); await yes.click(); await wait(6000); console.log('       allowed with', flat(word)) }
      if (!(await until(() => git('status', '--porcelain'), 30))) { appendFileSync(join(project, 'notes.txt'), 'changed\n'); console.log('       the stand-in command wrote nothing; the walk wrote the line itself, to go on to the commit') }
      return said
    })
    const side = () => page.locator('.right-side')
    await step(on, 'Looking at the change', async () => {
      const toggle = page.locator('.side-toggle:visible').first()
      if (!(await side().isVisible().catch(() => false))) await toggle.click()
      await wait(1500)
      await side().getByRole('tab', { name: w('Changes', '変更点'), exact: true }).click()
      await wait(3000)
      return 'the button that opens it says: ' + await toggle.getAttribute('title') + ' · ' + flat(await side().innerText())
    })
    await step(on, 'Commit', async () => {
      await side().getByRole('button', { name: w('Commit…', 'コミット…'), exact: true }).click()
      const dialog = page.getByRole('dialog', { name: w('Stage all and commit', 'すべてステージしてコミット') })
      await dialog.getByRole('textbox', { name: w('Commit message', 'コミットメッセージ') }).fill(ja ? 'メモを足す' : 'Add a note')
      await page.screenshot({ path: join(shots, 'commit-dialog.png') })
      const before = flat(await dialog.innerText())
      await dialog.getByRole('button', { name: w('Stage all and commit', 'すべてステージしてコミット') }).click()
      await wait(4000)
      const ask = page.getByRole('alertdialog', { name: w('Trust this folder?', 'このフォルダーを信頼しますか？') })
      let asked = 'no question about trust'
      if (await ask.isVisible().catch(() => false)) {
        asked = 'asked: ' + flat(await ask.innerText())
        await page.screenshot({ path: join(shots, 'commit-trust.png') })
        await ask.getByRole('button', { name: W.trust, exact: true }).click(); await wait(5000)
      }
      const made = await until(() => git('log', '--oneline').split('\n').length > 1, 30)
      if (!made) throw Error(`no commit · ${asked} · ${flat(await page.locator('body').innerText()).slice(-900)}`)
      return `the dialog: ${before} · ${asked} · ${git('log', '--oneline', '-1')} · after: ${flat(await side().innerText())}`
    })
    await step(on, 'The whole window at the end', async () => flat(await page.locator('body').innerText()).slice(0, 2000))
  }).catch((e) => { failed++; console.log('STOP', e.message) })
  models.close()
}
console.log(`${failed} stopped`)
process.exit(0)
