import { attentionOf, folderName, isEmojiText, STATUS_LABEL, STATUS_SHORT_LABEL, type AttentionSummary, type PullRequest, type RepositoryPreference, type Session, type SessionStatus, type ShownStatus } from '@oyakata/core'
import * as terminals from './terminalPool'
import { STATUS_ICON } from './agentMark'
import { inOneLine, t } from './i18n'
import { useReadsReconnecting } from './reconnecting'
import { ReconnectingBadge } from './reconnectingBadge'
import { PULL_REQUEST_STATE_LABEL } from './reviewState'
import { quietText } from './quietText'
import { useWorkingMark } from './spin'
import { resetTimeText } from './limitBand'
import { useChatLimitReset } from './usageLimit'

/** On a folded group: a mark when one of its sessions needs the user, so folding never hides that. */
export function AttentionDot(props: { sessions: Session[]; statuses: Record<string, SessionStatus> }) {
  const ends = terminals.useTurnEnds()
  return <AttentionBadge summary={attentionOf(props.sessions.map((s) => s.id), (id) => props.statuses[id] ?? terminals.statusOf(id), (id) => ends.get(id))} />
}

export function PinIcon() {
  return <svg className="s-pin" width="11" height="11" viewBox="0 0 16 16" role="img" aria-label={t('Pinned')}>
    <title>{t('Pinned')}</title>
    <path d="M10.5 1.5 14.5 5.5 12.6 6.2 9.8 9 10.3 12.6 9.3 13.6 6.4 10.7 2.5 14.6 1.4 14.6 1.4 13.5 5.3 9.6 2.4 6.7 3.4 5.7 7 6.2 9.8 3.4Z" fill="currentColor" />
  </svg>
}

/** A crossed-out bell, on a project whose notifications are muted. */
export function MutedIcon() {
  return <svg className="s-pin" width="11" height="11" viewBox="0 0 16 16" role="img" aria-label={t('Notifications muted')}>
    <title>{t('Notifications muted')}</title>
    <path d="M8 1.5a4 4 0 0 1 4 4v3l1.5 2.5h-11L4 8.5v-3a4 4 0 0 1 4-4ZM6.5 13a1.5 1.5 0 0 0 3 0M2 2l12 12" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
}

/** A project's chosen mark, before its name: a shape of its color, or letters or an emoji. */
export function ProjectMark({ badge }: { badge: NonNullable<RepositoryPreference['badge']> }) {
  if (badge.shape !== 'text') return <span className={`project-badge ${badge.shape}`} style={{ backgroundColor: badge.color }} aria-hidden="true" />
  const text = badge.text ?? ''
  // An emoji keeps its own colors. Letters are on the chosen color, dark or light as it needs.
  const emoji = isEmojiText(text)
  const [red, green, blue] = [1, 3, 5].map((at) => parseInt(badge.color.slice(at, at + 2), 16))
  const style = emoji ? undefined : { backgroundColor: badge.color, color: red! * 0.299 + green! * 0.587 + blue! * 0.114 > 140 ? '#000' : '#fff' }
  return <span className={`project-badge text${emoji ? ' emoji' : ''}`} style={style} aria-hidden="true">{text}</span>
}

/** A window, for a workbench shown in another one. */
export function WindowIcon(props: { className?: string; label: string }) {
  return (
    <svg className={props.className} viewBox="0 0 16 16" width="12" height="12" role="img" aria-label={props.label}>
      <title>{props.label}</title>
      <rect x="1.5" y="4.5" width="9" height="9" rx="1.5" fill="none" stroke="currentColor" />
      <path d="M5.5 2.5h7a1.5 1.5 0 0 1 1.5 1.5v7" fill="none" stroke="currentColor" />
    </svg>
  )
}

/** What a status's mark says in full: at a limit, when it resets, if that is known and still to come. */
function useStatusTitle(session: string | undefined, status: ShownStatus): string {
  const inChat = useChatLimitReset(session)
  const resetsAt = status === 'limit' && session ? (inChat ?? terminals.limitResetOf(session)) : undefined
  return resetsAt && resetsAt > Date.now() ? t('Limit reached. It resets at {time}.', { time: resetTimeText(resetsAt) }) : t(STATUS_LABEL[status])
}

/** A session's own status, or that it is being reconnected. */
export function SessionStatusBadge(props: { sessionId: string; status: SessionStatus }) {
  return useReadsReconnecting(props.sessionId) ? <ReconnectingBadge /> : <StatusBadge status={props.status} session={props.sessionId} short />
}

/** Status in words, color and a shape, so it never relies on color alone. `session`: whose it is, to say too how its last turn ended. */
export function StatusBadge(props: { status: SessionStatus; session?: string; short?: boolean }) {
  const status = terminals.useShownStatus(props.session, props.status)
  const title = useStatusTitle(props.session, status)
  const label = (props.short ? STATUS_SHORT_LABEL : STATUS_LABEL)[status]
  const minutes = terminals.useQuietMinutes(props.session)
  const quiet = status === 'working' && minutes !== undefined ? quietText(minutes) : undefined
  const mark = useWorkingMark('turn', status === 'working' || status === 'background')
  return (
    <span className={`status st-${status}${quiet ? ' st-still' : ''}`} title={quiet?.title ?? title}>
      <span className="st-icon" aria-hidden="true" ref={mark}>
        {STATUS_ICON[status]}
      </span>
      <span className="st-word">{quiet?.short ?? t(label)}</span>
    </span>
  )
}

const PULL_REQUEST_REVIEW_LABEL: Record<NonNullable<PullRequest['review']>, string> = { approved: 'Approved', changes: 'Changes requested' }

/** The pull request of a session's branch, by its number, in the color of its state. */
/** `autoFix`: it is on for the session of this one. */
export function PullRequestBadge(props: { pr: PullRequest | undefined; autoFix?: boolean }) {
  const { pr } = props
  if (!pr) return null
  const review = pr.review ? PULL_REQUEST_REVIEW_LABEL[pr.review] : undefined
  // Auto-merge counts only while it can still happen.
  const live = pr.state === 'open' || pr.state === 'draft'
  const auto = pr.autoMerge && live
  const fixes = props.autoFix && live
  const state = inOneLine([t(PULL_REQUEST_STATE_LABEL[pr.state]), ...(review ? [t(review)] : []), ...(auto ? [t('Auto-merge on')] : []), ...(fixes ? [t('Auto-fix is on')] : [])])
  const label = t('Pull request #{number}: {state}', { number: String(pr.number), state })
  return (
    <span className={`s-pr pr-${pr.state}`} title={label} aria-label={label}>
      {/* In place of the icon, not beside it: a narrow row has no width to spare, and its title would lose it. */}
      {fixes ? <WrenchIcon className="pr-auto-fix" /> : <PullRequestIcon merged={pr.state === 'merged'} />}
      <span className="s-pr-number">#{pr.number}</span>
      {pr.review && (
        <span className={`pr-review pr-review-${pr.review}`} aria-hidden="true">
          {pr.review === 'approved' ? '✓' : '±'}
        </span>
      )}
      {/* Waiting to be merged by GitHub: a clock, as for anything that happens later by itself. */}
      {auto && <ClockIcon className="pr-auto-merge" />}
    </span>
  )
}

/** The state several pull requests are shown in together: open while any of them is. */
export function togetherState(states: readonly PullRequest['state'][]): PullRequest['state'] | undefined {
  return (['open', 'draft', 'merged', 'closed'] as const).find((state) => states.includes(state))
}

/** For a session that works in several repositories: in how many of them its branch has a pull request ("2/3"). */
export function PullRequestsBadge(props: { of: readonly { root: string; pr: PullRequest | undefined }[] }) {
  const found = props.of.filter((o) => o.pr)
  const state = togetherState(found.map((o) => o.pr!.state))
  if (!state) return null
  const lines = props.of.map(({ root, pr }) => `${folderName(root)}: ${pr ? `#${pr.number} ${t(PULL_REQUEST_STATE_LABEL[pr.state])}` : t('No pull request')}`)
  return (
    <span className={`s-pr pr-${state}`} title={lines.join('\n')} aria-label={[t('Pull requests in {count} of {total} repositories', { count: found.length, total: props.of.length }), ...lines].join('. ')}>
      <PullRequestIcon merged={state === 'merged'} />
      {found.length}/{props.of.length}
    </span>
  )
}

/** Two branches: one coming back to the other (a pull request), or joined into it (merged). */
export function PullRequestIcon({ merged }: { merged: boolean }) {
  return (
    <svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="4" cy="3.5" r="1.75" />
      <circle cx="4" cy="12.5" r="1.75" />
      {merged ? (
        <>
          <circle cx="12" cy="9" r="1.75" />
          <path d="M4 5.25v5.5M4 5.25c0 2.5 2.5 3.75 6.25 3.75" />
        </>
      ) : (
        <>
          <circle cx="12" cy="12.5" r="1.75" />
          <path d="M4 5.25v5.5M12 10.75V6.5a2 2 0 0 0-2-2H7.5M9 3 7.5 4.5 9 6" />
        </>
      )}
    </svg>
  )
}

/** Count of sessions in a workbench that need the user, with the mark of the worst that ended a turn. */
export function AttentionBadge(props: { summary: AttentionSummary }) {
  const { needsApproval, waiting, worst } = props.summary
  const parts: string[] = []
  if (needsApproval) parts.push(needsApproval === 1 ? t('{count} needs approval', { count: needsApproval }) : t('{count} need approval', { count: needsApproval }))
  if (waiting) parts.push(t('{count} waiting', { count: waiting }))
  if (parts.length === 0) return null
  if (worst) parts.push(t(STATUS_LABEL[worst]))
  const label = inOneLine(parts)
  return (
    <span className={`wb-badge ${needsApproval ? 'needs-approval' : (worst ?? 'waiting')}`} title={label} aria-label={label}>
      {needsApproval ? `! ${needsApproval}` : ''}
      {needsApproval && waiting ? ' · ' : ''}
      {waiting ? `${STATUS_ICON[worst ?? 'waiting']} ${waiting}` : ''}
    </span>
  )
}

/** The status of a tab as a symbol only; the words are in its tooltip and the pane's badge. */
export function TabStatus(props: { status: SessionStatus; session: string }) {
  const status = terminals.useShownStatus(props.session, props.status)
  const title = useStatusTitle(props.session, status)
  const reconnecting = useReadsReconnecting(props.session)
  const mark = useWorkingMark('turn', status === 'working' || status === 'background')
  if (reconnecting) return <span className="tab-status ts-exited" title={t('Reconnecting…')} aria-label={t('Reconnecting…')}>↻</span>
  if (status === 'not-started' || status === 'running') return null
  return (
    <span className={`tab-status ts-${status}`} title={title} aria-label={title} ref={mark}>
      {STATUS_ICON[status]}
    </span>
  )
}

/** A short list: the items' mark, in the sidebar and on their page's tab. */
export function ListIcon(props: { className?: string }) {
  return (
    <svg className={props.className} width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
      <path d="M2 3h8M2 6h8M2 9h5" fill="none" stroke="currentColor" strokeLinecap="round" />
    </svg>
  )
}

/**
 * The plus on the buttons that add something, as big as the letters beside it. Drawn, not typed:
 * the full-width plus sign is only in East Asian fonts, and a computer without one shows a box.
 */
export function PlusIcon() {
  return (
    <svg className="plus-icon" width="1em" height="1em" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M8 3.4v9.2M3.4 8h9.2" fill="none" stroke="currentColor" />
    </svg>
  )
}

/** A small arrow, down to show more and up to show less, drawn like the plus. */
export function ArrowIcon(props: { up?: boolean }) {
  return (
    <svg className="more-arrow" width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
      <path d={props.up ? 'M2 6.5 5 3.5l3 3' : 'M2 3.5l3 3 3-3'} fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

/** A wrench: Auto-fix is on. */
function WrenchIcon(props: { className?: string }) {
  return (
    <svg className={props.className} width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M13.6 4.4a3.6 3.6 0 0 1-4.8 4.4l-4.3 4.3a1.3 1.3 0 0 1-1.9-1.9l4.4-4.3a3.6 3.6 0 0 1 4.4-4.7L9.2 4.4l.4 2 2 .3z" />
    </svg>
  )
}

/** A clock: the scheduled tasks' mark, in the sidebar and on their page's tab. */
export function ClockIcon(props: { className?: string }) {
  return (
    <svg className={props.className} width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
      <circle cx="6" cy="6" r="4.5" fill="none" stroke="currentColor" />
      <path d="M6 3.2V6l1.8 1.2" fill="none" stroke="currentColor" strokeLinecap="round" />
    </svg>
  )
}
