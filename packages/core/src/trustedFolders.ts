// The folders the person trusted for agents to work in, as Oyakata keeps them in its settings (and
// as Claude Code and Codex already know them): looked up, added and forgotten.

import type { AppState, VendorId } from './index.ts'
import { isCustomAgentId } from './index.ts'
import { isOnMachine, machineKey } from './place.ts'
import { cleanFolder, type AppSettings } from './settings.ts'

/** A folder path in one form, to compare paths written with either slash and any drive-letter case. */
function trustKey(folder: string): string {
  const path = folder.split('\\').join('/').replace(/\/+$/, '')
  return /^[a-z]:/i.test(path) ? path.toLowerCase() : path
}

/** Whether `folder` is `trusted`, or is in it, on the same machine. */
export function insideTrusted(folder: string, trusted: string): boolean {
  // A folder trusted on one machine says nothing of the same path on another.
  const machine = machineKey(folder)
  if (machine === null || machine !== machineKey(trusted)) return false
  const f = trustKey(folder)
  const t = trustKey(trusted)
  return !!t && (f === t || f.startsWith(`${t}/`))
}

/** Agents whose folder Oyakata asks about before a terminal starts, as before a chat. */
const TRUST_ASKED_HERE: readonly VendorId[] = ['qwen', 'opencode', 'kilo', 'goose', 'crush', 'aider', 'junie', 'auggie', 'amp', 'minimax']
/** One the user added is asked about too: whether it asks by itself is not known. */
export const asksTrustForTerminal = (vendor: VendorId): boolean => TRUST_ASKED_HERE.includes(vendor) || isCustomAgentId(vendor)

/** Whether the user trusted this folder, or a folder it is in, here. */
export function folderTrustedHere(settings: AppSettings | undefined, folder: string): boolean {
  return (settings?.trustedFolders ?? []).some((trusted) => insideTrusted(folder, trusted))
}

/** The folders trusted here that hold `folder`, as they are written. */
export function trustedAround(settings: AppSettings | undefined, folder: string): string[] {
  return (settings?.trustedFolders ?? []).filter((trusted) => insideTrusted(folder, trusted))
}

/** Whether one of them is no link as far as is known (see trustedPlaces): for what need not be asked, as a start looks for itself. */
export function trustedWithoutLook(settings: AppSettings | undefined, folder: string): boolean {
  return trustedAround(settings, folder).some((trusted) => {
    const place = settings?.trustedPlaces?.[trusted]
    return !place || trustKey(place) === trustKey(trusted)
  })
}

/**
 * Whether Claude Code's own record (its `.claude.json`, read as text) says the user trusted this
 * folder or a folder it is in. Only read, never written.
 */
export function claudeTrustsFolder(claudeJson: string | undefined, folder: string): boolean {
  if (!claudeJson) return false
  try {
    const projects = (JSON.parse(claudeJson) as { projects?: Record<string, { hasTrustDialogAccepted?: unknown }> }).projects
    if (!projects || typeof projects !== 'object') return false
    return Object.entries(projects).some(([path, entry]) => entry?.hasTrustDialogAccepted === true && insideTrusted(folder, path))
  } catch {
    return false
  }
}

/**
 * Whether Codex's own record (its `config.toml`, read as text) says something of one of these
 * folders, trusted or not. Only the folders themselves count, not those they are in, as Codex
 * looks up the folder it works in and the root of its repository. Only read, never written.
 * `only`: just those it says this of.
 */
export function codexKnowsFolder(configToml: string | undefined, folders: readonly string[], only?: 'trusted' | 'untrusted'): boolean {
  if (!configToml) return false
  const key = (path: string) => trustKey(path.replace(/^\\\\\?\\/, ''))
  const asked = new Set(folders.map(key))
  let project: string | undefined
  for (const line of configToml.split(/\r?\n/)) {
    const table = /^\s*\[/.test(line)
    if (table) {
      const named = /^\s*\[\s*projects\s*\.\s*(?:'([^']*)'|("(?:[^"\\]|\\.)*"))\s*\]\s*(?:#.*)?$/.exec(line)
      project = named?.[1]
      if (named?.[2]) {
        try {
          project = JSON.parse(named[2]) as string
        } catch {
          project = undefined
        }
      }
    } else if (project !== undefined && asked.has(key(project))) {
      const level = /^\s*trust_level\s*=\s*["'](trusted|untrusted)["']/.exec(line)?.[1]
      if (level && (!only || level === only)) return true
    }
  }
  return false
}

/** What a chat's start answers when the folder is not trusted yet (the page asks the user). */
export const FOLDER_NOT_TRUSTED = 'The folder is not trusted yet'

/**
 * What a start on another machine answers when the command of an agent added in the settings has an
 * API key in it: the command is all that is sent there of what the person wrote for this computer.
 */
export const KEY_IN_COMMAND = 'The command of this agent has an API key in it, which Oyakata does not send to another machine. Take it out in Settings → Agents, and set the key on that machine.'

/**
 * What a Claude Code start answers when its command (its flags, or a `--settings` it names) would
 * start it in Bypass permissions while Settings forbid that (see claudeWordsSkipPermissions).
 */
export const SKIPPING_NOT_ALLOWED = 'Claude Code’s command starts it in Bypass permissions, which Settings do not allow. Check the command for Claude Code in Settings → Agents.'

/**
 * Marks a folder as trusted for chats here. `place`: where it really is, which is trusted too when a
 * link leads there, as what works in it may name it either way. Not known, what was kept of it stays.
 */
export function trustFolder(state: AppState, folder: string, place?: string | null): AppState {
  const clean = cleanFolder(folder)
  if (!clean) return state
  const real = cleanFolder(place)
  const known = state.settings?.trustedFolders ?? []
  const led = real && trustKey(real) !== trustKey(clean) ? real : undefined
  // One in a folder trusted already needs no entry of its own, unless a link leads to it.
  if (real ? !led && !known.includes(clean) && trustedWithoutLook(state.settings, clean) : folderTrustedHere(state.settings, clean)) return state
  const { [clean]: before, ...others } = state.settings?.trustedPlaces ?? {}
  const trustedFolders = [...new Set([...known, clean, ...(led && !folderTrustedHere(state.settings, led) ? [led] : [])])]
  if (before === real && trustedFolders.length === known.length) return state
  const places = real ? { ...others, [clean]: real } : others
  const { trustedPlaces: _, ...settings } = state.settings ?? { commands: {} }
  return { ...state, settings: { ...settings, trustedFolders, ...(Object.keys(places).length > 0 ? { trustedPlaces: places } : {}) } }
}

/** Conversations go to this machine: what goes with one is not told again. */
export function noteConversationSent(state: AppState, machine: string): AppState {
  const known = state.settings?.conversationMachines ?? []
  return known.includes(machine) ? state : { ...state, settings: { commands: {}, ...state.settings, conversationMachines: [...known, machine] } }
}

/** Keeps where a trusted folder really is, once. The place is not trusted for that. */
export function notePlaceOfTrusted(state: AppState, folder: string, place: string): AppState {
  const real = cleanFolder(place)
  if (!real || !state.settings?.trustedFolders?.includes(folder) || state.settings.trustedPlaces?.[folder]) return state
  return { ...state, settings: { ...state.settings, trustedPlaces: { ...state.settings.trustedPlaces, [folder]: real } } }
}

/** What was trusted on a machine (see machineKey in place.ts) no longer is: another one answers to its name. */
export function forgetTrustOn(before: AppState, machine: string): AppState {
  const sentTo = before.settings?.conversationMachines
  const { conversationMachines: _all, ...others } = before.settings ?? { commands: {} }
  const stillSent = sentTo?.filter((name) => name !== machine) ?? []
  const state = stillSent.length === (sentTo?.length ?? 0) ? before : { ...before, settings: stillSent.length ? { ...others, conversationMachines: stillSent } : others }
  const trusted = state.settings?.trustedFolders ?? []
  const left = trusted.filter((folder) => !isOnMachine(folder, machine))
  if (left.length === trusted.length) return state
  const { trustedFolders: _gone, ...settings } = state.settings!
  return { ...state, settings: left.length ? { ...settings, trustedFolders: left } : settings }
}
