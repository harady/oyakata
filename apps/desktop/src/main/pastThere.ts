// The past conversations agents had on other machines, begun there without the app. A machine is asked
// only while it is connected, and only when the History tab is shown or refreshed: a list connects to
// nothing and starts no WSL distribution. What was last answered is listed until the app is closed.

import { pastConversationOn, type PastConversation } from '@oyakata/core'
import type { PastThere } from './farCalls/history'
import { machineName, type Machine } from './farConversations'
import { askHistory } from './farFolder'
import { timesReplaced } from './machineIdentity'

/** How many of each machine are listed: the newest. */
export const PAST_THERE_MAX = 200
/** How long opening one waits to hear whether another program there has it open. */
const OPEN_MS = 3_000

const lists = new Map<string, PastConversation[]>()

export const pastThere = (vendors: unknown): PastConversation[] =>
  [...lists.values()].flat().filter((c) => !Array.isArray(vendors) || vendors.includes(c.vendor))

/** Another machine answers to the name: what the one before had is not listed. */
export const forgetPastOn = (name: string): void => void lists.delete(name)

/** Asks each of these machines for its own; true when what is listed changed. */
export async function askPastThere(machines: readonly Machine[], fresh: boolean): Promise<boolean> {
  const changed = await Promise.all(machines.map(async (machine) => {
    const name = machineName(machine)
    const times = timesReplaced(name)
    const answer = await askHistory<PastThere[]>(machine, 'history:list', [PAST_THERE_MAX, fresh])
    if (!answer.ok || !Array.isArray(answer.value) || timesReplaced(name) !== times) return false
    const next = answer.value.slice(0, PAST_THERE_MAX).flatMap((c) => pastConversationOn(machine, c) ?? [])
    const same = JSON.stringify(lists.get(name) ?? []) === JSON.stringify(next)
    lists.set(name, next)
    return !same
  }))
  return changed.includes(true)
}

/** Whether a program on that machine has the conversation open; false when it does not say so soon. */
export async function openElsewhereThere(machine: Machine, id: string): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<null>((done) => { timer = setTimeout(() => done(null), OPEN_MS) })
  const answer = await Promise.race([askHistory<boolean>(machine, 'history:open-elsewhere', [id]), late]).finally(() => clearTimeout(timer))
  return answer?.ok === true && answer.value === true
}
