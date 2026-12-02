import type { AppState } from './index.ts'
import { projectKey } from './projects.ts'
import type { AppSettings } from './settings.ts'
import { loopbackHttpUrl } from './browserPages.ts'

export type QuickCommand = {
  name: string
  command: string
  previewUrl?: string
} & ({ folder: string; global?: undefined } | { global: true; folder?: undefined })

export const QUICK_COMMAND_NAME_MAX = 80
export const QUICK_COMMAND_MAX = 2000

function line(value: unknown, max: number): string | undefined {
  if (typeof value !== 'string' || /[\x00-\x1f\x7f]/.test(value)) return undefined
  const text = value.trim()
  return text && text.length <= max ? text : undefined
}

/** A local preview address entered by the person who runs the command. */
export function cleanCommandPreviewUrl(raw: unknown): string | undefined {
  const text = line(raw, 2048)
  if (!text || !/^https?:\/\//i.test(text)) return undefined
  const url = loopbackHttpUrl(text)
  if (!url || url.username || url.password || url.search || url.hash) return undefined
  const address = url.origin + url.pathname
  return address.length <= 2048 ? address : undefined
}

/** User-entered commands are one line so insertion cannot submit a terminal prompt. */
export function cleanQuickCommand(raw: unknown): QuickCommand | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const value = raw as Record<string, unknown>
  const folder = line(value.folder, 1024)
  const name = line(value.name, QUICK_COMMAND_NAME_MAX)
  const command = line(value.command, QUICK_COMMAND_MAX)
  if (!name || !command) return undefined
  const previewUrl = cleanCommandPreviewUrl(value.previewUrl)
  const saved = { name, command, ...(previewUrl ? { previewUrl } : {}) }
  if (value.global === true) return { ...saved, global: true }
  return folder ? { ...saved, folder } : undefined
}

export function parseQuickCommands(raw: unknown): AppSettings['quickCommands'] {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const commands: Record<string, QuickCommand> = {}
  for (const [id, value] of Object.entries(raw)) {
    if (!/^quick_[a-z0-9]+$/.test(id)) continue
    const command = cleanQuickCommand(value)
    if (command) commands[id] = command
  }
  return Object.keys(commands).length ? commands : undefined
}

export function quickCommandsFor(settings: AppSettings | undefined, folder: string, platform: string): [string, QuickCommand][] {
  const key = projectKey(folder, platform)
  return Object.entries(settings?.quickCommands ?? {}).filter(([, command]) => command.global || projectKey(command.folder, platform) === key)
}

export function setQuickCommand(state: AppState, id: string, command?: QuickCommand): AppState {
  if (!/^quick_[a-z0-9]+$/.test(id)) return state
  const settings = { ...state.settings, commands: state.settings?.commands ?? {} }
  const entries = { ...settings.quickCommands }
  if (command) {
    const clean = cleanQuickCommand(command)
    if (!clean) return state
    entries[id] = clean
  } else {
    if (!entries[id]) return state
    delete entries[id]
  }
  if (Object.keys(entries).length) settings.quickCommands = entries
  else delete settings.quickCommands
  return { ...state, settings }
}
