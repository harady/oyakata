// "Clone from URL…" into a folder on another machine: git runs there, with that machine's own
// sign-in to the repository (see clonesThere.ts). Nothing of a sign-in here is sent; an address goes
// as it was typed.

import { randomUUID } from 'node:crypto'
import { parsePlace, placeText } from '@oyakata/core'
import { askMachine } from './farFolder'
import type { CloneProgress, CloneResult, RunningClone } from './gitClone.ts'

const PROGRESS_MS = 500

export function cloneThere(address: unknown, parent: string, onProgress: (p: CloneProgress) => void): RunningClone {
  const word = randomUUID()
  let over = false
  let shown = ''
  const done = askMachine<CloneResult>(parent, 'worktrees:clone', (path) => [path, address, word]).then((answer): CloneResult => {
    if (!answer.ok) return { ok: false, error: answer.why === 'apart' ? 'That machine is not connected, or was cut off before the clone was done.' : 'Git could not clone it.' }
    const made = answer.value
    return made.ok ? { ok: true, folder: placeText(parsePlace(parent)!.machine, made.folder) } : made
  }).finally(() => { over = true })
  const look = async (): Promise<void> => {
    while (!over) {
      await new Promise((go) => setTimeout(go, PROGRESS_MS))
      if (over) return
      const at = await askMachine<CloneProgress | null>(parent, 'worktrees:clone-progress', () => [word])
      const text = at.ok && at.value ? JSON.stringify(at.value) : ''
      if (over || !text || text === shown) continue
      shown = text
      onProgress((at as { value: CloneProgress }).value)
    }
  }
  void look()
  return { done, cancel: () => void askMachine(parent, 'worktrees:clone-stop', () => [word]) }
}
