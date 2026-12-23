// The person's own review of a pull request, in its view (checks.tsx): comments on lines of the files
// it changes, a few words on the whole, and what they make of it. Nothing is sent until they press
// the button under all of it; until then it is kept as a draft, also when the view is closed.

import { useEffect, useMemo, useRef, useState } from 'react'
import { parseUnifiedDiff, REVIEW_COMMENTS_MAX, REVIEW_TEXT_MAX, REVIEW_VERDICTS, reviewHasContent, type DiffLine, type PullRequest, type ReviewVerdict } from '@oyakata/core'
import type { PullRequestPartsReply, PullRequestReviewView } from '../../shared/api'
import type { DiffLineNotes } from './chatDiff'
import { NoteEditor } from './diffNotes'
import { t } from './i18n'
import { loadJson, saveJson } from './storage'

/** A comment on a line, with the line's words when it was written: how it is known that the line is still the same. */
interface DraftComment { id: string; path: string; line: number; text: string; body: string }
interface Draft { verdict: ReviewVerdict; body: string; comments: DraftComment[] }
const EMPTY: Draft = { verdict: 'comment', body: '', comments: [] }

const DRAFTS_KEY = 'oyakata.reviewDrafts'
/** Drafts of this many pull requests are kept; the one longest left goes first. */
const MOST_DRAFTS = 30
const drafts = (): Record<string, Draft> => {
  const kept = loadJson(DRAFTS_KEY)
  return kept && typeof kept === 'object' && !Array.isArray(kept) ? kept as Record<string, Draft> : {}
}
function readDraft(url: string): Draft {
  const d = drafts()[url] as Partial<Draft> | undefined
  return {
    verdict: REVIEW_VERDICTS.find((v) => v === d?.verdict) ?? 'comment',
    body: typeof d?.body === 'string' ? d.body : '',
    comments: Array.isArray(d?.comments) ? d.comments.filter((c) => typeof c?.path === 'string' && typeof c.line === 'number' && typeof c.text === 'string' && typeof c.body === 'string') : [],
  }
}
function keepDraft(url: string, draft: Draft): void {
  const { [url]: _was, ...others } = drafts()
  const empty = !draft.body && !draft.comments.length
  saveJson(DRAFTS_KEY, Object.fromEntries([...Object.entries(others).slice(empty ? 0 : 1 - MOST_DRAFTS), ...(empty ? [] : [[url, draft]])]))
}

export interface ReviewDraft extends Draft {
  change: (to: Partial<Draft>) => void
  clear: () => void
  notesOn: (path: string) => DiffLineNotes
}

/** The draft of the person's review of this pull request, and what shows of it on the lines of its files. */
export function useReviewDraft(url: string): ReviewDraft {
  const [draft, setDraft] = useState(() => readDraft(url))
  const [writing, setWriting] = useState<{ path: string; line: number }>()
  const change = (to: Partial<Draft>) => {
    const next = { ...draft, ...to }
    setDraft(next)
    keepDraft(url, next)
  }
  const notesOn = (path: string): DiffLineNotes => ({
    addLabel: (n) => t('Comment on line {n}', { n }),
    onAdd: (line) => { if (line.newNo !== undefined) setWriting({ path, line: line.newNo }) },
    under: (line: DiffLine) => {
      const here = draft.comments.filter((c) => c.path === path && c.line === line.newNo)
      const open = writing?.path === path && writing.line === line.newNo
      if (line.newNo === undefined || (!here.length && !open)) return null
      return <span className="diff-notes">
        {here.map((c) => <CommentCard key={c.id} comment={c} draft={draft} change={change} />)}
        {open && <NoteEditor label={t('Comment')} placeholder={t('A comment for your review')} saveLabel={t('Add to the review')}
          onSave={(body) => {
            change({ comments: [...draft.comments, { id: crypto.randomUUID(), path, line: line.newNo!, text: line.text, body: body.trim() }] })
            setWriting(undefined)
          }}
          onCancel={() => setWriting(undefined)} />}
      </span>
    },
  })
  return { ...draft, change, clear: () => change(EMPTY), notesOn }
}

/** A comment waiting to go with the review; in the form (`where`) with the line it is on. */
function CommentCard({ comment, draft, change, where, moved }: { comment: DraftComment; draft: Draft; change: ReviewDraft['change']; where?: boolean; moved?: boolean }) {
  const [editing, setEditing] = useState(false)
  if (editing) return <NoteEditor initial={comment.body} label={t('Comment')} placeholder={t('A comment for your review')} saveLabel={t('Save')}
    onSave={(body) => {
      change({ comments: draft.comments.map((c) => c.id === comment.id ? { ...c, body: body.trim() } : c) })
      setEditing(false)
    }}
    onCancel={() => setEditing(false)} />
  return <span className="diff-note">
    <span className="diff-note-head">
      <span className="diff-note-line">{where ? `${comment.path}:${comment.line}` : t('Not sent yet')}</span>
      <span className="diff-note-tools">
        <button type="button" className="mini" onClick={() => setEditing(true)}>{t('Edit')}</button>
        <button type="button" className="mini" onClick={() => change({ comments: draft.comments.filter((c) => c.id !== comment.id) })}>{t('Remove')}</button>
      </span>
    </span>
    {where && comment.text.trim() && <span className="diff-note-quote">{comment.text.trim()}</span>}
    <span className="diff-note-body">{comment.body}</span>
    {moved && <span className="pr-review-moved">{t('This line has changed since. Remove the comment, or write it again on the new line.')}</span>}
  </span>
}

const VERDICT_LABEL: Record<ReviewVerdict, string> = { comment: 'Comment', approve: 'Approve', 'request-changes': 'Request changes' }

export function ReviewForm({ root, pr, draft, files, onClose, onReadAgain, onSent }: {
  root: string
  pr: PullRequest
  draft: ReviewDraft
  /** The files as shown, once they were read: the review is about their commit. */
  files: PullRequestPartsReply | undefined
  onClose: () => void
  onReadAgain: () => void
  onSent: () => void
}) {
  const [view, setView] = useState<PullRequestReviewView>()
  const [round, setRound] = useState(0)
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  const words = useRef<HTMLTextAreaElement>(null)
  useEffect(() => { words.current?.focus() }, [])
  useEffect(() => {
    let live = true
    void window.oyakata.pullRequestReviewView(root, pr.number, pr.url).then(
      (got) => { if (live) setView(got) },
      () => { if (live) setView({ ok: false, error: 'The GitHub request failed.' }) },
    )
    return () => { live = false }
  }, [root, pr.number, pr.url, round])
  const read = files?.ok && files.part === 'files' ? files : undefined
  // The commit the person has seen: the one of the files, or the latest when they did not open them.
  const seen = read?.head ?? (view?.ok ? view.head : undefined)
  const newer = view?.ok && read?.head !== undefined && read.head !== view.head
  const lines = useMemo(() => read && new Map(read.files.map((f) => [f.path,
    new Map(f.patch ? (parseUnifiedDiff(f.patch)?.lines ?? []).flatMap((l) => l.newNo === undefined ? [] : [[l.newNo, l.text] as const]) : [])])), [read])
  const movedIds = new Set(lines ? draft.comments.filter((c) => lines.get(c.path)?.get(c.line) !== c.text).map((c) => c.id) : [])
  const own = view?.ok && view.own
  const verdict = own ? 'comment' : draft.verdict
  const ready = view?.ok && seen && !newer && !movedIds.size && (!draft.comments.length || !!read) && reviewHasContent({ ...draft, verdict }) && draft.comments.length <= REVIEW_COMMENTS_MAX
  const send = async () => {
    if (!ready || sending) return
    setSending(true)
    setError('')
    const reply = await window.oyakata.submitPullRequestReview(root, pr.number, pr.url, view.login,
      { verdict, body: draft.body, comments: draft.comments.map(({ path, line, body }) => ({ path, line, body })), head: seen })
      .catch(() => ({ ok: false as const, error: 'The GitHub request failed.', said: undefined, moved: undefined }))
    setSending(false)
    if (reply.ok) {
      draft.clear()
      onSent()
      return
    }
    setError(t(reply.error, { said: reply.said ?? '' }))
    if (reply.moved) setRound((n) => n + 1)
  }
  return <section className="pr-review" aria-label={t('Your review')}>
    <textarea ref={words} rows={3} dir="auto" maxLength={REVIEW_TEXT_MAX} value={draft.body} disabled={sending}
      aria-label={t('What you think of the whole')} placeholder={t('What you think of the whole')}
      onChange={(event) => draft.change({ body: event.currentTarget.value })} />
    {draft.comments.length > 0
      ? <div className="pr-review-comments" role="group" aria-label={t('Comments on lines')}>
        {draft.comments.map((c) => <CommentCard key={c.id} comment={c} draft={draft} change={draft.change} where moved={movedIds.has(c.id)} />)}
      </div>
      : <p className="hint">{t('To comment on a line, open a file under Files changed and press the + beside the line.')}</p>}
    <fieldset className="pr-review-verdict" disabled={sending} aria-label={t('What the review says')}>
      {REVIEW_VERDICTS.map((v) => <label key={v}>
        <input type="radio" name="review-verdict" value={v} checked={verdict === v} disabled={own && v !== 'comment'} onChange={() => draft.change({ verdict: v })} />
        {t(VERDICT_LABEL[v])}
      </label>)}
    </fieldset>
    {own && <p className="hint">{t('This is your own pull request: GitHub takes only comments on it from you.')}</p>}
    {newer ? <div role="alert">
      <p>{t('The pull request has new commits. Look at them before you send your review.')}</p>
      <button type="button" className="mini" onClick={() => { setError(''); setRound((n) => n + 1); onReadAgain() }}>{t('Show the latest changes')}</button>
    </div> : error && <p role="alert">{error}</p>}
    {files && !files.ok && draft.comments.length > 0 && <div role="alert">
      <p>{t(files.error)}</p>
      <button type="button" className="mini" onClick={onReadAgain}>{t('Try again')}</button>
    </div>}
    <p className="hint" role="status">{!view ? t('Reading the GitHub account…') : view.ok ? t('This will be posted to GitHub as @{login} using gh.', { login: view.login }) : t(view.error)}</p>
    <div className="pr-land-actions">
      <button type="button" className="primary" disabled={!ready || sending} onClick={() => void send()}>{sending ? t('Sending…') : t('Submit review')}</button>
      <button type="button" className="mini" disabled={sending} onClick={onClose}>{t('Close')}</button>
      {view && !view.ok && <button type="button" className="mini" onClick={() => { setView(undefined); setRound((n) => n + 1) }}>{t('Try again')}</button>}
    </div>
  </section>
}
