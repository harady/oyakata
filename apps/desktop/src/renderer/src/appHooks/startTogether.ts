// The same first message to several agents at once, chosen on the New session page: a chat for each,
// in a worktree of its own, side by side in a workbench made for them.
//
// Each is started just as a page starts one (see draftStart.ts), one after the other: the next
// worktree is made, and its setup command run, once those of the one before are done, so the computer
// is not asked for all of it at once. One that cannot start keeps its page in its place, with the
// reason, the message and Retry, and the others go on.

import type { RefObject } from 'react'
import { activeWorkbench, cleanLaunchOptions, githubWorkItem, newId, newSessionDefaults, offeredAccount, panesOf, titleFromMessage, withoutForbiddenPermission, type AppState, type Session, type VendorId } from '@oyakata/core'
import type { DraftWorktreeAttempt, JustTrusted, WorktreeChoiceValue } from '../newSession'
import { keepNewSession, keptNewSession, newSessionItem, saveNewSessionItem, saveNewSessionText } from '../newSessionKept'
import { isHeld } from '../terminalState'
import { setupRunOf } from '../worktreeSetupBar'
import { t } from '../i18n'
import { createDraftStart } from './draftStart'
import { choiceOfNth, showTogether, TOGETHER_MAX, togetherLayout } from '../togetherLayout'

/** The next one starts though a setup command still runs after this long: it may be one that never ends. */
const SETUP_WAIT_MS = 10 * 60_000

/** A page for one of the other agents, with the options and the account it would open with. */
function pageLike(state: AppState, first: Session, vendor: VendorId): Session {
  const launch = withoutForbiddenPermission(state.settings, cleanLaunchOptions(newSessionDefaults(state.settings, vendor, first.cwd)))
  const account = offeredAccount(state, vendor, first.cwd)
  return { id: newId('s'), vendor, cwd: first.cwd, title: first.title, createdAt: Date.now(), draft: true, useWorktree: true, ...(launch ? { launch } : {}), ...(account ? { account } : {}) }
}

const later = (ms: number) => new Promise<void>((done) => setTimeout(done, ms))

export function createStartTogether(ctx: {
  stateRef: RefObject<AppState | null>
  update: (fn: (s: AppState) => AppState) => void
  worktreeAttempts: ReadonlyMap<string, DraftWorktreeAttempt>
  keepWorktreeAttempt: (id: string, attempt?: DraftWorktreeAttempt) => void
  /** The pane the keyboard's commands go to. */
  focusPane: (paneId: string) => void
}) {
  const { stateRef, update, keepWorktreeAttempt, focusPane } = ctx
  const session = (id: string) => stateRef.current?.sessions.find((s) => s.id === id)
  /** Until the setup of this one's worktree has ended, failed or been declined, or it is gone. */
  const setUp = async (id: string): Promise<void> => {
    let end = Date.now() + SETUP_WAIT_MS
    while (session(id)) {
      const run = setupRunOf(id)
      // The question waits for the person, however long they take: its time is not counted.
      if (run?.state === 'asking') end = Date.now() + SETUP_WAIT_MS
      if (run ? run.state === 'failed' || run.state === 'closed' : !isHeld(id)) return
      if (Date.now() > end) return
      await later(200)
    }
  }
  return async (first: Session, others: readonly VendorId[], message: string, attachments: DraftWorktreeAttempt['attachments'], choice?: WorktreeChoiceValue, trusted?: JustTrusted): Promise<string | null> => {
    if (ctx.worktreeAttempts.get(first.id)?.creating) return null
    let kept: DraftWorktreeAttempt | undefined
    const start = createDraftStart({ ...ctx, keepWorktreeAttempt: (id, attempt) => {
      kept = attempt
      keepWorktreeAttempt(id, attempt)
    } })
    const firstError = await start(first, message, 'chat', attachments, true, choice, trusted)
    // Closed meanwhile; or its page asks something first, and the others wait for the answer, so it is
    // asked once for all of them; or what was typed for the worktree is to be put right first.
    const link = choice?.githubLink?.trim()
    if (!session(first.id) || (kept && !firstError) || (link && !githubWorkItem(link))) return firstError
    const state = stateRef.current!
    const pages = others.slice(0, TOGETHER_MAX - 1).map((vendor) => pageLike(state, first, vendor))
    const item = newSessionItem(first.id)
    if (firstError) saveNewSessionText(first.id, message)
    // From here each is on its own: Retry on the first one's page starts that one alone.
    const page = keptNewSession(first.id)
    if (page) keepNewSession(first.id, { ...page, also: undefined })
    pages.forEach((page, i) => {
      saveNewSessionText(page.id, message)
      if (item !== undefined) saveNewSessionItem(page.id, item)
      keepWorktreeAttempt(page.id, { message, view: 'chat', attachments, choice: choiceOfNth(choice, i + 1), creating: false, waits: true })
    })
    const layout = togetherLayout([first.id, ...pages.map((p) => p.id)])
    const workbench = { id: newId('wb'), name: titleFromMessage(message, 40) || t('Workbench {n}', { n: state.workbenches.length + 1 }), layout }
    // The shell of the first one's setup command may be there by now, beside its page.
    update((s) => showTogether(s, first.id, pages, workbench, setupRunOf(first.id)?.shellId))
    for (let tries = 0; tries < 50 && activeWorkbench(stateRef.current!).id !== workbench.id; tries++) await later(20)
    focusPane(panesOf(layout)[0]!.id)
    let before = first.id
    for (const [i, page] of pages.entries()) {
      await setUp(before)
      // Its page was closed while it waited.
      if (!session(page.id)?.draft) {
        keepWorktreeAttempt(page.id)
        continue
      }
      // Why it could not is said on its own page; the others go on.
      await start(page, message, 'chat', attachments, true, choiceOfNth(choice, i + 1), trusted).catch((err: unknown) => {
        console.warn('Oyakata could not start one of several sessions:', err)
        keepWorktreeAttempt(page.id, { message, view: 'chat', attachments, choice: choiceOfNth(choice, i + 1), creating: false, error: t('Could not create the worktree.') })
      })
      before = page.id
    }
    return firstError
  }
}
