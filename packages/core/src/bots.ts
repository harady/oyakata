// Bots: agent sessions that keep a role and a memory from one conversation to the next. Each bot
// has a folder of its own in the app's data folder, where its conversations start. Oyakata writes
// its role there (AGENTS.md, which Codex reads, and CLAUDE.md, which brings it and the memory into
// Claude Code) each time a conversation starts, so a bot cannot change its own role; the bot
// keeps what it learns in MEMORY.md. The records themselves are kept by the app (bots.json, see
// the desktop app's main/bots.ts). Sessions and workbenches carry nothing of them: which session
// is a bot's is read from its record.

import { cleanLaunchOptions, type LaunchOptions } from './launch.ts'
import { cleanName } from './names.ts'
import { unknownKeys } from './unknownKeys.ts'
import type { VendorId } from './vendors.ts'
import { isWorkbenchColor, nextWorkbenchColor, type WorkbenchColor } from './workbenchColors.ts'

/** How much a bot may do by itself (from stage 2 on, when bots wake by themselves). */
export interface BotLimits {
  /** How many times a day it may wake by itself. */
  wakesPerDay: number
  /** The use of its agent's plan, in percent, from which it no longer wakes by itself. */
  usagePercent: number
  /** How many sessions it may have at work at once. */
  workers: number
}

/** When a bot looks around for work nobody asked for (a later stage). */
export interface BotLookAround {
  /** The hours of the day (0 to 23) it looks. */
  hours: number[]
  weekdaysOnly: boolean
  /** What it looks at. */
  focus: string
}

export interface Bot {
  /** `bot_` and a random part. */
  id: string
  /** One line, no other bot's. */
  name: string
  /** Its face is its initial on this colour. */
  color: WorkbenchColor
  /** What it is for, as the person wrote it (BOT_ROLE_MAX characters at most). */
  role: string
  /** Its own folder (absolute), where its conversations start. Chosen when it is made, never changed. */
  folder: string
  /** The folders it works in (absolute, BOT_PROJECTS_MAX at most). */
  projects: string[]
  vendor: VendorId
  /** Model, effort and permission its conversations start with. */
  launch?: LaunchOptions
  /** The workbench it is shown in: its conversation, and the sessions it starts. */
  workbenchId: string
  /** The conversation with the person. */
  homeSessionId?: string
  /** The conversation it works in, apart from the person (from stage 2 on). */
  workSessionId?: string
  paused?: true
  limits: BotLimits
  /** Unset: it does not look around. */
  lookAround?: BotLookAround
  /** What it was made to look at (from a template), offered when looking around is turned on. */
  lookFocus?: string
  createdAt: number
}

/** What the person gives to make a bot. */
export interface BotDraft {
  name: string
  role: string
  projects: string[]
  vendor: VendorId
  launch?: LaunchOptions
  lookFocus?: string
}

/** What may be changed of a bot once it is made. Its folder never is. */
export type BotChange = Partial<Pick<Bot, 'name' | 'role' | 'projects' | 'launch' | 'color'>> & { limits?: Partial<BotLimits>; paused?: boolean; lookAround?: BotLookAround | null }

export const BOT_NAME_MAX = 60
export const BOT_ROLE_MAX = 4000
export const BOT_PROJECTS_MAX = 10
export const BOT_LIMITS: Readonly<BotLimits> = { wakesPerDay: 30, usagePercent: 80, workers: 3 }

/**
 * The agents a bot can be: those found to read the role file in their folder by themselves. Grok
 * Build and Antigravity come once that is checked on each.
 */
export const BOT_VENDORS: readonly VendorId[] = ['claude', 'codex']

const BOT_ID = /^bot_[a-z0-9]{1,40}$/
export const isBotId = (value: unknown): value is string => typeof value === 'string' && BOT_ID.test(value)

/** A bot's name as kept: one line, at most BOT_NAME_MAX characters. Empty when nothing is left. */
export function cleanBotName(raw: unknown): string {
  return typeof raw === 'string' ? [...cleanName(raw)].slice(0, BOT_NAME_MAX).join('').trim() : ''
}

/** A role as kept: its lines kept, cut at BOT_ROLE_MAX characters. */
export function cleanBotRole(raw: unknown): string {
  if (typeof raw !== 'string') return ''
  const text = raw.replace(/\r\n?/g, '\n').replace(/[^\P{Cc}\n\t]/gu, '').trim()
  return [...text].slice(0, BOT_ROLE_MAX).join('').trim()
}

/** Absolute folders, each once, at most BOT_PROJECTS_MAX. Whether they are there is the app's to check. */
export function cleanBotProjects(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  const out: string[] = []
  for (const p of raw) {
    if (typeof p !== 'string') continue
    const path = p.trim()
    if (!isAbsolutePath(path) || /[\p{Cc}]/u.test(path)) continue
    if (!out.some((o) => samePath(o, path))) out.push(path)
  }
  return out.slice(0, BOT_PROJECTS_MAX)
}

function isAbsolutePath(path: string): boolean {
  return path.startsWith('/') || /^[A-Za-z]:[\\/]/.test(path) || path.startsWith('\\\\')
}

function samePath(a: string, b: string): boolean {
  const norm = (p: string) => p.replace(/[\\/]+$/, '').replace(/\\/g, '/')
  return /^[A-Za-z]:/.test(a) ? norm(a).toLowerCase() === norm(b).toLowerCase() : norm(a) === norm(b)
}

function wholeIn(raw: unknown, min: number, max: number, fallback: number): number {
  return typeof raw === 'number' && Number.isFinite(raw) ? Math.min(max, Math.max(min, Math.round(raw))) : fallback
}

export function cleanBotLimits(raw: unknown): BotLimits {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  return {
    wakesPerDay: wholeIn(r.wakesPerDay, 0, 500, BOT_LIMITS.wakesPerDay),
    usagePercent: wholeIn(r.usagePercent, 1, 100, BOT_LIMITS.usagePercent),
    workers: wholeIn(r.workers, 0, 10, BOT_LIMITS.workers),
  }
}

function cleanBotFocus(raw: unknown): string {
  return typeof raw === 'string' ? [...raw.trim()].slice(0, 1000).join('') : ''
}

/** Undefined when it is not one. */
export function cleanBotLookAround(raw: unknown): BotLookAround | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const r = raw as Record<string, unknown>
  const hours = Array.isArray(r.hours) ? [...new Set(r.hours.filter((h): h is number => Number.isInteger(h) && h >= 0 && h <= 23))].sort((a, b) => a - b) : []
  if (hours.length === 0) return undefined
  return { hours, weekdaysOnly: r.weekdaysOnly === true, focus: cleanBotFocus(r.focus) }
}

/** Whether another bot already has this name (letter case aside). */
export function botNameTaken(name: string, bots: readonly Pick<Bot, 'id' | 'name'>[], exceptId?: string): boolean {
  const key = name.toLocaleLowerCase()
  return bots.some((b) => b.id !== exceptId && b.name.toLocaleLowerCase() === key)
}

/**
 * The name of a new bot's folder: its name in small letters, digits and dashes, or "bot" when
 * none of those is left (a name in another script), made unlike the ones taken.
 */
export function botFolderName(name: string, taken: readonly string[]): string {
  const plain = name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '') || 'bot'
  // Names Windows keeps for devices cannot be folders there.
  const base = /^(con|prn|aux|nul|com\d|lpt\d)$/.test(plain) ? `${plain}-bot` : plain
  const used = new Set(taken.map((t) => t.toLowerCase()))
  if (!used.has(base)) return base
  for (let n = 2; ; n++) if (!used.has(`${base}-${n}`)) return `${base}-${n}`
}

/** What the person gave to make a bot, checked: the reason when it cannot be made. */
export function cleanBotDraft(raw: unknown, others: readonly Pick<Bot, 'id' | 'name'>[]): { ok: true; draft: BotDraft } | { ok: false; error: string } {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const name = cleanBotName(r.name)
  if (!name) return { ok: false, error: 'Give the bot a name.' }
  if (botNameTaken(name, others)) return { ok: false, error: 'Another bot has this name.' }
  if (typeof r.vendor !== 'string' || !BOT_VENDORS.includes(r.vendor as VendorId)) return { ok: false, error: 'This agent cannot be a bot yet.' }
  const launch = cleanLaunchOptions(r.launch)
  const lookFocus = cleanBotFocus(r.lookFocus)
  return { ok: true, draft: { name, role: cleanBotRole(r.role), projects: cleanBotProjects(r.projects), vendor: r.vendor as VendorId, ...(launch ? { launch } : {}), ...(lookFocus ? { lookFocus } : {}) } }
}

/** A new bot's record, from its checked draft, the folder made for it and the ids it is given. */
export function newBot(draft: BotDraft, at: { id: string; folder: string; workbenchId: string; homeSessionId: string; now: number }, others: readonly Pick<Bot, 'color'>[]): Bot {
  return {
    id: at.id,
    name: draft.name,
    color: nextWorkbenchColor(others),
    role: draft.role,
    folder: at.folder,
    projects: draft.projects,
    vendor: draft.vendor,
    ...(draft.launch ? { launch: draft.launch } : {}),
    ...(draft.lookFocus ? { lookFocus: draft.lookFocus } : {}),
    workbenchId: at.workbenchId,
    homeSessionId: at.homeSessionId,
    limits: { ...BOT_LIMITS },
    createdAt: at.now,
  }
}

/** A bot with a change made, or the reason it cannot be. */
export function changeBot(bot: Bot, raw: unknown, others: readonly Pick<Bot, 'id' | 'name'>[]): { ok: true; bot: Bot } | { ok: false; error: string } {
  const c = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const next: Bot = { ...bot }
  if ('name' in c) {
    const name = cleanBotName(c.name)
    if (!name) return { ok: false, error: 'Give the bot a name.' }
    if (botNameTaken(name, others, bot.id)) return { ok: false, error: 'Another bot has this name.' }
    next.name = name
  }
  if ('role' in c) next.role = cleanBotRole(c.role)
  if ('projects' in c) next.projects = cleanBotProjects(c.projects)
  if ('launch' in c) {
    const launch = cleanLaunchOptions(c.launch)
    if (launch) next.launch = launch
    else delete next.launch
  }
  if ('color' in c && isWorkbenchColor(c.color)) next.color = c.color
  if ('limits' in c) next.limits = cleanBotLimits({ ...bot.limits, ...(c.limits && typeof c.limits === 'object' ? c.limits : {}) })
  if ('paused' in c) {
    if (c.paused === true) next.paused = true
    else delete next.paused
  }
  if ('lookAround' in c) {
    const look = cleanBotLookAround(c.lookAround)
    if (look) next.lookAround = look
    else delete next.lookAround
  }
  return { ok: true, bot: next }
}

/** A bot as read back from bots.json: null when it is not one. */
// The keys of a bot this version reads: the others are kept as they were (see unknownKeys). Held to
// the type: one missing fails to compile.
const BOT_KEY_LIST = ['id', 'name', 'color', 'role', 'folder', 'projects', 'vendor', 'launch', 'workbenchId', 'homeSessionId', 'workSessionId', 'paused', 'limits', 'lookAround', 'lookFocus', 'createdAt'] as const satisfies readonly (keyof Bot)[]
const everyBotKey: Exclude<keyof Bot, (typeof BOT_KEY_LIST)[number]> extends never ? true : never = true
void everyBotKey
const BOT_KEYS: ReadonlySet<string> = new Set(BOT_KEY_LIST)

export function parseBot(value: unknown): Bot | null {
  const b = value as Record<string, unknown> | null
  if (!b || typeof b !== 'object') return null
  const name = cleanBotName(b.name)
  if (!isBotId(b.id) || !name || typeof b.folder !== 'string' || !isAbsolutePath(b.folder) || typeof b.vendor !== 'string' || !b.vendor) return null
  if (typeof b.workbenchId !== 'string' || !b.workbenchId) return null
  const launch = cleanLaunchOptions(b.launch)
  const lookAround = cleanBotLookAround(b.lookAround)
  const lookFocus = cleanBotFocus(b.lookFocus)
  return {
    // What a newer version saved that this one does not know is kept, for going back to it.
    ...unknownKeys(b, BOT_KEYS),
    id: b.id,
    name,
    color: isWorkbenchColor(b.color) ? b.color : 'orange',
    role: cleanBotRole(b.role),
    folder: b.folder,
    projects: cleanBotProjects(b.projects),
    vendor: b.vendor as VendorId,
    ...(launch ? { launch } : {}),
    workbenchId: b.workbenchId,
    ...(typeof b.homeSessionId === 'string' && b.homeSessionId ? { homeSessionId: b.homeSessionId } : {}),
    ...(typeof b.workSessionId === 'string' && b.workSessionId ? { workSessionId: b.workSessionId } : {}),
    ...(b.paused === true ? { paused: true as const } : {}),
    limits: cleanBotLimits(b.limits),
    ...(lookAround ? { lookAround } : {}),
    ...(lookFocus ? { lookFocus } : {}),
    createdAt: typeof b.createdAt === 'number' ? b.createdAt : 0,
  }
}

/** The bot a session is a conversation of (with the person, or its work), if any. */
export function botOfSessionIn(bots: readonly Bot[], sessionId: string): Bot | null {
  return bots.find((b) => b.homeSessionId === sessionId || b.workSessionId === sessionId) ?? null
}

/** CLAUDE.md in a bot's folder: Claude Code reads it, and the two files it names, at each start and after compacting. */
export const BOT_CLAUDE_FILE = '@AGENTS.md\n@MEMORY.md\n'

/** MEMORY.md as a new bot's folder has it, before the bot writes to it. */
export const BOT_MEMORY_FILE = '# Memory\n\nWhat I keep from one conversation to the next, one short line each.\n'

/** The most other bots a bot is told of, and how much of each one's role. */
const OTHER_BOTS_MAX = 20
const OTHER_BOT_ROLE_MAX = 120

/** The bot of this name (letter case aside), as a message may name one. */
export function botNamed<T extends Pick<Bot, 'name'>>(bots: readonly T[], name: string): T | undefined {
  const key = name.trim().toLocaleLowerCase()
  return bots.find((b) => b.name.toLocaleLowerCase() === key)
}

/** The other bots as a bot's role file lists them: whom work can be handed to, what for and where. */
function otherBotsText(others: readonly Pick<Bot, 'name' | 'role' | 'projects'>[]): string {
  if (others.length === 0) return ''
  const lines = others.slice(0, OTHER_BOTS_MAX).map((b) => {
    const first = [...(b.role.trim().split(/\r?\n/)[0] ?? '')]
    const role = first.length > OTHER_BOT_ROLE_MAX ? `${first.slice(0, OTHER_BOT_ROLE_MAX).join('')}…` : first.join('')
    return `- "${b.name}"${role ? `: ${role}` : ''}${b.projects.length > 0 ? ` (folders: ${b.projects.join(', ')})` : ''}`
  })
  if (others.length > OTHER_BOTS_MAX) lines.push(`- and ${others.length - OTHER_BOTS_MAX} more`)
  return `
## The other bots

As of when this conversation started:

${lines.join('\n')}

- To hand work to one of them, send it to that bot by its name: \`oyakata session send --to "<name>" --message "<the whole task: what, where, and what done means>"\`. It keeps the message, wakes for it and remembers what it learns. Do not start a plain session in another bot's folder for it, and do not ask the person for a folder listed here.
- Work handed to you: do it and tell whoever sent it what came of it. If it is not yours to do, say so to the sender once and leave it there.
`
}

/**
 * AGENTS.md in a bot's folder: who it is, its role and how to keep its memory. Written again at
 * each start of its conversations, so what it or anyone writes there does not last.
 */
export function botAgentsFile(bot: Pick<Bot, 'name' | 'role' | 'folder' | 'projects'>, others: readonly Pick<Bot, 'name' | 'role' | 'projects'>[] = []): string {
  const role = bot.role.trim() || 'No role was given yet. Ask the person what you are for.'
  const projects = bot.projects.length > 0 ? bot.projects.map((p) => `  - ${p}`).join('\n') : '  - None was given. Ask the person which folders to work in.'
  return `# ${bot.name}

You are ${bot.name}, a bot: an agent in Oyakata that keeps its role and its memory from one conversation to the next. Oyakata writes this file each time a conversation of yours starts, so changes made to it do not last.

## Your role

${role}

## Your memory

- Read MEMORY.md in this folder before anything else. It is what you learned in earlier conversations.
- When you learn something that will still matter in a later conversation (a fact, a decision, how the person likes things done), add it to MEMORY.md as one short line. Put longer notes in memory/<topic>.md and name them in MEMORY.md.
- Add lines; do not rewrite the file. Another conversation of yours may be writing to it too.
- Keep the state of the work at hand out of it: that changes too often to be memory.

## Your folders

- This folder is yours: ${bot.folder}
- The folders you work in:
${projects}
${otherBotsText(others)}
## Rules

- The person sets your role, limits and permissions in Oyakata. Do not change them, and do not edit AGENTS.md or CLAUDE.md here.
- To start other agents, ask them, report to someone or keep track of work, run \`oyakata guide\`.
`
}

/** The `oyakata` commands a bot's conversations run without asking: its items, and reading the other sessions. */
export const BOT_ALLOWED_COMMANDS = ['oyakata item', 'oyakata session list', 'oyakata session read'] as const

/**
 * What a bot's Claude Code conversation is allowed in the settings file of that conversation alone
 * (never the user's own settings): the folders it works in, and its `oyakata` commands, from the
 * Bash and the PowerShell tool. Claude Code checks each command of a line on its own, so one of
 * them joined to another (`&&`, `;`, a pipe) is still asked about.
 */
export function botClaudePermissions(bot: Pick<Bot, 'projects'>): { allow: string[]; additionalDirectories: string[] } {
  return {
    allow: BOT_ALLOWED_COMMANDS.flatMap((command) => [`Bash(${command} *)`, `PowerShell(${command} *)`]),
    additionalDirectories: [...bot.projects],
  }
}
