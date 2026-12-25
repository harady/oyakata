// A trial, not for main: the archive with few and many workbenches, and as many sessions archived on their own.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { closeApp, tempFolder } from './testData.mjs'
import { asksSince, changeTitles, compare, countAsks, launch, pressed, sleep, stopTitles, until, use } from './zz-lists.mjs'

await compare('archive profile', { 'none': [0, 0], '3 workbenches': [3, 0], '100 workbenches': [100, 0], '300 sessions alone': [0, 300] }, 2, async ([benches, alone]) => {
  const userData = tempFolder('lists-')
  const work = join(userData, 'work'); mkdirSync(work)
  const at = Date.now() - 3_600_000
  const session = (id, more = {}) => ({ id, vendor: 'shell', cwd: work, title: `Session ${id}`, createdAt: at, lastActiveAt: at, ...more })
  const sessions = Array.from({ length: 10 }, (_, i) => session(`s${i}`))
  const archivedWorkbenches = Array.from({ length: benches }, (_, i) => {
    const ids = [0, 1, 2].map((n) => `a${i}_${n}`)
    sessions.push(...ids.map((id) => session(id, { archived: true })))
    return { id: `wb_a${i}`, name: `Put away ${i}`, archivedAt: at + i, layout: { kind: 'pane', id: `p_a${i}`, sessionId: ids[0], tabs: ids } }
  })
  for (let i = 0; i < alone; i++) sessions.push(session(`o${i}`, { archived: true }))
  writeFileSync(join(userData, 'state.json'), JSON.stringify({ version: 2, chosenPermissions: true, sessions, workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'pane', id: 'p', sessionId: null } }], activeWorkbenchId: 'wb', ...(benches ? { archivedWorkbenches } : {}) }))
  const { app, page, startMs } = await launch(userData)
  try {
    await until(async () => (await page.locator('.sidebar .session').count()) >= 10)
    await sleep(8000)
    // Where the time of a change goes: script, style and layout, and the functions it is spent in.
    const cdp = await page.context().newCDPSession(page)
    await cdp.send('Performance.enable')
    await cdp.send('Profiler.enable')
    await cdp.send('Profiler.setSamplingInterval', { interval: 200 })
    const metrics = async () => Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map((m) => [m.name, m.value]))
    await changeTitles(app, 's0'); await sleep(1500)
    const was = await metrics()
    await sleep(20_000)
    const now = await metrics()
    await cdp.send('Profiler.start')
    await sleep(20_000)
    const { profile } = await cdp.send('Profiler.stop')
    await stopTitles(app)
    const out = Object.fromEntries(['ScriptDuration', 'RecalcStyleDuration', 'LayoutDuration', 'TaskDuration', 'V8CompileDuration'].map((k) => [k + ' ms a change', (now[k] - was[k]) * 1000 / 20]))
    out.nodes = now.Nodes; out.listeners = now.JSEventListeners
    const nodes = new Map(profile.nodes.map((n) => [n.id, { ...n, self: 0 }]))
    profile.samples.forEach((id, k) => { nodes.get(id).self += profile.timeDeltas[k] / 1000 })
    const own = {}, whole = {}
    const walk = (n, above) => {
      const name = `${n.callFrame.functionName || '(anonymous)'}@${n.callFrame.url.split('/').pop()}:${n.callFrame.lineNumber + 1}:${n.callFrame.columnNumber}`
      own[name] = (own[name] ?? 0) + n.self
      let total = n.self
      for (const c of n.children ?? []) total += walk(nodes.get(c), new Set([...above, name]))
      if (!above.has(name)) whole[name] = (whole[name] ?? 0) + total
      return total
    }
    walk(nodes.get(profile.nodes[0].id), new Set())
    const top = (o, n) => Object.entries(o).sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, v]) => `${(v / 20).toFixed(2)} ${k}`)
    console.log(`PROFILE ${benches}/${alone} OWN ${top(own, 30).join(' ; ')}`)
    console.log(`PROFILE ${benches}/${alone} WHOLE ${top(whole, 70).join(' ; ')}`)
    return out
  } finally { await closeApp(app) }
})
