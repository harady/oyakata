// `oyakata pr watch`, answered here: the watches are the main process's (pullRequestWatches.ts).
// Only a bot's conversation may ask: what it is told comes through its inbox, as a schedule's does.

import { isBotId, pullRequestAddress, pullRequestAsked, pullRequestListText, pullRequestName, minuteRefusal, SESSION_NEW_LIMITS, type AppState, type CliReply, type PullRequestLinkRequest, type PullRequestWatchRequest, type SessionStatus } from '@oyakata/core'
import { toldFor } from './botWakes'
import { linkedPullRequests, pullRequestsOfSessions, readWatchedPullRequests } from './pullRequests'
import { pullRequestWatches } from './pullRequestWatching'
import { repositoryRoot } from './worktrees'

/** Watches asked for lately: limited as sessions started are, so a loop cannot flood GitHub. */
let recent: { at: number; by: string }[] = []

const refuse = (message: string): CliReply => ({ ok: false, message: `oyakata: ${message}` })

function span(ms: number): string {
  return ms >= 86_400_000 ? `${Math.round(ms / 86_400_000)}d` : ms >= 3_600_000 ? `${Math.round(ms / 3_600_000)}h` : `${Math.max(1, Math.round(ms / 60_000))}m`
}

/** `oyakata pr list`: any session may ask, as any may list the sessions. */
export async function pullRequestListCommand(state: AppState | null, statusOf: (sessionId: string) => SessionStatus | undefined, json: boolean): Promise<CliReply> {
  if (!state) return refuse('the app is still loading')
  const { list, unread } = await pullRequestsOfSessions(state.sessions, statusOf)
  return { ok: true, message: pullRequestListText(list, unread, json) }
}

/**
 * `oyakata pr link`: GitHub is asked for the pull request first, so that only one that is there is kept,
 * by the address GitHub gives it. What the window is then to keep, or why not.
 */
export async function pullRequestLinkCheck(request: PullRequestLinkRequest): Promise<PullRequestLinkRequest | CliReply> {
  if (request.action === 'unlink') return request
  const read = (await linkedPullRequests([request.url]))[request.url.toLowerCase()]
  const url = pullRequestAddress(read?.pullRequest.url)
  return url ? { ...request, url } : refuse(`${pullRequestName(request.url)} could not be read on GitHub (is the address right, and is gh installed and signed in?)`)
}

export async function pullRequestWatchCommand(sessionId: string, request: PullRequestWatchRequest, folder: string | undefined): Promise<CliReply> {
  const by = toldFor(sessionId)
  if (!isBotId(by)) return refuse('only a bot\'s conversation can watch a pull request: what is told to it comes through the bot\'s inbox')
  const watches = pullRequestWatches()
  if (!watches) return refuse('the app is still loading')
  if (request.action === 'list') {
    const mine = watches.all().filter((w) => w.by === by)
    if (!mine.length) return { ok: true, message: 'This bot watches no pull request.' }
    const now = Date.now()
    return { ok: true, message: mine.map((w) => `#${w.number} (${w.signals.join(', ')}) for ${span(Math.max(0, w.until - now))} more`).join('\n') }
  }
  if (!folder) return refuse('the folder of this session is not known')
  const root = await repositoryRoot(folder)
  if (!root) return refuse('this session\'s folder is not in a git repository')
  if (request.action === 'unwatch') {
    // An address of another repository is not this repository's watch of the same number.
    if (request.repo) {
      const there = (await readWatchedPullRequests(root, [request.number])).get(request.number)
      if (!there || pullRequestAsked(there.url)?.repo?.toLowerCase() !== request.repo.toLowerCase()) return refuse(`#${request.number} of ${request.repo} is not a pull request of this session's repository`)
    }
    return watches.remove(by, root, request.number)
      ? { ok: true, message: `No longer watching #${request.number}.` }
      : refuse(`this bot does not watch #${request.number}`)
  }
  const at = Date.now()
  recent = recent.filter((r) => at - r.at < 60_000)
  const refusal = minuteRefusal(recent, by, at, SESSION_NEW_LIMITS, { own: `this session has asked to watch ${SESSION_NEW_LIMITS.perSession} pull requests`, all: `${SESSION_NEW_LIMITS.overall} pull requests were asked to be watched` })
  if (refusal) return { ok: false, message: refusal }
  recent.push({ at, by })
  // The pull request is looked at once now: it must be there (and in this repository), and not over.
  const read = (await readWatchedPullRequests(root, [request.number])).get(request.number)
  if (!read) return refuse(`#${request.number} was not found in this repository (is gh installed and signed in?)`)
  if (request.repo && pullRequestAsked(read.url)?.repo?.toLowerCase() !== request.repo.toLowerCase()) return refuse(`#${request.number} of ${request.repo} is not a pull request of this session's repository`)
  if (read.snapshot.state === 'merged' || read.snapshot.state === 'closed') return refuse(`#${request.number} is ${read.snapshot.state} already`)
  const added = watches.add({ root, number: request.number, by, signals: request.signals, forMs: request.forMs, baseline: read.snapshot })
  if (!added.ok) return refuse(added.error.replace(/\.$/, '').replace(/^./, (c) => c.toLowerCase()))
  const w = added.watch
  return { ok: true, message: `Watching #${w.number} (${w.signals.join(', ')}) for ${span(w.until - Date.now())}: you are woken in this conversation when it changes${read.snapshot.state === 'draft' ? ' (a draft is quiet until it is ready for review)' : ''}.` }
}
