import { builtInModels, modelNameFromId, permissionChoices, seenText, type ChatNotice, type ClaudeStreamEvent, type ModelNote } from '@oyakata/core'
import { useSyncExternalStore } from 'react'
import { shownText } from '../../shared/shownText'
import { t } from './i18n'

/**
 * What the app itself says in a chat while it runs, each line where it happened: a folder that was
 * added, a refused choice, or a warning from the agent. The agent records nothing of it, so the lines
 * are kept here, as long as the window is.
 */
type Own = { id: string; at: number; text: () => string; warning?: { threadId: string; message: string }; answers?: true; conversation?: string }
type Refused = Extract<ClaudeStreamEvent, { kind: 'option-refused' }>

const own = new Map<string, Own[]>()
let nextNotice = 0
const listeners = new Set<() => void>()
const NONE: Own[] = []

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

function note(sessionId: string, what: string, text: () => string): void {
  const before = own.get(sessionId) ?? NONE
  own.set(sessionId, [...before, { id: `${what}:${++nextNotice}`, at: Date.now(), text }])
  listeners.forEach((listener) => listener())
}

/** A resumed session can report the same warning again. Keep one copy in its conversation. */
export function noteCodexWarning(sessionId: string, warning: Extract<ClaudeStreamEvent, { kind: 'codex-warning' }>): void {
  const before = own.get(sessionId) ?? NONE
  if (warning.withdrawn) {
    const next = before.filter((row) => row.warning?.threadId !== warning.threadId || row.warning.message !== warning.message)
    if (next.length !== before.length) {
      own.set(sessionId, next)
      listeners.forEach((listener) => listener())
    }
    return
  }
  const seen = before.filter((row) => row.warning?.threadId === warning.threadId)
  if (seen.length >= 10 || seen.some((row) => row.warning?.message === warning.message)) return
  own.set(sessionId, [...before, { id: 'warning:' + ++nextNotice, at: Date.now(), text: () => warning.message, warning }])
  listeners.forEach((listener) => listener())
}

export function noteAddedFolder(sessionId: string, path: string): void {
  note(sessionId, 'added-folder', () => t('Added working folder: {path}', { path }))
}

/** The agent's settings refused a choice. Heard from the window's start: a chat may begin before one is shown. */
export function noteRefused(sessionId: string, refused: Refused): void {
  note(sessionId, 'refused', () => refusedText(refused))
}

/** What was said to be unanswered in each session's turn: the same asked again in it is not said again. */
const unanswered = new Map<string, Set<string>>()

export function forgetUnanswered(sessionId: string): void {
  unanswered.delete(sessionId)
}

/** The agent (`agent`), or an MCP server of its, asked for something the chat has no card for. */
export function noteUnanswered(sessionId: string, agent: string, { what, server, permission }: Extract<ClaudeStreamEvent, { kind: 'ask-unanswered' }>): void {
  // The agent's and the server's own words: kept short, with each letter that cannot be seen as its code.
  const short = (words: string) => shownText(words.length > 60 ? words.slice(0, 60) + '…' : words)
  const said = unanswered.get(sessionId) ?? new Set()
  const key = JSON.stringify([what, server, permission])
  if (said.has(key)) return
  unanswered.set(sessionId, said.add(key))
  note(sessionId, 'unanswered', () => server && permission
    ? t('The MCP server {server} needs a permission that this chat cannot show. The tool was not run.', { server: short(server) })
    : server
    ? t('The MCP server {server} asked for something that this chat cannot show, so it was not answered. If you need it, ask for the same in a terminal.', { server: short(server) })
    : t('{agent} asked for something that this chat cannot show ({what}), so it was not answered. If you need it, ask for the same in a terminal.', { agent, what: short(what) || '?' }))
}

/** How many settings a line names, and how much of each name: the folder chose them. */
const SETTINGS_NAMED = 5
const SETTING_NAME = 80

/** What of its folder's own settings a Codex chat does not use. */
export function noteFolderSettings(sessionId: string, { unused, none }: Extract<ClaudeStreamEvent, { kind: 'codex-folder-settings' }>): void {
  note(sessionId, 'folder-settings', () => {
    if (none === 'untrusted') return t('This chat does not use the Codex settings in this folder: the folder is not trusted.')
    if (none === 'rules') return t('This chat does not use the Codex settings in this folder in “Read only”, as they have rules for commands that run without asking (.codex/rules).')
    if (none === 'rules-custom') return t('This chat does not use the Codex settings in this folder with your own permission profile, as they have rules for commands that run without asking (.codex/rules).')
    if (none === 'rules-stay') return t('In this chat, commands that the rules of this folder (.codex/rules) allow still run without asking in “Read only”. To stop that, start a new chat in “Read only”.')
    if (none === 'rules-always') return t('In this chat, commands that the rules of this folder (.codex/rules) allow still run without asking in “Read only”.')
    if (none === 'unread') return t('Codex did not say in time what settings this folder has, so this chat uses none of them.')
    const named = unused.slice(0, SETTINGS_NAMED).map((name) => seenText(name.length > SETTING_NAME ? `${name.slice(0, SETTING_NAME)}…` : name)).join(', ')
    const settings = unused.length > SETTINGS_NAMED ? t('{settings} and {n} more', { settings: named, n: unused.length - SETTINGS_NAMED }) : named
    return none
      ? t('This chat does not use the Codex settings in this folder, as some could widen what it may do: {settings}', { settings })
      : t('This chat does not use the Codex settings in this folder that could widen what it may do: {settings}', { settings })
  })
}

function refusedText({ vendor, option, asked, used, own }: Refused): string {
  if (option === 'model') {
    // An alias is named by its family alone ("Opus"), as the list of models writes it.
    const name = (id: string) => (builtInModels(vendor).some((m) => m.id === id) ? id.charAt(0).toUpperCase() + id.slice(1) : modelNameFromId(id))
    return used
      ? t('Your organization’s settings do not allow {name}. {used} is used instead.', { name: name(asked), used: name(used) })
      : t('Your organization’s settings do not allow {name}.', { name: name(asked) })
  }
  const label = permissionChoices(vendor).find((p) => p.id === asked)?.label
  const name = label ? t(label) : asked
  // Claude Code does not say whose settings: the person's own can turn a mode off too.
  return own
    ? t('{name} is not allowed by the settings of Claude Code, your organization’s or your own.', { name })
    : t('Your organization’s settings do not allow {name}.', { name })
}

/** The lines for a session's flagged requests, kept with the session: they stay when it is opened again. */
export function modelLines(notes: readonly ModelNote[] = []): Own[] {
  return notes.map(({ at, conversation, from, to }) => ({
    id: `model:${at}`,
    at,
    conversation,
    answers: true,
    text: () => to
      ? t('{name}’s safety measures flagged this request, so {used} is used from here on.', { name: modelNameFromId(from), used: modelNameFromId(to) })
      : t('{name}’s safety measures stopped this request. There is no model to continue with.', { name: modelNameFromId(from) }),
  }))
}

export function useOwnNotices(sessionId: string): Own[] {
  return useSyncExternalStore(subscribe, () => own.get(sessionId) ?? NONE)
}

/**
 * The conversation with each line before the first message sent after it; one that `answers` a
 * message goes right after the last one sent before it. Those of before a /clear are gone.
 */
export function withOwnNotices<T extends { kind: string; at?: unknown }>(shown: T[], notices: Own[], clearedAt = 0, threadId?: string): (T | ChatNotice)[] {
  const out: (T | ChatNotice)[] = [...shown]
  const sentAt = (item: T | ChatNotice) => (item.kind === 'user' && typeof (item as { at?: unknown }).at === 'number' ? (item as { at: number }).at : undefined)
  for (const { id, at, text, warning, answers, conversation } of notices) {
    if (at < clearedAt || (warning && warning.threadId !== threadId) || (conversation && conversation !== threadId)) continue
    let next = out.findIndex((item) => (sentAt(item) ?? -Infinity) > at)
    if (answers) {
      const asked = out.findLastIndex((item) => (sentAt(item) ?? Infinity) <= at)
      if (asked >= 0) next = asked + 1
    }
    const line: ChatNotice = { kind: 'notice', id, text: text(), ...(warning ? { warning: true as const } : {}) }
    out.splice(next < 0 ? out.length : next, 0, line)
  }
  return out
}
