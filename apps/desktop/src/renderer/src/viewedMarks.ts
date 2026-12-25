// The files marked "viewed" in one place that lists them (see changesViewed.ts), kept on this computer
// and shared by all of that place in this window.

import { useSyncExternalStore } from 'react'
import { readMarks, withMark, type ViewedMark, type ViewedMarks } from './changesViewed'
import { createListeners } from './listeners'
import { loadJson, saveJson } from './storage'

export function viewedStore(name: string): { use: () => ViewedMarks; set: (key: string, mark: ViewedMark | null) => void } {
  let marks: ViewedMarks | undefined
  const listeners = createListeners()
  const current = () => (marks ??= readMarks(loadJson(name)))
  return {
    use: () => useSyncExternalStore(listeners.subscribe, current),
    /** Keeps a mark for a file, or forgets it (null). */
    set: (key, mark) => {
      // With what another window marked meanwhile.
      marks = withMark(readMarks(loadJson(name)), key, mark)
      saveJson(name, marks)
      listeners.tell()
    },
  }
}
