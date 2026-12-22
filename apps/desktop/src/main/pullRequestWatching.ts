// The app's one set of pull requests bots watch (see pullRequestWatches.ts): started with the bots,
// stopped as the app quits. A watch wakes its bot through the bot's inbox, as a scheduled task does.

import { PullRequestWatches } from './pullRequestWatches.ts'
import { readWatchedPullRequests } from './pullRequests'

let watching: PullRequestWatches | null = null

/** Takes up again what was kept in `file`, for the bots that still exist. `tell` puts the news in a bot's inbox. */
export function startPullRequestWatches(file: string, botExists: (botId: string) => boolean, tell: (botId: string, text: string) => boolean): void {
  watching?.stop()
  watching = new PullRequestWatches({ now: Date.now, read: readWatchedPullRequests, wake: tell })
  watching.restore(file, botExists)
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
