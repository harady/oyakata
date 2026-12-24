// A bot's folder is in the app's data folder (<data>/bots/<name>), but is kept by its full path, in
// its record and in its sessions. In a data folder brought to another place (a new computer where
// the person has another name, for one), that path names nothing: the bot would be given a new,
// empty folder there, with none of its memory. It is read as the folder that came with the data.

import { readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import type { Bot } from '@oyakata/core'

export function isFolder(path: string): boolean {
  try {
    return statSync(path).isDirectory()
  } catch {
    return false
  }
}

/** Where a bot's folder is now: as kept while it is there, or when none of its name is in `root` (<data>/bots). */
export function botFolderNow(folder: string, root: string): string {
  // Split at both signs: the path may be of another system.
  const [parent, name] = folder.split(/[\\/]/).filter(Boolean).slice(-2)
  if (parent !== 'bots' || !name || name === '.' || name === '..' || isFolder(folder)) return folder
  const here = join(root, name)
  return isFolder(here) ? here : folder
}

/** The saved state with each bot's conversations in its folder as it is now (see botFolderNow). */
export function withBotFoldersNow(state: unknown, dataDir: string): unknown {
  const sessions = (state as { sessions?: unknown } | null)?.sessions
  if (!Array.isArray(sessions)) return state
  let bots: unknown
  try {
    bots = (JSON.parse(readFileSync(join(dataDir, 'bots.json'), 'utf8')) as { bots?: unknown } | null)?.bots
  } catch {
    return state
  }
  if (!Array.isArray(bots)) return state
  // By the folder, so that the conversations put away are told too; by the ID, when the record was saved since and the state was not.
  const byFolder = new Map<string, string>()
  const byId = new Map<string, string>()
  for (const bot of bots as (Partial<Bot> | null)[]) {
    if (typeof bot?.folder !== 'string') continue
    const now = botFolderNow(bot.folder, join(dataDir, 'bots'))
    if (now !== bot.folder) byFolder.set(bot.folder, now)
    for (const id of [bot.homeSessionId, bot.workSessionId]) if (typeof id === 'string') byId.set(id, now)
  }
  let moved = false
  const told = sessions.map((s: { id?: unknown; cwd?: unknown } | null) => {
    if (typeof s?.cwd !== 'string') return s
    const now = byFolder.get(s.cwd) ?? (typeof s.id === 'string' && byId.has(s.id) && !isFolder(s.cwd) ? byId.get(s.id)! : s.cwd)
    if (now === s.cwd) return s
    moved = true
    return { ...s, cwd: now }
  })
  return moved ? { ...(state as object), sessions: told } : state
}
