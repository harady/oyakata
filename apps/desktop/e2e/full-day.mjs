// Run only on a fresh GitHub-hosted Linux machine or Mac (.github/workflows/full-day.yml).
// An ordinary day with the released app, from its first start to the next morning on a newer version:
// two projects on two workbenches, the agents' real CLIs with a stand-in for their model services
// (standInModels.mjs), so with no sign-in. Each step is written down with a picture, and one that stops
// does not stop the next.
import assert from 'node:assert/strict'
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { chromium } from 'playwright-core'
import { spawnHidden, spawnSyncHidden } from '../src/shared/hiddenChild.ts'
import { standInModels } from './standInModels.mjs'

const { RUNNER_ENVIRONMENT, GITHUB_ACTIONS, CHECK_ROOT: root, APP_EXE: exe, UPDATE_TO: to, DISPLAY_KIND: display } = process.env
assert(GITHUB_ACTIONS === 'true' && RUNNER_ENVIRONMENT === 'github-hosted' && root && exe)
const mac = process.platform === 'darwin'
const home = homedir()
const shots = join(root, 'shots')
mkdirSync(shots, { recursive: true })
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(ci$|term$|shell$|oyakata_|git_|node_|github_|gh_|actions_|runner_|npm_|pnpm_|claude|codex|anthropic|openai|app_|check_root$|update_to$|display_kind$|path$)/i.test(name)))
const system = mac ? '/usr/bin:/bin:/usr/sbin:/sbin' : '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin'
Object.assign(env, { DO_NOT_TRACK: '1', OYAKATA_LANGUAGE: 'en', PATH: system, SHELL: mac ? '/bin/zsh' : '/bin/bash', DISABLE_AUTOUPDATER: '1', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' })
// A new user's home: none of the startup files the runner's image comes with.
for (const file of ['.zshrc', '.zprofile', '.zshenv', '.bashrc', '.bash_profile', '.profile', '.bash_login', '.gitconfig']) if (existsSync(join(home, file))) renameSync(join(home, file), join(home, `${file}.image`))
if (!mac) for (const file of ['.bashrc', '.profile']) copyFileSync(join('/etc/skel', file), join(home, file))
const log = (...all) => console.log(...all)
const problems = []
async function until(test, seconds = 30) {
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await wait(300)) {
    const found = await Promise.resolve().then(test).catch(() => null)
    if (found) return found
  }
  return null
}
const run = (file, args, more = {}) => { const r = spawnSyncHidden(file, args, { encoding: 'utf8', env, timeout: 60_000, ...more }); return ((r.stdout ?? '') + (r.stderr ?? '')).trim() + (r.status ? ` [${r.status}]` : '') }
const git = (cwd, ...args) => run('git', args, { cwd })

// Two projects of the person's, made before with a name of their own given each time (Git knows none here).
const projects = { shop: join(home, 'shop'), site: join(home, 'site') }
for (const [name, dir] of Object.entries(projects)) {
  mkdirSync(join(dir, 'src'), { recursive: true })
  writeFileSync(join(dir, 'README.md'), `# ${name}\n\nWhat it is.\n`)
  writeFileSync(join(dir, 'src', 'main.js'), 'export const price = 100\n')
  git(dir, 'init', '-q', '-b', 'main')
  git(dir, 'add', '.')
  log(name, git(dir, '-c', 'user.name=Sam', '-c', 'user.email=sam@example.com', 'commit', '-qm', 'First'), git(dir, 'log', '--oneline'))
}
const models = await standInModels()
const put = (file, text) => { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, typeof text === 'string' ? text : JSON.stringify(text)) }
put(join(home, '.claude', 'settings.json'), { env: { ANTHROPIC_BASE_URL: models.url, ANTHROPIC_AUTH_TOKEN: 'stand-in' } })
const claudeJson = join(home, '.claude.json')
put(claudeJson, { ...(existsSync(claudeJson) ? JSON.parse(readFileSync(claudeJson, 'utf8')) : {}), hasCompletedOnboarding: true, theme: 'dark' })
put(join(home, '.codex', 'auth.json'), { OPENAI_API_KEY: 'stand-in-key' })
put(join(home, '.codex', 'config.toml'), `model_provider = "standin"\n\n[model_providers.standin]\nname = "Stand-in"\nbase_url = "${models.url}/v1"\nwire_api = "responses"\nexperimental_bearer_token = "stand-in"\n`)
log('AGENTS:', run(env.SHELL, ['-lic', 'command -v claude codex; claude --version; codex --version']))

const data = join(home, mac ? 'Library/Application Support/Oyakata' : '.config/Oyakata')
/** The sessions by what they are, whatever the agents name them. */
const chats = {}
const state = () => JSON.parse(readFileSync(join(data, 'state.json'), 'utf8'))
let pictures = 0
let count = 0
async function visit(label, use, { leave = false } = {}) {
  log(`\n=== ${label}`)
  const port = 9300 + ++count
  const app = spawnHidden(exe, [`--remote-debugging-port=${port}`, '--remote-debugging-address=127.0.0.1', '--lang=en-US'], { env, cwd: home, stdio: ['ignore', 'pipe', 'pipe'] })
  let printed = ''
  for (const stream of [app.stdout, app.stderr]) stream.on('data', (text) => { printed += text })
  let browser, page
  const ended = () => app.exitCode !== null || app.signalCode !== null
  try {
    browser = await until(() => chromium.connectOverCDP(`http://127.0.0.1:${port}`), 60)
    assert(browser, 'The app did not open')
    page = await until(() => browser.contexts()[0].pages().find((one) => !/^$|^about:blank$|\/previous\.html$/.test(one.url())))
    page.setDefaultTimeout(12_000)
    // Questions the page asks the plain way: said, and answered yes.
    page.on('dialog', (d) => { log('  QUESTION:', d.message()); void d.accept().catch(() => {}) })
    await page.locator('.sidebar').waitFor({ timeout: 60_000 })
    const form = page.locator('.new-page:visible')
    const key = mac ? 'Meta' : 'Control'
    const t = {
      app, page, form, key, ended,
      shot: (what) => page.screenshot({ path: join(shots, `${String(++pictures).padStart(2, '0')}-${label}-${what.replace(/\W+/g, '-')}.png`), timeout: 20_000 }).catch((e) => log('no picture', e.message)),
      text: () => page.evaluate(() => document.body.innerText),
      async step(name, act) {
        const begun = Date.now()
        try {
          const said = await act()
          log(`PASS ${name} (${((Date.now() - begun) / 1000).toFixed(1)}s)${typeof said === 'string' ? `: ${said}` : ''}`)
          await t.shot(name)
          return true
        } catch (error) {
          problems.push(`${label}: ${name}`)
          log(`FAIL ${name}: ${String(error?.message ?? error).slice(0, 700)}`)
          await t.shot(`STOPPED ${name}`)
          log('  ON SCREEN:', (await t.text().catch(() => '')).replace(/\s*\n\s*/g, ' | ').slice(-1800))
          log('  SESSIONS:', state().sessions.map((s) => `${s.title} [${s.id}, ${s.vendor}${s.vendorSessionId ? ', it has a conversation' : ''}, made ${Math.round((Date.now() - s.createdAt) / 1000)} s ago]`).join(' ; '))
          log('  RUNNING:', run('/bin/ps', ['-axo', 'pid,ppid,etime,stat,args']).split('\n').filter((l) => /claude|codex|\bgit\b/i.test(l) && !/full-day/.test(l)).map((l) => l.trim().slice(0, 170)).join('\n    '))
          return false
        }
      },
      must: async (test, what, seconds = 30) => assert(await until(test, seconds), `Not seen: ${what}`),
      pane: (title) => page.locator('.pane:visible', { has: page.locator('.tab.on, .pane-title', { hasText: title }) }).first(),
      terminal: async () => (await page.locator('.xterm-rows:visible').allInnerTexts()).join('\n').replace(/\u00a0/g, ' ').trim(),
      async type(line) {
        await page.locator('.pane .xterm:visible').last().click()
        await page.keyboard.type(line)
        await page.keyboard.press('Enter')
      },
      async start(vendor, folder, words, { worktree = false } = {}) {
        if (!await form.count()) await page.locator('.sidebar').getByRole('button', { name: 'New session', exact: true }).first().click()
        await form.first().waitFor()
        await form.locator(`.agent[data-vendor="${vendor}"]`).click()
        if (folder) await form.locator('.pick-item[title]', { hasText: folder }).first().click()
        await wait(1500)
        if (worktree) {
          await form.locator('.worktree-chip').click()
          await page.locator('.options-menu[aria-label="Worktree"] .menu-item', { hasText: 'New worktree' }).first().click()
          if (await page.locator('.options-menu[aria-label="Worktree"]').isVisible()) await page.keyboard.press('Escape')
        } else if (folder && await form.locator('.worktree-chip.on').count()) {
          log('  the worktree chip says:', (await form.locator('.worktree-chip').innerText()).trim())
          await form.locator('.worktree-chip').click()
          log('  its menu:', (await page.locator('.options-menu[aria-label="Worktree"] .menu-item').allInnerTexts()).join(' ; ').replace(/\n/g, ' '))
          await page.locator('.options-menu[aria-label="Worktree"] .menu-item').first().click()
          if (await page.locator('.options-menu[aria-label="Worktree"]').isVisible()) await page.keyboard.press('Escape')
        }
        if (words) await form.locator('textarea').fill(words)
        await t.must(() => form.locator('button.start').first().isEnabled(), 'a start button that can be pressed')
        await form.locator('button.start').first().click()
        for (let i = 0; i < 2; i++) {
          const trust = page.locator('.folder-trust button.primary:visible').first()
          if (await until(() => trust.isVisible(), 5)) { log('  asked whether to trust the folder'); await trust.click() }
        }
      },
      async box() {
        const focused = page.locator('.pane.focused .composer textarea')
        return await until(() => focused.first().isVisible(), 5) ? focused.first() : page.locator('.pane .composer textarea:visible').first()
      },
      async say(words, how = 'Enter') {
        const box = await t.box()
        await box.fill(words)
        await box.press(how)
      },
      open: async (which) => { await page.locator(`.sidebar .session[data-session-id="${chats[which]}"]`).first().click(); await wait(1500) },
      heard: (words) => page.locator('.pane:visible').getByText(`Heard: ${words}`).first().isVisible(),
    }
    await wait(4000)
    await use(t)
  } catch (error) {
    problems.push(`${label}: the visit itself`)
    log('STOPPED:', String(error?.message ?? error).slice(0, 900))
    await page?.screenshot({ path: join(shots, `${label}-stopped.png`) }).catch(() => {})
  } finally {
    if (!leave) {
      await page?.evaluate(() => window.oyakata.menuAction('quit')).catch(() => {})
      if (!await until(ended, 25)) { problems.push(`${label}: did not quit`); log(`NOTE ${label}: it did not end by itself in 25 seconds`); app.kill('SIGKILL') }
    }
    await browser?.close().catch(() => {})
    await wait(2000)
    log('PRINTED:', printed.split('\n').filter((l) => l.trim() && !/dbus|DevTools/.test(l)).join('\n').slice(-1500))
  }
}

await visit('morning', async (t) => {
  const { page, form } = t
  await t.shot('first-screen')
  await t.step('a terminal with no project', async () => {
    if (!await form.count()) await page.getByRole('button', { name: 'New session', exact: true }).first().click()
    await form.locator('.agent[data-vendor="shell"]').click()
    await form.locator('.pick-item.more[role=radio]').first().click()
    await form.locator('button.start').click()
    await t.must(async () => /[$%>#]\s*$/.test(await t.terminal()), 'a prompt')
  })
  chats.shell = state().sessions.find((s) => s.vendor === 'shell')?.id
  const give = (name) => t.step(`${name} opened from the terminal`, async () => {
    await t.open('shell')
    await t.type(`cd ~/${name} && oyakata open .`)
    await t.must(async () => (await form.locator('.pick-item[title]').allInnerTexts()).some((one) => one.includes(name)), `${name} on the New session page`)
  })
  await give('shop')
  await t.step('a Claude Code chat in the first project', async () => {
    await t.start('claude', 'shop', 'Paint the boat blue')
    await t.must(() => t.heard('Paint the boat blue'), 'the answer', 90)
    chats.claude = state().sessions.findLast((s) => s.vendor === 'claude').id
  })
  await give('site')
  await t.step('split right, and a Codex chat in the second project beside it', async () => {
    await page.locator('.pane:visible .tab.on, .pane:visible .pane-title').first().click({ button: 'right' })
    log('  tab menu:', (await page.locator('.tab-menu .mi-label').allInnerTexts()).join(' ; '))
    await page.keyboard.press('Escape')
    // A fresh app shows two panes at first: one is there to its right already.
    if (await page.locator('.pane:visible').count() < 2) {
      await page.locator('.pane:visible').first().getByRole('button', { name: 'Pane options' }).click()
      await page.getByText('Split right', { exact: true }).click()
    }
    await t.must(async () => await page.locator('.pane:visible').count() === 2, 'two panes')
    await t.start('codex', 'site', 'Paint the mast red')
    await t.must(() => t.heard('Paint the mast red'), 'the answer', 90)
    const right = page.locator('.pane:visible').nth(1)
    const at = await right.boundingBox()
    await page.locator('.pane:visible').first().locator('.tab.on').dragTo(right, { targetPosition: { x: at.width / 2, y: at.height / 2 } })
    await t.must(() => right.getByText('Heard: Paint the mast red').first().isVisible(), 'the chat in the pane on the right', 10)
    await t.must(() => page.locator('.pane:visible').first().getByText('Heard: Paint the boat blue').first().isVisible(), 'the other chat still on the left', 10).catch(async (e) => { log('  left pane shows:', (await page.locator('.pane:visible').first().innerText()).replace(/\s*\n\s*/g, ' | ').slice(0, 200)); await t.open('claude') })
    chats.codex = state().sessions.findLast((s) => s.vendor === 'codex').id
  })
  await t.step('a second workbench with a terminal and an agent in a worktree', async () => {
    await page.getByRole('button', { name: 'New workbench', exact: true }).click()
    await wait(800)
    await page.keyboard.press('Enter')
    await wait(800)
    await t.start('shell', 'site', '')
    await t.must(async () => /[$%>#]\s*$/.test(await t.terminal()), 'a prompt')
    await t.start('claude', 'shop', 'Sand the deck', { worktree: true })
    await t.must(() => state().sessions.some((s) => s.worktree), 'a session with a worktree in the saved state')
    const tree = state().sessions.find((s) => s.worktree)
    chats.tree = tree.id
    await t.must(() => t.heard('Sand the deck'), 'the answer', 120)
    return `${tree.worktree.path.replace(home, '~')}; workbenches: ${state().workbenches.map((w) => w.name).join(', ')}`
  })
  log('SIDEBAR:', (await page.locator('.sidebar').innerText()).replace(/\s*\n\s*/g, ' | '))
})

await visit('work', async (t) => {
  const { page } = t
  await t.step('opened again: the chats and what was said are there', async () => {
    await t.open('claude')
    await t.must(() => t.heard('Paint the boat blue'), 'what was said before')
  })
  for (const [vendor, title] of [['Claude Code', 'claude'], ['Codex', 'codex']]) {
    // Both are asked the same things: only what this one asked its model counts.
    const asked = () => models.requests.filter((r) => r.agent === title)
    await t.step(`${vendor}: a command it asks to run is allowed`, async () => {
      await t.open(title)
      const file = join(home, `outside-${vendor.split(' ')[0]}.txt`)
      await t.say(`ask: echo made > ${file}`)
      const card = page.locator('.pane:visible .approval').first()
      const shown = await until(() => card.isVisible(), 60)
      if (shown) {
        log('  asks:', (await card.innerText()).replace(/\s*\n\s*/g, ' | ').slice(0, 500))
        await t.shot(`${vendor} asks`)
        await card.getByRole('button', { name: /^Yes|^Allow/ }).first().click()
      }
      await t.must(async () => (await page.locator('.pane:visible .chat-list').allInnerTexts()).join('\n').includes('Tool said:'), 'what the command said', 60)
      assert(shown, 'The command ran without being asked about')
      await t.must(() => existsSync(file), 'the file the command makes')
    })
    await t.step(`${vendor}: spoken to while it works`, async () => {
      await t.say('slow: count to twenty')
      await t.must(async () => (await page.locator('.pane:visible .chat-list').allInnerTexts()).join('\n').includes('part 2'), 'the answer as it comes', 60)
      await t.shot(`${vendor} a long answer begins`)
      await t.say('And paint the oars green')
      await wait(1500)
      await t.shot(`${vendor} while it works`)
      await t.must(() => asked().some((r) => JSON.stringify(r.body?.messages ?? r.body?.input ?? '').includes('And paint the oars green')), 'the words at the model', 90)
      await t.must(async () => !await page.locator('.pane:visible .composer .stop').count(), 'the end of the turn', 90)
    })
    await t.step(`${vendor}: a picture from the clipboard`, async () => {
      const picture = join(root, 'picture.png')
      writeFileSync(picture, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFUlEQVR42mP8z8BQz0AEYBxVSF+FABJADveWkH6oAAAAAElFTkSuQmCC', 'base64'))
      if (mac) log('  copied:', run('/usr/bin/osascript', ['-e', `set the clipboard to (read (POSIX file "${picture}") as «class PNGf»)`]))
      else spawnHidden('/bin/sh', ['-c', display === 'wayland' ? `wl-copy -t image/png < ${picture}` : `xclip -selection clipboard -t image/png -i ${picture}`], { env, stdio: 'ignore' })
      await wait(1500)
      const box = await t.box()
      await box.click()
      await page.keyboard.press(`${t.key}+V`)
      await t.must(() => page.locator('.composer-attachments li').first().isVisible(), 'the picture in the box', 10)
      await t.say('What is in the picture?')
      await t.must(() => asked().some((r) => r.texts?.includes('What is in the picture?')), 'the words at the model', 60)
      await wait(1500)
      const had = asked().filter((r) => r.texts?.includes('What is in the picture?')).some((r) => /"(image|input_image)"/.test(JSON.stringify(r.body)))
      assert(had, 'The model got no picture')
    })
  }
  await t.step('Claude Code: a question is answered', async () => {
    await t.open('claude')
    await t.say('question: Which color?')
    const card = page.locator('.pane:visible .question-card')
    await card.waitFor({ timeout: 60_000 })
    await t.shot('question')
    await card.getByRole('button', { name: /Red/ }).click()
    await t.must(async () => (await page.locator('.pane:visible .chat-list').allInnerTexts()).join('\n').includes('Tool said:'), 'its answer', 60)
    await t.must(() => models.requests.some((r) => /Red/.test(r.result ?? '')), 'the choice at the model')
  })
})

await visit('git', async (t) => {
  const { page } = t
  const side = page.locator('.right-side')
  const tree = () => state().sessions.find((s) => s.worktree)?.worktree
  await t.step('the changes of the worktree are looked at', async () => {
    await t.open('tree')
    await wait(1500)
    await t.say('run: echo "export const deck = 1" > src/deck.js && echo done')
    const card = page.locator('.pane:visible .approval').first()
    if (await until(() => card.isVisible(), 30)) await card.getByRole('button', { name: /^Yes|^Allow/ }).first().click()
    await t.must(() => existsSync(join(tree().path, 'src', 'deck.js')), 'the file of the agent', 60)
    if (!await side.isVisible()) await page.locator('.side-toggle').first().click()
    await side.getByRole('tab', { name: 'Changes' }).click()
    await side.locator('.changes-file-row', { hasText: 'deck.js' }).first().click()
    await t.must(async () => (await side.innerText()).includes('export const deck = 1'), 'the added line')
  })
  const commit = async (words) => {
    await side.getByRole('button', { name: 'Commit…', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: /^Commit/ })
    await dialog.getByRole('textbox', { name: 'Commit message' }).fill(words)
    await dialog.getByRole('button', { name: 'Commit', exact: true }).click()
    return dialog
  }
  await t.step('staged and committed, where Git does not know who the person is', async () => {
    await side.getByRole('combobox', { name: 'Show uncommitted changes' }).selectOption('unstaged')
    await side.getByRole('button', { name: /^Stage .*deck\.js$/ }).first().click()
    await wait(1500)
    const dialog = await commit('Add the deck')
    const done = await until(() => side.getByText('Commit created.', { exact: true }).isVisible(), 10)
    if (!done) {
      const said = (await dialog.getByRole('alert').allInnerTexts()).join(' / ').replace(/\s*\n\s*/g, ' | ')
      await t.shot('commit with no name')
      log('  it says:', said)
      git(home, 'config', '--global', 'user.name', 'Sam')
      git(home, 'config', '--global', 'user.email', 'sam@example.com')
      await dialog.getByRole('button', { name: 'Commit', exact: true }).click()
      await t.must(() => side.getByText('Commit created.', { exact: true }).isVisible(), 'Commit created')
    }
    assert(git(tree().path, 'log', '--oneline', '-1').includes('Add the deck'))
    return done ? 'it went through at once' : 'after giving Git a name'
  })
  await t.step('merged back into the project folder from a terminal', async () => {
    await t.open('claude')
    await t.start('shell', 'shop', '')
    await t.must(async () => /[$%>#]\s*$/.test(await t.terminal()), 'a prompt')
    await t.type(`git merge ${tree().branch} && echo merged''-now`)
    await t.must(async () => (await t.terminal()).includes('merged-now'), 'the merge')
    assert(existsSync(join(projects.shop, 'src', 'deck.js')))
  })
  await t.step('a file opened, changed and saved', async () => {
    await t.open('claude')
    await wait(800)
    if (!await side.isVisible()) await page.locator('.side-toggle').first().click()
    await side.getByRole('tab', { name: 'Files' }).click()
    await side.locator('.file-row[data-path="src"]').click()
    await side.locator('.file-row[data-path="src/main.js"]').dblclick()
    await page.locator('.file-editor .view-lines').first().click()
    await page.keyboard.press(mac ? 'Meta+ArrowDown' : 'Control+End')
    await page.keyboard.type('// typed here')
    await t.must(() => readFileSync(join(projects.shop, 'src', 'main.js'), 'utf8').includes('// typed here'), 'the words in the file', 10)
  })
  await t.step('the built-in browser opens a page of this computer', async () => {
    await page.keyboard.press(`${t.key}+Shift+B`)
    let address = page.getByRole('combobox', { name: 'Address' }).first()
    if (!await until(() => address.isVisible(), 5)) {
      await page.locator('.pane:visible .tab-new').first().click({ button: 'right' })
      await page.getByText('New browser tab', { exact: true }).click()
      address = page.getByRole('combobox', { name: 'Address' }).first()
    }
    await address.fill(`${models.url}/page`)
    await address.press('Enter')
    await t.must(async () => await page.locator('.tab.web-tab', { hasText: 'A page of this computer' }).count(), 'the name of the page on its tab', 20)
  })
  await t.step('the worktree\'s session is removed, and its folder with it', async () => {
    const path = tree().path
    const row = page.locator('.sidebar li', { has: page.locator(`.session[data-session-id="${chats.tree}"]`) }).last()
    await row.hover()
    await row.locator('.s-remove').click()
    await t.must(() => !existsSync(path), 'the folder gone', 25)
  })
})

const names = () => state().workbenches.map((w) => `${w.name}:${JSON.stringify(w.layout).match(/"sessionId":"[^"]+"/g)?.length ?? 0}`).join(', ')
const was = names()
log('BEFORE THE NIGHT:', was, '|', state().sessions.map((s) => s.title).join(' ; '))
if (to) {
  // The newest is a preview for now: the person asked for those in the settings.
  const saved = state()
  saved.settings = { ...saved.settings, updateChannel: 'latest' }
  writeFileSync(join(data, 'state.json'), JSON.stringify(saved))
  await visit('update', async (t) => {
    const { page } = t
    await t.step(`it updates itself to ${to}`, async () => {
      await t.open('claude')
      await page.evaluate(() => window.oyakata.checkForUpdates())
      let status
      await t.must(async () => (status = await page.evaluate(() => window.oyakata.updateStatus())).kind === 'ready', 'an update ready', 240).catch((e) => { throw Error(`${e.message}: ${JSON.stringify(status)}`) })
      await t.shot('update ready')
      await page.getByRole('button', { name: new RegExp(`Update ${to.replaceAll('.', '\\.')} ready`) }).click()
      await t.must(() => t.ended(), 'the end of the older app', 180)
    })
    await wait(25_000)
    const left = run('/bin/ps', ['-axo', 'pid,args']).split('\n').filter((l) => l.includes(exe) && !/--type=|full-day|\.c?js/.test(l))
    log('STARTED AGAIN BY ITSELF:', left.length > 0, left.join(' | ').slice(0, 300))
    if (!left.length) problems.push('update: it did not start again by itself')
    if (mac) spawnSyncHidden('/usr/sbin/screencapture', ['-x', join(shots, 'after-update-desktop.png')], { timeout: 20_000 })
    for (const line of left) run('/bin/kill', ['-TERM', line.trim().split(/\s+/)[0]])
    await wait(8000)
  }, { leave: true })
}
await visit('next-day', async (t) => {
  const { page } = t
  await t.step('the same benches and sessions, and a chat goes on', async () => {
    assert.equal(names(), was)
    if (to) assert((await page.locator('body').innerText()).includes(to), `Not on ${to}`)
    for (const [which, title, more] of [['claude', 'Paint the boat blue', 'Now the rudder'], ['codex', 'Paint the mast red', 'Now the flag']]) {
      await t.open(which)
      // What was said first can be above what is shown.
      await t.must(async () => { await page.locator('.pane:visible .chat-list').last().hover().catch(() => {}); await page.mouse.wheel(0, -6000); return t.heard(title) }, `what was said in ${title}`)
      await wait(1000)
      await t.say(more)
      await t.must(() => t.heard(more), `the answer to ${more}`, 90)
      const sent = models.requests.findLast((r) => r.asked === more)
      assert(JSON.stringify(sent.body).includes(title), 'The model was not given what was said before')
      await t.shot(more)
    }
  })
  await t.step('a terminal answers', async () => {
    await t.start('shell', 'site', '')
    await t.must(async () => /[$%>#]\s*$/.test(await t.terminal()), 'a prompt')
    await t.type("echo still''-here")
    await t.must(async () => (await t.terminal()).includes('still-here'), 'the answer')
  })
})
// The app opened again after an update too, which macOS starts without this check's environment.
if (existsSync(join(data, 'telemetry-counts.json'))) problems.push('the app collected usage counts')
models.close()
log(`\nSUMMARY | ${process.platform} ${display ?? ''} | ${problems.length ? `STOPPED AT: ${problems.join(' ; ')}` : 'ALL THROUGH'}`)
process.exit(problems.length ? 1 : 0)
