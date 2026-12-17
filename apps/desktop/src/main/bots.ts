// The bots the person made (see core's bots.ts): their records, kept in the data folder
// (bots.json) the way scheduled tasks are, and their folders (<data>/bots/<name>), made with the
// bot and left in place when it is removed, so what it kept there can still be read. The page
// adds a bot's workbench and its conversations to the app's state, with the ids made here.

import { existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { botAgentsFile, BOT_CLAUDE_FILE, botFolderName, BOT_MEMORY_FILE, botOfSessionIn, changeBot, cleanBotDraft, isBotId, newBot, newId, parseBot, type Bot } from '@oyakata/core'
import { readJsonKeepingUnreadable, writeFileInPlaceSync } from './fileInPlace.ts'

export type BotReply = { ok: true; bot: Bot } | { ok: false; error: string }

let file = ''
let root = ''
let bots: Bot[] = []
let changed: () => void = () => {}
const removedListeners = new Set<(botId: string) => void>()

function load(): Bot[] {
  try {
    const raw = readJsonKeepingUnreadable(file) as { bots?: unknown } | null
    const seen = new Set<string>()
    return (Array.isArray(raw?.bots) ? raw.bots : []).flatMap((b) => {
      const bot = parseBot(b)
      if (!bot || seen.has(bot.id)) return []
      seen.add(bot.id)
      return [bot]
    })
  } catch {
    return []
  }
}

function save(): void {
  try {
    writeFileInPlaceSync(file, JSON.stringify({ bots }))
  } catch (err) {
    console.warn('Oyakata could not save the bots:', err)
  }
  changed()
}

/** Reads the bots kept in `dataDir`; `onChange` is told each time they change. */
export function startBots(dataDir: string, onChange: () => void): void {
  file = join(dataDir, 'bots.json')
  root = join(dataDir, 'bots')
  bots = load()
  changed = onChange
}

export function listBots(): Bot[] {
  return bots
}

/** The bot a session is a conversation of (with the person, or its work); the sessions it starts are not. */
export function botOfSession(sessionId: string): Bot | null {
  return botOfSessionIn(bots, sessionId)
}

/** Tells `listener` the id of each bot removed. Returns how to stop telling it. */
export function onBotRemoved(listener: (botId: string) => void): () => void {
  removedListeners.add(listener)
  return () => removedListeners.delete(listener)
}

function isFolder(path: string): boolean {
  try {
    return statSync(path).isDirectory()
  } catch {
    return false
  }
}

/**
 * Writes the files Oyakata keeps in a bot's folder: its role (AGENTS.md, CLAUDE.md) each time,
 * and its memory only while there is none, since that is the bot's to write.
 */
function writeBotFiles(bot: Bot): void {
  mkdirSync(join(bot.folder, 'memory'), { recursive: true })
  writeFileSync(join(bot.folder, 'AGENTS.md'), botAgentsFile(bot), 'utf8')
  writeFileSync(join(bot.folder, 'CLAUDE.md'), BOT_CLAUDE_FILE, 'utf8')
  const memory = join(bot.folder, 'MEMORY.md')
  if (!existsSync(memory)) writeFileSync(memory, BOT_MEMORY_FILE, 'utf8')
}

/** Makes a bot from what the person gave on the page: its record, its folder and the files in it. */
export function createBot(raw: unknown): BotReply {
  if (!file) return { ok: false, error: 'Not ready' }
  const checked = cleanBotDraft(raw, bots)
  if (!checked.ok) return checked
  const missing = checked.draft.projects.find((p) => !isFolder(p))
  if (missing) return { ok: false, error: `The folder is not there: ${missing}` }
  let taken: string[] = []
  try {
    taken = readdirSync(root)
  } catch {
    // None made yet.
  }
  const folder = join(root, botFolderName(checked.draft.name, taken))
  const bot = newBot(checked.draft, { id: newId('bot'), folder, workbenchId: newId('wb'), homeSessionId: newId('s'), now: Date.now() }, bots)
  try {
    writeBotFiles(bot)
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  }
  bots = [...bots, bot]
  save()
  return { ok: true, bot }
}

/** Changes a bot's settings. Its role file is written again at once, for the conversation to read when it next looks. */
export function updateBot(id: unknown, change: unknown): BotReply {
  const bot = bots.find((b) => b.id === id)
  if (!bot) return { ok: false, error: 'There is no such bot.' }
  const next = changeBot(bot, change, bots)
  if (!next.ok) return next
  const missing = next.bot.projects.find((p) => !bot.projects.includes(p) && !isFolder(p))
  if (missing) return { ok: false, error: `The folder is not there: ${missing}` }
  bots = bots.map((b) => (b.id === bot.id ? next.bot : b))
  try {
    writeBotFiles(next.bot)
  } catch (err) {
    console.warn('Oyakata could not write the files of a bot:', err)
  }
  save()
  return { ok: true, bot: next.bot }
}

/**
 * Gives a bot a new conversation with the person: the id the page starts it with. The last one is
 * the page's to put away; the role and the memory carry on, in the folder.
 */
export function newBotConversation(id: unknown): BotReply {
  const bot = bots.find((b) => b.id === id)
  if (!bot) return { ok: false, error: 'There is no such bot.' }
  const next: Bot = { ...bot, homeSessionId: newId('s') }
  bots = bots.map((b) => (b.id === bot.id ? next : b))
  save()
  return { ok: true, bot: next }
}

/** Removes a bot's record. Its folder is left where it is (its path is given back), and so are its sessions. */
export function removeBot(id: unknown): { ok: true; folder: string } | { ok: false; error: string } {
  if (!isBotId(id)) return { ok: false, error: 'There is no such bot.' }
  const bot = bots.find((b) => b.id === id)
  if (!bot) return { ok: false, error: 'There is no such bot.' }
  bots = bots.filter((b) => b.id !== id)
  save()
  for (const listener of removedListeners) {
    try {
      listener(bot.id)
    } catch (err) {
      console.warn('Oyakata could not tell of a bot removed:', err)
    }
  }
  return { ok: true, folder: bot.folder }
}

/**
 * A session is about to start: when it is a bot's conversation, the files in the bot's folder
 * are written again (its role as set now, and its memory if it was taken away). Says whether it
 * is one.
 */
export function botSessionStarting(sessionId: string): boolean {
  const bot = botOfSession(sessionId)
  if (!bot) return false
  try {
    writeBotFiles(bot)
  } catch (err) {
    console.warn('Oyakata could not write the files of a bot:', err)
  }
  return true
}

/** Whether a folder is a bot's own: Oyakata made it and wrote what is in it, so its agent need not ask to trust it. */
export function isBotFolder(path: string): boolean {
  const norm = (p: string) => {
    const plain = p.replace(/[\\/]+$/, '').replace(/\\/g, '/')
    return process.platform === 'win32' ? plain.toLowerCase() : plain
  }
  return bots.some((b) => norm(b.folder) === norm(path))
}
