// Which projects of the lists are one folder on disk, though the paths they were opened by differ (a link).
// A folder's real place is asked for once while the window is open.

import { useEffect, useMemo, useState } from 'react'
import { projectFolder, projectKey, sameProjects, type PlaceToldOf, type SameProjects, type Session } from '@oyakata/core'

const places = new Map<string, string>()
const asked = new Set<string>()
/** Those answered for, with a place or without one. */
const answered = new Set<string>()

/** A folder's real place, if it was asked for before. */
export const knownPlace = (folder: string): string | undefined => places.get(projectKey(folder, window.oyakata.platform))

/** Whether a folder's real place was answered for: with one, or that it cannot be told. */
export const placeAnswered = (folder: string): boolean => answered.has(projectKey(folder, window.oyakata.platform))

/**
 * The real places of the folders sessions work in and of their worktrees, asked for as they are now:
 * before a worktree is deleted, to see who else works in it. Null for a folder whose disk did not answer, and for one not asked about.
 */
export async function placesNow(sessions: readonly Pick<Session, 'cwd' | 'worktree'>[]): Promise<PlaceToldOf> {
  const folders = [...new Set(sessions.flatMap((s) => [s.cwd, ...(s.worktree ? [s.worktree.path, ...(s.worktree.others ?? []).map((o) => o.path)] : [])]))].filter(Boolean)
  const found = await window.oyakata.tellPlaces(folders).catch(() => [])
  const now = new Map(folders.map((folder, i) => [folder, found[i]]))
  return (folder) => {
    const told = now.get(folder)
    if (!told) return null
    return 'place' in told ? told.place : told.why === 'unanswered' ? null : undefined
  }
}

const NONE: readonly string[] = []

/** `known`: every session's folder was answered for. `more`: folders to know the place of too, such as those muted. */
export function useSameProjects(sessions: readonly Session[], more: readonly string[] = NONE): { same: SameProjects; known: boolean } {
  const platform = window.oyakata.platform
  const [answers, setAnswers] = useState(0)
  useEffect(() => {
    const folders = new Map<string, string>()
    for (const folder of [...sessions.filter((s) => !s.draft).map(projectFolder), ...more]) {
      const key = projectKey(folder, platform)
      if (folder && !asked.has(key)) folders.set(key, folder)
    }
    if (!folders.size) return
    for (const key of folders.keys()) asked.add(key)
    void window.oyakata.realPlaces([...folders.values()]).then((found) => {
      ;[...folders.keys()].forEach((key, i) => { if (found[i]) places.set(key, found[i]) })
    }, () => {}).finally(() => {
      for (const key of folders.keys()) answered.add(key)
      setAnswers((n) => n + 1)
    })
  }, [sessions, more, platform])
  return useMemo(() => {
    const started = sessions.filter((s) => !s.draft)
    return {
      same: sameProjects(started, knownPlace, platform),
      known: started.every((s) => !projectFolder(s) || answered.has(projectKey(projectFolder(s), platform))),
    }
  }, [sessions, platform, answers])
}
