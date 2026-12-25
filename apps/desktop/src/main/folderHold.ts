// While the app itself puts another branch in a checkout, its thousands of changes are not told
// one after another to what shows the folder: each telling has it read the whole of it again, beside
// the switch and half way through it. They are told once, as it is over.

import { sleep, within } from './gitRun'

/** The checkouts held now, and how many hold each. */
const held = new Map<string, number>()
const watched = new Set<(touches: (folder: string) => boolean) => void>()
/** The system tells of the last files a moment after git has ended. */
const LAST_MS = 50

const touching = (top: string) => (folder: string) => within(folder, top) || within(top, folder)

/** Whether changes in a folder are kept back now. */
export function isHeld(folder: string): boolean {
  return [...held.keys()].some((top) => touching(top)(folder))
}

/** Calls `told` when a checkout is held no more: what shows a folder it touches is told, whatever changed. */
export function onRelease(told: (touches: (folder: string) => boolean) => void): void {
  watched.add(told)
}

/** Does `work` in a checkout with its changes kept back, and has them told once it is over, however it ends. */
export async function heldWhile<T>(top: string, work: () => Promise<T>): Promise<T> {
  held.set(top, (held.get(top) ?? 0) + 1)
  try {
    return await work()
  } finally {
    await sleep(LAST_MS)
    const left = held.get(top)! - 1
    if (left) held.set(top, left)
    else {
      held.delete(top)
      for (const told of watched) told(touching(top))
    }
  }
}
