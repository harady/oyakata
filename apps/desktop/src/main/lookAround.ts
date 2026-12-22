// A bot looking around (see core's lookAround.ts): its agent run once, reading only, in its own
// folder and the folders it works in, given what the app gathered; its suggestions, or none.
// Only Claude Code for now: the only agent whose reading can be kept to given folders.

import { lstat, open, realpath } from 'node:fs/promises'
import { join, relative } from 'node:path'
import {
  isClosed,
  itemBot,
  lookAroundArgs,
  lookAroundPrompt,
  parseLookAroundReply,
  vendorCommand,
  vendorEnv,
  type Bot,
  type LookAroundInput,
  type LookAroundSuggestion,
} from '@oyakata/core'
import { killTree } from '../shared/childEnd'
import { spawnHidden } from '../shared/hiddenChild'
import { startAsSession } from '../shared/sessionPriority'
import { savedSettings } from './appState'
import { listBots } from './bots'
import { allItems, changeKeptItem } from './items'
import { pipeCommand } from './pipeCommand'

/** A look that takes longer is stopped. */
const TIMEOUT_MS = 10 * 60_000
const OUTPUT_MAX = 512 * 1024
/** As much of its memory as it is given (bytes read, at most). */
const MEMORY_MAX = 20_000

type LookResult = { ok: true; suggestions: LookAroundSuggestion[] } | { ok: false; error: string }

/** The looks under way, by bot: stopped when the app goes or the bot is removed. */
const active = new Map<string, AbortController>()
let stoppedAll = false

/**
 * The bot's memory: MEMORY.md in its folder, only when it is a file there (not a link to one
 * elsewhere, which its look could not read either), and only its first part, read as that.
 */
export async function botMemory(bot: Pick<Bot, 'folder'>): Promise<string> {
  const path = join(bot.folder, 'MEMORY.md')
  try {
    if (!(await lstat(path)).isFile()) return ''
    const where = relative(await realpath(bot.folder), await realpath(path))
    if (where !== 'MEMORY.md') return ''
    const file = await open(path, 'r')
    try {
      const buffer = Buffer.alloc(MEMORY_MAX)
      const { bytesRead } = await file.read(buffer, 0, MEMORY_MAX, 0)
      return buffer.subarray(0, bytesRead).toString('utf8')
    } finally {
      await file.close()
    }
  } catch {
    return ''
  }
}

/** Runs one look: its suggestions (none is an answer too), or why it gave none. Stopped, with what it started, when `signal` is. */
export async function runLookAround(
  bot: Pick<Bot, 'folder' | 'projects' | 'vendor'>,
  input: LookAroundInput,
  run: { command: string; env: NodeJS.ProcessEnv; signal: AbortSignal },
): Promise<LookResult> {
  const result = await runClaudeOnce(bot, lookAroundArgs(bot.projects), lookAroundPrompt(input), parseLookAroundReply, run)
  return result.ok ? { ok: true, suggestions: result.value } : result
}

/**
 * Runs Claude Code once in the bot's folder with `args`, given `prompt`, and takes its printed answer
 * as `parse` reads it (null: not in the set form, and dropped). Only Claude Code for now.
 */
export async function runClaudeOnce<T>(
  bot: Pick<Bot, 'folder' | 'vendor'>,
  args: string[],
  prompt: string,
  parse: (printed: string) => T | null,
  { command, env, signal }: { command: string; env: NodeJS.ProcessEnv; signal: AbortSignal },
): Promise<{ ok: true; value: T } | { ok: false; error: string }> {
  if (bot.vendor !== 'claude') return { ok: false, error: 'Only Claude Code looks around for now.' }
  if (signal.aborted) return { ok: false, error: 'It was stopped.' }
  let child: ReturnType<typeof spawnHidden>
  try {
    const pipe = pipeCommand(command || 'claude', env)
    const file = pipe.file
    // Run in its own folder, so the folders it may read are that one and those it works in; in a
    // process group of its own (not on Windows, where a tree is ended by its root), so it ends with
    // whatever it started.
    child = startAsSession(() => spawnHidden(file, [...pipe.args, ...args], { cwd: bot.folder, env, detached: process.platform !== 'win32' }))
  } catch {
    return { ok: false, error: 'Its agent could not be started.' }
  }
  let output = ''
  let tooLong = false
  const timeout = new AbortController()
  const timer = setTimeout(() => timeout.abort(), TIMEOUT_MS)
  // Ended once, whatever asks for it (a stop, the timeout, too long an answer, the end of the run).
  let ended = false
  const end = () => {
    if (ended) return
    ended = true
    killTree(child, { group: true })
  }
  try {
    return await new Promise<{ ok: true; value: T } | { ok: false; error: string }>((resolve) => {
      child.once('error', () => resolve({ ok: false, error: 'Its agent could not be started.' }))
      child.once('close', (code) => {
        if (code !== 0 || tooLong) return resolve({ ok: false, error: tooLong ? 'Its answer was too long.' : `Its agent stopped (${code}).` })
        const value = parse(output)
        resolve(value !== null ? { ok: true, value } : { ok: false, error: 'Its answer was not in the set form, and was dropped.' })
      })
      timeout.signal.addEventListener('abort', () => { end(); resolve({ ok: false, error: 'It took too long.' }) }, { once: true })
      signal.addEventListener('abort', () => { end(); resolve({ ok: false, error: 'It was stopped.' }) }, { once: true })
      child.stderr?.resume()
      child.stdout?.setEncoding('utf8').on('data', (data: string) => {
        if (output.length + data.length > OUTPUT_MAX) {
          tooLong = true
          end()
        } else output += data
      })
      child.stdin?.on('error', () => {})
      child.stdin?.end(prompt)
    })
  } finally {
    clearTimeout(timer)
    if (child.exitCode === null && child.signalCode === null) end()
  }
}

/**
 * One look for `bot`, given its open items and its memory: each suggestion becomes a suggested
 * item, its own (left alone until the person takes it up). Whether it ran (it counts as a wake).
 * What comes back after the look was stopped (the app going, the bot removed) is dropped.
 */
export async function lookAroundOnce(bot: Bot): Promise<boolean | string | null> {
  if (stoppedAll || bot.vendor !== 'claude' || !bot.lookAround || active.has(bot.id)) return false
  const stop = new AbortController()
  active.set(bot.id, stop)
  try {
    const settings = savedSettings()
    const bots = listBots()
    const items = allItems()
      .filter((i) => !isClosed(i) && itemBot(i, bots) === bot.id)
      .map((i) => ({ n: i.n, title: i.title, state: i.state }))
    const memory = await botMemory(bot)
    const result = await runLookAround(
      bot,
      { name: bot.name, role: bot.role, focus: bot.lookAround.focus, items, ...(memory ? { memory } : {}) },
      { command: vendorCommand(settings, 'claude'), env: { ...process.env, ...vendorEnv(settings, 'claude') }, signal: stop.signal },
    )
    // Cut short, not finished: neither a failed look nor one that went through.
    if (stop.signal.aborted || stoppedAll || !listBots().some((b) => b.id === bot.id)) return null
    if (!result.ok) {
      console.warn(`Oyakata: the bot "${bot.name}" could not look around: ${result.error}`)
      return result.error
    }
    for (const s of result.suggestions) changeKeptItem(0, { kind: 'suggest', title: s.title, why: s.why, ask: s.ask }, { lookAround: bot.id })
    return true
  } finally {
    if (active.get(bot.id) === stop) active.delete(bot.id)
  }
}

/** The bot was removed: its look stops, and what it would say is dropped. */
export function stopLookAround(botId: string): void {
  active.get(botId)?.abort()
}

/** The app is going: every look stops, and none starts. */
export function stopLookArounds(): void {
  stoppedAll = true
  for (const stop of active.values()) stop.abort()
}
