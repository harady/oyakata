// Only a sidebar switch (#chat=...) takes an unfinished field along. Keep it in this tab's
// memory, separately for each session even when two sessions use the same folder.
import { useLayoutEffect, useState } from 'react'
import { keptWords } from '../keptWords'
import { inAppTab } from './pagePush'

const drafts = new Map<string, string>()
/** What is written in the fields on the page now. */
const fields = new Map<string, string>()

/**
 * A new session's first message, kept through a load of the page as well: a phone drops a page
 * left in the back. Gone once Start is pressed, and back if it does not start; gone when the form
 * is left with Back. With UNSURE, the computer may have started a session with these words.
 */
const firstMessageDrafts = keptWords('oyakata.phoneFirstMessage')
const WORDS = 'new'
const UNSURE = 'unsure'

export const keptFirstMessage = (): string => firstMessageDrafts.get(WORDS) ?? ''
export const firstMessageUnsure = (): boolean => firstMessageDrafts.has(UNSURE)

export function keepFirstMessage(text: string, unsure = false): void {
  if (text) firstMessageDrafts.set(WORDS, text)
  else firstMessageDrafts.delete(WORDS)
  if (text && unsure) firstMessageDrafts.set(UNSURE, 'yes')
  else if (firstMessageUnsure()) firstMessageDrafts.delete(UNSURE)
}

/** A tapped note leads away: what is being written is there on coming back. */
export function keepSidebarDrafts(): void {
  for (const [key, text] of fields) drafts.set(key, text)
}

export function hasSidebarDraft(key: string): boolean {
  return drafts.has(key)
}

export function forgetSidebarDrafts(): void {
  drafts.clear()
  fields.clear()
  firstMessageDrafts.clear()
}

/** The field is mounted once per session. Back and closing the form still discard its text. */
export function useSidebarDraft(key: string, editing: boolean) {
  const [text, setText] = useState(() => drafts.get(key) ?? '')
  useLayoutEffect(() => {
    drafts.delete(key)
    if (editing && text) fields.set(key, text)
    // Capture the sidebar destination before popstate closes any overlay and hashchange
    // removes the fragment. A terminal can still be mounted under Changes at this point.
    const leaving = () => {
      if (inAppTab && location.hash.startsWith('#chat=') && editing && text) drafts.set(key, text)
      else drafts.delete(key)
    }
    window.addEventListener('popstate', leaving, true)
    return () => {
      fields.delete(key)
      window.removeEventListener('popstate', leaving, true)
    }
  }, [key, editing, text])
  return [text, setText] as const
}
