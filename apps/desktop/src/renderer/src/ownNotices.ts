import { builtInModels, modelNameFromId, permissionChoices, type ChatNotice, type ClaudeStreamEvent } from '@oyakata/core'
import { useSyncExternalStore } from 'react'
import { t } from './i18n'

/**
 * What the app itself says in a chat while it runs, each line where it happened: a folder that was
 * added, and a choice the agent's settings refused. The agent records nothing of it, so the lines
 * are kept here, as long as the window is.
 */
type Own = { id: string; at: number; text: () => string }
type Refused = Extract<ClaudeStreamEvent, { kind: 'option-refused' }>

const own = new Map<string, Own[]>()
const listeners = new Set<() => void>()
const NONE: Own[] = []
let following = false

function follow(): void {
  if (following) return
  following = true
  window.oyakata.onStreamEvent((sessionId, event) => {
    if (event.kind === 'option-refused') note(sessionId, 'refused', () => refusedText(event))
  })
}

const subscribe = (listener: () => void) => {
  follow()
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

function note(sessionId: string, what: string, text: () => string): void {
  const before = own.get(sessionId) ?? NONE
  own.set(sessionId, [...before, { id: `${what}:${before.length}`, at: Date.now(), text }])
  listeners.forEach((listener) => listener())
}

export function noteAddedFolder(sessionId: string, path: string): void {
  note(sessionId, 'added-folder', () => t('Added working folder: {path}', { path }))
}

function refusedText({ vendor, option, asked, used, own }: Refused): string {
  if (option === 'model') {
    // An alias is named by its family alone ("Opus"), as the list of models writes it.
    const name = (id: string) => (builtInModels(vendor).some((m) => m.id === id) ? id.charAt(0).toUpperCase() + id.slice(1) : modelNameFromId(id))
    return used
      ? t('Your organization’s settings do not allow {name}. {used} is used instead.', { name: name(asked), used: name(used) })
      : t('Your organization’s settings do not allow {name}.', { name: name(asked) })
  }
  const label = permissionChoices(vendor).find((p) => p.id === asked)?.label
  const name = label ? t(label) : asked
  // Claude Code does not say whose settings: the person's own can turn a mode off too.
  return own
    ? t('{name} is not allowed by the settings of Claude Code, your organization’s or your own.', { name })
    : t('Your organization’s settings do not allow {name}.', { name })
}

export function useOwnNotices(sessionId: string): Own[] {
  return useSyncExternalStore(subscribe, () => own.get(sessionId) ?? NONE)
}

/** The conversation with each line before the first message sent after it. Those of before a /clear are gone. */
export function withOwnNotices<T extends { kind: string; at?: unknown }>(shown: T[], notices: Own[], clearedAt = 0): (T | ChatNotice)[] {
  const out: (T | ChatNotice)[] = [...shown]
  for (const { id, at, text } of notices) {
    if (at < clearedAt) continue
    const next = out.findIndex((item) => item.kind === 'user' && typeof (item as { at?: unknown }).at === 'number' && (item as { at: number }).at > at)
    const line: ChatNotice = { kind: 'notice', id, text: text() }
    out.splice(next < 0 ? out.length : next, 0, line)
  }
  return out
}
