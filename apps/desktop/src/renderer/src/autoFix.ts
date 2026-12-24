import { useEffect, useRef } from 'react'
import type { PullRequest, Session } from '@oyakata/core'
import type { RepositoryToAgree } from '../../shared/api'
import { t } from './i18n'

export interface AutoFixInput {
  /** The sessions auto-fix is turned on for. */
  on: ReadonlySet<string>
  setOn: (next: ReadonlySet<string>) => void
  sessions: readonly Session[] | undefined
  pullRequestOf: (session: Session) => PullRequest | undefined
}

/** Asks whether what GitHub says of a repository may go to the agent on another machine that says it has it. */
export function agreesToRepository({ repository, machine, path, before }: RepositoryToAgree): boolean {
  return confirm([
    t('Send what GitHub says of {repository} to {machine}?', { repository, machine }),
    '',
    t('{machine} says that this folder is of that repository: {path}', { machine, path }),
    ...(before ? [t('Until now it was {repository}.', { repository: before })] : []),
    t('The branches, checks, logs and comments of its pull requests are then given to that machine, also when the repository is private.'),
  ].join('\n'))
}

/** Puts the questions of Auto-fix to the person, in a window they can see. */
export function useAutoFixQuestions(): void {
  useEffect(() => {
    let asking = false
    const ask = async () => {
      if (asking || document.hidden) return
      asking = true
      try {
        for (;;) {
          const question = await window.oyakata.takeAutoFixQuestion()
          if (!question) return
          await window.oyakata.answerAutoFixQuestion(question.sessionId, agreesToRepository(question.agree))
        }
      } catch {
        // The app is going.
      } finally {
        asking = false
      }
    }
    const look = () => void ask()
    look()
    document.addEventListener('visibilitychange', look)
    const stop = window.oyakata.onAutoFixQuestion(look)
    return () => {
      document.removeEventListener('visibilitychange', look)
      stop()
    }
  }, [])
}

/**
 * Auto-fix: while it is on for a session, its pull request's failing checks, conflicts and new review comments
 * are put to its agent by the app itself (see pullRequestWatches.ts): only while the agent waits, each
 * failure once, at most AUTO_FIX_LIMIT messages for a pull request, with or without a window open, and
 * across a restart. This only tells the app which pull request a session's is, and shows what the app
 * keeps: the sessions it is on for are read from it at the start, and again when it ends one (the pull
 * request was merged or closed, the session went). Turned off from the same menu.
 */
export function useAutoFix(input: AutoFixInput): void {
  const { on, setOn, sessions, pullRequestOf } = input
  const latest = useRef(input)
  latest.current = input
  const was = useRef<ReadonlySet<string>>(on)
  // The pull request the app was told of for each session.
  const told = useRef(new Map<string, string>())
  useEffect(() => {
    const read = () => void window.oyakata.autoFixSessions().then((ids) => {
      // One turned on and not told yet (it has no pull request yet) stays; the rest is as the app keeps it.
      const next = new Set([...latest.current.on].filter((id) => !told.current.has(id) && !ids.includes(id)))
      for (const id of ids) {
        next.add(id)
        // Kept by the app, though maybe turned on in another window: off there is then off here too.
        if (!told.current.has(id)) told.current.set(id, '')
      }
      for (const id of [...told.current.keys()]) if (!next.has(id)) told.current.delete(id)
      was.current = next
      latest.current.setOn(next)
    }, () => {})
    read()
    return window.oyakata.onAutoFixChanged(read)
  }, [])
  // The pull request of each session it is on for is told to the app; one turned off is told so.
  const key = (sessions ?? []).filter((s) => on.has(s.id)).map((s) => `${s.id}\t${s.worktree?.root ?? ''}\t${pullRequestOf(s)?.number ?? ''}\t${pullRequestOf(s)?.state ?? ''}`).join('\n')
  useEffect(() => {
    for (const id of was.current) if (!on.has(id)) {
      told.current.delete(id)
      void window.oyakata.autoFixOff(id).catch(() => {})
    }
    was.current = on
    for (const s of sessions ?? []) {
      const pr = pullRequestOf(s)
      const tree = s.worktree
      if (!on.has(s.id) || s.archived || s.draft || !tree || !pr || (pr.state !== 'open' && pr.state !== 'draft')) continue
      const what = `${tree.root}\n${pr.number}`
      if (told.current.get(s.id) === what) continue
      told.current.set(s.id, what)
      void window.oyakata.autoFixOn(s.id, tree.root, pr.number).catch(() => told.current.delete(s.id))
    }
  }, [on, key])
}
