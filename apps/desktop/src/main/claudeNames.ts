// Watches Claude Code's session files for names people give conversations
// with `/rename`, so the tabs can show them, and for each conversation's name
// now, so a name given in the app can be sent again when Claude Code has
// another (see `claudeNames` in @oyakata/core).

import { readdirSync, readFileSync, watch, type FSWatcher } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { claudeNames, type ClaudeNames } from '@oyakata/core'

const SETTLE_MS = 400
const RETRY_MS = 30_000

let watcher: FSWatcher | null = null
let timer: ReturnType<typeof setTimeout> | null = null
let retry: ReturnType<typeof setInterval> | null = null
const NONE: ClaudeNames = { chosen: [], current: [] }
let last: ClaudeNames = NONE
let lastKey = JSON.stringify(NONE)

function sessionsDir(): string {
  return join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'), 'sessions')
}

function readNames(): ClaudeNames {
  const dir = sessionsDir()
  const texts: string[] = []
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
    return NONE
  }
  return claudeNames(texts)
}

/** The names found so far, for a window that just opened. */
export function currentClaudeNames(): ClaudeNames {
  return last
}

/** Calls `onChange` whenever the names change. */
export function watchClaudeNames(onChange: (names: ClaudeNames) => void): void {
  const refresh = () => {
    timer = null
    const names = readNames()
    const key = JSON.stringify(names)
    if (key === lastKey) return
    last = names
    lastKey = key
    onChange(names)
  }
  const start = (): boolean => {
    try {
      // Claude Code rewrites these files every few seconds; read them once things settle.
      watcher = watch(sessionsDir(), () => {
        if (!timer) timer = setTimeout(refresh, SETTLE_MS)
      })
      // The folder was removed or became unreadable: start over and watch it again once it is back.
      watcher.on('error', () => {
        watcher?.close()
        watcher = null
        retryLater()
      })
      refresh()
      return true
    } catch {
      return false
    }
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
}

export function stopWatchingClaudeNames(): void {
  watcher?.close()
  watcher = null
  if (timer) clearTimeout(timer)
  timer = null
  if (retry) clearInterval(retry)
  retry = null
}
