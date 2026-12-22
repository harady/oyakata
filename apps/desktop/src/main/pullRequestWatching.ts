// The app's one set of pull requests bots watch (see pullRequestWatches.ts): started with the bots,
// stopped as the app quits. A watch wakes its bot through the bot's inbox, as a scheduled task does.

import { reviewCommentsMessage } from '@oyakata/core'
import { PullRequestWatches, sessionOfWatcher, taskOfWatcher } from './pullRequestWatches.ts'
import { fixChecksTextOf, readWatchedPullRequests } from './pullRequests'

let watching: PullRequestWatches | null = null

/** What a scheduled task does for a pull request it waits for. */
export interface TaskWatching {
  exists: (taskId: string) => boolean
  /** Runs the task for the news; false when it cannot run now (it is told again at the next look). */
  wake: (taskId: string, text: string) => boolean | Promise<boolean>
  /** The watch is over: the task waits for it no more. */
  ended: (taskId: string) => void
}

/** What Auto-fix needs of the sessions. */
export interface SessionWatching {
  /** Whether the session is there still to be answered for; undefined while the app does not know its sessions yet. */
  alive: (sessionId: string) => boolean | undefined
  /** Whether its agent waits now (not at work, nothing on its way to it). */
  waits: (sessionId: string) => boolean
  /** Types the app's word into its agent; false when it did not go in. */
  send: (sessionId: string, text: string) => Promise<boolean>
  /** The sessions Auto-fix is on for changed, with no window having asked. */
  changed: () => void
}

/**
 * Takes up again what was kept in `file`, for the bots and tasks that still exist. `tell` puts the news in a
 * bot's inbox; a task is woken as `tasks` says.
 */
export function startPullRequestWatches(file: string, botExists: (botId: string) => boolean, tell: (botId: string, text: string) => boolean, tasks: TaskWatching, sessions: SessionWatching): void {
  watching?.stop()
  watching = new PullRequestWatches({
    now: Date.now,
    read: readWatchedPullRequests,
    wake: (by, text) => {
      const task = taskOfWatcher(by)
      return task ? tasks.wake(task, text) : tell(by, text)
    },
    ended: (watch) => {
      const task = taskOfWatcher(watch.by)
      if (task) tasks.ended(task)
      if (sessionOfWatcher(watch.by)) sessions.changed()
    },
    autoFix: {
      alive: sessions.alive,
      say: async (id, ask, pr) => {
        if (!sessions.waits(id)) return false
        let text: string
        if (ask.kind === 'checks') {
          // The logs are read first and may take a while: the agent may be at work again by then.
          const made = await fixChecksTextOf(pr.root, { number: pr.number, title: pr.title ?? '', url: pr.url }, true)
          if (!made.ok) return false
          text = made.text
        } else text = reviewCommentsMessage(pr, ask.comments)
        return sessions.waits(id) && sessions.send(id, text)
      },
    },
  })
  watching.restore(file, (by) => {
    const task = taskOfWatcher(by)
    // A session is looked for when it is looked at (the app does not know its sessions yet).
    return sessionOfWatcher(by) ? true : task ? tasks.exists(task) : botExists(by)
  })
}

/** The watches, once started. */
export function pullRequestWatches(): PullRequestWatches | null {
  return watching
}

/** A bot removed watches nothing more. */
export function pullRequestWatchesRemoved(botId: string): void {
  watching?.botRemoved(botId)
}

/** Stops looking (the app going). */
export function stopPullRequestWatches(): void {
  watching?.stop()
}
