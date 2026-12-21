import type { ChatNotice } from '@oyakata/core'
import { useSyncExternalStore } from 'react'
import { t } from './i18n'

/**
 * The folders added to a chat while it runs, each said in the conversation where it was added. The
 * agent records nothing of it, so the lines are kept here, as long as the window is.
 */
type Added = { path: string; at: number }

const added = new Map<string, Added[]>()
const listeners = new Set<() => void>()
const NONE: Added[] = []

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

export function noteAddedFolder(sessionId: string, path: string): void {
  added.set(sessionId, [...(added.get(sessionId) ?? NONE), { path, at: Date.now() }])
  listeners.forEach((listener) => listener())
}

export function useAddedFolders(sessionId: string): Added[] {
  return useSyncExternalStore(subscribe, () => added.get(sessionId) ?? NONE)
}

/** The conversation with each line before the first message sent after it. Those of before a /clear are gone. */
export function withAddedFolders<T extends { kind: string; at?: unknown }>(shown: T[], folders: Added[], clearedAt = 0): (T | ChatNotice)[] {
  const out: (T | ChatNotice)[] = [...shown]
  for (const { path, at } of folders) {
    if (at < clearedAt) continue
    const next = out.findIndex((item) => item.kind === 'user' && typeof (item as { at?: unknown }).at === 'number' && (item as { at: number }).at > at)
    const line: ChatNotice = { kind: 'notice', id: `added-folder:${at}`, text: t('Added working folder: {path}', { path }) }
    out.splice(next < 0 ? out.length : next, 0, line)
  }
  return out
}
