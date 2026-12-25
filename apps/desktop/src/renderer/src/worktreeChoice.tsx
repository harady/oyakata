// What a new worktree is on, in the New session page's worktree menu: a new branch (its name and
// what it starts from), a branch that is there, or a GitHub pull request's.

import { useEffect, useState, type KeyboardEvent } from 'react'
import { cleanCommitId, githubWorkItem, pullRequestAsked, seenText, worktreeNameFrom, type PullRequestToWorkOn } from '@oyakata/core'
import type { StartingPoints } from '../../shared/api'
import { t } from './i18n'

/**
 * A new worktree's name and the branch or commit it starts from. Or a branch that
 * is there, to work on as it is (`branch`), or a GitHub pull request's (`pullRequest`, as typed).
 */
export interface WorktreeChoiceValue {
  name: string
  from: string
  commit?: string
  /** What the worktree is on, when not a new branch. */
  mode?: 'branch' | 'pullRequest'
  branch?: string
  pullRequest?: string
  githubLink?: string
}
/** The branches listed to start from, at most: more are found by searching. */
const LISTED_BRANCHES = 30

/**
 * A new worktree's branch, in the worktree menu below New worktree: a new one (its name, optional,
 * one is chosen; and its starting point, the remote's default branch unless a branch or commit is
 * picked), or one that is there, worked on as it is. Keys typed here stay here: the menu's own
 * keys (digits, arrows) do not take them.
 */
export function WorktreeChoice(props: { value: WorktreeChoiceValue; points: StartingPoints | null; folder: string | undefined; onChange: (v: WorktreeChoiceValue) => void }) {
  const [query, setQuery] = useState('')
  const keep = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Escape') e.stopPropagation()
  }
  const plain = worktreeNameFrom(props.value.name)
  const onBranch = props.value.mode === 'branch'
  const invalidLink = !!props.value.githubLink?.trim() && !githubWorkItem(props.value.githubLink)
  const def = props.points?.default ?? null
  const chosen = onBranch ? (props.value.branch ?? null) : props.value.commit ? null : props.value.from || def
  // To work on as it is, only a branch no worktree has checked out (those are listed below, under
  // the worktrees there already); a remote's, when no worktree has its local branch of that name.
  const inUse = new Set(props.points?.inUse ?? [])
  const free = (b: string) => !inUse.has(b) && !inUse.has(b.replace(/^[\w.-]+\//, ''))
  const all = (props.points?.branches ?? []).filter((b) => !onBranch || free(b))
  const ordered = def && !onBranch ? [def, ...all.filter((b) => b !== def)] : all
  const search = query.trim().toLowerCase()
  const found = ordered.filter((b) => b.toLowerCase().includes(search)).slice(0, LISTED_BRANCHES)
  const typedCommit = onBranch ? undefined : cleanCommitId(search)
  const commit = typedCommit ?? (!onBranch && !search ? props.value.commit : undefined)
  const pick = (b: string) => props.onChange(onBranch ? { ...props.value, branch: b } : { ...props.value, from: b === def ? '' : b, commit: undefined })
  const pickCommit = (id: string) => props.onChange({ ...props.value, from: '', commit: id })
  const searchKeys = (e: KeyboardEvent<HTMLInputElement>) => {
    keep(e)
    if (typedCommit && e.key === 'Enter' && !e.nativeEvent.isComposing && e.keyCode !== 229) {
      e.preventDefault()
      pickCommit(typedCommit)
    }
  }
  return (
    <div className="worktree-choice" onMouseDown={(e) => e.stopPropagation()}>
      <div className="wc-mode" role="radiogroup" aria-label={t('Branch for this worktree')}>
        {([undefined, 'branch', 'pullRequest'] as const).map((mode) => (
          <button key={mode ?? 'new'} type="button" role="radio" aria-checked={props.value.mode === mode} className={props.value.mode === mode ? 'on' : ''} onClick={() => props.onChange({ ...props.value, mode })}>
            {mode === 'branch' ? t('Existing branch') : mode === 'pullRequest' ? t('Pull request') : t('New branch')}
          </button>
        ))}
      </div>
      {props.value.mode === 'pullRequest' ? (
        <PullRequestChoice folder={props.folder} text={props.value.pullRequest ?? ''} onText={(text) => props.onChange({ ...props.value, pullRequest: text })} keep={keep} />
      ) : (
        <>
      {onBranch ? (
        <p className="wc-hint">{t('New commits go on this branch. The branch stays when the session is removed.')}</p>
      ) : (
        <>
      <label className="wc-field">
        <span className="wc-label">{t('Name')}</span>
        <input
          value={props.value.name}
          placeholder={t('Automatic name')}
          spellCheck={false}
          aria-label={t('Worktree name')}
          onChange={(e) => props.onChange({ ...props.value, name: e.target.value })}
          onKeyDown={keep}
        />
      </label>
      {props.value.name.trim() !== '' && <p className="wc-hint">{plain ? t('Its folder and branch: {name}', { name: plain }) : t('No letters or digits: a name will be chosen')}</p>}
        </>
      )}
      <div className="wc-field">
        <span className="wc-label">{onBranch ? t('Branch') : t('Create from')}</span>
        <input value={query} placeholder={onBranch ? t('Search branches…') : t('Search branches or paste a commit ID…')} spellCheck={false} aria-label={onBranch ? t('Search branches') : t('Search branches or enter a commit ID')} onChange={(e) => setQuery(e.target.value)} onKeyDown={searchKeys} />
      </div>
      <div className="wc-branches" role="listbox" aria-label={onBranch ? t('Branch') : t('Create from')}>
        {commit && (
          <button type="button" role="option" aria-selected={commit === props.value.commit} className={commit === props.value.commit ? 'on' : ''} onClick={() => pickCommit(commit)}>
            {t('Commit {id}', { id: commit })}
          </button>
        )}
        {found.map((b) => (
          <button key={b} type="button" role="option" aria-selected={b === chosen} className={b === chosen ? 'on' : ''} onClick={() => pick(b)}>
            {b === def && !onBranch ? t('{ref} (default)', { ref: b }) : b}
          </button>
        ))}
        {!commit && found.length === 0 && <p className="wc-hint">{props.points ? t('No branches found.') : t('Checking…')}</p>}
      </div>
        </>
      )}
      <label className="wc-field">
        <span className="wc-label">{t('GitHub issue or PR URL (optional)')}</span>
        <input
          value={props.value.githubLink ?? ''}
          aria-invalid={invalidLink || undefined}
          placeholder="https://github.com/…"
          inputMode="url"
          spellCheck={false}
          onChange={(event) => props.onChange({ ...props.value, githubLink: event.currentTarget.value })}
          onKeyDown={keep}
        />
      </label>
      {invalidLink && <p className="wc-hint">{t('Enter a GitHub issue or PR URL.')}</p>}
    </div>
  )
}

const PULL_REQUEST_STATES: Record<PullRequestToWorkOn['state'], string> = { open: 'Open for review', draft: 'Draft', merged: 'Merged', closed: 'Closed' }

/**
 * A GitHub pull request to work on, named by its number or its page (pasted, or `gh pr checkout`):
 * looked up as it is typed, and shown (its title, its state, its branch) before it is started on.
 */
function PullRequestChoice(props: { folder: string | undefined; text: string; onText: (text: string) => void; keep: (e: KeyboardEvent<HTMLInputElement>) => void }) {
  const { folder, text } = props
  const asked = pullRequestAsked(text)
  const [seen, setSeen] = useState<{ text: string; result: Awaited<ReturnType<typeof window.oyakata.worktreePullRequest>> } | null>(null)
  useEffect(() => {
    if (!folder || !pullRequestAsked(text)) return
    let live = true
    // Looked up once the typing stops for a moment.
    const timer = setTimeout(() => void window.oyakata.worktreePullRequest(folder, text).then((result) => live && setSeen({ text, result })), 300)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [folder, text])
  const result = seen?.text === text ? seen.result : null
  return (
    <>
      <p className="wc-hint">{t('Works on the pull request’s own branch, or for one from a fork, on a local branch named pr-<number>. The branch stays when the session is removed.')}</p>
      <label className="wc-field">
        <span className="wc-label">{t('Pull request')}</span>
        <input value={text} placeholder={t('#42 or its URL')} spellCheck={false} aria-label={t('Pull request number or URL')} onChange={(e) => props.onText(e.target.value)} onKeyDown={props.keep} />
      </label>
      <div className="wc-pull-request" aria-live="polite">
        {text.trim() === '' ? null : !asked ? (
          <p className="wc-hint">{t('Enter a pull request number (#42) or URL.')}</p>
        ) : !result ? (
          <p className="wc-hint">{t('Looking it up…')}</p>
        ) : result.ok ? (
          <>
            <p className="wc-pr-title">
              #{result.pullRequest.number} {seenText(result.pullRequest.title)}
            </p>
            <p className="wc-hint">
              {t(PULL_REQUEST_STATES[result.pullRequest.state])} ·{' '}
              {result.pullRequest.fork ? t('From a fork: on a branch of its own, {branch}', { branch: `pr-${result.pullRequest.number}` }) : result.pullRequest.branch}
            </p>
          </>
        ) : (
          <p className="wc-hint wc-error">{t(result.error)}</p>
        )}
      </div>
    </>
  )
}
