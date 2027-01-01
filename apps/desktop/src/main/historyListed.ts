// What the history worker has listed, kept by the app itself: the worker is stopped when it rests
// (see history.ts), and a new one knows no list. Only what a worker listed is here, never what a
// window sent, so a window still cannot have a file read that no list gave.

import type { HistoryVendor, PastConversation } from '@oyakata/core'

export type ListedFile = Pick<PastConversation, 'vendor' | 'cwd'>
type Entry = Pick<PastConversation, 'file' | 'vendor'>

/** Lists kept, of windows and the phone, by the agents chosen: the oldest are let go. */
const LISTS = 16

const key = (caller: string, vendors: unknown) => `${caller} ${Array.isArray(vendors) ? [...vendors].map(String).sort().join() : '*'}`

function remember<T>(entries: Map<string, T>, name: string, value: T, max: number): void {
  entries.delete(name)
  entries.set(name, value)
  if (entries.size > max) entries.delete(entries.keys().next().value!)
}

export function historyListed(max: number) {
  const files = new Map<string, ListedFile>()
  const lists = new Map<string, readonly Entry[]>()
  const latest = new Map<string, readonly Entry[]>()
  return {
    /** A list given; `caller`: whose text search goes by it (none: nobody's). */
    note(conversations: readonly PastConversation[], vendors: unknown, caller?: string): void {
      for (const { file, vendor, cwd } of conversations) remember(files, file, { vendor, cwd }, max)
      if (caller === undefined) return
      const list = conversations.map(({ file, vendor }) => ({ file, vendor }))
      remember(lists, key(caller, vendors), list, LISTS)
      remember(latest, caller, list, LISTS)
    },
    /** The record of a file listed, or undefined. */
    file(file: unknown): ListedFile | undefined {
      return typeof file === 'string' ? files.get(file) : undefined
    },
    /** The files a caller's text search looks in: its list of those agents, else those of them in its latest. */
    searched(caller: string, vendors: unknown): string[] {
      const list = lists.get(key(caller, vendors)) ?? latest.get(caller) ?? []
      return list.filter((c) => !Array.isArray(vendors) || vendors.includes(c.vendor as HistoryVendor)).map((c) => c.file)
    },
    forget(file: string): void {
      files.delete(file)
      for (const all of [lists, latest]) for (const [name, list] of all) all.set(name, list.filter((c) => c.file !== file))
    },
  }
}
