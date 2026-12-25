// What a session has changed, on the phone's page: a line above its chat says how much, and opens
// the list of files; a file opens its diff, as the Changes panel on the computer shows it
// (changes.tsx). Both lie over the chat, which stays where it was: looked at before
// answering a prompt there, it is one step back.
//
// Only the file opened is sent, since the relay carries small pieces (see relay.ts in @oyakata/core).

import { useCallback, useEffect, useRef, useState } from 'react'
import { mobileActivityPath, mobileChangesPath, phonePathHidden, type MobileCommitWhy, type BranchFile, type ChangeGroup, type MobileActivity, type MobileChanges, type MobileChecks, type MobileFileAsk, type MobileFileDiff, type MobilePull, type MobileSession } from '@oyakata/core'
import { DiffView } from '../chatDiff'
import { t } from '../i18n'
import { PULL_REQUEST_STATE_LABEL, reviewStateText } from '../reviewState'
import { agoText } from '../usage'
import { commitPhoneChanges, phoneHas, readFromComputer } from './bridge'
import { CommentForm } from './phoneComments'
import { PhoneNewPull } from './phoneNewPull'
import { Over } from './phoneOver'
import { checksText, PhoneMerge } from './phonePull'
import { PhoneReview } from './phoneReview'
import { PhonePush } from './phonePush'
import { ReviewWords } from '../reviewWords'
import { OthersWords } from '../othersWords'
import { hasSidebarDraft, useSidebarDraft } from './sidebarDraft'
import './phoneChanges.css'

/** Asks for a session's changes, or with `file` the diff of that one (`anew`: see mobileChangesPath); undefined when the computer did not answer. */
const ask = (sessionId: string, file?: MobileFileAsk, anew?: boolean) =>
  readFromComputer(mobileChangesPath(sessionId, file, anew)) as Promise<{ changes?: MobileChanges; pull?: MobilePull; checks?: MobileChecks; unsent?: number; noOrigin?: true; canMake?: true; committed?: string; diff?: MobileFileDiff | null } | undefined>

/** The line above a session's chat, with what it opens. Nothing while the folder has no changes and its branch no open pull request (or it is in no repository). */
export function PhoneChanges(props: { session: MobileSession }) {
  const { id, status, machine } = props.session
  const [changes, setChanges] = useState<MobileChanges | null>(null)
  const [checks, setChecks] = useState<MobileChecks>()
  const [pull, setPull] = useState<MobilePull>()
  const [looking, setLooking] = useState(false)
  const [failed, setFailed] = useState(false)
  const [open, setOpen] = useState(false)
  /** How often the person asked for all to be read again. */
  const [asked, setAsked] = useState(0)
  const [file, setFile] = useState<MobileFileAsk | null>(null)
  /** The screen over the list for its pull request. */
  const [acting, setActing] = useState<{ act: 'merge' | 'review'; pull: MobilePull } | { act: 'new' } | null>(null)
  // That its pull request was made from here, said over it.
  const [made, setMade] = useState(false)
  // That the last commit was made, or that no answer came: kept here, as once all is committed the
  // box that asked is gone. Why one failed stays in the box.
  const [commitSaid, setCommitSaid] = useState<'' | 'made' | 'unanswered'>('')
  // The stamp of the commit no answer came for: the computer says when that one was made.
  const lost = useRef('')
  // What is committed and not pushed, and whether there is an address to push it to.
  const [toPush, setToPush] = useState<{ unsent?: number; noOrigin?: true; canMake?: true }>({})
  const [pushing, setPushing] = useState(false)

  // One look at a time; asked again meanwhile, one more after it. `anew`: after what the computer holds,
  // the pull request and its checks as they are on GitHub now, which takes longer.
  const turn = useRef({ busy: false, again: false, anew: false, gone: false })
  const look = useCallback(async (anew = false) => {
    const now = turn.current
    now.anew ||= anew && !machine
    if (now.busy) {
      now.again = true
      return
    }
    now.busy = true
    setLooking(true)
    let anewNext = false
    do {
      now.again = false
      const answer = await ask(id, undefined, anewNext)
      if (now.gone) return
      // GitHub not told of in time is no failure: what the computer holds was just shown.
      if (anewNext && !answer?.changes) {
        anewNext = false
        continue
      }
      if (answer?.changes) {
        setChanges(answer.changes)
        setToPush({ unsent: answer.unsent, noOrigin: answer.noOrigin, canMake: answer.canMake })
        setChecks(answer.checks)
        if (answer.committed && answer.committed === lost.current) setCommitSaid((said) => (said === 'unanswered' ? 'made' : said))
        // An older computer names it only with its checks.
        setPull(answer.pull ?? answer.checks)
      }
      setFailed(!answer?.changes)
      anewNext = now.anew && !!answer?.changes
      now.anew = false
    } while (now.again || anewNext)
    now.busy = false
    setLooking(false)
  }, [id, machine])
  useEffect(() => {
    const mine = { busy: false, again: false, anew: false, gone: false }
    turn.current = mine
    return () => {
      mine.gone = true
    }
  }, [])
  // Looked at when the chat opens, each time its agent starts, stops or asks, and when the page is back.
  // Another machine is asked only while they are open.
  const looks = !machine || open
  useEffect(() => {
    if (looks) void look()
  }, [look, looks, status])
  useEffect(() => {
    if (!looks) return
    const back = () => {
      if (!document.hidden) void look()
    }
    document.addEventListener('visibilitychange', back)
    return () => document.removeEventListener('visibilitychange', back)
  }, [look, looks])

  useEffect(() => {
    if (!open) return
    const back = () => {
      if (acting) setActing(null)
      else if (pushing) {
        setPushing(false)
        setCommitSaid('')
        void look()
      } else if (acting) setActing(null)
      else if (file) setFile(null)
      else setOpen(false)
    }
    window.addEventListener('popstate', back)
    return () => window.removeEventListener('popstate', back)
  }, [open, file, acting, pushing, look])

  const files = changes?.total.files ?? 0
  const uncommitted = changes ? changes.uncommitted.length + changes.unlisted.uncommitted : 0
  const toCommit = changes ? changes.uncommitted.filter((f) => !f.insideOnly).length : 0
  const unsent = phoneHas('git-push') ? (toPush.unsent ?? 0) : 0
  const said = commitSaid === 'unanswered' ? t(COMMIT_WHY.unanswered)
    : !commitSaid ? ''
    : phoneHas('git-push') && toPush.noOrigin ? t('Committed. There is nowhere to push it: set origin on the computer.')
    : phoneHas('git-push') && (looking || unsent) ? t('Committed.')
    : t('Committed. Push it from the computer.')
  const canMake = phoneHas('new-pull') && !!toPush.canMake && !pull
  /** Over the list; in place of the push that led to it. */
  const openNewPull = () => {
    history[pushing ? 'replaceState' : 'pushState']({ changes: id, act: 'new' }, '')
    setPushing(false)
    setCommitSaid('')
    setActing({ act: 'new' })
  }
  const openPush = () => {
    history.pushState({ changes: id, push: true }, '')
    setPushing(true)
  }
  // With no file changed, one still open is worth the line; one merged or closed is only named inside.
  const named = !files && pull && pull.state !== 'merged' && pull.state !== 'closed' ? pull : undefined
  // Merged, with nothing left to commit or push: that says more than how much was changed.
  const merged = files && pull?.state === 'merged' && !uncommitted && !toPush.unsent ? pull : undefined
  if (!open && !files && !named && !machine) return null
  return (
    <>
      {machine ? (
        <button type="button" className="phone-changes" onClick={() => {
          history.pushState({ changes: id }, '')
          setOpen(true)
        }}>
          <span>{t('Changes on {machine}', { machine })}</span>
          <span className="phone-changes-open" aria-hidden="true">›</span>
        </button>
      ) : changes && (!!files || named) && (
        <button type="button" className="phone-changes" onClick={() => {
          history.pushState({ changes: id }, '')
          setOpen(true)
          setCommitSaid('')
          void look(true)
        }}>
          <span>{merged ? `${t('Pull request #{number}', { number: String(merged.number) })} ${t(PULL_REQUEST_STATE_LABEL.merged)}` : named ? t('Pull request #{number}', { number: String(named.number) }) : t(files === 1 ? '1 changed file' : '{n} changed files', { n: files })}</span>
          {!!files && !merged && <LineCounts {...changes.total} />}
          <span className="phone-changes-open" aria-hidden="true">›</span>
        </button>
      )}
      {open && (
        <Over title={t('Changes')} detail={props.session.title} inert={!!file || !!acting || pushing} right={
          <button type="button" className="phone-new" disabled={looking} onClick={() => { setAsked((n) => n + 1); setMade(false); void look(true) }}>{looking ? t('Refreshing…') : t('Refresh')}</button>
        }>
          <div className="phone-files">
            {changes?.untrusted && <p className="phone-note" role="status">{t('Some changes are not shown until this folder is trusted. Start a chat in it and trust it.')}</p>}
            {!changes && !failed && <p className="phone-note" role="status">{t('Loading…')}</p>}
            {changes?.apart && !failed && <p className="phone-note" role="status">{t('That machine is not connected.')}</p>}
            {(failed || (changes?.unread && !changes.untrusted && !changes.apart)) && <p className="phone-note" role="status">{t('The changes could not be read from the computer.')}</p>}
            {unsent > 0 && commitSaid !== 'made' && (
              <p className="phone-unpushed">
                <span>{t('Commits not pushed: {n}', { n: unsent })}</span>
                <button type="button" className="phone-new" onClick={openPush}>{t('Push…')}</button>
              </p>
            )}
            {canMake && (
              <p className="phone-unpushed">
                <span>{t('No pull request yet')}</span>
                <button type="button" className="phone-new" onClick={openNewPull}>{t('Create pull request…')}</button>
              </p>
            )}
            {pull && <PullRequest key={pull.number} pull={pull} made={made} checks={checks} sessionId={id} asked={asked} onAct={(act) => {
              history.pushState({ changes: id, act }, '')
              setActing({ act, pull })
            }} />}
            {changes && !changes.total.files && !changes.unread && !changes.untrusted && <p className="phone-note">{t(changes.outside ? 'This folder is not in a Git repository, so it has no changes to show.' : 'No changes')}</p>}
            {changes && (['uncommitted', 'committed'] as const).map((group) => (
              <FileGroup key={group} group={group} changes={changes} onOpen={(chosen) => {
                history.pushState({ changes: id, file: chosen.path }, '')
                setFile(chosen)
              }} />
            ))}
            {changes && toCommit > 0 && changes.stamp && phoneHas('commit')
              ? <CommitBox sessionId={id} stamp={changes.stamp} count={toCommit} note={said} onNote={(note, stamp = '') => { lost.current = stamp; setCommitSaid(note) }} onDone={() => void look()} />
              : said && <p className="phone-note" role="status">{said}</p>}
            {commitSaid === 'made' && unsent > 0 && <button type="button" className="phone-new phone-push-next" onClick={openPush}>{t('Push…')}</button>}
            {machine && <p className="phone-note">{t('To commit, or to see the pull request, use the computer.')}</p>}
          </div>
        </Over>
      )}
      {open && acting?.act === 'merge' && <PhoneMerge sessionId={id} pull={acting.pull} onChanged={() => void look()} />}
      {open && acting?.act === 'review' && <PhoneReview sessionId={id} pull={acting.pull} onChanged={() => setAsked((n) => n + 1)} />}
      {open && pushing && <PhonePush sessionId={id} title={props.session.title} uncommitted={uncommitted} onSent={() => void look()} onMakePull={canMake ? openNewPull : undefined} />}
      {open && acting?.act === 'new' && <PhoneNewPull sessionId={id} title={props.session.title} onFound={(made) => { setMade(made); void look() }} />}
      {open && file && <FileDiff key={JSON.stringify(file)} sessionId={id} file={file} changes={changes} />}
    </>
  )
}

const COMMIT_WHY: Record<MobileCommitWhy | 'unanswered', string> = {
  none: 'There is nothing to commit.',
  changed: 'The changes changed after this list was read. Refresh and look again.',
  many: 'There are more changed files than a phone lists. Commit them on the computer.',
  secret: 'A changed file looks like a secret or a key. Commit on the computer.',
  git: 'Git could not make the commit.',
  unanswered: 'No answer came from the computer, so it is not known whether the commit was made. The list shows what is left to commit.',
}

/** All that is not committed, as one commit with words the person writes. */
function CommitBox(props: { sessionId: string; stamp: string; count: number; note: string; onNote: (note: '' | 'made' | 'unanswered', lost?: string) => void; onDone: () => void }) {
  const key = 'commit:' + props.sessionId
  const [open, setOpen] = useState(() => hasSidebarDraft(key))
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useSidebarDraft(key, open && !busy)
  // Why it failed: said here alone, as it goes with the box (what is left to commit).
  const [failed, setFailed] = useState('')
  const said = failed || props.note
  const setSaid = (note: '' | 'made' | 'unanswered') => {
    setFailed('')
    props.onNote(note)
  }
  const count = props.count
  // The keyboard takes half the screen: the button under the words comes into sight with them.
  const words = useRef<HTMLTextAreaElement>(null)
  const go = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!open) return
    const onResize = () => {
      if (!words.current || document.activeElement !== words.current) return
      if (window.matchMedia('(max-height: 180px)').matches) words.current.scrollIntoView({ block: 'center' })
      else go.current?.scrollIntoView({ block: 'nearest' })
    }
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [open])
  const send = async () => {
    if (!message.trim() || busy) return
    setBusy(true)
    setSaid('')
    const done = await commitPhoneChanges(props.sessionId, message, props.stamp)
    setBusy(false)
    if (done.ok) {
      setMessage('')
      setOpen(false)
      setSaid('made')
    } else if (done.why === 'unanswered') {
      // It may have been made: said beside the list too, which shows what is left.
      props.onNote('unanswered', props.stamp)
    } else {
      props.onNote('')
      setFailed(done.why === 'git' && done.error ? t(done.error) : t(COMMIT_WHY[done.why]))
    }
    props.onDone()
  }
  return (
    <section className="phone-commit" aria-label={t('Commit')}>
      {!open ? (
        <button type="button" className="phone-new" onClick={() => { setOpen(true); setSaid('') }}>{t('Commit all changes')}</button>
      ) : (
        <>
          <p>{t(count === 1 ? 'Commit 1 file as one commit' : 'Commit {n} files as one commit', { n: count })}</p>
          <textarea ref={words} value={message} rows={3} maxLength={2000} placeholder={t('Commit message')} aria-label={t('Commit message')} disabled={busy} onChange={(e) => setMessage(e.target.value)} />
          <div className="phone-commit-go">
            <button ref={go} type="button" className="phone-new phone-push-go" disabled={busy || !message.trim()} onClick={() => void send()}>{busy ? t('Committing…') : t('Commit')}</button>
            <button type="button" className="phone-new" disabled={busy} onClick={() => setOpen(false)}>{t('Cancel')}</button>
          </div>
        </>
      )}
      {said && <p className="phone-note" role="status">{said}</p>}
    </section>
  )
}

/** The branch's pull request: its checks, if it has any, as the computer last saw them (each not passed opens its page on GitHub), and its words. */
function PullRequest({ pull, checks, sessionId, asked, made, onAct }: { pull: MobilePull; made: boolean; checks?: MobileChecks; sessionId: string; asked: number; onAct: (act: 'merge' | 'review') => void }) {
  // Read only when asked: the computer asks GitHub for it.
  const [activity, setActivity] = useState<'idle' | 'reading' | 'failed' | MobileActivity>('idle')
  const answer = async () => {
    const read = ((await readFromComputer(mobileActivityPath(sessionId)).catch(() => undefined)) as { activity?: MobileActivity | null } | undefined)?.activity
    // The folder may be on another pull request by now: its words are not shown under this one's heading, nor answered there.
    return read?.number === pull.number ? read : undefined
  }
  const read = async () => {
    setActivity('reading')
    setActivity((await answer()) ?? 'failed')
  }
  // After something was written, or on Refresh once they are shown: what is shown stays when it cannot be read.
  const [stale, setStale] = useState(false)
  const readAgain = async () => {
    const now = await answer()
    if (now) setActivity(now)
    setStale(!now)
  }
  const seenAsked = useRef(asked)
  useEffect(() => {
    if (seenAsked.current === asked) return
    seenAsked.current = asked
    if (typeof activity === 'object') void readAgain()
  })
  // How long ago they were read goes on while the screen stays open.
  const [, setTick] = useState(0)
  useEffect(() => {
    const timer = setInterval(() => setTick((n) => n + 1), 30_000)
    return () => clearInterval(timer)
  }, [])
  // One merged or closed has nothing left to do; both are for github.com, as on the computer.
  const acts = (pull.state === 'open' || pull.state === 'draft') && pull.url.startsWith('https://github.com/')
  const title = t(checks ? 'Checks of pull request #{number}' : 'Pull request #{number}', { number: String(pull.number) })
  return (
    <section className="phone-checks" aria-label={title}>
      {made && <p role="status">{t('Pull request created.')}</p>}
      {pull.title && <p className="phone-pr-title"><b>{pull.title}</b>{pull.state && <> <small>{t(PULL_REQUEST_STATE_LABEL[pull.state])}</small></>}</p>}
      <h2 className="phone-heading"><a href={pull.url} target="_blank" rel="noreferrer">{title}</a></h2>
      {checks && (
        <>
          <p>{checksText(checks)} · {agoText(checks.at, Date.now())}</p>
          <ul>
            {checks.listed.map((c, i) => (
              <li key={`${c.name}\n${i}`} className={`check-${c.state}`}>
                <span className="check-icon" aria-hidden="true">{c.state === 'pending' ? '●' : '✕'}</span>
                {c.link ? <a href={c.link} target="_blank" rel="noreferrer">{c.name}</a> : <span>{c.name}</span>}
              </li>
            ))}
          </ul>
        </>
      )}
      {acts && phoneHas('pull-merge') && (
        <div className="phone-pull-acts">
          {phoneHas('pull-review') && <button type="button" className="phone-new" onClick={() => onAct('review')}>{t('Review…')}</button>}
          <button type="button" className="phone-new" onClick={() => onAct('merge')}>{t('Merge…')}</button>
        </div>
      )}
      {activity === 'idle' || activity === 'reading' || activity === 'failed' ? (
        <>
          <button type="button" className="phone-new" disabled={activity === 'reading'} onClick={() => void read()}>
            {activity === 'reading' ? t('Reading…') : t('Read the description, comments and reviews')}
          </button>
          {activity === 'failed' && <p role="status">{t('They could not be read from the computer.')}</p>}
        </>
      ) : (
        <>
          {stale && <p role="status">{t('They could not be read from the computer.')}</p>}
          <PullRequestWords key={activity.number} activity={activity} sessionId={sessionId} onRead={() => void readAgain()} />
        </>
      )}
    </section>
  )
}

/** A pull request's words (see OthersWords), with the box to add a comment kept in view under them. */
function PullRequestWords({ activity, sessionId, onRead }: { activity: MobileActivity; sessionId: string; onRead: () => void }) {
  const write = phoneHas('pr-comment') ? activity.write : undefined
  const form = (replyTo?: number) => write?.login && <CommentForm sessionId={sessionId} activity={activity} login={write.login} replyTo={replyTo} onRead={onRead} />
  const rows = [
    ...activity.reviews.map((r) => ({ ...r, kind: r.state })),
    ...activity.comments.map((c) => ({ ...c, kind: '' })),
  ].sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
  return (
    <div className="phone-pr-words">
      {activity.description && <OthersWords className="phone-pr-body" text={activity.description} />}
      {!activity.description && !rows.length && <p>{t('No description, comments or reviews')}</p>}
      <ul>
        {rows.map((r, i) => (
          <li key={i}>
            <b>{r.author || '?'}</b>{r.kind ? ` · ${reviewStateText(r.kind) ?? r.kind.toLowerCase().replace(/_/g, ' ')}` : ''}{r.at ? ` · ${agoText(Date.parse(r.at), Date.now())}` : ''}
            {r.body && <OthersWords className="phone-pr-body" text={r.body} />}
          </li>
        ))}
      </ul>
      {(!!activity.threads?.length || activity.threadsError) && <h3>{t('Inline review comments')}</h3>}
      {activity.threadsError && <p role="status">{t(activity.threadsError)}</p>}
      {activity.resolvedUnread && <p role="status">{t('Which of these are resolved could not be read from GitHub.')}</p>}
      <ul>
        {activity.threads?.map((thread) => (
          <li key={thread.id}>
            <code>{thread.path}{thread.line ? `:${thread.line}` : ''}</code>{thread.resolved && <> <small className="phone-resolved">{t('Resolved')}</small></>}
            {thread.under && (
              <pre className="phone-pr-lines">
                {thread.under.map((line, i) => <span key={i} className={`diff-line${line[0] === '+' ? ' add' : line[0] === '-' ? ' del' : ''}`}>{line}</span>)}
              </pre>
            )}
            {thread.rows.map((r, i) => (
              <div key={i}>
                <b>{r.author || '?'}</b>{r.at ? ` · ${agoText(Date.parse(r.at), Date.now())}` : ''}
                <ReviewWords body={r.body} suggestion={r.suggestion} />
              </div>
            ))}
            {form(thread.id)}
          </li>
        ))}
      </ul>
      {activity.more && <p><a href={activity.url} target="_blank" rel="noreferrer">{t('Not everything is shown here. See the rest on GitHub.')}</a></p>}
      {write && (
        <div className="phone-pr-add">
          {form()}
          {write.error && <p role="status">{t(write.error)}</p>}
        </div>
      )}
    </div>
  )
}

function LineCounts(props: { added: number; removed: number }) {
  return (
    <span className="phone-counts">
      <span className="add">+{props.added}</span> <span className="del">−{props.removed}</span>
    </span>
  )
}

const splitPath = (path: string) => {
  const at = path.lastIndexOf('/') + 1
  return { name: path.slice(at), dir: path.slice(0, at) }
}

function FileGroup(props: { group: ChangeGroup; changes: MobileChanges; onOpen: (file: MobileFileAsk) => void }) {
  const { group, changes } = props
  const files = changes[group]
  if (!files.length) return null
  const more = group === 'uncommitted' && changes.more
  const title = group === 'uncommitted' ? t('Not committed') : changes.base ? t('Committed on this branch (since {base})', { base: changes.base }) : t('Committed on this branch')
  return (
    <section aria-label={title}>
      <h2 className="phone-heading">{title} <span>{files.length + changes.unlisted[group]}{more ? '+' : ''}</span></h2>
      <ul>
        {files.map((f) => (
          <li key={JSON.stringify([f.oldPath, f.path])}>
            <button type="button" className="phone-file" onClick={() => props.onOpen({ group, path: f.path, ...(f.oldPath ? { oldPath: f.oldPath } : {}) })}>
              <span className="phone-file-path">
                <span>{splitPath(f.path).name}</span>
                {splitPath(f.path).dir && <small>{splitPath(f.path).dir}</small>}
              </span>
              {(f.untracked || f.created) && <span className="changes-tag">{t('New')}</span>}
              {f.oldPath && <span className="changes-tag">{t('Moved')}</span>}
              <FileCounts file={f} />
            </button>
          </li>
        ))}
      </ul>
      {(changes.unlisted[group] > 0 || more) && <p className="phone-note">{t('More files are not shown')}</p>}
    </section>
  )
}

function FileCounts({ file }: { file: BranchFile }) {
  if (file.insideOnly) return <span className="phone-counts">{t('Changes inside a submodule')}</span>
  if (file.uncounted) return <span className="phone-counts" title={t('Too large to count its lines')}>?</span>
  if (file.binary) return <span className="phone-counts">{t('Binary')}</span>
  return <LineCounts added={file.added} removed={file.removed} />
}

/** One file's diff, asked for when it opens and again each time the list is read anew. */
function FileDiff(props: { sessionId: string; file: MobileFileAsk; changes: MobileChanges | null }) {
  const { sessionId, file, changes } = props
  const [diff, setDiff] = useState<MobileFileDiff | null>()
  const [failed, setFailed] = useState(false)
  const [asked, setAsked] = useState(0)
  const listed = changes?.[file.group].find((f) => f.path === file.path)
  const kept = phonePathHidden(file.path) || (!!file.oldPath && phonePathHidden(file.oldPath))
  useEffect(() => {
    let live = true
    void ask(sessionId, file).then((answer) => {
      if (!live) return
      if (answer?.diff !== undefined) setDiff(answer.diff)
      setFailed(answer?.diff === undefined)
    })
    return () => {
      live = false
    }
  }, [sessionId, file, changes, asked])
  const { name, dir } = splitPath(file.path)
  return (
    <Over title={name} detail={file.oldPath ? `${file.oldPath} → ${file.path}` : dir} right={listed && <FileCounts file={listed} />}>
      {failed && (
        <div className="phone-note" role="status">
          <p>{t('The changes could not be read from the computer.')}</p>
          <button type="button" className="phone-new" onClick={() => setAsked((n) => n + 1)}>{t('Try again')}</button>
        </div>
      )}
      {changes && !listed ? <p className="phone-note">{t('This file has no such changes any more.')}</p>
        : diff === undefined ? !failed && <p className="phone-note" role="status">{t('Loading…')}</p>
        : diff === null && kept ? <p className="phone-note">{t('This file is kept from the phone.')}</p>
        : diff === null ? <p className="phone-note">{t('This change cannot be shown line by line')}</p>
        : (
          <div className="phone-diff">
            {diff.unsent > 0 && <p className="phone-unsent">{t('{n} more changed lines are not shown.', { n: diff.unsent })}</p>}
            <DiffView lines={diff.lines} />
          </div>
        )}
    </Over>
  )
}
