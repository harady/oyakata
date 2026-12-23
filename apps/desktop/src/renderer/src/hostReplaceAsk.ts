// Whether to replace the session host of another machine, of an earlier version: asked once for
// each machine, however many of its sessions were refused. Replacing it ends the sessions it runs
// there, so the person is asked; those refused while the question is open wait for its answer.

export interface Replacing {
  machine: string
  sessions: number
}

/**
 * `ask`: the question, shown after what the panes say of it; true for Yes. `startAgain`: the sessions
 * to start again, replacing the host (the first to reach the machine replaces it, the rest find it
 * reached). On No, none starts, and none is asked about again till it is refused anew.
 */
export function hostReplaceAsk(ask: (r: Replacing) => boolean, startAgain: (sessionIds: string[]) => void, later: (run: () => void) => void = (run) => setTimeout(run, 0)) {
  const waiting = new Map<string, string[]>()
  return (sessionId: string, r: Replacing): void => {
    const open = waiting.get(r.machine)
    if (open) {
      if (!open.includes(sessionId)) open.push(sessionId)
      return
    }
    waiting.set(r.machine, [sessionId])
    later(() => {
      const yes = ask(r)
      const ids = waiting.get(r.machine) ?? []
      waiting.delete(r.machine)
      if (yes) startAgain(ids)
    })
  }
}
