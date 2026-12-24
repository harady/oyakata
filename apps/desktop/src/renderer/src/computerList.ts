// The sessions of other computers whose page is loaded in a tab here, as their pages tell them (see
// mobile/pageList.ts), to list them in the sidebar. Kept only while the app runs: no name is written down.

import { useSyncExternalStore } from 'react'
import { computerListAsk, readComputerListText, type ComputerList } from '@oyakata/core'

/** What a computer's page has told: its list, or that it tells none (an Oyakata older than this one). */
export type ComputerTold = { list: ComputerList } | { old: true }

const told = new Map<string, ComputerTold>()
const listeners = new Set<() => void>()
let version = 0

function tell(pageId: string, value: ComputerTold | null): void {
  if (value) told.set(pageId, value)
  else if (!told.delete(pageId)) return
  version++
  for (const l of listeners) l()
}

/** A wait the page does not end (no change for a long time, or a page that answers nothing) is asked again. */
const ASK_AGAIN_MS = 5 * 60_000
/** Between one answer and the next ask, longer while the window is hidden: a list that changes often costs little. */
const GAP_MS = 1_000
const HIDDEN_GAP_MS = 10_000
/** An older page, or one that did not answer as a list, is asked again after a while: it may be updated, or loaded. */
const OLD_AGAIN_MS = 60_000
const WRONG_AGAIN_MS = 10_000

const LATE = Symbol('late')
const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms))

/**
 * Follows the list a computer's page tells, from its load (`run` runs a script in it) till `alive`
 * says that load is over. Each ask waits in the page for a change, so the page is never asked over and over.
 */
export async function followComputerList(pageId: string, run: (code: string) => Promise<unknown>, alive: () => boolean): Promise<void> {
  let rev: string | null = null
  while (alive()) {
    const answer = await Promise.race([run(computerListAsk(rev)), sleep(ASK_AGAIN_MS).then(() => LATE)])
    if (!alive()) return
    if (answer === LATE) continue
    if (answer === null) {
      tell(pageId, { old: true })
      await sleep(OLD_AGAIN_MS)
      continue
    }
    const list = readComputerListText(answer)
    if (!list) {
      await sleep(WRONG_AGAIN_MS)
      continue
    }
    rev = list.rev
    // A page loaded again that does not reach its computer yet knows none of its sessions: those
    // told before stay, as not reached, till it reaches it. Not one that is not paired with it.
    const before = told.get(pageId)
    const kept = !list.live && !list.unpaired && !list.sessions.length && before && 'list' in before ? before.list.sessions : null
    tell(pageId, { list: kept ? { ...list, sessions: kept } : list })
    await sleep(document.hidden ? HIDDEN_GAP_MS : GAP_MS)
  }
}

/** A page loading again, or away: its sessions are shown as last told, as not reached. */
export function computerListStale(pageId: string): void {
  const now = told.get(pageId)
  if (now && 'list' in now && now.list.live) tell(pageId, { list: { ...now.list, live: false } })
}

/** A page closed: what it told is forgotten. */
export const forgetComputerList = (pageId: string): void => tell(pageId, null)

/** What each of these pages has told. */
export function useComputerLists(pageIds: readonly string[]): ReadonlyMap<string, ComputerTold> {
  useSyncExternalStore((l) => {
    listeners.add(l)
    return () => listeners.delete(l)
  }, () => version)
  return new Map(pageIds.flatMap((id) => (told.has(id) ? [[id, told.get(id)!] as const] : [])))
}
