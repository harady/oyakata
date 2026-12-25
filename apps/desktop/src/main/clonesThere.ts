// The clones this computer makes for an app on another one (see `worktrees:clone` in
// farCalls/worktrees.ts and farClone.ts): each known by the word the app gave it, so that it can be
// asked how far it is, and stopped. Git is run as for a clone here, with this computer's own sign-in.

import { cloneRepository, type CloneProgress, type CloneResult, type CloneStart, type RunningClone } from './gitClone.ts'

const running = new Map<string, RunningClone>()
const progress = new Map<string, CloneProgress>()

export async function cloneForApp(parent: unknown, address: unknown, word: unknown, start: CloneStart): Promise<CloneResult> {
  if (typeof word !== 'string' || !word || running.has(word)) return { ok: false, error: 'A clone is running already.' }
  const clone = cloneRepository(address, parent, (p) => void progress.set(word, p), start)
  running.set(word, clone)
  try {
    return await clone.done
  } finally {
    running.delete(word)
    progress.delete(word)
  }
}

export const cloneProgressOf = (word: unknown): CloneProgress | null => progress.get(String(word)) ?? null

export const stopClone = (word: unknown): void => running.get(String(word))?.cancel()

/** The app is gone: no one would hear of them, so they are stopped and what they made is taken away. */
export async function stopClones(): Promise<void> {
  await Promise.all([...running.values()].map((clone) => {
    clone.cancel()
    return clone.done
  }))
}
