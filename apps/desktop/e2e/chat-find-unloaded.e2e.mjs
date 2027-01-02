// Find in a long conversation finds what is in the parts the chat has not read. A long conversation
// is read from its end (chat-from-the-end.e2e.mjs), and find on the page alone saw only that end;
// here the chat worker looks through the rest of the file and says which messages the words are in.
// A Codex conversation of about 24 MB is opened, with a word in nine questions spread through it:
// a few in the end the chat reads, the rest before. Find counts all nine, and starts at the last of
// them, the nearest above the end being read. Stepping back to one not read, the chat reads the part of the file around it and
// shows it there; scrolled down from such a part, what comes after it is read below; and the button
// to the latest goes back to the end, which is followed again. The main thread's own work is
// watched throughout.
//
//   pnpm build && node e2e/chat-find-unloaded.e2e.mjs
import assert from 'node:assert/strict'
import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { appendFileSync, mkdirSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'
import { command } from './commandKey.mjs'

/** The most of the main thread's own CPU time between two looks 10 ms apart. */
const HELD_MAX_MS = 100
/** The end of a conversation the page is given at first (END_BYTES in chatRead.ts). */
const END_BYTES = 8 * 1024 * 1024

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const repo = resolve(appDir, '../..')
const shotsDir = join(repo, '.scratch', 'e2e')
mkdirSync(shotsDir, { recursive: true })
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const userData = tempFolder('chat-find-unloaded-')
const codexHome = join(userData, 'codex-home')
const work = join(userData, 'work')
const ID = '019a0000-1111-7222-8333-444455557777'
const day = join(codexHome, 'sessions', '2026', '01', '02')
mkdirSync(work)
mkdirSync(day, { recursive: true })

// Turns of a question, a command and its output, and an answer; every 600th question has the word.
const lines = []
const item = (payload) => lines.push(JSON.stringify({ timestamp: '2026-01-02T03:04:05Z', type: 'response_item', payload }))
const output = 'output line of the command, long enough to make the conversation long\n'.repeat(60)
const TURNS = 5400
const WORD = 'lighthouse'
const withWord = []
/** Where each turn's lines end in the file. */
const turnEnds = []
let bytes = 0
for (let i = 0; i < TURNS; i++) {
  const marked = i % 600 === 50
  if (marked) withWord.push(i)
  item({ type: 'message', id: `mu${i}`, role: 'user', content: [{ type: 'input_text', text: marked ? `Question ${i} about the ${WORD}` : `Question ${i}` }] })
  item({ type: 'function_call', name: 'shell', arguments: JSON.stringify({ command: ['echo', String(i)] }), call_id: `call_${i}` })
  item({ type: 'function_call_output', call_id: `call_${i}`, output })
  item({ type: 'message', id: `ma${i}`, role: 'assistant', content: [{ type: 'output_text', text: `Answer ${i}.` }] })
  for (const l of lines.slice(-4)) bytes += Buffer.byteLength(l) + 1
  turnEnds.push(bytes)
}
const file = join(day, `rollout-2026-01-02T03-04-05-${ID}.jsonl`)
writeFileSync(file, lines.join('\n') + '\n')
const size = statSync(file).size
assert.ok(size > 3 * END_BYTES)
assert.equal(withWord.length, 9)

// Codex resumed in its terminal: a stand-in that says it is ready and waits.
const script = join(userData, 'stand-in.mjs')
writeFileSync(script, `process.stdout.write('Codex ready\\r\\n')
process.stdin.resume()
`)
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2, activeWorkbenchId: 'wb',
  workbenches: [{ id: 'wb', name: 'Bench', layout: { kind: 'pane', id: 'p', sessionId: 's-big' } }],
  sessions: [{ id: 's-big', vendor: 'codex', cwd: work, title: 'Long', createdAt: 1, view: 'chat', vendorSessionId: ID }],
  settings: { commands: { codex: "node '" + script + "'" } },
}))

const app = await electron.launch({ executablePath: electronPath, args: [appDir], env: {
  ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en',
  OYAKATA_CLI_URL: '', OYAKATA_SESSION_ID: '', CODEX_HOME: codexHome,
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
const shot = async (name) => {
  const b64 = await app.evaluate(async ({ BrowserWindow }) => {
    const wc = BrowserWindow.getAllWindows()[0].webContents
    wc.invalidate()
    await new Promise((r) => setTimeout(r, 400))
    return (await wc.capturePage()).toPNG().toString('base64')
  })
  writeFileSync(join(shotsDir, name), Buffer.from(b64, 'base64'))
}

try {
  const page = await app.firstWindow()
  const chat = page.locator('.pane .chat')
  const list = chat.locator('.chat-list')
  await list.getByText(`Answer ${TURNS - 1}.`, { exact: true }).waitFor({ timeout: 60_000 })
  await chat.getByText('Loading the conversation').waitFor({ state: 'detached', timeout: 30_000 })
  // The page is given the last 8 MB, from where a line starts: from about this turn on.
  const firstRead = turnEnds.findIndex((end) => end > size - END_BYTES) + 1
  const read = withWord.filter((i) => i >= firstRead)
  assert.ok(withWord.every((i) => Math.abs(i - firstRead) > 20), 'no question with the word is where the end given starts')
  console.log(`opened ${Math.round(size / 1024 / 1024)} MB: read from question ${firstRead} on, ${read.length} of the ${withWord.length} questions with the word in it`)
  assert.ok(read.length >= 1 && read.length < withWord.length, 'some questions with the word are not read')

  // Find: all nine counted, the nearest above chosen: none is on the screen or below it.
  await watch()
  await chat.getByRole('textbox').press(command('Control+f'))
  const finder = chat.getByRole('textbox', { name: 'Find in chat' })
  const count = chat.locator('.ts-count')
  const current = () => page.evaluate(() => document.querySelector('[data-chat-find-current]')?.textContent ?? '')
  const shows = (question, n) =>
    page.waitForFunction(([q, n]) => document.querySelector('[data-chat-find-current]')?.textContent.includes(q)
      && document.querySelector('.pane .chat .ts-count')?.textContent === n, [question, n], { timeout: 30_000 })
  const looked = Date.now()
  await finder.fill(WORD)
  await shows(`Question ${withWord.at(-1)} about`, `${withWord.length} / ${withWord.length}`)
  console.log(`found all ${withWord.length} in ${Date.now() - looked} ms; chose ${await count.innerText()}`)
  await shot('chat-find-unloaded-1-counted.png')

  // Back to one not read: the part around it is read, and it is there, its words marked.
  const before = withWord.length - read.length - 1
  for (let k = withWord.length - 2; k > before; k--) {
    await finder.press('Shift+Enter')
    await shows(`Question ${withWord[k]} about`, `${k + 1} / ${withWord.length}`)
  }
  await finder.press('Shift+Enter')
  await shows(`Question ${withWord[before]} about`, `${before + 1} / ${withWord.length}`)
  assert.ok(await page.evaluate((w) => Array.from(CSS.highlights.get('chat-find') ?? []).some((r) => r.toString() === w), WORD), 'its words are marked')
  const inView = await list.evaluate((el) => {
    const m = el.querySelector('[data-chat-find-current]')?.getBoundingClientRect()
    const v = el.getBoundingClientRect()
    return !!m && m.top >= v.top && m.bottom <= v.bottom
  })
  assert.ok(inView, 'it is in the view')
  await shot('chat-find-unloaded-2-went.png')

  // On back to the first: further parts read as they are gone to.
  for (let k = before - 1; k >= 0; k--) {
    await finder.press('Shift+Enter')
    await shows(`Question ${withWord[k]} about`, `${k + 1} / ${withWord.length}`)
  }
  const foundHeld = await mostHeld()
  console.log(`went back to question ${withWord[0]}; the main thread's own work took at most ${foundHeld} ms at a time`)
  assert.ok(foundHeld < HELD_MAX_MS, `finding and going held the main thread for ${foundHeld} ms`)
  assert.match(await current(), new RegExp(`Question ${withWord[0]} about`))

  // Scrolled down to the end of the part: what comes after it is read below it, the view staying.
  await finder.press('Escape')
  // The number is read from the message's own words: the time it was sent follows them in the
  // bubble ("Question 52" then "338 d ago"), with nothing between them in its text.
  const lastShown = () => list.evaluate((el) => Math.max(...[...el.querySelectorAll(':scope > .chat-user .chat-user-text')].map((c) => Number(c.textContent.match(/Question (\d+)/)?.[1] ?? -1))))
  // The part gone to last is the first 8 MB (the first question with the word is in them).
  const partEnd = turnEnds.findIndex((end) => end > END_BYTES)
  assert.ok((await lastShown()) < partEnd)
  await page.evaluate(() => {
    window.laterShown = false
    new MutationObserver(() => { if (document.querySelector('.chat-later')) window.laterShown = true })
      .observe(document.querySelector('.pane .chat'), { childList: true, subtree: true })
  })
  // Down a little at a time, as a wheel does (never past what is read in one step: dragged far down
  // at once, the scrollbar goes to the part there instead), waiting while what comes after is read.
  const reachedPastPart = await list.evaluate(async (el, past) => {
    const chat = el.closest('.chat')
    const lastShown = () => Math.max(...[...el.querySelectorAll(':scope > .chat-user .chat-user-text')].map((c) => Number(c.textContent.match(/Question (\d+)/)?.[1] ?? -1)))
    for (let step = 0; step < 5000; step++) {
      if (lastShown() > past) return true
      if (chat.querySelector('.chat-later')) {
        await new Promise((r) => setTimeout(r, 50))
        continue
      }
      const was = el.scrollTop
      el.scrollTop += Math.round(el.clientHeight * 0.9)
      el.dispatchEvent(new Event('scroll'))
      await new Promise((r) => setTimeout(r, 20))
      if (el.scrollTop === was && !chat.querySelector('.chat-later')) return false
    }
    return false
  }, partEnd)
  assert.ok(reachedPastPart, 'what comes after the part is read')
  console.log(`scrolled down from the part (to question ${partEnd}): read on to question ${await lastShown()}`)
  assert.ok(await page.evaluate(() => window.laterShown), 'it says it is reading what comes after')
  assert.equal(await chat.getByText(`Answer ${TURNS - 1}.`, { exact: true }).count(), 0, 'the end is not read yet')

  // Back to the latest: the end again, followed as it is written.
  await page.getByRole('button', { name: 'Jump to the latest' }).click()
  await list.getByText(`Answer ${TURNS - 1}.`, { exact: true }).waitFor({ timeout: 30_000 })
  appendFileSync(file, JSON.stringify({ timestamp: '2026-01-02T03:04:06Z', type: 'response_item', payload: { type: 'message', id: 'ma-new', role: 'assistant', content: [{ type: 'output_text', text: 'Written after going back.' }] } }) + '\n')
  await list.getByText('Written after going back.', { exact: true }).waitFor({ timeout: 10_000 })
  console.log('chat-find-unloaded: ok')
} finally {
  await app.close()
}
