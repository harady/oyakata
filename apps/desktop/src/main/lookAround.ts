// A bot looking around (see core's lookAround.ts): its agent run once, reading only, in its own
// folder and the folders it works in, given what the app gathered; its suggestions, or none.
// Only Claude Code for now: the only agent whose reading can be kept to given folders.

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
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
import { spawnHidden } from '../shared/hiddenChild'
import { startAsSession } from '../shared/sessionPriority'
import { savedSettings } from './appState'
import { allItems, changeKeptItem } from './items'
import { pipeCommand } from './pipeCommand'

/** A look that takes longer is stopped. */
const TIMEOUT_MS = 10 * 60_000
const OUTPUT_MAX = 512 * 1024
/** As much of its memory as it is given. */
const MEMORY_MAX = 20_000

/** The bot's memory, as its folder has it (none when there is none). */
export function botMemory(bot: Pick<Bot, 'folder'>): string {
  try {
    return readFileSync(join(bot.folder, 'MEMORY.md'), 'utf8').slice(0, MEMORY_MAX)
  } catch {
    return ''
  }
}

/** Runs one look: its suggestions (none is an answer too), or why it gave none. */
export async function runLookAround(
  bot: Pick<Bot, 'folder' | 'projects' | 'vendor'>,
  input: LookAroundInput,
  { command, env }: { command: string; env: NodeJS.ProcessEnv },
): Promise<{ ok: true; suggestions: LookAroundSuggestion[] } | { ok: false; error: string }> {
  if (bot.vendor !== 'claude') return { ok: false, error: 'Only Claude Code looks around for now.' }
  const stop = new AbortController()
  const timeout = setTimeout(() => stop.abort(), TIMEOUT_MS)
  try {
    const { file, args } = pipeCommand(command || 'claude', env)
    // Run in its own folder, so the folders it may read are that one and those it works in.
    const child = startAsSession(() => spawnHidden(file, [...args, ...lookAroundArgs(bot.projects)], { cwd: bot.folder, env }))
    let output = ''
    let tooLong = false
    const done = new Promise<{ ok: true; suggestions: LookAroundSuggestion[] } | { ok: false; error: string }>((resolve) => {
      child.once('error', () => resolve({ ok: false, error: 'Its agent could not be started.' }))
      child.once('exit', (code) => {
        if (code !== 0 || tooLong) return resolve({ ok: false, error: tooLong ? 'Its answer was too long.' : `Its agent stopped (${code}).` })
        const suggestions = parseLookAroundReply(output)
        resolve(suggestions ? { ok: true, suggestions } : { ok: false, error: 'Its answer was not in the set form, and was dropped.' })
      })
      stop.signal.addEventListener('abort', () => resolve({ ok: false, error: 'It took too long.' }), { once: true })
    })
    child.stderr?.resume()
    child.stdout?.setEncoding('utf8').on('data', (data: string) => {
      if (output.length + data.length > OUTPUT_MAX) tooLong = true
      else output += data
    })
    child.stdin?.on('error', () => {})
    child.stdin?.end(lookAroundPrompt(input))
    try {
      return await done
    } finally {
      await delay(200, undefined, { ref: false })
      if (child.exitCode === null && child.signalCode === null) child.kill()
    }
  } catch {
    return { ok: false, error: 'Its agent could not be started.' }
  } finally {
    clearTimeout(timeout)
  }
}

/** Bots looking now: one look at a time each. */
const looking = new Set<string>()

/**
 * One look for `bot`, given its open items and its memory: each suggestion becomes a suggested
 * item, its own (left alone until the person takes it up). Whether it ran (it counts as a wake).
 */
export async function lookAroundOnce(bot: Bot, all: readonly Bot[]): Promise<boolean> {
  if (bot.vendor !== 'claude' || !bot.lookAround || looking.has(bot.id)) return false
  looking.add(bot.id)
  try {
    const settings = savedSettings()
    const items = allItems()
      .filter((i) => !isClosed(i) && itemBot(i, all) === bot.id)
      .map((i) => ({ n: i.n, title: i.title, state: i.state }))
    const memory = botMemory(bot)
    const result = await runLookAround(
      bot,
      { name: bot.name, role: bot.role, focus: bot.lookAround.focus, items, ...(memory ? { memory } : {}) },
      { command: vendorCommand(settings, 'claude'), env: { ...process.env, ...vendorEnv(settings, 'claude') } },
    )
    if (!result.ok) {
      console.warn(`Oyakata: the bot "${bot.name}" could not look around: ${result.error}`)
      return true
    }
    for (const s of result.suggestions) changeKeptItem(0, { kind: 'suggest', title: s.title, why: s.why, ask: s.ask }, { lookAround: bot.id })
    return true
  } finally {
    looking.delete(bot.id)
  }
}
