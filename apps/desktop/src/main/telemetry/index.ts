import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { app, ipcMain, net } from 'electron'
import type { AppState } from '@oyakata/core'
import { stateWasThere } from '../firstRun'
import { DailyCounts, discardCounts, type Fact, type Metric } from './counts'
import { memoryBand, seen, settingFacts, setupStep, startupBand, used, type Seen } from './observe'
import { collectionBlock, usagePreference } from './policy'

declare const __USAGE_PROJECT_TOKEN__: string
// How often to look for something to send: an hour an agent is still working in, a day that ended while the app was left
// running, or a delivery to try again. Nothing is requested while there is none.
const interval = 15 * 60_000
let counts: DailyCounts | undefined
let agentsWorking = false
// What a person does to a window or a page. The pointer merely moving over one is not counted.
const operations = new Set(['mouseDown', 'mouseWheel', 'rawKeyDown', 'keyDown', 'touchStart', 'gestureTap'])

/** Told whenever an agent's status changes: starting, going on and finishing work are all activity. */
export function noteAgentsWorking(working: boolean): void {
  if (working || agentsWorking) counts?.active()
  agentsWorking = working
}

export function countUsage(metric: Metric, amount = 1): void {
  counts?.add(metric, amount)
}

export function noteUsage(fact: Fact, value: string): void {
  counts?.note(fact, value)
}

/** The features only a window knows were used. */
const fromWindows: readonly Metric[] = ['handoff', 'changes', 'jump', 'search']

/**
 * Notes what a saved state says, and the features its change since `before` shows were used. Returns
 * what to compare the next one with. The state is as the disk had it: one that cannot be read is
 * skipped, and nothing here may stop the app.
 */
function observeState(raw: unknown, before: Seen | undefined): Seen | undefined {
  if (!counts || usagePreference(raw) === undefined) return before
  try {
    const state = raw as AppState
    for (const [fact, value] of settingFacts(state)) noteUsage(fact, value)
    noteUsage('setup_step', setupStep(state) ?? 'installed')
    const now = seen(state)
    if (before) for (const metric of used(before, now)) countUsage(metric)
    return now
  } catch {
    return before
  }
}

function noteMemory(): void {
  if (!counts) return
  const kilobytes = app.getAppMetrics().reduce((sum, p) => sum + p.memory.workingSetSize, 0)
  noteUsage('memory_use', memoryBand(kilobytes / 1024))
}

export function countAgentStart(vendor: string, chatOnly: boolean, fresh: boolean | undefined, started: Promise<{ ok: boolean }>): void {
  const current = counts
  if (!current || !fresh || vendor === 'shell') return
  const agent = vendor === 'claude' || vendor === 'codex' || vendor === 'grok' || vendor === 'antigravity' ? vendor : 'other'
  const record = (ok: boolean) => {
    if (counts !== current) return
    current.add(ok ? agent : 'agent_start')
    if (ok) current.note('setup_step', 'session_started')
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
  const firstRun = startState === null && !stateWasThere(join(folder, 'state.json'), folder)
  const preference = firstRun ? true : usagePreference(startState)
  // A failed settings read must not silently re-enable collection when a window starts afresh.
  const unreadable = preference === undefined
  let workbenches = (startState as { workbenches?: unknown[] } | null)?.workbenches?.length ?? 1
  let timer: NodeJS.Timeout | undefined
  // The state as last seen, to tell what a change of it used.
  let last: Seen | undefined
  let lastPreference: boolean | undefined
  // Told once: turning collection off and on again is not another installation.
  let newInstallation = firstRun
  const apply = (enabled: boolean | undefined) => {
    if (enabled === lastPreference) return
    lastPreference = enabled
    if (enabled !== true) {
      clearInterval(timer)
      if (counts) counts.close(enabled === false)
      else if (enabled === false && existsSync(file)) discardCounts(file)
      counts = undefined
      // What is done while not collecting is not counted once collecting again.
      last = undefined
      return
    }
    if (block || unreadable) return
    try {
      counts = new DailyCounts(folder, app.getVersion(), process.platform, async (batch, signal) => {
        // net.fetch, not fetch: it goes by the proxy the computer names, as the rest of the app does.
        const response = await net.fetch('https://eu.i.posthog.com/batch/', {
          method: 'POST', redirect: 'error', credentials: 'omit', signal,
          headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ api_key: token, batch }),
        })
        return response.ok
      }, undefined, newInstallation)
    } catch { return }
    newInstallation = false
    // Starting the app, or turning the counts on, is a person doing something.
    counts.active()
    void counts.flush()
    timer = setInterval(() => {
      // A day the app is only left running still says how it was set up.
      last = observeState(state(), last)
      noteMemory()
      // A long turn changes no status, yet the agent is at work.
      if (agentsWorking) counts?.active()
      void counts?.flush()
    }, interval)
    timer.unref()
  }
  apply(preference)
  countUsage('app_started')
  noteUsage('setup_step', 'installed')
  last = observeState(startState, last)
  ipcMain.on('state:patch', () => {
    const saved = state()
    apply(usagePreference(saved))
    last = observeState(saved, last)
    const length = (saved as { workbenches?: unknown[] } | null)?.workbenches?.length
    if (typeof length === 'number') {
      if (length > workbenches) countUsage('workbench_created', length - workbenches)
      workbenches = length
    }
  })
  if (block || unreadable) return
  app.on('web-contents-created', (_event, contents) => {
    contents.on('input-event', (_input, input) => {
      if (operations.has(input.type)) counts?.active()
    })
  })
  ipcMain.on('telemetry:feature', (_event, name: unknown) => {
    const metric = fromWindows.find((m) => m === name)
    if (metric) countUsage(metric)
  })
  app.once('browser-window-created', (_event, window) => {
    window.once('ready-to-show', () => noteUsage('startup_time', startupBand(process.uptime())))
  })
  // A first measure once the app has settled; the timer takes the later ones.
  setTimeout(noteMemory, 60_000).unref()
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
