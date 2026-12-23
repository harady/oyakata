// End-to-end check that the model menu names what Antigravity runs when none is chosen: the agent
// says it when a new chat opens, and it changes on its side, so each new chat writes it again.
// Drives a build of the app with Playwright.
//
//   pnpm build && node e2e/agy-default-model.e2e.mjs
//
// Runs hidden like layout.e2e.mjs, with a stand-in set as Antigravity's command.
import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const userData = tempFolder()
const electronPath = createRequire(join(appDir, 'package.json'))('electron')

const fake = join(userData, 'fake-agy.mjs')
writeFileSync(
  fake,
  `import { readFileSync } from 'node:fs'
const out = (o) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...o }) + '\\n')
if (process.argv[2] === 'models') {
  process.stdout.write('Fetching available models...\\nsample-flash-high\\tSample Flash (High)\\nsample-pro-high\\tSample Pro (High)\\n')
} else {
  let rest = ''
  process.stdin.setEncoding('utf8').on('data', (d) => {
    rest += d
    let i
    while ((i = rest.indexOf('\\n')) >= 0) {
      const m = JSON.parse(rest.slice(0, i))
      rest = rest.slice(i + 1)
      if (m.method === 'initialize') out({ id: m.id, result: { protocolVersion: 1, agentCapabilities: { loadSession: true } } })
      else if (m.method === 'session/new') {
        const current = readFileSync(${JSON.stringify(join(userData, 'default.txt'))}, 'utf8').trim()
        out({ id: m.id, result: { sessionId: 'agy-1', configOptions: [{ id: 'model', name: 'Model', type: 'select', currentValue: current, options: [{ value: current, name: current }] }] } })
      } else if (m.id !== undefined) out({ id: m.id, result: {} })
    }
  })
}
`,
)
writeFileSync(join(userData, 'default.txt'), 'sample-flash-high')
writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    chosenPermissions: true,
    sessions: [{ id: 's_agy', vendor: 'antigravity', cwd: userData, title: 'Agy', createdAt: 1, view: 'chat', chatOnly: true }],
    workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'pane', id: 'p', sessionId: 's_agy' } }],
    activeWorkbenchId: 'wb',
    settings: { commands: { antigravity: `node "${fake}"` } },
  }),
)

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
}

const app = await electron.launch({ executablePath: electronPath, args: [appDir], env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en' } })
try {
  const page = await app.firstWindow()
  const chip = page.locator('.pane-foot .model-chip')
  const menu = page.locator('.options-menu').first()
  const defaultRow = () => menu.locator('.menu-item', { hasText: 'Default' }).first()
  const defaultText = async () => (await defaultRow().innerText().catch(() => '')).replace(/\s+/g, ' ')
  const open = async () => {
    await chip.click()
    await defaultRow().waitFor({ timeout: 30_000 })
  }

  await page.waitForSelector('.chat', { timeout: 40_000 })
  await open()
  const shown = await (async () => {
    // The menu reads what is known as it opens: opened before the agent has said it, it is opened again.
    for (let i = 0; i < 20; i++) {
      if ((await defaultText()).includes('Default (Sample Flash)')) return true
      await page.keyboard.press('Escape')
      await defaultRow().waitFor({ state: 'detached' })
      await page.waitForTimeout(500)
      await open()
    }
    return false
  })()
  check('the default names the model the agent opened with', shown, await defaultText())
  check('and says the agent chooses it', (await defaultText()).includes('Chosen by Antigravity'), await defaultText())
  await menu.locator('.menu-item', { hasText: 'Effort' }).first().hover()
  const effortRow = page.locator('.options-menu.submenu .menu-item', { hasText: 'Default' }).first()
  await effortRow.waitFor({ timeout: 10_000 })
  check('the default effort follows', (await effortRow.innerText()).includes('Default (high)'), await effortRow.innerText())
  await page.keyboard.press('Escape')
} finally {
  await app.close().catch(() => {})
}

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
