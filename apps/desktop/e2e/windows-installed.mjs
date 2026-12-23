// Run only on a fresh GitHub-hosted Windows runner. The driver uses Node, the app and
// the installer get only Windows programs on PATH.
import assert from 'node:assert/strict'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { chromium } from 'playwright-core'
import { spawnHidden, spawnSyncHidden } from '../src/shared/hiddenChild.ts'

const { RUNNER_ENVIRONMENT, GITHUB_ACTIONS, CHECK_ROOT: root, SystemRoot, LOCALAPPDATA, OYAKATA_USER_DATA: data } = process.env
assert(GITHUB_ACTIONS === 'true' && RUNNER_ENVIRONMENT === 'github-hosted' && process.platform === 'win32')
assert(process.env.OYAKATA_HIDDEN === '1' && root && data)
const installed = join(LOCALAPPDATA, 'Programs', 'oyakata')
const exe = join(installed, 'Oyakata.exe')
const remove = join(installed, 'Uninstall Oyakata.exe')
const sample = join(root, 'sample')
const state = join(data, 'state.json')
assert(!existsSync(installed) && !existsSync(data), 'Expected a clean runner')
const env = { ...process.env }
for (const key of Object.keys(env)) {
  if (/^(path$|git_|github_|gh_|node_|actions_|runner_)/i.test(key)) delete env[key]
}
// The terminal library in 0.1.20 skips the last directory when looking for a shell.
env.PATH = [join(SystemRoot, 'System32'), join(SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0'), SystemRoot].join(';')
env.CODEX_HOME = join(root, 'codex')
env.OYAKATA_SCRATCH_ROOT = join(root, 'Oyakata', 'scratch')
const options = { cwd: root, env, stdio: 'ignore' }
const run = (file, args) => spawnSyncHidden(file, args, { ...options, timeout: 120000 }).status
for (const name of ['git', 'node', 'claude', 'codex']) assert.equal(run('where.exe', [name]), 1, 'Unexpected tool ' + name)
console.log('The app PATH has no Git, Node or agent CLIs')
async function until(test, reason) {
  for (let i = 0; i < 200; i++) {
    if (test()) return
    await wait(150)
  }
  throw Error(reason)
}

async function visit(check) {
  // The packaged app has no Node inspector. Connect to its renderer on loopback.
  const app = spawnHidden(exe, ['--remote-debugging-port=0', '--remote-debugging-address=127.0.0.1'], {
    ...options, stdio: ['ignore', 'ignore', 'pipe'],
  })
  let log = ''
  app.stderr.on('data', chunk => { log = (log + chunk).slice(-16384) })
  const port = () => log.match(/DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)/)?.[1]
  let browser, page
  try {
    await until(port, 'The installed app did not open')
    browser = await chromium.connectOverCDP('http://127.0.0.1:' + port())
    const context = browser.contexts()[0]
    // A first start can open a hidden page (previous.html) that closes again on its own. Wait for the window's own page.
    await until(() => (page = context.pages().find((one) => !/^$|^about:blank$|\/previous\.html$/.test(one.url()))), 'The window did not open')
    page.setDefaultTimeout(20000)
    await page.locator('.sidebar').waitFor()
    await check(page)
  } finally {
    try {
      await page?.evaluate(() => window.oyakata.menuAction('quit')).catch(() => {})
      await until(() => app.exitCode !== null, 'App did not quit')
    } finally {
      await browser?.close()
      if (app.exitCode === null) app.kill()
    }
  }
}

assert.equal(run(join(root, 'setup.exe'), ['/S']), 0, 'Silent installation failed')
try {
  assert(existsSync(exe) && existsSync(remove), 'Missing installed program or uninstaller')
  await visit(async page => {
    await page.locator('.new-page').getByRole('radio', { name: /^Codex/ }).waitFor()
    console.log('First launch opened New session with a clean profile')
  })

  // Hidden runs skip probes for default CLI names. Use an explicit command for the
  // probe, then open the same project with the stand-in in place of the CLI.
  const configure = (codex) => writeFileSync(state, JSON.stringify({
    version: 2, chosenPermissions: true,
    settings: { commands: { codex }, trustedFolders: [sample] },
    sessions: [{ id: 's_sample', vendor: 'shell', title: 'Example', cwd: sample, createdAt: 1 }],
    workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: null } }],
    activeWorkbenchId: 'wb_main',
  }))
  const openDraft = async page => {
    await page.getByRole('button', { name: 'New session', exact: true }).click()
    const form = page.locator('.new-page')
    await form.getByRole('radio', { name: /^Codex/ }).click()
    await form.locator('.pick-item[title]', { hasText: 'sample' }).click()
    return form
  }
  configure('codex.exe')
  await visit(async page => {
    const form = await openDraft(page)
    const note = form.locator('.agent-next')
    await note.getByText('Codex is not installed here.', { exact: false }).first().waitFor()
    const install = note.getByRole('button', { name: 'Install', exact: true })
    await install.waitFor()
    const guide = await note.getByRole('link', { name: 'Setup guide' }).getAttribute('href')
    assert.equal(guide, 'https://learn.chatgpt.com/docs/codex/cli')
    const start = form.getByRole('button', { name: /Start chat/ })
    await form.locator('textarea').fill('Say hello')
    assert(await start.isDisabled())
    console.log('Missing agent blocks start and offers Install and the official Codex setup guide')
    const chip = form.locator('.worktree-chip')
    await chip.waitFor()
    console.log('Worktree enabled:', await chip.isEnabled(), 'hint:', await chip.getAttribute('title'))
    await note.getByRole('button', { name: 'Check again' }).click()
    assert.equal(await form.locator('textarea').inputValue(), 'Say hello')
    // Inspect the prefilled line only. Never press Enter or run the vendor installer.
    await install.click()
    await page.getByRole('tab', { name: /Install Codex/ }).first().waitFor()
    const command = 'https://chatgpt.com/codex/install.ps1'
    await page.waitForFunction(url => [...document.querySelectorAll('.xterm-rows')].some(rows =>
      rows.innerText.replace(/\s/g, '').includes(url)), command, { polling: 200 })
    console.log('The terminal offers the official installation command')
  })
  configure('powershell.exe -NoProfile -NonInteractive -File "' + join(import.meta.dirname, 'windows-chat.ps1') + '"')
  await visit(async page => {
    const form = await openDraft(page)
    await form.locator('textarea').fill('Say hello')
    const start = form.getByRole('button', { name: /Start chat/ })
    await start.click()
    const replied = await page.getByText('Hello from the sample chat!', { exact: true }).first().waitFor({ timeout: 120000 }).then(() => true, () => false)
    console.log('Received the first answer without Git or Node on PATH:', replied)
    if (!replied) {
      console.log('Chat stopped:', await page.locator('.composer-stopped').isVisible())
      console.log('Transcript folder created:', existsSync(join(env.CODEX_HOME, 'sessions')))
      console.log('Chat pane text:', JSON.stringify((await page.locator('main, .workbench-area, body').first().innerText()).slice(0, 1500)))
      const probe = spawnSyncHidden('powershell.exe', ['-NoProfile', '-NonInteractive', '-File', join(import.meta.dirname, 'windows-chat.ps1'), '--version'], { ...options, stdio: 'pipe', encoding: 'utf8', timeout: 60000 })
      console.log('Stand-in run directly:', probe.status, JSON.stringify(String(probe.stdout)), JSON.stringify(String(probe.stderr)).slice(0, 400), probe.error?.message)
    }
    await page.locator('.pane-head').first().click({ position: { x: 5, y: 5 } })
    await page.keyboard.press('Control+Shift+D')
    const panel = page.locator('.right-side')
    await panel.getByRole('tab', { name: 'Changes' }).waitFor()
    await panel.locator('.changes-none, .changes-note, .changes-file-row').first().waitFor()
    // Let the first Git lookup finish before reporting the empty state.
    await wait(1000)
    console.log('Changes in a repository with an untracked file:', await panel.locator('.changes-none, .changes-note').allInnerTexts())
    assert(!/ENOENT|not recognized|spawn git/i.test(await panel.innerText()))
    assert(replied, 'Expected the answer from the stand-in')
  })
} finally {
  if (existsSync(remove)) {
    assert.equal(run(remove, ['/S']), 0, 'Uninstaller failed')
    await until(() => !existsSync(exe) && !existsSync(remove), 'Installed programs left behind')
    // The folder is the last thing the uninstaller removes; the report below shows what stays either way.
    for (let i = 0; i < 40 && existsSync(installed); i++) await wait(250)
    for (const [label, path] of Object.entries({
      application: installed, state, profile: data, testHost: join(data, 'host'),
      localHost: join(LOCALAPPDATA, 'Oyakata', 'host'), updateCache: join(LOCALAPPDATA, 'oyakata-updater'),
      project: join(sample, 'example.txt'),
    })) console.log('After uninstall:', label, existsSync(path) ? 'kept' : 'absent')
    assert.equal(readFileSync(join(sample, 'example.txt'), 'utf8').trim(), 'New file')
  }
}
