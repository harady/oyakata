// Which projects of the lists are one folder on disk, though the paths they were opened by differ (a link).
// A folder's real place is asked for once while the window is open.

import { useEffect, useMemo, useState } from 'react'
import { projectFolder, projectKey, sameProjects, type SameProjects, type Session } from '@oyakata/core'

const places = new Map<string, string>()
const asked = new Set<string>()

export function useSameProjects(sessions: readonly Session[]): SameProjects {
  const platform = window.oyakata.platform
  const [answers, setAnswers] = useState(0)
  useEffect(() => {
    const folders = new Map<string, string>()
    for (const s of sessions) {
      const folder = projectFolder(s)
      const key = projectKey(folder, platform)
      if (folder && !s.draft && !asked.has(key)) folders.set(key, folder)
    }
    if (!folders.size) return
    for (const key of folders.keys()) asked.add(key)
    void window.oyakata.realPlaces([...folders.values()]).then((found) => {
      ;[...folders.keys()].forEach((key, i) => { if (found[i]) places.set(key, found[i]) })
      setAnswers((n) => n + 1)
    }, () => {})
  }, [sessions, platform])
  return useMemo(
    () => sameProjects(sessions.filter((s) => !s.draft), (folder) => places.get(projectKey(folder, platform)), platform),
    [sessions, platform, answers],
  )
}
