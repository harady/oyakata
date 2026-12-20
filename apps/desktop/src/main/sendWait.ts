import type { CliReply } from '@oyakata/core'

interface Wait {
  target: string
  caller: string
  finish(reply: CliReply): void
  // Set only during a delivery attempt. A refused attempt goes back to the queue.
  answer?: () => Promise<CliReply>
  taken?: boolean
  // Its session was stopped, to start again, while it was not known whether it took the message.
  cut?: boolean
  end?: Promise<CliReply>
}

const STOPPED: CliReply = { ok: false, message: 'oyakata: the session or app stopped before the command finished' }

/** A CLI waits for its own message, including when other turns run before it is delivered. */
export class SendWaits {
  private pending = new Map<string, Wait>()

  open(id: string, target: string, caller: string, seconds: number): Promise<CliReply> {
    return new Promise((resolve) => {
      const finish = (reply: CliReply) => {
        clearTimeout(timer)
        this.pending.delete(id)
        resolve(reply)
      }
      const timer = setTimeout(() => finish({ ok: false, exitCode: 2, message: 'oyakata: timed out waiting for the receiving turn' }), seconds * 1000)
      this.pending.set(id, { target, caller, finish })
    })
  }

  attempting(ids: string[], getReader: () => () => Promise<CliReply>): void {
    let read: (() => Promise<CliReply>) | undefined
    for (const id of ids) {
      const wait = this.pending.get(id)
      if (wait) wait.answer = read ??= getReader()
    }
  }

  retry(id: string): void {
    const wait = this.pending.get(id)
    if (wait) {
      delete wait.answer
      delete wait.end
      delete wait.taken
      delete wait.cut
    }
  }

  taken(id: string): void {
    const wait = this.pending.get(id)
    if (!wait) return
    if (wait.cut) return wait.finish(STOPPED)
    wait.taken = true
    if (wait.end) void wait.end.then(wait.finish)
  }

  boundary(target: string, error?: string): void {
    for (const wait of this.pending.values()) {
      if (wait.target !== target || !wait.answer || wait.end || wait.cut) continue
      // A fast turn can finish before the window acknowledges that it accepted the message.
      wait.end = error ? Promise.resolve({ ok: false, message: error }) : wait.answer().catch(() => ({
        ok: false, message: 'oyakata: could not read the answer to the message',
      }))
      if (wait.taken) void wait.end.then(wait.finish)
    }
  }

  failed(id: string): void {
    this.pending.get(id)?.finish({ ok: false, message: 'oyakata: delivery of the message could not be confirmed' })
  }

  /**
   * With `again`, the session starts again: a message still held for it is waited for as before. So
   * is one on its way into it, till it is known whether it went in: refused, it goes again later;
   * taken, its turn was cut off. One answered already gets its answer.
   */
  stopped(session?: string, again = false): void {
    for (const wait of this.pending.values()) {
      if (session && wait.target !== session && wait.caller !== session) continue
      if (again && wait.caller !== session && (!wait.taken || wait.end)) {
        if (wait.answer && !wait.end) wait.cut = true
      } else wait.finish(STOPPED)
    }
  }
}
