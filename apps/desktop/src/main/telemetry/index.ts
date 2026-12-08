import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { app, ipcMain } from 'electron'
import { DailyCounts, discardCounts, type Metric } from './counts'
import { collectionBlock, usagePreference } from './policy'

declare const __USAGE_PROJECT_TOKEN__: string
// How often to look for a finished day to send: an app left running passes midnight, and a failed
// delivery is tried again. Nothing is requested while there is none.
const interval = 15 * 60_000
let counts: DailyCounts | undefined

export function countUsage(metric: Metric, amount = 1): void {
  counts?.add(metric, amount)
}

export function countAgentStart(vendor: string, chatOnly: boolean, fresh: boolean | undefined, started: Promise<{ ok: boolean }>): void {
  const current = counts
  if (!current || !fresh || vendor === 'shell') return
  const agent = vendor === 'claude' || vendor === 'codex' || vendor === 'grok' || vendor === 'antigravity' ? vendor : 'other'
  const record = (ok: boolean) => {
    if (counts !== current) return
    current.add(ok ? agent : 'agent_start')
    if (ok && chatOnly) current.add('chat_only_started')
  }
  void started.then((result) => record(result.ok), () => record(false))
}

/** Registered after the app's state patch handler, before any window opens. */
export function startTelemetry(state: () => unknown): void {
  const token = __USAGE_PROJECT_TOKEN__
  const block = collectionBlock(app.isPackaged, token, process.env)
  ipcMain.handle('telemetry:block', () => block)
  const folder = app.getPath('userData')
  const file = join(folder, 'telemetry-counts.json')
  if (block && !existsSync(file)) return
  const startState = state()
  const firstRun = startState === null && !existsSync(join(folder, 'state.json'))
  const preference = firstRun ? true : usagePreference(startState)
  // A failed settings read must not silently re-enable collection when a window starts afresh.
  const unreadable = preference === undefined
  let workbenches = (startState as { workbenches?: unknown[] } | null)?.workbenches?.length ?? 1
  let timer: NodeJS.Timeout | undefined
  let lastPreference: boolean | undefined
  const apply = (enabled: boolean | undefined) => {
    if (enabled === lastPreference) return
    lastPreference = enabled
    if (enabled !== true) {
      clearInterval(timer)
      if (counts) counts.close(enabled === false)
      else if (enabled === false && existsSync(file)) discardCounts(file)
      counts = undefined
      return
    }
    if (block || unreadable) return
    try {
      counts = new DailyCounts(folder, app.getVersion(), process.platform, async (batch, signal) => {
        const response = await fetch('https://eu.i.posthog.com/batch/', {
          method: 'POST', redirect: 'error', credentials: 'omit', signal,
          headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ api_key: token, batch }),
        })
        return response.ok
      })
    } catch { return }
    void counts.flush()
    timer = setInterval(() => void counts?.flush(), interval)
    timer.unref()
  }
  apply(preference)
  countUsage('app_started')
  ipcMain.on('state:patch', () => {
    const saved = state()
    apply(usagePreference(saved))
    const length = (saved as { workbenches?: unknown[] } | null)?.workbenches?.length
    if (typeof length === 'number') {
      if (length > workbenches) countUsage('workbench_created', length - workbenches)
      workbenches = length
    }
  })
  if (block || unreadable) return
  process.on('uncaughtExceptionMonitor', () => {
    countUsage('crash')
    counts?.checkpoint()
  })
  app.on('render-process-gone', (_event, contents, details) => {
    if (contents.getType() === 'window' && ['crashed', 'oom', 'abnormal-exit'].includes(details.reason)) countUsage('crash')
  })
  app.once('will-quit', () => {
    clearInterval(timer)
    counts?.close(false)
    counts = undefined
  })
}
