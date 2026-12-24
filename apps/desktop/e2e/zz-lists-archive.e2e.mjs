// A trial, not for main: the archive with few and many workbenches, and as many sessions archived on their own.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { closeApp, tempFolder } from './testData.mjs'
import { asksSince, changeTitles, compare, countAsks, launch, pressed, sleep, stopTitles, until, use } from './zz-lists.mjs'

await compare('archive', { 'none': [0, 0], '3 workbenches': [3, 0], '100 workbenches': [100, 0], '300 sessions alone': [0, 300] }, 1, async ([benches, alone]) => {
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
    await countAsks(app)
    const rest = await use(app, 15)
    const asks = await asksSince(app)
    await changeTitles(app, 's0'); await sleep(1000)
    const folded = await use(app, 15)
    await stopTitles(app)
    const out = { startMs, 'rest: cpu window': rest['cpu window'], 'rest: cpu main': rest['cpu main'], 'MB window': rest['MB window'], 'MB main': rest['MB main'], 'folded, a title a second: cpu window': folded['cpu window'], asks }
    if (benches || alone) {
      out['open ms'] = await pressed(page, "document.querySelector('.project.archived .project-toggle').click()", `document.querySelectorAll('${benches ? '.archived-workbenches .workbench' : '.project.archived .session'}').length > 0`)
      out.rows = await page.locator(benches ? '.archived-workbenches .workbench' : '.project.archived .session').count()
      const still = await use(app, 15)
      await changeTitles(app, 's0'); await sleep(1000)
      const open = await use(app, 15)
      await stopTitles(app)
      out['open: cpu window'] = still['cpu window']
      out['open, a title a second: cpu window'] = open['cpu window']
      out['open: MB window'] = open['MB window']
      if (benches) out['open one ms'] = await pressed(page, "document.querySelector('.archived-workbenches .workbench').click()", "document.querySelectorAll('.archived-workbenches .wb-sessions .session').length === 3")
    }
    return out
  } finally { await closeApp(app) }
})
