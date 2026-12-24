// Making the pull request of a session's branch from the phone, the way the computer's own is made
// (see changePublish.ts and pullRequests.ts). What the person was shown is kept here by its stamp,
// and made only while the folder, its origin, the account and the default branch are still that.

import { pullRequestAsked, type MobileNewPullAnswer, type MobileNewPullAsk, type MobileNewPullDone, type MobileNewPullMoved, type MobileNewPullWords, type MobileOpenPull } from '@oyakata/core'
import type { PullRequestDraft } from '../shared/api'
import { hash, positionOf, previewChangesPullRequest, publishChangesPullRequest, snapshot } from './changePublish'
import { draftChangesText } from './changesDraft'
import { trustedRepo } from './phonePush'
import { knownWithoutPullRequest, notePullRequest, openPullRequest } from './pullRequests'

/** What phones were shown, the latest last. */
const shown = new Map<string, { folder: string; revision: string; draft: PullRequestDraft }>()
const SHOWN_KEPT = 50

/** Whether a pull request can be made of the branch as it is: all committed and on origin, not the default one, and GitHub said that it has none. */
export async function phoneCanMakePull(folder: string | undefined, worktree: { root: string } | undefined, branch: string | undefined): Promise<boolean> {
  if (!worktree || !branch || !knownWithoutPullRequest(worktree.root, branch)) return false
  const repo = await trustedRepo(folder)
  const state = repo && (await snapshot(repo))
  if (!state?.origin?.github || !state.head.oid || state.occupied || state.head.branch !== branch) return false
  const where = await positionOf(repo!, state.head)
  return !!where && !where.dirty && !where.ahead && !where.behind && !where.isDefault
}

const openPull = (found: { title?: unknown; html_url?: unknown }): MobileOpenPull | null => {
  const url = typeof found.html_url === 'string' ? found.html_url : ''
  const number = pullRequestAsked(url)?.number
  return number ? { number, url, title: typeof found.title === 'string' ? found.title.slice(0, 300) : '' } : null
}

/** What would be made, read anew; `open`: the branch has one already. */
export async function phoneNewPull(folder: string | undefined, worktree: { root: string } | undefined, words: boolean): Promise<MobileNewPullAnswer> {
  const repo = worktree && (await trustedRepo(folder))
  const state = repo && (await snapshot(repo))
  if (!repo || !state?.origin?.github) return { error: 'Origin must point to a repository on GitHub.' }
  const prepared = await previewChangesPullRequest(folder, state.revision)
  if (!prepared.ok) return { error: prepared.error }
  const { draft } = prepared
  const found = await openPullRequest(repo.top, draft.repository, draft.branch, draft.base)
  if (found === undefined) return { error: 'The GitHub request failed.' }
  const stamp = hash('phone-new-pull', state.revision, draft.repository, draft.base, draft.login).slice(0, 20)
  shown.delete(stamp)
  shown.set(stamp, { folder: folder!, revision: state.revision, draft })
  if (shown.size > SHOWN_KEPT) shown.delete(shown.keys().next().value!)
  const open = found && openPull(found)
  if (open) await notePullRequest(worktree.root, draft.branch, { ...open, state: found.draft === true ? 'draft' : 'open' })
  const { repository: to, branch, base, login, title } = draft
  return { pull: { to, branch, base, login, title, ...(words ? { words: true } : {}), stamp }, ...(open ? { open } : {}) }
}

/** What the folder is not any more of what was shown. */
async function movedSince(folder: string, was: { draft: PullRequestDraft }): Promise<MobileNewPullMoved | null> {
  const repo = await trustedRepo(folder)
  const state = repo && (await snapshot(repo))
  if (!state) return 'unread'
  if (state.origin?.github?.toLowerCase() !== was.draft.repository.toLowerCase()) return 'to'
  if (state.head.branch !== was.draft.branch) return 'branch'
  return state.head.oid === was.draft.head ? null : 'commits'
}

export async function makePhonePull(folder: string | undefined, worktree: { root: string } | undefined, { stamp, title, body, draft }: MobileNewPullAsk): Promise<MobileNewPullDone> {
  const was = shown.get(stamp)
  // Not known after the app started again: it is read once more.
  if (!worktree || !was || was.folder !== folder) return { ok: false, why: 'changed', moved: 'unread' }
  const moved = await movedSince(folder, was)
  if (moved) return { ok: false, why: 'changed', moved }
  const made = await publishChangesPullRequest(folder, was.revision, { ...was.draft, title, body, ...(draft ? { draft: true } : {}) })
  const pull = made.ok ? openPull({ title, html_url: made.url }) : null
  if (pull) {
    await notePullRequest(worktree.root, was.draft.branch, { ...pull, state: draft ? 'draft' : 'open' })
    return { ok: true, pull }
  }
  if (made.ok || made.why === 'unknown') return { ok: false, why: 'unknown' }
  const open = made.why === 'open' && made.open ? openPull(made.open) : null
  if (open) {
    await notePullRequest(worktree.root, was.draft.branch, { ...open, state: made.open!.draft === true ? 'draft' : 'open' })
    return { ok: false, why: 'open', open }
  }
  if (made.why === 'account' || made.why === 'base') return { ok: false, why: 'changed', moved: made.why }
  // It may have moved between the look above and the press.
  const since = await movedSince(folder, was)
  return since ? { ok: false, why: 'changed', moved: since } : { ok: false, why: 'refused', error: made.error }
}

/** The title and the description as the session's agent writes them. Nothing is posted. */
export async function phonePullWords(folder: string | undefined, sessionId: string, stamp: string): Promise<MobileNewPullWords> {
  const was = shown.get(stamp)
  if (!was || was.folder !== folder) return { ok: false, error: 'The branch or its changes changed. Review the current state and try again.' }
  const written = await draftChangesText(folder, was.revision, 'pr', sessionId, was.draft.base)
  if (!written.ok) return written
  return written.title ? { ok: true, title: written.title, body: written.body ?? '' } : { ok: false, error: 'A draft could not be written.' }
}
