// Where a pane's agent works, at the lower left: the folder, the machine it is on when that is not
// this computer, whether it is the repository's main folder or one of its worktrees, and the branch
// checked out there. A click on the folder, a worktree, local, the machine or the branch opens what
// can be done with it; nothing here switches branches itself: the agent is asked to, in its message box.
// The branch is read when useGitHead reads it, and again when the pane gets the focus.

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from 'react'
import { folderName, isHere, worktreeLabel, type FolderLeftOutWhy } from '@oyakata/core'
import type { SessionWorktree } from '@oyakata/core'
import { BranchIcon } from './agentMark'
import { MenuItem, MenuList, menuKeys, useAgentInfo } from './agents'
import { MenuSub } from './menuSub'
import { machineOf } from './moveSends'
import { farFile } from './farFile'
import { openFileWith } from './files'
import { fileManagerOpens } from '../../shared/openThere'
import { headDetail, headLabel, useGitHead } from './gitHead'
import { t } from './i18n'
import { useInWindow, useMenuDismiss } from './popup'
import { revealLabel } from './terminalSearch'

/** Asks a session's message box for its "add a working folder" action, when it has one now. */
export const ADD_FOLDER_EVENT = 'oyakata:add-working-folder'
export type AddFolderRequest = { sessionId: string; offer: (run: () => void) => void }

type Chip = 'folder' | 'folders' | 'worktree' | 'local' | 'branch'
type Action = { label: string; run: () => void }
/** A line of a menu, one that only says something, or a rule between its groups. */
type Entry = Action | { note: string } | 'sep'
type Open = {
  chip: Chip
  from: HTMLElement
  entries: Entry[]
  /** The branch menu's list of branches to ask the agent to switch to, with the one checked out now. */
  switching?: { current: string | undefined; ask: (branch: string) => void }
}

const LEFT_OUT: Record<FolderLeftOutWhy, string> = {
  missing: '{folder} is not there, so the agent was not given it.',
  untrusted: 'You have not trusted {folder}, so the agent was not given it. Add it again in Settings → New sessions.',
  unsupported: '{folder}: this agent cannot be given other folders here.',
}

/** Groups of lines, with a rule between those that have any. */
const grouped = (groups: Action[][]): Entry[] =>
  groups.filter((g) => g.length > 0).flatMap((g, i): Entry[] => (i > 0 ? ['sep', ...g] : g))

export function PaneLocation(props: {
  sessionId: string
  folder: string
  /** What the folder is shown as when not by its own name: a bot's folder, by the bot's name. */
  label?: string
  /** What another folder of its project is shown as. */
  nameOf: (folder: string) => string
  /** The folders added to this session after it started, which can be taken away again. */
  addedFolders?: string[]
  onRemoveFolder?: (folder: string) => void
  busy: boolean
  focused: boolean
  onOpenShell?: () => void
  /** A new session in this folder, with this agent. */
  onNewSession?: () => void
  /** Puts a request in the session's message box for its agent; why it could not be, or null. */
  onAskAgent?: (message: string) => string | null
}) {
  const { folder, focused } = props
  const { head, readHead } = useGitHead(folder, props.busy)
  useEffect(() => {
    if (focused) void readHead()
  }, [focused, readHead])
  // Undefined until asked, so a worktree is never called local for a moment.
  const [found, setFound] = useState<{ folder: string; tree: SessionWorktree | null }>()
  // Asked beside the branch, not after it, so both show at once.
  useEffect(() => {
    let live = true
    const look = () => void window.oyakata.worktreeOf(folder).then((tree) => live && setFound({ folder, tree }), () => {})
    look()
    // On another machine, not known before it is connected: nothing is said of it until then.
    const stop = isHere(folder) ? undefined : window.oyakata.onFoldersElsewhere(look)
    return () => {
      live = false
      stop?.()
    }
  }, [folder])
  const tree = head && found?.folder === folder ? found.tree : undefined
  // Known from the folder itself, so said before that machine is connected.
  const machine = machineOf(folder)
  // The other folders of its project, as the running agent was started with them.
  const others = useAgentInfo(props.sessionId)?.folders

  const [open, setOpen] = useState<Open | null>(null)
  // Counts what was asked for, so an answer that comes late opens nothing.
  const asked = useRef(0)
  const close = useCallback(() => {
    asked.current += 1
    setOpen(null)
  }, [])
  useEffect(close, [folder, close])

  // File Explorer goes to no folder over SSH.
  const reveal = (path: string): Action[] => (fileManagerOpens(path) ? [
    { label: revealLabel(), run: () => void openFileWith(path, undefined, 'reveal').then((why) => { if (why) window.alert(t(why)) }) },
  ] : [])
  // As the machine it is on writes it.
  const copyPath = (path: string): Action => ({ label: t('Copy path'), run: () => window.oyakata.copyText(farFile(path)?.path ?? path) })
  // The repository on GitHub, when origin is there; asked when a menu opens, not for every pane.
  const github = () => window.oyakata.githubRepositoryOf(folder).catch(() => null)

  const show = async (chip: Chip, from: HTMLElement) => {
    if (open?.chip === chip) return close()
    const mine = ++asked.current
    let entries: Entry[] = []
    let switching: Open['switching']
    if (chip === 'folder') {
      // Look at it, then copy and add, then the terminal; a rule between each.
      const root = tree ? tree.root : folder
      const repo = await github()
      const add: Action[] = []
      window.dispatchEvent(new CustomEvent<AddFolderRequest>(ADD_FOLDER_EVENT, {
        detail: { sessionId: props.sessionId, offer: (run) => add.push({ label: t('Add working folder…'), run }) },
      }))
      entries = grouped([
        [...reveal(root), ...(repo ? [{ label: t('Open repository on GitHub'), run: () => void window.open(`https://github.com/${repo}`) }] : [])],
        [copyPath(root), ...add],
        props.onOpenShell ? [{ label: t('Open in terminal pane'), run: props.onOpenShell }] : [],
      ])
    } else if (chip === 'folders' && others) {
      const removable = (props.addedFolders ?? []).map((path) => ({ label: t('Remove {folder}', { folder: props.nameOf(path) }), run: () => props.onRemoveFolder?.(path) }))
      entries = [
        ...others.given.map((path) => { const [show] = reveal(path); return show ? { label: props.nameOf(path), run: show.run } : { note: props.nameOf(path) } }),
        ...others.leftOut.map(({ path, why }) => ({ note: t(LEFT_OUT[why], { folder: props.nameOf(path) }) })),
        ...(removable.length ? ['sep' as const, ...removable] : []),
      ]
    } else if (chip === 'worktree' && tree) {
      entries = [...reveal(tree.path), copyPath(tree.path)]
    } else if (chip === 'local') {
      if (props.onNewSession) entries = [{ label: t('New session in this folder'), run: props.onNewSession }]
    } else if (chip === 'branch' && head) {
      const name = headLabel(head)
      entries = [{ label: t('Copy branch name'), run: () => window.oyakata.copyText(name) }]
      // A detached head has no page of its own to open.
      const branch = 'branch' in head ? head.branch : undefined
      const repo = branch ? await github() : undefined
      if (repo && branch) {
        const path = branch.split('/').map(encodeURIComponent).join('/')
        entries.push({ label: t('Open on GitHub'), run: () => void window.open(`https://github.com/${repo}/tree/${path}`) })
      }
      // Oyakata switches nothing itself: the agent is asked to, in its message box, to be read and sent.
      const ask = props.onAskAgent
      if (ask) {
        switching = {
          current: branch,
          ask: (target) => {
            const why = ask(`Switch to the branch "${target}".`)
            if (why) window.alert(why)
          },
        }
      }
    }
    if (mine === asked.current && from.isConnected) setOpen({ chip, from, entries, switching })
  }

  const chip = (kind: Chip, className: string, title: string | undefined, children: ReactNode) => (
    <button
      type="button"
      className={`loc-chip ${className}`}
      title={title}
      aria-haspopup="menu"
      aria-expanded={open?.chip === kind}
      onClick={(e: MouseEvent<HTMLButtonElement>) => void show(kind, e.currentTarget)}
    >
      {children}
    </button>
  )

  return (
    <>
      <div className="pane-location">
        {chip('folder', 'loc-folder', folder, props.label ?? folderName(tree ? tree.root : folder))}
        {others && others.given.length + others.leftOut.length > 0 && chip(
          'folders',
          'loc-kind',
          [...others.given, ...others.leftOut.map((f) => f.path)].join('\n'),
          `+${others.given.length}${others.leftOut.length ? ` · ${t('{n} not given', { n: others.leftOut.length })}` : ''}`,
        )}
        {machine
          ? chip('local', 'loc-machine', machine.label, machine.name)
          : tree === null && chip('local', 'loc-kind', undefined, t('Local'))}
        {tree && chip('worktree', 'loc-tree', tree.path, `${t('Worktree')} ${worktreeLabel(tree)}`)}
        {head && chip('branch', 'loc-branch', headDetail(head), <><BranchIcon size={11} /><span className="loc-name">{headLabel(head)}</span></>)}
      </div>
      {open && <ChipMenu open={open} folder={folder} onClose={close} />}
    </>
  )
}

/** The menu of one chip, standing above it. */
function ChipMenu(props: { open: Open; folder: string; onClose: () => void }) {
  const { open, onClose } = props
  const ref = useRef<HTMLDivElement>(null)
  const at = open.from.getBoundingClientRect()
  const { left } = useInWindow(ref, at.left, 0)
  // A press on the chip that opened it is left to the chip, whose click closes it.
  const inside = useMemo(() => ({
    current: { contains: (node: Node) => Boolean(ref.current?.contains(node) || open.from.contains(node)) } as HTMLElement,
  }), [open.from])
  useMenuDismiss(inside, onClose, open.from)
  useLayoutEffect(() => {
    ref.current?.querySelector<HTMLElement>('.menu-item')?.focus()
  }, [open])
  const { switching } = open
  return (
    <div
      ref={ref}
      className="options-menu tab-menu loc-menu"
      role="menu"
      aria-label={open.from.textContent ?? ''}
      style={{ left, bottom: window.innerHeight - at.top + 4 }}
      onMouseDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => menuKeys(e.nativeEvent)}
    >
      <MenuList>
        {switching && (
          <MenuSub label={t('Switch branch')} hint={t('Asks the agent')} stay>
            <BranchList folder={props.folder} current={switching.current} onPick={(name) => { onClose(); if (name !== switching.current) switching.ask(name) }} />
          </MenuSub>
        )}
        {open.entries.map((entry, i) => entry === 'sep'
          ? <div key={`sep${i}`} className="menu-sep" role="separator" />
          : 'note' in entry ? <p key={entry.note} className="menu-note">{entry.note}</p>
          : <MenuItem key={entry.label} label={entry.label} onPick={() => { onClose(); entry.run() }} />)}
      </MenuList>
    </div>
  )
}

/** The repository's branches, newest first, with a box to narrow them. */
function BranchList(props: { folder: string; current: string | undefined; onPick: (branch: string) => void }) {
  const [names, setNames] = useState<string[]>()
  const [query, setQuery] = useState('')
  useEffect(() => {
    let live = true
    void window.oyakata.comparisonBranches(props.folder).then((found) => live && setNames(found), () => live && setNames([]))
    return () => {
      live = false
    }
  }, [props.folder])
  const shown = (names ?? []).filter((n) => n.toLowerCase().includes(query.trim().toLowerCase()))
  const list = useRef<HTMLDivElement>(null)
  return (
    <>
      <input
        className="menu-search"
        type="text"
        autoFocus
        spellCheck={false}
        placeholder={t('Search branches…')}
        aria-label={t('Search branches…')}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return
          if (e.key === 'ArrowDown') {
            e.preventDefault()
            list.current?.querySelector<HTMLElement>('.menu-item')?.focus()
          } else if (e.key === 'Enter' && shown[0]) {
            e.preventDefault()
            props.onPick(shown[0])
          }
        }}
      />
      <div ref={list} className="menu-scroll">
        {shown.map((name) => (
          <MenuItem key={name} label={name} checked={name === props.current} onPick={() => props.onPick(name)} />
        ))}
        {names && shown.length === 0 && <p className="menu-note">{t('No matching branches')}</p>}
      </div>
    </>
  )
}
