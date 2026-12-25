// Only a sidebar switch (#chat=...) takes an unfinished field along. Keep it in this tab's
// memory, separately for each session even when two sessions use the same folder.
import { useLayoutEffect, useState } from 'react'
import { inAppTab } from './pagePush'

const drafts = new Map<string, string>()

export function hasSidebarDraft(key: string): boolean {
  return drafts.has(key)
}

export function forgetSidebarDrafts(): void {
  drafts.clear()
}

/** The field is mounted once per session. Back and closing the form still discard its text. */
export function useSidebarDraft(key: string, editing: boolean) {
  const [text, setText] = useState(() => drafts.get(key) ?? '')
  useLayoutEffect(() => {
    if (!inAppTab) return
    drafts.delete(key)
    // Capture the sidebar destination before popstate closes any overlay and hashchange
    // removes the fragment. A terminal can still be mounted under Changes at this point.
    const leaving = () => {
      if (location.hash.startsWith('#chat=') && editing && text) drafts.set(key, text)
      else drafts.delete(key)
    }
    window.addEventListener('popstate', leaving, true)
    return () => window.removeEventListener('popstate', leaving, true)
  }, [key, editing, text])
  return [text, setText] as const
}
