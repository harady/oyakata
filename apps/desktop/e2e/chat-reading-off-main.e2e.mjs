// A long conversation is read and parsed off the main process's thread. Read there, a conversation
// of 150 MB held the main process up for hundreds of milliseconds at a time, and with it every
// window: one could not even be moved. Opening a turn's changed files (each call read again from
// the file) held it up for a second. Here a conversation of 40 MB is opened, many calls are read
// again and the whole of it is read for a handoff, and the main thread's own work is watched: no
// piece of it may take 100 ms. Its own CPU time is what is measured, not how late its timers come,
// so a busy computer does not make the check fail.
//
// The reading is checked too: a line longer than a piece read at once, a last line still being
// written (the chat must still be told it has the end), and an image a call gave, written to the
// folder the app serves images from.
//
//   pnpm build && node e2e/chat-reading-off-main.e2e.mjs
import assert from 'node:assert/strict'
import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'
import { waitInPage } from './waitInPage.mjs'

/** The most of the main thread's own CPU time between two looks 10 ms apart. */
const HELD_MAX_MS = 100
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAIAAAACUFjqAAAAEklEQVR4nGP4z8CAB+GTG8HSALfKY52fTcuYAAAAAElFTkSuQmCC'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const userData = tempFolder('chat-reading-off-main-')
const config = join(userData, 'claude-config')
const work = join(userData, 'work')
const projects = join(config, 'projects', work.replace(/[^a-zA-Z0-9]/g, '-'))
mkdirSync(work)
mkdirSync(projects, { recursive: true })

// A long conversation: turns of a command and its output, a result longer than a piece read at
// once (4 MB) in the middle, an image a call gave, and a last line still being written.
const lines = []
const line = (o) => lines.push(JSON.stringify(o))
const output = 'output line of the command, long enough to make the conversation long\n'.repeat(220)
const TURNS = 2400
// Keep the image outside the initially shown tail. Opening the text then measures the
// conversation reader; looking up the older call below has to recover its image from disk.
line({ type: 'assistant', uuid: 'shot', message: { content: [{ type: 'tool_use', id: 'toolu_shot', name: 'Read', input: { file_path: 'shot.png' } }] } })
line({ type: 'user', uuid: 'shot-r', message: { content: [{ type: 'tool_result', tool_use_id: 'toolu_shot', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: PNG } }] }] } })
for (let i = 0; i < TURNS; i++) {
  line({ type: 'user', uuid: `u${i}`, message: { role: 'user', content: `Question ${i}` } })
  line({ type: 'assistant', uuid: `a${i}`, message: { content: [{ type: 'tool_use', id: `toolu_run${i}`, name: 'Bash', input: { command: `echo ${i}`, description: `Run step ${i}` } }] } })
  line({ type: 'user', uuid: `r${i}`, message: { content: [{ type: 'tool_result', tool_use_id: `toolu_run${i}`, content: i === TURNS / 2 ? 'x'.repeat(5 * 1024 * 1024) : output } ] } })
}
line({ type: 'assistant', uuid: 'last', message: { content: [{ type: 'text', text: 'The last answer of the long one' }] } })
const big = randomUUID()
const small = randomUUID()
writeFileSync(join(projects, `${big}.jsonl`), lines.join('\n') + '\n' + JSON.stringify({ type: 'user', uuid: 'writing', message: { content: 'y'.repeat(5 * 1024 * 1024) } }).slice(0, -10))
writeFileSync(join(projects, `${small}.jsonl`), JSON.stringify({ type: 'assistant', uuid: 's', message: { content: [{ type: 'text', text: 'The short one' }] } }) + '\n')
const size = statSync(join(projects, `${big}.jsonl`)).size

// A chat-only session's Claude Code: a stand-in that says nothing.
const script = join(userData, 'stand-in.mjs')
writeFileSync(script, `if (process.argv.includes('--version')) { console.log('2.1.337 (Claude Code)'); process.exit(0) }
process.stdin.resume()
`)
const session = (id, title, vendorSessionId, n) => ({ id, vendor: 'claude', cwd: work, title, createdAt: n, view: 'chat', chatOnly: true, vendorSessionId, launch: { permission: 'default' }, chosenPermission: 'default' })
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2, chosenPermissions: true, activeWorkbenchId: 'wb',
  workbenches: [{ id: 'wb', name: 'Bench', layout: { kind: 'pane', id: 'p', sessionId: 's-small', tabs: ['s-small', 's-big'] } }],
  sessions: [session('s-small', 'Short', small, 1), session('s-big', 'Long', big, 2)],
  settings: { commands: { claude: "node '" + script + "'" } },
}))

const app = await electron.launch({ executablePath: electronPath, args: [appDir], env: {
  ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en',
  OYAKATA_CLI_URL: '', OYAKATA_SESSION_ID: '', CLAUDE_CONFIG_DIR: config,
} })

/** Watches the main thread from now on: its own CPU time between two looks 10 ms apart. */
const watch = () => app.evaluate(() => {
  let peak = 0
  let last = process.threadCpuUsage()
  const sample = () => {
    const now = process.threadCpuUsage()
    peak = Math.max(peak, (now.user - last.user + now.system - last.system) / 1000)
    last = now
  }
  const timer = setInterval(sample, 10)
  globalThis.finishHeldSample = () => {
    clearInterval(timer)
    sample()
    return Math.round(peak)
  }
})
const mostHeld = () => app.evaluate(() => globalThis.finishHeldSample())

try {
  const page = await app.firstWindow()
  const chat = page.locator('.pane .chat')
  await chat.getByText('The short one').waitFor({ timeout: 30_000 })
  // The first tab can show its text while the app is still starting the two agents.
  // Let both stand-ins start before the first read of the long tab.
  await waitInPage(page, async () => {
    const { processes } = await window.oyakata.sessionResources()
    return ['s-small', 's-big'].every(id => processes.some(row => row.id === id))
  }, null, 60_000)

  // Opened: read to its end, past the long line and the line still being written.
  await watch()
  const opened = Date.now()
  await page.locator('.pane .tab').filter({ has: page.getByText('Long', { exact: true }) }).click()
  await chat.getByText('The last answer of the long one').waitFor({ timeout: 120_000 })
  await chat.getByText('Loading the conversation').waitFor({ state: 'detached', timeout: 30_000 })
  const openMs = Date.now() - opened
  const openHeld = await mostHeld()
  console.log(`opened ${Math.round(size / 1024 / 1024)} MB in ${openMs} ms; the main thread's own work took at most ${openHeld} ms at a time`)
  assert.ok(openHeld < HELD_MAX_MS, `opening it held the main thread for ${openHeld} ms`)

  // Many calls read again from the file (a turn's changed files opened), and an image a call gave.
  await watch()
  const ids = Array.from({ length: 40 }, (_, i) => `toolu_run${i * 50}`)
  const detail = await page.evaluate(([id, ids]) => window.oyakata.readToolDetail('claude', id, ids), [big, [...ids, 'toolu_shot']])
  const detailHeld = await mostHeld()
  console.log(`read ${ids.length + 1} calls again: ${detail.length} entries; the main thread's own work took at most ${detailHeld} ms at a time`)
  assert.equal(detail.filter((e) => e.kind === 'tool').length, ids.length + 1)
  assert.equal(detail.filter((e) => e.kind === 'tool-result').length, ids.length + 1)
  assert.ok(detailHeld < HELD_MAX_MS, `reading the calls again held the main thread for ${detailHeld} ms`)
  const image = detail.find((e) => e.kind === 'tool-result' && e.toolId === 'toolu_shot')?.images?.[0] ?? ''
  const imageFile = join(userData, 'chat-images', image.replace(/^oyakata-image:\/\/chat\//, ''))
  assert.match(image, /^oyakata-image:\/\/chat\/[0-9a-f]{64}\.png$/)
  assert.ok(existsSync(imageFile) && readFileSync(imageFile).equals(Buffer.from(PNG, 'base64')), 'the image is in the folder the app serves images from')

  // The whole of it read for a handoff (its latest 16 MB).
  await watch()
  const read = await page.evaluate((id) => window.oyakata.readConversation('claude', id).then((r) => ({ n: r.entries.length, path: r.path })), big)
  const readHeld = await mostHeld()
  console.log(`read it for a handoff: ${read.n} entries; the main thread's own work took at most ${readHeld} ms at a time`)
  assert.ok(read.n > 100 && read.path?.endsWith(`${big}.jsonl`))
  assert.ok(readHeld < HELD_MAX_MS, `reading it for a handoff held the main thread for ${readHeld} ms`)

  // The first image request also initializes Electron's protocol handler. Measure it on its
  // own so its cost is visible separately from reading the conversation or its older calls.
  await watch()
  const width = await page.evaluate(async (src) => {
    const thumbnail = new Image()
    thumbnail.src = src
    await thumbnail.decode()
    return thumbnail.naturalWidth
  }, image)
  const imageHeld = await mostHeld()
  assert.equal(width, 10)
  console.log(`loaded the first chat image; the main thread's own work took at most ${imageHeld} ms at a time`)

  const log = join(userData, 'logs', 'main.log')
  assert.doesNotMatch(existsSync(log) ? readFileSync(log, 'utf8') : '', /chat worker stopped/)
  console.log('chat-reading-off-main: ok')
} finally {
  await app.close()
}
