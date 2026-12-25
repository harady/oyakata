// The keys kept for the terminals of this app until each is taken up (see earlyKeys.ts).
import { createEarlyKeys } from './earlyKeys'
import { endedAgents, ptys, send, statuses } from './mainContext'

export const earlyKeys = createEarlyKeys({
  write: (id, data) => {
    const p = ptys.get(id)
    p?.write(data)
    return !!p
  },
  dropped: (id) => send('pty:keys-not-sent', id),
})

/** Nothing runs for a session that its keys were typed for (see earlyKeys.ts). */
export const dropEarlyKeys = (id: string): void => earlyKeys.drop(id)

/** The person stopped a session. */
export const forgetEarlyKeys = (id: string): void => earlyKeys.forget(id)

/** A session's terminal was taken up as it runs: not given what was typed for an agent that has ended, nor to a question it asks by now. */
export function giveEarlyKeys(id: string): void {
  if (endedAgents.has(id) || statuses.get(id)?.status === 'needs-approval') earlyKeys.drop(id)
  else earlyKeys.give(id)
}
