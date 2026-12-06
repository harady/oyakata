// A folder's files as a tree, in the right sidebar. A folder is read when it is opened, and read
// again (with what git says of the files) when something in the folder changes: the main process
// watches it while the tree is shown, so an agent's edits show at once. Nothing is looked at
// every so often. A file opens as a file the chat names does (openFile); right-click gives the
// same menu as a file a terminal names. Files and folders dropped from the file manager are
// copied in: on a folder, into it; on a file, beside it; elsewhere, into the top. Nothing is
// written over (see copyIntoFolder).

import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent, type MouseEvent } from 'react'
import { FILE_PATH_DRAG, markFor, parseFileMarks, type FileLinkPosition, type FileMark, type FileMarks, type FolderListing } from '@oyakata/core'
import { openFile, watchFolder } from './files'
import { matchAppShortcut } from './shortcutChoices'
import { FileTreeDialog, type FileTreeAction } from './fileTreeDialog'
import { t } from './i18n'
import * as terminals from './terminalPool'
import { pathsOf } from './terminalSearch'

/** The folders opened in each folder's tree, kept while the app runs (a tree shown again opens as it was). */
const openedIn = new Map<string, Set<string>>()

/** The letter a changed file shows at its right, and what it says. */
const LETTER: Partial<Record<FileMark, [string, string]>> = {
  modified: ['M', 'Modified'],
  added: ['A', 'Added'],
  untracked: ['U', 'New'],
  deleted: ['D', 'Deleted'],
  conflict: ['!', 'Conflict'],
}

interface Row {
  path: string
  name: string
  depth: number
  folder: boolean
  link?: boolean
  mark: FileMark | null
  /** A row saying the folder has more than is shown. */
  more?: true
}

/**
 * Runs a read one at a time: asked again while one is under way, it runs once more when that
 * ends, so changes coming close together make at most two reads.
 */
function oneAtATime(read: () => Promise<void>): () => void {
  let running = false
  let again = false
  const run = (): void => {
    if (running) {
      again = true
      return
    }
    running = true
    void read().finally(() => {
      running = false
      if (again) {
        again = false
        run()
      }
    })
  }
  return run
}

const joinPath = (folder: string, path: string) => `${folder.replace(/[\\/]+$/, '')}${folder.includes('\\') ? '\\' : '/'}${path.replace(/\//g, folder.includes('\\') ? '\\' : '/')}`

/** Why a file or folder dropped in was not copied, in words. */
const SKIPPED = { link: 'a link, or holds one', inside: 'a folder into itself', failed: 'could not be copied' } as const

/** Images the app shows in its own viewer rather than as text. */
const IMAGE = /\.(png|jpe?g|gif|webp|svg)$/i

/** `onOpen` opens a file as a tab: only looked at, or (`keep`, a double press) kept open. */
export function FileTree(props: { folder: string; onOpen: (path: string, keep: boolean, position?: FileLinkPosition) => void }) {
  const { folder } = props
  const [listings, setListings] = useState<ReadonlyMap<string, FolderListing | null>>(new Map())
  const [opened, setOpened] = useState<ReadonlySet<string>>(() => openedIn.get(folder) ?? new Set())
  const [marks, setMarks] = useState<FileMarks | null>(null)
  const [focused, setFocused] = useState('')
  const [action, setAction] = useState<{ kind: FileTreeAction; sub: string; from: HTMLElement; target?: { path: string; name: string; folder: boolean } } | null>(null)
  // The folder ('' for the top) files dragged from the file manager would be copied into.
  const [dropAt, setDropAt] = useState<string | null>(null)
  const openedRef = useRef(opened)
  openedRef.current = opened
  const list = useRef<HTMLUListElement>(null)

  const readFolder = useCallback(
    async (sub: string) => {
      const listing = await window.oyakata.folderEntries(folder, sub).catch(() => null)
      setListings((m) => new Map(m).set(sub, listing))
    },
    [folder],
  )

  useEffect(() => {
    let live = true
    const readAll = oneAtATime(async () => {
      await Promise.all(['', ...openedRef.current].map(readFolder))
    })
    const readMarks = oneAtATime(async () => {
      const status = await window.oyakata.folderStatus(folder).catch(() => null)
      if (live) setMarks(status ? parseFileMarks(status.out, status.under) : null)
    })
    readAll()
    readMarks()
    const stop = watchFolder(folder, () => {
      readAll()
      readMarks()
    })
    return () => {
      live = false
      stop()
    }
  }, [folder, readFolder])

  const toggle = useCallback(
    (path: string) => {
      setOpened((was) => {
        const next = new Set(was)
        if (next.has(path)) next.delete(path)
        else {
          next.add(path)
          void readFolder(path)
        }
        openedIn.set(folder, next)
        return next
      })
    },
    [folder, readFolder],
  )

  /** An entry gone or renamed: it, and what was opened inside it, is no longer remembered as opened. */
  const forget = useCallback(
    (path: string) => {
      setOpened((was) => {
        const next = new Set([...was].filter((p) => p !== path && !p.startsWith(`${path}/`)))
        openedIn.set(folder, next)
        return next
      })
    },
    [folder],
  )

  // The rows shown: each folder's files under it while it is open.
  const rows = useMemo(() => {
    const out: Row[] = []
    const add = (sub: string, depth: number) => {
      const listing = listings.get(sub)
      if (!listing) return
      for (const e of listing.entries) {
        const path = sub ? `${sub}/${e.name}` : e.name
        out.push({ path, name: e.name, depth, folder: e.folder, link: e.link, mark: marks ? markFor(marks, path, e.folder) : null })
        if (e.folder && opened.has(path)) add(path, depth + 1)
      }
      if (listing.more) out.push({ path: `${sub}/…`, name: t('More files are not shown'), depth, folder: false, mark: null, more: true })
    }
    add('', 0)
    return out
  }, [listings, opened, marks])

  const choose = (row: Row, keep = false) => {
    if (row.more) return
    if (row.folder) {
      if (!keep) toggle(row.path)
      return
    }
    const path = joinPath(folder, row.path)
    // An image is shown in the app's viewer; any other file opens as a tab to read and edit.
    if (IMAGE.test(path)) void openFile(path)
    else props.onOpen(path, keep)
  }

  /** Where a drop on this row (or, with none, on the tree around the rows) copies to. */
  const dropTarget = (row?: Row) => (!row ? '' : row.folder ? row.path : row.path.includes('/') ? row.path.slice(0, row.path.lastIndexOf('/')) : '')
  const onDragOver = (e: DragEvent, row?: Row) => {
    // Only files from the file manager (or another app), not text or the app's own tabs.
    if (!e.dataTransfer.types.includes('Files')) return
    e.preventDefault()
    e.stopPropagation()
    e.dataTransfer.dropEffect = 'copy'
    setDropAt(dropTarget(row))
  }
  const onDragLeave = (e: DragEvent) => {
    if (!list.current?.contains(e.relatedTarget as Node | null)) setDropAt(null)
  }
  const onDrop = (e: DragEvent, row?: Row) => {
    if (!e.dataTransfer.types.includes('Files')) return
    e.preventDefault()
    e.stopPropagation()
    setDropAt(null)
    const sources = Array.from(e.dataTransfer.files, (f) => window.oyakata.pathForFile(f)).filter(Boolean)
    if (!sources.length) return
    const into = dropTarget(row)
    void window.oyakata.copyIntoFolder(folder, into, sources).then((done) => {
      if (!done) return alert(t('The files could not be copied here.'))
      // The folder copied into is opened, to show what came.
      if (into && !openedRef.current.has(into)) toggle(into)
      else void readFolder(into)
      if (done.skipped.length) alert(t('Not copied: {names}', { names: done.skipped.map((s) => `${s.name} (${t(SKIPPED[s.why])})`).join(', ') }))
    })
  }

  const menu = (e: MouseEvent<HTMLElement>, row?: Row) => {
    e.stopPropagation()
    e.preventDefault()
    if (row?.more) return
    setFocused(row?.path ?? '')
    const from = e.currentTarget
    const sub = dropTarget(row)
    const item = (kind: FileTreeAction, label: string) => ({ label, run: () => setAction({ kind, sub, from }) })
    const fileActions = [item('file', 'New file…'), item('folder', 'New folder…')]
    if (!row || row.folder) fileActions.push(item('search', 'Find in folder…'))
    // On an entry: its own name and its removal, to the trash (never for good), as the file managers do.
    if (row) {
      const own = (kind: FileTreeAction, label: string) => ({ label, run: () => setAction({ kind, sub, from, target: { path: row.path, name: row.name, folder: row.folder } }) })
      fileActions.push(own('rename', 'Rename…'), own('delete', 'Move to trash…'))
    }
    const link: terminals.TerminalLink = { kind: 'file', target: row ? joinPath(folder, row.path) : folder, sessionId: '', cwd: folder }
    window.dispatchEvent(new CustomEvent(terminals.LINK_MENU_EVENT, { detail: { link, x: e.clientX, y: e.clientY, fileActions } }))
  }

  // Up and down move along the rows; right opens a folder (or goes into it), left closes it (or
  // goes up to its folder); Enter opens.
  const onKey = (e: KeyboardEvent) => {
    const at = Math.max(0, rows.findIndex((r) => r.path === focused))
    const row = rows[at]
    if (matchAppShortcut(e.nativeEvent) === 'copyTreeRelativePath') {
      if (row && !row.more) {
        e.preventDefault()
        const { relative } = pathsOf(joinPath(folder, row.path), folder)
        if (relative && !e.repeat) void window.oyakata.copyText(relative)
      }
      return
    }
    let next: string | undefined
    if (e.key === 'ArrowDown') next = rows[Math.min(rows.length - 1, at + 1)]?.path
    else if (e.key === 'ArrowUp') next = rows[Math.max(0, at - 1)]?.path
    else if (e.key === 'Home') next = rows[0]?.path
    else if (e.key === 'End') next = rows[rows.length - 1]?.path
    else if (e.key === 'ArrowRight' && row?.folder) {
      if (opened.has(row.path)) next = rows[at + 1]?.depth === row.depth + 1 ? rows[at + 1]!.path : undefined
      else toggle(row.path)
    } else if (e.key === 'ArrowLeft' && row) {
      if (row.folder && opened.has(row.path)) toggle(row.path)
      else if (row.path.includes('/')) next = row.path.slice(0, row.path.lastIndexOf('/'))
    } else if (e.key === 'Enter' && row) choose(row)
    else return
    e.preventDefault()
    if (next === undefined) return
    setFocused(next)
    list.current?.querySelector<HTMLElement>(`[data-path="${CSS.escape(next)}"]`)?.focus()
  }

  const top = listings.get('')
  if (top === null) return <p className="changes-none">{t('This folder cannot be read')}</p>
  if (top === undefined) return <p className="changes-note">{t('Loading…')}</p>
  const tabbable = rows.some((r) => r.path === focused) ? focused : rows[0]?.path
  const tree = (
    <ul
      className={`file-tree${dropAt === '' ? ' drop-into' : ''}`}
      role="tree"
      aria-label={t('Files')}
      ref={list}
      tabIndex={rows.length ? undefined : 0}
      onKeyDown={onKey}
      onContextMenu={(event) => menu(event)}
      onDragOver={(e) => onDragOver(e)}
      onDragLeave={onDragLeave}
      onDrop={(e) => onDrop(e)}
    >
      {!rows.length && <li className="changes-none" role="none">{t('No files')}</li>}
      {rows.map((row) => {
        const letter = row.mark && !row.folder ? LETTER[row.mark] : undefined
        return (
          <li
            key={row.path}
            data-path={row.path}
            role="treeitem"
            aria-level={row.depth + 1}
            aria-expanded={row.folder ? opened.has(row.path) : undefined}
            aria-keyshortcuts={row.more ? undefined : 'Control+Alt+Shift+C'}
            tabIndex={row.path === tabbable ? 0 : -1}
            className={`file-row${row.mark ? ` mark-${row.mark}` : ''}${row.more ? ' more' : ''}${row.folder && dropAt === row.path ? ' drop-into' : ''}`}
            style={{ paddingLeft: 6 + row.depth * 12 }}
            title={row.more ? undefined : row.path}
            onFocus={() => setFocused(row.path)}
            draggable={!row.more}
            onDragStart={(e) => {
              // To a terminal, which writes the path in (see the pane in App.tsx).
              e.dataTransfer.setData(FILE_PATH_DRAG, joinPath(folder, row.path))
              e.dataTransfer.effectAllowed = 'copy'
            }}
            onClick={() => choose(row)}
            onDoubleClick={() => choose(row, true)}
            onContextMenu={(e) => menu(e, row)}
            onDragOver={(e) => onDragOver(e, row)}
            onDrop={(e) => onDrop(e, row)}
          >
            <span className="file-twist" aria-hidden="true">
              {row.folder ? (opened.has(row.path) ? '▾' : '▸') : ''}
            </span>
            <span className="file-name">{row.name}</span>
            {row.link && <span className="file-link">{t('Link')}</span>}
            {letter && (
              <span className="file-mark" title={t(letter[1])}>
                {letter[0]}
              </span>
            )}
          </li>
        )
      })}
    </ul>
  )
  return (
    <>
      {tree}
      {action && <FileTreeDialog action={action.kind} folder={folder} sub={action.sub} target={action.target} onRenamed={(from) => {
        // A folder renamed or gone is no longer open under its old name (nor what was opened inside it).
        forget(from)
        void readFolder(action.sub)
      }} onTrashed={(path) => {
        forget(path)
        void readFolder(action.sub)
      }} onClose={() => {
        setAction(null)
        action.from.focus()
      }} onCreated={(path) => {
        if (action.sub && !openedRef.current.has(action.sub)) toggle(action.sub)
        else void readFolder(action.sub)
        if (action.kind === 'file') props.onOpen(path, true)
      }} onFound={(match) => props.onOpen(match.path, true, { line: match.line, column: match.column })} />}
    </>
  )
}
