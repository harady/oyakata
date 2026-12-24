// What the page does for each turn four long conversations grow by: how often each of its functions
// runs, and how much time its script, styles and layout take. Counts do not swing with the computer,
// so two versions can be told apart where their CPU readings cannot. Not a check: it prints.
import { _electron as electron } from 'playwright-core'
import { appendFileSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'
import { perfTarget } from './perf-target.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const CHATS = 4
const MB = 8
const TURNS = 20
const userData = tempFolder('growth-count-')
const claudeConfig = join(userData, 'claude-config')
const project = join(claudeConfig, 'projects', 'load-project')
mkdirSync(project, { recursive: true })
const work = join(userData, 'work')
mkdirSync(work)
const fake = join(userData, 'fake-agent.mjs')
writeFileSync(fake, "process.stdout.write('stand-in agent\\r\\n> ')\nprocess.stdin.resume()\n")
const id = (i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`
// The same turn as perf-load.mjs.
const turn = (t, tag) => [
  { type: 'user', uuid: `${tag}u${t}`, message: { role: 'user', content: `Step ${t}: look at module ${t % 37} and tidy what you find there.` } },
  { type: 'assistant', uuid: `${tag}c${t}`, message: { content: [{ type: 'tool_use', id: `${tag}tool_${t}`, name: 'Read', input: { file_path: `src/module${t % 37}.ts` } }] } },
  { type: 'user', uuid: `${tag}r${t}`, message: { content: [{ type: 'tool_result', tool_use_id: `${tag}tool_${t}`, content: 'export const value = 1 // a line of the file as it was read\n'.repeat(30) }] } },
  { type: 'assistant', uuid: `${tag}a${t}`, message: { content: [{ type: 'text', text: `Step ${t} done. I moved the helper into **its own file** and kept the names.\n\n\`\`\`ts\nexport function helper${t}(a: number, b: number) {\n  return a + b\n}\n\`\`\`` }] } },
]
const lines = (t, tag) => turn(t, tag).map((l) => JSON.stringify(l)).join('\n') + '\n'
const files = Array.from({ length: CHATS }, (_, i) => {
  const chunks = []
  for (let t = 0, size = 0; size < MB * 1024 * 1024; t++) size += chunks[chunks.push(lines(t, `s${i}`)) - 1].length
  chunks.push(JSON.stringify({ type: 'assistant', uuid: `s${i}end`, message: { content: [{ type: 'text', text: `END-OF-LOAD-${i}` }] } }) + '\n')
  const file = join(project, `${id(i)}.jsonl`)
  writeFileSync(file, chunks.join(''))
  return file
})
const sessions = files.map((_, i) => ({ id: `s${i}`, vendor: 'claude', cwd: work, title: `Chat ${i}`, createdAt: i + 1, vendorSessionId: id(i), view: 'chat' }))
const layout = { kind: 'split', id: 'n', direction: 'row', sizes: sessions.map(() => 1 / CHATS), children: sessions.map((s, i) => ({ kind: 'pane', id: `p${i}`, sessionId: s.id })) }
writeFileSync(join(userData, 'state.json'), JSON.stringify({ version: 2, sessions, workbenches: [{ id: 'wb', name: 'Main', layout }], activeWorkbenchId: 'wb', settings: { commands: { claude: `node '${fake}'` } } }))

const target = perfTarget(appDir, userData)
const app = await electron.launch({ ...target, env: { ...target.env, CLAUDE_CONFIG_DIR: claudeConfig, CODEX_HOME: join(userData, 'codex-home'), GROK_HOME: join(userData, 'grok-home') } })
try {
  const page = await app.firstWindow()
  for (let i = 0; i < CHATS; i++) await page.locator('.chat').getByText(`END-OF-LOAD-${i}`).waitFor({ timeout: 120_000 })
  await page.waitForTimeout(4000)
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Performance.enable')
  const numbers = async () => Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map((m) => [m.name, m.value]))
  let t = 1_000_000
  /** One turn to each chat, then waits until all four show it. */
  const grow = async () => {
    t++
    for (let i = 0; i < CHATS; i++) appendFileSync(files[i], lines(t, `s${i}g`))
    await page.waitForFunction(([words, n]) => [...document.querySelectorAll('.chat')].filter((c) => c.textContent.includes(words)).length === n, [`Step ${t} done.`, CHATS], { polling: 250, timeout: 20_000 })
    await page.waitForTimeout(750)
  }
  const KEYS = ['TaskDuration', 'ScriptDuration', 'RecalcStyleDuration', 'LayoutDuration', 'RecalcStyleCount', 'LayoutCount']
  const spent = (from, to, n) => Object.fromEntries(KEYS.map((k) => [k, +(((to[k] - from[k]) / n) * (k.endsWith('Duration') ? 1000 : 1)).toFixed(3)]))
  for (let i = 0; i < 5; i++) await grow()
  // Times first, with nothing counting along.
  let from = await numbers()
  for (let i = 0; i < TURNS; i++) await grow()
  console.log(`GROWTH-TIMES per step (ms or times)\t${JSON.stringify(spent(from, await numbers(), TURNS))}`)
  from = await numbers()
  await page.waitForTimeout(10_000)
  console.log(`GROWTH-REST per second (ms or times)\t${JSON.stringify(spent(from, await numbers(), 10))}`)
  await cdp.send('Profiler.enable')
  await cdp.send('Profiler.startPreciseCoverage', { callCount: true, detailed: false })
  await grow()
  await cdp.send('Profiler.takePreciseCoverage')
  for (let i = 0; i < TURNS; i++) await grow()
  const { result } = await cdp.send('Profiler.takePreciseCoverage')
  const counts = new Map()
  for (const script of result) {
    if (!/\/assets\//.test(script.url)) continue
    for (const f of script.functions) {
      const name = f.functionName || '(anonymous)'
      counts.set(name, (counts.get(name) ?? 0) + f.ranges[0].count)
    }
  }
  const all = [...counts].filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1])
  console.log(`GROWTH-CALLS all\t${all.reduce((sum, [, n]) => sum + n, 0) / TURNS}`)
  for (const [name, n] of all.filter(([, n]) => n >= TURNS)) console.log(`GROWTH-CALL\t${name}\t${n / TURNS}`)
} finally {
  await app.close()
  rmSync(userData, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
}
