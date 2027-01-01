// A folder's files as a tree, in the right sidebar. A folder is read when it is opened, and read
// again (with what git says of the files) when something in the folder changes: the main process
// watches it while the tree is shown, so an agent's edits show at once. Nothing is looked at
// every so often. A file opens as a file the chat names does (openFile); right-click gives the
// same menu as a file a terminal names. Files and folders dropped from the file manager are
// copied in: on a folder, into it; on a file, beside it; elsewhere, into the top. Nothing is
// written over (see copyIntoFolder).

import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent, type MouseEvent } from 'react'
import { FILE_PATH_DRAG, isHere, isPdfFile, markFor, parseFileMarks, type FileLinkPosition, type FileMark, type FileMarks, type FolderListing, parsePlace } from '@oyakata/core'
import { mediaType } from '../../shared/mediaType'
import { canDragOut, draggedFromList, dragFromList, dragOut } from './dragOut'
import { openFile, watchFolder } from './files'
import { matchAppShortcut } from './shortcutChoices'
import { FileTreeDialog, type FileTreeAction } from './fileTreeDialog'
import { t } from './i18n'
import { keepRecent } from './keptRecent'
import * as terminals from './terminalPool'
import { pathsOf } from './terminalSearch'
import { buildRows, onlyFolderIn, type Row } from './fileTreeRows'

/** The folders opened in each folder's tree, kept while the app runs (a tree shown again opens as it was). */
const openedIn = new Map<string, Set<string>>()
/** What was last read of each of the folders shown lately: drawn at once when shown again, and read anew. */
const readIn = new Map<string, { listings: ReadonlyMap<string, FolderListing | null>; marks: FileMarks | null }>()
const FOLDERS_KEPT = 6

/** The letter a changed file shows at its right, and what it says. */
const LETTER: Partial<Record<FileMark, [string, string]>> = {
  modified: ['M', 'Modified'],
  added: ['A', 'Added'],
  untracked: ['U', 'New'],
  deleted: ['D', 'Deleted'],
  conflict: ['!', 'Conflict'],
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

/** A folder and the folders above it, top first (a folder inside a compact row opens with them). */
const chainTo = (path: string) => path.split('/').map((_, i, all) => all.slice(0, i + 1).join('/'))

const joinPath = (folder: string, path: string) => `${folder.replace(/[\\/]+$/, '')}${folder.includes('\\') ? '\\' : '/'}${path.replace(/\//g, folder.includes('\\') ? '\\' : '/')}`

/** A path as its own machine writes it. */
const pathThere = (place: string) => parsePlace(place)?.path ?? place

/** Why a file or folder dropped in was not copied, in words. */
const SKIPPED = { link: 'a link, or holds one', inside: 'a folder into itself', failed: 'could not be copied' } as const

/** Images the app shows in its own viewer rather than as text. */
const IMAGE = /\.(png|jpe?g|gif|webp|svg)$/i

/** `onOpen` opens a file as a tab: only looked at, or (`keep`, a double press) kept open. */
export function FileTree(props: { folder: string; onOpen: (path: string, keep: boolean, position?: FileLinkPosition) => void }) {
  const { folder } = props
  // On another machine nothing is dropped in, and what is deleted is not in the trash.
  const machine = parsePlace(folder)?.machine ?? null
  const [apart, setApart] = useState(false)
  const [listings, setListings] = useState<ReadonlyMap<string, FolderListing | null>>(() => readIn.get(folder)?.listings ?? new Map())
  const [opened, setOpened] = useState<ReadonlySet<string>>(() => openedIn.get(folder) ?? new Set())
  const [marks, setMarks] = useState<FileMarks | null>(() => readIn.get(folder)?.marks ?? null)
  useEffect(() => {
    if (listings.get('')) keepRecent(readIn, folder, { listings, marks }, FOLDERS_KEPT)
  }, [folder, listings, marks])
  const [focused, setFocused] = useState('')
  const [action, setAction] = useState<{ kind: FileTreeAction; sub: string; from: HTMLElement; target?: { path: string; name: string; folder: boolean } } | null>(null)
  // The folder ('' for the top) files dragged from the file manager would be copied into.
  const [dropAt, setDropAt] = useState<string | null>(null)
  const openedRef = useRef(opened)
  openedRef.current = opened
  const listingsRef = useRef(listings)
  listingsRef.current = listings
  const list = useRef<HTMLUListElement>(null)

  const readFolder = useCallback(
    async (sub: string) => {
      const answer = await window.oyakata.folderEntries(folder, sub).catch(() => null)
      const cutOff = !!answer && 'apart' in answer
      setApart(cutOff)
      // What was read before the connection was lost stays in view.
      if (cutOff) return
      const listing = answer
      setListings((m) => new Map(m).set(sub, listing))
      // A folder holding only a folder is shown with it on one row: the inner one is read too.
      const inner = onlyFolderIn(listing)
      if (inner !== null) await readFolder(`${sub}/${inner}`.replace(/^\//, ''))
    },
    [folder],
  )

  useEffect(() => {
    let live = true
    const readAll = oneAtATime(async () => {
      // The top and the open folders, and the folders joined on a row (shown closed too), whose
      // names change when something comes into them.
      const joined = [...listingsRef.current].filter(([, l]) => onlyFolderIn(l) !== null).map(([sub]) => sub)
      await Promise.all([...new Set(['', ...openedRef.current, ...joined])].map(readFolder))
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

  // Cut off, it is asked for again as the window comes back, and when the machine is reached anew (told as a change).
  useEffect(() => {
    if (!apart) return
    const again = () => void Promise.all(['', ...openedRef.current].map(readFolder))
    window.addEventListener('focus', again)
    return () => window.removeEventListener('focus', again)
  }, [apart, readFolder])

  /** Opens or closes a row's folder. Opened, all the folders of a compact row are (it may split later). */
  const toggle = useCallback(
    (paths: readonly string[]) => {
      setOpened((was) => {
        const next = new Set(was)
        if (next.has(paths[0]!)) next.delete(paths[0]!)
        else {
          for (const p of paths) next.add(p)
          void readFolder(paths[0]!)
        }
        openedIn.set(folder, next)
        return next
      })
    },
    [folder, readFolder],
  )

  /** Opens a folder (with the folders above it), whatever it was. */
  const reveal = useCallback(
    (path: string) => {
      setOpened((was) => {
        const next = new Set(was)
        for (const p of chainTo(path)) next.add(p)
        openedRef.current = next
        openedIn.set(folder, next)
        return next
      })
      void readFolder(path)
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
  const rows = useMemo(() => buildRows(listings, opened, (path, isFolder) => (marks ? markFor(marks, path, isFolder) : null), t('More files are not shown')), [listings, opened, marks])

  const choose = (row: Row, keep = false) => {
    if (row.more) return
    if (row.folder) {
      if (!keep) toggle(row.parts.map((p) => p.path))
      return
    }
    const path = joinPath(folder, row.path)
    // An image is shown in the app's viewer; any other file opens as a tab to read and edit.
    if (IMAGE.test(path)) void openFile(path)
    else props.onOpen(path, keep)
  }

  /** The file a pane opens as a tab when this row is dropped on it (see Pane); null for one shown apart, as pressing it does. */
  const opensInPane = (row: Row): string | null => {
    const path = joinPath(folder, row.path)
    return row.more || row.folder || IMAGE.test(path) || (isHere(path) && (mediaType(path) || isPdfFile(path))) ? null : path
  }

  /** Whether other programs can be given this row by dragging it: a file, not a link, which may lead anywhere. */
  const goesOut = (row: Row) => !row.more && !row.folder && !row.link && canDragOut(joinPath(folder, row.path))

  /** Where a drop on this row (or, with none, on the tree around the rows) copies to. */
  const dropTarget = (row?: Row) => (!row ? '' : row.folder ? row.path : row.path.includes('/') ? row.path.slice(0, row.path.lastIndexOf('/')) : '')
  const onDragOver = (e: DragEvent, row?: Row) => {
    // Only files from the file manager (or another app), not text, the app's own tabs or a file of a list.
    if (machine || draggedFromList() || !e.dataTransfer.types.includes('Files')) return
    e.preventDefault()
    e.stopPropagation()
    e.dataTransfer.dropEffect = 'copy'
    setDropAt(dropTarget(row))
  }
  const onDragLeave = (e: DragEvent) => {
    if (!list.current?.contains(e.relatedTarget as Node | null)) setDropAt(null)
  }
  const onDrop = (e: DragEvent, row?: Row) => {
    if (machine || draggedFromList() || !e.dataTransfer.types.includes('Files')) return
    e.preventDefault()
    e.stopPropagation()
    setDropAt(null)
    const sources = Array.from(e.dataTransfer.files, (f) => window.oyakata.pathForFile(f)).filter(Boolean)
    if (!sources.length) return
    const into = dropTarget(row)
    void window.oyakata.copyIntoFolder(folder, into, sources).then((done) => {
      if (!done) return alert(t('The files could not be copied here.'))
      // The folder copied into is opened, to show what came.
      if (into && !openedRef.current.has(into)) reveal(into)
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
    // On a name of a compact row ("main" of "src/main/java"): that folder, as if it were a row of its own.
    // Off any name (the slash, the space beside it, a key press), it is the last folder, which the row's own path names.
    const hit = (e.target as HTMLElement).closest<HTMLElement>('[data-segment]')?.dataset.segment
    const segment = row && row.parts.length > 1 ? (row.parts.find((p) => p.path === hit) ?? row.parts[row.parts.length - 1]) : undefined
    const at = segment && row ? { ...row, path: segment.path, name: segment.name, parts: [segment] } : row
    const sub = dropTarget(at)
    const item = (kind: FileTreeAction, label: string) => ({ label, run: () => setAction({ kind, sub, from }) })
    const fileActions = [item('file', 'New file…'), item('folder', 'New folder…')]
    if (!at || at.folder) fileActions.push(item('search', 'Find in folder…'))
    // On an entry: its own name and its removal, to the trash (never for good here), as the file managers do.
    if (at) {
      const own = (kind: FileTreeAction, label: string) => ({ label, run: () => setAction({ kind, sub, from, target: { path: at.path, name: at.name, folder: at.folder } }) })
      if (goesOut(at)) {
        const path = joinPath(folder, at.path)
        fileActions.push({ label: 'Save as…', run: () => {
          void window.oyakata.saveCopy(path).then((why) => { if (why) alert(t(why)) })
        } })
      }
      fileActions.push(own('rename', 'Rename…'), own('delete', machine ? 'Delete permanently…' : 'Move to trash…'))
    }
    const link: terminals.TerminalLink = { kind: 'file', target: at ? joinPath(folder, at.path) : folder, sessionId: '', cwd: folder }
    window.dispatchEvent(new CustomEvent(terminals.LINK_MENU_EVENT, { detail: { link, x: e.clientX, y: e.clientY, fileActions, isFolder: !at || at.folder } }))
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
      if (row.open) next = rows[at + 1]?.depth === row.depth + 1 ? rows[at + 1]!.path : undefined
      else toggle(row.parts.map((p) => p.path))
    } else if (e.key === 'ArrowLeft' && row) {
      const top = row.parts[0]?.path ?? row.path
      if (row.folder && row.open) toggle(row.parts.map((p) => p.path))
      else if (top.includes('/')) next = top.slice(0, top.lastIndexOf('/'))
    } else if (e.key === 'Enter' && row) choose(row)
    else return
    e.preventDefault()
    if (next === undefined) return
    setFocused(next)
    list.current?.querySelector<HTMLElement>(`[data-path="${CSS.escape(next)}"]`)?.focus()
  }

  const top = listings.get('')
  const cutOff = machine && apart && <p className="changes-note" role="status">{t('Not connected to {machine}. Open or restart a session there to connect.', { machine: machine.name })}</p>
  if (cutOff && !top) return cutOff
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
            aria-expanded={row.folder ? row.open : undefined}
            aria-keyshortcuts={row.more ? undefined : 'Control+Alt+Shift+C'}
            tabIndex={row.path === tabbable ? 0 : -1}
            className={`file-row${row.mark ? ` mark-${row.mark}` : ''}${row.more ? ' more' : ''}${row.folder && dropAt === row.path ? ' drop-into' : ''}`}
            style={{ paddingLeft: 6 + row.depth * 12 }}
            title={row.more ? undefined : row.path}
            onFocus={() => setFocused(row.path)}
            draggable={!row.more}
            onPointerDown={(e) => {
              if (e.button === 0 && goesOut(row)) window.oyakata.readyDragOut(joinPath(folder, row.path))
            }}
            onDragStart={(e) => {
              // To a terminal, which writes the path in, and to a pane, which opens the file (see Pane).
              e.dataTransfer.setData(FILE_PATH_DRAG, pathThere(joinPath(folder, row.path)))
              e.dataTransfer.effectAllowed = 'copy'
              dragFromList({ opens: opensInPane(row) })
              if (!goesOut(row)) return
              e.preventDefault()
              dragOut(joinPath(folder, row.path))
            }}
            onClick={() => choose(row)}
            onDoubleClick={() => choose(row, true)}
            onContextMenu={(e) => menu(e, row)}
            onDragOver={(e) => onDragOver(e, row)}
            onDrop={(e) => onDrop(e, row)}
          >
            <span className="file-twist" aria-hidden="true">
              {row.folder ? (row.open ? '▾' : '▸') : ''}
            </span>
            <span className="file-name">
              {row.parts.length > 1
                ? row.parts.map((part, i) => (
                    <span key={part.path}>
                      {i > 0 && '/'}
                      <span data-segment={part.path}>{part.name}</span>
                    </span>
                  ))
                : row.name}
            </span>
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
      {cutOff || (machine && <p className="changes-note">{t('These files are on {machine}.', { machine: machine.name })}</p>)}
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
        if (action.sub && !openedRef.current.has(action.sub)) reveal(action.sub)
        else void readFolder(action.sub)
        if (action.kind === 'file') props.onOpen(path, true)
      }} onFound={(match) => props.onOpen(match.path, true, { line: match.line, column: match.column })} />}
    </>
  )
}
