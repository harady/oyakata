import type { RefObject } from 'react'
import { githubWorkItem, type SessionWorktree, type SessionView, launchToStartAfterReading, startDraft, trustFolder, updateDraft, rememberAccount, rememberStart, rememberWorktree, pullRequestAsked, type AppState, type Session } from '@oyakata/core'
import type { CreateWorktreeResult } from '../../../shared/api'
import { agreesToRepository } from '../autoFix'
import * as terminals from '../terminalPool'
import type { WorktreeChoiceValue, DraftWorktreeAttempt, JustTrusted } from '../newSession'
import { t } from '../i18n'
import { worktreeProblem } from '../ownWords'
import { makeWorktree, worktreeMade } from './newWorktree'
import { setUpWorktree } from './setUpWorktree'
import { newSessionItem, newSessionLink, newSessionPullRequest } from '../newSessionKept'
import { noteEmptySubmodules, noteOlderBase, noteUnlinkedItem } from '../worktreeSetupBar'

/**
 * Starting a session with Enter removes the page's box, and with it the keyboard: it is nowhere
 * until the chat's own box is drawn. It goes there, unless it was put somewhere else meanwhile.
 */
function keyboardToChatWhenShown(sessionId: string, tries = 0): void {
  const box = document.querySelector<HTMLTextAreaElement>(`.chat[data-session-id="${CSS.escape(sessionId)}"] .composer-box textarea`)
  const now = document.activeElement
  // Still on the page being left, or nowhere: it is the keyboard's to take. Anywhere else, it was put there.
  if (now && now !== document.body && !now.closest('.new-page')) return
  if (box && !box.disabled) box.focus()
  else if (tries < 40) setTimeout(() => keyboardToChatWhenShown(sessionId, tries + 1), 50)
}

export function createDraftStart(ctx: { stateRef: RefObject<AppState | null>; update: (fn: (s: AppState) => AppState) => void; worktreeAttempts: ReadonlyMap<string, DraftWorktreeAttempt>; keepWorktreeAttempt: (id: string, attempt?: DraftWorktreeAttempt) => void }) {
  const { stateRef, update, worktreeAttempts, keepWorktreeAttempt } = ctx
  return async (session: Session, message: string, view: SessionView, attachments: DraftWorktreeAttempt['attachments'], useWorktree: boolean, choice?: WorktreeChoiceValue, trusted?: JustTrusted): Promise<string | null> => {
    if (!session.cwd) return null
    if (view === 'terminal' && !trusted?.root) {
      const root = await window.oyakata.terminalTrust(session.vendor, session.cwd, useWorktree)
      if (root) {
        keepWorktreeAttempt(session.id, { message, view, attachments, choice, creating: false, trust: { root, folder: session.cwd, terminal: session.vendor } })
        return null
      }
    }
    // Kept, with what waits for the same folder started.
    if (trusted?.root && !useWorktree) terminals.trustFolderHere(trusted.root)
    // In a worktree of its own: made first, and the session runs there. A failure is said on the page.
    let worktree: (SessionWorktree & { cwd: string }) | undefined
    if (useWorktree) {
      const typedLink = choice?.githubLink?.trim()
      const pullRequest = choice?.mode === 'pullRequest' ? pullRequestAsked(choice.pullRequest) : null
      const pullRequestUrl = pullRequest?.repo ? `https://github.com/${pullRequest.repo}/pull/${pullRequest.number}` : undefined
      const link = githubWorkItem(typedLink || pullRequestUrl)
      if (typedLink && !link) return t('Enter a GitHub issue or PR URL.')
      // On a branch that is there (worked on as it is), or on a new one.
      if (choice?.mode === 'branch' && !choice.branch) return t('Choose the branch to work on.')
      if (choice?.mode === 'pullRequest' && !pullRequest) return t('Enter a pull request number (#42) or URL.')
      const chosen = choice?.mode === 'branch'
        ? { branch: choice.branch }
        : choice?.mode === 'pullRequest'
          ? { pullRequest: choice.pullRequest }
          : { name: choice?.name, from: choice?.from, commit: choice?.commit }
      if (worktreeAttempts.get(session.id)?.creating) return null
      const attempt = { message, view, attachments, choice, creating: true }
      keepWorktreeAttempt(session.id, attempt)
      const { root: trustedRoot, pullRequest: trustedPullRequest } = trusted ?? {}
      if (trustedRoot) update((s) => trustFolder(s, trustedRoot))
      const make = (agreed?: string) => makeWorktree(stateRef.current?.settings, session.cwd, { vendor: session.vendor, view }, { ...chosen, ...(agreed ? { agreed } : {}), ...(trustedRoot ? { trusted: trustedRoot } : {}), ...(trustedPullRequest ? { trustedPullRequest: { url: trustedPullRequest.url, head: trustedPullRequest.head } } : {}) })
        .catch((): CreateWorktreeResult => ({ ok: false, error: 'Could not create the worktree.' }))
      let made = await make()
      if (!made.ok && made.agree) {
        if (!agreesToRepository(made.agree)) {
          keepWorktreeAttempt(session.id, { ...attempt, creating: false })
          return null
        }
        made = await make(made.agree.repository)
      }
      // Closing the draft cancels the launch, even if Git has already begun making the checkout.
      if (!stateRef.current?.sessions.some((s) => s.id === session.id && s.draft)) {
        if (made.ok) for (const tree of [made, ...(made.others ?? [])]) void window.oyakata.removeWorktree(tree.root, tree.path, tree.branch, { dropBranch: true })
        return null
      }
      // Nothing was made: the page asks first whether the repository is trusted.
      if (!made.ok && made.trust) {
        keepWorktreeAttempt(session.id, { ...attempt, creating: false, trust: { root: made.trust, folder: session.cwd } })
        return null
      }
      // Nor for a pull request from a fork, whoever trusts the repository: its own question.
      if (!made.ok && made.trustPullRequest) {
        keepWorktreeAttempt(session.id, { ...attempt, creating: false, trustPullRequest: { ...made.trustPullRequest, folder: session.cwd, ...(trustedRoot ? { root: trustedRoot } : {}) } })
        return null
      }
      if (!made.ok) {
        const error = worktreeProblem(made.error, t)
        keepWorktreeAttempt(session.id, { ...attempt, creating: false, error })
        return error
      }
      keepWorktreeAttempt(session.id)
      if (made.olderBase) noteOlderBase(session.id, made.olderBase)
      noteEmptySubmodules(session.id, made.emptySubmodules)
      worktree = { cwd: made.cwd, ...worktreeMade(made) }
      if (link) worktree.githubLink = link.url
      // From a fork it is on a local branch of its number, by which GitHub knows no pull request: tied by its number.
      if (pullRequest && made.branch === `pr-${pullRequest.number}`) worktree.pullRequest = pullRequest.number
    } else {
      keepWorktreeAttempt(session.id)
      // A folder in a worktree there already: the session keeps which repository and branch it is
      // (it never deletes that worktree).
      const found = await window.oyakata.worktreeOf(session.cwd).catch(() => null)
      if (found) worktree = { ...found, cwd: session.cwd }
    }
    // With running without asking forbidden, an agent that starts in that mode by itself is told one.

    const pinned = await launchToStartAfterReading(
      session.vendor,
      () => window.oyakata.defaultPermission(session.vendor, worktree?.cwd ?? session.cwd, session.account?.folder),
      () => ({ settings: stateRef.current?.settings, launch: stateRef.current?.sessions.find((s) => s.id === session.id)?.launch }),
    )
    if (pinned !== stateRef.current?.sessions.find((s) => s.id === session.id)?.launch) update((s) => updateDraft(s, session.id, { launch: pinned }))
    const chosenPermission = stateRef.current?.sessions.find((s) => s.id === session.id)?.launch?.permission
    // Linked before it starts, so its first work already counts for the item. When it could not be linked it starts all the same, and its pane says so.
    const item = newSessionItem(session.id)
    if (item !== undefined) {
      const linked = await window.oyakata.linkItemSession(item, session.id).catch(() => ({ ok: false as const, error: 'It could not be saved.' }))
      if (!linked.ok) {
        console.warn(`Oyakata could not link the new session to item ${item}:`, linked.error)
        noteUnlinkedItem(session.id, item)
      }
    }
    // For a pull request the page chose the worktree, not the person: the next session is offered what the folder had.
    const keptWorktree = (s: AppState) => (newSessionPullRequest(session.id) ? s : rememberWorktree(s, session.cwd, useWorktree))
    // A link's page asks more than the person chose to be asked: that is not what their next one is to do.
    const keptStart = (s: AppState) => (newSessionLink(session.id) ? s : rememberStart(s, session.vendor, session.cwd, { ...pinned, permission: chosenPermission }))
    // What was picked here is what the next new session offers: the model, effort and permission mode for the agent (a folder's own remembered mode comes first), and its account and the worktree for the folder.
    update((s) => rememberAccount(keptWorktree(keptStart(startDraft(s, session.id, { message, view, worktree }))), session.vendor, session.account, session.cwd))
    if (session.launch?.model) window.oyakata.rememberModel(session.vendor, session.launch.model)
    // Before the pane draws the session, so one that waits for it does not start first.
    if (useWorktree && worktree) setUpWorktree(stateRef, update, session.id, worktree, session.cwd)
    // The first message, with its attached files, goes in once the agent has started and gone quiet.
    if (message.trim() || attachments.length) terminals.sendWhenReady(session.id, message, undefined, { vendor: session.vendor, attachments, source: 'composer' })
    else setTimeout(() => terminals.focusSession(session.id), 0)
    if (view === 'chat') keyboardToChatWhenShown(session.id)
    return null
  }
}
