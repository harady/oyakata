// End-to-end check of what calls for the user: the computer's notification
// when an agent finishes or needs them, unread sessions in bold, the count on
// the taskbar, and the sidebar's menu on each session (rename, read, pin,
// archive).
//
//   pnpm build && node e2e/attention.e2e.mjs
//
// Runs hidden like layout.e2e.mjs: notifications and the taskbar count are
// kept in the app (OYAKATA_HIDDEN), never shown on the computer. The Claude
// Code sessions run a stand-in that posts the app's hooks when a file next to
// it says so, so a session the user is not looking at can finish a turn.

import { _electron as electron } from 'playwright-core'
import { captureWindow } from './captureWindow.mjs'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { questionsOf } from './dialogs.mjs'
import { advanceMainTime } from './testClock.mjs'
import { giveCue, tempFolder } from './testData.mjs'
import { command } from './commandKey.mjs'

// The sessions here were used a moment ago: one quiet for a week goes behind the sidebar's "Show more".
const RECENT = Date.now() - 3_600_000

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const repo = resolve(appDir, '../..')
const shotsDir = join(repo, '.scratch', 'e2e')
const userData = tempFolder()
mkdirSync(join(userData, 'claude-home'), { recursive: true })
mkdirSync(join(userData, 'codex-home'), { recursive: true })
mkdirSync(shotsDir, { recursive: true })
const electronPath = createRequire(join(appDir, 'package.json'))('electron')

// The stand-in watches a file named after its session; the test writes what it should do there.
const agent = join(userData, 'stand-in-claude.mjs')
writeFileSync(
  agent,
  `import { appendFileSync, existsSync, readFileSync, rmSync } from 'node:fs'
const args = process.argv.slice(2)
if (args[0] === 'auth' || args.includes('--version')) {
  console.log(args[0] === 'auth' ? '{"loggedIn":true}' : '2.1.0 (Claude Code)')
  process.exit(0)
}
const arg = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined)
const settings = arg('--settings') ? JSON.parse(readFileSync(arg('--settings'), 'utf8')) : {}
const hook = (name, extra = {}) => {
  const url = settings.hooks?.[name]?.[0]?.hooks?.[0]?.url
  return url && fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ hook_event_name: name, session_id: JSON.parse(process.env.OYAKATA_E2E_CONVERSATIONS)[process.env.OYAKATA_SESSION_ID], ...extra }) }).catch(() => {})
}
const cue = process.env.OYAKATA_E2E_CUE_DIR + '/' + process.env.OYAKATA_SESSION_ID
process.stdout.write('stand-in agent ready\\r\\n')
setInterval(() => {
  if (!existsSync(cue)) return
  const what = readFileSync(cue, 'utf8').trim()
  rmSync(cue)
  // A whole turn: it starts, then finishes.
  if (what === 'turn') {
    void hook('UserPromptSubmit')
    setTimeout(() => void hook('Stop'), 400)
  }
  // It asks for the user's approval.
  if (what === 'ask') {
    void hook('UserPromptSubmit')
    setTimeout(() => void hook('Notification', { notification_type: 'permission_prompt' }), 400)
  }
  // A turn that leaves a subagent working in the background, and that subagent finishing.
  if (what === 'subagent') {
    void hook('UserPromptSubmit')
    setTimeout(() => void hook('SubagentStart', { agent_id: 'a1', agent_type: 'general-purpose', transcript_path: ${JSON.stringify(join(userData, 'conv', 'stand-in.jsonl'))} }), 200)
    setTimeout(() => void hook('Stop'), 500)
  }
  if (what === 'subagent-done') void hook('SubagentStop', { agent_id: 'a1', agent_type: 'general-purpose' })
  // A second one that starts and finishes.
  if (what === 'subagent-second') {
    void hook('SubagentStart', { agent_id: 'a2', agent_type: 'general-purpose', transcript_path: ${JSON.stringify(join(userData, 'conv', 'stand-in.jsonl'))} })
    setTimeout(() => void hook('SubagentStop', { agent_id: 'a2', agent_type: 'general-purpose' }), 500)
  }
  // A turn that goes on (until the agent is stopped).
  if (what === 'busy') void hook('UserPromptSubmit')
  if (what === 'done') void hook('Stop')
}, 150)
// What the app types to it, kept to see whether it was asked to continue.
process.stdin.on('data', (d) => appendFileSync(cue + '.typed', d))
`,
)
const cueDir = join(userData, 'cues')
mkdirSync(cueDir, { recursive: true })
const cue = (sessionId, what) => giveCue(join(cueDir, sessionId), what)
const branchFolder = join(userData, 'branch-worktree')
mkdirSync(branchFolder, { recursive: true })

// The conversation the stand-in of each session says it has: a real one's ID, or a start after a
// restart would not count as going back to it.
const conversations = { s_main: '5d1f0c3a-6b27-4e8d-9a41-c0b2e7f81234', s_other: '7e2a1d4b-7c38-4f9e-8b52-d1c3f8a92345' }
const claude = (id, title, at) => ({ id, vendor: 'claude', cwd: repo, title, createdAt: at, lastActiveAt: RECENT + 100 + at })
writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    sessions: [
      claude('s_main', 'Main work', 1),
      claude('s_other', 'Other work', 2),
      { id: 's_shell', vendor: 'shell', cwd: repo, title: 'A shell', createdAt: 3, lastActiveAt: RECENT + 90 },
      { id: 's_docs', vendor: 'shell', cwd: repo, title: 'Docs shell', createdAt: 4, lastActiveAt: RECENT + 80 },
      // One started in a worktree of the same repository: listed with the sessions of its repository.
      { id: 's_branch', vendor: 'shell', cwd: branchFolder, title: 'Branch shell', createdAt: 4, lastActiveAt: RECENT + 60, worktree: { root: repo, path: branchFolder, branch: 'feature/e2e' } },
      // One that has had a conversation, in no workbench: never started here.
      { ...claude('s_kept', 'Earlier talk', 0), vendorSessionId: '0b7c1d2e-3f40-4a5b-8c6d-7e8f9a0b1c2d' },
      // One that worked with no conversation ID known, as Antigravity going on with its folder's.
      { id: 's_agy', vendor: 'antigravity', cwd: repo, title: 'Folder talk', createdAt: 5, lastActiveAt: RECENT + 70 },
      { id: 's_codex_saved', vendor: 'codex', cwd: repo, title: 'Codex · ' + basename(repo), createdAt: 6, vendorSessionId: '11223344-1234-4234-9234-123456789abc' },
      { id: 's_codex_legacy_task', vendor: 'codex', cwd: repo, title: 'Nightly packaging', createdAt: 6, vendorSessionId: '22334455-1234-4234-9234-123456789abc' },
      { id: 's_codex_named', vendor: 'codex', cwd: repo, title: 'My named Codex talk', titleSince: 7, createdAt: 7, vendorSessionId: '11223344-1234-4234-9234-123456789abc' },
    ],
    workbenches: [
      { id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_main', sessionId: 's_main', tabs: ['s_main', 's_other', 's_shell'] } },
      { id: 'wb_docs', name: 'Docs', layout: { kind: 'pane', id: 'p_docs', sessionId: 's_docs' } },
    ],
    activeWorkbenchId: 'wb_main',
    settings: { commands: { claude: `node '${agent}'` } },
  }),
)

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
}
const saved = () => JSON.parse(readFileSync(join(userData, 'state.json'), 'utf8'))
const sessionOf = (id) => saved().sessions.find((s) => s.id === id)
const until = async (page, fn, timeout = 8000) => {
  for (const end = Date.now() + timeout; Date.now() < end; await page.waitForTimeout(50)) if (await fn()) return true
  return false
}

// Room on the computer for a session to be asked to go on at once, however busy it is now: one
// wrongly asked would not be held back till after this check has looked.
const room = join(userData, 'room.json')
writeFileSync(room, JSON.stringify({ freeMB: 32_000, totalMB: 64_000, busy: 0.1 }))
const launch = () =>
  electron.launch({
    executablePath: electronPath,
    args: [appDir],
    env: {
      ...process.env,
      OYAKATA_USER_DATA: userData,
      OYAKATA_HIDDEN: '1',
      OYAKATA_LANGUAGE: 'en',
      CLAUDE_CONFIG_DIR: join(userData, 'claude-home'),
      CODEX_HOME: join(userData, 'codex-home'),
      OYAKATA_E2E_CUE_DIR: cueDir.replace(/\\/g, '/'),
      OYAKATA_TEST_SYSTEM_ROOM: room,
      OYAKATA_E2E_CONVERSATIONS: JSON.stringify(conversations),
    },
  })
let app = await launch()
let page = await app.firstWindow()
// Questions the app asks (confirm), answered yes in the page and kept to check their words.
const questions = questionsOf(() => page)
const workingSessions = () => {
  try {
    return JSON.parse(readFileSync(join(userData, 'working-sessions.json'), 'utf8'))
  } catch {
    return []
  }
}
const shot = (name) => captureWindow(app, join(shotsDir, name))
const notifications = () => app.evaluate(() => globalThis.oyakataTestNotifications ?? [])
const sounds = () => app.evaluate(() => globalThis.oyakataTestNotificationSounds ?? 0)
const badge = () => app.evaluate(() => globalThis.oyakataTestBadge ?? 0)
const row = (title) => page.locator('.sidebar .session', { hasText: title })
const tab = (title) => page.locator('.pane .tab', { hasText: title })
const showing = (id) => until(page, () => saved().workbenches[0].layout.sessionId === id)

try {
  await page.waitForSelector('.pane .xterm')
  writeFileSync(join(userData, 'codex-home', 'session_index.jsonl'), [
    { id: '11223344-1234-4234-9234-123456789abc', thread_name: 'Codex conversation title', updated_at: '2026-11-01T00:00:00Z' },
    { id: '22334455-1234-4234-9234-123456789abc', thread_name: 'Packaging conversation', updated_at: '2026-11-01T00:00:00Z' },
  ].map((name) => JSON.stringify(name)).join('\n') + '\n')
  check('a new conversation name reaches the sidebar without starting Codex',
    await until(page, async () => (await row('Codex conversation title').count()) === 1 && (await row('My named Codex talk').count()) === 1))
  check('a saved task name with no recorded source is kept',
    (await row('Nightly packaging').count()) === 1 && (await row('Packaging conversation').count()) === 0)
  // Show the other session once so it starts, then go back to the first.
  await tab('Other work').click()
  await showing('s_other')
  await page.locator('.pane .xterm-rows:visible', { hasText: 'stand-in agent ready' }).waitFor()
  await tab('Main work').click()
  await showing('s_main')

  // The computer refuses every notification from here on.
  await app.evaluate(() => { globalThis.oyakataTestNotifying = 'failed' })
  const refusedLine = page.locator('.notifications-off')

  // A session the user is not looking at finishes: notified, unread, counted.
  const finishing = Date.now()
  await page.evaluate(() => window.oyakata.notePrompt('s_other', 'composer'))
  cue('s_other', 'turn')
  check('an agent that finishes out of sight notifies', await until(page, async () => (await notifications()).length === 1))
  const noticeTook = Date.now() - finishing
  const [finished] = await notifications()
  check('saying which session and that it finished', finished?.sessionId === 's_other' && finished.title === 'Other work - Claude finished', JSON.stringify(finished))
  check('the session is unread: bold in the list and on its tab', await until(page, async () => (await row('Other work').getAttribute('class')).includes('unread') && (await tab('Other work').getAttribute('class')).includes('unread')))
  check('and counted on the taskbar', (await badge()) === 1, String(await badge()))
  check('kept across a restart', await until(page, async () => sessionOf('s_other').unread === true))
  await shot('attention-1-unread.png')
  check('a refused notification that an agent finished is not spoken of', (await refusedLine.count()) === 0)

  // It asks for approval after the notification cooldown. Only the main process's wall clock
  // moves ahead; the stand-in still posts the permission request through its real hook.
  await advanceMainTime(app, 5_200)
  cue('s_other', 'ask')
  check('an agent that needs the user notifies', await until(page, async () => (await notifications()).length === 2))
  check('saying so', (await notifications())[1]?.title === 'Other work - Claude needs you', JSON.stringify((await notifications())[1]))
  const rowHeights = () => page.locator('.sidebar button.workbench').evaluateAll((rows) => rows.map((r) => r.getBoundingClientRect().height))
  check('a workbench row asking for approval is as tall as one that is not', await until(page, async () => (await page.locator('.sidebar .wb-badge').count()) === 1 && new Set(await rowHeights()).size === 1), (await rowHeights()).join(' | '))
  // In a list with too little room for all, a long name keeps room beside the badge: the count leaves, and the tooltip has it.
  const asking = page.locator('.sidebar button.workbench', { has: page.locator('.wb-badge') })
  const narrowRow = (width) => asking.evaluate((e, width) => {
    e.closest('.sidebar').style.cssText = width ? `width: ${width}px; flex: none` : ''
    e.querySelector('.wb-name').firstChild.data = width ? 'Main work of the winter' : 'Main'
  }, width)
  const parts = () => asking.evaluate((e) => {
    const [name, count] = ['.wb-name', '.wb-count'].map((s) => e.querySelector(s))
    return { name: Math.round(name.clientWidth), count: Math.round(count.clientWidth), title: e.title }
  })
  const wide = await parts()
  await narrowRow(130)
  check('in a narrow list the name of one asking keeps room, and its count gives way', await until(page, async () => {
    const now = await parts()
    return wide.count > 3 && now.count < 3 && now.name >= 34 && now.title.startsWith('3 sessions')
  }), JSON.stringify([wide, await parts()]))
  await narrowRow(0)
  if (process.platform === 'linux') check('nothing is said of notifications on Linux, which does not tell of a refusal', (await refusedLine.count()) === 0)
  else {
    await refusedLine.waitFor({ timeout: 8000 })
    check('a refused one that an agent needs the user is said in one line', /is not showing notifications from Oyakata/.test(await refusedLine.innerText()), await refusedLine.innerText())
    await shot('attention-2-refused.png')
    const seen = () => page.evaluate(() => localStorage.getItem('oyakata.notificationsOffSaid'))
    check('nobody has seen it while nobody used the window', (await seen()) === null, String(await seen()))
    await refusedLine.hover()
    check('someone has once they do', await until(page, async () => (await seen()) === 'seen'), String(await seen()))
    await refusedLine.getByRole('button', { name: 'Open notification settings' }).click()
    check("which opens the computer's settings", await until(page, () => app.evaluate(() => /notifications/i.test(String(globalThis.oyakataTestOpened)))))
    check('and goes', await until(page, async () => (await refusedLine.count()) === 0))
  }
  await shot('attention-2-asking.png')

  const markElsewhere = () => page.evaluate(() => {
    window.oyakata.setUnread('s_other', true)
    window.oyakata.setUnread('s_docs', true)
  })
  await markElsewhere()
  check('unread sessions in both workbenches are counted', await until(page, async () => (await badge()) === 2))
  await page.locator('.pane .xterm:visible').click()
  await page.waitForFunction(() => Boolean(document.activeElement?.closest('.xterm')))
  await page.keyboard.press('Shift+Escape')
  check('Shift+Esc leaves the unread marks alone in the terminal', (await badge()) === 2)
  await page.locator('.pane .tab.on').focus()
  await page.keyboard.press('Shift+Escape')
  const allRead = async () => (await badge()) === 0 && !sessionOf('s_other').unread && !sessionOf('s_docs').unread
  check('Shift+Esc clears the marks and the taskbar count across workbenches', await until(page, allRead))
  await markElsewhere()
  await until(page, async () => (await badge()) === 2)
  await page.keyboard.press(command('Control+Slash'))
  await page.getByRole('dialog', { name: 'Keyboard shortcuts' }).getByRole('button', { name: 'Mark all sessions as read', exact: true }).click()
  check('the shortcut sheet can mark all sessions read too', await until(page, allRead))
  await page.keyboard.press('Escape')
  const foldAll = async (name) => {
    await page.getByRole('button', { name: 'Filter and sort' }).click()
    await page.getByRole('menuitem', { name, exact: true }).click()
  }
  await foldAll('Collapse all projects')
  check('with every project folded, the heading shows that a session in it needs the user',
    (await row('Other work').count()) === 0 && (await page.locator('.project-toggle .wb-badge').count()) === 1, await page.locator('.project-toggle').first().innerHTML())
  await shot('attention-2-folded.png')
  await foldAll('Expand all projects')
  await page.keyboard.press(command('Control+Slash'))
  const squeezed = await page.locator('.shortcut-row dt').evaluateAll((els) => els.filter((el) => el.getBoundingClientRect().width < el.parentElement.getBoundingClientRect().width * 0.45).map((el) => el.textContent))
  check('no shortcut label is squeezed into a column of single words', squeezed.length === 0, JSON.stringify(squeezed))
  await page.keyboard.press('Escape')

  cue('s_main', 'turn')
  check('the current session has finished', await until(page, async () => (await row('Main work').innerText()).includes('Done')))
  await page.keyboard.press(command('Control+j'))
  const palette = page.getByRole('dialog', { name: 'Jump to a session' })
  const waiting = palette.getByRole('option').filter({ hasText: /Main work|Other work/ })
  await waiting.first().waitFor()
  check('Ctrl+J ranks sessions needing attention first, with approval ahead of done', (await waiting.count()) === 2 &&
    (await palette.getByRole('option').first().innerText()).includes('Other work'))
  await shot('attention-2-palette.png')
  // Opened again under a pointer left where a row further down will be.
  const further = palette.getByRole('option').nth(3)
  const spot = await further.boundingBox()
  await page.keyboard.press('Escape')
  await palette.waitFor({ state: 'detached' })
  await page.mouse.move(spot.x + 60, spot.y + spot.height / 2)
  await page.keyboard.press(command('Control+j'))
  await waiting.first().waitFor()
  await page.waitForTimeout(300)
  const chosen = palette.locator('[role=option][aria-selected=true]')
  const first = palette.getByRole('option').first()
  check('a pointer at rest where the palette opens chooses no row', (await first.getAttribute('aria-selected')) === 'true', await chosen.innerText())
  await page.mouse.move(spot.x + 64, spot.y + spot.height / 2)
  check('and moved, it chooses the row under it', await until(page, async () => (await further.getAttribute('aria-selected')) === 'true'), await chosen.innerText())
  await page.keyboard.press('ArrowUp')
  await page.keyboard.press('ArrowUp')
  await page.keyboard.press('ArrowUp')
  await until(page, async () => (await first.getAttribute('aria-selected')) === 'true')
  await page.keyboard.press('Enter')
  check('Enter jumps to the session waiting for approval', await until(page, async () => saved().workbenches[0].layout.sessionId === 's_other'))

  await page.getByRole('button', { name: 'Filter and sort' }).click()
  await page.getByRole('menuitemradio', { name: 'Needs attention', exact: true }).click()
  const clear = page.getByRole('button', { name: 'Clear status filter (Needs attention)' })
  await page.keyboard.press('Escape')
  check('the sidebar filter shows approval and done and hides idle shells', (await row('Other work').count()) === 1 &&
    (await row('Main work').count()) === 1 && (await row('A shell').count()) === 0)
  await shot('attention-2-sidebar.png')
  await row('Main work').click()
  check('the sidebar opens a done session from that filter', await until(page, async () => saved().workbenches[0].layout.sessionId === 's_main'))
  await row('Other work').click()
  await clear.click()
  check('clearing the filter restores other sessions', (await row('A shell').count()) === 1)

  // Looking at it reads it.
  check('showing the session reads it', await until(page, async () => !(await row('Other work').getAttribute('class')).includes('unread')))
  check('and the taskbar count goes', await until(page, async () => (await badge()) === 0))

  // The session in view finishing is neither notified nor unread.
  // Looked at once it has finished, and as long again as the notice out of sight took from the start of its turn.
  await page.evaluate(() => window.oyakata.notePrompt('s_other', 'composer'))
  cue('s_other', 'turn')
  check('the session in view has finished', await until(page, async () => (await row('Other work').innerText()).includes('Done')), await row('Other work').innerText())
  await page.waitForTimeout(noticeTook)
  check('the session in view is not notified', (await notifications()).length === 2, `looked at ${noticeTook} ms after it finished`)
  check('nor made unread', !sessionOf('s_other').unread)

  // Away from the computer, with the window left in front: nobody looks at it.
  await advanceMainTime(app, 5_200)
  await app.evaluate(() => { globalThis.oyakataTestAway = true })
  await page.evaluate(() => window.oyakata.notePrompt('s_other', 'composer'))
  cue('s_other', 'turn')
  check('finished while the person is away, the session in view notifies', await until(page, async () => (await notifications()).length === 3), JSON.stringify((await notifications()).slice(2)))
  check('and is unread', await until(page, () => sessionOf('s_other').unread === true))
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].emit('focus'))
  await page.waitForTimeout(500)
  check('the window coming to the front by itself does not read it', sessionOf('s_other').unread === true)
  await app.evaluate(() => { globalThis.oyakataTestAway = false; globalThis.oyakataTestNotifications.length = 2 })
  await page.waitForTimeout(500)
  check('still unread until they touch something', sessionOf('s_other').unread === true)
  const middle = await page.locator('.pane .xterm:visible').boundingBox()
  await page.mouse.move(middle.x + middle.width / 2, middle.y + middle.height / 2)
  check('back at the window, it is read', await until(page, () => !sessionOf('s_other').unread) && (await badge()) === 0)

  // Turned off in the settings, finishing only makes it unread.
  await tab('Main work').click()
  const openSettings = () => page.getByRole('button', { name: 'Settings', exact: true }).click()
  const finishDelivery = () => page.getByRole('combobox', { name: 'When an agent finishes', exact: true })
  const needsDelivery = () => page.getByRole('combobox', { name: 'When an agent needs you', exact: true })
  await openSettings()
  await finishDelivery().selectOption('unread')
  await page.keyboard.press('Escape')
  // Past the cooldown, so the choice of Unread mark only is what prevents a notification.
  await advanceMainTime(app, 5_200)
  await page.evaluate(() => window.oyakata.notePrompt('s_other', 'composer'))
  cue('s_other', 'turn')
  check('with its notification off, it is only made unread', (await until(page, async () => sessionOf('s_other')?.unread === true)) && (await notifications()).length === 2)
  check('Unread mark only plays no sound', (await sounds()) === 0)

  await tab('Other work').click()
  check('visiting clears the mark again', await until(page, async () => !sessionOf('s_other')?.unread))
  await tab('Main work').click()
  await openSettings()
  await finishDelivery().selectOption('sound')
  check('completion and requests have separate delivery choices', (await needsDelivery().inputValue()) === 'system')
  // A sound of the app's own is played when it is chosen, at the volume set. Test runs make no noise.
  const played = () => app.evaluate(() => globalThis.oyakataTestPlayedSounds ?? [])
  const soundChoice = page.getByRole('combobox', { name: 'Notification sound', exact: true })
  await soundChoice.selectOption('ding')
  check('a chosen notification sound is tried at once', await until(page, async () => (await played()).some((p) => p.sound === 'ding' && p.volume === 100)), JSON.stringify(await played()))
  await page.getByRole('slider', { name: 'Sound volume', exact: true }).press('ArrowLeft')
  check('and again at a changed volume, which is saved', await until(page, async () => saved().settings.notificationVolume === 95 && (await played()).some((p) => p.volume === 95)), JSON.stringify(await played()))
  await soundChoice.selectOption('')
  check('the computer’s own sound can be chosen back', await until(page, async () => !saved().settings.notificationSound && (await page.getByRole('slider', { name: 'Sound volume', exact: true }).count()) === 0))
  await page.locator('[data-setting="notifications"]').scrollIntoViewIfNeeded()
  await shot('attention-4-delivery.png')
  await page.keyboard.press('Escape')
  check('the Sound only choice is saved', await until(page, async () => saved().settings.notifyFinished === 'sound'))
  await page.evaluate(() => window.oyakata.notePrompt('s_other', 'composer'))
  cue('s_other', 'turn')
  check('Sound only plays without showing a system notification', (await until(page, async () => (await sounds()) === 1)) && (await notifications()).length === 2)
  check('Sound only also marks the session unread', await until(page, async () => sessionOf('s_other')?.unread === true && (await badge()) === 1))

  // A muted project: a finished turn there makes no sound and shows no notification.
  const projectHead = page.locator('.sidebar section.project .project-head', { has: page.getByText(basename(repo), { exact: true }) })
  await projectHead.click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Mute notifications', exact: true }).click()
  check('a project is muted from its heading, and marked so', await until(page, async () => saved().settings.repositoryPreferences?.[0]?.muted === true && (await projectHead.getByRole('img', { name: 'Notifications muted' }).count()) === 1))
  await advanceMainTime(app, 5_200)
  const answered = sessionOf('s_other').yourTurnAt ?? 0
  await page.evaluate(() => window.oyakata.notePrompt('s_other', 'composer'))
  cue('s_other', 'turn')
  check('a session of it still counts as the person’s turn', await until(page, async () => (sessionOf('s_other').yourTurnAt ?? 0) > answered && sessionOf('s_other').unread === true))
  check('with no sound and no notification', (await sounds()) === 1 && (await notifications()).length === 2, `${await sounds()} sounds, ${(await notifications()).length} notifications`)
  await projectHead.click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Unmute notifications', exact: true }).click()
  check('and unmuted there', await until(page, async () => !saved().settings.repositoryPreferences && (await projectHead.getByRole('img', { name: 'Notifications muted' }).count()) === 0))

  // Clicking a notification shows its session.
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send('notify:clicked', 's_other'))
  check('clicking a notification shows its session', await until(page, async () => saved().workbenches[0].layout.sessionId === 's_other'))

  // The sidebar's menu on a session.
  const openMenu = async (title) => {
    await row(title).click({ button: 'right' })
    await page.locator('.session-menu').waitFor({ timeout: 3000 })
    return page.locator('.session-menu')
  }
  let menu = await openMenu('A shell')
  // The editors found here are asked for when a menu first opens, and come into it a moment later.
  await menu.getByRole('menuitem', { name: 'Open in', exact: true }).waitFor({ timeout: 4000 }).catch(() => {})
  check('a session’s menu offers rename, read, pin, "Show more", open in, GitHub, archive and remove', /^Rename…,Mark as unread,Pin to the top,Move to “Show more”,Open in split view,(File Explorer|Finder|File manager),Open in,GitHub,Archive,Remove…$/.test((await menu.locator('.mi-label').allInnerTexts()).join(',')), (await menu.locator('.mi-label').allInnerTexts()).join(','))
  await menu.getByRole('menuitem', { name: 'GitHub', exact: true }).hover()
  const lists = await menu.getByRole('menu', { name: 'GitHub' }).locator('.mi-label').allInnerTexts()
  check('GitHub holds the lists of pull requests and issues', lists.join(',') === 'List of pull requests…,List of issues…', lists.join(','))
  await menu.locator('.menu-item', { hasText: 'Pin to the top' }).click()
  const order = async () => page.locator('.sidebar .sessions .s-title').allInnerTexts()
  check('a pinned session goes to the top of its group', await until(page, async () => (await order())[0] === 'A shell'), (await order()).join(','))
  check('with its pin, kept', (await until(page, async () => sessionOf('s_shell').pinned === true)) && (await row('A shell').locator('.s-pin').count()) === 1)

  await shot('attention-3-pinned.png')

  // By hand: a session dropped on another's row goes under it; dropped on its folder's heading, out again.
  await row('A shell').dragTo(row('Other work'))
  check('it is kept under the one it was dropped on', await until(page, async () => sessionOf('s_shell').nestedUnder === 's_other'))
  check('and listed right under it, a step in', await until(page, async () => { const o = await order(); return o.indexOf('A shell') === o.indexOf('Other work') + 1 }), (await order()).join(','))
  menu = await openMenu('A shell')
  check('a session under another can be taken out from its menu', (await menu.locator('.mi-label').allInnerTexts()).includes('Make top-level'))
  await menu.locator('.menu-item', { hasText: 'Make top-level' }).click()
  check('taking it out is kept', await until(page, async () => sessionOf('s_shell').nestedUnder === ''))
  await row('A shell').dragTo(row('Other work'))
  check('and it can go under again', await until(page, async () => sessionOf('s_shell').nestedUnder === 's_other'))
  await row('A shell').dragTo(page.locator('.project-head').first())
  check('dropped on a folder heading it comes out', await until(page, async () => sessionOf('s_shell').nestedUnder === ''))
  // A session in a worktree of the same repository can go under one in the main folder, whatever agent either is.
  await row('Branch shell').dragTo(row('Other work'))
  check('a session in a worktree goes under one in the repository’s main folder', await until(page, async () => sessionOf('s_branch').nestedUnder === 's_other'), JSON.stringify(sessionOf('s_branch')))
  await row('Branch shell').dragTo(page.locator('.project-head').first())
  check('and comes out again', await until(page, async () => sessionOf('s_branch').nestedUnder === ''))

  // Removing a session says what is left of its conversation.
  const removeItem = (m) => m.locator('.menu-item', { hasText: 'Remove…' })
  menu = await openMenu('A shell')
  check('a shell, which has no conversation, is only said to leave the list', (await removeItem(menu).innerText()).includes('takes it off the list'), await removeItem(menu).innerText())
  await questions.clear()
  await questions.sayNoTo('Stop and remove')
  await removeItem(menu).click()
  check('and its question speaks of none', (await until(page, async () => (await questions.asked()).length === 1)) && !(await questions.asked())[0].includes('conversation'), (await questions.asked()).join(' | '))
  menu = await openMenu('Earlier talk')
  check('one with a conversation says it is kept', (await removeItem(menu).innerText()).includes('its conversation is kept'), await removeItem(menu).innerText())
  await questions.clear()
  await removeItem(menu).click()
  check('and its question says where to find it again', await until(page, async () => (await questions.asked()).some((m) => m.includes('resume it from the History tab'))), (await questions.asked()).join(' | '))
  menu = await openMenu('Folder talk')
  check('one that may have a conversation says any record is kept', (await removeItem(menu).innerText()).includes('any conversation record is kept'), await removeItem(menu).innerText())
  await questions.clear()
  await removeItem(menu).click()
  check('and so does its question', await until(page, async () => (await questions.asked()).some((m) => m.includes('Any conversation record is kept: you can resume it from the History tab.'))), (await questions.asked()).join(' | '))
  check('saying no keeps the session', sessionOf('s_kept') !== undefined && sessionOf('s_shell') !== undefined && sessionOf('s_agy') !== undefined)
  await questions.sayNoTo(null)

  // A removed session can be put back at once, where it was: in the list, and as the third tab of the workbench.
  const tabsBefore = saved().workbenches[0].layout.tabs
  menu = await openMenu('A shell')
  await removeItem(menu).click()
  const removedUndo = page.locator('.archive-undo')
  check('removing a session offers to undo it', await until(page, async () => sessionOf('s_shell') === undefined && (await removedUndo.innerText()).includes('Removed "A shell"')), await removedUndo.innerText().catch(() => ''))
  await shot('attention-remove-undo.png')
  await removedUndo.getByRole('button', { name: 'Undo' }).click()
  check('undo puts it back in the list and in its place among the tabs', await until(page, async () => sessionOf('s_shell')?.title === 'A shell' && JSON.stringify(saved().workbenches[0].layout.tabs) === JSON.stringify(tabsBefore)), JSON.stringify(saved().workbenches[0].layout))
  check('and the undo action goes', (await removedUndo.count()) === 0)

  menu = await openMenu('A shell')
  await menu.locator('.menu-item', { hasText: 'Rename…' }).click()
  const edit = page.locator('.sidebar .session-edit')
  await edit.fill('Renamed shell')
  await edit.press('Enter')
  check('renaming in place changes the title', await until(page, async () => sessionOf('s_shell').title === 'Renamed shell'))

  menu = await openMenu('Renamed shell')
  await menu.locator('.menu-item', { hasText: 'Mark as unread' }).click()
  check('marking it unread makes it bold', await until(page, async () => (await row('Renamed shell').getAttribute('class')).includes('unread')))
  check('and counts it', await until(page, async () => (await badge()) === 1))

  menu = await openMenu('Renamed shell')
  await menu.locator('.menu-item', { hasText: 'Archive' }).click()
  check('archiving takes it out of the list', await until(page, async () => !(await order()).includes('Renamed shell')))
  check('and out of the workbench', await until(page, async () => !(saved().workbenches[0].layout.tabs ?? []).includes('s_shell')))
  check('and it is no longer counted', await until(page, async () => (await badge()) === 0))
  const archivedHead = page.locator('.project.archived .project-toggle')
  check('archived sessions are folded at the end', (await archivedHead.innerText()).includes('Archived (1)'))
  await archivedHead.click()
  await shot('attention-2-archived.png')
  await page.locator('.project.archived .session', { hasText: 'Renamed shell' }).click()
  const reader = page.locator('dialog.archived-view')
  check('clicking an archived session opens it to read, and it stays archived', await reader.isVisible() && sessionOf('s_shell').archived === true && (await reader.innerText()).includes('Archived: Renamed shell'))
  await reader.getByRole('button', { name: 'Close', exact: true }).last().click()
  check('closing it leaves it archived', await until(page, async () => (await reader.count()) === 0) && sessionOf('s_shell').archived === true && (await page.locator('.project.archived').count()) === 1)
  await page.locator('.project.archived .session', { hasText: 'Renamed shell' }).click()
  await reader.getByRole('button', { name: 'Unarchive', exact: true }).click()
  check('Unarchive in it brings it back and shows it', await until(page, async () => !sessionOf('s_shell').archived && (saved().workbenches[0].layout.tabs ?? []).includes('s_shell')))
  check('and the archived group goes', (await page.locator('.project.archived').count()) === 0)

  await page.locator('.pane .tab', { hasText: 'Other work' }).click()
  menu = await openMenu('Renamed shell')
  await menu.locator('.menu-item', { hasText: 'Pin to the top' }).click()
  menu = await openMenu('Renamed shell')
  await menu.locator('.menu-item', { hasText: 'Mark as unread' }).click()
  check('its pin and unread mark are set before archiving', await until(page, async () => sessionOf('s_shell').pinned && sessionOf('s_shell').unread))
  menu = await openMenu('Renamed shell')
  await menu.locator('.menu-item', { hasText: 'Archive' }).click()
  const undo = page.locator('.archive-undo')
  await undo.getByRole('button', { name: 'Undo' }).waitFor()
  await until(page, () => sessionOf('s_shell').archived === true)
  await shot('attention-archive-undo.png')
  await undo.getByRole('button', { name: 'Undo' }).click()
  check('undo restores the archived session with its pin and unread mark', await until(page, async () => {
    const row = sessionOf('s_shell')
    return !row.archived && row.pinned && row.unread
  }))
  check('undo keeps the previously archived tab closed', !(saved().workbenches[0].layout.tabs ?? []).includes('s_shell'))
  check('the undo action disappears once used', (await undo.count()) === 0)

  // A notification of a session archived since brings it back and shows it.
  menu = await openMenu('Renamed shell')
  await menu.locator('.menu-item', { hasText: 'Archive' }).click()
  await until(page, async () => sessionOf('s_shell').archived === true)
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send('notify:clicked', 's_shell'))
  check('a notification of an archived session brings it back and shows it', await until(page, async () => !sessionOf('s_shell').archived && saved().workbenches[0].layout.sessionId === 's_shell'))

  // A notification shows its session in the workbench that holds it.
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send('notify:clicked', 's_docs'))
  check('a notification switches to the workbench holding its session', await until(page, async () => saved().activeWorkbenchId === 'wb_docs'))
  await page.locator('.workbench', { hasText: 'Main' }).click()

  // A subagent left working after its session's turn: listed under the session, with what it
  // was asked to do (from its record beside the conversation), until it stops.
  mkdirSync(join(userData, 'conv', 'stand-in', 'subagents'), { recursive: true })
  writeFileSync(join(userData, 'conv', 'stand-in', 'subagents', 'agent-a1.meta.json'), JSON.stringify({ agentType: 'general-purpose', description: 'Survey the docs', finished: false }))
  cue('s_other', 'subagent')
  const child = page.locator('.sidebar li.subagent', { hasText: 'Survey the docs' })
  check('a subagent working in the background is listed under its session', await until(page, async () => (await child.count()) === 1), await page.locator('.sidebar .sessions').innerText())
  check('while the session itself reads as done', await until(page, async () => (await row('Other work').innerText()).includes('Done')), await row('Other work').innerText())
  check('the subagent’s row says it is working', (await child.innerText()).includes('Working'), await child.innerText())
  const childToggle = page.getByRole('button', { name: 'Subagents for Other work' })
  // Its button sits at the row's right: the icon of a session with subagents starts where the others'
  // do, so it does not read as a child of the row above.
  const iconOffsets = await page.locator('.sidebar .sessions li:not(.subagent):has(.session .agent-icon)').evaluateAll((rows) =>
    rows.map((li) => Math.round(li.querySelector('.agent-icon').getBoundingClientRect().left - li.getBoundingClientRect().left)))
  check('a session with subagents keeps its icon where the other rows have theirs', iconOffsets.length > 1 && new Set(iconOffsets).size === 1, JSON.stringify(iconOffsets))
  await childToggle.click()
  check('collapsing hides the child without stopping it', await child.count() === 0 && await childToggle.getAttribute('aria-expanded') === 'false')
  await childToggle.press('Enter')
  check('expanding restores the running child row', await child.count() === 1 && await childToggle.getAttribute('aria-expanded') === 'true')
  await shot('attention-3-subagent.png')
  cue('s_other', 'subagent-done')
  check('once it stops, its row stays and says it is done', await until(page, async () => (await child.count()) === 1 && (await child.innerText()).includes('Done')), await page.locator('.sidebar .sessions').innerText())
  check('a finished subagent has a button to read what it did', await child.getByRole('button', { name: /Read what/ }).count() === 1)
  writeFileSync(join(userData, 'conv', 'stand-in', 'subagents', 'agent-a2.meta.json'), JSON.stringify({ agentType: 'general-purpose', description: 'Count the files', finished: false }))
  cue('s_other', 'subagent-second')
  const doneFold = page.locator('.sidebar li.subagent button[aria-expanded]', { hasText: '2 done' })
  const finishedRows = page.locator('.sidebar li.subagent', { hasText: /Survey the docs|Count the files/ })
  check('two finished subagents take one line', await until(page, async () => (await doneFold.count()) === 1 && (await finishedRows.count()) === 0), await page.locator('.sidebar .sessions').innerText())
  await shot('attention-3b-subagents-done.png')
  await doneFold.click()
  check('opening the line shows each, to read what it did', await finishedRows.getByRole('button', { name: /Read what/ }).count() === 2 && await doneFold.getAttribute('aria-expanded') === 'true')
  await doneFold.click()
  check('and it folds them again', await finishedRows.count() === 0)

  // Archiving a working session asks, and it is not continued at the next start.
  await tab('Other work').click()
  await showing('s_other')
  cue('s_other', 'busy')
  check('a working session is noted as working', await until(page, async () => workingSessions().includes('s_other')), JSON.stringify(workingSessions()))
  // Closing the window while it works leaves the app running, and asks nothing (Linux quits, and asks).
  const shown = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((w) => w.isVisible()).join())
  await questions.clear()
  await questions.sayNoTo('Quit anyway')
  if (process.platform !== 'linux') {
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close())
    await until(page, async () => (await shown()) === 'false')
    const worksOn = workingSessions()
    // Closed, the session it showed is no longer seen: one that needs the person notifies, and is unread.
    const inView = saved().workbenches[0].layout.sessionId
    const before = (await notifications()).length
    // Past the cooldown of the notice its last turn gave.
    await advanceMainTime(app, 5_200)
    cue(inView, 'ask')
    check('with the window closed, the session it showed notifies when it needs the person', await until(page, async () => (await notifications()).slice(before).some((n) => n.sessionId === inView)), `${inView} ${JSON.stringify((await notifications()).slice(before))}`)
    check('and is unread', await until(page, async () => sessionOf(inView).unread === true), inView)
    // Looked at after the notice, which the agent asked for once the window was closed.
    check('closing the window while a session works asks nothing, and the agent works on', (await questions.asked()).length === 0 && worksOn.includes('s_other'), `${(await questions.asked()).join(' | ')} ${worksOn}`)
    // Back to work (the working one) or done (the other), as before.
    cue(inView, inView === 's_other' ? 'busy' : 'turn')
    await until(page, async () => (await row(inView === 's_other' ? 'Other work' : 'Main work').innerText()).includes(inView === 's_other' ? 'Working' : 'Done'))
    // Quitting completely asks first, with the window shown again for the question.
    await app.evaluate(() => globalThis.oyakataTestTray.quit())
  } else await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close())
  check('quitting while a session works asks first', await until(page, async () => (await questions.asked()).some((m) => m.startsWith('1 session is working. Quit anyway?'))), (await questions.asked()).join(' | '))
  const answeredNo = Date.now()
  check('with the window shown', (await shown()) === 'true', await shown())
  // Meanwhile: the working session's mark turns, a quarter at a time from one clock (never the
  // browser on every frame), and stops upright when less motion is asked for.
  const mark = row('Other work').locator('.st-icon')
  const turns = new Set()
  check('the working mark turns', await until(page, async () => turns.add(await mark.evaluate((el) => el.style.transform)).size >= 3), [...turns].join(' | '))
  check('with no animation of the browser’s', (await mark.evaluate((el) => getComputedStyle(el).animationName)) === 'none')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const upright = async () => (await mark.evaluate((el) => el.style.transform)) === ''
  const stopped = await until(page, upright)
  // As long as two quarter turns take, and more.
  await page.waitForTimeout(1200)
  check('less motion asked for, it stops upright', stopped && (await upright()), await mark.evaluate((el) => el.style.transform))
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  // The app quits by itself 3 seconds after asking a page that does not answer (QUIT_ASK_WAIT_MS).
  await page.waitForTimeout(Math.max(0, answeredNo + 3_500 - Date.now()))
  const stillOpen = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)
  check('a no keeps the app open, and the agent working', stillOpen === 1 && workingSessions().includes('s_other') && (await row('Other work').innerText()).includes('Working'), `${stillOpen} ${await row('Other work').innerText()}`)
  await questions.sayNoTo(null)
  await questions.clear()
  // The page loaded again: each session's status is as it was, kept where its process runs.
  await page.evaluate(() => window.oyakata.menuAction('reload'))
  await page.waitForSelector('.pane .xterm')
  check('a page loaded again shows each session’s status as it is', await until(page, async () => (await row('Other work').innerText()).includes('Working')), await row('Other work').innerText())
  menu = await openMenu('Other work')
  await menu.locator('.menu-item', { hasText: 'Archive' }).click()
  check('archiving it asks first', await until(page, async () => (await questions.asked()).some((m) => m.includes('is working'))), (await questions.asked()).join(' | '))
  check('archived, it is no longer noted as working', await until(page, async () => sessionOf('s_other').archived === true && !workingSessions().includes('s_other')), JSON.stringify(workingSessions()))
  // The page gone (crashed): what calls for the person is still decided and kept, and the page
  // loaded again shows it.
  const settle = async (fn, ms = 8000) => {
    for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 50))) if (await fn()) return true
    return false
  }
  const beforeCrash = (await notifications()).length
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.forcefullyCrashRenderer())
  await settle(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.isCrashed()))
  cue('s_main', 'ask')
  check('with the page gone, a session that needs the person still notifies', await settle(async () => (await notifications()).slice(beforeCrash).some((n) => n.sessionId === 's_main')), JSON.stringify((await notifications()).slice(beforeCrash)))
  check('and is kept unread', await settle(async () => sessionOf('s_main').unread === true))
  // Looked at from the main process: the driver does not follow a page that crashed.
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.reload())
  // Asked while the page still loads, the frame may be gone: not shown yet, asked again.
  const mainRow = (is) =>
    app.evaluate(({ BrowserWindow }, is) =>
      BrowserWindow.getAllWindows()[0].webContents.executeJavaScript(`[...document.querySelectorAll('.sidebar .session')].some((e) => e.textContent.includes('Main work') && ${is})`), is,
    ).catch(() => false)
  check('the page loaded again shows it unread', await settle(() => mainRow("e.classList.contains('unread')"), 20_000))
  check('a refused notification is not spoken of a second time, in a page loaded anew too', await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].webContents.executeJavaScript(`window.oyakata.requestMissed().then((missed) => new Promise((done) => setTimeout(() => done(missed === ${process.platform !== 'linux'} && !document.querySelector('.notifications-off')), 500)))`)))
  cue('s_main', 'turn')
  check('and that it has finished, once it has', await settle(() => mainRow("e.textContent.includes('Done')")))

  // A real restart: closed and started again on the same data.
  await app.close()
  app = await launch()
  page = await app.firstWindow()
  await page.waitForSelector('.pane')
  await openSettings()
  check('Sound only is still selected after restart', (await finishDelivery().inputValue()) === 'sound' && (await needsDelivery().inputValue()) === 'system')
  await page.keyboard.press('Escape')
  // The archive group remembers whether it was open.
  await page.locator('.project.archived').waitFor({ timeout: 5000 })
  if ((await page.locator('.project.archived .session').count()) === 0) await page.locator('.project.archived .project-toggle').click()
  rmSync(join(cueDir, 's_other.typed'), { force: true })
  await page.locator('.project.archived .session', { hasText: 'Other work' }).click()
  await page.locator('dialog.archived-view').getByRole('button', { name: 'Unarchive', exact: true }).click()
  check('brought back after a restart, it starts', await until(page, async () => !sessionOf('s_other').archived && saved().workbenches[0].layout.sessionId === 's_other'))
  check('reading as not started, not working', await until(page, async () => !(await row('Other work').innerText()).includes('Working')), await row('Other work').innerText())
  check('back in the conversation it had', sessionOf('s_other').vendorSessionId === conversations.s_other, sessionOf('s_other').vendorSessionId)
  await page.locator('.pane .xterm-rows:visible', { hasText: 'stand-in agent ready' }).waitFor()
  const readyAgain = Date.now()

  // A terminal in its own window is still being watched, regardless of the workbench selected.
  await openSettings()
  await finishDelivery().selectOption('system')
  await page.keyboard.press('Escape')
  await tab('Main work').click()
  await page.waitForFunction(() => document.querySelector('.pane .xterm-rows')?.textContent.includes('stand-in agent ready'))
  await tab('Main work').click({ button: 'right' })
  await page.getByRole('menu', { name: 'Tab', exact: true }).getByRole('menuitem', { name: 'Terminal', exact: true }).hover()
  const popOut = page.getByRole('menu', { name: 'Tab', exact: true }).getByText('Open terminal in new window', { exact: true })
  const [popup] = await Promise.all([app.waitForEvent('window', { timeout: 15_000 }), popOut.click()])
  await popup.locator('.terminal-window .xterm').waitFor()
  await page.locator('.workbench', { hasText: 'Docs' }).click()
  await tab('Docs shell').waitFor()
  const shownBefore = (await notifications()).length
  const completeTurn = async () => {
    const status = row('Main work').locator('.status')
    await page.evaluate(() => window.oyakata.notePrompt('s_main', 'terminal'))
    cue('s_main', 'busy')
    await status.and(page.locator('[title="Working"]')).waitFor({ timeout: 10_000 })
    cue('s_main', 'done')
    await status.and(page.locator('[title="Done"]')).waitFor({ timeout: 10_000 })
  }
  await completeTurn()
  check('finishing in the visible terminal window stays read and quiet', !sessionOf('s_main').unread && (await notifications()).length === shownBefore)

  const terminalWindow = await app.browserWindow(popup)
  await terminalWindow.evaluate((win) => win.hide())
  await page.locator('.workbench', { hasText: 'Main' }).click()
  await page.getByRole('button', { name: 'Show terminal window' }).waitFor()
  const hiddenBefore = (await notifications()).length
  await completeTurn()
  check('finishing in the hidden terminal window marks it unread and notifies', await until(page, async () =>
    sessionOf('s_main').unread === true && (await notifications()).slice(hiddenBefore).some((n) => n.sessionId === 's_main')))
  await terminalWindow.evaluate((win) => win.showInactive())
  check('showing the terminal window reads the session again', await until(page, async () => !sessionOf('s_main').unread))
  await popup.getByRole('button', { name: 'Return terminal to pane' }).click()
  await terminalWindow.dispose()

  // Looked at last: one wrongly asked is typed into about 2 seconds after its agent is ready.
  await page.waitForTimeout(Math.max(0, readyAgain + 4_000 - Date.now()))
  const typed = existsSync(join(cueDir, 's_other.typed')) ? readFileSync(join(cueDir, 's_other.typed'), 'utf8') : ''
  check('the one brought back was not asked to continue the work that was stopped', !typed.includes('continue'), JSON.stringify(typed.slice(0, 120)))
} finally {
  await app.close().catch(() => {})
}

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
