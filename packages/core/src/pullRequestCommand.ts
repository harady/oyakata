// `oyakata pr`: a bot asks to be woken when a pull request it cares about changes (see
// pullRequestWatch.ts). Here the words are read; the app's main process keeps the watches and answers.

import type { CliReply } from './cli.ts'
import { pullRequestAddress } from './pullRequestLinks.ts'
import { pullRequestAsked } from './pullRequests.ts'
import { PULL_REQUEST_SIGNALS, WATCH_DEFAULT_MS, WATCH_LONGEST_MS, type PullRequestSignal } from './pullRequestWatch.ts'

export type PullRequestWatchRequest =
  | { kind: 'pr-watch'; action: 'watch'; number: number; repo?: string; forMs?: number; signals?: PullRequestSignal[] }
  | { kind: 'pr-watch'; action: 'unwatch'; number: number; repo?: string }
  | { kind: 'pr-watch'; action: 'list' }

/** `oyakata pr list`: the open pull requests of the app's sessions (see pullRequestList.ts). Any session may ask. */
export interface PullRequestListRequest {
  kind: 'pr-list'
  json: boolean
}

/** `oyakata pr link` and `unlink`: a pull request this session made outside its own branch (see pullRequestLinks.ts). */
export interface PullRequestLinkRequest {
  kind: 'pr-link'
  action: 'link' | 'unlink'
  url: string
}

export const PULL_REQUEST_HELP = [
  '  pr list [--json]          The open pull requests of the app\'s sessions, in all repositories, by what',
  '                            each waits for: work, a merge, its agent, or checks and reviewers',
  '  pr link <URL>             Show a pull request with this session: one it opened in another repository, or',
  '                            from another branch than its own (that one is found by itself)',
  '  pr unlink <URL>           Take it off again',
  '  pr watch <number|URL> [--for <span>] [--on checks,review,merged]',
  `                            A bot\'s conversation only: be woken when the pull request\'s checks fail,`,
  '                            someone reviews or comments, or it is merged or closed. --for is a span',
  `                            such as 30m, 2h or 3d (default ${WATCH_DEFAULT_MS / 3_600_000}h, at most ${WATCH_LONGEST_MS / 86_400_000}d)`,
  '  pr unwatch <number|URL>   Stop watching it',
  '  pr watching               The pull requests this bot watches now',
]

const refuse = (message: string): CliReply => ({ ok: false, message: `oyakata: ${message}` })

/** Reads `oyakata pr <args>`. */
export function parsePullRequestCommand(action: string | undefined, rest: readonly string[]): PullRequestWatchRequest | PullRequestListRequest | PullRequestLinkRequest | CliReply {
  if (action === 'list') return rest.length > 1 || (rest.length === 1 && rest[0] !== '--json') ? refuse('pr list takes only --json') : { kind: 'pr-list', json: rest.length === 1 }
  if (action === 'link' || action === 'unlink') {
    const url = rest.length === 1 ? pullRequestAddress(rest[0]) : null
    return url ? { kind: 'pr-link', action, url } : refuse(`give the address of one pull request on github.com, as in: oyakata pr ${action} https://github.com/owner/name/pull/12`)
  }
  if (action === 'watching') return rest.length ? refuse('pr watching takes no words') : { kind: 'pr-watch', action: 'list' }
  if (action !== 'watch' && action !== 'unwatch') return refuse('use pr list, link, unlink, watch, unwatch or watching')
  const words: string[] = []
  let span: string | undefined
  let on: string | undefined
  for (let i = 0; i < rest.length; i++) {
    const word = rest[i]!
    if (!word.startsWith('--')) {
      words.push(word)
      continue
    }
    const eq = word.indexOf('=')
    const flag = eq >= 0 ? word.slice(2, eq) : word.slice(2)
    if (action === 'unwatch' || (flag !== 'for' && flag !== 'on')) return refuse(`unknown option "--${flag}" for pr ${action}; see oyakata help`)
    const value = eq >= 0 ? word.slice(eq + 1) : rest[++i]
    if (value === undefined) return refuse(`--${flag} needs a value`)
    if (flag === 'for') {
      if (span !== undefined) return refuse('give --for once')
      span = value
    } else {
      if (on !== undefined) return refuse('give --on once')
      on = value
    }
  }
  if (words.length !== 1) return refuse(`give the pull request once, as a number or its address, as in: oyakata pr ${action} 123`)
  const asked = pullRequestAsked(words[0])
  if (!asked) return refuse(`"${words[0]}" is not a pull request's number or address`)
  if (action === 'unwatch') return { kind: 'pr-watch', action, number: asked.number, ...(asked.repo ? { repo: asked.repo } : {}) }
  let forMs: number | undefined
  if (span !== undefined) {
    const m = /^(\d{1,4})\s*([mhd])$/i.exec(span.trim())
    if (!m) return refuse('--for is a span such as 30m, 2h or 3d')
    forMs = Number(m[1]) * { m: 60_000, h: 3_600_000, d: 86_400_000 }[m[2]!.toLowerCase() as 'm' | 'h' | 'd']
    if (forMs > WATCH_LONGEST_MS) return refuse(`--for is at most ${WATCH_LONGEST_MS / 86_400_000}d`)
  }
  let signals: PullRequestSignal[] | undefined
  if (on !== undefined) {
    const named = on.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean)
    const bad = named.find((s) => !(PULL_REQUEST_SIGNALS as readonly string[]).includes(s))
    if (bad || !named.length) return refuse(`--on is some of ${PULL_REQUEST_SIGNALS.join(', ')}, separated by commas`)
    signals = [...new Set(named)] as PullRequestSignal[]
  }
  return { kind: 'pr-watch', action, number: asked.number, ...(asked.repo ? { repo: asked.repo } : {}), ...(forMs !== undefined ? { forMs } : {}), ...(signals ? { signals } : {}) }
}
