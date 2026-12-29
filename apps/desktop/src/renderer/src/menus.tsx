// The right-click and ⋯ menus of the app's window: a pane's actions, a workbench's and a session's
// row in the sidebar, how the sidebar lists sessions, and a tab's.
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import {
  keysForPlatform,
  WINDOWS_SHELL_PRESETS,
  type WindowsShellPreset,
  acpCopiesForTerminal,
  acpForksChat,
  isHere,
  canContinueInTerminal,
  usesClaudeStream,
  usesCodexAppServer,
  snoozeTimes,
  runsChatOnly,
  folderName,
  DEFAULT_LIST_VIEW,
  isDefaultListView,
  type ListView,
  type SessionGroup,
  type SortBy,
  hasChatView,
  type SessionView,
  STATUS_FILTERS,
  WORKBENCH_COLORS,
  type WorkbenchColor,
  pullRequestName,
  type PullRequest,
  type Session,
  type Workbench,
  type VendorId,
  type TabMoveTarget,
} from '@oyakata/core'
import { MenuItem, MenuList, menuKeys } from './agents'
import { MenuSub } from './menuSub'
import { editorsKnownYet, fileManagerName, openFileWith, useEditors } from './files'
import { editorOpens, fileManagerOpens } from '../../shared/openThere'
import { t } from './i18n'
import { useTranscriptViewOptions } from './chatViewState'
import { PULL_REQUEST_STATE_LABEL } from './reviewState'
import { removeDetail } from './appHelpers'
import { clockText } from './snooze'
import { useInWindow, useMenuDismiss } from './popup'
import type { ContinueIn, NewTabSearch, PaneMenuTarget } from './appTypes'

/**
 * Opens a session's folder (its worktree's, for one in a worktree) in an editor installed here or
 * in the system's file manager. Any session has them; failing (the folder has gone), it says why.
 */
function OpenInItems(props: { folder: string; pick: (fn: () => void) => () => void }) {
  const editors = useEditors().filter((e) => editorOpens(e.id, props.folder))
  const files = fileManagerOpens(props.folder)
  // Only the first menu of a run: they are asked for once.
  const [asking] = useState(() => !editorsKnownYet())
  const say = (why: string) => why && alert(t(why))
  // For a folder over SSH, with no editor here that goes there.
  if (!files && !editors.length && !asking) return <hr />
  return (
    <>
      <hr />
      {files && <MenuItem label={fileManagerName()} onPick={props.pick(() => void window.oyakata.openFile(props.folder).then(say))} />}
      {/* Its place is kept, also when there turn out to be none, so the items below do not move under the pointer. */}
      {(editors.length > 0 || asking) && (
        <MenuSub label={t('Open in')} unavailable={!editors.length}>
          {editors.map((e) => (
            <MenuItem key={e.id} label={e.label} onPick={props.pick(() => void openFileWith(props.folder, undefined, `editor:${e.id}`).then(say))} />
          ))}
        </MenuSub>
      )}
      <hr />
    </>
  )
}

export function PaneActionsMenu(props: {
  target: PaneMenuTarget
  label: string
  actions: readonly { label: string; run: () => void }[]
  search?: (mode: NewTabSearch, query: string) => void
  canFindFiles?: boolean
  onOpenWindowsShell?: (preset: WindowsShellPreset) => void
  onClose: () => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [choosingShell, setChoosingShell] = useState(false)
  const [wsl, setWsl] = useState(false)
  const [gitBash, setGitBash] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  useMenuDismiss(ref, props.onClose, props.target.from)
  const place = useInWindow(ref, props.target.x, props.target.y)
  useLayoutEffect(() => {
    ref.current?.querySelector<HTMLElement>('input, .menu-item')?.focus()
  }, [props.target, choosingShell])
  useEffect(() => {
    if (!choosingShell) return
    let live = true
    void window.oyakata.hasWindowsWslShell().then((available) => { if (live) setWsl(available) }, () => {})
    void window.oyakata.findGitBash().then((found) => { if (live) setGitBash(found) }, () => {})
    return () => { live = false }
  }, [choosingShell])
  const term = query.trim()
  // What typing finds, not only the few choices under it.
  const searches = props.canFindFiles ? t('Search sessions, tabs, files, URLs…') : t('Search sessions, tabs, URLs…')
  const actions = choosingShell ? WINDOWS_SHELL_PRESETS.filter((preset) => (wsl || preset.id !== 'wsl') && (gitBash || preset.id !== 'git-bash'))
    .map((preset) => ({ label: t(preset.label), run: () => props.onOpenWindowsShell?.(preset.id) })) : [
    ...props.actions.filter(({ label }) => !term || label.toLocaleLowerCase().includes(term.toLocaleLowerCase())),
    ...(props.search && term ? [
      { label: t('Find sessions and tabs'), run: () => props.search?.('jump', term) },
      ...(props.canFindFiles ? [{ label: t('Find files by name'), run: () => props.search?.('files', term) }] : []),
      { label: t('Open address or search the web'), run: () => props.search?.('browser', term) },
    ] : []),
  ]
  return (
    <div ref={ref} className={`options-menu tab-menu ${props.search ? 'with-search' : ''}`} role="menu" aria-label={choosingShell ? t('Open terminal with…') : props.label}
      style={place}
      onMouseDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => menuKeys(e.nativeEvent)}>
      {!choosingShell && props.search && <input type="search" className="palette-input pane-actions-query" value={query} data-shortcut-capture
        aria-label={searches} placeholder={searches}
        onChange={(event) => setQuery(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing || event.keyCode === 229 || event.ctrlKey || event.altKey || event.metaKey) return
          const first = ref.current?.querySelector<HTMLElement>('.menu-item')
          if (event.key === 'ArrowDown') { event.preventDefault(); first?.focus() }
          if (event.key === 'Enter') { event.preventDefault(); first?.click() }
        }} />}
      <MenuList>
        {choosingShell && (
          <button type="button" className="menu-item" role="menuitem" onClick={() => setChoosingShell(false)}>
            <span className="mi-text"><span className="mi-label">‹ {t('Back to new tab options')}</span></span>
          </button>
        )}
        {actions.map(({ label, run }) => (
          <button key={label} type="button" className="menu-item" role="menuitem" onClick={() => { props.onClose(); run() }}>
            <span className="mi-text"><span className="mi-label">{label}</span></span>
          </button>
        ))}
        {!choosingShell && !term && props.onOpenWindowsShell && <MenuItem label={t('Open terminal with…')} arrow onPick={() => setChoosingShell(true)} />}
      </MenuList>
    </div>
  )
}

/** A menu opened with the keyboard, from `from`: it takes the keyboard, and gives it back however it closes. */
function useMenuFromKeys(ref: RefObject<HTMLElement | null>, onClose: () => void, from: HTMLElement | undefined) {
  useMenuDismiss(ref, onClose, from)
  useLayoutEffect(() => {
    if (from) ref.current?.querySelector<HTMLElement>('.menu-item')?.focus()
  }, [ref, from])
  return (fn: () => void) => () => {
    onClose()
    // Before what was picked: that may take the keyboard further (a name to type).
    from?.focus()
    fn()
  }
}

/** A workbench's menu in the sidebar (right-click on its row). */
export function WorkbenchRowMenu(props: {
  at: { x: number; y: number }
  /** The row it was opened from with the keyboard. */
  keyboardFrom?: HTMLElement
  /** The one this window shows. */
  here: boolean
  /** Shown in another window. */
  elsewhere: boolean
  canRemove: boolean
  /** Put to sleep already. */
  asleep: boolean
  onSleep: () => void
  /** Making a new one in its shape; not offered for one with no session. */
  onSameShape?: () => void
  /** Putting it away whole, and how many sessions that stops; not offered for one that cannot be. */
  archive?: { sessions: number; run: () => void }
  /** Putting it behind "Show more" (or back in the list), its sessions running as before; not offered for one asleep, which is behind it already. */
  more?: { behind: boolean; toggle: () => void }
  onOpen: () => void
  onRename: () => void
  /** The groups there are, the one it is in, and putting it in one (null: out of its group) or in a new one. */
  groups: { names: string[]; current: string | undefined; onPick: (name: string | null) => void; onNew: () => void }
  color: WorkbenchColor | undefined
  onColor: (color: WorkbenchColor) => void
  onRemove: () => void
  onClose: () => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  const pick = useMenuFromKeys(ref, props.onClose, props.keyboardFrom)
  const place = useInWindow(ref, props.at.x, props.at.y)
  return (
    <div
      ref={ref}
      className="options-menu tab-menu workbench-menu"
      role="menu"
      aria-label={t('Workbench')}
      style={place}
      onMouseDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => menuKeys(e.nativeEvent)}
    >
      <MenuList>
        {props.elsewhere ? (
          <MenuItem label={t('Go to its window')} onPick={pick(props.onOpen)} />
        ) : (
          !props.here && <MenuItem label={t('Open in new window')} onPick={pick(props.onOpen)} />
        )}
        <MenuItem label={t('Rename…')} onPick={pick(props.onRename)} />
        {props.onSameShape && (
          <MenuItem label={t('New one in the same shape')} detail={t('Copies its panes, folders and agents. The conversations start anew.')} onPick={pick(props.onSameShape)} />
        )}
        <MenuSub label={t('Move to group')}>
          {props.groups.names.map((name) => (
            <MenuItem key={name} label={name} checked={props.groups.current === name} onPick={pick(() => props.groups.onPick(name))} />
          ))}
          <MenuItem label={t('New group…')} onPick={pick(props.groups.onNew)} />
          {props.groups.current !== undefined && <MenuItem label={t('Take out of its group')} onPick={pick(() => props.groups.onPick(null))} />}
        </MenuSub>
        <div className="wb-colors" role="radiogroup" aria-label={t('Color')}>
          {WORKBENCH_COLORS.map((c) => (
            <button
              key={c}
              type="button"
              role="radio"
              aria-checked={props.color === c}
              aria-label={t(c)}
              title={t(c)}
              className="wb-dot wb-swatch"
              data-color={c}
              onClick={pick(() => props.onColor(c))}
            />
          ))}
        </div>
        {props.more && <MenuItem label={props.more.behind ? t('Return to the list') : t('Move to “Show more”')} onPick={pick(props.more.toggle)} />}
        {/* Not one a window shows: shown, it wakes. Opening it wakes it. */}
        {!props.asleep && (
          <MenuItem label={t('Sleep')} unavailable={props.here || props.elsewhere}
            detail={props.here || props.elsewhere ? t('It can’t sleep while a window shows it.') : t('Stops its sessions to free memory and CPU. Opening it wakes it.')}
            onPick={pick(props.onSleep)} />
        )}
        {props.archive && (
          <MenuItem label={t('Archive workbench')}
            detail={props.archive.sessions ? t('Stops its sessions ({n}) and puts the job away whole. You can restore it later.', { n: props.archive.sessions }) : t('Puts the job away whole. You can restore it later.')}
            onPick={pick(props.archive.run)} />
        )}
        {props.canRemove && (
          <>
            <hr />
            <MenuItem label={t('Remove…')} detail={t('Its sessions keep running')} onPick={pick(props.onRemove)} />
          </>
        )}
      </MenuList>
    </div>
  )
}

/** A group heading's menu in the list of workbenches (right-click on it). */
export function WorkbenchGroupMenu(props: {
  at: { x: number; y: number }
  keyboardFrom?: HTMLElement
  canMoveUp: boolean
  canMoveDown: boolean
  onRename: () => void
  onMove: (down: boolean) => void
  onRemove: () => void
  onClose: () => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  const pick = useMenuFromKeys(ref, props.onClose, props.keyboardFrom)
  const place = useInWindow(ref, props.at.x, props.at.y)
  return (
    <div ref={ref} className="options-menu tab-menu workbench-menu" role="menu" aria-label={t('Group')} style={place} onMouseDown={(e) => e.stopPropagation()} onKeyDown={(e) => menuKeys(e.nativeEvent)}>
      <MenuList>
        <MenuItem label={t('Rename…')} onPick={pick(props.onRename)} />
        <MenuItem label={t('Move up')} unavailable={!props.canMoveUp} onPick={pick(() => props.onMove(false))} />
        <MenuItem label={t('Move down')} unavailable={!props.canMoveDown} onPick={pick(() => props.onMove(true))} />
        <hr />
        <MenuItem label={t('Remove group')} detail={t('Its workbenches stay in the list')} onPick={pick(props.onRemove)} />
      </MenuList>
    </div>
  )
}

/** A session's menu in the sidebar (right-click on its row). */
/** Whether a chat's conversation can be taken elsewhere: forked, moved or copied to a terminal. */
function canContinueChat(session: Session): boolean {
  const { vendor } = session
  // The copy that some agents make for a terminal is made on this computer.
  return !session.draft && runsChatOnly(session) && !!session.vendorSessionId && canContinueInTerminal(vendor) && (isHere(session.cwd) || !acpCopiesForTerminal(vendor) || acpForksChat(vendor))
}

/** Whether a session's menu offers to change its working location. */
export function canChangeLocation(session: Session): boolean {
  return canContinueChat(session) && (usesCodexAppServer(session) || usesClaudeStream(session))
}

/** Putting a session behind "Show more": until something happens in it, or until a time. */
function ShowMoreItems({ more, pick }: { more: { toggle: () => void; until: (time: number) => void; choose: () => void }; pick: (run: () => void) => () => void }) {
  // Read once, as the menu opens: what is shown is what is picked.
  const [times] = useState(() => snoozeTimes(Date.now()))
  return (
    <MenuSub label={t('Move to “Show more”')}>
      <MenuItem label={t('Until something happens')} onPick={pick(more.toggle)} />
      <MenuItem label={t('For 1 hour')} hint={clockText(times.hour)} onPick={pick(() => more.until(times.hour))} />
      <MenuItem label={t('Until tomorrow morning')} hint={clockText(times.tomorrow)} onPick={pick(() => more.until(times.tomorrow))} />
      <MenuItem label={t('Until next Monday')} hint={clockText(times.monday)} onPick={pick(() => more.until(times.monday))} />
      <MenuItem label={t('Until a date and time…')} onPick={pick(more.choose)} />
    </MenuSub>
  )
}

export function SessionRowMenu(props: {
  at: { x: number; y: number }
  keyboardFrom?: HTMLButtonElement
  session: Session
  pullRequest?: PullRequest
  /** The repository and branch that pull request is of. */
  pullRequestAt?: { root: string; branch: string }
  onPullRequestActivity: (root: string, branch: string, pr: PullRequest) => void
  /** Those of the other repositories the session works in (one with none has no `pr`). */
  otherPullRequests: readonly { root: string; branch: string; pr: PullRequest | undefined }[]
  /** Those linked to it by address. */
  linkedPullRequests: readonly PullRequest[]
  onPullRequestState: (root: string, branch: string, pr: PullRequest) => Promise<void>
  /** Opens the dialog to merge the pull request, or to ask people to review it. */
  onPullRequestLand: (kind: 'merge' | 'reviewers', root: string, branch: string, pr: PullRequest) => void
  /** Auto-fix of the pull request, offered for a session shown as a chat. */
  autoFix?: { on: boolean; toggle: () => void }
  onGitHubIssues: () => void
  /** Opens the list of the open pull requests of the session's project. */
  onProjectPullRequests: () => void
  /** Opens the dialog with what is linked to the session by hand, to add to it or take one off. */
  onLinkPullRequest?: () => void
  onSplit: () => void
  onRename: () => void
  onToggleRead: () => void
  onTakeOut?: () => void
  onTogglePin: () => void
  /** Putting it behind its project's "Show more", or back in the list. */
  more?: { behind: boolean; toggle: () => void; until: (time: number) => void; choose: () => void }
  onSleepWorktree?: () => void
  /** Opens the dialog to go on with the conversation somewhere else; absent when it cannot. */
  onChangeLocation?: () => void
  /** Whether removing it deletes its worktree too. */
  worktreeGoes: boolean
  onArchive: () => void
  onRemove: () => void
  onClose: () => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  const { onClose } = props
  useMenuDismiss(ref, onClose, props.keyboardFrom)
  const place = useInWindow(ref, props.at.x, props.at.y, 8)
  useLayoutEffect(() => {
    if (props.keyboardFrom) ref.current?.querySelector<HTMLElement>('.menu-item')?.focus()
  }, [props.keyboardFrom])
  const pick = (fn: () => void) => () => {
    onClose()
    fn()
  }
  const { session, pullRequest, pullRequestAt } = props
  const github = !session.archived || !!pullRequest || props.linkedPullRequests.length > 0 || !!props.onLinkPullRequest
    || props.otherPullRequests.some((other) => other.pr)
  return (
    <div
      ref={ref}
      className="options-menu tab-menu session-menu"
      role="menu"
      aria-label={t('Session')}
      style={place}
      onMouseDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => menuKeys(e.nativeEvent)}
    >
      <MenuList>
        {!session.archived && <MenuItem label={t('Rename…')} onPick={pick(props.onRename)} />}
        {!session.archived && <MenuItem label={session.unread ? t('Mark as read') : t('Mark as unread')} onPick={pick(props.onToggleRead)} />}
        {!session.archived && <MenuItem label={session.pinned ? t('Unpin') : t('Pin to the top')} onPick={pick(props.onTogglePin)} />}
        {props.more?.behind && <MenuItem label={t('Return to the list')} onPick={pick(props.more.toggle)} />}
        {props.more && !props.more.behind && <ShowMoreItems more={props.more} pick={pick} />}
        {props.onTakeOut && <MenuItem label={t('Make top-level')} onPick={pick(props.onTakeOut)} />}
        {!session.archived && <MenuItem label={t('Open in split view')} hint={keysForPlatform(t('Alt+click'))} onPick={pick(props.onSplit)} />}
        {!session.archived && <OpenInItems folder={session.cwd} pick={pick} />}
        {props.onChangeLocation && <MenuItem label={t('Change working location…')} onPick={pick(props.onChangeLocation)} />}
        {props.onSleepWorktree && <MenuItem label={t('Sleep worktree')} onPick={pick(props.onSleepWorktree)} />}
        {pullRequest && pullRequestAt && <MenuItem
          label={t('Open pull request #{number}', { number: String(pullRequest.number) })}
          detail={t(PULL_REQUEST_STATE_LABEL[pullRequest.state])}
          onPick={pick(() => props.onPullRequestActivity(pullRequestAt.root, pullRequestAt.branch, pullRequest))}
        />}
        {github && <MenuSub label="GitHub">
          {pullRequest && pullRequestAt && <>
            <MenuItem label={t('Open on GitHub')} onPick={pick(() => void window.oyakata.openPullRequest(pullRequestAt.root, pullRequestAt.branch))} />
            <MenuItem label={t('Copy pull request link')} onPick={pick(() => window.oyakata.copyText(pullRequest.url))} />
            <MenuItem label={t('Copy pull request number')} onPick={pick(() => window.oyakata.copyText('#' + pullRequest.number))} />
            {(pullRequest.state === 'open' || pullRequest.state === 'draft') && <>
              <MenuItem label={t('Request review…')} onPick={pick(() => props.onPullRequestLand('reviewers', pullRequestAt.root, pullRequestAt.branch, pullRequest))} />
              {props.autoFix && <MenuItem toggle checked={props.autoFix.on} label={t('Auto-fix')}
                detail={t('Its agent answers failing checks, conflicts with the base branch and new review comments by itself, when it is waiting')} onPick={pick(props.autoFix.toggle)} />}
            </>}
            {pullRequest.state !== 'merged' && <MenuItem
              label={t(pullRequest.state === 'closed' ? 'Reopen pull request…' : 'Close pull request…')}
              onPick={pick(() => void props.onPullRequestState(pullRequestAt.root, pullRequestAt.branch, pullRequest))}
            />}
            <hr />
          </>}
          {props.otherPullRequests.map(({ root, branch, pr }) => pr && (
            <MenuItem
              key={root}
              label={t('Open pull request #{number} in {folder}', { number: String(pr.number), folder: folderName(root) })}
              detail={t(PULL_REQUEST_STATE_LABEL[pr.state])}
              onPick={pick(() => props.onPullRequestActivity(root, branch, pr))}
            />
          ))}
          {props.linkedPullRequests.map((pr) => (
            <MenuItem key={pr.url} label={t('Open {name}', { name: pullRequestName(pr.url) })} detail={t(PULL_REQUEST_STATE_LABEL[pr.state])} onPick={pick(() => void window.open(pr.url))} />
          ))}
          {props.onLinkPullRequest && <MenuItem label={t('Link an issue or pull request…')} onPick={pick(props.onLinkPullRequest)} />}
          {!session.archived && <MenuItem label={t('List of pull requests…')} onPick={pick(props.onProjectPullRequests)} />}
          {!session.archived && <MenuItem label={t('List of issues…')} onPick={pick(props.onGitHubIssues)} />}
        </MenuSub>}
        <MenuItem
          label={session.archived ? t('Unarchive') : t('Archive')}
          detail={session.archived ? t('Back to the list') : t('Out of the list and every workbench; it stops')}
          onPick={pick(props.onArchive)}
        />
        <hr />
        <MenuItem label={t('Remove…')} detail={removeDetail(session, props.worktreeGoes)} onPick={pick(props.onRemove)} />
      </MenuList>
    </div>
  )
}

/** The ⚙ on the workbenches heading: the order they are listed in. */
export function WorkbenchSortMenu(props: { sort: 'recent' | 'name' | undefined; onPick: (sort: 'manual' | 'recent' | 'name') => void }) {
  const [at, setAt] = useState<{ left: number; top: number } | null>(null)
  const ref = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!at) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.isComposing || e.keyCode === 229) return
      e.stopPropagation()
      setAt(null)
      trigger.current?.focus()
    }
    const onDown = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setAt(null)
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('mousedown', onDown, true)
    ref.current?.querySelector<HTMLButtonElement>('.list-view-menu [aria-checked="true"]')?.focus()
    return () => {
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('mousedown', onDown, true)
    }
  }, [at])
  const item = (label: string, value: 'manual' | 'recent' | 'name') => (
    <MenuItem label={label} checked={(props.sort ?? 'manual') === value} onPick={() => {
      props.onPick(value)
      setAt(null)
      trigger.current?.focus()
    }} />
  )
  return (
    <div className="list-view-tools" ref={ref}>
      <button
        ref={trigger}
        className="head-action"
        title={t('Sort workbenches')}
        aria-label={t('Sort workbenches')}
        aria-haspopup="menu"
        aria-expanded={at !== null}
        onClick={(e) => {
          if (at) return setAt(null)
          const r = e.currentTarget.getBoundingClientRect()
          setAt({ left: Math.max(8, Math.min(r.left, window.innerWidth - 268)), top: r.bottom + 4 })
        }}
      >
        ⚙
      </button>
      {at && (
        <div className="options-menu list-view-menu" role="menu" aria-label={t('Sort workbenches')}
          onKeyDown={(event) => menuKeys(event.nativeEvent)} style={at}>
          <MenuList>
            <p className="menu-heading">{t('Sort by')}</p>
            {item(t('Manual'), 'manual')}
            {item(t('Recently used'), 'recent')}
            {item(t('By name'), 'name')}
          </MenuList>
        </div>
      )}
    </div>
  )
}

const SORT_BY_LABEL: Record<SortBy, () => string> = { updated: () => t('Last updated'), created: () => t('Created'), name: () => t('Name') }

/** The ⚙ on the sessions heading: which sessions show, how the projects are ordered, how the sessions are. */
export function ListViewMenu(props: {
  view: ListView; onChange: (view: ListView) => void; projectChoices: () => SessionGroup[]; resetProjectOrder?: () => void
  /** Folds every project listed, or opens them when all are folded; unset with none listed. */
  onFoldAll?: () => void
  allFolded: boolean
}) {
  const { view } = props
  const [choosingProject, setChoosingProject] = useState(false)
  const choices = choosingProject || view.projectFilter ? props.projectChoices() : []
  const projectLabel = view.projectFilter && (choices.find((group) => group.key === view.projectFilter)?.label ?? folderName(view.projectFilter))
  const [at, setAt] = useState<{ left: number; offset: number; above: boolean } | null>(null)
  const close = useCallback(() => {
    setChoosingProject(false)
    setAt(null)
  }, [])
  const ref = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!at) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.isComposing || e.keyCode === 229) return
      e.stopPropagation()
      if (choosingProject) setChoosingProject(false)
      else {
        close()
        trigger.current?.focus()
      }
    }
    const onDown = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && close()
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('mousedown', onDown, true)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('mousedown', onDown, true)
    }
  }, [at, choosingProject, close])
  useLayoutEffect(() => {
    if (!at) return
    const selector = choosingProject ? '.project-filter-back' : '.list-view-menu button'
    ref.current?.querySelector<HTMLButtonElement>(selector)?.focus()
  }, [at, choosingProject])
  const set = (patch: Partial<ListView>) => props.onChange({ ...view, ...patch })
  const pickProject = (projectFilter?: string) => {
    set({ projectFilter })
    close()
    trigger.current?.focus()
  }
  const filter = STATUS_FILTERS.find((g) => g.key === view.statusFilter)
  return (
    <div className="list-view-tools" ref={ref}>
      {projectLabel && (
        <button
          className="session-filter"
          aria-label={t('Clear project filter ({project})', { project: projectLabel })}
          title={t('Clear project filter ({project})', { project: projectLabel })}
          onClick={() => {
            set({ projectFilter: undefined })
            trigger.current?.focus()
          }}
        >
          <span>{projectLabel}</span>
          <span aria-hidden="true">×</span>
        </button>
      )}
      {filter && (
        <button
          className="session-filter"
          aria-label={t('Clear status filter ({status})', { status: t(filter.label) })}
          title={t('Clear status filter ({status})', { status: t(filter.label) })}
          onClick={() => {
            set({ statusFilter: undefined })
            trigger.current?.focus()
          }}
        >
          <span>{t(filter.label)}</span>
          <span aria-hidden="true">×</span>
        </button>
      )}
      <button
        ref={trigger}
        className="head-action"
        title={t('Filter and sort')}
        aria-label={t('Filter and sort')}
        aria-haspopup="menu"
        aria-expanded={at !== null}
        onClick={(e) => {
          if (at) return close()
          const r = e.currentTarget.getBoundingClientRect()
          const below = window.innerHeight - r.bottom
          const above = below < 520 && r.top > below
          setAt({
            left: Math.max(8, Math.min(r.left, window.innerWidth - 268)),
            offset: (above ? window.innerHeight - r.top : r.bottom) + 4,
            above,
          })
        }}
      >
        ⚙
      </button>
      {at && (
        <div
          className="options-menu list-view-menu"
          role="menu"
          aria-label={t(choosingProject ? 'Filter by project' : 'Filter and sort')}
          onKeyDown={(event) => menuKeys(event.nativeEvent)}
          style={{ left: at.left, [at.above ? 'bottom' : 'top']: at.offset, maxHeight: `calc(100vh - ${at.offset + 8}px)` }}
        >
          {choosingProject ? (
            <MenuList>
              <button className="menu-item project-filter-back" role="menuitem" onClick={() => setChoosingProject(false)}>
                ‹ {t('Back to filters')}
              </button>
              <MenuItem label={t('All projects')} checked={view.projectFilter === undefined} onPick={() => pickProject()} />
              {choices.map((group) => (
                <MenuItem
                  key={group.key}
                  label={group.label}
                  detail={group.detail}
                  checked={view.projectFilter === group.key}
                  onPick={() => pickProject(group.key)}
                />
              ))}
            </MenuList>
          ) : <MenuList>
            <p className="menu-heading">{t('Show')}</p>
            <MenuItem label={t('All sessions')} checked={view.statusFilter === undefined} onPick={() => set({ statusFilter: undefined })} />
            {STATUS_FILTERS.map((g) => (
              <MenuItem key={g.key} label={t(g.label)} checked={view.statusFilter === g.key} onPick={() => set({ statusFilter: g.key })} />
            ))}
            <MenuItem label={t('Filter by project')} hint={projectLabel || undefined} arrow onPick={() => setChoosingProject(true)} />
            <hr />
            <p className="menu-heading">{t('Projects')}</p>
            <MenuItem label={t('Workbench first')} checked={view.projectsBy === undefined} onPick={() => set({ projectsBy: undefined })} />
            <MenuItem label={t('As arranged')} checked={view.projectsBy === 'hand'} onPick={() => set({ projectsBy: 'hand' })} />
            {props.onFoldAll && (
              <button className="menu-item" role="menuitem" onClick={() => {
                props.onFoldAll?.()
                close()
                trigger.current?.focus()
              }}>
                <span className="mi-text">
                  <span className="mi-label">{props.allFolded ? t('Expand all projects') : t('Collapse all projects')}</span>
                </span>
              </button>
            )}
            <hr />
            <p className="menu-heading">{t('Sessions')}</p>
            {(Object.keys(SORT_BY_LABEL) as SortBy[]).map((s) => (
              <MenuItem key={s} label={SORT_BY_LABEL[s]()} checked={view.sortBy === s} onPick={() => set({ sortBy: s, ascending: s === 'name' })} />
            ))}
            <hr />
            <button
              className="menu-item"
              role="menuitem"
              disabled={isDefaultListView(view) && !props.resetProjectOrder}
              onClick={() => {
                props.onChange(DEFAULT_LIST_VIEW)
                props.resetProjectOrder?.()
                close()
                trigger.current?.focus()
              }}
            >
              <span className="mi-text">
                <span className="mi-label">{t('Reset to default')}</span>
              </span>
            </button>
          </MenuList>}
        </div>
      )}
    </div>
  )
}

const TRANSCRIPT_VIEW_LABEL = { normal: 'Normal', thinking: 'Thinking summaries', verbose: 'Verbose' } as const

function TranscriptViewItems(props: { session: Session; onClose: () => void }) {
  const { view, choices, select } = useTranscriptViewOptions(props.session)
  return (
    <>
      <p className="menu-note">{t('Transcript view')} · {keysForPlatform('Ctrl+O')}</p>
      {choices.map((choice) => (
        <MenuItem key={choice} label={t(TRANSCRIPT_VIEW_LABEL[choice])} checked={view === choice} onPick={() => {
          select(choice)
          props.onClose()
        }} />
      ))}
      <hr />
    </>
  )
}

/** A workbench in a list to choose one from, with its color, as the sidebar shows it. */
function WorkbenchItem(props: { workbench: TabMoveTarget; onPick: () => void }) {
  const { name, color, here, holds } = props.workbench
  return (
    <button type="button" className="menu-item" role="menuitemradio" aria-checked={here} title={name} onClick={props.onPick}>
      <span className="wb-dot" data-color={color} aria-hidden="true" />
      <span className="mi-text">
        <span className="mi-label">{name}</span>
        {holds && !here && <span className="mi-detail">{t('Already shows it')}</span>}
      </span>
      {here && <span className="mi-check" aria-hidden="true">✓</span>}
    </button>
  )
}

/**
 * A tab's right-click menu: whether the session is shown as a chat
 * or as its terminal (two views of the same running agent), and closing the tab.
 */
export function TabMenu(props: {
  at: { x: number; y: number }
  /** The tab it was opened from by keyboard: focus goes into the menu, and back to the tab when it closes. */
  keyboardFrom?: HTMLElement
  session: Session
  onView: (view: SessionView) => void
  /** Continues the conversation the other way: in a terminal (as a copy) or as a chat with no terminal. */
  onContinueIn: (form: ContinueIn) => void
  /** Edits the session's name in place on its tab; unset for a new session not yet started. */
  onRename?: () => void
  onOpenTerminalWindow?: () => void
  /** Moves the tab to a window of its own, or from one back to where it was. */
  onMoveToWindow?: () => void
  onMoveBack?: () => void
  /** The workbenches it can be moved to, the one it is in among them, and moving it to one, or to a new one (null). Unset where it cannot be moved. */
  moveTargets?: readonly TabMoveTarget[]
  onMoveToWorkbench?: (id: string | null) => void
  onOpenShell?: (side?: 'right' | 'bottom') => void
  pinned: boolean
  onTogglePin: () => void
  onCloseTab: () => void
  /** Closes the pane's other tabs; unset when the pane has no others. */
  onCloseOthers?: () => void
  /** Close the tabs to the left or right of this one; unset when there are none there. */
  onCloseLeft?: () => void
  onCloseRight?: () => void
  /** Stops this conversation and starts a new one in the same folder; unset when there is none to leave. */
  onNewConversation?: () => void
  /** The agents the conversation can be handed to; unset when it cannot be. */
  /** `account`: the name of the account it takes over with, where it has more than one. */
  handOffTargets?: readonly { id: VendorId; label: string; account?: string }[]
  onHandOff?: (vendor: VendorId) => void
  onQuickCommands?: () => void
  /** Clears the input modes a program left on in this terminal and has it draw again; unset when it shows no terminal. */
  onResetTerminal?: () => void
  onClose: () => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  const { onClose } = props
  useMenuDismiss(ref, onClose, props.keyboardFrom)
  const place = useInWindow(ref, props.at.x, props.at.y)
  useLayoutEffect(() => {
    if (props.keyboardFrom) ref.current?.querySelector<HTMLElement>('.menu-item')?.focus()
  }, [props.keyboardFrom])
  const view = props.session.view ?? 'terminal'
  // A terminal session's own ID; a chat has none to show.
  const showsSessionId = !props.session.draft && view === 'terminal' && !runsChatOnly(props.session)
  const pick = (fn: () => void) => () => {
    fn()
    onClose()
  }
  // The branch its folder is on as the menu opens (none for a folder that is not a repository, or on a detached HEAD).
  const [branch, setBranch] = useState<string | null>(null)
  const folder = props.session.draft ? undefined : props.session.cwd
  useEffect(() => {
    if (!folder) return
    let live = true
    void window.oyakata.gitHead(folder).then((head) => live && setBranch(head && 'branch' in head ? head.branch : null), () => {})
    return () => {
      live = false
    }
  }, [folder])
  // The name other Claude Code sessions send messages to.
  const [messageName, setMessageName] = useState<string | null>(null)
  const { vendor, vendorSessionId } = props.session
  // The copy that some agents make for a terminal is made on this computer.
  const copiedHere = isHere(props.session.cwd) || !acpCopiesForTerminal(vendor)
  useEffect(() => {
    if (vendor !== 'claude' || !vendorSessionId) return
    let live = true
    void window.oyakata.messageName(vendorSessionId).then((name) => live && setMessageName(name))
    return () => {
      live = false
    }
  }, [vendor, vendorSessionId])
  return (
    <div
      ref={ref}
      className="options-menu tab-menu"
      role="menu"
      aria-label={t('Tab')}
      style={place}
      onMouseDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => menuKeys(e.nativeEvent)}
    >
      <MenuList>
        {!props.session.draft && hasChatView(props.session.vendor) && !runsChatOnly(props.session) && (
          <>
            <p className="menu-note">{t('Show as')}</p>
            <MenuItem label={t('Chat')} checked={view === 'chat'} onPick={pick(() => props.onView('chat'))} />
            <MenuItem label={t('Terminal')} checked={view === 'terminal'} onPick={pick(() => props.onView('terminal'))} />
            <hr />
          </>
        )}
        {!props.session.draft && vendor === 'claude' && (view === 'chat' || runsChatOnly(props.session)) && (
          <TranscriptViewItems session={props.session} onClose={onClose} />
        )}
        {canContinueChat(props.session) && (
          <>
            {acpForksChat(props.session.vendor) && (
              <MenuItem
                label={t('Fork conversation')}
                detail={t('Copy the conversation to a new chat tab. Both chats use the same files.')}
                onPick={pick(() => props.onContinueIn('fork-chat'))}
              />
            )}
            {usesCodexAppServer(props.session) && (
              <MenuItem
                label={t('Fork conversation')}
                detail={t('Copy the conversation to a new chat tab. Both chats use the same files.')}
                onPick={pick(() => props.onContinueIn('fork-chat'))}
              />
            )}
            {canChangeLocation(props.session) && (
              <MenuItem label={t('Change working location…')} onPick={pick(() => props.onContinueIn('change-worktree'))} />
            )}
            {copiedHere && (
              <MenuItem
                label={t('Continue in terminal')}
                detail={t('A new terminal tab with a copy of this conversation. This chat stays.')}
                onPick={pick(() => props.onContinueIn('terminal'))}
              />
            )}
            <hr />
          </>
        )}
        {!props.session.draft && (props.session.vendor === 'claude' || props.session.vendor === 'codex') && !runsChatOnly(props.session) && (
          <>
            <MenuItem
              label={t('Continue in chat')}
              detail={t('Stops this terminal and continues the conversation as a chat.')}
              onPick={pick(() => props.onContinueIn('chat'))}
            />
            <hr />
          </>
        )}
        {props.onRename && (
          <>
            <MenuItem label={t('Rename…')} detail={t('Or double-click the tab')} onPick={pick(props.onRename)} />
            <hr />
          </>
        )}
        {/* The rarer entries sit in lists beside their item, so the menu stays short. */}
        {/* The branch and the name are read as the menu opens: what is there for them from the start does not move
            the items below under the pointer, which would close the list it opened. */}
        {(folder || showsSessionId || (vendor === 'claude' && vendorSessionId)) && (
          <MenuSub label={t('Copy')} unavailable={!messageName && !showsSessionId && !(branch && folder)}>
            {messageName && <MenuItem label={t('Copy message name')} detail={messageName} onPick={pick(() => window.oyakata.copyText(messageName))} />}
            {showsSessionId && <MenuItem label={t('Copy session ID')} onPick={pick(() => window.oyakata.copyText(props.session.id))} />}
            {branch && folder && (
              /* Read again as it is picked: an agent may have switched branches since the menu opened. */
              <MenuItem label={t('Copy branch name')} detail={branch} onPick={pick(() => void window.oyakata.gitHead(folder).then((head) => {
                if (head && 'branch' in head) window.oyakata.copyText(head.branch)
              }, () => {}))} />
            )}
          </MenuSub>
        )}
        {!props.session.draft && <OpenInItems folder={props.session.cwd} pick={pick} />}
        {(props.onOpenTerminalWindow || props.onOpenShell || props.onQuickCommands || props.onResetTerminal) && (
          <MenuSub label={t('Terminal')}>
            {props.onOpenTerminalWindow && <MenuItem label={t('Open terminal in new window')} onPick={pick(props.onOpenTerminalWindow)} />}
            {props.onOpenShell && <MenuItem label={t('Open terminal here')} onPick={pick(() => props.onOpenShell?.())} />}
            {props.onOpenShell && view === 'terminal' && !runsChatOnly(props.session) && (
              <>
                <MenuItem label={t('Split terminal right')} onPick={pick(() => props.onOpenShell?.('right'))} />
                <MenuItem label={t('Split terminal down')} onPick={pick(() => props.onOpenShell?.('bottom'))} />
              </>
            )}
            {props.onQuickCommands && <MenuItem label={t('Quick commands…')} onPick={pick(props.onQuickCommands)} />}
            {props.onResetTerminal && (
              <MenuItem
                label={t('Reset terminal')}
                detail={t('Use it when the mouse or keys act oddly. The agent keeps running.')}
                onPick={pick(props.onResetTerminal)}
              />
            )}
          </MenuSub>
        )}
        <hr />
        {props.onNewConversation && <MenuItem label={t('New conversation in this session')} onPick={pick(props.onNewConversation)} />}
        {props.handOffTargets && props.handOffTargets.length > 0 && (
          <MenuSub label={t('Hand off to')}>
            {props.handOffTargets.map((v) => <MenuItem key={v.id} label={v.label} detail={v.account} onPick={pick(() => props.onHandOff?.(v.id))} />)}
          </MenuSub>
        )}
        {props.moveTargets && (
          <MenuSub label={t('Move to workbench')}>
            {props.moveTargets.map((w) => <WorkbenchItem key={w.id} workbench={w} onPick={pick(() => !w.here && props.onMoveToWorkbench?.(w.id))} />)}
            <hr />
            <MenuItem label={t('New workbench')} onPick={pick(() => props.onMoveToWorkbench?.(null))} />
          </MenuSub>
        )}
        {props.onMoveToWindow && <MenuItem label={t('Move to new window')} onPick={pick(props.onMoveToWindow)} />}
        {props.onMoveBack && <MenuItem label={t('Move back to main window')} onPick={pick(props.onMoveBack)} />}
        <MenuItem label={t(props.pinned ? 'Unpin tab' : 'Pin tab')} toggle checked={props.pinned} onPick={pick(props.onTogglePin)} />
        <MenuItem label={t('Close tab')} detail={`${keysForPlatform('Ctrl+W')} · ${t('The session keeps running')}`} onPick={pick(props.onCloseTab)} />
        {props.onCloseOthers && <MenuItem label={t('Close other tabs')} onPick={pick(props.onCloseOthers)} />}
        {props.onCloseLeft && <MenuItem label={t('Close tabs to the left')} onPick={pick(props.onCloseLeft)} />}
        {props.onCloseRight && <MenuItem label={t('Close tabs to the right')} onPick={pick(props.onCloseRight)} />}
      </MenuList>
    </div>
  )
}
