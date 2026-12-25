import type { AppState, Session } from './index.ts'
import { mergeMethodOf, type MergeMethod } from './pullRequests.ts'
import { projectKey } from './projects.ts'
import type { AppSettings } from './settings.ts'
import { cleanStartingPoint, isFolderIn, projectFolder } from './worktrees.ts'
import { cleanLaunchOptions, type LaunchOptions } from './launch.ts'
import { parsePlace } from './place.ts'
import type { VendorId } from './vendors.ts'

export const PROJECT_BADGES = [
  { id: 'circle', label: 'Circle' },
  { id: 'square', label: 'Square' },
  { id: 'diamond', label: 'Diamond' },
  { id: 'text', label: 'Letters' },
] as const

export interface RepositoryPreference {
  folder: string
  base?: string
  mergeMethod?: MergeMethod
  /** The GitHub repository where the person chose to delete branches after a manual merge. */
  deleteMergedIn?: string
  /** `text` is only with the shape `text`: up to two letters, or one emoji. */
  badge?: { shape: (typeof PROJECT_BADGES)[number]['id']; color: string; text?: string }
  /** The agent a new session here starts with; missing means the general default. */
  agent?: VendorId
  /** Model, effort and permission mode for new sessions here, by agent; a missing one follows the general default. */
  launch?: Partial<Record<VendorId, LaunchOptions>>
  /** Its sessions send no notification, sound or phone alert; their unread marks stay. */
  muted?: true
  /** Other folders its agents may read and change too (see projectFolders.ts). */
  folders?: string[]
}

/** What a mark written in letters shows: the first two characters, or the emoji it starts with. */
export function cleanBadgeText(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined
  const typed = raw.replace(/[\p{Cc}\p{Zl}\p{Zp}]/gu, '').trim().slice(0, 64)
  const [first, second] = [...new Intl.Segmenter().segment(typed)].map((part) => part.segment)
  if (!first) return undefined
  return isEmojiText(first) || !second || isEmojiText(second) ? first : (first + second).trim()
}

/** Whether a mark's text is an emoji, which has its own colors. */
export function isEmojiText(text: string): boolean {
  return /[\p{Extended_Pictographic}\p{Regional_Indicator}\u20e3]/u.test(text)
}

/** How many folders a project may have beside its own. */
export const PROJECT_FOLDERS_MAX = 16

/** Whether a folder can be one of a project's: a full path on this computer. */
export function usableProjectFolder(folder: unknown): folder is string {
  if (typeof folder !== 'string' || folder !== folder.trim() || folder.length > 1024 || /[\0\r\n]/.test(folder)) return false
  // A full path, here or on another machine (see place.ts).
  const place = parsePlace(folder)
  return !!place && /^(?:\/(?![\\/])|[A-Za-z]:[\\/])/.test(place.path)
}

/** A project's other folders as saved: usable ones, each once, without the project's own. */
export function cleanProjectFolders(raw: unknown, own?: string): string[] | undefined {
  if (!Array.isArray(raw)) return undefined
  const out: string[] = []
  const same = (a: string, b: string) => isFolderIn(a, b) && isFolderIn(b, a)
  for (const folder of raw) {
    if (!usableProjectFolder(folder) || (own && same(folder, own)) || out.some((f) => same(f, folder))) continue
    out.push(folder)
    if (out.length === PROJECT_FOLDERS_MAX) break
  }
  return out.length ? out : undefined
}

function cleanProjectLaunch(raw: unknown): RepositoryPreference['launch'] {
  if (!raw || typeof raw !== 'object') return undefined
  const out: Record<string, LaunchOptions> = {}
  for (const [vendor, value] of Object.entries(raw as Record<string, unknown>)) {
    const launch = cleanLaunchOptions(value)
    if (launch) out[vendor] = launch
  }
  return Object.keys(out).length ? (out as RepositoryPreference['launch']) : undefined
}

function cleanPreference(raw: unknown): RepositoryPreference | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const r = raw as Record<string, unknown>
  if (typeof r.folder !== 'string' || !r.folder || r.folder.length > 1024 || /[\0\r\n]/.test(r.folder)) return undefined
  const base = cleanStartingPoint(r.base)
  const appearance = r.badge as { shape?: unknown; color?: unknown; text?: unknown } | undefined
  const shape = PROJECT_BADGES.find(({ id }) => id === appearance?.shape)?.id
  const color = typeof appearance?.color === 'string' && /^#[0-9a-f]{6}$/i.test(appearance.color) ? appearance.color : undefined
  const text = shape === 'text' ? cleanBadgeText(appearance?.text) : undefined
  const badge = shape && color && (shape !== 'text' || text) ? { shape, color, ...(text ? { text } : {}) } : undefined
  const mergeMethod = mergeMethodOf(r.mergeMethod)
  const agent = typeof r.agent === 'string' && /^[\w.-]{1,64}$/.test(r.agent) ? (r.agent as VendorId) : undefined
  const launch = cleanProjectLaunch(r.launch)
  const muted = r.muted === true
  const folders = cleanProjectFolders(r.folders, r.folder)
  const deleteMergedIn = typeof r.deleteMergedIn === 'string' && /^[\w.-]+\/[\w.-]+$/.test(r.deleteMergedIn) ? r.deleteMergedIn : undefined
  if (!base && !badge && !mergeMethod && !deleteMergedIn && !agent && !launch && !muted && !folders) return undefined
  return {
    folder: r.folder,
    ...(base ? { base } : {}),
    ...(badge ? { badge } : {}),
    ...(mergeMethod ? { mergeMethod } : {}),
    ...(deleteMergedIn ? { deleteMergedIn } : {}),
    ...(agent ? { agent } : {}),
    ...(launch ? { launch } : {}),
    ...(muted ? { muted } : {}),
    ...(folders ? { folders } : {}),
  }
}

export function parseRepositoryPreferences(raw: unknown): RepositoryPreference[] | undefined {
  if (!Array.isArray(raw)) return undefined
  const preferences = raw.map(cleanPreference).filter((preference): preference is RepositoryPreference => !!preference)
  return preferences.length ? preferences : undefined
}

export function repositoryPreference(settings: AppSettings | undefined, folder: string, platform: string): RepositoryPreference | undefined {
  const key = projectKey(folder, platform)
  return settings?.repositoryPreferences?.find((entry) => projectKey(entry.folder, platform) === key)
}

/** A folder's real place, with links followed; undefined while it is not known. */
export type PlaceOf = (folder: string) => string | undefined

/** The muted folders that are the project's: its own path, or another one that leads to the same place. */
function mutedFolders(settings: AppSettings | undefined, folder: string, platform: string, placeOf?: PlaceOf): string[] {
  const place = placeOf?.(folder)
  return (settings?.repositoryPreferences ?? []).filter((entry) => {
    if (!entry.muted) return false
    if (projectKey(entry.folder, platform) === projectKey(folder, platform)) return true
    const its = place === undefined ? undefined : placeOf?.(entry.folder)
    return its !== undefined && projectKey(its, platform) === projectKey(place!, platform)
  }).map((entry) => entry.folder)
}

/** Whether the project a session belongs to is muted, under any path that leads to its folder. */
export function projectMuted(settings: AppSettings | undefined, session: Pick<Session, 'cwd' | 'worktree'>, platform: string, placeOf?: PlaceOf): boolean {
  return mutedFolders(settings, projectFolder(session), platform, placeOf).length > 0
}

/** Mutes a project, or lifts it from every path that muted it. `folders` are the paths its sessions have it by. */
export function setProjectMuted(state: AppState, folders: readonly string[], muted: boolean, platform: string, placeOf?: PlaceOf): AppState {
  const those = muted ? folders : folders.flatMap((folder) => mutedFolders(state.settings, folder, platform, placeOf))
  return those.reduce((next, folder) => setRepositoryPreference(next, folder, { muted: muted || undefined }, platform), state)
}

export function setRepositoryPreference(
  state: AppState,
  folder: string,
  patch: Partial<Omit<RepositoryPreference, 'folder'>>,
  platform: string,
): AppState {
  const current = repositoryPreference(state.settings, folder, platform)
  const preference = cleanPreference({ ...current, ...patch, folder })
  const key = projectKey(folder, platform)
  const others = (state.settings?.repositoryPreferences ?? []).filter((entry) => projectKey(entry.folder, platform) !== key)
  const settings = { ...state.settings }
  const next = preference ? [...others, preference] : others
  if (next.length) settings.repositoryPreferences = next
  else delete settings.repositoryPreferences
  return { ...state, settings }
}
