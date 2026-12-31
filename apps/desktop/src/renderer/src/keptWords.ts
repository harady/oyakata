// Words someone is writing in a box, kept until they are sent or taken back: while the box is not on
// the page, and in this window's storage, so that a restart does not lose them. A box asks for its
// words by a name of its own. For a chat's message box see chatDraft.ts.

import { loadJson, saveJson } from './storage.ts'

/** Names kept at most: the oldest are let go. */
const MOST = 40
/** Longest text kept, never cut: a cut one would look whole. */
const LONGEST = 200_000
/** Typing is written to the storage once it rests. */
const WRITE_AFTER_MS = 300

export interface KeptWords {
  get(name: string): string | undefined
  has(name: string): boolean
  /** Whether they were written before this window opened, and are not touched in it yet. */
  left(name: string): boolean
  names(): string[]
  set(name: string, words: string): void
  /** After sending, only discard the draft that was sent. Omit the text to discard unconditionally. */
  delete(name: string, sent?: string): void
  /** Everything is let go. */
  clear(): void
}

const writers = new Set<() => void>()
/** Writes what was typed and is not in the storage yet: the page is about to go. */
export function writeKeptWords(): void {
  for (const write of writers) write()
}

export function keptWords(key: string, load: (key: string) => unknown = loadJson, save: (key: string, value: unknown) => void = saveJson): KeptWords {
  const here = new Map<string, string>()
  // Keep the text being replaced until the pending write, in case the reply is sent first.
  const unsaved = new Map<string, string | undefined>()
  let timer: ReturnType<typeof setTimeout> | undefined
  // Read each time: another window keeps its own there too.
  const stored = (): Map<string, string> => {
    const raw = load(key)
    return new Map(raw && typeof raw === 'object' && !Array.isArray(raw) ? Object.entries(raw).filter((e): e is [string, string] => typeof e[1] === 'string') : [])
  }
  const write = () => {
    clearTimeout(timer)
    timer = undefined
    if (!unsaved.size) return
    const all = stored()
    for (const name of unsaved.keys()) {
      const words = here.get(name)
      // Again last, so the oldest are the first let go.
      all.delete(name)
      if (words?.trim() && words.length <= LONGEST) all.set(name, words)
    }
    unsaved.clear()
    save(key, Object.fromEntries([...all].slice(-MOST)))
  }
  writers.add(write)
  globalThis.window?.addEventListener?.('pagehide', write)
  return {
    get: (name) => here.get(name) ?? stored().get(name),
    has: (name) => here.has(name) || stored().has(name),
    left: (name) => !here.has(name) && stored().has(name),
    names: () => [...new Set([...stored().keys(), ...here.keys()])],
    set(name, words) {
      if (!unsaved.has(name)) unsaved.set(name, here.get(name) ?? stored().get(name))
      here.set(name, words)
      timer ??= setTimeout(write, WRITE_AFTER_MS)
    },
    delete(name, sent) {
      if (sent !== undefined) {
        if (here.has(name) && here.get(name) !== sent) return
        const saved = stored().get(name)
        if (saved !== sent && saved !== unsaved.get(name)) {
          // Another window saved a different reply. Drop only this window's copy and pending write.
          here.delete(name)
          unsaved.delete(name)
          return
        }
      }
      here.delete(name)
      unsaved.set(name, undefined)
      write()
    },
    clear() {
      here.clear()
      unsaved.clear()
      clearTimeout(timer)
      timer = undefined
      save(key, {})
    },
  }
}
