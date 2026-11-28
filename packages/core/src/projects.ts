// Sessions grouped by project, as the Claude desktop app's Code tab lists them
// in its sidebar. A project is the folder a session runs in.

import type { Session } from './index.ts'

export interface ProjectGroup {
  /** Stable key for the folder (case-insensitive on Windows). */
  key: string
  /** Folder path as the first session of the group spells it. */
  path: string
  /** Name shown in the sidebar: the folder name, with its parent when two folders share a name. */
  label: string
  /** Newest first. */
  sessions: Session[]
}

/** A folder path reduced to a key: separators unified, trailing ones dropped, case folded on Windows. */
export function projectKey(path: string, platform: string): string {
  const unified = path.replace(/\\/g, '/').replace(/\/+$/, '') || '/'
  return platform === 'win32' || platform === 'darwin' ? unified.toLowerCase() : unified
}

function lastParts(path: string, count: number): string {
  const parts = path.split(/[\\/]/).filter(Boolean)
  return parts.slice(-count).join('/') || path
}

/**
 * Groups sessions by folder. Groups are ordered by their newest session,
 * newest first, and so are the sessions inside each group.
 */
export function groupSessionsByProject(sessions: readonly Session[], platform: string): ProjectGroup[] {
  const byKey = new Map<string, ProjectGroup>()
  const newestFirst = [...sessions].sort((a, b) => b.createdAt - a.createdAt)
  for (const s of newestFirst) {
    const key = projectKey(s.cwd, platform)
    let group = byKey.get(key)
    if (!group) {
      group = { key, path: s.cwd, label: lastParts(s.cwd, 1), sessions: [] }
      byKey.set(key, group)
    }
    group.sessions.push(s)
  }
  const groups = [...byKey.values()]
  // Two folders with the same name: show each with its parent folder.
  const counts = new Map<string, number>()
  for (const g of groups) counts.set(g.label, (counts.get(g.label) ?? 0) + 1)
  for (const g of groups) if ((counts.get(g.label) ?? 0) > 1) g.label = lastParts(g.path, 2)
  return groups
}
