import { useCallback, useEffect, useLayoutEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react'
import { activeWorkbench, createFirstRunState, createInitialState, findPane, parseState as parseStateOnly, savedState, setCustomAgents, StateFollower, validCustomAgents, withoutDrafts, type AppState } from '@oyakata/core'
import type { ConversationVisits } from '../conversationVisits'
import { refreshAllChanges, refreshChangesElsewhere } from '../changes'
import { restoreChatViews } from '../chatViewState'
import { HEAD_CHANGED_EVENT } from '../gitHead'
import { newSessionText } from '../newSessionKept'
import { STATE_SEND_MS } from '../appHelpers'
import { forgetTrustedOn } from '../terminalPool'

/**
 * Reads the state, the agents added in the settings known first: a session of one of them that
 * runs as a chat (over ACP) stays one only if its agent is known as it is read.
 */
function parseState(raw: unknown, options: { drafts: true }): AppState | null {
  setCustomAgents(validCustomAgents((raw as { settings?: { customAgents?: unknown } } | null)?.settings?.customAgents))
  return parseStateOnly(raw, options)
}

export function useStateSync(state: AppState | null, setState: Dispatch<SetStateAction<AppState | null>>, visits: ConversationVisits, setFocusedPaneId: Dispatch<SetStateAction<string | null>>) {
  // The state is the main process's, and each window shows it: loaded once, then each change
  // made here goes to it as a patch at once (a burst of changes once), and the changes other
  // windows make come from it (see core's StateFollower). A page loaded after one was folded (its
  // window closed to its icon a while) first takes back where each chat was being read.
  const follower = useRef<StateFollower<unknown> | null>(null)
  /** Another window changed the state while this page was still loading it. */
  const changedMeanwhile = useRef(false)
  /** The state changes are sent from: what the page shows, or is about to with another window's change. */
  const shown = useRef<AppState | null>(null)
  /** The trusted folders as the main process last had them from here (undefined for none). */
  const trustSent = useRef<string | undefined | null>(null)
  // The workbenches other windows show: choosing one brings that window to the front.
  const [elsewhere, setElsewhere] = useState<ReadonlySet<string>>(new Set())
  useEffect(() => {
    void window.oyakata.workbenchesElsewhere().then((ids) => setElsewhere(new Set(ids)))
    return window.oyakata.onWorkbenchesElsewhere((ids) => setElsewhere(new Set(ids)))
  }, [])
  useEffect(() => {
    const kept = window.oyakata.foldedView().catch(() => null)
    const before = window.oyakata.newPagesFromBefore().catch((): string[] => [])
    // Whether nothing was ever saved (a state that could not be read is someone's who has used the app).
    const firstRun = window.oyakata.firstRun().then((first) => !!first, () => false)
    const loaded = Promise.all([window.oyakata.loadState(), kept, before, firstRun]).then(async ([raw, ...rest]) => {
      // Asked for again then, so the page starts from the state with that change in it.
      let latest = raw
      while (changedMeanwhile.current) {
        changedMeanwhile.current = false
        latest = await window.oyakata.loadState()
      }
      return [latest, ...rest] as const
    })
    void loaded.then(([raw, value, pages, first]) => {
      // A New session page left when the app was quit is shown again only with a task typed on it.
      // The follower has the state as it is, so the others are let go everywhere.
      const read = parseState(withoutDrafts(raw, (id) => pages.includes(id) && !newSessionText(id)?.trim()), { drafts: true })
      const view = value as { chats?: unknown; visits?: unknown; focusedPaneId?: unknown } | null
      if (view) {
        restoreChatViews(view.chats)
        visits.restore(view.visits)
        const paneId = view.focusedPaneId
        // Restore focus before recording what is shown, so the first pane does not make a new visit.
        if (read && typeof paneId === 'string' && findPane(activeWorkbench(read).layout, paneId)) setFocusedPaneId(paneId)
      }
      // A session host left running ends the terminals of sessions this state does not have; a
      // state that could not be read says nothing about them.
      if (read) window.oyakata.keepOnlySessions(read.sessions.map((s) => s.id))
      follower.current = new StateFollower<unknown>(read ? raw : null)
      // A first run starts with one pane (see spreadFirstWorkbench); anyone else, with the workbench they are used to.
      setState(read ?? (raw == null && first ? createFirstRunState() : createInitialState()))
    })
  }, [visits])
  useEffect(() => {
    const offApplied = window.oyakata.onStateApplied((n) => follower.current?.applied(n))
    const offPatched = window.oyakata.onStatePatched((patch, n) => {
      if (!follower.current) {
        changedMeanwhile.current = true
        return
      }
      const change = follower.current.heard(patch, n)
      // Worked out once, though React may ask again for the same state.
      let done: { from: AppState; to: AppState } | null = null
      setState((s) => {
        const f = follower.current
        if (!s || !f) return s
        if (done?.from === s) return done.to
        const to = parseState(f.workedOut(change, savedState(s)), { drafts: true }) ?? s
        done = { from: s, to }
        // The follower counts on this from now on. The page may send before React has drawn it.
        shown.current = to
        return to
      })
    })
    return () => {
      offApplied()
      offPatched()
    }
  }, [])
  useEffect(() => window.oyakata.onMachineReplaced(forgetTrustedOn), [])
  useEffect(() => window.oyakata.onFoldersElsewhere(() => {
    refreshChangesElsewhere()
    window.dispatchEvent(new Event(HEAD_CHANGED_EVENT))
  }), [])
  // What is shown and not sent yet, sent now: for a change the main process must know before what
  // comes next (a folder trusted, before the agent given it is started again).
  const sendStateNow = useCallback(() => {
    const state = shown.current
    if (!state) return
    const out = follower.current?.sending(savedState(state))
    if (out) window.oyakata.sendStatePatch(out.n, out.patch)
    // After the patch, so they are read with the trust just given.
    const trusted = JSON.stringify(state.settings?.trustedFolders)
    if (trustSent.current !== null && trustSent.current !== trusted) refreshAllChanges()
    trustSent.current = trusted
  }, [])
  // The main process answers for the folders of the sessions it knows, and for no other: one in a
  // new folder is sent at once. A layout effect comes before the effects of every part of the
  // page, so before the panel beside it asks what that folder has changed.
  const foldersSent = useRef<ReadonlySet<string>>(new Set())
  useLayoutEffect(() => {
    shown.current = state
    const folders = new Set(state?.sessions.map((s) => s.cwd))
    const isNew = [...folders].some((folder) => !foldersSent.current.has(folder))
    foldersSent.current = folders
    if (isNew) sendStateNow()
  }, [state, sendStateNow])
  useEffect(() => {
    if (!state) return
    const timer = setTimeout(sendStateNow, STATE_SEND_MS)
    return () => clearTimeout(timer)
  }, [state, sendStateNow])
  // The page goes (its window closed, or loaded again) before that: its last change is sent first.
  useEffect(() => {
    window.addEventListener('pagehide', sendStateNow)
    return () => window.removeEventListener('pagehide', sendStateNow)
  }, [sendStateNow])
  return { elsewhere, sendStateNow }
}
