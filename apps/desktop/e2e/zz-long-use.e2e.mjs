// A trial, not for main: the app as it is after half a year of daily use, against a tenth of that.
// All data is made up here. Each step prints how long it took, and the longest stall of the page and of the main process.

import { _electron as electron } from 'playwright-core'
import { execFileSync } from 'node:child_process'
import { closeSync, mkdirSync, openSync, readdirSync, statSync, utimesSync, writeFileSync, writeSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'
import { perfTarget } from './perf-target.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const shotsDir = join(appDir, '../..', '.scratch', 'e2e')
mkdirSync(shotsDir, { recursive: true })
const HOUR = 3_600_000
const DAY = 24 * HOUR
const NOW = Date.now()
const SHAPES = {
  few: { sessions: 30, running: 4, projects: 3, workbenches: 5, worktrees: 4, items: 20, past: 150, mb: 300 },
  many: { sessions: 300, running: 10, projects: 25, workbenches: 30, worktrees: 40, items: 200, past: 1500, mb: 3000 },
}
const names = ['harbor', 'lantern', 'meadow', 'orchard', 'quarry', 'river', 'saddle', 'timber', 'valley', 'willow', 'anchor', 'beacon', 'canyon', 'delta', 'ember', 'forest', 'garden', 'hollow', 'island', 'juniper', 'kettle', 'ledger', 'marble', 'nectar', 'opal']
const verbs = ['Fix', 'Add', 'Review', 'Speed up', 'Rename', 'Test', 'Explain', 'Remove']
const things = ['the login form', 'invoice export', 'the search box', 'date parsing', 'image upload', 'the settings page', 'retry on errors', 'the nightly job', 'dark mode', 'the price table', 'email templates', 'the cache']
const titleOf = (i) => `${verbs[i % 8]} ${things[(i * 5 + Math.floor(i / 8)) % 12]}`
const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { cwd, stdio: 'ignore' })
const uuid = (i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`

/** How long ago the i-th of n was last used: half within two weeks of work would be wrong; it thins out over 180 days. */
const agoOf = (i, n) => Math.round(180 * DAY * (i / n) ** 1.5)

function writeConversation(file, { id, cwd, at, title, bytes, say }) {
  const fd = openSync(file, 'w')
  const stamp = (t) => new Date(at - 2 * HOUR + t * 1000).toISOString()
  const line = (type, uuid, t, content, more = {}) => JSON.stringify({ type, uuid, sessionId: id, cwd, timestamp: stamp(t), message: { role: type, content, ...more } }) + '\n'
  const output = 'export const value = 1 // a line of the file as it was read\n'.repeat(400)
  let size = 0
  for (let t = 0; t === 0 || size < bytes; t++) {
    const text = [
      line('user', `u${t}`, t * 4, t ? `Step ${t}: go on with ${title}` : title),
      ...(bytes > 4000 ? [
        line('assistant', `c${t}`, t * 4 + 1, [{ type: 'tool_use', id: `tool_${t}`, name: 'Read', input: { file_path: `src/module${t % 37}.ts` } }]),
        line('user', `r${t}`, t * 4 + 2, [{ type: 'tool_result', tool_use_id: `tool_${t}`, content: output }]),
      ] : []),
      line('assistant', `a${t}`, t * 4 + 3, [{ type: 'text', text: t === 0 && say ? say : `Step ${t} done. I moved the helper into **its own file** and kept the names.` }],
        { id: `msg_${id}_${t}`, model: 'claude-sonnet-4-5', usage: { input_tokens: 900, output_tokens: 300, cache_read_input_tokens: 20_000, cache_creation_input_tokens: 500 } }),
    ].join('')
    writeSync(fd, text)
    size += Buffer.byteLength(text)
  }
  closeSync(fd)
  utimesSync(file, new Date(at), new Date(at))
}

const SAID_OLD = 'the heron stood in the shallows'

function setUp(userData, shape) {
  const claude = join(userData, 'claude-config')
  const roots = Array.from({ length: shape.projects }, (_, p) => join(userData, 'work', names[p]))
  for (const root of roots) {
    mkdirSync(root, { recursive: true })
    git(root, 'init', '-q', '-b', 'main')
    writeFileSync(join(root, 'readme.md'), 'made up\n')
    git(root, 'add', 'readme.md')
    git(root, 'commit', '-q', '-m', 'first')
  }
  const trees = Array.from({ length: shape.worktrees }, (_, w) => {
    const root = roots[w % roots.length]
    const branch = `topic-${w}`
    const path = join(userData, 'trees', `${names[w % roots.length]}-${branch}`)
    git(root, 'worktree', 'add', '-q', '-b', branch, path)
    return { root, path, branch }
  })
  // Sizes as they come out: a few conversations hold most of what is on disk.
  const all = shape.sessions + shape.past
  const weights = Array.from({ length: all }, (_, i) => 1 / (i + 1) ** 0.9)
  const whole = weights.reduce((a, b) => a + b, 0)
  // Which conversation gets which size, spread about: a step that shares no factor with the count.
  const bytesOf = (i) => Math.round((weights[(i * 7 + 3) % all] / whole) * shape.mb * 1024 * 1024)
  const folder = (cwd) => {
    const dir = join(claude, 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'))
    mkdirSync(dir, { recursive: true })
    return dir
  }
  const sessions = Array.from({ length: shape.sessions }, (_, i) => {
    const tree = i % 4 === 1 ? trees[Math.floor(i / 4) % trees.length] : undefined
    // A project gets as much as it is worked on: the first ones more.
    const root = tree?.root ?? roots[Math.floor(((i * 7919) % shape.sessions) / shape.sessions * roots.length * (((i * 31) % 10) / 10))]
    const cwd = tree?.path ?? root
    const at = NOW - HOUR - agoOf(i, shape.sessions)
    writeConversation(join(folder(cwd), `${uuid(i)}.jsonl`), { id: uuid(i), cwd, at, title: titleOf(i), bytes: bytesOf(i) })
    return {
      id: `s${i}`, vendor: 'claude', cwd, title: `${titleOf(i)} ${i}`, createdAt: at - 3 * HOUR, lastActiveAt: at, vendorSessionId: uuid(i),
      view: i % 2 ? 'chat' : 'terminal', ...(tree ? { existingWorktree: tree } : {}),
    }
  })
  // Conversations of the same folders the app holds no session of (from a terminal, or removed here).
  for (let j = 0; j < shape.past; j++) {
    const i = shape.sessions + j
    const cwd = roots[(j * 13) % roots.length]
    const last = j === shape.past - 1
    writeConversation(join(folder(cwd), `${uuid(i)}.jsonl`), {
      id: uuid(i), cwd, at: NOW - 2 * HOUR - agoOf(j, shape.past), title: last ? 'Plan the lighthouse move' : `${titleOf(j + 3)} (${j})`, bytes: bytesOf(i), ...(last ? { say: SAID_OLD } : {}),
    })
  }
  const fake = join(userData, 'fake-agent.mjs')
  writeFileSync(fake, "const draw = () => { let s = '\\x1b[2J\\x1b[H'; for (let i = 0; i < (process.stdout.rows || 40) - 1; i++) s += 'stand-in agent screen line ' + i + '\\r\\n'; process.stdout.write(s + '> ') }\ndraw()\nprocess.stdout.on('resize', draw)\nprocess.stdin.resume()\n")
  const awake = shape.running / 2
  // Those in workbenches: the awake ones two sessions each, the others up to three of the rest.
  const workbenches = Array.from({ length: shape.workbenches }, (_, w) => {
    const ids = w < awake ? [2 * w, 2 * w + 1] : [0, 1, 2].map((k) => shape.running + (w - awake) * 3 + k).filter((i) => i < shape.sessions)
    const tabs = (ids.length ? ids : [shape.sessions - 1]).map((i) => `s${i}`)
    return { id: `wb_${w}`, name: `Desk ${w}`, ...(w < awake ? {} : { asleep: true }), layout: { kind: 'pane', id: `p_${w}`, sessionId: tabs[0], tabs } }
  })
  const states = ['planned', 'active', 'waiting', 'done', 'done', 'done']
  writeFileSync(join(userData, 'items.json'), JSON.stringify({
    lastN: shape.items,
    items: Array.from({ length: shape.items }, (_, i) => {
      const at = NOW - agoOf(i, shape.items)
      const state = states[i % 6]
      return { n: i + 1, title: `${titleOf(i + 1)} for good`, goal: 'It works as described.', state, owner: { session: `s${i % shape.sessions}` }, links: { sessions: [`s${i % shape.sessions}`], urls: [] },
        ...(state === 'waiting' ? { waitingFor: { text: 'the other one' } } : {}), ...(state === 'done' ? { closedAt: at, result: 'Done.' } : {}),
        log: Array.from({ length: 12 }, (_, l) => ({ at: at + l, by: 'person', what: `changed ${l}` })), createdAt: at - DAY, updatedAt: at }
    }),
  }))
  writeFileSync(join(userData, 'state.json'), JSON.stringify({ version: 2, chosenPermissions: true, sessions, workbenches, activeWorkbenchId: 'wb_0', settings: { commands: { claude: `node "${fake}"` } } }))
  return sessions
}

const sizeOf = (folder) => {
  let files = 0
  let bytes = 0
  const byName = {}
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    const path = join(folder, entry.name)
    let own = 0
    if (entry.isDirectory()) { const in_ = sizeOf(path); files += in_.files; own = in_.bytes } else { files++; try { own = statSync(path).size } catch { /* gone */ } }
    bytes += own
    byName[entry.name] = own
  }
  return { files, bytes, byName }
}

let failed = 0
const table = {}
async function runOnce(name, userData, sessions, shape, turn) {
  const out = {}
  const target = perfTarget(appDir, userData)
  const launched = Date.now()
  const app = await electron.launch({ ...target, env: { ...target.env, CLAUDE_CONFIG_DIR: join(userData, 'claude-config'), CODEX_HOME: join(userData, 'codex-home'), GROK_HOME: join(userData, 'grok-home'), OYAKATA_ANTIGRAVITY_HOME: join(userData, 'antigravity-home') } })
  try {
    await app.evaluate(async () => {
      const { Session } = process.getBuiltinModule('node:inspector')
      globalThis.trialGh = []
      process.getBuiltinModule('node:diagnostics_channel').subscribe('child_process', ({ process: child }) => {
        const one = { at: performance.now() }
        child.once('exit', () => { if (/gh(\.exe)?$/i.test(child.spawnfile ?? '')) globalThis.trialGh.push({ ...one, end: performance.now() }) })
      })
      const s = (globalThis.trialProfile = new Session())
      s.connect()
      s.post('Profiler.enable')
      s.post('Profiler.setSamplingInterval', { interval: 1000 })
      s.post('Profiler.start')
    }).catch((e) => console.log('no profile: ' + e.message))
    await app.evaluate(() => {
      let last = performance.now()
      globalThis.trialStall = 0
      setInterval(() => { const now = performance.now(); globalThis.trialStall = Math.max(globalThis.trialStall, now - last - 10); last = now }, 10)
    })
    const page = await app.firstWindow()
    page.setDefaultTimeout(60_000)
    await page.evaluate(() => {
      let last = performance.now()
      window.trialStall = 0
      const tick = (now) => { window.trialStall = Math.max(window.trialStall, now - last); last = now; requestAnimationFrame(tick) }
      requestAnimationFrame(tick)
    })
    const stalls = async () => [await page.evaluate(() => { const s = window.trialStall; window.trialStall = 0; return s }), await app.evaluate(() => { const s = globalThis.trialStall; globalThis.trialStall = 0; return s })]
    const frames = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
    const step = async (label, act) => {
      try {
        await stalls()
        const from = performance.now()
        await act()
        await frames()
        const ms = performance.now() - from
        const [pageStall, mainStall] = await stalls()
        out[label] = [ms, pageStall, mainStall].map(Math.round)
      } catch (error) {
        failed++
        out[label] = [NaN, NaN, NaN]
        console.log(`FAIL ${name} ${label}: ${String(error.message).split('\n')[0]}`)
        await page.keyboard.press('Escape').catch(() => {})
      }
    }
    const shoot = async (file) => writeFileSync(join(shotsDir, `long-${name}-${turn}-${file}.png`), Buffer.from(await app.evaluate(async ({ BrowserWindow }) => {
      const wc = BrowserWindow.getAllWindows()[0].webContents
      wc.invalidate()
      await new Promise((r) => setTimeout(r, 300))
      return (await wc.capturePage()).toPNG().toString('base64')
    }), 'base64'))
    const metrics = () => app.evaluate(({ app }) => app.getAppMetrics().map((m) => ({ pid: m.pid, type: m.type, mb: m.memory.workingSetSize / 1024, cpu: m.cpu.cumulativeCPUUsage ?? 0 })))
    const memory = async (label) => { out[label] = [Math.round((await metrics()).reduce((n, m) => n + m.mb, 0)), 0, 0] }

    const up = await page.waitForFunction(() => document.querySelectorAll('.sidebar .session').length >= 1 && document.querySelector('.pane'), null, { timeout: 60_000 }).then(() => true, () => false)
    if (!up || turn > 1) await shoot('0-up')
    if (!up) throw new Error('did not come up: ' + (await page.evaluate(() => document.body.innerText)).slice(0, 400))
    await frames()
    out['start'] = [Date.now() - launched, ...(await stalls()).map(Math.round)]
    await page.waitForTimeout(8000 + 2000 * shape.running)
    out['the minute after the start'] = [0, ...(await stalls()).map(Math.round)]
    const stretches = await app.evaluate(() => new Promise((done) => globalThis.trialProfile.post('Profiler.stop', (err, got) => {
      if (err) return done([String(err.message)])
      const { nodes, samples, timeDeltas } = got.profile
      const byId = new Map(nodes.map((n) => [n.id, n]))
      const parent = new Map(nodes.flatMap((n) => (n.children ?? []).map((c) => [c, n.id])))
      const runs = []
      let run = null
      samples.forEach((id, i) => {
        if (byId.get(id).callFrame.functionName === '(idle)') { run = null; return }
        if (!run) runs.push((run = { us: 0, self: {}, whole: {} }))
        const us = timeDeltas[i]
        run.us += us
        const named = (n) => n.callFrame.functionName + ' ' + n.callFrame.url.split(/[\\/]/).at(-1) + ':' + n.callFrame.lineNumber
        run.self[named(byId.get(id))] = (run.self[named(byId.get(id))] ?? 0) + us
        for (const name of new Set((function up(at) { return at === undefined ? [] : [named(byId.get(at)), ...up(parent.get(at))] })(id))) run.whole[name] = (run.whole[name] ?? 0) + us
      })
      const top = (o, n) => Object.entries(o).sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, us]) => k + ' ' + Math.round(us / 1000)).join(' | ')
      done(runs.sort((a, b) => b.us - a.us).slice(0, 3).map((x) => Math.round(x.us / 1000) + ' ms. self: ' + top(x.self, 8) + ' || whole: ' + top(x.whole, 22)))
    }))).catch((e) => ['no profile: ' + e.message])
    const gh = await app.evaluate(() => globalThis.trialGh)
    if (gh.length) console.log(`GH ${name} ${turn}: ${gh.length} lookups, last started ${Math.round(Math.max(...gh.map((g) => g.at)) - Math.min(...gh.map((g) => g.at)))} ms after the first, all over after ${Math.round(Math.max(...gh.map((g) => g.end)) - Math.min(...gh.map((g) => g.at)))} ms, one takes ${Math.round(gh.map((g) => g.end - g.at).sort((a, b) => a - b)[Math.floor(gh.length / 2)])} ms`)
    else console.log(`GH ${name} ${turn}: none seen`)
    for (const line of stretches) console.log(`BUSY ${name} ${turn}: ${line}`)
    await memory('memory at rest (MB)')
    const before = await metrics()
    await page.waitForTimeout(20_000)
    const after = await metrics()
    out['CPU at rest (% of one core)'] = [after.reduce((n, m) => n + Math.max(0, m.cpu - (before.find((b) => b.pid === m.pid)?.cpu ?? m.cpu)), 0) / 20 * 100, ...(await stalls())].map((x) => Math.round(x * 10) / 10)
    await shoot('1-start')
    out['rows in the page'] = [await page.evaluate(() => document.querySelectorAll('*').length), await page.locator('.sidebar .session').count(), 0]

    const shown = (n) => page.waitForFunction((n) => document.querySelector('.window-workbench-name')?.textContent === n, n, { timeout: 30_000 })
    const desk = (n) => page.locator('.sidebar button.workbench').filter({ has: page.locator('.wb-name', { hasText: new RegExp(`^${n}\\s*$`) }) }).first()
    await step('switch workbench, first time', async () => { await desk('Desk 1').click({ force: true }); await shown('Desk 1') })
    await step('switch back', async () => { await desk('Desk 0').click({ force: true }); await shown('Desk 0') })
    await step('switch again', async () => { await desk('Desk 1').click({ force: true }); await shown('Desk 1') })
    await step('switch back again', async () => { await desk('Desk 0').click({ force: true }); await shown('Desk 0') })

    const side = page.locator('.sidebar')
    const box = await side.boundingBox()
    await page.mouse.move(box.x + box.width / 2, box.y + box.height * 0.7)
    await step('scroll the sidebar (40 turns of the wheel)', async () => { for (let i = 0; i < 40; i++) { await page.mouse.wheel(0, i < 30 ? 300 : -300); await page.waitForTimeout(16) } })
    await shoot('2-scrolled')

    // Ctrl+J: one used a while ago, by a word of its title.
    const jump = page.getByRole('textbox', { name: 'Jump to a session' })
    const old = sessions[Math.floor(shape.sessions * 0.7)]
    await step('open Ctrl+J', async () => { await page.keyboard.press('Control+j'); await jump.waitFor() })
    await shoot('3-jump')
    await step('type a letter', async () => { await jump.pressSequentially('F'); await page.waitForFunction(() => document.querySelectorAll('.jump-palette [role=option]').length > 0) })
    await step('type the title', async () => { await jump.fill(old.title); await page.getByRole('option', { name: new RegExp(old.title) }).first().waitFor() })
    await shoot('4-jump-typed')
    await step('go to it', async () => { await page.keyboard.press('Enter'); await page.waitForFunction((t) => [...document.querySelectorAll('.pane')].some((p) => p.textContent.includes(t)), old.title) })
    await page.waitForTimeout(2500)
    await shoot('5-jumped')
    // A past conversation the app has no session of, the oldest, by its title.
    await step('open Ctrl+J again', async () => { await page.keyboard.press('Control+j'); await jump.waitFor() })
    await step('Ctrl+J: the oldest past conversation by its title', async () => { await jump.fill('lighthouse'); await page.waitForFunction(() => [...document.querySelectorAll('.jump-palette [role=option]')].some((o) => o.textContent.includes('Plan the lighthouse move')), null, { timeout: 15_000 }) })
    await memory('memory after that (MB)')
    if (!(await jump.isVisible())) { await page.keyboard.press('Control+j'); await jump.waitFor() }
    await step('Ctrl+J: ten letters typed one by one', async () => { await jump.fill(''); await jump.pressSequentially('nightly jo') })
    await jump.fill('lighthouse')
    await page.waitForTimeout(500)
    console.log(`${name} ${turn}: the oldest past conversation, by its title in Ctrl+J: ${(await page.locator('.jump-palette [role=option]').allInnerTexts()).join(' | ') || (await page.locator('.jump-palette .palette-empty').innerText().catch(() => 'nothing'))}`)
    await shoot('6-jump-oldest')
    await page.keyboard.press('Escape')

    // History.
    await page.locator('.topbar .side-toggle').click()
    const right = page.locator('.right-side')
    await step('open History', async () => { await right.getByRole('tab', { name: 'History' }).click({ force: true }); await right.locator('.history-list[aria-busy="false"]').first().waitFor() })
    await step('History of all projects', async () => { await right.getByRole('radio', { name: 'All' }).click(); await right.locator('.history-row').first().waitFor() })
    await shoot('7-history')
    const search = right.locator('.history-search')
    const found = (words) => page.waitForFunction((w) => [...document.querySelectorAll('.right-side .history-snippet, .right-side .history-row')].some((s) => s.textContent.includes(w)), words, { timeout: 40_000 })
    await step('find a recent one by its title', async () => { await search.fill('Speed up date parsing (0)'); await found('Speed up date parsing (0)') })
    await step('find words said in the oldest', async () => { await search.fill(SAID_OLD); await found(SAID_OLD) })
    await shoot('8-history-said')
    await step('find the oldest by its title', async () => { await search.fill('lighthouse'); await found('Plan the lighthouse move') })
    await step('ten letters typed one by one', async () => { await search.fill(''); await search.pressSequentially('nightly jo') })
    await step('take the search off', async () => { await search.fill(''); await page.waitForFunction(() => document.querySelector('.right-side .history-list')?.getAttribute('aria-busy') === 'false') })
    await memory('memory after History (MB)')
    await page.locator('.topbar .side-toggle').click()

    await step('open Items', async () => { await page.locator('.sidebar .side-nav', { hasText: 'Items' }).click(); await page.locator('.items-page').waitFor(); await page.waitForFunction(() => document.querySelector('.items-page')?.textContent.includes('for good')) })
    await shoot('9-items')
    await step('leave Items', async () => { await desk('Desk 0').click({ force: true }); await shown('Desk 0') })

    await step('filter by status', async () => {
      const section = page.locator('section.side-section[aria-label="Sessions"]')
      await section.getByRole('button', { name: 'Filter and sort' }).click()
      await page.getByRole('menu', { name: 'Filter and sort' }).getByRole('menuitemradio', { name: 'Needs attention', exact: true }).click({ force: true })
      await section.getByText('No sessions match this status.').waitFor()
    })
    await step('take the filter off', async () => { await page.keyboard.press('Escape'); await page.locator('section.side-section[aria-label="Sessions"]').getByRole('button', { name: /^Clear status filter/ }).click({ force: true }); await page.locator('.sidebar .session').first().waitFor() })

    await step('open the usage by session', async () => {
      await page.locator('.usage-summary').first().click({ timeout: 10_000 })
      await page.getByRole('dialog', { name: 'Usage', exact: true }).getByRole('button', { name: 'Usage by session' }).click({ timeout: 10_000 })
      await page.getByRole('dialog', { name: 'Usage breakdown' }).getByRole('row').nth(1).waitFor({ timeout: 180_000 })
    })
    await step('until the usage is whole', async () => { await page.waitForFunction(() => !/Reading the records/.test(document.querySelector('[role=dialog]')?.textContent ?? ''), null, { timeout: 180_000 }) })
    await shoot('10-usage')
    await page.keyboard.press('Escape')
    await memory('memory at the end (MB)')
    out['longest at the end'] = [0, ...(await stalls()).map(Math.round)]
  } finally {
    await app.close().catch(() => {})
  }
  ;(table[name] ??= []).push(out)
  console.log(`${name} ${turn}: ${JSON.stringify(out)}`)
}

const made = {}
for (const name of ['few', 'many']) {
  const from = Date.now()
  const userData = tempFolder(`long-${name}-`)
  made[name] = { userData, sessions: setUp(userData, SHAPES[name]) }
  console.log(`made ${name} in ${Math.round((Date.now() - from) / 1000)} s: ${Math.round(sizeOf(join(userData, 'claude-config')).bytes / 1024 / 1024)} MB of conversations`)
}
// The first time for each reads everything; the second and third as on any later day.
for (let turn = 1; turn <= 3; turn++) for (const name of ['few', 'many']) await runOnce(name, made[name].userData, made[name].sessions, SHAPES[name], turn).catch((error) => { failed++; console.log(`FAIL ${name} ${turn}: ${error.message}`) })
for (const name of ['few', 'many']) {
  const { byName } = sizeOf(made[name].userData)
  console.log(`${name}, on disk after (KB): ${Object.entries(byName).filter(([n, b]) => b > 20_000 && !['claude-config', 'work', 'trees'].includes(n)).sort((a, b) => b[1] - a[1]).map(([n, b]) => `${n} ${Math.round(b / 1024)}`).join(', ')}`)
}
console.log('\nms / longest stall of the page / of the main process: first start, then the later two')
for (const label of Object.keys((table.many?.[0] ?? {}))) {
  const cell = (name) => (table[name] ?? []).map((r) => (r[label] ?? ['-']).join('/')).join('  ')
  console.log(`${label.padEnd(46)} few ${cell('few').padEnd(46)} many ${cell('many')}`)
}
console.log(failed ? `${failed} steps failed` : 'every step went through')
process.exit(0)
