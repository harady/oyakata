// End-to-end check of a past conversation resumed from History while another workbench is chosen before it has
// started: it opens in the workbench it was resumed from, in the pane in use then, not nowhere. Hidden like
// layout.e2e.mjs. The look at its folder is made slow, as on a slow drive, so the other workbench is chosen meanwhile.
//
//   pnpm build && node e2e/history-resume-elsewhere.e2e.mjs

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { closeApp, rootArgs, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
let failed = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `  ${detail}`}`)
  if (!ok) failed++
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const until = async (test, ms = 15_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(150)) if (await Promise.resolve().then(test).catch(() => false)) return true
  return false
}

const data = tempFolder()
const folder = join(data, 'site')
mkdirSync(folder)
const shell = join(data, 'shell.mjs')
writeFileSync(shell, `process.stdout.write('ready\\r\\n> ')\nprocess.stdin.resume()\n`)
const past = 'bfc7beec-c168-45c9-8ffc-135c29efff01'
const logs = join(data, 'claude-home', 'projects', folder.replace(/[^a-zA-Z0-9]/g, '-'))
mkdirSync(logs, { recursive: true })
writeFileSync(join(logs, past + '.jsonl'), [['user', 'Plan the harbor tour'], ['assistant', 'The plan is ready.']].map(([role, text], i) =>
  JSON.stringify({ type: role, uuid: 'u' + i, parentUuid: i ? 'u0' : null, sessionId: past, cwd: folder, timestamp: new Date().toISOString(), message: { role, content: [{ type: 'text', text }] } })).join('\n') + '\n')
const S = (id, title, n) => ({ id, vendor: 'shell', cwd: folder, title, createdAt: n, lastActiveAt: Date.now() - n * 1000 })
const pane = (id, sessionId) => ({ kind: 'pane', id, sessionId })
writeFileSync(join(data, 'state.json'), JSON.stringify({
  version: 2,
  chosenPermissions: true,
  sessions: [S('s_1', 'Shell one', 1), S('s_2', 'Shell two', 2), S('s_3', 'Shell three', 3)],
  workbenches: [
    { id: 'wb', name: 'Main', layout: { kind: 'split', id: 'n', direction: 'row', sizes: [0.5, 0.5], children: [pane('p_1', 's_1'), pane('p_2', 's_2')] } },
    { id: 'wb2', name: 'Second desk', layout: pane('q_1', 's_3') },
  ],
  activeWorkbenchId: 'wb',
  settings: { shell: `"${process.execPath}" "${shell}"`, commands: { claude: `"${process.execPath}" "${shell}"` } },
}))
const saved = () => JSON.parse(readFileSync(join(data, 'state.json'), 'utf8'))

const app = await electron.launch({
  executablePath: createRequire(join(appDir, 'package.json'))('electron'),
  args: [...rootArgs, appDir],
  env: { ...process.env, OYAKATA_USER_DATA: data, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', CLAUDE_CONFIG_DIR: join(data, 'claude-home'), OYAKATA_KEEP_SESSIONS: '0' },
})
try {
  const win = await app.firstWindow()
  win.setDefaultTimeout(10_000)
  await win.waitForSelector('.pane .tab')
  // The second pane is the one in use.
  await win.locator('.pane[data-pane-id="p_2"]').click({ position: { x: 60, y: 120 } })
  // Its folder is looked at slowly, as on a slow drive.
  await app.evaluate(({ ipcMain }) => {
    const was = ipcMain._invokeHandlers.get('worktree:of')
    ipcMain._invokeHandlers.set('worktree:of', async (...args) => {
      await new Promise((r) => setTimeout(r, 1500))
      return was(...args)
    })
  })
  const side = win.locator('.right-side')
  if (!(await side.isVisible().catch(() => false))) await win.locator('.side-toggle').click()
  await side.getByRole('tab', { name: 'History' }).click()
  const row = side.locator('.history-row', { hasText: 'Plan the harbor tour' }).first()
  await row.waitFor()
  const resume = row.getByRole('button', { name: 'Resume', exact: true })
  if (!(await resume.count())) await row.locator('.history-head').click()
  const made = () => saved().sessions.find((s) => s.vendorSessionId === past)
  await resume.click()
  await sleep(200)
  await win.locator('.workbench-list button', { hasText: 'Second desk' }).first().click()
  await win.locator('.pane[data-pane-id="q_1"] .xterm').click()
  const keyboard = () => win.evaluate(() => document.activeElement?.closest('.pane')?.getAttribute('data-pane-id') ?? null)
  check('the keyboard is in the other workbench before it has started', (await keyboard()) === 'q_1' && !made(), String(await keyboard()))
  check('the conversation resumed is a session', await until(() => !!made()))
  const where = () => {
    const id = made()?.id
    const find = (l) => (l.kind === 'pane' ? ((l.tabs ?? [l.sessionId]).includes(id) ? [l.id] : []) : l.children.flatMap(find))
    return saved().workbenches.flatMap((w) => find(w.layout).map((p) => `${w.id}/${p}`))
  }
  check('it opens in the workbench it was resumed from, in the pane in use then', await until(() => where().join() === 'wb/p_2'), JSON.stringify(where()))
  check('and the workbench chosen meanwhile stays shown', saved().activeWorkbenchId === 'wb2', saved().activeWorkbenchId)
  check('with the keyboard where it was', (await keyboard()) === 'q_1', String(await keyboard()))
  // Going back, it is the tab in front of that pane.
  await win.locator('.workbench-list button', { hasText: 'Main' }).first().click()
  check('back there, it is the tab in front', await until(async () => (await win.locator('.pane[data-pane-id="p_2"] .tab.on').innerText()).includes('Plan the harbor tour')), (await win.locator('.pane[data-pane-id="p_2"]').innerText()).slice(0, 200))
} finally {
  await closeApp(app)
}
process.exit(failed ? 1 : 0)
