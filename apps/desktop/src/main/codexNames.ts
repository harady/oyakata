import { watchFile, unwatchFile } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { codexThreadNames } from '@oyakata/core'

let names: [string, string][] = []
let stop: (() => void) | undefined

export function currentCodexNames(): [string, string][] {
  return names
}

/** Watch the small name index, including its first creation and atomic replacements. */
export function watchCodexNames(onChange: (names: [string, string][]) => void): void {
  stopWatchingCodexNames()
  if (process.env.OYAKATA_HIDDEN === '1' && !process.env.CODEX_HOME) return
  const file = join(process.env.CODEX_HOME || join(homedir(), '.codex'), 'session_index.jsonl')
  let generation = 0
  const refresh = async () => {
    const reading = ++generation
    const text = await readFile(file, 'utf8').catch(() => '')
    if (reading !== generation) return
    const next = [...codexThreadNames(text)]
    if (next.length === names.length && next.every(([id, name], i) => names[i]?.[0] === id && names[i]?.[1] === name)) return
    names = next
    onChange(names)
  }
  watchFile(file, { interval: 2000, persistent: false }, refresh)
  void refresh()
  stop = () => {
    ++generation
    unwatchFile(file, refresh)
  }
}

export function stopWatchingCodexNames(): void {
  stop?.()
  stop = undefined
}
