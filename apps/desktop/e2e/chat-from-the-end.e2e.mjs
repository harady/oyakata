// A long conversation is read from its end, and what came before when the chat is scrolled up to
// it. Read whole, a conversation of more than a gigabyte took the chat seconds to show and the page
// hundreds of megabytes to keep, mostly turns nobody scrolls back to. Here a conversation of about
// 26 MB is opened: the page is given only its last 8 MB, and shows its latest turn. Scrolled up a
// little at a time, as a wheel does, the part before comes in above as the top of what is read is
// reached, a few megabytes at a time, while the view stays on the turn it was on, until the first
// turn is reached. (Dragged far up at once, the scrollbar goes to the part there instead, see
// chat-full-scrollbar.e2e.mjs.) The main thread's own work is watched as it is read.
//
//   pnpm build && node e2e/chat-from-the-end.e2e.mjs
import assert from 'node:assert/strict'
import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { randomUUID } from 'node:crypto'
import { mkdirSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'

/**
 * The most of the main thread's own CPU time between two looks 10 ms apart. Windows counts it in
 * steps of 15.6 ms, and handing on 8 MB takes 5 to 7 of them on a slow computer; the whole
 * conversation, about three times as much, would still go past this.
 */
const HELD_MAX_MS = 150
/** The end of a conversation the page is given at first (END_BYTES in chatRead.ts). */
const END_BYTES = 8 * 1024 * 1024

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const userData = tempFolder('chat-from-the-end-')
const config = join(userData, 'claude-config')
const work = join(userData, 'work')
const projects = join(config, 'projects', work.replace(/[^a-zA-Z0-9]/g, '-'))
mkdirSync(work)
mkdirSync(projects, { recursive: true })

// Turns of a question, a command and its output, and an answer.
const lines = []
const line = (o) => lines.push(JSON.stringify(o))
const output = 'output line of the command, long enough to make the conversation long\n'.repeat(60)
const TURNS = 5400
for (let i = 0; i < TURNS; i++) {
  line({ type: 'user', uuid: `u${i}`, message: { role: 'user', content: `Question ${i}` } })
  line({ type: 'assistant', uuid: `a${i}`, message: { content: [{ type: 'tool_use', id: `toolu_${i}`, name: 'Bash', input: { command: `echo ${i}`, description: `Run step ${i}` } }] } })
  line({ type: 'user', uuid: `r${i}`, message: { content: [{ type: 'tool_result', tool_use_id: `toolu_${i}`, content: output }] } })
  line({ type: 'assistant', uuid: `t${i}`, message: { content: [{ type: 'text', text: `Answer ${i}.` }] } })
}
const big = randomUUID()
const small = randomUUID()
writeFileSync(join(projects, `${big}.jsonl`), lines.join('\n') + '\n')
writeFileSync(join(projects, `${small}.jsonl`), JSON.stringify({ type: 'assistant', uuid: 's', message: { content: [{ type: 'text', text: 'The short one' }] } }) + '\n')
const size = statSync(join(projects, `${big}.jsonl`)).size
assert.ok(size > 3 * END_BYTES)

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
  clearTimeout(globalThis.heldTimer)
  const held = (globalThis.held = [])
  let last = process.threadCpuUsage()
  const look = () => {
    const now = process.threadCpuUsage()
    held.push((now.user - last.user + now.system - last.system) / 1000)
    last = now
    globalThis.heldTimer = setTimeout(look, 10)
  }
  globalThis.heldTimer = setTimeout(look, 10)
})
const mostHeld = () => app.evaluate(() => Math.round(Math.max(0, ...globalThis.held)))

try {
  const page = await app.firstWindow()
  const chat = page.locator('.pane .chat')
  const list = chat.locator('.chat-list')
  await chat.getByText('The short one').waitFor({ timeout: 30_000 })
  // What the page is given of the long one.
  await page.evaluate((id) => {
    window.given = []
    window.oyakata.onChatEntries((sessionId, entries, reset, at, caughtUp, before) => {
      if (sessionId === id) window.given.push({ n: entries.length, reset, before: before ?? null, firstUser: entries.find((e) => e.kind === 'user')?.text ?? null })
    })
  }, 's-big')

  // Opened: its latest turn at once, from the last 8 MB only.
  await watch()
  const opened = Date.now()
  await page.locator('.pane .tab').filter({ has: page.getByText('Long', { exact: true }) }).click()
  await list.getByText(`Answer ${TURNS - 1}.`, { exact: true }).waitFor({ timeout: 60_000 })
  await chat.getByText('Loading the conversation').waitFor({ state: 'detached', timeout: 30_000 })
  const openMs = Date.now() - opened
  const given = await page.evaluate(() => window.given)
  const first = given[0]
  const firstQuestion = Number(given.find((g) => g.firstUser)?.firstUser?.match(/^Question (\d+)$/)?.[1])
  console.log(`opened ${Math.round(size / 1024 / 1024)} MB in ${openMs} ms: given ${given.reduce((n, g) => n + g.n, 0)} entries from byte ${first?.before} on, from question ${firstQuestion}`)
  assert.ok(first?.reset && first.before >= size - END_BYTES && first.before < size, `given from its end: ${JSON.stringify(first)}`)
  assert.ok(firstQuestion > TURNS / 2, 'the turns long before are not given')
  assert.ok((await mostHeld()) < HELD_MAX_MS)

  // Scrolled up to the top of what is read: the part before comes in above, and the view stays on the turn it was on.
  // The turn at the top of the view as the part before is asked for, kept to look at once it is in.
  await page.evaluate(() => {
    window.asked = []
    const chat = document.querySelector('.pane .chat')
    new MutationObserver(() => {
      const el = chat.querySelector('.chat-list')
      if (!chat.querySelector('.chat-earlier') || !el) return
      const row = [...el.children].find((c) => !c.classList.contains('chat-history-space') && c.offsetTop + c.offsetHeight > el.scrollTop)
      const text = row?.textContent.slice(0, 60) ?? ''
      if (window.asked.at(-1)?.text !== text) window.asked.push({ text, top: Math.round((row?.offsetTop ?? 0) - el.scrollTop) })
    }).observe(chat, { childList: true, subtree: true })
  })
  const rowWith = (text) =>
    list.evaluate((el, text) => {
      const row = [...el.children].find((c) => !c.classList.contains('chat-history-space') && c.textContent.slice(0, 60) === text)
      return row ? { text, top: Math.round(row.offsetTop - el.scrollTop) } : null
    }, text)
  const toTop = () =>
    list.evaluate((el) => {
      el.scrollTop = 0
      el.dispatchEvent(new Event('scroll'))
    })
  // Up a little at a time, as a wheel does (never past what is read in one step), until the part
  // before is asked for, or the list goes no further.
  const stepUp = () =>
    list.evaluate(async (el) => {
      const asked = window.asked.length
      for (let step = 0; step < 3000; step++) {
        const was = el.scrollTop
        el.scrollTop -= Math.round(el.clientHeight * 0.9)
        el.dispatchEvent(new Event('scroll'))
        // Yield to the scroll handler and the observer between wheel steps.
        await scheduler.yield()
        if (window.asked.length > asked || el.scrollTop === was) return
      }
    })
  const reachedStart = () => list.getByText('Question 0', { exact: true }).count().then((n) => n > 0)
  await watch()
  let reads = 0
  for (let tries = 0; !(await reachedStart()); tries++) {
    assert.ok(tries < 30, 'the first turn is reached')
    const asked = await page.evaluate(() => window.asked.length)
    await stepUp()
    // The part before asked for (or the top of the list reached).
    const more = await page.waitForFunction((n) => window.asked.length > n, asked, { timeout: 3000 }).then(() => true, () => false)
    if (!more) continue
    reads++
    await chat.locator('.chat-earlier').waitFor({ state: 'detached', timeout: 30_000 })
    await page.waitForTimeout(300)
    const was = (await page.evaluate(() => window.asked.at(-1)))
    // The row that was at the top, where it is now: the rows above it in view are drawn as they come in.
    const now = await rowWith(was.text)
    console.log(`read the part before: the top of the view was "${was.text.slice(0, 30)}" at ${was.top}, is "${now?.text.slice(0, 30)}" at ${now?.top}`)
    assert.equal(now?.text, was.text, 'the view stays on the turn it was on')
    assert.ok(Math.abs(now.top - was.top) <= 2, `the view stays where it was: ${was.top} then ${now.top}`)
  }
  const readHeld = await mostHeld()
  console.log(`reached the first turn after reading ${reads} parts before; the main thread's own work took at most ${readHeld} ms at a time`)
  assert.ok(reads >= 2 && reads <= 6, `${reads} parts read`)
  assert.ok(readHeld < HELD_MAX_MS, `reading the parts before held the main thread for ${readHeld} ms`)

  // The start reached, the first turns in their order; nothing more is asked for.
  const questions = await list.evaluate((el) => [...el.querySelectorAll(':scope > .chat-user')].slice(0, 3).map((c) => c.textContent.trim()))
  assert.deepEqual(questions, ['Question 0', 'Question 1', 'Question 2'])
  const asked = await page.evaluate(() => window.asked.length)
  await toTop()
  await page.waitForTimeout(1000)
  assert.equal(await page.evaluate(() => window.asked.length), asked, 'nothing is read before the start')

  // Back to the latest.
  await page.getByRole('button', { name: 'Jump to the latest' }).click()
  await list.getByText(`Answer ${TURNS - 1}.`, { exact: true }).waitFor({ timeout: 10_000 })
  console.log('chat-from-the-end: ok')
} finally {
  await app.close()
}
