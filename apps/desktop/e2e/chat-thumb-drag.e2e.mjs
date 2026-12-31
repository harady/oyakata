// The chat's scrollbar thumb dragged up fast with the mouse stays under the pointer: while it is
// held, the view is not put anywhere by the app (rows drawn as it passes turn out taller or shorter
// than estimated, and keeping the block read in place would move the thumb away from the pointer).
// At every step the turns at the thumb's place are shown, the further up the earlier, and both ends
// are reached. Let go, the rows shown stay where they are, and the view keeps to what is read there
// again. A press on the track beside the thumb goes a page, as anywhere. Held at the end as replies come
// in, the thumb stays there, and the end is followed once it is let go.
//
//   pnpm build && node e2e/chat-thumb-drag.e2e.mjs
import assert from 'node:assert/strict'
import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { randomUUID } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { dragThumb, nextFrame } from './dragThumb.mjs'
import { tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const TURNS = 700

/** Drags the thumb of a conversation whose answers are `answer(i)`. */
async function dragged(name, answer) {
  const userData = tempFolder('chat-thumb-drag-')
  const config = join(userData, 'claude-config')
  const work = join(userData, 'work')
  const projects = join(config, 'projects', work.replace(/[^a-zA-Z0-9]/g, '-'))
  mkdirSync(work)
  mkdirSync(projects, { recursive: true })

  const lines = []
  const line = (o) => lines.push(JSON.stringify(o))
  for (let i = 0; i < TURNS; i++) {
    line({ type: 'user', uuid: `u${i}`, message: { role: 'user', content: `Question ${i}` } })
    line({ type: 'assistant', uuid: `t${i}`, message: { content: [{ type: 'text', text: `Answer ${i}.\n\n` + answer(i) }] } })
  }
  const big = randomUUID()
  writeFileSync(join(projects, `${big}.jsonl`), lines.join('\n') + '\n')

  // A chat-only session's Claude Code: a stand-in that says nothing until it is written to, then one
  // reply after another, each a piece at a time and then whole in the conversation's file.
  const script = join(userData, 'stand-in.mjs')
  writeFileSync(script, `import { appendFileSync } from 'node:fs'
if (process.argv.includes('--version')) { console.log('2.1.337 (Claude Code)'); process.exit(0) }
const out = (o) => process.stdout.write(JSON.stringify({ session_id: ${JSON.stringify(big)}, ...o }) + '\\n')
const record = (type, uuid, content) => appendFileSync(${JSON.stringify(join(projects, `${big}.jsonl`))}, JSON.stringify({ type, uuid, message: { role: type, content } }) + '\\n')
const answer = async (message) => {
  record('user', 'asked', message.content)
  for (let i = 0; i < 20; i++) {
    const content = [{ type: 'text', text: 'Reply ' + i + '.' + '\\n\\nA line of the reply as it is written.'.repeat(4) }]
    out({ type: 'stream_event', event: { type: 'message_start', message: { id: 'msg_' + i } } })
    for (const text of content[0].text.match(/.{1,16}/gs)) {
      out({ type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } } })
      await new Promise((r) => setTimeout(r, 40))
    }
    record('assistant', 'reply' + i, content)
    out({ type: 'assistant', parent_tool_use_id: null, message: { id: 'msg_' + i, role: 'assistant', content } })
  }
  out({ type: 'result', subtype: 'success', is_error: false, terminal_reason: 'completed' })
}
let rest = ''
process.stdin.setEncoding('utf8').on('data', (d) => {
  rest += d
  for (let i; (i = rest.indexOf('\\n')) >= 0; rest = rest.slice(i + 1)) {
    const m = JSON.parse(rest.slice(0, i))
    if (m.type === 'control_request') out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: m.request.subtype === 'initialize' ? { commands: [], models: [] } : {} } })
    if (m.type === 'user') void answer(m.message)
  }
})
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

  try {
    const page = await app.firstWindow()
    const list = page.locator('.pane .chat .chat-list')
    await list.getByText(`Answer ${TURNS - 1}.`).waitFor({ timeout: 60_000 })
    await page.waitForTimeout(1000)
    const box = await list.boundingBox()
    const x = box.x + box.width - 6
    const geometry = () => list.evaluate((el) => ({ top: el.scrollTop, height: el.scrollHeight, view: el.clientHeight }))
    // The rows on screen, by the turn each is of, and how far down the view each starts: those drawn
    // over the list while its thumb is held, else the list's own. `covered`: none of the view is bare.
    const shown = () => list.evaluate((el) => {
      const over = el.closest('.chat').querySelector('.chat-peek-rows')
      const view = el.getBoundingClientRect()
      const rows = []
      let turn = -1
      for (const row of (over ?? el).children) {
        if (row.classList.contains('chat-history-space')) continue
        const text = row.textContent.slice(0, 40)
        turn = Number(text.match(/(?:Question|Answer) (\d+)/)?.[1] ?? turn)
        const { top, bottom } = row.getBoundingClientRect()
        if (bottom > view.top + 1 && top < view.bottom - 1) rows.push({ turn, name: text, top: top - view.top, bottom: bottom - view.top })
      }
      const bare = rows.slice(1).some((row, i) => row.top - rows[i].bottom > 60) || !rows.length || rows[0].top > 60 || rows.at(-1).bottom < el.clientHeight - 120
      return { over: !!over, rows, covered: !bare }
    })
    // The times the app itself puts the view somewhere.
    await list.evaluate((el) => {
      const own = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollTop')
      window.puts = 0
      Object.defineProperty(el, 'scrollTop', { configurable: true, get() { return own.get.call(this) }, set(v) { window.puts++; own.set.call(this, v) } })
    })
    // The thumb is at the bottom of the track; above the arrow, if there is one.
    let from = null
    for (let up = 6; up <= 40 && from === null; up += 6) {
      const y = box.y + box.height - up
      const was = (await geometry()).top
      await page.mouse.move(x, y)
      await page.mouse.down()
      await page.mouse.move(x, y - 4)
      await page.waitForTimeout(150)
      const now = (await geometry()).top
      // A press on the arrow moves it a line; on the thumb, a drag moves it far.
      if (was - now > 200) from = y - 4
      else await page.mouse.up()
    }
    assert.ok(from !== null, 'the thumb is taken hold of')
    await page.evaluate(() => (window.puts = 0))
    const start = await geometry()
    let y = from
    const seen = []
    const turns = []
    for (let i = 0; i < 12; i++) {
      y -= box.height / 20
      await page.mouse.move(x, y)
      await nextFrame(page)
      await page.waitForTimeout(60)
      const g = await geometry()
      const at = g.top / (g.height - g.view)
      seen.push(Math.round(at * 100))
      const { rows, covered } = await shown()
      assert.ok(covered, `rows fill the view with the thumb at ${Math.round(at * 100)}%: ${JSON.stringify(rows)}`)
      turns.push(rows[0].turn)
      assert.ok(Math.abs(rows[0].turn / TURNS - at) < 0.08, `the turns at the thumb's place: turn ${rows[0].turn} of ${TURNS} at ${Math.round(at * 100)}%`)
    }
    assert.deepEqual(turns, [...turns].sort((a, b) => b - a), 'the further up, the earlier the turns')
    await page.waitForTimeout(600)
    const held = await geometry()
    const puts = await page.evaluate(() => window.puts)
    // Where the pointer has gone to, as a part of the track, from where it was at the end.
    const moved = (from - y) / box.height
    const went = (start.top - held.top) / (held.height - held.view)
    console.log(`${name}: pointer up ${Math.round(moved * 100)}% of the list, view up ${Math.round(went * 100)}%; on the way ${seen.join(' ')}; put by the app ${puts} times while held`)
    assert.equal(puts, 0, 'the app does not move the view while the thumb is held')
    assert.ok(Math.abs(went - moved) < 0.1, 'the view is where the pointer is')
    assert.equal(held.height, start.height, 'the list stays as tall as it was')
    const before = await shown()
    await page.mouse.up()
    await page.waitForTimeout(600)
    const let_ = await geometry()
    const after_ = await shown()
    const thumbMoved = Math.abs(let_.top / (let_.height - let_.view) - held.top / (held.height - held.view)) * box.height
    console.log(`${name}: let go, the first row ${JSON.stringify(before.rows[0].name)} at ${before.rows[0].top} is at ${after_.rows.find((r) => r.name === before.rows[0].name)?.top}, the thumb ${thumbMoved.toFixed(1)} px from where it was`)
    assert.ok(before.over && !after_.over, 'the list itself is seen again')
    for (const row of before.rows) {
      const now = after_.rows.find((r) => r.name === row.name)
      assert.ok(now && Math.abs(now.top - row.top) <= 1, `let go, the rows stay: "${row.name}" at ${row.top}, then ${now?.top}`)
    }
    assert.ok(thumbMoved < 12, `let go, the thumb stays: ${thumbMoved} px`)
    // Let go with the thumb still moving: the last it moved by counts too.
    const track = (moved * box.height) / went
    for (const by of [-70, 90]) {
      const was = await geometry()
      await page.mouse.move(x, y)
      await page.mouse.down()
      await page.mouse.move(x, y + by / 2)
      await nextFrame(page)
      await page.mouse.move(x, y + by)
      await page.mouse.up()
      y += by
      await page.waitForTimeout(600)
      const now = await geometry()
      const at = now.top / (now.height - now.view)
      const thumb = (at - was.top / (was.height - was.view)) * track
      const { over, rows } = await shown()
      console.log(`${name}: let go while moving ${by} px, the thumb went ${thumb.toFixed(1)} px`)
      assert.ok(!over && Math.abs(thumb - by) < 12, `let go while moving ${by} px, the thumb went ${thumb} px`)
      assert.ok(Math.abs(rows[0].turn / TURNS - at) < 0.08, `with the turns there: turn ${rows[0].turn} at ${Math.round(at * 100)}%`)
    }
    // The same with the last of the drag not told to the page yet as the button is let go.
    await page.mouse.move(x, y)
    await page.mouse.down()
    await dragThumb(page, x, y, y - 20, 3)
    await page.waitForTimeout(200)
    const wanted = await list.evaluate((el) => {
      el.scrollTop += Math.round(el.scrollHeight / 20)
      const to = el.scrollTop
      window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
      return to / (el.scrollHeight - el.clientHeight)
    })
    await page.waitForTimeout(500)
    await page.mouse.up()
    const ended = await geometry()
    const endedAt = ended.top / (ended.height - ended.view)
    console.log(`${name}: let go before the last of a drag was heard of: at ${(wanted * 100).toFixed(1)}%, then ${(endedAt * 100).toFixed(1)}%`)
    assert.ok(Math.abs(endedAt - wanted) * track < 12, 'let go before the last of the drag was heard of, the view is where it ended')
    assert.ok(Math.abs((await shown()).rows[0].turn / TURNS - endedAt) < 0.08, 'with the turns there')
    y = from - (start.top / (start.height - start.view) - endedAt) * track
    // Taken away from the pointer, with no button heard to be let go: the list is seen again, where it was.
    await page.mouse.move(x, y)
    await page.mouse.down()
    await dragThumb(page, x, y, y - 30, 3)
    await page.waitForTimeout(200)
    const taken = await shown()
    await page.evaluate(() => window.dispatchEvent(new PointerEvent('pointercancel', { bubbles: true })))
    await page.waitForTimeout(300)
    const back = await shown()
    assert.ok(taken.over && !back.over, 'a cancelled drag leaves nothing over the list')
    assert.ok(Math.abs(back.rows.find((r) => r.name === taken.rows[0].name)?.top - taken.rows[0].top) <= 1, 'and the rows where they were')
    await page.mouse.up()
    y -= 30
    // Both ends: the first question at the top, and back at the bottom the end is followed again.
    await page.mouse.move(x, y)
    await page.mouse.down()
    await dragThumb(page, x, y, box.y - 40, 6)
    await page.waitForTimeout(200)
    const first = (await shown()).rows[0]
    assert.ok(first.name.includes('Question 0') && first.top >= 0 && first.top < 60, `the top is reached: ${JSON.stringify(first)}`)
    await dragThumb(page, x, box.y - 40, box.y + box.height + 40, 6)
    await page.waitForTimeout(200)
    const last = (await shown()).rows.at(-1)
    assert.ok(last.turn === TURNS - 1 && last.bottom <= box.height + 1, `the end is reached: ${JSON.stringify(last)}`)
    await page.mouse.up()
    await page.waitForTimeout(400)
    assert.equal(await page.getByRole('button', { name: 'Jump to the latest' }).count(), 0, 'let go at the end, the end is followed')
    // A press on the track goes a page up, let go at once, as a click is: the rows go down by that.
    await page.mouse.move(x, box.y + box.height * 0.3)
    let paged
    const pages = []
    // What was read in, and how tall the rows were, before and after each press: for a press that goes
    // short, to see what changed meanwhile.
    const loaded = () => list.evaluate((el) => {
      const rows = [...el.children]
      const space = rows.filter((row) => row.classList.contains('chat-history-space')).map((row) => Math.round(row.getBoundingClientRect().height))
      const turns = rows.map((row) => Number(row.textContent.slice(0, 40).match(/(?:Question|Answer) (\d+)/)?.[1])).filter((n) => !Number.isNaN(n))
      return { top: Math.round(el.scrollTop), height: el.scrollHeight, rows: rows.length, space, turns: turns.length ? [turns[0], turns.at(-1)] : [],
        tall: rows.slice(0, 8).map((row) => Math.round(row.getBoundingClientRect().height)), puts: window.puts }
    })
    const presses = []
    for (let press = 0; press < 5; press++) {
      const was = await shown()
      const before = await loaded()
      await page.mouse.down()
      await page.waitForTimeout(60)
      await page.mouse.up()
      await page.waitForTimeout(600)
      const now = await shown()
      const row = now.rows.find((r) => r.name === was.rows[0].name)
      pages.push(row ? Math.round(row.top - was.rows[0].top) : null)
      presses.push({ px: pages.at(-1), first: was.rows[0].name, before, after: await loaded() })
      assert.ok(now.covered, `rows fill the view after a press on the track: ${JSON.stringify(now.rows)}`)
      paged = await geometry()
    }
    console.log(`${name}: presses on the track go ${pages.join(', ')} px up, of a view of ${paged.view}`)
    // A page is seven eighths of the view; on a Mac, all but 40 pixels of it where that is more.
    const aPage = Math.max(paged.view * 0.875, process.platform === 'darwin' ? paged.view - 40 : 0)
    assert.ok(pages.every((px) => px !== null && Math.abs(px - aPage) < paged.view * 0.05), `a press on the track goes a page: ${JSON.stringify(presses)}`)
    // Let go: the block read is kept in place again as before (scrolled by a wheel, it goes on).
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await page.mouse.wheel(0, -300)
    await page.waitForTimeout(400)
    const after = await geometry()
    assert.ok(after.top < paged.top, 'the wheel scrolls on from there')
    // Held at the end as replies come in: each ends as a piece being written and comes back from the
    // file, the list shorter in between. The view stays at the end, and follows it once let go.
    const written = page.locator('.composer textarea')
    await written.fill('Go on')
    await written.press('Enter')
    await list.getByText('Reply 0.').waitFor({ timeout: 20_000 })
    await page.waitForTimeout(300)
    const now = await list.boundingBox()
    const end = now.y + now.height
    const thumb = from + 4 + end - (box.y + box.height)
    await page.mouse.move(x, thumb)
    await page.mouse.down()
    await dragThumb(page, x, thumb, thumb - 60, 3)
    const up = await geometry()
    assert.ok(up.height - up.view - up.top > 1000, 'the thumb is taken hold of as a reply comes in')
    await dragThumb(page, x, thumb - 60, end + 40, 4)
    let short = 0
    for (let i = 0; i < 200 && !(await list.getByText('Reply 8.').count()); i++) {
      const g = await geometry()
      short = Math.max(short, g.height - g.view - g.top)
      await page.waitForTimeout(50)
    }
    await page.mouse.up()
    await list.getByText('Reply 12.').waitFor({ timeout: 20_000 })
    // What comes is glided to: now and then the view is a few lines from the end.
    let followed = Infinity
    for (let i = 0; i < 40 && followed >= 60; i++) {
      const g = await geometry()
      followed = Math.min(followed, g.height - g.view - g.top)
      await page.waitForTimeout(50)
    }
    console.log(`${name}: held at the end as replies come in, ${Math.round(short)} px from it at most; let go, ${Math.round(followed)} px from it`)
    assert.ok(short <= 1, 'held at the end as replies come in, the thumb stays there')
    assert.equal(await page.getByRole('button', { name: 'Jump to the latest' }).count(), 0, 'let go there, the end is followed')
    assert.ok(followed < 60, 'and what comes next is in view')
  } finally {
    await app.close().catch(() => {})
  }
}

// Rows lower than estimated (blocks of code, short lists), then rows taller (tables).
await dragged('code and lists', (i) => (i % 3 ? '```\n' + 'a line of code\n'.repeat((i * 7) % 40) + '```' : '- item\n'.repeat((i * 5) % 13)))
await dragged('tables', (i) => '| a | b |\n| - | - |\n' + '| 1 | 2 |\n'.repeat(10 + (i % 30)))
console.log('all passed')
