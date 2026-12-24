// What the saved state and the app's own measures say, as values from closed lists. Nothing a person
// typed (a name, a folder, a command, a model) is ever passed on from here.
import {
  defaultSessionView, defaultVendor, everyWorkbench, isFileTab, isScheduledTab, isWebTab, keepAwakeMode, languageSetting, newSessionDefaults,
  notificationDelivery, panesOf, tabsOf, themeSetting, type AppState,
} from '@oyakata/core'
import type { Fact, Metric } from './counts'

export type Facts = [Fact, string][]

/** The settings that are a choice among a few. `counts.ts` drops any value it does not list. */
export function settingFacts(state: AppState): Facts {
  const settings = state.settings
  const agent = defaultVendor(settings)
  const known = agent === 'claude' || agent === 'codex' || agent === 'grok' || agent === 'antigravity' || agent === 'shell'
  return [
    ['setting_theme', themeSetting(settings)],
    ['setting_language', languageSetting(settings)],
    ['setting_session_view', defaultSessionView(settings)],
    ['setting_default_agent', known ? agent : 'other'],
    ['setting_permission', newSessionDefaults(settings, agent).permission ?? 'agent_default'],
    ['setting_keep_awake', keepAwakeMode(settings)],
    ['setting_notify_finished', notificationDelivery(settings, 'finished')],
    ['setting_notify_needs_you', notificationDelivery(settings, 'needs-you')],
    ['setting_phone', settings?.mobile ? 'on' : 'off'],
  ]
}

/** How far the way to a first conversation the state shows: none of it, a session, a conversation. */
export function setupStep(state: AppState): 'session_started' | 'message_sent' | undefined {
  const agents = state.sessions.filter((s) => s.vendor !== 'shell' && !s.draft)
  if (agents.some((s) => s.lastActiveAt !== undefined)) return 'message_sent'
  return agents.length ? 'session_started' : undefined
}

export interface Seen {
  tabs: Set<string>
  workbench: string
}

/** How many workbenches a state as the disk had it holds, with those put away: taking one out again is not making one. */
export function workbenchesHeld(raw: unknown): number {
  const { workbenches, archivedWorkbenches } = (raw ?? {}) as { workbenches?: unknown; archivedWorkbenches?: unknown }
  return [workbenches, archivedWorkbenches].reduce<number>((n, list) => n + (Array.isArray(list) ? list.length : 0), 0)
}

export function seen(state: AppState): Seen {
  return { tabs: new Set(everyWorkbench(state).flatMap((w) => panesOf(w.layout).flatMap(tabsOf))), workbench: state.activeWorkbenchId }
}

/** The features a change of the state shows were used. */
export function used(before: Seen, after: Seen): Metric[] {
  const metrics: Metric[] = []
  for (const tab of after.tabs) {
    if (before.tabs.has(tab)) continue
    if (isFileTab(tab)) metrics.push('editor')
    else if (isWebTab(tab)) metrics.push('browser')
    else if (isScheduledTab(tab)) metrics.push('scheduled')
  }
  if (before.workbench !== after.workbench) metrics.push('workbench_switch')
  return metrics
}

export const startupBand = (seconds: number): string =>
  seconds < 1 ? 'under_1s' : seconds < 2 ? 'under_2s' : seconds < 4 ? 'under_4s' : seconds < 8 ? 'under_8s' : '8s_or_more'

export const memoryBand = (megabytes: number): string =>
  megabytes < 300 ? 'under_300mb' : megabytes < 500 ? 'under_500mb' : megabytes < 800 ? 'under_800mb'
    : megabytes < 1200 ? 'under_1200mb' : megabytes < 2000 ? 'under_2000mb' : '2000mb_or_more'
