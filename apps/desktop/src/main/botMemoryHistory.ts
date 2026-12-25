// Only the bot's own files, and only snapshots made with the same naming scheme as a tidy.
// Reading history must not create a folder or follow a link out of the bot's folder.
import { lstatSync, readFileSync } from 'node:fs'
import { lstat, mkdir, readdir, readFile, realpath, unlink, writeFile } from 'node:fs/promises'
import { join, relative } from 'node:path'
import { isHere, MEMORY_TIDY_HISTORY, MEMORY_TIDY_KEPT } from '@oyakata/core'
import type { BotMemoryHistory } from '../shared/api/bots.ts'
import { listBots } from './bots.ts'
import { writeFileInPlaceSync } from './fileInPlace.ts'

/** A memory larger than this is left alone (it is read whole, to be written back whole). */
const MEMORY_BYTES_MAX = 256 * 1024
const historyDir = join(...MEMORY_TIDY_HISTORY.split('/'))
const versionName = (at: number) => `MEMORY-${new Date(at).toISOString().replace(/[:.]/g, '-')}.md`

function versionTime(name: string): number | null {
  const match = /^MEMORY-(\d{4}-\d\d-\d\dT\d\d)-(\d\d)-(\d\d)-(\d{3})Z\.md$/.exec(name)
  if (!match) return null
  const at = Date.parse(`${match[1]}:${match[2]}:${match[3]}.${match[4]}Z`)
  return Number.isFinite(at) && versionName(at) === name ? at : null
}

/** Whether a file named `name` in the bot's folder is a regular file there (not a link out of it). */
async function ownFile(folder: string, name: string): Promise<boolean> {
  try {
    const path = join(folder, name)
    return (await lstat(path)).isFile() && relative(await realpath(folder), await realpath(path)) === name
  } catch {
    return false
  }
}

/** Check each component before creating the next, including on Windows with a junction. */
export async function ownFolder(folder: string, name: string): Promise<string | null> {
  let path = folder
  try {
    for (const part of name.split('/')) {
      path = join(path, part)
      await mkdir(path, { recursive: true })
      if (!(await lstat(path)).isDirectory()) return null
    }
    return relative(await realpath(folder), await realpath(path)) === join(...name.split('/')) ? path : null
  } catch {
    return null
  }
}

export async function readMemory(folder: string, name = 'MEMORY.md'): Promise<string | null> {
  if (!(await ownFile(folder, name))) return null
  try {
    const path = join(folder, name)
    if ((await lstat(path)).size > MEMORY_BYTES_MAX) return null
    const data = await readFile(path)
    const text = data.toString('utf8')
    return data.length <= MEMORY_BYTES_MAX && data.equals(Buffer.from(text)) ? text : null
  } catch {
    return null
  }
}

export async function keepHistory(folder: string, text: string, now: number): Promise<boolean> {
  const dir = await ownFolder(folder, MEMORY_TIDY_HISTORY)
  if (!dir) return false
  try {
    const mine = (await readdir(dir)).filter((n) => versionTime(n) !== null).sort()
    // An immediate undo (or a clock set back) must not overwrite a version or age out its own backup.
    const at = Math.max(now, (versionTime(mine.at(-1) ?? '') ?? 0) + 1)
    await writeFile(join(dir, versionName(at)), text, { flag: 'wx', flush: true })
    for (const old of mine.slice(0, Math.max(0, mine.length + 1 - MEMORY_TIDY_KEPT))) await unlink(join(dir, old))
    return true
  } catch {
    return false
  }
}

async function savedNames(folder: string): Promise<string[]> {
  const dir = join(folder, historyDir)
  if (relative(await realpath(folder), await realpath(dir)) !== historyDir) throw new Error('Not a history folder')
  return (await readdir(dir, { withFileTypes: true })).filter((e) => e.isFile() && versionTime(e.name) !== null)
    .map((e) => e.name).sort().reverse().slice(0, MEMORY_TIDY_KEPT)
}

/** Check the names only. Read the contents only when the person opens the history. */
export async function hasBotMemoryHistory(id: unknown): Promise<boolean> {
  const bot = listBots().find((b) => b.id === id)
  return !!bot && isHere(bot.folder) && await savedNames(bot.folder).then((names) => names.length > 0, () => false)
}

export async function botMemoryHistory(id: unknown): Promise<BotMemoryHistory | null> {
  const bot = listBots().find((b) => b.id === id)
  if (!bot || !isHere(bot.folder)) return null
  const current = await readMemory(bot.folder)
  if (current === null) return null
  try {
    const names = await savedNames(bot.folder)
    const versions = []
    for (const name of names) {
      const text = await readMemory(bot.folder, join(historyDir, name))
      if (text !== null) versions.push({ at: versionTime(name)!, text })
    }
    return { current, versions }
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'ENOENT' ? { current, versions: [] } : null
  }
}

export async function restoreBotMemory(id: unknown, at: unknown, preview: unknown, current: unknown): Promise<boolean> {
  const bot = listBots().find((b) => b.id === id)
  if (!bot || !isHere(bot.folder) || typeof at !== 'number' || !Number.isSafeInteger(at) ||
      typeof preview !== 'string' || typeof current !== 'string' || current === preview) return false
  try {
    // The renderer supplies neither a path nor the data to write. A stale preview cannot be restored.
    const text = await readMemory(bot.folder, join(historyDir, versionName(at)))
    if (text !== preview || await readMemory(bot.folder) !== current) return false
    if (!(await keepHistory(bot.folder, current, Date.now()))) return false
    // Another window or the bot could have written while we were saving the backup.
    const path = join(bot.folder, 'MEMORY.md')
    const info = lstatSync(path)
    if (!listBots().includes(bot) || !info.isFile() || info.size > MEMORY_BYTES_MAX ||
        !readFileSync(path).equals(Buffer.from(current)) || lstatSync(path + '.tmp', { throwIfNoEntry: false })) return false
    writeFileInPlaceSync(path, text, { backup: false, retry: false })
    return true
  } catch {
    return false
  }
}
