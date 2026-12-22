// The app's one set of pull requests bots watch (see pullRequestWatches.ts): started with the bots,
// stopped as the app quits. A watch wakes its bot through the bot's inbox, as a scheduled task does.

import { PullRequestWatches, taskOfWatcher } from './pullRequestWatches.ts'
import { readWatchedPullRequests } from './pullRequests'

let watching: PullRequestWatches | null = null

/** What a scheduled task does for a pull request it waits for. */
export interface TaskWatching {
  exists: (taskId: string) => boolean
  /** Runs the task for the news; false when it cannot run now (it is told again at the next look). */
  wake: (taskId: string, text: string) => boolean | Promise<boolean>
  /** The watch is over: the task waits for it no more. */
  ended: (taskId: string) => void
}

/**
 * Takes up again what was kept in `file`, for the bots and tasks that still exist. `tell` puts the news in a
 * bot's inbox; a task is woken as `tasks` says.
 */
export function startPullRequestWatches(file: string, botExists: (botId: string) => boolean, tell: (botId: string, text: string) => boolean, tasks: TaskWatching): void {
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
    },
  })
  watching.restore(file, (by) => {
    const task = taskOfWatcher(by)
    return task ? tasks.exists(task) : botExists(by)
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
