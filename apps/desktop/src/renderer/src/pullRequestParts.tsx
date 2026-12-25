// The commits of a pull request and the files it changes, as tabs of its view (checks.tsx):
// read from GitHub when the tab is first shown. A file's diff opens in place.

import { useEffect, useMemo, useRef, useState } from 'react'
import { parseUnifiedDiff, type PullRequest, type PullRequestFile } from '@oyakata/core'
import type { CommitsBetween, PullRequestPartsReply } from '../../shared/api'
import { stillViewed, viewedKey, viewedPatchHash, viewedSignature } from './changesViewed'
import { DiffView, type DiffLineNotes } from './chatDiff'
import { dateLocale, t } from './i18n'
import { viewedStore } from './viewedMarks'

/** Reads them once `wanted`, and again each time `round` changes; with `since`, only the files changed between two commits. */
export function useParts(root: string, number: number, part: 'commits' | 'files', wanted = true, round = 0, since?: CommitsBetween): PullRequestPartsReply | undefined {
  const [reply, setReply] = useState<PullRequestPartsReply>()
  const { from, to } = since ?? {}
  useEffect(() => {
    if (!wanted) return
    let live = true
    setReply(undefined)
    void window.oyakata.pullRequestParts(root, number, part, from && to ? { from, to } : undefined).then(
      (got) => { if (live) setReply(got) },
      () => { if (live) setReply({ ok: false, error: 'The GitHub request failed.' }) },
    )
    return () => { live = false }
  }, [root, number, part, wanted, round, from, to])
  return reply
}

/** There are more than were read: the pull request's page lists them all. */
function More({ pr }: { pr: PullRequest }) {
  return <p className="hint">
    {t('Only the first 100 are shown.')} <button type="button" className="link" onClick={() => window.open(pr.url)}>{t('Open on GitHub')}</button>
  </p>
}

export function PullRequestCommits({ root, pr }: { root: string; pr: PullRequest }) {
  const reply = useParts(root, pr.number, 'commits')
  if (!reply) return <p className="hint" role="status">{t('Loading…')}</p>
  if (!reply.ok) return <p className="hint" role="status">{t(reply.error)}</p>
  if (reply.part !== 'commits') return null
  if (!reply.commits.length) return <p className="hint" role="status">{t('No commits.')}</p>
  return <>
    <ul className="pr-commits">
      {reply.commits.map((c) => <li key={c.sha}>
        <button type="button" className="pr-commit-sha" title={t('Open this commit on GitHub')}
          onClick={() => window.open(`${pr.url}/commits/${c.sha}`)}>{c.sha.slice(0, 7)}</button>
        <span className="pr-commit-headline">{c.headline}</span>
        <span className="pr-commit-by">
          {c.author}{c.at && <> · <time dateTime={c.at}>{new Date(c.at).toLocaleString(dateLocale())}</time></>}
        </span>
      </li>)}
    </ul>
    {reply.more && <More pr={pr} />}
  </>
}

const FILE_STATUS_LABEL: Record<PullRequestFile['status'], string> = {
  added: 'Added', removed: 'Deleted', modified: 'Modified', renamed: 'Renamed', copied: 'Copied file', changed: 'Changed', unchanged: 'Unchanged',
}

/** The files of pull requests marked "viewed": on this computer only, GitHub is not told. */
const viewedFiles = viewedStore('oyakata.pullRequests.viewed')

/** The commit the person's last review is about, when the files are of a later one. `sent`: how many reviews went from here. */
function useReviewedBefore(root: string, pr: PullRequest, head: string | undefined, sent: number): string | undefined {
  const [reviewed, setReviewed] = useState<string>()
  const open = pr.state === 'open' || pr.state === 'draft'
  useEffect(() => {
    if (!open || !head) return
    let live = true
    void window.oyakata.pullRequestReviewView(root, pr.number, pr.url).then((view) => { if (live) setReviewed(view.ok ? view.reviewed : undefined) }, () => {})
    return () => { live = false }
  }, [root, pr.number, pr.url, open, head, sent])
  return reviewed !== head ? reviewed : undefined
}

type Notes = (path: string) => DiffLineNotes

/** The files a pull request changes: all of it, or what is new since the person's last review of it. */
export function PullRequestFiles({ root, reply, pr, notes, sent }: { root: string; reply: PullRequestPartsReply | undefined; pr: PullRequest; notes?: Notes; sent: number }) {
  const whole = reply?.ok && reply.part === 'files' ? reply : undefined
  const from = useReviewedBefore(root, pr, whole?.head, sent)
  const [since, setSince] = useState(false)
  const newer = since && from && whole?.head ? { from, to: whole.head } : undefined
  const part = useParts(root, pr.number, 'files', !!newer, 0, newer)
  const between = part?.ok && part.part === 'files' ? part : undefined
  // What another branch brought in is not the author's answer to the review.
  const shown = useMemo(() => {
    if (!between?.merged || !whole || whole.more) return part
    const own = new Set(whole.files.map((f) => f.path))
    return { ...between, files: between.files.filter((f) => own.has(f.path)) }
  }, [part, between, whole])
  // GitHub takes a comment only on a line of the whole diff.
  const lines = useMemo(() => new Map(!newer ? [] : whole?.files.map((f) => [f.path, new Set(f.patch ? parseUnifiedDiff(f.patch)?.lines.map((l) => l.newNo) : [])])), [!newer, whole])
  const rewritten = !!newer && !!between?.rewritten
  return <>
    {from && whole && <div className="project-prs-scopes pr-files-scopes" role="group" aria-label={t('Which changes')}>
      <button type="button" className="mini" aria-pressed={!since} onClick={() => setSince(false)}>{t('All changes')}</button>
      <button type="button" className="mini" aria-pressed={since} onClick={() => setSince(true)}>{t('Since your last review')}</button>
    </div>}
    {rewritten && <p className="hint" role="status">{t('The commit you reviewed is no longer in this branch, so all changes are shown.')}</p>}
    {newer && !rewritten
      ? <FileList key="since" reply={shown} whole={whole} pr={pr} notes={notes && ((path) => ({ ...notes(path), takes: (l) => !!lines.get(path)?.has(l.newNo) }))} />
      : <FileList key="all" reply={reply} whole={whole} pr={pr} notes={notes} />}
  </>
}

/** `whole`: all the pull request changes in its files, by which they are marked as viewed; `notes`: the comments of the person's review on a file's lines, when one can be written. */
function FileList({ reply, whole, pr, notes }: { reply: PullRequestPartsReply | undefined; whole: { files: PullRequestFile[] } | undefined; pr: PullRequest; notes?: Notes }) {
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set())
  const marks = viewedFiles.use()
  const files = reply?.ok && reply.part === 'files' ? reply.files : undefined
  // Known from the diffs (of a file without one, from its content), so a mark goes as soon as what a file changes is not what it was.
  const seen = useMemo(() => new Map(whole?.files.map((f) => [f.path, { file: f, key: viewedKey(pr.url, 'pull-request', f), sig: viewedSignature(f), lines: f.patch === undefined ? f.blob : viewedPatchHash(f.patch) }])), [whole, pr.url])
  const viewed = new Set(files?.map((f) => f.path).filter((path) => {
    const s = seen.get(path)
    return s && stillViewed(marks[s.key], s.file, s.lines)
  }))
  const list = useRef<HTMLUListElement>(null)
  const goTo = useRef<string | null>(null)
  useEffect(() => {
    if (goTo.current === null || !files) return
    const row = list.current?.children[files.findIndex((f) => f.path === goTo.current)]
    // All of it when there is room, its name in any case.
    row?.scrollIntoView({ block: 'nearest' })
    row?.firstElementChild?.scrollIntoView({ block: 'nearest' })
    goTo.current = null
  })
  if (!reply) return <p className="hint" role="status">{t('Loading…')}</p>
  if (!reply.ok) return <p className="hint" role="status">{t(reply.error)}</p>
  if (reply.part !== 'files') return null
  if (!reply.files.length) return <p className="hint" role="status">{t('No files changed.')}</p>
  const added = reply.files.reduce((n, f) => n + f.added, 0)
  const removed = reply.files.reduce((n, f) => n + f.removed, 0)
  const toggle = (path: string) => setOpen((had) => {
    const next = new Set(had)
    if (!next.delete(path)) next.add(path)
    return next
  })
  /** Marked while it is open, it folds, and the next one not viewed yet opens in its place. */
  const mark = (f: PullRequestFile) => {
    const { key, sig, lines } = seen.get(f.path)!
    if (viewed.has(f.path)) return viewedFiles.set(key, null)
    viewedFiles.set(key, lines === undefined ? { sig } : { sig, lines })
    if (!open.has(f.path)) return
    const next = reply.files.slice(reply.files.indexOf(f) + 1).find((x) => seen.has(x.path) && !viewed.has(x.path))
    setOpen((had) => new Set([...[...had].filter((path) => path !== f.path), ...(next ? [next.path] : [])]))
    goTo.current = next?.path ?? f.path
  }
  return <>
    <p className="hint">{t(reply.files.length === 1 ? '1 file' : '{n} files', { n: reply.files.length })} · <span className="pr-file-added">+{added}</span> <span className="pr-file-removed">−{removed}</span>
      {viewed.size > 0 && <span> · {t('{viewed} / {count} files viewed', { viewed: viewed.size, count: reply.files.length })}</span>}</p>
    <ul className="pr-files" ref={list}>
      {reply.files.map((f) => {
        const shown = open.has(f.path)
        const patch = shown && f.patch ? parseUnifiedDiff(f.patch) : null
        const isViewed = viewed.has(f.path)
        return <li key={f.path} className={isViewed ? 'viewed' : undefined}>
          <div className="pr-file-heading">
            <button type="button" className="pr-file-row" aria-expanded={shown} onClick={() => toggle(f.path)}>
              <span className="pr-file-twisty" aria-hidden="true">{shown ? '▾' : '▸'}</span>
              <span className="pr-file-path" title={f.oldPath ? `${f.oldPath} → ${f.path}` : f.path}>
                {f.oldPath ? `${f.oldPath} → ${f.path}` : f.path}
              </span>
              <span className="pr-file-status">{t(FILE_STATUS_LABEL[f.status])}</span>
              <span className="pr-file-added">+{f.added}</span>
              <span className="pr-file-removed">−{f.removed}</span>
            </button>
            {/* One the pull request no longer changes has no mark: there is nothing of it to view. */}
            {seen.has(f.path) && <input type="checkbox" className="changes-viewed" checked={isViewed} onChange={() => mark(f)}
              title={t(isViewed ? 'Remove the viewed mark' : 'Mark as viewed')}
              aria-label={t(isViewed ? 'Remove the viewed mark from {file}' : 'Mark {file} as viewed', { file: f.path })} />}
          </div>
          {shown && (patch ? <>
            <DiffView lines={patch.lines} notes={notes?.(f.path)} />
            {/* A very long diff is cut short: say so, so nothing seems missing without a word. */}
            {patch.lines.filter((l) => l.kind === 'add' || l.kind === 'del').length < patch.added + patch.removed &&
              <p className="hint">{t('The rest of this diff is on GitHub.')}</p>}
          </> : <p className="hint">{t('No diff to show here (a binary file, or one too large). Its page on GitHub shows it.')}</p>)}
        </li>
      })}
    </ul>
    {reply.more && <More pr={pr} />}
  </>
}
