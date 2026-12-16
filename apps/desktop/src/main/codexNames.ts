import { watchFile, unwatchFile } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { codexThreadNames } from '@oyakata/core'
import { codexHomes, onAccountHomes } from './vendorHome.ts'

let names: [string, string][] = []
let stop: (() => void) | undefined
let following = false

export function currentCodexNames(): [string, string][] {
  return names
}

/** Watch the small name index of each account, including its first creation and atomic replacements. */
export function watchCodexNames(onChange: (names: [string, string][]) => void): void {
  stopWatchingCodexNames()
  if (process.env.OYAKATA_HIDDEN === '1' && !process.env.CODEX_HOME) return
  // An account added or taken away meanwhile: watched anew, with the folders there are now.
  if (!following) onAccountHomes(() => stop && watchCodexNames(onChange))
  following = true
  const files = codexHomes().map((home) => join(home, 'session_index.jsonl'))
  let generation = 0
  const refresh = async () => {
    const reading = ++generation
    const texts = await Promise.all(files.map((file) => readFile(file, 'utf8').catch(() => '')))
    if (reading !== generation) return
    const next = texts.flatMap((text) => [...codexThreadNames(text)])
    if (next.length === names.length && next.every(([id, name], i) => names[i]?.[0] === id && names[i]?.[1] === name)) return
    names = next
    onChange(names)
  }
  for (const file of files) watchFile(file, { interval: 2000, persistent: false }, refresh)
  void refresh()
  stop = () => {
    ++generation
    for (const file of files) unwatchFile(file, refresh)
  }
}

export function stopWatchingCodexNames(): void {
  stop?.()
  stop = undefined
}
