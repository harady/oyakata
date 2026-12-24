// A trial, not for main: what the measurements of long lists share.

import { _electron as electron } from 'playwright-core'
import { cpus } from 'node:os'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { perfTarget } from './perf-target.mjs'

export const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
export const until = async (fn, ms = 60_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) if (await Promise.resolve().then(fn).catch(() => false)) return true
  throw new Error(`waited for: ${String(fn).slice(0, 160)}`)
}

export async function launch(userData, env = {}) {
  const target = perfTarget(appDir, userData)
  const at = Date.now()
  const app = await electron.launch({ ...target, env: { ...target.env, ...env } })
  const page = await app.firstWindow()
  await page.waitForSelector('.sidebar', { timeout: 60_000 })
  return { app, page, startMs: Date.now() - at }
}

/** Asks of the page to the main process, by name, from now on. */
export const countAsks = (app) => app.evaluate(({ ipcMain }) => {
  const asks = (globalThis.__asks = {})
  for (const [name, own] of ipcMain._invokeHandlers) ipcMain._invokeHandlers.set(name, (...a) => { asks[name] = (asks[name] ?? 0) + 1; return own(...a) })
})
export const asksSince = (app) => app.evaluate(() => { const a = { ...globalThis.__asks }; for (const k of Object.keys(globalThis.__asks ?? {})) delete globalThis.__asks[k]; return a })

/** The CPU used in `seconds`, in ms for each second, by kind of process; and the memory of each kind now. */
export async function use(app, seconds) {
  const read = () => app.evaluate(({ app, webContents }) => {
    const kinds = new Map(webContents.getAllWebContents().map((w) => [w.getOSProcessId(), w.getType() === 'webview' ? 'webviews' : w.getOwnerBrowserWindow?.()?.getSize()[0] < 500 ? 'phone' : 'window']))
    return app.getAppMetrics().map((m) => ({ pid: m.pid, kind: m.type === 'Browser' ? 'main' : kinds.get(m.pid) ?? 'other', cpu: m.cpu.cumulativeCPUUsage ?? 0, own: (m.memory.privateBytes ?? 0) / 1024 }))
  })
  const before = await read()
  const at = Date.now()
  await sleep(seconds * 1000)
  const after = await read()
  const took = (Date.now() - at) / 1000
  const out = {}
  for (const m of after) {
    const was = before.find((b) => b.pid === m.pid)
    out[`cpu ${m.kind}`] = (out[`cpu ${m.kind}`] ?? 0) + Math.max(0, (m.cpu - (was?.cpu ?? m.cpu)) * 1000 / took)
    out[`MB ${m.kind}`] = (out[`MB ${m.kind}`] ?? 0) + m.own
  }
  return out
}

/** Starts to watch how late the main loop is; the longest, when stopped. */
export const watchMain = (app) => app.evaluate(() => {
  let last = performance.now(), longest = 0
  const timer = setInterval(() => { const now = performance.now(); longest = Math.max(longest, now - last - 10); last = now }, 10)
  globalThis.__stall = () => { clearInterval(timer); return longest }
})
export const mainStall = (app) => app.evaluate(() => globalThis.__stall())

/** ms from pressing what `press` finds till `done` holds and is painted. Both are source text, run in the page. */
export const pressed = (page, press, done = 'true') => page.evaluate(async ([press, done]) => {
  const frame = () => new Promise((r) => requestAnimationFrame(r))
  await frame()
  const at = performance.now()
  new Function(press)()
  const ok = new Function(`return ${done}`)
  for (const end = at + 60_000; !ok(); await new Promise((r) => setTimeout(r, 2))) if (performance.now() > end) throw new Error(`never: ${done}`)
  await frame(); await new Promise((r) => setTimeout(r, 0))
  return performance.now() - at
}, [press, done])

/** Changes a session's title in the window once a second, as another window would, till stopped. */
export const changeTitles = (app, id) => app.evaluate(({ BrowserWindow }, id) => {
  let n = 0
  const w = BrowserWindow.getAllWindows().find((x) => x.getSize()[0] >= 500)
  globalThis.__titles = setInterval(() => w.webContents.send('state:patched', { sessions: { change: [{ id, set: { title: `Working ${++n}` } }] } }, 1e9), 1000)
}, id)
export const stopTitles = (app) => app.evaluate(() => clearInterval(globalThis.__titles))

const middle = (v) => { const s = [...v].sort((a, b) => a - b); return (s[Math.floor((s.length - 1) / 2)] + s[Math.floor(s.length / 2)]) / 2 }
/** Runs each arm in turn, the order turned round each time, and prints the middle of each number. */
export async function compare(name, arms, rounds, once) {
  const all = Object.fromEntries(Object.keys(arms).map((a) => [a, []]))
  let failed = 0
  for (let round = 0; round < rounds; round++) {
    const names = Object.keys(arms)
    for (const arm of round % 2 ? names.reverse() : names) {
      try {
        const got = await once(arms[arm])
        all[arm].push(got)
        console.log(`READING ${name} ${arm} ${round} ${JSON.stringify(got, (_, v) => (typeof v === 'number' ? Math.round(v * 100) / 100 : v))}`)
      } catch (error) { failed++; console.log(`FAIL ${name} ${arm} ${round}: ${String(error.stack ?? error).slice(0, 700)}`) }
    }
  }
  const labels = new Set(Object.values(all).flat().flatMap((g) => Object.keys(g).filter((k) => typeof g[k] === 'number')))
  for (const label of labels) console.log(`RESULT ${name} | ${label} | ${Object.entries(all).map(([arm, got]) => {
    const v = got.map((g) => g[label]).filter((x) => typeof x === 'number')
    return v.length ? `${arm} ${middle(v).toFixed(1)} (${Math.min(...v).toFixed(1)} to ${Math.max(...v).toFixed(1)})` : `${arm} -`
  }).join(' | ')}`)
  process.exit(failed ? 1 : 0)
}
