// Where the time of a restart goes, with data like a working day leaves: 15 workbenches, 40 sessions,
// three long conversations open. Starts the app once to settle, then restarts it on the same data
// several times and writes down, for each restart, when each step happened (ms from the start).
//
//   pnpm build && node e2e/startup-breakdown.e2e.mjs

import { _electron as electron } from 'playwright-core'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { closeApp, tempFolder } from './testData.mjs'
import { perfTarget } from './perf-target.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const WORKBENCHES = 15
const SESSIONS = 40
const LONG = 3
const TURNS = 600
const RESTARTS = Number(process.env.OYAKATA_STARTUP_RESTARTS) || 6
const RECENT = Date.now() - 3_600_000
const conversationId = (i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`
const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]

const userData = tempFolder('startup-')
const claudeConfig = join(userData, 'claude-config')
const project = join(claudeConfig, 'projects', 'startup-project')
mkdirSync(project, { recursive: true })
const work = join(userData, 'work')
mkdirSync(work)
const fake = join(userData, 'fake-agent.mjs')
writeFileSync(fake, "process.stdout.write('stand-in agent screen line\\r\\n> ')\nprocess.stdin.resume()\n")

for (let c = 0; c < LONG; c++) {
  const lines = []
  for (let t = 0; t < TURNS; t++) {
    lines.push({ type: 'user', uuid: `u${c}-${t}`, message: { role: 'user', content: `Step ${t}: look at module ${t % 37} and tidy what you find there.` } })
    lines.push({ type: 'assistant', uuid: `c${c}-${t}`, message: { content: [{ type: 'tool_use', id: `tool_${c}_${t}`, name: 'Read', input: { file_path: `src/module${t % 37}.ts` } }] } })
    lines.push({ type: 'user', uuid: `r${c}-${t}`, message: { content: [{ type: 'tool_result', tool_use_id: `tool_${c}_${t}`, content: 'export const value = 1\n'.repeat(20) }] } })
    const end = t === TURNS - 1 ? '\n\nEND-OF-LONG' : ''
    lines.push({ type: 'assistant', uuid: `a${c}-${t}`, message: { content: [{ type: 'text', text: `Step ${t} done. I moved the helper into **its own file**.\n\n\`\`\`ts\nexport function helper${t}(a: number, b: number) {\n  return a + b\n}\n\`\`\`${end}` }] } })
  }
  writeFileSync(join(project, `${conversationId(c)}.jsonl`), lines.map((l) => JSON.stringify(l)).join('\n') + '\n')
}

const sessions = Array.from({ length: SESSIONS }, (_, i) => ({
  id: `s${i}`,
  vendor: 'claude',
  cwd: work,
  title: i < LONG ? `Long ${i}` : `Session ${i}`,
  createdAt: i + 1,
  lastActiveAt: RECENT + i + 1,
  vendorSessionId: conversationId(i),
  ...(i < LONG ? { view: 'chat' } : {}),
}))
const workbenches = Array.from({ length: WORKBENCHES }, (_, w) => {
  const mine = w === 0 ? sessions.slice(0, LONG).map((s) => s.id) : sessions.slice(LONG).filter((_, i) => i % (WORKBENCHES - 1) === w - 1).map((s) => s.id)
  return { id: `wb${w}`, name: `Bench ${w}`, layout: { kind: 'pane', id: `p${w}`, sessionId: mine[0], tabs: mine } }
})
writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({ version: 2, chosenPermissions: true, sessions, workbenches, activeWorkbenchId: 'wb0', settings: { commands: { claude: `node '${fake}'` } } }),
)

async function once(label) {
  const t0 = performance.now()
  const target = perfTarget(appDir, userData)
  const app = await electron.launch({ ...target, env: { ...target.env, CLAUDE_CONFIG_DIR: claudeConfig, CODEX_HOME: join(userData, 'codex-home'), GROK_HOME: join(userData, 'grok-home'), OYAKATA_ANTIGRAVITY_HOME: join(userData, 'antigravity-home') } })
  const at = { launched: performance.now() - t0 }
  const main = await app.evaluate(() => ({ uptime: process.uptime() * 1000, now: performance.now() }))
  at.mainUptimeAtConnect = main.uptime
  const page = await app.firstWindow()
  at.window = performance.now() - t0
  await page.waitForLoadState('domcontentloaded')
  at.dom = performance.now() - t0
  await page.waitForLoadState('load')
  at.load = performance.now() - t0
  await page.locator('.sidebar').first().waitFor({ state: 'attached', timeout: 60_000 })
  at.sidebar = performance.now() - t0
  await page.waitForFunction((n) => document.querySelectorAll('.sidebar .session').length >= n, 20, { timeout: 60_000 })
  at.sessionsListed = performance.now() - t0
  await page.locator('.chat').getByText('END-OF-LONG').waitFor({ timeout: 60_000 })
  at.chatShown = performance.now() - t0
  const rend = await page.evaluate(() => {
    const nav = performance.getEntriesByType('navigation')[0]
    const paint = Object.fromEntries(performance.getEntriesByType('paint').map((p) => [p.name, p.startTime]))
    return { navStart: nav?.startTime, domInteractive: nav?.domInteractive, dcl: nav?.domContentLoadedEventEnd, loadEnd: nav?.loadEventEnd, fp: paint['first-paint'], fcp: paint['first-contentful-paint'], now: performance.now(), marks: Object.fromEntries(performance.getEntriesByType('mark').map((m) => [m.name, m.startTime])), longTasks: performance.getEntriesByType('longtask').map((l) => [Math.round(l.startTime), Math.round(l.duration)]) }
  })
  console.log(label, JSON.stringify({ ...Object.fromEntries(Object.entries(at).map(([k, v]) => [k, Math.round(v)])), renderer: Object.fromEntries(Object.entries(rend).map(([k, v]) => [k, v == null ? null : typeof v === 'object' ? v : Math.round(v)])) }))
  await closeApp(app, label)
  return at
}

await once('first (settle)')
const runs = []
for (let i = 1; i <= RESTARTS; i++) runs.push(await once(`restart ${i}`))
const keys = Object.keys(runs[0])
console.log('MEDIAN of restarts (ms):', JSON.stringify(Object.fromEntries(keys.map((k) => [k, Math.round(median(runs.map((r) => r[k])))]))))
