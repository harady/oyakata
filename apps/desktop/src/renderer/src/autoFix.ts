import { useEffect, useRef } from 'react'
import { AUTO_FIX_LIMIT, commentsToAnswer, failureKey, reviewCommentsMessage, type PullRequest, type PullRequestCheck, type Session, type SessionStatus } from '@oyakata/core'
import { PULL_REQUEST_LOOK_MS } from './appHelpers'

/** What auto-fix remembers of one pull request while it is on: what was answered, and how many times. */
interface Memory {
  sent: number
  failures: Set<string>
  /** The review comments there already were (or were answered); null until first read. */
  seen: Set<number> | null
  actor?: string
}

export interface AutoFixInput {
  /** The sessions auto-fix is turned on for. */
  on: ReadonlySet<string>
  sessions: readonly Session[] | undefined
  pullRequestOf: (session: Session) => PullRequest | undefined
  checksOf: (session: Session) => readonly PullRequestCheck[] | undefined
  statusOf: (id: string) => SessionStatus | undefined
  mayBeWorking: (id: string) => boolean
  /** Sends a message to the session's agent, as a person sending it would. */
  send: (session: Session, text: string) => Promise<boolean>
}

/**
 * Auto-fix: while it is on for a session, its pull request's failing checks and new review comments
 * are put to its agent, as a message sent for the person. Only while the agent waits (never
 * over its work), each failure once, at most AUTO_FIX_LIMIT messages for a pull request. The
 * message box is left alone: it goes by sending, not by drafting. Turned off from the same menu.
 */
export function useAutoFix(input: AutoFixInput): void {
  const latest = useRef(input)
  latest.current = input
  const memory = useRef(new Map<string, Memory>())
  const busy = useRef(false)
  const { on, sessions, pullRequestOf, checksOf } = input
  // Looked at again when what is to be answered changes, and every so often for the comments.
  const watched = sessions?.filter((s) => on.has(s.id)) ?? []
  const key = watched.map((s) => `${s.id}\t${pullRequestOf(s)?.number ?? ''}\t${failureKey(checksOf(s))}`).join('\n')
  useEffect(() => {
    if (!key) return
    const tick = async () => {
      if (busy.current || document.hidden) return
      busy.current = true
      try {
        for (const s of (latest.current.sessions ?? []).filter((s) => latest.current.on.has(s.id))) await answer(s)
      } finally {
        busy.current = false
      }
    }
    const answer = async (s: Session) => {
      const now = latest.current
      const pr = now.pullRequestOf(s)
      const tree = s.worktree
      if (s.archived || s.draft || !tree || !pr || (pr.state !== 'open' && pr.state !== 'draft')) return
      const id = `${s.id}\n${pr.number}`
      const mem = memory.current.get(id) ?? { sent: 0, failures: new Set<string>(), seen: null }
      memory.current.set(id, mem)
      if (mem.sent >= AUTO_FIX_LIMIT) return
      // The agent answers when it waits: one working, asking something or not started is left alone.
      const idle = () => latest.current.statusOf(s.id) === 'waiting' && !latest.current.mayBeWorking(s.id)
      const failed = failureKey(now.checksOf(s))
      if (failed && !mem.failures.has(failed) && idle()) {
        const made = await window.oyakata.fixChecksText(tree.root, pr.number).catch(() => null)
        if (made?.ok && idle() && await latest.current.send(s, made.text).catch(() => false)) {
          mem.failures.add(failed)
          mem.sent++
          return
        }
      }
      const read = await window.oyakata.listPullRequestReviewComments(tree.root, pr.number).catch(() => null)
      if (!read?.ok) return
      if (!mem.seen) {
        mem.seen = new Set(read.comments.map((c) => c.id))
        return
      }
      if (mem.actor === undefined) {
        const who = await window.oyakata.pullRequestReviewActor(tree.root, pr.number).catch(() => null)
        if (!who?.ok) return
        mem.actor = who.login
      }
      const fresh = commentsToAnswer(read.comments, mem.seen, mem.actor)
      if (fresh.length && idle() && await latest.current.send(s, reviewCommentsMessage(pr, fresh)).catch(() => false)) mem.sent++
      else if (fresh.length) return
      for (const c of read.comments) mem.seen.add(c.id)
    }
    void tick()
    const timer = setInterval(() => void tick(), PULL_REQUEST_LOOK_MS)
    return () => clearInterval(timer)
  }, [key])
  // What was remembered of a session auto-fix was turned off for goes: turned on again, it starts anew.
  useEffect(() => {
    for (const id of [...memory.current.keys()]) if (!on.has(id.slice(0, id.indexOf('\n')))) memory.current.delete(id)
  }, [on])
}
