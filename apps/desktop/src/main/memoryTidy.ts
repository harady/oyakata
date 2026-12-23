// A bot's memory tidied (see core's botMemoryTidy.ts): its agent run once with no tools, given the
// entries of MEMORY.md numbered, and answering with instructions only. What is done is done here,
// to whole entries and nothing else: the memory as it was is kept first (memory/.history, the latest
// few), and an answer that cannot be taken as it is, or a memory that changed while the agent was
// answering, leaves everything as it was. Only Claude Code for now.

import { appendFile, lstat, mkdir, readdir, readFile, realpath, unlink, writeFile } from 'node:fs/promises'
import { join, relative } from 'node:path'
import {
  MEMORY_TIDY_HISTORY,
  MEMORY_TIDY_KEPT,
  MEMORY_TIDY_MIN_ENTRIES,
  memoryEntries,
  memoryTidyArgs,
  memoryTidyPrompt,
  parseMemoryTidyReply,
  planMemoryTidy,
  vendorCommand,
  vendorEnv,
  type Bot,
} from '@oyakata/core'
import { savedSettings } from './appState'
import { listBots } from './bots'
import { writeFileInPlaceSync } from './fileInPlace'
import { runClaudeOnce } from './lookAround'

/** A memory larger than this is left alone (it is read whole, to be written back whole). */
const MEMORY_BYTES_MAX = 256 * 1024

/** The tidies under way, by bot: stopped when the app goes or the bot is removed. */
const active = new Map<string, AbortController>()
let stoppedAll = false

/** Whether a file named `name` in the bot's folder is a regular file there (not a link out of it). */
async function ownFile(folder: string, name: string): Promise<boolean> {
  try {
    const path = join(folder, name)
    return (await lstat(path)).isFile() && relative(await realpath(folder), await realpath(path)) === name
  } catch {
    return false
  }
}

/** A folder of the bot's folder that is one (not a link), made when it is not there yet. */
async function ownFolder(folder: string, name: string): Promise<string | null> {
  const path = join(folder, ...name.split('/'))
  try {
    await mkdir(path, { recursive: true })
    const top = await realpath(folder)
    return relative(top, await realpath(path)) === join(...name.split('/')) ? path : null
  } catch {
    return null
  }
}

/** The memory as it is, whole; null when it is not a file of the bot's folder, or too large. */
async function readMemory(folder: string): Promise<string | null> {
  if (!(await ownFile(folder, 'MEMORY.md'))) return null
  try {
    const data = await readFile(join(folder, 'MEMORY.md'))
    return data.length <= MEMORY_BYTES_MAX ? data.toString('utf8') : null
  } catch {
    return null
  }
}

/** The backup of a memory before it is changed; the oldest beyond the ones kept go. */
async function keepHistory(folder: string, text: string, now: number): Promise<boolean> {
  const dir = await ownFolder(folder, MEMORY_TIDY_HISTORY)
  if (!dir) return false
  try {
    await writeFile(join(dir, `MEMORY-${new Date(now).toISOString().replace(/[:.]/g, '-')}.md`), text, 'utf8')
    const mine = (await readdir(dir)).filter((n) => /^MEMORY-[\d-]+T[\d-]+Z\.md$/.test(n)).sort()
    for (const old of mine.slice(0, Math.max(0, mine.length - MEMORY_TIDY_KEPT))) await unlink(join(dir, old))
    return true
  } catch {
    return false
  }
}

/**
 * One tidy for `bot`. Whether it ran: false when it did not (nothing to do for now), null when it
 * was cut short (the app going, the bot removed), else true (also when it found nothing to do, or
 * its answer was dropped).
 */
export async function tidyMemoryOnce(bot: Bot): Promise<boolean | null> {
  if (stoppedAll || bot.vendor !== 'claude' || active.has(bot.id)) return false
  const stop = new AbortController()
  active.set(bot.id, stop)
  try {
    const text = await readMemory(bot.folder)
    if (text === null || memoryEntries(text).length < MEMORY_TIDY_MIN_ENTRIES) return false
    const settings = savedSettings()
    const entries = memoryEntries(text)
    const result = await runClaudeOnce(bot, memoryTidyArgs(), memoryTidyPrompt(bot.name, entries), parseMemoryTidyReply, {
      command: vendorCommand(settings, 'claude'),
      env: { ...process.env, ...vendorEnv(settings, 'claude') },
      signal: stop.signal,
    })
    if (stop.signal.aborted || stoppedAll || !listBots().some((b) => b.id === bot.id)) return null
    if (!result.ok) {
      console.warn(`Oyakata: the bot "${bot.name}" could not tidy its memory: ${result.error}`)
      return true
    }
    const plan = planMemoryTidy(text, result.value)
    if (!plan) {
      if (result.value.length) console.warn(`Oyakata: the bot "${bot.name}" asked for more than a tidy may do; its answer was dropped.`)
      return true
    }
    // The bot may have written to its memory meanwhile: then this answer is about one that is gone.
    if ((await readMemory(bot.folder)) !== text) return true
    if (!(await keepHistory(bot.folder, text, Date.now()))) return true
    const topics = Object.keys(plan.moved)
    const files: { path: string; there: boolean; topic: string }[] = []
    if (topics.length) {
      const dir = await ownFolder(bot.folder, 'memory')
      if (!dir) return true
      // Every topic file is looked at before any is written: one that is refused leaves them all as they were.
      for (const topic of topics) {
        const path = join(dir, `${topic}.md`)
        const there = await lstat(path).then((i) => (i.isFile() ? true : null), () => false)
        if (there === null) return true
        files.push({ path, there, topic })
      }
    }
    // Looked at once more right before it is written: a line the bot added since is not lost.
    if ((await readMemory(bot.folder)) !== text) return true
    for (const f of files) {
      if (!f.there) await writeFile(f.path, `# ${f.topic}\n\n`, 'utf8')
      await appendFile(f.path, `${plan.moved[f.topic]!.join('\n')}\n`, 'utf8')
    }
    // And a last time, right before MEMORY.md is replaced.
    if ((await readMemory(bot.folder)) !== text) return true
    writeFileInPlaceSync(join(bot.folder, 'MEMORY.md'), plan.text, { backup: false, retry: false })
    return true
  } catch (err) {
    console.warn('Oyakata: a bot could not tidy its memory:', err)
    return true
  } finally {
    if (active.get(bot.id) === stop) active.delete(bot.id)
  }
}

/** The bot was removed: its tidy stops. */
export function stopMemoryTidy(botId: string): void {
  active.get(botId)?.abort()
}

/** The app is going: every tidy stops, and none starts. */
export function stopMemoryTidies(): void {
  stoppedAll = true
  for (const stop of active.values()) stop.abort()
}
