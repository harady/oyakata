// Watches Claude Code's session files for names people give conversations
// with `/rename`, so the tabs can show them, and for each conversation's name
// now, so a name given in the app can be sent again when Claude Code has
// another (see `claudeNames` in @oyakata/core).

import { readdirSync, readFileSync, type FSWatcher } from 'node:fs'
import { join } from 'node:path'
import { claudeNames, type ClaudeNames } from '@oyakata/core'
import { watchUntilGone } from './folderWatch.ts'
import { timed } from '../shared/slowCalls.ts'
import { claudeHomes, onAccountHomes } from './vendorHome.ts'

const SETTLE_MS = 400
const RETRY_MS = 30_000

/** One for each account's folder, by the folder. */
const watchers = new Map<string, FSWatcher>()
let timer: ReturnType<typeof setTimeout> | null = null
let retry: ReturnType<typeof setInterval> | null = null
const NONE: ClaudeNames = { chosen: [], current: [] }
let last: ClaudeNames = NONE
let lastKey = JSON.stringify(NONE)

function sessionsDirs(): string[] {
  return claudeHomes().map((home) => join(home, 'sessions'))
}

function readNames(): ClaudeNames {
  const texts: string[] = []
  for (const dir of sessionsDirs()) {
    try {
      for (const f of readdirSync(dir)) {
        if (!f.endsWith('.json')) continue
        try {
          texts.push(readFileSync(join(dir, f), 'utf8'))
        } catch {
          // Claude Code removes a file when its session ends.
        }
      }
    } catch {
      // Claude Code has not run with this account yet.
    }
  }
  return texts.length ? claudeNames(texts) : NONE
}

/** The names found so far, for a window that just opened. */
export function currentClaudeNames(): ClaudeNames {
  return last
}

/** Calls `onChange` whenever the names change. */
export function watchClaudeNames(onChange: (names: ClaudeNames) => void): void {
  const refresh = () => {
    timer = null
    const names = timed("reading the names of Claude Code's sessions", readNames)
    const key = JSON.stringify(names)
    if (key === lastKey) return
    last = names
    lastKey = key
    onChange(names)
  }
  /** Watches each folder not watched yet; whether all are. */
  const start = (): boolean => {
    let all = true
    let added = false
    for (const dir of sessionsDirs()) {
      if (watchers.has(dir)) continue
      try {
        // Claude Code rewrites these files every few seconds; read them once things settle.
        const watcher = watchUntilGone(dir, {})
        watcher.on('change', () => {
          if (!timer) timer = setTimeout(refresh, SETTLE_MS)
        })
        watchers.set(dir, watcher)
        added = true
        // The folder was removed or became unreadable: start over and watch it again once it is back.
        watcher.on('error', () => {
          watcher.close()
          if (watchers.get(dir) === watcher) watchers.delete(dir)
          retryLater()
        })
      } catch {
        all = false
      }
    }
    if (added) refresh()
    return all
  }
  const retryLater = () => {
    if (retry) return
    retry = setInterval(() => {
      if (start() && retry) {
        clearInterval(retry)
        retry = null
      }
    }, RETRY_MS)
  }
  // Claude Code may not have run yet, so the folder may not exist.
  if (!start()) retryLater()
  onAccountHomes(() => {
    if (!start()) retryLater()
  })
}

export function stopWatchingClaudeNames(): void {
  for (const watcher of watchers.values()) watcher.close()
  watchers.clear()
  if (timer) clearTimeout(timer)
  timer = null
  if (retry) clearInterval(retry)
  retry = null
}
