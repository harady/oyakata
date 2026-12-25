// Merging a session's pull request, and asking people to review it, from the session's menu.
// Each opens a dialog that reads the pull request as GitHub has it now, says what is in the
// way, and writes nothing until the person presses its button: that press is the confirmation.

import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { canAutoMerge, pullChangedSince, pullRequestAsked, type MergeMethod, type PullRequest } from '@oyakata/core'
import type { PullRequestMergeView, PullRequestReviewers } from '../../shared/api'
import { inOneLine, sentences, t } from './i18n'
import { mergeNotice, PublishDialog } from './changesPublish'
import { trusting } from './folderTrustAsk'
import { BLOCKER_TEXT, METHOD_LABEL } from './mergeWords'
import type { SeenCommit } from './checks'

interface Target { root: string; branch: string; pr: PullRequest }

function PullRequestDialog(props: { title: string; className: string; onClose: () => void; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const title = useId()
  useEffect(() => { dialog.current?.showModal() }, [])
  const close = () => {
    dialog.current?.close()
    props.onClose()
  }
  return <dialog
    ref={dialog}
    className={`modal pr-land ${props.className}`}
    aria-labelledby={title}
    onCancel={(event) => { event.preventDefault(); close() }}
    onMouseDown={(event) => {
      if (event.target !== event.currentTarget) return
      const { left, right, top, bottom } = event.currentTarget.getBoundingClientRect()
      if (event.clientX < left || event.clientX > right || event.clientY < top || event.clientY > bottom) close()
    }}
  >
    <header className="modal-head">
      <h1 id={title}>{props.title}</h1>
      <button type="button" className="mini" aria-label={t('Close')} title={t('Close')} onClick={close} autoFocus>×</button>
    </header>
    {props.children}
  </dialog>
}

/** Reads once when shown, and again on `again()`; what was read otherwise can be shown in its place. */
function useRead<T>(read: () => Promise<T>, failed: T): [T | undefined, () => void, (value: T) => void] {
  const [count, setCount] = useState(0)
  const [result, setResult] = useState<T>()
  useEffect(() => {
    let live = true
    setResult(undefined)
    void read().then((value) => { if (live) setResult(value) }, () => { if (live) setResult(failed) })
    return () => { live = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [count])
  return [result, () => setCount((n) => n + 1), setResult]
}

/**
 * Merge the pull request: the ways its repository allows, what is in the way, and the account it
 * is done as. While GitHub holds it back for checks or reviews, auto-merge can be turned on
 * instead (GitHub merges it once they allow), and turned off again.
 */
export function PullRequestMergeDialog({ root, branch, pr, seen, checkout, method, deleteMergedIn, onDeleteMergedIn, onMethodChange, onChanged, onClose }: Target & {
  checkout?: { id: string; folder: string; show: () => void }
  /** The commit that was read or reviewed where this was opened from: no later one is merged before it is looked at. */
  seen?: SeenCommit
  deleteMergedIn?: string
  onDeleteMergedIn: (repo?: string) => void
  method?: MergeMethod
  onMethodChange: (method: MergeMethod) => void
  onChanged: (pr: PullRequest) => void
  onClose: () => void
}) {
  const look = (settled = false) => window.oyakata.pullRequestMergeView(root, branch, pr.url, settled)
  const [view, readAgain, show] = useRead<PullRequestMergeView>(look, { ok: false, error: 'The GitHub request failed.' })
  const [sending, setSending] = useState(false)
  const [branchIssue, setBranchIssue] = useState('')
  const repo = view?.ok && view.canDeleteBranch ? pullRequestAsked(pr.url)?.repo : undefined
  const remove = !!repo && repo === deleteMergedIn
  const [beforeBranch, afterBranch] = t('Delete {branch} on GitHub after merging').split('{branch}')
  const [error, setError] = useState('')
  /** Git's own words under the error, when Update branch could not merge. */
  const [detail, setDetail] = useState('')
  const open = useRef(false)
  useEffect(() => {
    open.current = true
    return () => { open.current = false }
  }, [])
  const merge = view?.ok ? view.merge : undefined
  const [updated, setUpdated] = useState<{ base: string; conflicts: number }>()
  const [pushing, setPushing] = useState(false)
  const update = async () => {
    if (!checkout || !merge?.base || sending) return
    setSending(true)
    setError('')
    setDetail('')
    const done = await trusting(() => window.oyakata.updatePullBranch(checkout.id, root, branch, pr.url, merge.head, merge.base!), setSending)
      .catch(() => ({ ok: false as const, error: 'Git could not merge the base branch. Check Changes before trying again.' }))
    setSending(false)
    if (!done) return
    if (!done.ok) {
      setDetail(('detail' in done ? done.detail : undefined) ?? '')
      return setError(done.error)
    }
    setUpdated({ base: merge.base, conflicts: done.conflicts })
  }
  if (pushing && checkout) return <PublishDialog folder={checkout.folder} expectedBranch={branch} action="push" inOperation={false}
    onMerged={(base, conflicts) => { setPushing(false); setUpdated({ base, conflicts }) }} onClose={() => setPushing(false)} onDone={onClose} />
  if (updated && checkout) return <PullRequestDialog key="updated" title={t('Update branch')} className="pr-merge" onClose={onClose}>
    <p role="status">{mergeNotice(updated.base, updated.conflicts)}</p>
    {!!updated.conflicts && <p>{t('Resolve the conflicts in Changes, then commit and push.')}</p>}
    <div className="pr-land-actions">
      {!updated.conflicts && <button type="button" className="primary" onClick={() => setPushing(true)}>{t('Push…')}</button>}
      <button type="button" className={updated.conflicts ? 'primary' : 'mini'} onClick={() => { onClose(); checkout.show() }}>{t('Open Changes')}</button>
      <button type="button" className="mini" onClick={onClose}>{t('Close')}</button>
    </div>
  </PullRequestDialog>
  const updateButton = checkout && merge?.base && merge.branch === branch && !merge.autoMerge &&
    <button type="button" className="mini" disabled={sending} onClick={() => void update()}
      title={t('Merge {base} into {branch} locally. You choose when to push.', { base: merge.base, branch })}>{t('Update branch')}</button>
  const chosen = merge && (method && merge.methods.includes(method) ? method : merge.methods.find((m) => m === 'merge') ?? merge.methods[0])
  // What the button does: merge now, turn auto-merge on, or off, or make a draft ready; nothing while something else is in the way.
  const action = !merge || merge.blocker === 'closed' ? undefined
    : merge.autoMerge ? 'auto-off'
    : !merge.blocker ? 'merge'
    : merge.blocker === 'draft' ? 'ready'
    : canAutoMerge(merge) ? 'auto-on'
    : undefined
  const needsMethod = action === 'merge' || action === 'auto-on'
  const newer = needsMethod && !!seen && merge?.head !== seen.head
  const send = async () => {
    if (!view?.ok || !merge || !action || (needsMethod && !chosen) || newer || sending) return
    setSending(true)
    setError('')
    setDetail('')
    if (action === 'ready') {
      const reply = await window.oyakata.readyPullRequest(root, branch, pr.url, view.login).catch(() => ({ ok: false as const, error: 'The GitHub request failed.' }))
      setSending(false)
      if (!reply.ok) return setError(reply.error)
      onChanged(reply.pullRequest)
      // It stays open: what is in the way of merging it now is read anew.
      return readAgain()
    }
    let deleteAfterMerge = false
    let kept: string | undefined
    if (action === 'merge') {
      // The dialog may have been open for long, and GitHub lets some people merge past what holds others back.
      const now = await look(true).catch(() => ({ ok: false as const, error: 'The GitHub request failed.' }))
      // Closed meanwhile: nothing was asked of GitHub yet, and nothing is.
      if (!open.current) return
      if (remove && now.ok) {
        deleteAfterMerge = !!now.canDeleteBranch
        kept = now.branchNotice?.after
      }
      const stood = (as: typeof view) => ({ ...as.merge, base: as.merge.base ?? '', failing: as.merge.failing || undefined, login: as.login })
      const changed = now.ok ? pullChangedSince({ act: action, ...stood(view) }, stood(now)) : now.error
      if (changed) {
        if (now.ok) show(now)
        setSending(false)
        // Said by the dialog itself, with a button to look again.
        return setError(now.ok && now.merge.blocker === 'checking' ? '' : changed)
      }
    }
    const reply = await (action === 'merge' ? window.oyakata.mergePullRequest(root, branch, pr.url, chosen!, merge.head, view.login, deleteAfterMerge)
      : window.oyakata.autoMergePullRequest(root, branch, pr.url, action === 'auto-on' ? chosen! : null, merge.head, view.login))
      .catch(() => ({ ok: false as const, error: 'The GitHub request failed.' }))
    setSending(false)
    if (!reply.ok) return setError(reply.error)
    onChanged(reply.pullRequest)
    if (reply.branchIssue) return setBranchIssue(reply.branchIssue)
    if (action === 'merge' && remove && !deleteAfterMerge) return setBranchIssue(kept ?? 'Merged. The branch was kept because its details or permissions could not be confirmed.')
    onClose()
  }
  if (branchIssue) return <PullRequestDialog title={t('Pull request #{number} merged', { number: pr.number })} className="pr-merge" onClose={onClose}>
    <p className="pr-land-title">{branch}</p>
    <p role="status">{t(branchIssue)}</p>
    <button type="button" className="mini" onClick={onClose}>{t('Close')}</button>
  </PullRequestDialog>
  const methods = merge && needsMethod && merge.methods.length > 1 &&
    <fieldset className="pr-merge-methods" disabled={sending}>
      <legend>{t('How to merge')}</legend>
      {merge.methods.map((m) => <label key={m}>
        <input type="radio" name="merge-method" value={m} checked={chosen === m} onChange={() => onMethodChange(m)} />
        {t(METHOD_LABEL[m])}
      </label>)}
    </fieldset>
  return <PullRequestDialog title={t('Merge pull request #{number}', { number: pr.number })} className="pr-merge" onClose={onClose}>
    {!view ? <p className="hint" role="status">{t('Loading…')}</p>
      : !view.ok || !merge ? <p className="hint" role="status">{t(view.ok ? 'The GitHub request failed.' : view.error)}</p>
      : <>
        {merge.title && <p className="pr-land-title">{merge.title}</p>}
        {action === 'auto-off' ? <div role="status">
          <p>{t('Auto-merge is on: GitHub will merge it ({method}) once its checks and reviews allow.', { method: t(METHOD_LABEL[merge.autoMerge!.method]) })}</p>
          {merge.autoMerge!.by && <p className="hint">{t('Turned on by @{login}.', { login: merge.autoMerge!.by })}</p>}
          <p className="hint">{t('This will turn off auto-merge on GitHub as @{login} using gh.', { login: view.login })}</p>
        </div>
        : merge.blocker ? <>
          <div role="status">
            <p>{t(action === 'ready' ? 'It is a draft. Mark it ready for review to merge it.' : BLOCKER_TEXT[merge.blocker])} {merge.blocker === 'conflicts' && updateButton}</p>
            {merge.blocker === 'checking' && <button type="button" className="mini" onClick={readAgain}>{t('Try again')}</button>}
            {merge.blocker === 'blocked' && merge.autoMergeAllowed === false &&
              <p className="hint">{t('This repository does not allow auto-merge. It can be allowed in its settings on GitHub.')}</p>}
          </div>
          {action === 'ready' && <p className="hint">{t('This will mark it ready for review on GitHub as @{login} using gh.', { login: view.login })}</p>}
          {action === 'auto-on' && <>
            <p className="hint">{sentences(t('With auto-merge, GitHub merges it by itself once they allow.'), t('Commits pushed after this are merged with it.'))}</p>
            {methods}
            <p className="hint">{t('This will turn on auto-merge on GitHub as @{login} using gh. The branch is kept.', { login: view.login })}</p>
          </>}
        </> : <>
          {merge.failing && <p className="hint">{t('A check failed. It can still be merged.')}</p>}
          {merge.behind && <p className="hint">{t('Its base branch has moved on since. It can still be merged.')} {updateButton}</p>}
          {methods}
          <p className="hint">{t('This will merge it on GitHub as @{login} using gh.', { login: view.login })}</p>
          {view.branchNotice && <p className="hint">{t(view.branchNotice.before)}</p>}
          {repo && <label title={t('Your local branch and worktrees stay.')}>
            <input type="checkbox" checked={remove} disabled={sending} onChange={(event) => onDeleteMergedIn(event.target.checked ? repo : undefined)} />
            {beforeBranch}<bdi className="pr-land-title" title={branch}>{branch}</bdi>{afterBranch}
          </label>}
        </>}
        {newer ? <div role="alert">
          <p>{t('The pull request has new commits. Look at them before merging.')}</p>
          <button type="button" className="mini" onClick={() => { onClose(); seen.latest() }}>{t('Show the latest changes')}</button>
        </div> : error && <div className="changes-publish-error" role="alert">
          <p>{t(error)}</p>
          {detail && <pre>{detail}</pre>}
        </div>}
        <div className="pr-land-actions">
          <button type="button" className="primary" disabled={!action || (needsMethod && !chosen) || newer || sending} onClick={() => void send()}>
            {action === 'ready' ? t('Ready for review') : action === 'auto-off' ? t('Turn off auto-merge') : action === 'auto-on' ? t('Enable auto-merge') : chosen ? t(METHOD_LABEL[chosen]) : t('Merge')}
          </button>
          <button type="button" className="mini" disabled={sending} onClick={onClose}>{t('Cancel')}</button>
        </div>
      </>}
  </PullRequestDialog>
}

/** Ask people to review the pull request: those already asked, the repository's people to choose from, or a name typed in. */
export function PullRequestReviewersDialog({ root, branch, pr, onClose }: Target & { onClose: () => void }) {
  const [view] = useRead<PullRequestReviewers>(() => window.oyakata.pullRequestReviewers(root, branch, pr.url),
    { ok: false, error: 'The GitHub request failed.' })
  const [asked, setAsked] = useState<string[]>()
  const [picked, setPicked] = useState<string[]>([])
  const [typed, setTyped] = useState('')
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  const requested = asked ?? (view?.ok ? view.requested : [])
  const isAsked = (login: string) => requested.some((r) => r.toLowerCase() === login.toLowerCase())
  const extra = typed.trim().replace(/^@/, '')
  const logins = [...new Set([...picked, ...(extra ? [extra] : [])])].filter((login) => !isAsked(login))
  const toggle = (login: string) => setPicked((now) => now.includes(login) ? now.filter((l) => l !== login) : [...now, login])
  const send = async () => {
    if (!view?.ok || !logins.length || sending) return
    setSending(true)
    setError('')
    const reply = await window.oyakata.requestPullRequestReviewers(root, branch, pr.url, logins, view.login)
      .catch(() => ({ ok: false as const, error: 'The GitHub request failed.' }))
    setSending(false)
    if (!reply.ok) return setError(reply.error)
    setAsked(reply.requested)
    setPicked([])
    setTyped('')
  }
  return <PullRequestDialog title={t('Request review for pull request #{number}', { number: pr.number })} className="pr-reviewers" onClose={onClose}>
    {!view ? <p className="hint" role="status">{t('Loading…')}</p>
      : !view.ok ? <p className="hint" role="status">{t(view.error)}</p>
      : <>
        <p role="status">{requested.length
          ? t('Asked: {names}', { names: inOneLine(requested.map((l) => '@' + l)) })
          : t('No one has been asked yet.')}</p>
        {view.candidates.some((l) => !isAsked(l)) && <fieldset className="pr-reviewer-choices" disabled={sending}>
          <legend>{t('People in this repository')}</legend>
          {view.candidates.filter((l) => !isAsked(l)).map((login) => <label key={login}>
            <input type="checkbox" checked={picked.includes(login)} onChange={() => toggle(login)} />@{login}
          </label>)}
        </fieldset>}
        <label className="pr-reviewer-typed">{t('Someone else')}
          <input type="text" value={typed} disabled={sending} spellCheck={false} placeholder={t('GitHub user name')}
            onChange={(event) => setTyped(event.currentTarget.value)}
            onKeyDown={(event) => { if (event.key === 'Enter' && !event.nativeEvent.isComposing && event.keyCode !== 229) void send() }} />
        </label>
        <p className="hint">{t('This will ask on GitHub as @{login} using gh.', { login: view.login })}</p>
        {error && <p role="alert">{t(error)}</p>}
        <div className="pr-land-actions">
          <button type="button" className="primary" disabled={!logins.length || sending} onClick={() => void send()}>{t('Request review')}</button>
          <button type="button" className="mini" disabled={sending} onClick={onClose}>{t('Close')}</button>
        </div>
      </>}
  </PullRequestDialog>
}
