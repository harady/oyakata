// How smoothly a chat follows a reply as it streams in: a stand-in Claude Code plays the text of a
// real reply back as it came (e2e/fixtures/streamed-reply.json, or --trace), twice, and the page
// notes on every frame where the conversation is on screen. It says how often the view moved, how
// far each time, whether it went back down, how long frames took, how far the last line strayed
// from the bottom, and the jump as the reply turns into the message at the end of the turn.
// With --record, it saves every frame drawn as a video instead (the recording slows the page, so
// its numbers are not given).
//
// No real agent is started, and it takes no turn among the checks: it measures, and passes or fails nothing.
//
//   pnpm build && node e2e/chat-streaming-scroll.mjs [--trace <file>] [--out <folder>] [--record] [--width 1100 --height 760]

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { spawnSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const { values: opts } = parseArgs({
  options: {
    trace: { type: 'string', default: join(appDir, 'e2e', 'fixtures', 'streamed-reply.json') },
    out: { type: 'string', default: join(resolve(appDir, '../..'), '.scratch', 'streaming-scroll') },
    record: { type: 'boolean', default: false },
    width: { type: 'string', default: '1100' },
    height: { type: 'string', default: '760' },
  },
})
mkdirSync(opts.out, { recursive: true })
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const pathKey = Object.keys(process.env).find((k) => k.toUpperCase() === 'PATH') ?? 'PATH'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const until = async (test, ms = 60_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) if (await test()) return true
  return false
}

const data = tempFolder()
const work = join(data, 'work')
mkdirSync(work, { recursive: true })
const trace = JSON.parse(readFileSync(opts.trace, 'utf8'))
writeFileSync(join(data, 'trace.json'), JSON.stringify(trace.deltas))

/**
 * Claude Code in its stream mode: each message is answered with the reply of the trace, played as
 * it came, and written to its conversation's file (named to the app by its hooks) as Claude Code
 * does, so the reply turns into the message read from there at the end of the turn.
 */
writeFileSync(join(data, 'stand-in.mjs'), `import { appendFileSync, mkdirSync, readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
const args = process.argv.slice(2)
const log = (what) => appendFileSync(${JSON.stringify(join(data, 'stand-in.log'))}, what + '\\n')
process.on('uncaughtException', (err) => { log(String(err?.stack ?? err)); process.exit(1) })
if (args[0] === 'auth' || args.includes('--version')) {
  console.log(args[0] === 'auth' ? '{"loggedIn":true}' : '2.1.351 (Claude Code)')
  process.exit(0)
}
const value = (flag) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined)
const id = value('--session-id') ?? value('--resume') ?? randomUUID()
const dir = join(process.env.CLAUDE_CONFIG_DIR, 'projects', 'stream-project')
mkdirSync(dir, { recursive: true })
const file = join(dir, id + '.jsonl')
const hooks = (() => {
  try {
    return JSON.parse(readFileSync(value('--settings'), 'utf8')).hooks ?? {}
  } catch {
    return {}
  }
})()
const hook = (name, more = {}) => {
  const url = hooks[name]?.[0]?.hooks?.[0]?.url
  if (!url) return Promise.resolve()
  return fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ hook_event_name: name, session_id: id, transcript_path: file, ...more }) }).catch(() => {})
}
let last = null
const record = (type, content) => {
  const uuid = randomUUID()
  appendFileSync(file, JSON.stringify({ type, uuid, parentUuid: last, sessionId: id, timestamp: new Date().toISOString(), message: { role: type, content } }) + '\\n')
  last = uuid
}
const deltas = JSON.parse(readFileSync(${JSON.stringify(join(data, 'trace.json'))}, 'utf8'))
const out = (o) => process.stdout.write(JSON.stringify({ session_id: id, ...o }) + '\\n')
out({ type: 'system', subtype: 'init', model: 'stand-in', permissionMode: 'default', slash_commands: [] })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const answer = async (m) => {
  record('user', m.message.content)
  await hook('UserPromptSubmit', { prompt: m.message.content.map((c) => c.text ?? '').join('') })
  const mid = 'msg_' + randomUUID()
  await sleep(400)
  out({ type: 'stream_event', event: { type: 'message_start', message: { id: mid } } })
  const start = performance.now()
  for (const [at, text] of deltas) {
    const wait = start + at - performance.now()
    if (wait > 0) await sleep(wait)
    out({ type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } } })
  }
  const text = deltas.map(([, t]) => t).join('')
  record('assistant', [{ type: 'text', text }])
  out({ type: 'assistant', parent_tool_use_id: null, message: { id: mid, model: 'stand-in', role: 'assistant', content: [{ type: 'text', text }] } })
  out({ type: 'result', subtype: 'success', is_error: false, terminal_reason: 'completed' })
  await hook('Stop')
}
let rest = ''
let turns = Promise.resolve()
process.stdin.setEncoding('utf8').on('data', (d) => {
  rest += d
  for (let i; (i = rest.indexOf('\\n')) >= 0; ) {
    const m = JSON.parse(rest.slice(0, i))
    rest = rest.slice(i + 1)
    if (m.type === 'control_request') out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: m.request.subtype === 'initialize' ? { commands: [], models: [] } : {} } })
    if (m.type === 'user') turns = turns.then(() => answer(m))
  }
})
`)

writeFileSync(join(data, 'state.json'), JSON.stringify({
  version: 2,
  chosenPermissions: true,
  sessions: [{ id: 's_chat', vendor: 'claude', title: 'Streaming', view: 'chat', chatOnly: true, cwd: work, createdAt: 1 }],
  workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_0', sessionId: 's_chat' } }],
  activeWorkbenchId: 'wb_main',
  settings: { commands: { claude: `node "${join(data, 'stand-in.mjs')}"` } },
}))

/**
 * Notes, on each frame, where the reply being written starts (it grows at its end, so its start
 * moves only as the view does) and how far the last of the conversation ends from the bottom.
 */
function watchFrames() {
  const list = document.querySelector('.chat-list')
  const frames = []
  window.__frames = frames
  window.__watching = true
  let shown = null
  const tick = (t) => {
    const box = list.getBoundingClientRect()
    const reply = list.querySelector('.chat-streaming')
    const blocks = [...list.children].filter((el) => !el.classList.contains('chat-history-space') && el.getBoundingClientRect().height > 0)
    const last = blocks.at(-1)
    // Another reply block (or none): not a move of the view.
    const anew = reply !== shown
    shown = reply
    frames.push([t, reply ? reply.getBoundingClientRect().top - box.top : null, last ? box.bottom - last.getBoundingClientRect().bottom : 0, reply ? 1 : 0, anew ? 1 : 0])
    if (window.__watching) requestAnimationFrame(tick)
  }
  requestAnimationFrame(tick)
}

const quantile = (xs, q) => {
  if (!xs.length) return 0
  const s = [...xs].sort((a, b) => a - b)
  return s[Math.min(s.length - 1, Math.floor(q * s.length))]
}
const round = (x) => Math.round(x * 10) / 10

/** What the frames of one turn say: while the reply streams, and as it ends. */
function measure(frames) {
  const first = frames.findIndex((f) => f[3] > 0)
  let endAt = frames.length - 1
  for (let i = frames.length - 1; i > first; i--) if (frames[i][3] > 0) { endAt = i + 1; break }
  const streaming = frames.slice(first, endAt + 1)
  const moves = []
  const back = []
  const gapSteps = []
  for (let i = 1; i < streaming.length; i++) {
    if (streaming[i][4] || streaming[i][1] === null || streaming[i - 1][1] === null) continue
    const dy = streaming[i - 1][1] - streaming[i][1]
    if (dy > 0.5) moves.push(dy)
    if (dy < -0.5) back.push(-dy)
    gapSteps.push(Math.abs(streaming[i][2] - streaming[i - 1][2]))
  }
  const intervals = streaming.slice(1).map((f, i) => f[0] - streaming[i][0])
  const seconds = (streaming.at(-1)[0] - streaming[0][0]) / 1000
  // From the last frame of the reply being written to 1.5 s after it.
  const stop = frames.findIndex((f) => f[0] > frames[endAt][0] + 1500)
  const after = frames.slice(endAt - 1, stop < 0 ? frames.length : stop)
  let endJump = 0
  // What is seen of it: the end of the conversation against the bottom of the view.
  for (let i = 1; i < after.length; i++) endJump = Math.max(endJump, Math.abs(after[i - 1][2] - after[i][2]))
  return {
    seconds: round(seconds),
    frames: streaming.length,
    movesPerSecond: round(moves.length / seconds),
    jumpPx: { p50: round(quantile(moves, 0.5)), p95: round(quantile(moves, 0.95)), max: round(Math.max(0, ...moves)) },
    jumpsOver30px: moves.filter((d) => d > 30).length,
    backDown: { count: back.length, maxPx: round(Math.max(0, ...back)) },
    frameMs: { p50: round(quantile(intervals, 0.5)), p95: round(quantile(intervals, 0.95)), max: round(Math.max(0, ...intervals)), over33: intervals.filter((x) => x > 33.4).length },
    // How far the end of the reply moves against the bottom of the view from one frame to the next.
    lastLineStepPx: { p95: round(quantile(gapSteps, 0.95)), max: round(Math.max(0, ...gapSteps)) },
    turnEndJumpPx: round(endJump),
  }
}

const app = await electron.launch({
  executablePath: electronPath,
  args: [appDir],
  env: { ...process.env, OYAKATA_USER_DATA: data, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_TRUST_ALL_FOLDERS: '1', CLAUDE_CONFIG_DIR: join(data, 'claude-home'), [pathKey]: process.env[pathKey] ?? '' },
})
const results = []
try {
  const page = await app.firstWindow()
  await app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0].setContentSize(w, h), [Number(opts.width), Number(opts.height)])
  // As on a computer that does not ask for less motion: the newest words fade in.
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  const box = page.locator('.composer textarea')
  await box.waitFor({ timeout: 60_000 })
  if (!(await until(async () => (await page.locator('.chat-empty', { hasText: 'No messages yet' }).count()) > 0))) throw new Error('The chat did not get ready')
  const shots = join(opts.out, 'frames')
  if (opts.record) {
    mkdirSync(shots, { recursive: true })
    await app.evaluate(({ BrowserWindow }) => {
      const contents = BrowserWindow.getAllWindows()[0].webContents
      globalThis.__recorded = []
      contents.beginFrameSubscription(false, (image) => globalThis.__recorded.push([performance.now(), image.toJPEG(80)]))
    })
  }
  for (const turn of [1, 2]) {
    const prompt = `Show the sample reply (${turn})`
    await box.fill(prompt)
    await box.press('Enter')
    if (!(await until(async () => (await page.locator('.chat-list *', { hasText: prompt }).count()) > 0, 20_000))) {
      const shot = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString('base64'))
      writeFileSync(join(opts.out, 'not-sent.png'), Buffer.from(shot, 'base64'))
      try { console.log(readFileSync(join(data, 'stand-in.log'), 'utf8').slice(-2000)) } catch {}
    }
    await page.evaluate(watchFrames)
    await until(async () => (await page.locator('.chat-streaming').count()) > 0)
    await until(async () => (await page.locator('.chat-streaming').count()) === 0 && (await page.locator('.composer .stop').count()) === 0)
    await sleep(2000)
    const frames = await page.evaluate(() => {
      window.__watching = false
      return window.__frames
    })
    writeFileSync(join(opts.out, `frames-${turn}.json`), JSON.stringify(frames))
    if (!frames.some((f) => f[3] > 0)) throw new Error(`No frame drawn while the reply streamed (${frames.length} frames)`)
    results.push({ turn, ...measure(frames) })
  }
  if (opts.record) {
    const count = await app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()[0].webContents.endFrameSubscription()
      return globalThis.__recorded.length
    })
    const lines = []
    for (let i = 0; i < count; i += 50) {
      const part = await app.evaluate((_, [from, to]) => globalThis.__recorded.slice(from, to).map(([at, jpeg]) => [at, jpeg.toString('base64')]), [i, i + 50])
      for (const [j, [at, b64]] of part.entries()) {
        const name = `f${String(i + j).padStart(5, '0')}.jpg`
        writeFileSync(join(shots, name), Buffer.from(b64, 'base64'))
        lines.push([name, at])
      }
    }
    // Each frame shown for as long as it was on screen.
    const list = lines.map(([name, at], k) => `file '${name}'\nduration ${(((lines[k + 1]?.[1] ?? at + 16.7) - at) / 1000).toFixed(4)}`).join('\n')
    writeFileSync(join(shots, 'frames.txt'), list + `\nfile '${lines.at(-1)[0]}'\n`)
    const video = join(opts.out, 'streaming.mp4')
    const made = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', join(shots, 'frames.txt'), '-vf', 'fps=60,format=yuv420p', video], { windowsHide: true })
    console.log(made.status === 0 ? `Recorded ${count} frames: ${video}` : `ffmpeg failed: ${made.stderr}`)
  }
} finally {
  await app.close().catch(() => {})
}
if (!opts.record) {
  writeFileSync(join(opts.out, 'results.json'), JSON.stringify(results, null, 2))
  console.log(JSON.stringify(results, null, 2))
}
