// Run only on a fresh GitHub-hosted Linux machine (.github/workflows/full-day.yml, "typing").
// Japanese typed into the released app on X11 through the input method a person has (IBus or Fcitx 5,
// each with Mozc): in a terminal, in a chat's box and in the box of a new session. The keys come from
// the X server (xdotool), not from the page, so the input method takes them as from a keyboard.
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { chromium } from 'playwright-core'
import { spawnHidden, spawnSyncHidden } from '../src/shared/hiddenChild.ts'

const { RUNNER_ENVIRONMENT, GITHUB_ACTIONS, CHECK_ROOT: root, APP_EXE: exe, INPUT_METHOD: method } = process.env
assert(GITHUB_ACTIONS === 'true' && RUNNER_ENVIRONMENT === 'github-hosted' && root && exe && ['ibus', 'fcitx5'].includes(method))
const shots = join(root, 'shots'), data = join(homedir(), '.config', 'Oyakata'), work = join(homedir(), 'sample')
for (const dir of [shots, data, work]) mkdirSync(dir, { recursive: true })
// An agent that never answers: only what is typed is looked at.
const agent = join(homedir(), 'silent-claude')
writeFileSync(agent, '#!/bin/sh\n[ "$1" = --version ] && echo "2.1.333 (Claude Code)" && exit 0\nexec sleep 1000\n', { mode: 0o755 })
const bench = (id, name, sessionId) => ({ id, name, layout: { kind: 'pane', id: `p_${id}`, sessionId } })
writeFileSync(join(data, 'state.json'), JSON.stringify({
  version: 2,
  chosenPermissions: true,
  settings: { trustedFolders: [work], commands: { claude: agent } },
  sessions: [
    { id: 's_shell', vendor: 'shell', title: 'Shell here', cwd: work, createdAt: 1 },
    { id: 's_chat', vendor: 'claude', title: 'A chat', cwd: work, createdAt: 2, view: 'chat', chatOnly: true },
  ],
  workbenches: [bench('wb_main', 'Main', 's_shell'), bench('wb_chat', 'Chat', 's_chat')],
  activeWorkbenchId: 'wb_main',
}))

const run = (file, ...args) => { const r = spawnSyncHidden(file, args, { encoding: 'utf8', timeout: 20_000 }); return ((r.stdout ?? '') + (r.stderr ?? '')).trim() }
const key = async (name) => { run('xdotool', 'key', '--clearmodifiers', name); await wait(300) }
const type = async (text) => { run('xdotool', 'type', '--delay', '60', text); await wait(300) }
const shot = (name) => run('import', '-window', 'root', join(shots, `${name}.png`))
async function until(test, seconds = 15) {
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await wait(250)) {
    const found = await Promise.resolve().then(test).catch(() => null)
    if (found) return found
  }
  return null
}
const turn = async (on) => {
  if (method === 'fcitx5') run('fcitx5-remote', on ? '-o' : '-c')
  else run('ibus', 'engine', on ? 'mozc-jp' : 'xkb:us::eng')
  await wait(800)
}
let failed = 0
const check = (name, ok, detail = '') => { if (!ok) failed++; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`) }
// What Mozc makes of "nihongo": which one stands first depends on its version.
const WORD = /日本語|にほんご|ニホンゴ|２本後|二本後/

const app = spawnHidden(exe, ['--remote-debugging-port=9333', '--remote-debugging-address=127.0.0.1'], { env: { ...process.env, DO_NOT_TRACK: '1', OYAKATA_LANGUAGE: 'ja' }, stdio: ['ignore', 'pipe', 'pipe'] })
let printed = '', browser
for (const stream of [app.stdout, app.stderr]) stream.on('data', (text) => { printed += text })
try {
  browser = await until(() => chromium.connectOverCDP('http://127.0.0.1:9333'), 60)
  const page = await until(() => browser.contexts()[0].pages().find((p) => !/^$|^about:blank$|\/previous\.html$/.test(p.url())), 30)
  await page.locator('.sidebar').waitFor({ timeout: 30_000 })
  await wait(3000)
  const win = run('xdotool', 'search', '--onlyvisible', '--class', 'oyakata').split('\n').at(-1)
  run('xdotool', 'windowmove', win, '0', '0')
  run('xdotool', 'windowsize', win, '1400', '860')
  run('xdotool', 'windowactivate', '--sync', win)
  await wait(1500)
  const [, x, y] = /Absolute upper-left X:\s+(-?\d+)[^]*?Absolute upper-left Y:\s+(-?\d+)/.exec(run('xwininfo', '-id', win)) ?? [0, 0, 0]
  const press = async (at) => {
    const b = await at.boundingBox()
    run('xdotool', 'mousemove', String(Math.round(b.x + b.width / 2 + Number(x))), String(Math.round(b.y + b.height / 2 + Number(y))), 'click', '1')
    await wait(700)
  }
  /** Types one word through the input method: its letters, the conversion, the list of candidates, Enter to take it. */
  const compose = async (where, value) => {
    await turn(true)
    await type('nihongo')
    // Mozc under IBus can begin in direct input: its own key turns it on, as a person would. The letters
    // can take a moment to show then.
    if (await until(async () => (await value()).includes('nihongo'), 4)) {
      for (let i = 0; i < 7; i++) await key('BackSpace')
      await key('Zenkaku_Hankaku')
      await type('nihongo')
      await wait(700)
    }
    shot(`${where}-1-typed`)
    await key('space')
    await wait(1000)
    await key('space')
    await wait(1000)
    shot(`${where}-2-candidates`)
    await key('Escape')
    await key('space')
    await wait(500)
    await key('Return')
    await wait(800)
    shot(`${where}-3-taken`)
    const got = await value()
    check(`${where}: the word is taken, once`, (got.match(new RegExp(WORD, 'g')) ?? []).length === 1, JSON.stringify(got.slice(-120)))
    await turn(false)
  }

  const text = async () => (await page.locator('.pane .xterm-rows').first().innerText()).replace(/\u00a0/g, ' ').trim()
  await press(page.locator('.pane .xterm').first())
  await type('echo typed-here')
  await key('Return')
  check('the terminal takes keys', await until(async () => /^typed-here/m.test(await text())))
  await type('echo ')
  await compose('terminal', text)
  await key('Return')
  check('and passes the word to the shell', await until(async () => new RegExp(`^(${WORD.source})`, 'm').test(await text())))

  await press(page.locator('.sidebar').getByText('Chat', { exact: true }).first())
  const chat = page.locator('.composer textarea').first()
  await chat.waitFor({ timeout: 20_000 })
  await press(chat)
  await compose('chat', () => chat.inputValue())
  check('the Enter that takes the word sends nothing', WORD.test(await chat.inputValue()) && !(await page.locator('.chat-user').count()))

  await press(page.locator('.side-new').first())
  const first = page.locator('.new-page textarea').first()
  await first.waitFor({ timeout: 20_000 })
  await press(first)
  await compose('new-session', () => first.inputValue())
  check('nor starts a session', await page.locator('.new-page').isVisible())
  await key('ctrl+a')
  await key('ctrl+c')
  check('the word copied reaches the clipboard', await until(() => WORD.test(run('timeout', '5', 'xclip', '-selection', 'clipboard', '-o')), 5))
} catch (error) {
  check('it goes through to the end', false, String(error?.message).slice(0, 600))
  shot('stopped')
  console.log(printed.slice(-1500))
} finally {
  await browser?.close().catch(() => {})
  app.kill()
}
console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
