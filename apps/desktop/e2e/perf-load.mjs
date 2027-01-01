// The weight of long working sessions shown as chats: four conversations of real size (40 MB
// each, as a day's work leaves), side by side, each growing by a turn a second as a working
// agent's does. Measures the page's CPU while they grow and the app's memory. Run by `pnpm perf`
// after its own measures (see perf.mjs); `--save` keeps the numbers as the new baseline.
//
// The page must not redo all of a conversation for each line added to it: with thousands of
// items, that is a pass over all of them several times a second, for each chat shown.
//
// With `--one-chat`, a single conversation has the whole width: what a chat shows only where there is
// room for it is in the work of that one (for a comparison: see perf-growing.mjs). With `--scene
// working`, each grows by an answer a second as its agent stays at work, and its turn ends once a minute,
// with a message of the person's.
//
//   pnpm build && node e2e/perf-load.mjs [--save] [--seconds <number>] [--sample --one-chat --scene working]

import { _electron as electron } from 'playwright-core'
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { appLogEnd, sayAppLogEnd, tempFolder } from './testData.mjs'
import { MOVING, WINDOW_MADE_ANEW, WINDOW_MADE_ANEW_CODE } from './perf-growing-report.mjs'
import { MADE_ANEW_SAID } from './perf-starts.mjs'
import { perfTarget } from './perf-target.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const baselineFile = join(appDir, 'e2e', 'perf-load-baseline.json')
const save = process.argv.includes('--save')
const sample = process.argv.includes('--sample')
if (sample && save) throw new Error('A comparison sample cannot save a baseline.')
/** How long the conversations are watched as they grow: longer readings differ less (see perf-growing.mjs). */
const SECONDS = process.argv.includes('--seconds') ? Number(process.argv[process.argv.indexOf('--seconds') + 1]) : 15
if (!(SECONDS > 0)) throw new Error('--seconds must be a number above zero.')
if (save && SECONDS !== 15) throw new Error('A baseline is measured over 15 seconds.')
/**
 * How the conversations grow: `busy`, by a whole turn a second, a message of the person's in each;
 * `working`, by an answer a second, with a message of the person's once a minute, as an agent at
 * work grows (see perf-growing.mjs): the app is told that it works, or each answer would end a turn and
 * fold it. The baseline is of `busy`, whose agents are idle.
 */
const SCENE = process.argv.includes('--scene') ? process.argv[process.argv.indexOf('--scene') + 1] : 'busy'
if (!['busy', 'working'].includes(SCENE)) throw new Error('--scene must be busy or working.')
if (save && SCENE !== 'busy') throw new Error('A baseline is measured with a turn a second.')
const MB = 40
const CHATS = process.argv.includes('--one-chat') ? 1 : 4
if (CHATS === 1 && !sample) throw new Error('One chat is measured for a comparison only: the baseline is of four.')

/**
 * What is measured: the limit fails; `compared` fails at more than 20% over the baseline, else
 * only warns (CPU swings with what else the computer does).
 */
const METRICS = {
  growingCpu: { label: 'CPU of the page while four 40 MB conversations grow (% of one core)', unit: '%', limit: 60, compared: false },
  memoryMb: { label: 'Memory of all its processes with them open', unit: 'MB', limit: 2000, compared: true },
}
const WORSE = 0.2

const userData = tempFolder('perf-load-')
const claudeConfig = join(userData, 'claude-config')
const project = join(claudeConfig, 'projects', 'load-project')
mkdirSync(project, { recursive: true })
const work = join(userData, 'work')
mkdirSync(work)
const fake = join(userData, 'fake-agent.mjs')
const hooksOf = (i) => join(userData, `hooks-s${i}.json`)
writeFileSync(fake, `import { readFileSync, writeFileSync } from 'node:fs'
const at = process.argv.indexOf('--settings')
// Where the app hears of its turns.
if (at > 0 && process.env.OYAKATA_SESSION_ID) {
  const { hooks } = JSON.parse(readFileSync(process.argv[at + 1], 'utf8'))
  writeFileSync(${JSON.stringify(userData.replaceAll('\\', '/'))} + '/hooks-' + process.env.OYAKATA_SESSION_ID + '.json', JSON.stringify(Object.fromEntries(Object.entries(hooks ?? {}).map(([name, set]) => [name, set[0]?.hooks?.[0]?.url]))))
}
process.stdout.write('stand-in agent\\r\\n> ')
process.stdin.resume()
`)
/** Tells the app of a turn of every agent, as Claude Code does: `UserPromptSubmit` begins it, `Stop` ends it. */
const tell = (name) => Promise.all(files.map(async (_, i) => {
  const url = JSON.parse(readFileSync(hooksOf(i), 'utf8'))[name]
  const answer = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ hook_event_name: name, session_id: id(i) }) })
  if (!answer.ok) throw new Error(`The app did not take ${name}: ${answer.status}`)
}))
const id = (i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`
// A turn as a working session leaves it: a question, a call, its result, an answer with code.
const turn = (t, tag) => [
  { type: 'user', uuid: `${tag}u${t}`, message: { role: 'user', content: `Step ${t}: look at module ${t % 37} and tidy what you find there.` } },
  { type: 'assistant', uuid: `${tag}c${t}`, message: { content: [{ type: 'tool_use', id: `${tag}tool_${t}`, name: 'Read', input: { file_path: `src/module${t % 37}.ts` } }] } },
  { type: 'user', uuid: `${tag}r${t}`, message: { content: [{ type: 'tool_result', tool_use_id: `${tag}tool_${t}`, content: 'export const value = 1 // a line of the file as it was read\n'.repeat(30) }] } },
  { type: 'assistant', uuid: `${tag}a${t}`, message: { content: [{ type: 'text', text: `Step ${t} done. I moved the helper into **its own file** and kept the names.\n\n\`\`\`ts\nexport function helper${t}(a: number, b: number) {\n  return a + b\n}\n\`\`\`` }] } },
]
const lines = (t, tag) => turn(t, tag).map((l) => JSON.stringify(l)).join('\n') + '\n'
/** The same turn without the person's message: the agent goes on. */
const goesOn = (t, tag) => turn(t, tag).slice(1).map((l) => JSON.stringify(l)).join('\n') + '\n'
const files = []
for (let i = 0; i < CHATS; i++) {
  const file = join(project, `${id(i)}.jsonl`)
  files.push(file)
  const chunks = []
  let size = 0
  for (let t = 0; size < MB * 1024 * 1024; t++) {
    const text = lines(t, `s${i}`)
    chunks.push(text)
    size += text.length
  }
  chunks.push(JSON.stringify({ type: 'assistant', uuid: `s${i}end`, message: { content: [{ type: 'text', text: `END-OF-LOAD-${i}` }] } }) + '\n')
  writeFileSync(file, chunks.join(''))
}
const sessions = Array.from({ length: CHATS }, (_, i) => ({ id: `s${i}`, vendor: 'claude', cwd: work, title: `Chat ${i}`, createdAt: i + 1, vendorSessionId: id(i), view: 'chat' }))
const panes = sessions.map((s, i) => ({ kind: 'pane', id: `p${i}`, sessionId: s.id }))
const layout = CHATS === 1 ? panes[0] : { kind: 'split', id: 'n', direction: 'row', sizes: panes.map(() => 1 / CHATS), children: panes }
writeFileSync(join(userData, 'state.json'), JSON.stringify({ version: 2, sessions, workbenches: [{ id: 'wb', name: 'Main', layout }], activeWorkbenchId: 'wb', settings: { commands: { claude: `node '${fake}'` } } }))

const target = perfTarget(appDir, userData)
const app = await electron.launch({ ...target, env: { ...target.env, CLAUDE_CONFIG_DIR: claudeConfig, CODEX_HOME: join(userData, 'codex-home'), GROK_HOME: join(userData, 'grok-home'), OYAKATA_ANTIGRAVITY_HOME: join(userData, 'antigravity-home') } })
const metrics = () => app.evaluate(({ app }) => app.getAppMetrics().map((m) => ({ pid: m.pid, type: m.type, cpu: m.cpu.cumulativeCPUUsage ?? 0, memoryKb: m.memory.workingSetSize })))
let writer = null
const result = {}
let failure = null
let windowMadeAnew = false
try {
  const page = await app.firstWindow()
  for (let i = 0; i < CHATS; i++) await page.locator('.chat').getByText(`END-OF-LOAD-${i}`).waitFor({ timeout: 180_000 })
  // A check of what follows a window that goes (OYAKATA_PERF_TEST_WINDOW_GOES): `anew` as the app makes one
  // anew when it is never drawn (see main/notDrawn.ts), `other` for any other reason.
  const goes = process.env.OYAKATA_PERF_TEST_WINDOW_GOES
  if (goes) await app.evaluate(({ BrowserWindow }, anew) => {
    if (anew) console.warn('A window that was never drawn is made anew')
    BrowserWindow.getAllWindows()[0]?.destroy()
  }, goes === 'anew')
  await page.waitForTimeout(4000)
  result.memoryMb = Math.round((await metrics()).reduce((n, m) => n + m.memoryKb, 0) / 1024)
  let t = 1_000_000
  let untold = null
  const told = (name) => void tell(name).catch((error) => { untold = error })
  if (SCENE === 'working') {
    for (let i = 0; i < CHATS; i++) appendFileSync(files[i], lines(t, `s${i}g`))
    await tell('UserPromptSubmit')
    for (let i = 0; i < CHATS; i++) await page.locator('.chat').nth(i).locator('.chat-working').waitFor({ timeout: 15_000 })
  }
  writer = setInterval(() => {
    t++
    // Working, the person's message comes 30 seconds in and each minute after: once in a reading of 75
    // seconds, which starts 3 seconds in. The turn before it ended with the answer before.
    const second = (t - 1_000_000) % 60
    const asks = SCENE === 'busy' || second === 30
    for (let i = 0; i < CHATS; i++) appendFileSync(files[i], asks ? lines(t, `s${i}g`) : goesOn(t, `s${i}g`))
    if (SCENE === 'working' && second === 29) told('Stop')
    if (SCENE === 'working' && second === 30) told('UserPromptSubmit')
  }, 1000)
  await page.waitForTimeout(3000)
  const browser = await page.context().newCDPSession(page)
  await browser.send('Performance.enable')
  /** What the page has spent on each part of its work so far, in seconds. */
  const partsNow = async () => {
    const { metrics: all } = await browser.send('Performance.getMetrics')
    const of = (name) => all.find((m) => m.name === name)?.value
    return { script: of('ScriptDuration'), style: of('RecalcStyleDuration'), layout: of('LayoutDuration') }
  }
  const partsBefore = await partsNow()
  const before = await metrics()
  const started = Date.now()
  // An agent at work has a mark that steps four times a second, but only where it is seen: in a window that
  // is not drawn, or out of view, it stands still, and the reading is of far less work. (Its seconds are no
  // sign of that: each answer writes them anew.) The mark is read every two seconds, which makes the page
  // neither lay out nor draw. Its shapes come twice in a turn of ten, so two looks alike may be chance; three are not.
  let looks = 0
  let moved = 0
  let [last, earlier] = [[], []]
  while (Date.now() - started < SECONDS * 1000) {
    const left = SECONDS * 1000 - (Date.now() - started)
    await page.waitForTimeout(Math.min(2000, left))
    if (SCENE !== 'working' || left < 2000) continue
    const now = await page.evaluate(() => [...document.querySelectorAll('.chat')].map((chat) => chat.querySelector('.chat-working-mark')?.textContent ?? null))
    looks++
    if (now.length === CHATS && now.every((mark, i) => mark !== null && !(mark === last[i] && mark === earlier[i]))) moved++
    ;[last, earlier] = [now, last]
  }
  const after = await metrics()
  const secs = (Date.now() - started) / 1000
  const partsAfter = await partsNow()
  if (untold) throw untold
  if (SCENE === 'working' && (await page.locator('.chat-working').count()) !== CHATS) throw new Error('An agent did not stay at work: the reading is of something else.')
  if (SCENE === 'working') result.moving = moved / looks
  if (sample) result.parts = Object.fromEntries(Object.entries(partsAfter).map(([part, spent]) => [part, ((spent - partsBefore[part]) / secs) * 1000]))
  result.growingCpu =
    after.filter((m) => m.type === 'Tab').reduce((n, m) => n + Math.max(0, m.cpu - (before.find((b) => b.pid === m.pid)?.cpu ?? m.cpu)), 0) / secs * 100
} catch (error) {
  failure = error
} finally {
  if (writer) clearInterval(writer)
  await app.close().catch(() => {})
  // Why it failed, as the app saw it: its log goes with its data folder.
  if (failure) {
    sayAppLogEnd(userData)
    windowMadeAnew = (appLogEnd(userData, 100_000) ?? '').includes(MADE_ANEW_SAID)
  }
  rmSync(userData, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
}
// The page measured went with a window the app made anew: not a reading, and no failure of the version either.
if (failure && windowMadeAnew) {
  console.log(`${failure.message ?? failure}`.split('\n')[0])
  console.log(WINDOW_MADE_ANEW)
  process.exit(WINDOW_MADE_ANEW_CODE)
}
if (failure) throw failure
if (!sample && result.moving < MOVING) throw new Error(`The agents' marks moved in only ${Math.round(result.moving * 100)}% of the looks: the page was not drawn, they were out of view, or the computer asks for less motion.`)
if (sample) {
  console.log(`PERF-LOAD-SAMPLE\t${JSON.stringify(result)}`)
  process.exit(0)
}
result.growingCpu = Math.round(result.growingCpu)

const baseline = existsSync(baselineFile) ? JSON.parse(readFileSync(baselineFile, 'utf8')) : null
let failed = 0
for (const [key, m] of Object.entries(METRICS)) {
  const now = result[key]
  const before = baseline?.numbers?.[key]
  const overLimit = now > m.limit
  const heavier = typeof before === 'number' && before > 0 && now > before * (1 + WORSE)
  const ok = !overLimit && !(heavier && m.compared)
  if (!ok) failed++
  const versus = typeof before === 'number' ? ` (baseline ${before}${m.unit})` : ''
  console.log(`${ok ? (heavier ? 'WARN' : 'PASS') : 'FAIL'} ${m.label}: ${now}${m.unit}${versus}${overLimit ? ` over the limit of ${m.limit}${m.unit}` : heavier ? ` more than ${WORSE * 100}% heavier than the baseline` : ''}`)
}
console.log(`TSV-LOAD\t${Object.keys(METRICS).map((k) => result[k]).join('\t')}`)
if (save) {
  const version = JSON.parse(readFileSync(join(appDir, 'package.json'), 'utf8')).version
  writeFileSync(baselineFile, JSON.stringify({ version, measuredAt: new Date().toISOString().slice(0, 10), numbers: result }, null, 2) + '\n')
  console.log(`saved as the baseline (${version})`)
}
console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed && !save ? 1 : 0)
