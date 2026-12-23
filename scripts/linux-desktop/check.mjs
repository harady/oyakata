// The installed app on a real desktop, driven by the desktop's own keys and pointer.
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { setTimeout as wait } from 'node:timers/promises'
import { createRequire } from 'node:module'
import { spawnHidden, spawnSyncHidden } from '../../apps/desktop/src/shared/hiddenChild.ts'
const { chromium } = createRequire(join(process.cwd(), 'package.json'))('playwright-core')
const out = process.env.OUT, kde = process.env.DESKTOP === 'kde'
const FILL = kde ? 'super+pgup' : 'super+up', SWITCH = kde ? 'ctrl+space' : 'super+space'
const data = join(homedir(), '.config', 'Oyakata'), work = join(homedir(), 'sample')
mkdirSync(data, { recursive: true }); mkdirSync(work, { recursive: true })
writeFileSync(join(data, 'state.json'), JSON.stringify({
  version: 2, chosenPermissions: true, settings: { trustedFolders: [work], commands: { claude: join(homedir(), 'silent-claude') } },
  sessions: [{ id: 's_shell', vendor: 'shell', title: 'Shell here', cwd: work, createdAt: 1 }, { id: 's_chat', vendor: 'claude', title: 'A chat', cwd: work, createdAt: 2, view: 'chat', chatOnly: true }],
  workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: 's_shell' } }, { id: 'wb_chat', name: 'Chat', layout: { kind: 'pane', id: 'p_2', sessionId: 's_chat' } }], activeWorkbenchId: 'wb_main',
}))
writeFileSync(join(homedir(), 'silent-claude'), '#!/bin/sh\n[ "$1" = --version ] && echo "2.1.333 (Claude Code)" && exit 0\nexec sleep 1000\n', { mode: 0o755 })
const input = spawnHidden('python3', [join(import.meta.dirname, kde ? 'input-kde.py' : 'input.py')], { stdio: ['pipe', 'pipe', 'pipe'] })
input.stderr.on('data', (d) => console.log('input said:', String(d)))
const said = createInterface({ input: input.stdout })[Symbol.asyncIterator]()
const hand = async (line) => { input.stdin.write(line + '\n'); const { value } = await said.next(); if (value !== 'done') console.log('input:', line, value); await wait(250) }
const shot = (name) => { const r = kde ? spawnSyncHidden('timeout', ['8', 'python3', join(import.meta.dirname, 'shot-kde.py'), join(out, name + '.png')], { encoding: 'utf8' }) : spawnSyncHidden('gdbus', ['call', '--session', '-d', 'org.gnome.Shell.Screenshot', '-o', '/org/gnome/Shell/Screenshot', '-m', 'org.gnome.Shell.Screenshot.Screenshot', 'true', 'false', join(out, name + '.png')], { encoding: 'utf8' }); if (r.status) console.log('picture:', r.stderr.trim().split('\n').at(-1)) }
const windows = () => { if (kde) console.log('windows:', spawnSyncHidden('timeout', ['5', 'gdbus', 'call', '--session', '-d', 'org.kde.KWin', '-o', '/WindowsRunner', '-m', 'org.kde.krunner1.Match', ''], { encoding: 'utf8' }).stdout.slice(0, 1500)) }
const until = async (test, seconds = 15) => { for (const end = Date.now() + seconds * 1000; Date.now() < end; await wait(250)) if (await test()) return true; return false }
let bad = 0
const check = (name, ok, detail = '') => { if (!ok) bad++; console.log(ok ? 'PASS' : 'FAIL', name, detail) }

const start = async () => {
  const app = spawnHidden('/opt/Oyakata/oyakata', ['--remote-debugging-port=0'], { env: { ...process.env, DO_NOT_TRACK: '1', OYAKATA_LANGUAGE: 'ja' }, stdio: ['ignore', 'pipe', 'pipe'] })
  let log = ''
  for (const s of [app.stdout, app.stderr]) s.on('data', (d) => { log += d })
  const port = () => log.match(/DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)/)?.[1]
  if (!await until(port, 60)) throw Error('did not open: ' + log.slice(-2000))
  const browser = await chromium.connectOverCDP('http://127.0.0.1:' + port())
  let page
  await until(() => (page = browser.contexts()[0].pages().find((p) => !/^$|^about:blank$|\/previous\.html$/.test(p.url()))), 30)
  await page.locator('.sidebar').waitFor({ timeout: 30000 })
  return { app, page, browser, log: () => log }
}
const one = await start()
const { page } = one
try {
  await wait(3000); shot('1-started')
  check('the window is a Wayland one', !process.env.DISPLAY && await page.evaluate(() => innerWidth > 300), await page.evaluate(() => `${innerWidth}x${innerHeight} scale ${devicePixelRatio}`))
  // Where the page is on the screen is not told on Wayland: the window is made as large as the screen first, which gives it.
  const before = await page.evaluate(() => innerWidth)
  await hand('key ' + FILL); await wait(1000)
  const large = await page.evaluate(() => [innerWidth, innerHeight])
  check(FILL + ' fills the screen', large[0] === 1920, `${before} to ${large}`)
  shot('2-maximized')
  // GNOME's bar is over the window, KDE's under it.
  const top = kde ? 0 : 1080 - large[1]
  const press = async (locator) => { const b = await locator.boundingBox(); await hand(`move ${Math.round(b.x + b.width / 2)} ${Math.round(b.y + b.height / 2 + top)}`); await hand('click'); await wait(400) }
  const rows = page.locator('.pane .xterm-rows').first(), text = () => rows.innerText()
  const focus = () => page.evaluate(() => `${document.hasFocus()} ${document.activeElement?.className || document.activeElement?.tagName} seen ${window.seen}`)
  await page.evaluate(() => { window.seen = ''; for (const t of ['pointerdown', 'mousedown', 'mouseup', 'keydown', 'focus', 'blur']) window.addEventListener(t, (e) => { window.seen += t + (e.key ?? '') + ' ' }, true) })
  console.log('focus before the click:', await focus())
  // A pointer that has just come to be: moved about first, as a mouse in use has been.
  await hand('move 700 500'); await wait(500); await hand('move 720 520'); await wait(500)
  await press(page.locator('.pane .xterm').first())
  if (!(await focus()).includes('pointerdown')) { console.log('the first click was not seen; once more'); await press(page.locator('.pane .xterm').first()) }
  console.log('focus after the click:', await focus())
  await hand("type echo typed''-here"); await hand('key enter')
  console.log('focus after typing:', await focus())
  check('the terminal takes keys from the desktop', await until(async () => (await text()).includes('typed-here')), JSON.stringify((await text()).slice(-200)))
  // Where the candidates of the input method show: after one press of the conversion key, after two, and later.
  const compose = async (where, value) => {
    await hand('key ' + SWITCH); await wait(1500)
    await hand('type nihongo'); await wait(800)
    await hand('key space'); await wait(1500); shot(where + '-space1')
    await hand('key space'); await wait(700); shot(where + '-space2')
    await wait(2000); shot(where + '-space2-later')
    await hand('key space'); await wait(700); shot(where + '-space3')
    await hand('key enter'); await wait(600)
    console.log(where, 'took', JSON.stringify((await value()).slice(-60)))
    check(where + ': the word is taken', /日本|にほんご|ニホンゴ/.test(await value()))
    await hand('key ' + SWITCH); await wait(800)
  }
  await compose('terminal-top', text); await hand('key ctrl+c')
  await hand('type seq 80'); await hand('key enter'); await wait(800)
  await compose('terminal-bottom', text); await hand('key ctrl+c')
  await press(page.locator('.sidebar').getByText('Chat', { exact: true }).first())
  const chat = page.locator('.composer textarea').first(); await chat.waitFor({ timeout: 20000 }); await press(chat)
  console.log('chat box at', JSON.stringify(await chat.boundingBox()))
  for (const turn of [1, 2]) { await compose('chat-' + turn, () => chat.inputValue()); await hand('key ctrl+a'); await hand('key back') }
  await press(page.locator('.side-new').first())
  const first = page.locator('.new-page textarea').first(); await first.waitFor({ timeout: 20000 }); await press(first)
  console.log('new box at', JSON.stringify(await first.boundingBox()))
  for (const turn of [1, 2]) { await compose('new-' + turn, () => first.inputValue()); await hand('key ctrl+a'); await hand('key back') }
  throw Error('the end of this trial')
  await hand('key ' + SWITCH); await wait(1500)
  await hand('type nihongo'); await wait(600); shot('3-terminal-composing')
  await hand('key space'); await wait(600); await hand('key space'); await wait(600); shot('4-terminal-candidates')
  await hand('key enter'); await wait(600)
  check('Japanese goes into the terminal', /日本|にほんご|ニホンゴ/.test(await text()), JSON.stringify((await text()).slice(-200)))
  await hand('key ' + SWITCH); await wait(800); await hand('key ctrl+c')
  await press(page.locator('.side-new').first())
  const box = page.locator('.new-page textarea').first(), value = () => box.inputValue()
  await box.waitFor({ timeout: 20000 }); await press(box)
  await hand('key ' + SWITCH); await wait(1200)
  await hand('type nihongo'); await wait(600); await hand('key space'); await wait(600); shot('5-box-candidates')
  await hand('key enter'); await wait(500)
  check('Japanese goes into a message box, and Enter that takes a word does not send it', /日本語|ニホンゴ|にほんご/.test(await value()), JSON.stringify(await value()))
  await hand('key ' + SWITCH); await wait(800)
  await hand('key ctrl+a'); await hand('key ctrl+c'); await wait(500)
  const pasted = spawnSyncHidden('timeout', ['5', 'wl-paste', '-n'], { encoding: 'utf8' }).stdout
  check('what is copied is on the desktop\'s clipboard', /日本語|ニホンゴ|にほんご/.test(pasted), JSON.stringify(pasted))
  spawnHidden('wl-copy', ['--foreground', 'from another program 貼り付け'], { stdio: 'ignore' })
  await wait(500); await press(box); await hand('key ctrl+a'); await hand('key ctrl+v'); await wait(600)
  check('text copied in another program is pasted', (await value()) === 'from another program 貼り付け', JSON.stringify(await value()))
  shot('6-pasted')
  await page.evaluate(() => void window.open('https://example.com/from-oyakata'))
  check('a link opens in the person\'s browser', await until(() => existsSync(join(out, 'opened.txt')) && readFileSync(join(out, 'opened.txt'), 'utf8').includes('example.com/from-oyakata'), 10))
  windows()
  await hand('key super+left'); await wait(1000)
  let half = await page.evaluate(() => innerWidth)
  if (kde && half !== 960) {
    // Told apart: the key not reaching KWin, or the window not taking the half.
    console.log('after the key:', half, spawnSyncHidden('gdbus', ['call', '--session', '-d', 'org.kde.kglobalaccel', '-o', '/component/kwin', '-m', 'org.kde.kglobalaccel.Component.invokeShortcut', 'Window Quick Tile Left'], { encoding: 'utf8' }).stderr)
    await wait(1000); half = await page.evaluate(() => innerWidth); console.log('after KWin was asked by name:', half)
  }
  check('Meta+Left gives half the screen', half === 960, String(half)); shot('7-half')
  check('nothing sticks out of the narrow window', await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await hand('key ' + (kde ? 'super+pgup' : 'super+down')); await wait(1000)
  console.log('size after Super+Down:', await page.evaluate(() => `${innerWidth}x${innerHeight}`)); shot('8-restored')
  // The last window closed: a notification says that the sessions go on.
  windows(); console.log('focus before closing:', await focus())
  await hand('key alt+f4')
  check('the app ends with its last window', await until(() => one.app.exitCode !== null, 20))
  await wait(700); shot('9-closed-notification')
  console.log('said once, by its own note:', existsSync(join(data, 'told-of-closing')))
  // The notification of the trial itself has its turn first.
  for (const n of [2, 3, 4]) { await wait(1800); shot(`9-closed-notification-${n}`) }
  const notes = readFileSync(join(out, 'notifications.txt'), 'utf8')
  check('the desktop is asked for the notification', /セッションは動き続けます|sessions keep running/.test(notes), notes.split('\n').filter((l) => /member=Notify|From the trial|セッション/.test(l)).join(' | '))
} catch (e) { bad++; console.log('FAIL stopped:', e.message); shot('stopped') } finally { console.log('App said:', one.log().slice(-2500)); await one.browser.close().catch(() => {}); if (one.app.exitCode === null) one.app.kill() }
input.kill()
console.log(bad ? `${bad} failed` : 'all passed'); process.exit(bad ? 1 : 0)
