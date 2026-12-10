import type { AppState } from './index.ts'
import { mergeMethodOf, type MergeMethod } from './pullRequests.ts'
import { projectKey } from './projects.ts'
import type { AppSettings } from './settings.ts'
import { cleanStartingPoint } from './worktrees.ts'

export const PROJECT_BADGES = [
  { id: 'circle', label: 'Circle' },
  { id: 'square', label: 'Square' },
  { id: 'diamond', label: 'Diamond' },
] as const

export interface RepositoryPreference {
  folder: string
  base?: string
  mergeMethod?: MergeMethod
  badge?: { shape: (typeof PROJECT_BADGES)[number]['id']; color: string }
}

function cleanPreference(raw: unknown): RepositoryPreference | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const r = raw as Record<string, unknown>
  if (typeof r.folder !== 'string' || !r.folder || r.folder.length > 1024 || /[\0\r\n]/.test(r.folder)) return undefined
  const base = cleanStartingPoint(r.base)
  const appearance = r.badge as { shape?: unknown; color?: unknown } | undefined
  const shape = PROJECT_BADGES.find(({ id }) => id === appearance?.shape)?.id
  const color = typeof appearance?.color === 'string' && /^#[0-9a-f]{6}$/i.test(appearance.color) ? appearance.color : undefined
  const badge = shape && color ? { shape, color } : undefined
  const mergeMethod = mergeMethodOf(r.mergeMethod)
  if (!base && !badge && !mergeMethod) return undefined
  return { folder: r.folder, ...(base ? { base } : {}), ...(badge ? { badge } : {}), ...(mergeMethod ? { mergeMethod } : {}) }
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
