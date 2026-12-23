// A long conversation's scrollbar is the whole conversation's, though the chat reads only its end
// (chat-from-the-end.e2e.mjs): the chat worker outlines the file, turn by turn, and the parts not
// read take about the room their turns would. Here a conversation of about 24 MB is opened: once
// outlined, the list is about as tall as all its turns would be drawn, and the view is at its end.
// The scrollbar dragged to a place in the part not read, the turns there are read and shown there,
// the scrollbar staying about where it was let go; scrolled up from there a little at a time, past
// the part read, what came before is read above it, the view staying on its turn, and scrolled down
// past it, what comes after below it; and the button to the latest goes back to the end. The main
// thread's own work is watched from each move on (its start-up is not the chat's).
//
//   pnpm build && node e2e/chat-full-scrollbar.e2e.mjs
import assert from 'node:assert/strict'
import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { randomUUID } from 'node:crypto'
import { appendFileSync, mkdirSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { dragThumb, nextFrame } from './dragThumb.mjs'
import { tempFolder } from './testData.mjs'

/** The most of the main thread's own CPU time between two looks 10 ms apart. */
const HELD_MAX_MS = 100
/** The end of a conversation the page is given at first (END_BYTES in chatRead.ts). */
const END_BYTES = 8 * 1024 * 1024

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const repo = resolve(appDir, '../..')
const shotsDir = join(repo, '.scratch', 'e2e')
mkdirSync(shotsDir, { recursive: true })
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const userData = tempFolder('chat-full-scrollbar-')
const config = join(userData, 'claude-config')
const work = join(userData, 'work')
const projects = join(config, 'projects', work.replace(/[^a-zA-Z0-9]/g, '-'))
mkdirSync(work)
mkdirSync(projects, { recursive: true })

// Turns of a question, a command and its output, and an answer of a few lines.
const lines = []
const line = (o) => lines.push(JSON.stringify(o))
const output = 'output line of the command, long enough to make the conversation long\n'.repeat(60)
const TURNS = 5400
for (let i = 0; i < TURNS; i++) {
  line({ type: 'user', uuid: `u${i}`, message: { role: 'user', content: `Question ${i}` } })
  line({ type: 'assistant', uuid: `a${i}`, message: { content: [{ type: 'tool_use', id: `toolu_${i}`, name: 'Bash', input: { command: `echo ${i}`, description: `Run step ${i}` } }] } })
  line({ type: 'user', uuid: `r${i}`, message: { content: [{ type: 'tool_result', tool_use_id: `toolu_${i}`, content: output }] } })
  line({ type: 'assistant', uuid: `t${i}`, message: { content: [{ type: 'text', text: `Answer ${i}, with a few words more to make a line of it.` }] } })
}
const big = randomUUID()
writeFileSync(join(projects, `${big}.jsonl`), lines.join('\n') + '\n')
const size = statSync(join(projects, `${big}.jsonl`)).size
assert.ok(size > 2.5 * END_BYTES)

// A chat-only session's Claude Code: a stand-in that says nothing.
const script = join(userData, 'stand-in.mjs')
writeFileSync(script, `if (process.argv.includes('--version')) { console.log('2.1.337 (Claude Code)'); process.exit(0) }
process.stdin.resume()
`)
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2, chosenPermissions: true, activeWorkbenchId: 'wb',
  workbenches: [{ id: 'wb', name: 'Bench', layout: { kind: 'pane', id: 'p', sessionId: 's-big' } }],
  sessions: [{ id: 's-big', vendor: 'claude', cwd: work, title: 'Long', createdAt: 1, view: 'chat', chatOnly: true, vendorSessionId: big, launch: { permission: 'default' }, chosenPermission: 'default' }],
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
  await list.getByText(`Answer ${TURNS - 1},`).waitFor({ timeout: 60_000 })
  await chat.getByText('Loading the conversation').waitFor({ state: 'detached', timeout: 30_000 })
  const geometry = () => list.evaluate((el) => ({ top: el.scrollTop, height: el.scrollHeight, view: el.clientHeight }))
  /** Until the list has stopped moving for `quiet` ms and the chat says nothing is being read (instead of a wait for a time). */
  const settled = (quiet = 300) => list.evaluate(async (el, quiet) => {
    const chat = el.closest('.chat')
    const begun = performance.now()
    let [top, height, since] = [el.scrollTop, el.scrollHeight, begun]
    // Not for ever: a list that never rests fails the check here, with what it was doing.
    while (performance.now() - begun < 30_000) {
      await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 30)))
      const busy = /Loading (the conversation|earlier|later)/.test(chat.innerText)
      if (el.scrollTop !== top || el.scrollHeight !== height || busy) [top, height, since] = [el.scrollTop, el.scrollHeight, performance.now()]
      else if (performance.now() - since >= quiet) return
    }
    throw new Error(`the list did not settle in 30 s (top ${el.scrollTop}, height ${el.scrollHeight})`)
  }, quiet)
  // The question at the top of the view.
  const topQuestion = () => list.evaluate((el) => {
    const rows = [...el.querySelectorAll(':scope > .chat-user')]
    const row = rows.find((c) => c.offsetTop + c.offsetHeight > el.scrollTop) ?? rows.at(-1)
    return Number(row?.textContent.match(/Question (\d+)/)?.[1] ?? -1)
  })

  // A row by what it shows. Not what its closed tool calls hold: an old call's output is let go of
  // as more of the conversation is read, and read again as the row opens.
  await page.evaluate(() => {
    window.rowName = (row) => {
      const copy = row.cloneNode(true)
      for (const body of copy.querySelectorAll('.tool-result, .tool-loading')) body.remove()
      return copy.textContent.slice(0, 60)
    }
  })
  // How tall a turn drawn is: from one question to the next.
  const turnHeight = () => list.evaluate((el) => {
    const tops = [...el.querySelectorAll(':scope > .chat-user')].map((c) => c.offsetTop)
    return tops.length > 1 ? (tops.at(-1) - tops[0]) / (tops.length - 1) : 0
  })
  /**
   * Scrolls the list a little at a time, as a wheel does (never past what is read in one step, so
   * no part not read is gone to), until a pill saying `text` shows: the steps it took, and the row at
   * the top of the view as it showed (it may show only briefly); -1 steps when the list went no further.
   */
  const stepScroll = (direction, text) => list.evaluate(async (el, { direction, text }) => {
    const chat = el.closest('.chat')
    const topRow = () => {
      const row = [...el.children].find((c) => !c.classList.contains('chat-history-space') && c.offsetTop + c.offsetHeight > el.scrollTop)
      return row ? { text: window.rowName(row), top: Math.round(row.offsetTop - el.scrollTop) } : null
    }
    let shown = null
    const watching = new MutationObserver(() => {
      if (!shown && [...chat.querySelectorAll('.chat-earlier')].some((p) => p.textContent.includes(text))) shown = topRow()
    })
    watching.observe(chat, { childList: true, subtree: true, characterData: true })
    try {
      for (let step = 0; step < 3000; step++) {
        const was = el.scrollTop
        el.scrollTop += direction * Math.round(el.clientHeight * 0.9)
        el.dispatchEvent(new Event('scroll'))
        // Yield to the scroll handler and the observer between wheel steps.
        await scheduler.yield()
        if (shown) return { steps: step + 1, was: shown }
        if (el.scrollTop === was) return { steps: -1, was: null }
      }
      return { steps: -1, was: null }
    } finally {
      watching.disconnect()
    }
  }, { direction, text })
  // The room before what is drawn: the turns read above it, and the parts not read.
  const roomAbove = () => list.evaluate((el) => (el.firstElementChild?.classList.contains('chat-history-space') ? el.firstElementChild.offsetHeight : 0))

  // Outlined: the whole conversation's length, the view at its end.
  await page.waitForFunction(() => {
    const el = document.querySelector('.pane .chat .chat-list')
    return el.firstElementChild?.classList.contains('chat-history-space') && el.firstElementChild.offsetHeight > el.scrollHeight / 2
  }, null, { timeout: 30_000 }).catch(async (e) => {
    console.log('not outlined:', JSON.stringify(await geometry()), `${await roomAbove()} px above what is drawn`)
    throw e
  })
  await page.waitForTimeout(300)
  const whole = await geometry()
  const perTurn = await turnHeight()
  const ratio = whole.height / (perTurn * TURNS)
  console.log(`opened: ${whole.height} px tall, ${perTurn.toFixed(1)} px a turn drawn, so ${Math.round(perTurn * TURNS)} px for all ${TURNS} turns (${ratio.toFixed(2)} of that); ${await roomAbove()} px above what is drawn`)
  assert.ok(ratio > 0.8 && ratio < 1.25, `the whole conversation's length: ${ratio.toFixed(2)} of what its turns take drawn`)
  assert.ok(whole.height - whole.top - whole.view < 60, 'the view stays at the end')
  await shot('chat-full-scrollbar-1-opened.png')

  // Dragged to a place not read: the turns there, and the scrollbar about where it was let go.
  const dragTo = async (fraction) => {
    await watch()
    const { height, view } = await geometry()
    await list.evaluate((el, top) => {
      el.scrollTop = top
      el.dispatchEvent(new Event('scroll'))
    }, Math.round(fraction * height - view / 2))
    await chat.getByText('Loading the conversation').waitFor({ state: 'attached', timeout: 5_000 }).catch(() => {})
    await chat.getByText('Loading the conversation').waitFor({ state: 'detached', timeout: 30_000 })
    await page.waitForTimeout(500)
    const at = await geometry()
    const question = await topQuestion()
    const where = (at.top + at.view / 2) / at.height
    const held = await mostHeld()
    console.log(`dragged to ${Math.round(fraction * 100)}%: question ${question} at the top (${Math.round((question / TURNS) * 100)}% of the turns), the scrollbar at ${Math.round(where * 100)}%; the main thread's own work at most ${held} ms at a time`)
    assert.ok(Math.abs(question / TURNS - fraction) < 0.1, `the turns there: question ${question}`)
    assert.ok(Math.abs(where - fraction) < 0.05, `the scrollbar stays about where it was let go: ${Math.round(where * 100)}%`)
    assert.ok(held < HELD_MAX_MS, `going there held the main thread for ${held} ms`)
    return question
  }
  // With the mouse, the thumb held into the part not read: that part is read under it, the view
  // staying under the pointer, and on its turn there once let go.
  const box = await list.boundingBox()
  const x = box.x + box.width - 6
  // On the thumb at the end of its groove: over the arrow Windows draws below it, and on a Mac, which
  // draws none, no higher than the 18 pixels the thumb has there.
  const thumbFromEnd = process.platform === 'darwin' ? 10 : 24
  const atThumb = box.y + box.height - thumbFromEnd
  // Still being dragged, far at every move: at each frame painted, the turns at the thumb's place are
  // on the screen (read without the rest of their part, and drawn over the list), not empty room.
  await page.mouse.move(x, atThumb)
  await page.mouse.down()
  await dragThumb(page, x, atThumb, box.y + box.height * 0.6, 8)
  await settled()
  let withRows = 0
  let furthest = 0
  for (let i = 0; i < 40; i++) {
    await page.mouse.move(x, box.y + box.height * (i % 2 ? 0.55 - i / 100 : 0.2 + i / 100))
    const { question, at } = await list.evaluate(async (el) => {
      await new Promise((r) => requestAnimationFrame(() => setTimeout(r)))
      const view = el.getBoundingClientRect()
      const over = el.closest('.chat').querySelector('.chat-peek-rows')
      const row = [...(over ?? el).children].find((c) => /(Question|Answer) \d+/.test(c.textContent) && c.getBoundingClientRect().bottom > view.top && c.getBoundingClientRect().top < view.bottom)
      return { question: Number(row?.textContent.match(/(?:Question|Answer) (\d+)/)[1] ?? -1), at: el.scrollTop / (el.scrollHeight - el.clientHeight) }
    })
    if (question >= 0) withRows++
    furthest = Math.max(furthest, Math.abs(question / TURNS - at))
  }
  await page.mouse.up()
  console.log(`dragged on without resting: rows in view ${withRows} times of 40, at most ${(furthest * 100).toFixed(1)}% of the conversation from the thumb's place`)
  assert.equal(withRows, 40, 'rows are on the screen while the thumb is still being dragged')
  assert.ok(furthest < 0.03, 'those at the thumb\'s place')
  await page.getByRole('button', { name: 'Jump to the latest' }).click()
  await list.getByText(`Answer ${TURNS - 1},`).waitFor({ timeout: 30_000 })
  await settled()
  await page.mouse.move(x, atThumb)
  await page.mouse.down()
  await dragThumb(page, x, atThumb, box.y + box.height * 0.5, 8)
  await settled(600)
  const under = await geometry()
  await page.mouse.up()
  await settled(600)
  const left = await geometry()
  const question = await topQuestion()
  const heldAt = under.top / (under.height - under.view)
  const leftAt = left.top / (left.height - left.view)
  console.log(`held at ${Math.round(heldAt * 100)}%, let go: ${Math.round(leftAt * 100)}%, question ${question} at the top`)
  assert.ok(heldAt > 0.3 && heldAt < 0.65, 'held halfway')
  assert.ok(Math.abs(leftAt - heldAt) < 0.05, 'let go, the view stays there')
  assert.ok(Math.abs(question / TURNS - leftAt) < 0.1, `the turns there: question ${question}`)

  // From there, in the middle of what is read, down to the end of the track: the end is read again
  // and followed, so what is said next comes into view.
  await page.mouse.move(x, box.y + box.height * 0.5)
  await page.mouse.down()
  await dragThumb(page, x, box.y + box.height * 0.5, box.y + box.height + 30, 8)
  await page.waitForTimeout(300)
  await page.mouse.up()
  const inView = (text) => list.evaluate((el, text) => {
    const view = el.getBoundingClientRect()
    return !el.closest('.chat').querySelector('.chat-peek') && [...el.children].some((c) => c.textContent.includes(text) && c.getBoundingClientRect().bottom > view.top && c.getBoundingClientRect().top < view.bottom)
  }, text)
  const soon = async (text) => {
    for (let i = 0; i < 100; i++) {
      if (await inView(text)) return true
      await page.waitForTimeout(100)
    }
    return false
  }
  assert.ok(await soon(`Answer ${TURNS - 1},`), 'dragged to the end from the middle: the last answer is in view')
  assert.equal(await page.getByRole('button', { name: 'Jump to the latest' }).count(), 0, 'and the end is followed')
  const said = [
    { type: 'user', uuid: 'u-after', message: { role: 'user', content: 'One more question' } },
    { type: 'assistant', uuid: 't-after', message: { content: [{ type: 'text', text: 'One more answer.\n\n' + 'A line of it.\n\n'.repeat(30) + 'The end of it.' }] } },
  ]
  appendFileSync(join(projects, `${big}.jsonl`), said.map((l) => JSON.stringify(l)).join('\n') + '\n')
  assert.ok(await soon('The end of it.'), 'what is said next comes into view')
  await page.waitForTimeout(300)
  const followed = await geometry()
  assert.ok(followed.height - followed.top - followed.view < 60, 'the view at its end')
  console.log('dragged to the end from the middle: the end is read again, and followed')

  // Parts that come late, as on a slow computer: the thumb rests, or is let go, before the part for
  // its place is in. The one asked for on the way is not where the view is left.
  await app.evaluate(({ ipcMain }) => {
    const real = ipcMain._invokeHandlers.get('chat:part')
    ipcMain.removeHandler('chat:part')
    ipcMain.handle('chat:part', async (...args) => {
      await new Promise((r) => setTimeout(r, globalThis.partDelay ?? 0))
      return real(...args)
    })
  })
  for (const { delay, rest } of [{ delay: 600, rest: 1500 }, { delay: 1500, rest: 100 }]) {
    await app.evaluate((_, ms) => { globalThis.partDelay = ms }, delay)
    // At the end already, the first time round.
    const latest = page.getByRole('button', { name: 'Jump to the latest' })
    if (await latest.count()) await latest.click()
    await list.getByText(`Answer ${TURNS - 1},`).waitFor({ timeout: 30_000 })
    await settled()
    await page.mouse.move(x, atThumb)
    await page.mouse.down()
    // A step at a time, so that a part is asked for on the way.
    for (let i = 1; i <= 8; i++) {
      await page.mouse.move(x, atThumb - (box.height / 2 - thumbFromEnd) * (i / 8))
      await nextFrame(page)
      await page.waitForTimeout(60)
    }
    await page.waitForTimeout(rest)
    await page.mouse.up()
    // The late part is in (it was asked for at most `delay` ms ago), and the view has stopped.
    await page.waitForTimeout(delay + 400)
    await settled(600)
    const after = await geometry()
    const there = await topQuestion()
    const lateAt = after.top / (after.height - after.view)
    console.log(`parts ${delay} ms late, let go after ${rest} ms: the scrollbar at ${Math.round(lateAt * 100)}%, question ${there} at the top`)
    assert.ok(Math.abs(lateAt - 0.5) < 0.05, 'the view stays where the thumb was let go')
    assert.ok(Math.abs(there / TURNS - lateAt) < 0.1, `the turns there: question ${there}`)
  }
  await app.evaluate(() => { globalThis.partDelay = 0 })
  await page.getByRole('button', { name: 'Jump to the latest' }).click()
  await list.getByText(`Answer ${TURNS - 1},`).waitFor({ timeout: 30_000 })
  await settled()

  const at30 = await dragTo(0.3)
  await shot('chat-full-scrollbar-2-dragged.png')

  // Scrolled up from there, a little at a time as a wheel does, past the start of the part read:
  // what came before is read above it, the view staying on its turn.
  await watch()
  const topRow = () => list.evaluate((el) => {
    const row = [...el.children].find((c) => !c.classList.contains('chat-history-space') && c.offsetTop + c.offsetHeight > el.scrollTop)
    return row ? { text: window.rowName(row), top: Math.round(row.offsetTop - el.scrollTop) } : null
  })
  const { steps, was } = await stepScroll(-1, 'Loading earlier messages')
  assert.ok(steps > 0, `the start of the part read is reached by scrolling: ${steps}`)
  await chat.getByText('Loading earlier messages').waitFor({ state: 'detached', timeout: 30_000 })
  await page.waitForTimeout(300)
  // The row that was at the top, where it is now: the rows above it in view are drawn as they come in.
  const now = await list.evaluate((el, text) => {
    const row = [...el.children].find((c) => !c.classList.contains('chat-history-space') && window.rowName(c) === text)
    return row ? { text, top: Math.round(row.offsetTop - el.scrollTop) } : null
  }, was?.text)
  const upHeld = await mostHeld()
  console.log(`scrolled up ${steps} steps from question ${at30}: the top of the view was "${was?.text.slice(0, 20)}" at ${was?.top} as what came before was read, is "${now?.text.slice(0, 20)}" at ${now?.top}; the main thread's own work at most ${upHeld} ms at a time`)
  assert.equal(now?.text, was?.text, 'the view stays on the turn it was on')
  assert.ok(Math.abs(now.top - was.top) <= 2, `the view stays where it was: ${was.top} then ${now.top}`)
  assert.ok(upHeld < HELD_MAX_MS, `reading what came before held the main thread for ${upHeld} ms`)

  // Further down, past the part read: read there in turn.
  await dragTo(0.7)

  // Scrolled down from there, a little at a time, past the end of the part read: what comes after
  // is read below it, the view staying on its turn.
  await watch()
  const { steps: downSteps, was: wasDown } = await stepScroll(1, 'Loading later messages')
  assert.ok(downSteps > 0, `the end of the part read is reached by scrolling: ${downSteps}`)
  await chat.getByText('Loading later messages').waitFor({ state: 'detached', timeout: 30_000 })
  await page.waitForTimeout(300)
  const nowDown = await topRow()
  const downHeld = await mostHeld()
  console.log(`scrolled down ${downSteps} steps: the top of the view was "${wasDown?.text.slice(0, 20)}" at ${wasDown?.top} as what comes after was read, is "${nowDown?.text.slice(0, 20)}" at ${nowDown?.top}; the main thread's own work at most ${downHeld} ms at a time`)
  assert.equal(nowDown?.text, wasDown?.text, 'the view stays on the turn it was on')
  assert.ok(Math.abs(nowDown.top - wasDown.top) <= 2, `the view stays where it was: ${wasDown.top} then ${nowDown.top}`)
  assert.ok(downHeld < HELD_MAX_MS, `reading what comes after held the main thread for ${downHeld} ms`)

  // Back to the latest.
  await page.getByRole('button', { name: 'Jump to the latest' }).click()
  await list.getByText(`Answer ${TURNS - 1},`).waitFor({ timeout: 30_000 })
  await page.waitForTimeout(500)
  const end = await geometry()
  assert.ok(Math.abs(end.height / whole.height - 1) < 0.1, `the whole length again: ${end.height} px`)
  assert.ok(end.height - end.top - end.view < 60, 'at the end')
  console.log('chat-full-scrollbar: ok')
} finally {
  await app.close()
}
