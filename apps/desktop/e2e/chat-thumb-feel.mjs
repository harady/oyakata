// How a chat feels as its scrollbar's thumb is dragged up and down with the mouse: after each frame
// the page notes where the pointer, the thumb and the rows on screen are. It says how far the thumb
// strays from the pointer, how often what is shown changes as the pointer moves and the longest it
// stands still, how far what is shown is from the thumb's place, the frames with no row (or with a
// large gap) on screen, how long frames take, how long after the pointer rests the rows for its
// place come, and how far the rows and the thumb jump as the button is let go.
// With --record, it saves every frame painted as a video instead (the recording slows the page, so
// its numbers are not given).
//
// No real agent is started: it measures, and passes or fails nothing.
//
//   pnpm build && node e2e/chat-thumb-feel.mjs [--case whole|part] [--out <folder>] [--record] [--width 1100 --height 900] [--scale 2]
//
// whole: a few thousand lines, all of them read. part: some 200 MB, mostly the output of commands,
// of which the chat reads a few megabytes at a time.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { closeSync, mkdirSync, openSync, statSync, writeFileSync, writeSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const { values: opts } = parseArgs({
  options: {
    case: { type: 'string', default: 'part' },
    out: { type: 'string', default: join(resolve(appDir, '../..'), '.scratch', 'thumb-feel') },
    record: { type: 'boolean', default: false },
    width: { type: 'string', default: '1100' },
    height: { type: 'string', default: '900' },
    // The screen's scale: Chromium draws what it scrolls in another way on a dense screen.
    scale: { type: 'string', default: '1' },
  },
})
mkdirSync(opts.out, { recursive: true })
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const FRAME = 1000 / 60

const data = tempFolder('chat-thumb-feel-')
const config = join(data, 'claude-config')
const work = join(data, 'work')
const projects = join(config, 'projects', work.replace(/[^a-zA-Z0-9]/g, '-'))
mkdirSync(work)
mkdirSync(projects, { recursive: true })

// Turns as a long day of work has them: a question, calls with their output, and a reply of a few
// lines to a few screens, with headings, lists, code and tables.
const CASES = { whole: { turns: 220, calls: 3, output: 2_000 }, part: { turns: 700, calls: 12, output: 24_000 } }
const shape = CASES[opts.case]
if (!shape) throw new Error(`No case ${opts.case}`)
const SAY = 'The list reads its rows from the folder, sorts them by name and keeps the ones that match what was typed. '
const reply = (i) => {
  const parts = [`Answer ${i}. ${SAY.repeat(1 + (i % 3))}`]
  if (i % 2) parts.push(`### What changed\n\n${Array.from({ length: 2 + (i % 6) }, (_, k) => `- Item ${k + 1}: ${SAY.slice(0, 40 + ((i * 13 + k * 29) % 60))}`).join('\n')}`)
  if (i % 4 === 1) parts.push('```js\n' + Array.from({ length: 4 + ((i * 7) % 24) }, (_, k) => `const row${k} = list.filter((r) => r.name.includes(query))`).join('\n') + '\n```')
  if (i % 5 === 2) parts.push('| File | Lines | Result |\n| - | - | - |\n' + Array.from({ length: 3 + (i % 12) }, (_, k) => `| part-${k}.ts | ${k * 37} | passed |`).join('\n'))
  if (i % 3 === 0) parts.push(SAY.repeat(2 + (i % 4)))
  return parts.join('\n\n')
}
const id = randomUUID()
const file = join(projects, `${id}.jsonl`)
{
  const fd = openSync(file, 'w')
  const output = 'a line of output the command wrote, long enough to take some room in the file\\n'
  for (let i = 0; i < shape.turns; i++) {
    const lines = [{ type: 'user', uuid: `u${i}`, message: { role: 'user', content: `Question ${i}: ${SAY.repeat(1 + (i % 2))}` } }]
    for (let k = 0; k < shape.calls; k++) {
      lines.push({ type: 'assistant', uuid: `a${i}-${k}`, message: { content: [{ type: 'tool_use', id: `toolu_${i}_${k}`, name: 'Bash', input: { command: `list ${k}`, description: `Look at part ${k}` } }] } })
      lines.push({ type: 'user', uuid: `r${i}-${k}`, message: { content: [{ type: 'tool_result', tool_use_id: `toolu_${i}_${k}`, content: output.repeat(Math.ceil(shape.output / output.length)) }] } })
    }
    lines.push({ type: 'assistant', uuid: `t${i}`, message: { content: [{ type: 'text', text: reply(i) }] } })
    writeSync(fd, lines.map((l) => JSON.stringify(l)).join('\n') + '\n')
  }
  closeSync(fd)
}

// A chat-only session's Claude Code: a stand-in that says nothing.
const script = join(data, 'stand-in.mjs')
writeFileSync(script, `if (process.argv.includes('--version')) { console.log('2.1.351 (Claude Code)'); process.exit(0) }
process.stdin.resume()
`)
writeFileSync(join(data, 'state.json'), JSON.stringify({
  version: 2, chosenPermissions: true, activeWorkbenchId: 'wb',
  workbenches: [{ id: 'wb', name: 'Bench', layout: { kind: 'pane', id: 'p', sessionId: 's-long' } }],
  sessions: [{ id: 's-long', vendor: 'claude', cwd: work, title: 'Long', createdAt: 1, view: 'chat', chatOnly: true, vendorSessionId: id, launch: { permission: 'default' }, chosenPermission: 'default' }],
  settings: { commands: { claude: `node '${script}'` } },
}))

/**
 * Notes, once each frame is laid out, the scroll and the rows on screen (those drawn over the list
 * while the thumb is held, else the list's own): each by its turn and what it is, where it starts in
 * the view, the question it belongs to, and how many pixels of the view no row covers. (Not the pointer: the page hears of none of its moves while the thumb is held.)
 */
function watchFrames() {
  const list = document.querySelector('.chat-list')
  const frames = (window.__frames = [])
  window.__watching = true
  const numbered = (row) => row?.textContent.slice(0, 40).match(/^\s*(?:Question|Answer) (\d+)/)?.[1]
  const turnOf = (row) => {
    for (let at = row; at; at = at.previousElementSibling) if (numbered(at)) return Number(numbered(at))
    for (let at = row; at; at = at.nextElementSibling) if (numbered(at)) return Number(numbered(at))
    return null
  }
  const note = (t) => {
    const view = list.getBoundingClientRect()
    const rows = []
    let covered = 0
    let end = view.top
    let turn = null
    for (const row of (document.querySelector('.chat-peek-rows') ?? list).children) {
      if (row.classList.contains('chat-history-space')) continue
      const box = row.getBoundingClientRect()
      if (box.bottom <= view.top || box.top >= view.bottom || !box.height) continue
      const at = turnOf(row)
      turn ??= at
      rows.push([`${at}/${row.classList[0]}/${row.textContent.slice(0, 12)}`, Math.round((box.top - view.top) * 10) / 10])
      const from = Math.max(view.top, box.top, end)
      const to = Math.min(view.bottom, box.bottom)
      // The gap between two rows is not empty room.
      covered += Math.max(0, to - from) + (box.top - end > 0 && box.top - end <= 12 ? box.top - end : 0)
      end = Math.max(end, to)
    }
    frames.push({ t, top: list.scrollTop, height: list.scrollHeight, view: list.clientHeight, rows, turn, bare: Math.max(0, Math.round(list.clientHeight - covered)) })
  }
  const tick = (t) => {
    const after = new MessageChannel()
    after.port1.onmessage = () => note(t)
    after.port2.postMessage(null)
    if (window.__watching) requestAnimationFrame(tick)
  }
  requestAnimationFrame(tick)
}

const quantile = (xs, q) => {
  if (!xs.length) return 0
  const s = [...xs].sort((a, b) => a - b)
  return s[Math.min(s.length - 1, Math.floor(q * s.length))]
}
const round = (x, d = 10) => Math.round(x * d) / d

/** What the frames of one drag say. `track`: how many pixels the thumb goes from one end to the other. */
function measure(frames, { track, grabbed, from, turns, released, rested, moved }) {
  // Where the pointer was as each frame began.
  let m = 0
  for (const f of frames) {
    while (m + 1 < moved.length && moved[m + 1][0] <= f.t) m++
    f.pointer = moved[m][1]
  }
  const held = frames.filter((f) => f.t <= released && f.t >= moved[0][0])
  const start = held.find((f) => f.t >= from) ?? held[0]
  const part = held.filter((f) => f.t >= from && f.t <= rested)
  const share = (f) => f.top / Math.max(1, f.height - f.view)
  const stray = part.map((f) => Math.abs((share(f) - grabbed.share) * track - (f.pointer - grabbed.pointer)))
  // What is shown changed: other rows, or the same ones elsewhere.
  const same = (a, b) => a.rows.length === b.rows.length && a.rows.every(([row, top], i) => row === b.rows[i][0] && Math.abs(top - b.rows[i][1]) < 1)
  let changes = 0
  let moves = 0
  let still = 0
  let longest = 0
  const steps = []
  for (let i = 1; i < part.length; i++) {
    const moved = part[i].pointer !== part[i - 1].pointer
    const changed = !same(part[i], part[i - 1])
    if (moved) moves++
    if (changed) changes++
    still = changed ? 0 : moved || still ? still + part[i].t - part[i - 1].t : 0
    if (moved) longest = Math.max(longest, still)
    // Rows on both frames: how far they went, against how far the thumb's move would take them.
    const was = new Map(part[i - 1].rows)
    const kept = part[i].rows.find(([row]) => was.has(row))
    if (moved && kept) steps.push({ went: was.get(kept[0]) - kept[1], wanted: part[i].top - part[i - 1].top })
  }
  const seconds = (part.at(-1).t - start.t) / 1000
  const away = part.filter((f) => f.turn !== null).map((f) => Math.abs(f.turn / turns - f.top / f.height) * 100)
  const gaps = part.slice(1).map((f, i) => f.t - part[i].t)
  // From the pointer's last move: the last change of what is shown while held.
  const resting = held.filter((f) => f.t >= rested)
  let settled = rested
  for (let i = 1; i < resting.length; i++) if (!same(resting[i], resting[i - 1])) settled = resting[i].t
  const before = held.at(-1)
  const after = frames.filter((f) => f.t > released + 600)[0] ?? frames.at(-1)
  const kept = before.rows.map(([row, top]) => [top, after.rows.find(([r]) => r === row)?.[1]]).find(([, now]) => now !== undefined)
  return {
    seconds: round(seconds),
    framesWithPointerMoving: moves,
    thumbOffPointerPx: { p95: round(quantile(stray, 0.95)), max: round(Math.max(0, ...stray)) },
    shownChangesPerSecond: round(changes / seconds),
    longestStillMs: Math.round(longest),
    /** Rows that stayed on screen while the pointer moved: how many did not move with it. */
    rowsHeldBack: steps.length ? `${steps.filter((s) => Math.abs(s.wanted) > 4 && Math.abs(s.went - s.wanted) > Math.max(4, Math.abs(s.wanted) / 2)).length} of ${steps.length}` : '-',
    shownAwayFromThumbPercent: { p50: round(quantile(away, 0.5)), p95: round(quantile(away, 0.95)), max: round(Math.max(0, ...away)) },
    framesWithNoRow: part.filter((f) => !f.rows.length).length,
    framesWithGap: part.filter((f) => f.rows.length && f.bare > f.view * 0.15).length,
    frameMs: { p50: round(quantile(gaps, 0.5)), p95: round(quantile(gaps, 0.95)), max: round(Math.max(0, ...gaps)), over33: gaps.filter((g) => g > 33.4).length },
    settledAfterRestMs: Math.round(settled - rested),
    letGo: { rowsMovedPx: kept ? round(Math.abs(kept[0] - kept[1])) : 'other rows', thumbMovedPx: round(Math.abs(share(after) - share(before)) * track) },
  }
}

const app = await electron.launch({ executablePath: electronPath, args: [appDir, `--force-device-scale-factor=${opts.scale}`], env: {
  ...process.env, OYAKATA_USER_DATA: data, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_CLI_URL: '', OYAKATA_SESSION_ID: '', CLAUDE_CONFIG_DIR: config,
} })
const results = {}
try {
  const page = await app.firstWindow()
  await app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0].setContentSize(w, h), [Number(opts.width), Number(opts.height)])
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  const list = page.locator('.pane .chat .chat-list')
  await list.getByText(`Answer ${shape.turns - 1}.`).waitFor({ timeout: 60_000 })
  await page.locator('.chat').getByText('Loading the conversation').waitFor({ state: 'detached', timeout: 60_000 })
  await sleep(3000)
  const box = await list.boundingBox()
  const column = await list.evaluate((el) => [...el.children].at(-1).getBoundingClientRect().left)
  const x = box.x + box.width - 6
  const now = () => page.evaluate(() => performance.now())
  const at = () => list.evaluate((el) => ({ share: el.scrollTop / Math.max(1, el.scrollHeight - el.clientHeight), height: el.scrollHeight, view: el.clientHeight, top: el.scrollTop }))
  const tall = await at()
  console.log(`${opts.case}: ${Math.round(statSync(file).size / 1048576)} MB, ${shape.turns} turns, the list ${tall.height} px tall in a view of ${tall.view}`)

  // How far the thumb goes from one end of the track to the other, from a drag up and back.
  const grab = async () => {
    for (let up = 6; up <= 60; up += 4) {
      const y = box.y + box.height - up
      const was = (await at()).top
      await page.mouse.move(x, y)
      await page.mouse.down()
      await page.mouse.move(x, y - 6)
      await sleep(150)
      // A press on the arrow moves it a line; on the thumb, a drag moves it far.
      if (was - (await at()).top > 400 || (was - (await at()).top) / was > 0.004) return y - 6
      await page.mouse.up()
    }
    throw new Error('The thumb is not where it was looked for')
  }
  const toEnd = async () => {
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    const button = page.getByRole('button', { name: 'Jump to the latest' })
    if (await button.count()) await button.first().click()
    await list.getByText(`Answer ${shape.turns - 1}.`).waitFor({ timeout: 30_000 })
    await sleep(1200)
  }
  const y0 = await grab()
  const steps = [await at()]
  for (let i = 1; i <= 30; i++) {
    await page.mouse.move(x, y0 - i * 10)
    await sleep(50)
    steps.push(await at())
  }
  await page.mouse.up()
  // By the middle step: one the browser drops (the list's height changed under the thumb) is told of instead.
  const track = 10 / quantile(steps.slice(1).map((s, i) => steps[i].share - s.share), 0.5)
  const strayed = steps.map((s, i) => Math.round((steps[0].share - s.share) * track - i * 10))
  console.log(`the first drag, off the pointer at each step: ${strayed.join(' ')}; the list ${[...new Set(steps.map((s) => `${s.height}/${s.view}`))].join(', ')} px tall`)
  console.log(`the thumb goes ${Math.round(track)} px: ${Math.round((tall.height - tall.view) / track)} px of the conversation for each`)

  if (opts.record) {
    await app.evaluate(({ BrowserWindow }) => {
      const contents = BrowserWindow.getAllWindows()[0].webContents
      globalThis.__recorded = []
      contents.beginFrameSubscription(false, (image) => globalThis.__recorded.push([performance.now(), image.toJPEG(80)]))
    })
  }

  // The frames as painted, which the page itself cannot tell: how much of the view shows the faint
  // lines of the room where rows are not drawn (see .chat-history-space), by the bars down its left.
  const watchPainted = () => app.evaluate(({ BrowserWindow }, { left, top, height, scale }) => {
    const contents = BrowserWindow.getAllWindows()[0].webContents
    const painted = (globalThis.__painted = [])
    contents.beginFrameSubscription(false, (image) => {
      const { width } = image.getSize()
      const pixels = image.getBitmap()
      const x = Math.round((left + 4) * scale)
      const from = Math.round(top * scale)
      const to = Math.round((top + height) * scale)
      let bars = 0
      let run = 1
      for (let y = from + 1; y <= to; y++) {
        const same = y < to && pixels.readUInt32LE((y * width + x) * 4) === pixels.readUInt32LE(((y - 1) * width + x) * 4)
        if (same) run++
        else {
          if (Math.abs(run - 10 * scale) <= 1) bars++
          run = 1
        }
      }
      // Three bars to 96 px of room.
      painted.push([Date.now(), Math.min(1, (bars * 32) / height)])
    })
  }, { left: column, top: box.y, height: box.height, scale: Number(opts.scale) })
  const paintedSince = (from, to) => app.evaluate(({ BrowserWindow }, [from, to]) => {
    BrowserWindow.getAllWindows()[0].webContents.endFrameSubscription()
    return globalThis.__painted.filter(([t]) => t >= from && t <= to)
  }, [from, to])

  /** The pointer's place at each frame of a drag, from where the thumb was taken (up is less). */
  const room = box.height - 80
  const DRAGS = {
    // A pixel every other frame: looking for a place.
    slow: (from) => [...Array(120).keys()].map((i) => from - room * 0.3 - Math.floor(i / 2)).concat([...Array(60).keys()].map((i) => from - room * 0.3 - 60 + Math.floor(i / 2))),
    // Up through the whole conversation and back, at a hand's pace.
    steady: (from) => [...Array(180).keys()].map((i) => from - (room * i) / 180).concat([...Array(180).keys()].map((i) => from - room + (room * 0.6 * i) / 180)),
    // Up and down in large strokes.
    fast: (from) => [...Array(240).keys()].map((i) => from - room * (0.5 - 0.42 * Math.cos((i / 40) * Math.PI))),
  }
  for (const [name, path] of Object.entries(DRAGS)) {
    await toEnd()
    await page.evaluate(watchFrames)
    const taken = await grab()
    await sleep(300)
    const grabbed = { ...(await at()), pointer: taken }
    // The page's clock against this one's: the closest of a few asks.
    const clock = []
    for (let i = 0; i < 9; i++) {
      const asked = performance.now()
      const told = await now()
      clock.push([performance.now() - asked, told - (asked + performance.now()) / 2])
    }
    const ahead = clock.sort((p, q) => p[0] - q[0])[0][1]
    const moved = [[performance.now() + ahead, taken]]
    const ys = path(taken)
    // To where the drag starts, and a moment there.
    await page.mouse.move(x, ys[0], { steps: 6 })
    moved.push([performance.now() + ahead, ys[0]])
    await sleep(1500)
    if (!opts.record) await watchPainted()
    const from = await now()
    const begun = Date.now()
    const started = performance.now()
    for (let i = 0; i < ys.length; i++) {
      moved.push([performance.now() + ahead, ys[i]])
      await page.mouse.move(x, ys[i])
      const wait = started + (i + 1) * FRAME - performance.now()
      if (wait > 1) await sleep(wait - 1)
      while (performance.now() < started + (i + 1) * FRAME);
    }
    const rested = await now()
    const painted = opts.record ? [] : await paintedSince(begun, Date.now())
    await sleep(1500)
    const released = await now()
    await page.mouse.up()
    await sleep(1500)
    const frames = await page.evaluate(() => {
      window.__watching = false
      return window.__frames
    })
    const about = { track, grabbed, from, turns: shape.turns, released, rested, moved }
    writeFileSync(join(opts.out, `${opts.case}-${name}.json`), JSON.stringify({ about, frames }))
    results[name] = { ...measure(frames, about), painted: { frames: painted.length, mostlyFaintLines: painted.filter(([, share]) => share > 0.4).length } }
  }

  if (opts.record) {
    const count = await app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()[0].webContents.endFrameSubscription()
      return globalThis.__recorded.length
    })
    const shots = join(opts.out, `${opts.case}-frames`)
    mkdirSync(shots, { recursive: true })
    const lines = []
    for (let i = 0; i < count; i += 50) {
      const part = await app.evaluate((_, [from, to]) => globalThis.__recorded.slice(from, to).map(([t, jpeg]) => [t, jpeg.toString('base64')]), [i, i + 50])
      for (const [j, [t, b64]] of part.entries()) {
        const name = `f${String(i + j).padStart(5, '0')}.jpg`
        writeFileSync(join(shots, name), Buffer.from(b64, 'base64'))
        lines.push([name, t])
      }
    }
    // Each frame shown for as long as it was on screen.
    const listed = lines.map(([name, t], k) => `file '${name}'\nduration ${(((lines[k + 1]?.[1] ?? t + FRAME) - t) / 1000).toFixed(4)}`).join('\n')
    writeFileSync(join(shots, 'frames.txt'), listed + `\nfile '${lines.at(-1)[0]}'\n`)
    const video = join(opts.out, `${opts.case}.mp4`)
    const made = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', join(shots, 'frames.txt'), '-vf', 'fps=60,format=yuv420p', video], { windowsHide: true })
    console.log(made.status === 0 ? `Recorded ${count} frames: ${video}` : `ffmpeg failed: ${made.stderr}`)
  }
} finally {
  await app.close().catch(() => {})
}
if (!opts.record) {
  writeFileSync(join(opts.out, `${opts.case}.json`), JSON.stringify(results, null, 2))
  console.log(JSON.stringify(results, null, 2))
}
