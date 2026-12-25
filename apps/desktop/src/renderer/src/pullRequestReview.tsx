// The person's own review of a pull request, in its view (checks.tsx): comments on lines of the files
// it changes, a few words on the whole, and what they make of it. Nothing is sent until they press
// the button under all of it; until then it is kept as a draft, with what is still in a comment's box,
// also when the view is closed.

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { parseUnifiedDiff, REVIEW_COMMENTS_MAX, REVIEW_TEXT_MAX, REVIEW_VERDICTS, reviewHasContent, suggestionFor, type DiffLine, type PullRequest } from '@oyakata/core'
import type { PullRequestPartsReply, PullRequestReviewView } from '../../shared/api'
import type { DiffLineNotes } from './chatDiff'
import { NoteEditor } from './diffNotes'
import { t } from './i18n'
import { afterReviewSent, hasWords, movedTo, onLines, placeOf, sameLines, type Draft, type DraftComment, type Unsaved } from './reviewDraft'
import { VERDICT_LABEL } from './reviewState'
import { loadJson, saveJson } from './storage'

const DRAFTS_KEY = 'oyakata.reviewDrafts'
/** Drafts of this many pull requests are kept; the one longest left goes first. */
const MOST_DRAFTS = 30
const drafts = (): Record<string, Draft> => {
  const kept = loadJson(DRAFTS_KEY)
  return kept && typeof kept === 'object' && !Array.isArray(kept) ? kept as Record<string, Draft> : {}
}
function readDraft(url: string): Draft {
  const d = drafts()[url] as Partial<Draft> | undefined
  const read = <T extends DraftComment>(list: T[] | undefined): T[] =>
    Array.isArray(list) ? list.filter((c) => typeof c?.id === 'string' && typeof c.path === 'string' && typeof c.line === 'number' && (c.start === undefined || typeof c.start === 'number') && typeof c.text === 'string' && typeof c.body === 'string') : []
  const comments = read(d?.comments)
  return {
    verdict: REVIEW_VERDICTS.find((v) => v === d?.verdict) ?? 'comment',
    body: typeof d?.body === 'string' ? d.body : '',
    comments,
    unsaved: read(d?.unsaved).filter((u) => u.of === undefined || comments.some((c) => c.id === u.of)),
  }
}
function keepDraft(url: string, draft: Draft): void {
  const { [url]: _was, ...others } = drafts()
  const unsaved = draft.unsaved.filter((u) => hasWords(draft, u))
  const empty = !draft.body && !draft.comments.length && !unsaved.length
  saveJson(DRAFTS_KEY, Object.fromEntries([...Object.entries(others).slice(empty ? 0 : 1 - MOST_DRAFTS), ...(empty ? [] : [[url, { ...draft, unsaved }]])]))
}

/**
 * A pull request's draft in this window, and whether it is on its way. Here and not in the view: one
 * closed and opened again while the review is being sent must not show it as still to send.
 */
interface Held { draft: Draft; sending: boolean; sent: number }
const held = new Map<string, Held>()
const followers = new Set<() => void>()
const heldFor = (url: string): Held => {
  let h = held.get(url)
  if (!h) held.set(url, h = { draft: readDraft(url), sending: false, sent: 0 })
  return h
}
function hold(url: string, to: Partial<Held>): void {
  const next = { ...heldFor(url), ...to }
  held.set(url, next)
  if (to.draft) keepDraft(url, next.draft)
  for (const follow of followers) follow()
}
// Another window changed a draft, or sent it: shown here too. Left as it was, this one's would be kept
// over it at the next key, or sent a second time. A box open here with nothing in it stays open.
window.addEventListener('storage', (e) => {
  if (e.key !== DRAFTS_KEY && e.key !== null) return
  for (const [url, h] of held) {
    const read = readDraft(url)
    const open = h.draft.unsaved.filter((u) => !hasWords(h.draft, u) && !read.unsaved.some((r) => r.id === u.id) && (!u.of || read.comments.some((c) => c.id === u.of)))
    held.set(url, { ...h, draft: { ...read, unsaved: [...read.unsaved, ...open] } })
  }
  for (const follow of followers) follow()
})
const changeDraft = (url: string, to: (draft: Draft) => Partial<Draft>): void => {
  const { draft } = heldFor(url)
  hold(url, { draft: { ...draft, ...to(draft) } })
}
/** Keeps what is in a comment's box as it is written. */
const keepUnsaved = (url: string, u: Unsaved) => changeDraft(url, ({ unsaved }) =>
  ({ unsaved: unsaved.some((x) => x.id === u.id) ? unsaved.map((x) => x.id === u.id ? u : x) : [...unsaved, u] }))
const dropUnsaved = (url: string, id: string) => changeDraft(url, ({ unsaved }) => ({ unsaved: unsaved.filter((u) => u.id !== id) }))
/** Puts it in the review. */
const saveUnsaved = (url: string, { of, ...comment }: Unsaved) => changeDraft(url, ({ comments, unsaved }) => ({
  comments: of ? comments.map((c) => c.id === of ? { ...c, body: comment.body.trim() } : c) : [...comments, { ...comment, body: comment.body.trim() }],
  unsaved: unsaved.filter((u) => u.id !== comment.id),
}))
const follow = (listener: () => void) => {
  followers.add(listener)
  return () => { followers.delete(listener) }
}
/** How many reviews went from this window since it opened, of whichever pull request: a list of those waiting for one is read again. */
export const useReviewsSent = (): number => useSyncExternalStore(follow, () => [...held.values()].reduce((n, h) => n + h.sent, 0))
/** What was sent goes from the draft; a comment added or changed meanwhile stays, for the next review. */
function dropSent(url: string, was: Draft, stored: string | undefined): void {
  const { draft, sent } = heldFor(url)
  // The other window's write may already be visible before its storage event arrives.
  const latest = drafts()[url]
  const current = latest && JSON.stringify(latest) !== stored ? readDraft(url) : draft
  hold(url, { draft: afterReviewSent(current, was), sent: sent + 1 })
}

export interface ReviewDraft extends Draft {
  /** It is being sent now. */
  sending: boolean
  /** The comments still being written: the review waits for them, or it would go without. */
  writing: Unsaved[]
  /** How many reviews of this pull request went since the window opened. */
  sent: number
  change: (to: Partial<Draft>) => void
  /** Sends what the draft says now with `submit`, and takes it out of the draft once it went. */
  send: <T extends { ok: boolean }>(submit: (draft: Draft) => Promise<T>) => Promise<T>
  notesOn: (path: string) => DiffLineNotes
}

/** The draft of the person's review of this pull request, and what shows of it on the lines of its files. */
export function useReviewDraft(url: string): ReviewDraft {
  const { draft, sending, sent } = useSyncExternalStore(follow, () => heldFor(url))
  const change = (to: Partial<Draft>) => changeDraft(url, () => to)
  const send: ReviewDraft['send'] = async (submit) => {
    const was = heldFor(url).draft
    const stored = JSON.stringify(drafts()[url])
    hold(url, { sending: true })
    try {
      const reply = await submit(was)
      if (reply.ok) dropSent(url, was, stored)
      return reply
    } finally {
      hold(url, { sending: false })
    }
  }
  /** A comment begun on these lines; with `more`, the one being written in the file is on them now. */
  const begin = (path: string, lines: readonly DiffLine[], more = false) => {
    if (lines[0]?.newNo === undefined) return
    const to = onLines(path, lines)
    const { unsaved } = heldFor(url).draft
    if (unsaved.some((u) => !u.of && placeOf(u) === placeOf(to))) return
    const writing = more && unsaved.findLast((u) => !u.of && u.path === path)
    // An empty box moves to the lines; one with words in it stays where it is.
    changeDraft(url, () => ({ unsaved: writing ? unsaved.map((u) => u === writing ? movedTo(u, to) : u)
      : [...unsaved.filter((u) => u.of || u.body.trim()), { id: crypto.randomUUID(), ...to, body: '' }] }))
  }
  const notesOn = (path: string): DiffLineNotes => ({
    addLabel: (n) => t('Comment on line {n}', { n }),
    onAdd: (line) => begin(path, [line]),
    several: {
      title: (n) => t('Comment on line {n} (drag for several lines)', { n }),
      onAdd: (lines, more) => begin(path, lines, more),
      writing: () => {
        const u = heldFor(url).draft.unsaved.findLast((u) => !u.of && u.path === path)
        return u && { start: u.start ?? u.line, line: u.line }
      },
      chosen: ({ newNo: n }) => n !== undefined && draft.unsaved.some((u) => !u.of && u.path === path && u.start !== undefined && u.start <= n && n <= u.line),
    },
    under: (line: DiffLine) => {
      const here = draft.comments.filter((c) => c.path === path && c.line === line.newNo)
      const open = draft.unsaved.filter((u) => !u.of && u.path === path && u.line === line.newNo)
      if (line.newNo === undefined || (!here.length && !open.length)) return null
      return <span className="diff-notes">
        {here.map((c) => <CommentCard key={c.id} url={url} comment={c} draft={draft} sending={sending} />)}
        {open.map((u) => <CommentBox key={`${u.id}:${placeOf(u)}`} url={url} unsaved={u} />)}
      </span>
    },
  })
  return { ...draft, sending, sent, writing: draft.unsaved.filter((u) => hasWords(draft, u)), change, send, notesOn }
}

/** The lines a comment is on, when they are several. */
const severalLines = ({ start, line }: DraftComment) => start === undefined ? undefined : t('Lines {from} to {to}', { from: start, to: line })
/** Their words, as they show in the form: a block keeps the shape it has. */
const quoted = ({ start, text }: DraftComment) => start === undefined ? text.trim() : text.trimEnd()

/** The box a comment is written in. */
function CommentBox({ url, unsaved, onDone }: { url: string; unsaved: Unsaved; onDone?: () => void }) {
  return <NoteEditor where={severalLines(unsaved)} insert={{ label: t('Add a suggestion'), text: suggestionFor(unsaved.text) }} initial={unsaved.body} label={t('Comment')} placeholder={t('A comment for your review')} saveLabel={t(unsaved.of ? 'Save' : 'Add to the review')}
    onChange={(body) => keepUnsaved(url, { ...unsaved, body })}
    onSave={(body) => {
      saveUnsaved(url, { ...unsaved, body })
      onDone?.()
    }}
    onCancel={() => {
      dropUnsaved(url, unsaved.id)
      onDone?.()
    }} />
}

/** What can be done with a comment still being written where its box is not open. */
function UnsavedButtons({ url, unsaved, sending }: { url: string; unsaved: Unsaved; sending: boolean }) {
  return <>
    <button type="button" className="mini" disabled={sending || !unsaved.body.trim()} onClick={() => saveUnsaved(url, unsaved)}>{t(unsaved.of ? 'Save' : 'Add to the review')}</button>
    <button type="button" className="mini" onClick={() => dropUnsaved(url, unsaved.id)}>{t('Cancel')}</button>
  </>
}

/** A new comment still being written, in the form: the file with its box may be closed. */
function UnsavedCard({ url, unsaved, sending }: { url: string; unsaved: Unsaved; sending: boolean }) {
  return <span className="diff-note">
    <span className="diff-note-head">
      <span className="diff-note-line">{placeOf(unsaved)} · {t('Still being written')}</span>
      <span className="diff-note-tools"><UnsavedButtons url={url} unsaved={unsaved} sending={sending} /></span>
    </span>
    {quoted(unsaved) && <span className="diff-note-quote">{quoted(unsaved)}</span>}
    <span className="diff-note-body">{unsaved.body}</span>
  </span>
}

/** A comment waiting to go with the review; in the form (`where`) with the line it is on. */
function CommentCard({ url, comment, draft, sending, where, moved }: { url: string; comment: DraftComment; draft: Draft; sending: boolean; where?: boolean; moved?: boolean }) {
  const [editing, setEditing] = useState(false)
  const kept = draft.unsaved.find((u) => u.of === comment.id)
  const unsaved = kept && hasWords(draft, kept) ? kept : undefined
  // Saved or given up where the same comment shows in the other place: the box here goes too.
  const had = useRef(false)
  useEffect(() => {
    if (had.current && !kept) setEditing(false)
    had.current = !!kept
  }, [kept])
  if (editing && !sending) return <CommentBox url={url} unsaved={kept ?? { ...comment, id: `edit-${comment.id}`, of: comment.id }} onDone={() => setEditing(false)} />
  return <span className="diff-note">
    <span className="diff-note-head">
      <span className="diff-note-line">{[where ? placeOf(comment) : severalLines(comment), unsaved ? t('Still being written') : !where && t('Not sent yet')].filter(Boolean).join(' · ')}</span>
      <span className="diff-note-tools">
        <button type="button" className="mini" disabled={sending} onClick={() => setEditing(true)}>{t('Edit')}</button>
        {unsaved ? <UnsavedButtons url={url} unsaved={unsaved} sending={sending} />
          : <button type="button" className="mini" disabled={sending} onClick={() => changeDraft(url, ({ comments, unsaved }) => ({ comments: comments.filter((c) => c.id !== comment.id), unsaved: unsaved.filter((u) => u.of !== comment.id) }))}>{t('Remove')}</button>}
      </span>
    </span>
    {where && quoted(comment) && <span className="diff-note-quote">{quoted(comment)}</span>}
    <span className="diff-note-body">{(unsaved ?? comment).body}</span>
    {moved && <span className="pr-review-moved">{t(comment.start === undefined ? 'This line has changed since. Remove the comment, or write it again on the new line.' : 'These lines have changed since. Remove the comment, or write it again on the new lines.')}</span>}
  </span>
}

export function ReviewForm({ root, pr, draft, files, onClose, onReadAgain, onReviewed }: {
  root: string
  pr: PullRequest
  draft: ReviewDraft
  /** The files as shown, once they were read: the review is about their commit. */
  files: PullRequestPartsReply | undefined
  onClose: () => void
  onReadAgain: () => void
  /** Once it is sent: the commit it is about. */
  onReviewed: (head: string) => void
}) {
  const [view, setView] = useState<PullRequestReviewView>()
  const [round, setRound] = useState(0)
  // The latest commit when the form was opened, or when the latest changes were last asked for.
  const [opened, setOpened] = useState<string>()
  const { sending } = draft
  const [error, setError] = useState('')
  const words = useRef<HTMLTextAreaElement>(null)
  useEffect(() => { words.current?.focus() }, [])
  useEffect(() => {
    let live = true
    void window.oyakata.pullRequestReviewView(root, pr.number, pr.url).then(
      (got) => {
        if (!live) return
        setView(got)
        if (got.ok) setOpened((was) => was ?? got.head)
      },
      () => { if (live) setView({ ok: false, error: 'The GitHub request failed.' }) },
    )
    return () => { live = false }
  }, [root, pr.number, pr.url, round])
  const read = files?.ok && files.part === 'files' ? files : undefined
  // The commit the person has seen: the one of the files, or the latest then when they did not open them.
  const seen = read?.head ?? opened
  const newer = view?.ok && seen !== undefined && seen !== view.head
  const lines = useMemo(() => read && new Map(read.files.map((f) => [f.path,
    new Map(f.patch ? (parseUnifiedDiff(f.patch)?.lines ?? []).flatMap((l) => l.newNo === undefined ? [] : [[l.newNo, l.text] as const]) : [])])), [read])
  const movedIds = new Set(lines ? draft.comments.filter((c) => !sameLines(c, lines.get(c.path))).map((c) => c.id) : [])
  const added = draft.writing.filter((u) => !u.of)
  const own = view?.ok && view.own
  const verdict = own ? 'comment' : draft.verdict
  const ready = !draft.writing.length && view?.ok && seen && !newer && !movedIds.size && (!draft.comments.length || !!read) && reviewHasContent({ ...draft, verdict }) && draft.comments.length <= REVIEW_COMMENTS_MAX
  const send = async () => {
    if (!ready || sending) return
    setError('')
    const reply = await draft.send(({ body, comments }) => window.oyakata.submitPullRequestReview(root, pr.number, pr.url, view.login,
      { verdict, body, comments: comments.map(({ path, start, line, body }) => ({ path, start, line, body })), head: seen })
      .catch(() => ({ ok: false as const, error: 'The GitHub request failed.', said: undefined, moved: undefined })))
    if (reply.ok) return onReviewed(seen)
    setError(t(reply.error, { said: reply.said ?? '' }))
    if (reply.moved) setRound((n) => n + 1)
  }
  return <section className="pr-review" aria-label={t('Your review')}>
    <textarea ref={words} rows={3} dir="auto" maxLength={REVIEW_TEXT_MAX} value={draft.body} disabled={sending}
      aria-label={t('What you think of the whole')} placeholder={t('What you think of the whole')}
      onChange={(event) => draft.change({ body: event.currentTarget.value })} />
    {draft.comments.length > 0 || added.length > 0
      ? <div className="pr-review-comments" role="group" aria-label={t('Comments on lines')}>
        {draft.comments.map((c) => <CommentCard key={c.id} url={pr.url} comment={c} draft={draft} sending={sending} where moved={movedIds.has(c.id)} />)}
        {added.map((u) => <UnsavedCard key={u.id} url={pr.url} unsaved={u} sending={sending} />)}
      </div>
      : <p className="hint">{t('To comment on a line, open a file under Files changed and press the + beside the line, or drag it over several lines.')}</p>}
    <fieldset className="pr-review-verdict" disabled={sending} aria-label={t('What the review says')}>
      {REVIEW_VERDICTS.map((v) => <label key={v}>
        <input type="radio" name="review-verdict" value={v} checked={verdict === v} disabled={own && v !== 'comment'} onChange={() => draft.change({ verdict: v })} />
        {t(VERDICT_LABEL[v])}
      </label>)}
    </fieldset>
    {own && <p className="hint">{t('This is your own pull request: GitHub takes only comments on it from you.')}</p>}
    {newer ? <div role="alert">
      <p>{t('The pull request has new commits. Look at them before you send your review.')}</p>
      <button type="button" className="mini" onClick={() => { setError(''); setOpened(undefined); setRound((n) => n + 1); onReadAgain() }}>{t('Show the latest changes')}</button>
    </div> : error && <p role="alert">{error}</p>}
    {files && !files.ok && draft.comments.length > 0 && <div role="alert">
      <p>{t(files.error)}</p>
      <button type="button" className="mini" onClick={onReadAgain}>{t('Try again')}</button>
    </div>}
    <p className="hint" role="status">{!view ? t('Reading the GitHub account…') : view.ok ? t('This will be posted to GitHub as @{login} using gh.', { login: view.login }) : t(view.error)}</p>
    {draft.writing.length > 0 && !sending && <p className="hint" role="status">{t('A comment is still being written. Save or cancel it to send the review.')}</p>}
    <div className="pr-land-actions">
      <button type="button" className="primary" disabled={!ready || sending} onClick={() => void send()}>{sending ? t('Sending…') : t('Submit review')}</button>
      <button type="button" className="mini" disabled={sending} onClick={onClose}>{t('Close')}</button>
      {view && !view.ok && <button type="button" className="mini" onClick={() => { setView(undefined); setRound((n) => n + 1) }}>{t('Try again')}</button>}
    </div>
  </section>
}
