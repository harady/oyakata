// Where a pane's agent works, at the lower left: the folder, whether it is the repository's main
// folder or one of its worktrees, and the branch checked out there. A click on the folder, a
// worktree or the branch opens what can be done with it; nothing here switches branches. The
// branch is read when useGitHead reads it, and again when the pane gets the focus.

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from 'react'
import { folderName } from '@oyakata/core'
import type { SessionWorktree } from '@oyakata/core'
import { BranchIcon } from './agentMark'
import { MenuItem, MenuList, menuKeys } from './agents'
import { openFileWith } from './files'
import { headDetail, headLabel, useGitHead } from './gitHead'
import { t } from './i18n'
import { useInWindow, useMenuDismiss } from './popup'
import { revealLabel } from './terminalSearch'

/** Asks a session's message box for its "add a working folder" action, when it has one now. */
export const ADD_FOLDER_EVENT = 'oyakata:add-working-folder'
export type AddFolderRequest = { sessionId: string; offer: (run: () => void) => void }

type Chip = 'folder' | 'worktree' | 'branch'
type Action = { label: string; run: () => void }
type Open = { chip: Chip; from: HTMLElement; actions: Action[] }

export function PaneLocation(props: { sessionId: string; folder: string; busy: boolean; focused: boolean; onOpenShell?: () => void }) {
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
    void window.oyakata.worktreeOf(folder).then((tree) => live && setFound({ folder, tree }), () => {})
    return () => {
      live = false
    }
  }, [folder])
  const tree = head && found?.folder === folder ? found.tree : undefined

  const [open, setOpen] = useState<Open | null>(null)
  // Counts what was asked for, so an answer that comes late opens nothing.
  const asked = useRef(0)
  const close = useCallback(() => {
    asked.current += 1
    setOpen(null)
  }, [])
  useEffect(close, [folder, close])

  const folderActions = (path: string): Action[] => [
    { label: revealLabel(), run: () => void openFileWith(path, undefined, 'reveal').then((why) => { if (why) window.alert(t(why)) }) },
    { label: t('Copy path'), run: () => window.oyakata.copyText(path) },
  ]
  // The repository on GitHub, when origin is there; asked when a menu opens, not for every pane.
  const github = () => window.oyakata.githubRepositoryOf(folder).catch(() => null)

  const show = async (chip: Chip, from: HTMLElement) => {
    if (open?.chip === chip) return close()
    const mine = ++asked.current
    const actions: Action[] = []
    if (chip === 'folder') {
      actions.push(...folderActions(tree ? tree.root : folder))
      const repo = await github()
      if (repo) actions.unshift({ label: t('Open repository on GitHub'), run: () => void window.open(`https://github.com/${repo}`) })
      window.dispatchEvent(new CustomEvent<AddFolderRequest>(ADD_FOLDER_EVENT, {
        detail: { sessionId: props.sessionId, offer: (run) => actions.push({ label: t('Add working folder…'), run }) },
      }))
      if (props.onOpenShell) actions.push({ label: t('Open terminal here'), run: props.onOpenShell })
    } else if (chip === 'worktree' && tree) {
      actions.push(...folderActions(tree.path))
    } else if (chip === 'branch' && head) {
      const name = headLabel(head)
      actions.push({ label: t('Copy branch name'), run: () => window.oyakata.copyText(name) })
      // A detached head has no page of its own to open.
      const branch = 'branch' in head ? head.branch : undefined
      const repo = branch ? await github() : undefined
      if (repo && branch) {
        const path = branch.split('/').map(encodeURIComponent).join('/')
        actions.push({ label: t('Open on GitHub'), run: () => void window.open(`https://github.com/${repo}/tree/${path}`) })
      }
    }
    if (mine === asked.current && from.isConnected) setOpen({ chip, from, actions })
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
        {chip('folder', 'loc-folder', folder, folderName(tree ? tree.root : folder))}
        {tree !== undefined && (tree
          ? chip('worktree', 'loc-kind', tree.path, `${t('Worktree')} ${folderName(tree.path)}`)
          : <span className="loc-kind">{t('Local')}</span>)}
        {head && chip('branch', 'loc-branch', headDetail(head), <><BranchIcon size={11} /> {headLabel(head)}</>)}
      </div>
      {open && <ChipMenu open={open} onClose={close} />}
    </>
  )
}

/** The menu of one chip, standing above it. */
function ChipMenu(props: { open: Open; onClose: () => void }) {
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
        {open.actions.map(({ label, run }) => (
          <MenuItem key={label} label={label} onPick={() => { onClose(); run() }} />
        ))}
      </MenuList>
    </div>
  )
}
