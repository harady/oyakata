import { useEffect, useRef } from 'react'
import { failureKey, type PullRequest, type PullRequestCheck, type Session, type SessionStatus } from '@oyakata/core'
import { PULL_REQUEST_LOOK_MS } from './appHelpers'
import { lookAtPullRequest, type AutoFixMemory } from './autoFixStep'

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
  const memory = useRef(new Map<string, AutoFixMemory>())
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
      const idle = () => latest.current.statusOf(s.id) === 'waiting' && !latest.current.mayBeWorking(s.id)
      await lookAtPullRequest(mem, {
        pr,
        checks: now.checksOf(s),
        idle,
        fixChecksText: () => window.oyakata.fixChecksText(tree.root, pr.number),
        reviewComments: () => window.oyakata.listPullRequestReviewComments(tree.root, pr.number),
        reviewActor: () => window.oyakata.pullRequestReviewActor(tree.root, pr.number),
        send: (text) => latest.current.send(s, text),
      })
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
