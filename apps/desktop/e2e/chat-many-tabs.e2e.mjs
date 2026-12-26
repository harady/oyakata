// A window that has shown many chats opens one whose conversation it no longer keeps (it keeps the
// eight hidden last). The chat must load once, not be made and let go of again and again: that read
// the conversation from its start hundreds of times a second and held up the whole app.
//
//   pnpm build && node e2e/chat-many-tabs.e2e.mjs
import assert from 'node:assert/strict'
import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'

const TABS = 11
const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const userData = tempFolder('chat-many-tabs-')
const config = join(userData, 'claude-config')
const work = join(userData, 'work')
const projects = join(config, 'projects', work.replace(/[^a-zA-Z0-9]/g, '-'))
mkdirSync(work)
mkdirSync(projects, { recursive: true })
const sessions = Array.from({ length: TABS }, (_, i) => ({
  id: `s-chat${i}`, vendor: 'claude', cwd: work, title: `Chat ${i}`, createdAt: i + 1, view: 'chat', chatOnly: true,
  vendorSessionId: randomUUID(), launch: { permission: 'default' }, chosenPermission: 'default',
}))
for (const [i, s] of sessions.entries()) {
  writeFileSync(join(projects, `${s.vendorSessionId}.jsonl`), [
    { type: 'user', uuid: `u${i}`, message: { role: 'user', content: `Question number ${i}` } },
    { type: 'assistant', uuid: `a${i}`, message: { content: [{ type: 'text', text: `Answer number ${i}` }] } },
  ].map((l) => JSON.stringify(l)).join('\n') + '\n')
}
// A chat-only session's Claude Code: a stand-in that says nothing.
const script = join(userData, 'stand-in.mjs')
writeFileSync(script, `if (process.argv.includes('--version')) { console.log('2.1.337 (Claude Code)'); process.exit(0) }
process.stdin.resume()
`)
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2, chosenPermissions: true, activeWorkbenchId: 'wb',
  workbenches: [{ id: 'wb', name: 'Bench', layout: { kind: 'pane', id: 'p', sessionId: sessions[1].id, tabs: sessions.map((s) => s.id) } }],
  sessions,
  settings: { commands: { claude: "node '" + script + "'" } },
}))

const app = await electron.launch({ executablePath: electronPath, args: [appDir], env: {
  ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en',
  OYAKATA_CLI_URL: '', OYAKATA_SESSION_ID: '', CLAUDE_CONFIG_DIR: config,
} })

try {
  const page = await app.firstWindow()
  // The chats the page lets go of, one after another, as the main process hears of them.
  await app.evaluate(({ ipcMain }) => {
    globalThis.unwatched = []
    const emit = ipcMain.emit
    ipcMain.emit = function (channel, ...args) {
      if (channel === 'chat:unwatch') globalThis.unwatched.push(args[1])
      return emit.call(this, channel, ...args)
    }
  })
  const chat = page.locator('.pane .chat')
  const tab = (i) => page.locator('.pane .tab').filter({ has: page.getByText(`Chat ${i}`, { exact: true }) })
  await chat.getByText('Answer number 1').waitFor({ timeout: 30_000 }).catch(async (err) => {
    throw new Error(`the first chat did not show: ${JSON.stringify((await page.locator('.pane').first().innerText()).slice(0, 300))}`, { cause: err })
  })
  for (let i = 2; i < TABS; i++) {
    await tab(i).click()
    await chat.getByText(`Answer number ${i}`).waitFor()
  }
  // The first chat's conversation is no longer kept: shown again, it is read again, once.
  // Only its own are counted: one hidden a moment ago is let go of a few seconds after it was drawn.
  await app.evaluate(() => { globalThis.unwatched = [] })
  await tab(0).click()
  await chat.getByText('Answer number 0').waitFor({ timeout: 10_000 })
  await page.waitForTimeout(2_000)
  const unwatched = (await app.evaluate(() => globalThis.unwatched)).filter((id) => id === sessions[0].id).length
  assert.equal(unwatched, 0, `the chat shown was let go of ${unwatched} times`)
  assert.equal(await chat.getByText('Loading the conversation').count(), 0)
  const log = join(userData, 'logs', 'main.log')
  assert.doesNotMatch(existsSync(log) ? readFileSync(log, 'utf8') : '', /started following the conversation|main process has been busy/)
  console.log(`A chat no longer kept loaded once after ${TABS - 1} others.`)
} catch (error) {
  console.log(`FAIL ${error?.stack ?? error}`)
  process.exitCode = 1
} finally {
  await app.close().catch(() => {})
}
