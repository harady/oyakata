// What this page tells the app whose tab it is in (another computer's Oyakata, see otherComputer.tsx)
// of its computer's sessions, for that app to list them beside its own. Only in such a tab, and only
// what a row shows (see computerListText in @oyakata/core). The app asks with the telling it has, and
// is answered once there is another one: it never asks over and over.

import { computerListText, type MobileSession } from '@oyakata/core'
import { inAppTab } from './pagePush'

// Each load of the page tells from 1 again: the app's telling, of an earlier load, is never this one's.
const page = Math.random().toString(36).slice(2, 12) || 'page'
let n = 0
let rev = `${page}:0`
let now = computerListText(rev, false, [])
let said = ''
// One wait for the next telling, however often it is asked for: asks again do not pile up.
let next: { promise: Promise<string>; answer: (text: string) => void } | null = null
/**
 * A wait with no change is answered as it is after a while, before the app gives up on it and asks
 * again (computerList.ts): a quiet page leaves no ask of the app's waiting on.
 */
const SAME_AFTER_MS = 4 * 60_000

/** The sessions the page has now, whether it reaches its computer, and whether it is paired with it at all. */
export function tellComputerList(live: boolean, sessions: readonly MobileSession[], unpaired = false): void {
  if (!inAppTab) return
  const text = computerListText('', live, sessions, unpaired)
  if (text === said) return
  said = text
  rev = `${page}:${++n}`
  now = computerListText(rev, live, sessions, unpaired)
  next?.answer(now)
  next = null
}

if (inAppTab) {
  Object.assign(window, {
    /** The list as text, at once when the app has another telling than this one, else once there is a new one. */
    oyakataList: (asked: unknown): string | Promise<string> => {
      if (asked !== rev) return now
      if (!next) {
        let answer!: (text: string) => void
        const promise = new Promise<string>((done) => { answer = done })
        const wait = { promise, answer }
        next = wait
        setTimeout(() => {
          if (next !== wait) return
          next = null
          wait.answer(now)
        }, SAME_AFTER_MS)
      }
      return next.promise
    },
  })
}
