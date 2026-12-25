// The app's one set of pull requests bots watch (see pullRequestWatches.ts): started with the bots,
// stopped as the app quits. A watch wakes its bot through the bot's inbox, as a scheduled task does.

import { conflictsMessage, reviewCommentsMessage } from '@oyakata/core'
import { PullRequestWatches, sessionOfWatcher, taskOfWatcher, type WaitingTask } from './pullRequestWatches.ts'
import { repositoryToAgree } from './farRepositories'
import { fixChecksTextOf, knownPullRequest, readWatchedPullRequests } from './pullRequests'
import { repositoryRoot } from './worktrees'
import type { RepositoryToAgree } from '../shared/api/pullRequests'

let watching: PullRequestWatches | null = null

/** What a scheduled task does for a pull request it waits for. */
export interface TaskWatching {
  exists: (taskId: string) => boolean | 'unread'
  /** Tasks whose pull request watches may need to be recovered. */
  waiting: () => WaitingTask[]
  /** Runs the task for the news; false when it cannot run now (it is told again at the next look, unless this is the `last` it is told). */
  wake: (taskId: string, text: string, last?: boolean) => boolean | Promise<boolean>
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
  /** Auto-fix has a question for the person (see takeAutoFixQuestion). */
  asks: () => void
  /** The person stopped its agent's work and has not written to it since (see personStopped.ts). */
  personStopped: (sessionId: string) => boolean
}

/**
 * The questions of Auto-fix for sessions on other machines: whether what GitHub says of a repository may go
 * there (see farRepositories.ts). Until it is answered nothing is sent. `given`: a window has it.
 */
const questions = new Map<string, { root: string; url: string; agree: RepositoryToAgree; given?: boolean }>()
let tellAsks = (): void => {}

/** Whether the person must agree before anything of this pull request goes to the session; if so they are asked, once. */
function mustAgree(sessionId: string, pr: { root: string; url: string }): boolean {
  const agree = repositoryToAgree(pr.root, pr.url)
  if (!agree) {
    questions.delete(sessionId)
    return false
  }
  if (agree.repository && questions.get(sessionId)?.agree.repository !== agree.repository) {
    questions.set(sessionId, { root: pr.root, url: pr.url, agree })
    tellAsks()
  }
  return true
}

/** The next question no window has yet. */
export function takeAutoFixQuestion(): { sessionId: string; agree: RepositoryToAgree } | null {
  for (const [sessionId, question] of questions) {
    if (question.given) continue
    question.given = true
    return { sessionId, agree: question.agree }
  }
  return null
}

/** The person's answer; true when it turned Auto-fix off for the session. */
export function answerAutoFixQuestion(sessionId: string, yes: boolean): boolean {
  const question = questions.get(sessionId)
  if (!question?.given) return false
  questions.delete(sessionId)
  if (!yes) return watching?.unwatchSession(sessionId) ?? false
  repositoryToAgree(question.root, question.url, question.agree.repository)
  return false
}

/** Auto-fix on for a session's pull request; the person is asked at once what must be agreed to. True when it was not on for it. */
export function autoFixOn(sessionId: string, root: string, number: number): boolean {
  if (!watching?.watchSession(sessionId, root, number)) return false
  const pr = knownPullRequest(root, number)
  if (pr) mustAgree(sessionId, { root, url: pr.url })
  // Checks failing now are answered now, not at the next look, minutes later.
  void watching.look()
  return true
}

/** Looks at the watched pull requests now, or right after the look going on: news held for a task can be told. */
export const lookAtPullRequestsSoon = (): void => watching?.lookSoon()

/** Auto-fix off for a session; true when it was on. */
export function autoFixOff(sessionId: string): boolean {
  questions.delete(sessionId)
  return watching?.unwatchSession(sessionId) ?? false
}

/**
 * Takes up again what was kept in `file`, for the bots and tasks that still exist. `tell` puts the news in a
 * bot's inbox; a task is woken as `tasks` says.
 */
export function startPullRequestWatches(file: string, botExists: (botId: string) => boolean, tell: (botId: string, text: string) => boolean, tasks: TaskWatching, sessions: SessionWatching, online: () => boolean): void {
  watching?.stop()
  tellAsks = sessions.asks
  watching = new PullRequestWatches({
    now: Date.now,
    online,
    read: readWatchedPullRequests,
    wake: (by, text, last) => {
      const task = taskOfWatcher(by)
      return task ? tasks.wake(task, text, last) : tell(by, text)
    },
    ended: (watch) => {
      const task = taskOfWatcher(watch.by)
      if (task) tasks.ended(task)
      const session = sessionOfWatcher(watch.by)
      if (!session) return
      questions.delete(session)
      sessions.changed()
    },
    autoFix: {
      alive: sessions.alive,
      holdsConflict: sessions.personStopped,
      say: async (id, ask, pr) => {
        if (!sessions.waits(id)) return false
        if (mustAgree(id, pr)) return false
        let text: string
        if (ask.kind === 'checks') {
          // The logs are read first and may take a while: the agent may be at work again by then.
          const made = await fixChecksTextOf(pr.root, { number: pr.number, title: pr.title ?? '', url: pr.url }, true)
          if (!made.ok) return false
          text = made.text
        } else if (ask.kind === 'conflict') text = conflictsMessage(pr, ask.baseName)
        else text = reviewCommentsMessage(pr, ask.comments)
        return sessions.waits(id) && sessions.send(id, text)
      },
    },
  })
  watching.restore(file, (by) => {
    const task = taskOfWatcher(by)
    // A session is looked for when it is looked at (the app does not know its sessions yet).
    return sessionOfWatcher(by) ? true : task ? tasks.exists(task) : botExists(by)
  }, tasks.waiting())
  void watching.watchTasksAgain(tasks.waiting, repositoryRoot)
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
