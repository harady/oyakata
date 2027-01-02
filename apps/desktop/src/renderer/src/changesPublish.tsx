import { useEffect, useId, useRef, useState } from 'react'
import { commandKey, isHere, type BranchChanges, type PullRequest } from '@oyakata/core'
import { PullRequestFields } from './pullRequestFields'
import { joinDistinct, keepPublishDraft, letPublishDraftGo, openPublishDraft } from './publishDrafts'
import type { ChangesPublishState, CommitEmail, PublishResult, PullRequestDraft, RepositoryDraft } from '../../shared/api'
import { readingChanges } from './changesPace'
import { trusting } from './folderTrustAsk'
import { FollowedWrite, useFollowedWrite } from './followedWrite'
import { inOneLine, sentences, t } from './i18n'
import { keepRecent } from './keptRecent'
import { PullRequestActivityDialog } from './checks'
import { nextStep, type NextStep } from './publishNext'
import { MERGE_PULL_REQUEST_EVENT, OPEN_BRANCHES_EVENT, PULL_REQUEST_MADE_EVENT, type MergePullRequestAsk } from './gitHead'

type PublishAction = 'commit' | 'push' | 'pr' | 'repository'

const TEXT = {
  commit: { open: 'Commit…', title: 'Commit staged changes', submit: 'Commit', done: 'Commit created.' },
  push: { open: 'Push…', title: 'Push branch to origin', submit: 'Push to origin', done: 'Branch pushed to origin.' },
  repository: { open: 'Publish to GitHub…', title: 'Publish to GitHub', submit: 'Create and push', done: 'Repository published to GitHub.' },
  pr: { open: 'Create pull request…', title: 'Create pull request', submit: 'Create pull request', done: 'Pull request created.' },
} as const

const NEXT_LABEL: Record<NextStep, string> = { commit: 'Commit', pull: 'Pull', push: 'Push', pr: 'Create pull request' }
const STAGE_ALL = 'Stage all and commit'
const ASK_AGENT = 'Ask the agent to fix this'
const PULLED = 'Pulled the new commits from origin.'

export function mergeNotice(base: string, conflicts: number) {
  return conflicts
    ? t(conflicts === 1 ? 'Merging {base} caused a conflict in one file.' : 'Merging {base} caused conflicts in {count} files.', { base, count: conflicts })
    : t('Merged {base} locally. Nothing has been pushed yet.', { base })
}

const mergeOrigin = (folder: string, revision: string, working: (now: boolean) => void) => trusting(() => window.oyakata.mergeChangesBranch(folder, revision), working)
  .catch(() => ({ ok: false as const, error: 'Git could not merge the incoming commits. Check Changes before trying again.' }))

/** Asks the agent to take in what origin has and this checkout does not. The push stays the person's. */
const integrateText = (branch: string): string => [
  `Origin has commits on the branch ${branch} that are not in this checkout. Fetch origin and integrate its commits into this branch, the way this repository does it (a merge if nothing says otherwise). Resolve any conflicts so that both sides' changes are kept.`,
  'Do not push, and never force a push: I will push myself. Leave my uncommitted changes as they are; if they are in the way, stop and tell me.',
  "If origin's commits are only earlier versions of commits that were rewritten here, change nothing and tell me.",
].join('\n')

/** Folders last seen with no way to make a pull request: the button is not shown while one is read again, only to go. */
const notOnGitHub = new Set<string>()

/** What was last told of the folders shown lately, for the buttons to be in place while it is read again. */
const lastStates = new Map<string, ChangesPublishState | null>()
const lastPulls = new Map<string, { folder: string; branch: string; found?: PullRequest }>()
const FOLDERS_KEPT = 12

/**
 * Where the checkout stands, read again when `refresh` (the folder's changes) or an action here changes it.
 * GitHub is not asked again for each file written, but when `turn` changes (an agent's turn started or ended).
 */
function usePublishState(folder: string, refresh: BranchChanges, turn: unknown, again: number) {
  // A fetch or a push made elsewhere (a terminal) shows when the window is looked at again.
  const [looked, setLooked] = useState(0)
  useEffect(() => {
    const back = () => { if (!document.hidden) setLooked((n) => n + 1) }
    window.addEventListener('focus', back)
    document.addEventListener('visibilitychange', back)
    return () => {
      window.removeEventListener('focus', back)
      document.removeEventListener('visibilitychange', back)
    }
  }, [])
  const [state, setState] = useState<{ folder: string; state: ChangesPublishState | null; old?: true } | undefined>(
    () => lastStates.has(folder) ? { folder, state: lastStates.get(folder)!, old: true } : undefined)
  // What was told before is shown until GitHub answers; it is not opened from.
  const [pullRequest, setPullRequest] = useState<{ folder: string; branch: string; found?: PullRequest; old?: true } | null>(() => {
    const last = lastPulls.get(folder)
    return last ? { ...last, old: true } : null
  })
  useEffect(() => {
    let live = true
    readingChanges(folder, window.oyakata.changesPublishState(folder)).then(
      (current) => {
        if (current?.notOnGitHub) notOnGitHub.add(folder)
        else notOnGitHub.delete(folder)
        // An answer overtaken by a later one is not the one to keep.
        if (!live) return
        if (current) keepRecent(lastStates, folder, current, FOLDERS_KEPT)
        setState({ folder, state: current })
      },
      () => { if (live) setState({ folder, state: null }) })
    return () => { live = false }
  }, [folder, refresh, again, looked])
  const current = state?.folder === folder ? state.state : null
  const branch = current?.branch
  const may = !!current?.github && !current.isDefault
  const asks = may && !current.dirty && current.ahead === 0 && current.behind === 0
  const known = pullRequest?.folder === folder && pullRequest.branch === branch
  useEffect(() => {
    // Asked with work still to commit or push too: the branch may have one already.
    if (!may || !branch) return
    let live = true
    // Only an answer from GitHub counts: when it cannot be asked, no pull request is offered.
    const unanswered = () => { if (live) setPullRequest((was) => was?.old ? null : was) }
    window.oyakata.pullRequests([folder]).then((found) => {
      if (!found[folder]) return unanswered()
      if (!live) return
      const answer = { folder, branch, found: found[folder]?.[branch] }
      keepRecent(lastPulls, folder, answer, FOLDERS_KEPT)
      setPullRequest(answer)
    }, unanswered)
    return () => { live = false }
  }, [folder, asks, may, branch, turn, again, looked])
  return { state: current, old: state?.folder === folder && state.old === true, unanswered: state?.folder !== folder, pullRequest: known ? (pullRequest.found ? 'exists' as const : 'none' as const) : 'unknown' as const, found: known ? pullRequest.found : undefined, foundOld: known && !!pullRequest.old }
}

export function ChangesPublish({ folder, disabled, inOperation, onChanged, draftSessionId, refresh, turn, onAskAgent }: {
  folder: string
  disabled: boolean
  /** Whether a merge or a rebase is under way: it is carried on with its own button, not with a commit. */
  inOperation: boolean
  onChanged: () => void
  draftSessionId?: string
  /** The folder's changes: the checkout's state is read again with them. */
  refresh: BranchChanges
  /** Changes as an agent's turn in the folder starts or ends: it may have opened the pull request. */
  turn?: unknown
  /** Puts a message for the session's agent in its box; the reason when that could not be done. */
  onAskAgent?: (message: string) => string | null
}) {
  const [action, setAction] = useState<PublishAction>()
  const [done, setDone] = useState<{ action: PublishAction | 'pull'; branch?: string; url?: string; pullRequest?: PullRequest; amended?: boolean; merged?: string }>()
  const [viewed, setViewed] = useState<PullRequest>()
  const [again, setAgain] = useState(0)
  const [pulling, setPulling] = useState(false)
  const [pullError, setPullError] = useState<{ branch: string; error: string; detail?: string; diverged?: boolean; mergeRevision?: string }>()
  const { state, old, unanswered, pullRequest, found, foundOld } = usePublishState(folder, refresh, turn, again)
  // Nothing is done to the repository from what was told before.
  const held = disabled || old
  // One just made is shown at once, before GitHub's list has it. A merged or closed one leaves room for another.
  const made = done?.pullRequest && done.branch === state?.branch ? done.pullRequest : undefined
  const openPull = found?.state === 'open' || found?.state === 'draft' ? found : made?.number !== found?.number ? made : undefined
  const next = state ? nextStep({ inOperation, dirty: state.dirty, ahead: state.ahead, behind: state.behind, published: !!state.origin,
    github: !!state.github, isDefault: state.isDefault }, openPull ? 'exists' : pullRequest) : null
  // The files below must not move as the answer adds buttons. With an origin and something to commit, the list
  // tells which they will be, and they have their room meanwhile; otherwise the files are shown with the answer.
  const foretold = !!refresh.base?.startsWith('origin/') && (inOperation || refresh.uncommitted.length > 0)
  const room = unanswered && foretold ? inOperation ? ['pull' as const] : ['commit' as const, 'pull' as const] : []
  const canMerge = !!state && state.revision === pullError?.mergeRevision && !inOperation
  const branch = state?.branch
  useEffect(() => {
    if (!branch) return
    setPullError((error) => error?.branch === branch ? error : undefined)
    setDone((result) => result?.merged ? undefined : result)
  }, [branch])
  const merged = (base: string, conflicts: number) => {
    setDone({ action: 'pull', merged: sentences(mergeNotice(base, conflicts), conflicts > 0 && t('Resolve the conflicts in Changes, then commit and push.')) })
    setPullError(undefined)
    setAgain((n) => n + 1)
    onChanged()
  }
  const pull = async () => {
    if (!state || pulling) return
    setDone(undefined)
    setPulling(true)
    try {
      if (canMerge) {
        const outcome = await mergeOrigin(folder, state.revision, setPulling)
        if (outcome?.ok) merged('origin/' + state.branch, outcome.conflicts)
        else if (outcome) setPullError({ branch: state.branch, error: outcome.error, detail: 'detail' in outcome ? outcome.detail : undefined })
        return
      }
      setPullError(undefined)
      const result = await trusting(() => window.oyakata.pullChangesBranch(folder, state.revision), setPulling)
      if (!result) return
      if (result.ok) {
        setDone({ action: 'pull' })
        onChanged()
      } else setPullError({ branch: state.branch, error: result.error, detail: result.detail,
        diverged: result.why === 'diverged', mergeRevision: result.canMerge ? state.revision : undefined })
    } catch {
      setPullError({ branch: state.branch, error: 'The Git operation failed.' })
    } finally {
      setPulling(false)
      setAgain((n) => n + 1)
    }
  }
  const askToIntegrate = (branch: string) => {
    const why = onAskAgent?.(integrateText(branch))
    setPullError(why ? { ...pullError, branch, error: why, diverged: true } : undefined)
  }
  const controls = useRef<HTMLDivElement>(null)
  const close = () => {
    const button = action && controls.current?.querySelector<HTMLButtonElement>(`[data-publish-action="${action}"], [data-publish-next="${action}"]`)
    setAction(undefined)
    requestAnimationFrame(() => { if (button) button.focus() })
  }
  // What was pressed may be gone once it has worked (Commit becomes Push, the dialog goes with its button):
  // the keys then go to the next step, or to the button that stands where it was, and are not left nowhere.
  const refocus = useRef<PublishAction>(undefined)
  useEffect(() => {
    const elsewhere = (event: Event) => { if (!controls.current?.contains(event.target as Node)) refocus.current = undefined }
    window.addEventListener('focusin', elsewhere)
    window.addEventListener('pointerdown', elsewhere, true)
    return () => {
      window.removeEventListener('focusin', elsewhere)
      window.removeEventListener('pointerdown', elsewhere, true)
    }
  }, [])
  useEffect(() => {
    const done = refocus.current
    if (!done || action || document.activeElement !== document.body) return
    const find = (selector: string) => controls.current?.querySelector<HTMLButtonElement>(selector + ':not(:disabled)')
    ;(find('[data-publish-next]') ?? find(`[data-publish-action="${done}"]`) ?? find('[data-publish-action]'))?.focus()
  })
  return <>
    <div ref={controls} className={'changes-publish-actions' + (unanswered && !foretold ? ' asking' : '')}>
      {room.map((step) => <button key={'room:' + step} type="button" className={step === 'pull' ? 'mini' : 'primary mini'} style={{ visibility: 'hidden' }} aria-hidden="true" disabled>{t(NEXT_LABEL[step])}</button>)}
      {canMerge ? <button type="button" className="primary mini" data-publish-next="merge" disabled={held || pulling} onClick={() => void pull()}>
        {t(pulling ? 'Working…' : 'Merge from origin')}
      </button> : next && <button type="button" className="primary mini" data-publish-next={next} disabled={held || pulling}
        onClick={() => { if (next === 'pull') void pull(); else { setDone(undefined); setPullError(undefined); setAction(next) } }}>
        {t(pulling ? 'Working…' : NEXT_LABEL[next])}
      </button>}
      {!canMerge && state?.origin && next !== 'pull' && <button type="button" className="mini" data-publish-pull disabled={held || pulling} onClick={() => void pull()}>
        {t(pulling ? 'Working…' : NEXT_LABEL.pull)}
      </button>}
      {(isHere(folder) ? ['commit', state?.noRemotes ? 'repository' : 'push', 'pr'] as const : ['commit', 'push', 'pr'] as const).filter((entry) => entry !== 'pr' || !notOnGitHub.has(folder))
        // A second button that opens the same window as the main one is left out.
        .filter((entry) => entry !== next || canMerge).map((entry) => (
        <button key={entry} data-publish-action={entry} type="button" className="mini" disabled={held || pulling || (entry === 'pr' && foundOld && !!openPull)}
          onClick={() => { if (entry === 'pr' && openPull) setViewed(openPull); else { setDone(undefined); setPullError(undefined); setAction(entry) } }}>
          {t(entry === 'pr' && openPull ? 'Open the pull request' : TEXT[entry].open)}</button>
      ))}
    </div>
    {/* A push is told of, with the page origin named for it, on its own branch only. */}
    {done && (done.action !== 'push' || done.branch === branch) && <div className="changes-publish-status" role="status">
      <span>{done.merged ?? t(done.amended ? 'Commit amended.' : done.action === 'pull' ? PULLED : TEXT[done.action].done)}</span>
      {done.url && done.action === 'push' && <button type="button" className="mini" title={done.url} onClick={() => window.open(done.url)}>{t('Open on {host}', { host: new URL(done.url).hostname })}</button>}
      {done.url && done.action !== 'push' && (done.action === 'repository' || !openPull) && <button type="button" className="mini" onClick={() => window.open(done.url)}>{t(done.action === 'repository' ? 'Open repository on GitHub' : 'Open the pull request')}</button>}
      {/* Pushed to the branch of an open pull request: merging is most often what comes next. */}
      {done.action === 'push' && openPull && state?.branch && <button type="button" className="mini"
        onClick={() => window.dispatchEvent(new CustomEvent<MergePullRequestAsk>(MERGE_PULL_REQUEST_EVENT, { detail: { folder, branch: state.branch!, pr: openPull } }))}>{t('Merge pull request…')}</button>}
    </div>}
    {viewed && <PullRequestActivityDialog root={folder} pr={viewed} onClose={() => { setViewed(undefined); controls.current?.querySelector<HTMLButtonElement>('[data-publish-action="pr"]')?.focus() }} />}
    {pullError && pullError.branch === branch && (!pullError.mergeRevision || canMerge) && <div className="changes-publish-error" role="alert">
      <p>{t(pullError.error)}</p>
      {pullError.detail && <pre>{pullError.detail}</pre>}
      {pullError.diverged && onAskAgent && <button type="button" className="mini" disabled={pulling} onClick={() => askToIntegrate(pullError.branch)}>{t(ASK_AGENT)}</button>}
    </div>}
    {action && <PublishDialog currentBranch={branch} onMerged={(base, conflicts) => { close(); merged(base, conflicts) }} key={folder + ':' + action} folder={folder} onStep={(step) => {
      // Not close(): the focus goes to what opens now.
      setAction(step === 'push' ? 'push' : undefined)
      if (step === 'branch') requestAnimationFrame(() => window.dispatchEvent(new CustomEvent<string>(OPEN_BRANCHES_EVENT, { detail: folder })))
    }} action={action} inOperation={inOperation} draftSessionId={draftSessionId} onAskAgent={onAskAgent} onUndone={() => {
      setAgain((n) => n + 1)
      onChanged()
    }} onClose={() => {
      close()
      // Creating origin can succeed even if the first push fails.
      if (action === 'repository') setAgain((n) => n + 1)
    }} onDone={(result, amended) => {
      setDone({ action, branch: state?.branch, url: result.url, pullRequest: result.pullRequest, amended })
      refocus.current = action
      setAction(undefined)
      setAgain((n) => n + 1)
      onChanged()
      if (action === 'pr') window.dispatchEvent(new Event(PULL_REQUEST_MADE_EVENT))
    }} />}
  </>
}

/** The message of a commit taken back, by folder: there again when the dialog is next opened, while the checkout stands where that left it (`revision`). */
const undoneMessages = new Map<string, { revision: string; message: string }>()

/** Why there is nothing to commit from the dialog. */
const whyNotCommit = (state: ChangesPublishState, inOperation: boolean): string =>
  inOperation ? 'Finish the current Git operation before committing.'
    : state.notEverything === 'conflict' ? 'A conflict is not resolved yet. Resolve it, then stage the files to commit.'
    : state.notEverything === 'submodules' ? 'The only changes are inside submodules. Commit them in the submodule\'s own folder.'
    : state.staged.length ? 'Finish the current Git operation before committing.'
    : !state.dirty ? 'There is nothing to commit.'
      : 'Stage the files to commit under Unstaged changes in the Changes panel.'

export function PublishDialog({ onMerged, currentBranch, folder, expectedBranch, action, inOperation, draftSessionId, onAskAgent, onUndone, onClose, onDone, onStep }: {
  folder: string
  /** Goes to what a pull request still needs: its push, or a branch of its own. */
  onStep?: (step: 'push' | 'branch') => void
  currentBranch?: string
  expectedBranch?: string
  action: PublishAction
  inOperation: boolean
  draftSessionId?: string
  onAskAgent?: (message: string) => string | null
  /** The last commit was taken back; the dialog stays open, to commit again. */
  onUndone?: () => void
  onClose: () => void
  onMerged: (base: string, conflicts: number) => void
  onDone: (result: Extract<PublishResult, { ok: true }>, amended: boolean) => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const title = useId()
  const [state, setState] = useState<ChangesPublishState>()
  const [confirming, setConfirming] = useState(false)
  const cancel = useRef<HTMLButtonElement>(null)
  useEffect(() => { if (confirming) cancel.current?.focus() }, [confirming])
  const [draft, setDraft] = useState<PullRequestDraft>()
  const [repository, setRepository] = useState<RepositoryDraft>()
  const [message, setMessage] = useState('')
  // The branch the words written here are kept for, once what was kept is in the fields (see publishDrafts.ts).
  const [keptFor, setKeptFor] = useState<string>()
  /** The pull request's title and description as the dialog first gave them: kept only once changed. */
  const given = useRef<{ title: string; body: string }>(undefined)
  /** What AI wrote last in the fields: written over again without asking. */
  const written = useRef<string>(undefined)
  const [error, setError] = useState('')
  const [detail, setDetail] = useState('')
  /** Git's own line that says why, shown before the error (see PublishResult). */
  const [said, setSaid] = useState('')
  // The push was refused because origin has commits that are not here.
  const [diverged, setDiverged] = useState<'merge' | 'ask'>()
  const [busy, setBusy] = useState(false)
  const canMerge = diverged === 'merge'
  const [needs, setNeeds] = useState<'push' | 'branch'>()
  const needed = (why: unknown) => setNeeds(why === 'unpushed' ? 'push' : why === 'default-branch' ? 'branch' : undefined)
  // A push refusal belongs to the checkout on which it happened.
  useEffect(() => {
    if (diverged && !busy && currentBranch && currentBranch !== state?.branch) onClose()
  }, [diverged, busy, currentBranch, state?.branch, onClose])
  useEffect(() => {
    dialog.current?.showModal()
    let live = true
    const load = async () => {
      try {
        const current = await window.oyakata.changesPublishState(folder, action === 'commit' || action === 'push' ? action : undefined)
        if (!live) return
        if (!current) {
          setError('Open a local Git branch to use these actions.')
          return
        }
        if (expectedBranch && current.branch !== expectedBranch) {
          setError('The branch or its changes changed. Review the current state and try again.')
          return
        }
        setState(current)
        const kept = action === 'commit' ? undoneMessages.get(folder) : undefined
        if (kept && kept.revision !== current.revision) undoneMessages.delete(folder)
        if (action === 'commit') {
          // What was written before, and the message of a commit taken back: all of it, none written over.
          const saved = openPublishDraft('commit', folder, current.branch)?.text
          const back = kept?.revision === current.revision ? kept.message : undefined
          setMessage((typed) => joinDistinct([saved, back, typed]))
          setKeptFor(current.branch)
        }
        if (action === 'repository') {
          const prepared = await window.oyakata.previewChangesRepository(folder, current.revision)
          if (!live) return
          if (prepared.ok) setRepository(prepared.draft)
          else setError(prepared.error)
        } else if (action === 'pr') {
          if (!current.github) {
            setError('Origin must point to a repository on GitHub.')
            return
          }
          const prepared = await window.oyakata.previewChangesPullRequest(folder, current.revision)
          if (!live) return
          if (prepared.ok) {
            // The branch's own words, when some were written: those of another branch are kept for it.
            const saved = openPublishDraft('pr', folder, current.branch)
            given.current = { title: prepared.draft.title, body: prepared.draft.body }
            setDraft(saved ? { ...prepared.draft, title: saved.title?.trim() ? saved.title : prepared.draft.title, body: saved.text } : prepared.draft)
            setKeptFor(current.branch)
          } else {
            setError(prepared.error)
            needed(prepared.why)
          }
        } else if (action === 'push' && !current.origin) {
          setError('Set one push destination for origin first.')
        } else if (action === 'commit' && !current.commitRevision && !current.everything && !current.history && !current.undo && (current.dirty || !current.defaultUnknown)) {
          setError(whyNotCommit(current, inOperation))
        }
      } catch {
        if (live) setError('The Git operation failed.')
      }
    }
    void load()
    return () => { live = false }
  }, [folder, action, expectedBranch])
  // Written words are kept as they are typed, so that closing, a restart or a failure leaves them.
  useEffect(() => {
    if (keptFor === undefined || action !== 'commit') return
    keepPublishDraft('commit', folder, keptFor, { text: message })
  }, [message, keptFor])
  useEffect(() => {
    if (keptFor === undefined || action !== 'pr' || !draft) return
    const first = given.current
    const changed = !first || draft.title !== first.title || draft.body !== first.body
    keepPublishDraft('pr', folder, keptFor, changed ? { title: draft.title, text: draft.body } : null)
  }, [draft?.title, draft?.body, keptFor])
  // Beside the state, so that the dialog waits for neither.
  const [otherEmail, setOtherEmail] = useState<CommitEmail | null>(null)
  useEffect(() => {
    if (action !== 'commit') return
    let live = true
    window.oyakata.commitEmail(folder).then((found) => { if (live) setOtherEmail(found) }, () => {})
    return () => { live = false }
  }, [folder, action])
  /** Nothing is staged: all the changes are listed, to be staged and committed together. */
  const everything = action === 'commit' ? state?.everything : undefined
  const canSubmit = state && (action === 'commit' ? !!(state.commitRevision || everything) && !!message.trim()
    : action === 'repository' ? !!repository?.name.trim()
    : action === 'push' ? !!state.origin : !!draft?.title.trim())
  const [drafting, setDrafting] = useState(false)
  // The draft is text to read and change: it fills the fields, and nothing is committed or posted by it.
  const writeDraft = async () => {
    if (busy || drafting || !draftSessionId || !state) return
    const revision = action === 'commit' ? state.commitRevision : state.revision
    if (!revision || (action === 'pr' && !draft)) return
    // Words the person wrote are written over only when they say so.
    const typed = action === 'commit' ? message.trim() && message !== written.current
      : !!draft && !!given.current && (draft.title !== given.current.title || draft.body !== given.current.body) && `${draft.title}\n\n${draft.body}` !== written.current
    if (typed && !confirm(t(action === 'commit' ? 'Replace the message you wrote with one written by AI?' : 'Replace the title and description you wrote with ones written by AI?'))) return
    setError('')
    setDetail(''); setSaid('')
    setDrafting(true)
    try {
      const result = await window.oyakata.draftChangesText(folder, revision, action === 'commit' ? 'commit' : 'pr', draftSessionId, draft?.base)
      if (!result.ok) setError(result.error)
      else if (action === 'commit' && result.message) {
        written.current = result.message
        setMessage(result.message)
      } else if (action === 'pr' && draft && result.title) {
        written.current = `${result.title}\n\n${result.body ?? ''}`
        setDraft({ ...draft, title: result.title, body: result.body ?? '' })
      }
    } catch {
      setError('A draft could not be written.')
    } finally {
      setDrafting(false)
    }
  }
  // A commit or push that a check stopped: the agent can fix what the check found, from its own words.
  // A push that origin's own commits stopped: it can bring them in.
  const askToFix = () => {
    const what = action === 'push' ? 'push' : 'commit'
    const why = onAskAgent?.(diverged && state ? integrateText(state.branch) : [
      `Git stopped the ${what}, probably because a check (a Git hook) failed. Fix what the output below points at in this checkout, and stage any files you change.`,
      `Do not bypass the check (no --no-verify) and do not ${what} yourself: I will ${what} again once it passes.`,
      `Output of the failed ${what}:`, detail].join('\n'))
    if (why) setError(why)
    else onClose()
  }
  const draftButton = draftSessionId && (action === 'commit' || action === 'pr')
    ? <button type="button" className="mini" disabled={busy || drafting} onClick={() => void writeDraft()}>
      {t(drafting ? 'Generating with AI…' : 'Generate with AI')}
    </button>
    : null
  const history = state?.history
  const canRewrite = history && (history.kind === 'lease' || !!state?.staged.length || !!message.trim())
  const pushing = action === 'push' || (confirming && history?.kind === 'lease')
  const followed = (pushing && !canMerge) || action === 'commit'
  const write = useFollowedWrite(folder, busy && followed)
  const [undone, setUndone] = useState(false)
  useEffect(() => { if (undone) dialog.current?.querySelector('textarea')?.focus() }, [undone])
  // Its message comes back to the box, before anything typed there already.
  const undoCommit = async () => {
    const undo = state?.undo
    if (busy || drafting || !undo) return
    setError('')
    setDetail(''); setSaid('')
    setUndone(false)
    setBusy(true)
    try {
      const result = await trusting(() => window.oyakata.undoLastCommit(folder, undo.revision), setBusy)
      if (!result) return
      const back = [undo.message, message].filter((text) => text.trim()).join('\n\n')
      if (result.ok) {
        setMessage(back)
        onUndone?.()
      } else {
        setError(result.error)
        setDetail(result.detail ?? '')
      }
      const now = await window.oyakata.changesPublishState(folder, 'commit')
      if (now) setState(now)
      if (now && result.ok) undoneMessages.set(folder, { revision: now.revision, message: back })
      setUndone(result.ok)
    } catch {
      setError('The Git operation failed.')
    } finally {
      setBusy(false)
    }
  }
  const integrate = async () => {
    if (busy || !state || !canMerge) return
    setBusy(true)
    const outcome = await mergeOrigin(folder, state.revision, setBusy)
    setBusy(false)
    if (outcome?.ok) onMerged('origin/' + state.branch, outcome.conflicts)
    else if (outcome) {
      setError(outcome.error)
      setDetail(('detail' in outcome ? outcome.detail : undefined) ?? '')
    }
  }
  const submit = async () => {
    if (canMerge || busy || drafting || !state || (confirming ? !canRewrite : !canSubmit)) return
    setError('')
    setDetail(''); setSaid('')
    setDiverged(undefined)
    setBusy(true)
    write.starts()
    try {
      const { commitRevision } = state
      const result = confirming && history ? await trusting(() => window.oyakata.confirmHistoryChange(folder, history, message), setBusy)
        : action === 'commit' && commitRevision ? await trusting(() => window.oyakata.commitStagedChanges(folder, commitRevision, message), setBusy)
        : everything ? await trusting(() => window.oyakata.commitAllChanges(folder, everything.revision, message), setBusy)
        : action === 'push' ? await trusting(() => window.oyakata.pushChangesBranch(folder, state.revision), setBusy)
        : action === 'repository' && repository ? await trusting(() => window.oyakata.publishChangesRepository(folder, state.revision, repository), setBusy)
        : draft ? await window.oyakata.publishChangesPullRequest(folder, state.revision, draft) : null
      // The person was asked whether they trust the folder, and did not.
      if (result === undefined) return
      if (result?.ok) {
        // Made: what was written for it is let go. A failure, or a fix asked of the agent, leaves it.
        if (action === 'commit' || action === 'pr') letPublishDraftGo(action, folder, keptFor ?? state.branch)
        setKeptFor(undefined)
        onDone(result, confirming && action === 'commit')
      }
      else {
        setError(result?.error ?? 'The Git operation failed.')
        if (result?.repositoryCreated) setRepository(undefined)
        setDetail((result && 'detail' in result && result.detail) || '')
        setSaid((result && 'said' in result && result.said) || '')
        const diverging = !!result && 'why' in result && result.why === 'diverged'
        if (result && 'why' in result && result.why === 'diverged') {
          setDiverged('canMerge' in result && result.canMerge ? 'merge' : 'ask')
        }
        // Stopped part way, the branch is read again before it is pushed or committed again.
        if (write.stopAsked.current) {
          const now = await window.oyakata.changesPublishState(folder, pushing ? 'push' : 'commit').catch(() => null)
          if (now) setState(now)
        }
        // Origin is asked whether history was rewritten only in a trusted folder, which this one may only now be.
        else if (action === 'push' && diverging && !history) {
          const now = await window.oyakata.changesPublishState(folder, 'push').catch(() => null)
          if (now) setState(now)
        }
        // The list may be another by now, or all of it staged (a hook refused the commit): shown as it is before it is pressed again.
        else if (everything && !confirming) {
          const now = await window.oyakata.changesPublishState(folder, 'commit').catch(() => null)
          if (now) setState(now)
        }
      }
    } catch {
      setError('The Git operation failed.')
    } finally {
      setBusy(false)
    }
  }
  return <dialog ref={dialog} className="modal changes-publish-dialog" aria-labelledby={title}
    onCancel={(event) => { event.preventDefault(); if (!busy) onClose() }}>
    <form onSubmit={(event) => { event.preventDefault(); if (!confirming && action !== 'repository') void submit() }}>
      <header className="modal-head">
        <h1 id={title}>{t(confirming ? action === 'commit' ? 'Amend last commit?' : 'Force push with lease?' : everything ? STAGE_ALL : TEXT[action].title)}</h1>
        <button type="button" className="mini" aria-label={t('Close')} title={t('Close')} onClick={onClose} disabled={busy}>×</button>
      </header>
      {!state && !error && <p role="status">{t('Loading…')}</p>}
      {confirming && state && history && (history.kind === 'amend'
        ? <>
          <p>{t('Replace commit {head} on {branch}? A blank message keeps the previous message.', { head: history.head.slice(0, 12), branch: state.branch })}</p>
          <p><bdi>{history.subject}</bdi> (<bdi>{history.author}</bdi>)</p>
        </>
        : <p>{t('Replace history on {branch} at {origin}? The tip will change from {before} to {after} (remote commits affected: {count}).', {
          count: String(history.replaced), branch: `origin/${state.branch}`, origin: state.origin ?? '', before: history.expected.slice(0, 12), after: history.head.slice(0, 12),
        })}</p>)}
      {state && action === 'commit' && (state.commitRevision || everything || history || undone) && <>
        {state.staged.length ? <>
          <p>{t('Staged changes on {branch}', { branch: state.branch })}</p>
          <ul className="changes-publish-files">{state.staged.map((path) => <li key={path}>{path}</li>)}</ul>
          {!confirming && draftButton}
        </> : everything ? confirming
          ? <p>{t('Changes that are not staged stay as they are: only the message is replaced.')}</p>
          : <>
            <p>{t('Nothing is staged on {branch}. All of these changes will be staged and committed. Files: {count}', { branch: state.branch, count: String(everything.files.length) })}</p>
            <ul className="changes-publish-files">{everything.files.map(({ path, oldPath, isNew }) => (
              <li key={path}>{oldPath ? `${oldPath} → ${path}` : path}{isNew && <> <span className="changes-tag">{t('New')}</span></>}</li>
            ))}</ul>
            {everything.submodules && <p>{t('Changes not committed inside {names} stay out of this commit. Commit them in the submodule\'s own folder.', { names: inOneLine(everything.submodules) })}</p>}
          </> : <>
            {state.notEverything && <p>{t(whyNotCommit(state, inOperation))}</p>}
            {history && <p>{t('Enter a new message to amend the last commit.')}</p>}
          </>}
        <label>{t('Commit message')}
          <textarea autoFocus rows={4} maxLength={16000} value={message} readOnly={confirming} disabled={busy || drafting}
            onChange={(event) => setMessage(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && commandKey(event) && !event.nativeEvent.isComposing && event.keyCode !== 229) {
                event.preventDefault()
                event.currentTarget.form?.requestSubmit()
              }
            }} />
        </label>
        {/* A commit amended keeps the author it has. */}
        {otherEmail && !confirming && <p role="note">{t('This commit uses {email}. Your earlier commits in this repository use {usual}.', { email: otherEmail.email, usual: otherEmail.usual })}</p>}
      </>}
      {state && action === 'push' && state.origin && !confirming && <p>{t('Push {branch} to origin at {origin}?', { branch: state.branch, origin: state.origin })}</p>}
      {state?.submodulesToPush && action === 'push' && <p role="note">{t('No remote is known to have the current commit of {names}. Others cannot get {names} until you push it in the submodule\'s own folder.', { names: inOneLine(state.submodulesToPush) })}</p>}
      {state?.undo && action === 'commit' && !(state.commitRevision || everything || history || undone) && <p>{t(whyNotCommit(state, inOperation))}</p>}
      {undone && !error && <p role="status">{t('The last commit was undone. Its changes are staged.')}</p>}
      {/* The commit before is offered in the same place next: a double-click takes back only one. */}
      {state?.undo && !confirming && action === 'commit' && <>
        <p>{t('Last commit:')} <bdi>{state.undo.head.slice(0, 12)} {state.undo.subject}</bdi></p>
        <button type="button" className="mini" title={t('Takes back the last commit. Its changes stay, staged, and its message comes back here.')} disabled={busy || drafting} onClick={(event) => { if (event.detail < 2) void undoCommit() }}>{t('Undo last commit')}</button>
      </>}
      {history && !confirming && <button type="button" className="mini" disabled={!canRewrite || busy || drafting}
        onClick={() => { setDiverged(undefined); setError(''); setDetail(''); setSaid(''); setConfirming(true) }}>
        {t(history.kind === 'amend' ? 'Amend last commit…' : 'Force push with lease…')}
      </button>}
      {state?.defaultUnknown && action === 'commit' && <p>{t('The last commit cannot be amended here. Oyakata cannot tell which branch is the default one of origin, and this may be it. To record it, run git fetch origin, then git remote set-head origin --auto, in a terminal, and open this again.')}</p>}
      {state && !error && ((action === 'pr' && !draft) || (action === 'repository' && !repository)) && <p role="status">{t('Reading the GitHub account…')}</p>}
      {state && action === 'repository' && repository && <>
        <p>{t('Create a repository under @{login} and push the history of {branch}.', { login: repository.login, branch: state.branch })}</p>
        <label>{t('Repository name')}
          <input autoFocus maxLength={100} value={repository.name} disabled={busy}
            onChange={(event) => setRepository({ ...repository, name: event.currentTarget.value })} />
        </label>
        <label>{t('Visibility')}
          <select value={repository.private ? 'private' : 'public'} disabled={busy}
            onChange={(event) => setRepository({ ...repository, private: event.currentTarget.value !== 'public' })}>
            <option value="private">{t('Private')}</option>
            <option value="public">{t('Public')}</option>
          </select>
        </label>
        {!state.isDefault && <p>{t('As the first branch pushed, {branch} will become the default on GitHub.', { branch: state.branch })}</p>}
        {!repository.private && <p role="alert">{t('Anyone will be able to see the full history of this branch, including earlier versions and deleted files.')}</p>}
      </>}
      {state && action === 'pr' && draft && <>
        <p>{t('This will be posted to GitHub as @{login} using gh.', { login: draft.login })}</p>
        <p>{t('From {branch} into {base} in {repository}', { branch: draft.branch, base: draft.base, repository: draft.repository })}</p>
        {draftButton}
        <PullRequestFields value={draft} disabled={busy || drafting} onChange={setDraft} />
        <label className="changes-publish-draft">
          <input type="checkbox" checked={!!draft.draft} disabled={busy} onChange={(event) => setDraft({ ...draft, draft: event.currentTarget.checked })} />
          {t('Create as draft')}
        </label>
      </>}
      <FollowedWrite under={write.under} pushing={pushing} />
      {error && <div className="changes-publish-error" role="alert">
        {said && <p><bdi>{said}</bdi></p>}
        <p>{t(error)}</p>
        {detail && <pre>{detail}</pre>}
        {(detail || diverged) && onAskAgent && (action === 'commit' || action === 'push') && <button type="button" className="mini" disabled={busy} onClick={askToFix}>{t(ASK_AGENT)}</button>}
      </div>}
      <footer className="changes-publish-actions">
        <button ref={cancel} type="button" className="mini" disabled={busy} onClick={onClose}>{t(action === 'repository' && error && !repository ? 'Close' : 'Cancel')}</button>
        {canMerge ? <button key="merge" type="button" className="primary" disabled={busy} onClick={() => void integrate()}>
          {t(busy ? 'Working…' : 'Merge from origin')}
        </button> : action === 'repository' ? repository && <button type="button" className="primary" disabled={!canSubmit || busy} onClick={() => void submit()}>
          {t(busy ? 'Working…' : TEXT.repository.submit)}
        </button> : busy && followed ? <button key="stop" type="button" className="primary" disabled={write.stopping} onClick={() => void write.stop()}>
          {t(write.stopping ? 'Stopping…' : pushing ? 'Stop push' : 'Stop commit')}
        </button> : confirming ? <button key="rewrite" type="button" className="mini" disabled={!canRewrite || busy} onClick={() => void submit()}>
          {t(busy ? 'Working…' : action === 'commit' ? 'Amend last commit' : 'Force push with lease')}
        </button> : needs && onStep ? <button key="step" type="button" className="primary" onClick={() => onStep(needs)}>
          {t(needs === 'push' ? TEXT.push.open : 'Create a branch…')}
        </button> : <button key="normal" type="submit" className="primary" disabled={!canSubmit || busy || drafting}>{t(busy ? 'Working…' : everything ? STAGE_ALL : draft?.draft ? 'Create draft pull request' : action === 'push' && state?.submodulesToPush ? 'Push anyway' : TEXT[action].submit)}</button>}
      </footer>
    </form>
  </dialog>
}
