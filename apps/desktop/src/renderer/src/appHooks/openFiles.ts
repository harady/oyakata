// Files opened in tabs of the workbench shown: in an editor, or as a page beside the session. From the side
// panel, a link in a chat or a terminal, or a definition gone to in another editor. Opened from a session,
// they go beside it (see besidePlace in @oyakata/core), and the session keeps the focus.

import type { Dispatch, RefObject, SetStateAction } from 'react'
import {
  activateTab,
  besidePlace,
  canSplit,
  roomToOpenBeside,
  fileTabId,
  findPane,
  htmlPreviewTabId,
  insidePath,
  isFileTab,
  isHere,
  isPdfFile,
  paneHolding,
  replaceTab,
  setPaneSession,
  splitPane,
  type FileLinkPosition,
  type LayoutNode,
  type Workbench,
} from '@oyakata/core'
import { closedSince } from '../closedSince'
import { setOpenFileAt } from '../codeNavigation'
import { farFile } from '../farFile'
import type { EditorJump } from '../fileEditor'
import { openPdf, showMedia, type OpenChatEditor } from '../files'
import { forgetText } from '../outsideFiles'
import * as terminals from '../terminalPool'
import { pathsOf } from '../terminalSearch'

/** Whether a pane on screen has room for a file or page split off beside it (see MIN_BESIDE_PANE). One not on screen has not. */
export function roomBeside(paneId: string): boolean {
  const box = document.querySelector(`.pane[data-pane-id="${CSS.escape(paneId)}"]`)?.getBoundingClientRect()
  return !!box && roomToOpenBeside(box.width)
}

/** Whether the pane can be split at all, as by hand: for a preview the person asked to see to the side. */
const roomToSplit = (paneId: string): boolean => {
  const box = document.querySelector(`.pane[data-pane-id="${CSS.escape(paneId)}"]`)?.getBoundingClientRect()
  return !!box && box.width > 0 && canSplit(box.width, box.height, 'right')
}

/** A layout with `tab` beside `paneId` (see besidePlace), and the pane it is in. */
export function placeBeside(layout: LayoutNode, paneId: string, tab: string, keepShown = false): { layout: LayoutNode; paneId: string } {
  const place = besidePlace(layout, paneId, keepShown ? roomToSplit(paneId) : roomBeside(paneId), keepShown)
  if ('splitFrom' in place) return splitPane(layout, place.splitFrom, 'right', tab)
  return { layout: setPaneSession(layout, place.paneId, tab), paneId: place.paneId }
}

export function createOpenFiles(ctx: {
  /** The workbench shown, the pane in use in it, and how its layout is changed. */
  wb: Workbench
  focusedId: string
  changeLayout: (fn: (layout: LayoutNode) => LayoutNode) => void
  setFocusedPaneId: (paneId: string) => void
  /** Called with the pane something was opened in, to show it where another is maximized. */
  showPane: (paneId: string) => void
  /** The tabs of files only looked at. */
  previewFiles: ReadonlySet<string>
  setPreviewFiles: Dispatch<SetStateAction<ReadonlySet<string>>>
  setEditorJump: (jump: EditorJump | null) => void
  /** Called for a file opened from a chat, and for a page linked in a terminal. */
  openChatEditorRef: RefObject<(file: OpenChatEditor) => void>
  previewTerminalHtmlRef: RefObject<(link: terminals.TerminalLink) => void>
}) {
  const { wb, focusedId, changeLayout, setFocusedPaneId, showPane, previewFiles, setPreviewFiles, setEditorJump, openChatEditorRef, previewTerminalHtmlRef } = ctx
  const previewHtmlBeside = (path: string, sessionId?: string) => {
    const tab = htmlPreviewTabId(path)
    const holder = paneHolding(wb.layout, tab)
    if (holder) {
      changeLayout(layout => activateTab(layout, holder.id, tab))
      showPane(holder.id)
      return
    }
    // What it shows stays in view, a file being edited as well as a session.
    const sourceId = (sessionId && paneHolding(wb.layout, sessionId)?.id) || focusedId
    const placed = placeBeside(wb.layout, sourceId, tab, true)
    changeLayout(layout => layout === wb.layout ? placed.layout : placeBeside(layout, sourceId, tab, true).layout)
    showPane(placed.paneId)
  }
  /**
   * Opens a file as a tab: where it is open already, else beside the session in use (in the pane in
   * use when that shows a file), in the place of a file only looked at there. `keep` (a double press)
   * keeps it; else it is only looked at until it is edited. `focus`: its pane takes the focus, as for one
   * opened from the side panel to work on; from a chat or a terminal, the session keeps it and its input.
   */
  const openEditorTab = (path: string, keep: boolean, focus = false) => {
    const id = fileTabId(path)
    const holder = paneHolding(wb.layout, id)
    const place = holder ? { paneId: holder.id } : besidePlace(wb.layout, focusedId, roomBeside(focusedId))
    if ('splitFrom' in place) {
      const placed = splitPane(wb.layout, place.splitFrom, 'right', id)
      changeLayout((l) => (l === wb.layout ? placed.layout : splitPane(l, place.splitFrom, 'right', id).layout))
      if (!keep) setPreviewFiles((was) => new Set(was).add(id))
      if (focus) setFocusedPaneId(placed.paneId)
      else showPane(placed.paneId)
      return placed.paneId
    }
    const target = findPane(wb.layout, place.paneId)
    if (!target) return
    const shown = target.sessionId
    if (holder) changeLayout((l) => activateTab(l, holder.id, id))
    else if (shown && isFileTab(shown) && previewFiles.has(shown)) changeLayout((l) => replaceTab(l, target.id, shown, id))
    else changeLayout((l) => setPaneSession(l, target.id, id))
    if (focus) setFocusedPaneId(target.id)
    else showPane(target.id)
    setPreviewFiles((was) => {
      const next = new Set(was)
      if (!holder && shown && isFileTab(shown) && was.has(shown)) next.delete(shown)
      if (keep) next.delete(id)
      else if (!holder) next.add(id)
      return next
    })
    return target.id
  }
  const openFileTab = (path: string, keep: boolean, position?: FileLinkPosition) => {
    if (isHere(path) && showMedia(path)) return
    if (isHere(path) && isPdfFile(path)) {
      void openPdf(path).then((opened) => { if (!opened) openEditorTab(path, keep, true) })
    } else {
      const paneId = openEditorTab(path, keep, true)
      if (position && paneId) setEditorJump({ path, position, workbenchId: wb.id, paneId })
    }
  }
  // Go to Definition in an editor, to another file.
  setOpenFileAt((path, position) => openFileTab(path, true, position))
  openChatEditorRef.current = ({ editorPath: path, asked, origin, position }) => {
    // File checks can finish after the person has switched to another conversation or workbench.
    if (origin && (origin.workbenchId !== wb.id || origin.paneId !== focusedId || findPane(wb.layout, focusedId)?.sessionId !== origin.sessionId)) return
    const asPage = !position && isHere(path) && /\.html?$/i.test(path)
    const tab = asPage ? htmlPreviewTabId(path) : fileTabId(path)
    // And after they have closed the very tab it was to show.
    if (closedSince(tab, asked) && !paneHolding(wb.layout, tab)) return forgetText(path)
    if (asPage) previewHtmlBeside(path)
    else {
      const paneId = openEditorTab(path, false)
      setEditorJump(position && paneId ? { path, position, workbenchId: wb.id, paneId } : null)
    }
  }
  // A terminal's HTML link, modifier-clicked: shown beside the session when it is in its folder,
  // else opened as any file is.
  previewTerminalHtmlRef.current = (link) => {
    const absolute = /^([a-z]:[\\/]|[\\/])/i.test(link.target) ? link.target : `${(link.cwd ?? '').replace(/[\\/]+$/, '')}/${link.target}`
    const { relative } = pathsOf(absolute, link.cwd)
    if (!farFile(link.target, link.cwd) && relative && insidePath(relative)) previewHtmlBeside(absolute, link.sessionId)
    else terminals.openTerminalLink(link)
  }
  /** A file only looked at becomes one kept open (edited, or pressed twice). */
  const keepFile = (id: string) =>
    setPreviewFiles((was) => {
      if (!was.has(id)) return was
      const next = new Set(was)
      next.delete(id)
      return next
    })
  return { previewHtmlBeside, openEditorTab, openFileTab, keepFile }
}
