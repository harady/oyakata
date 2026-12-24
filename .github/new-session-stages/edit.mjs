// Puts stages.ts into a checkout's app (`node edit.mjs <checkout> <perf.mjs to go by>`), and the
// measurement of opening a new session into its perf.mjs.
import { copyFileSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const [checkout, perf] = process.argv.slice(2)
const app = join(checkout, 'apps', 'desktop')
copyFileSync(join(import.meta.dirname, 'stages.ts'), join(app, 'src', 'main', 'stages.ts'))
const index = join(app, 'src', 'main', 'index.ts')
const main = readFileSync(index, 'utf8').replaceAll('\r\n', '\n')
const guard = "import './ipcGuard'\n"
if (main.split(guard).length !== 2) throw new Error('no place in index.ts')
writeFileSync(index, main.replace(guard, `import './stages'\n${guard}`))

const s = readFileSync(perf, 'utf8').replaceAll('\r\n', '\n')
const at = "    const newSessionMs = await measureNewSession(page, pane)"
if (s.split(at).length !== 2) throw new Error('no place')
const add = `    {
      const first = pane
      await page.waitForTimeout(1500)
      const tick = () => { let last = performance.now(); globalThis.stood = 0; setInterval(() => { const now = performance.now(); globalThis.stood = Math.max(globalThis.stood, Math.round(now - last)); last = now }, 20) }
      tick(); await page.evaluate(tick); await app.evaluate(tick)
      const cdp = await page.context().newCDPSession(page); await cdp.send('Performance.enable')
      const spent = async () => Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map((m) => [m.name, m.value]))
      const before = await spent()
      const wall = Date.now(), t0 = performance.now(), at = []
      const mark = () => at.push(Math.round(performance.now() - t0))
      await first.getByRole('button', { name: 'New session in this pane' }).click({ force: true })
      const go = first.getByRole('button', { name: 'Start in the terminal' })
      await go.waitFor(); mark()
      await go.click(); mark()
      await first.locator('.tab.on').filter({ hasText: 'Claude · work' }).waitFor({ timeout: 30_000 }); mark()
      await first.locator('.xterm-rows').getByText(/stand-in agent screen line/).first().waitFor({ timeout: 30_000 }); mark()
      const stages = await app.evaluate(() => globalThis.stages)
      const least = Number(process.env.STAGES_LEAST ?? 0)
      const said = stages.filter(([step, began, took]) => began + took >= wall && took >= least).map(([step, began, took]) => step.replaceAll(' ', '_') + '@' + (began - wall) + '+' + took)
      console.log('NEWSESSION page,pressed,tab,screen ' + at.join(',') + ' stood page,main,check ' + [await page.evaluate(() => globalThis.stood), await app.evaluate(() => globalThis.stood), globalThis.stood].join(',') + ' stages ' + (said.join(' ') || 'none'))
      const after = await spent()
      console.log('PAGE ' + ['TaskDuration', 'ScriptDuration', 'RecalcStyleDuration', 'LayoutDuration', 'RecalcStyleCount', 'LayoutCount'].map((k) => k + '=' + ((after[k] - before[k]) * 1000).toFixed(1)).join(' '))
      await app.close()
      process.exit(0)
    }
`
writeFileSync(join(app, 'e2e', 'perf.mjs'), s.replace(at, () => add + at))
