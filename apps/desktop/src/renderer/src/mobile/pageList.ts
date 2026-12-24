// What this page tells the app whose tab it is in (another computer's Oyakata, see otherComputer.tsx)
// of its computer's sessions, for that app to list them beside its own. Only in such a tab, and only
// what a row shows (see ComputerList in @oyakata/core). The app asks with the telling it has, and is
// answered once there is another one: it never asks over and over.

import type { ComputerList, MobileSession } from '@oyakata/core'
import { inAppTab } from './pagePush'

// Each load of the page tells from 1 again: the app's telling, of an earlier load, is never this one's.
const page = Math.random().toString(36).slice(2, 12) || 'page'
let n = 0
let now: ComputerList = { rev: `${page}:0`, live: false, sessions: [] }
let said = ''
// One wait for the next telling, however often it is asked for: asks again do not pile up.
let next: { promise: Promise<ComputerList>; answer: (list: ComputerList) => void } | null = null

/** The sessions the page has now, and whether it reaches its computer. */
export function tellComputerList(live: boolean, sessions: readonly MobileSession[]): void {
  if (!inAppTab) return
  const list = sessions.map(({ id, title, projectName, vendor, status, unread, since }) => ({ id, title, ...(projectName ? { projectName } : {}), vendor, status, unread, since }))
  const text = JSON.stringify([live, list])
  if (text === said) return
  said = text
  now = { rev: `${page}:${++n}`, live, sessions: list }
  next?.answer(now)
  next = null
}

if (inAppTab) {
  Object.assign(window, {
    oyakataList: (rev: unknown): ComputerList | Promise<ComputerList> => {
      if (rev !== now.rev) return now
      if (!next) {
        let answer!: (list: ComputerList) => void
        const promise = new Promise<ComputerList>((done) => { answer = done })
        next = { promise, answer }
      }
      return next.promise
    },
  })
}
