// The commits of a pull request and the files it changes, as tabs of its view (checks.tsx):
// read from GitHub when the tab is first shown. A file's diff opens in place.

import { useEffect, useState } from 'react'
import { parseUnifiedDiff, type PullRequest, type PullRequestFile } from '@oyakata/core'
import type { PullRequestPartsReply } from '../../shared/api'
import { DiffView, type DiffLineNotes } from './chatDiff'
import { dateLocale, t } from './i18n'

/** Reads them once `wanted`, and again each time `round` changes. */
export function useParts(root: string, number: number, part: 'commits' | 'files', wanted = true, round = 0): PullRequestPartsReply | undefined {
  const [reply, setReply] = useState<PullRequestPartsReply>()
  useEffect(() => {
    if (!wanted) return
    let live = true
    setReply(undefined)
    void window.oyakata.pullRequestParts(root, number, part).then(
      (got) => { if (live) setReply(got) },
      () => { if (live) setReply({ ok: false, error: 'The GitHub request failed.' }) },
    )
    return () => { live = false }
  }, [root, number, part, wanted, round])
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

/** `notes`: the comments of the person's review on a file's lines, when one can be written. */
export function PullRequestFiles({ reply, pr, notes }: { reply: PullRequestPartsReply | undefined; pr: PullRequest; notes?: (path: string) => DiffLineNotes }) {
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set())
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
  return <>
    <p className="hint">{t(reply.files.length === 1 ? '1 file' : '{n} files', { n: reply.files.length })} · <span className="pr-file-added">+{added}</span> <span className="pr-file-removed">−{removed}</span></p>
    <ul className="pr-files">
      {reply.files.map((f) => {
        const shown = open.has(f.path)
        const patch = shown && f.patch ? parseUnifiedDiff(f.patch) : null
        return <li key={f.path}>
          <button type="button" className="pr-file-row" aria-expanded={shown} onClick={() => toggle(f.path)}>
            <span className="pr-file-twisty" aria-hidden="true">{shown ? '▾' : '▸'}</span>
            <span className="pr-file-path" title={f.oldPath ? `${f.oldPath} → ${f.path}` : f.path}>
              {f.oldPath ? `${f.oldPath} → ${f.path}` : f.path}
            </span>
            <span className="pr-file-status">{t(FILE_STATUS_LABEL[f.status])}</span>
            <span className="pr-file-added">+{f.added}</span>
            <span className="pr-file-removed">−{f.removed}</span>
          </button>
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
