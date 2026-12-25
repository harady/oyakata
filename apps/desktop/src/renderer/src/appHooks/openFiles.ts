// Files opened in tabs of the workbench shown: in an editor, or as a page beside the session. From the side
// panel, a link in a chat or a terminal, or a definition gone to in another editor.

import type { Dispatch, RefObject, SetStateAction } from 'react'
import {
  activateTab,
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

export function createOpenFiles(ctx: {
  /** The workbench shown, the pane in use in it, and how its layout is changed. */
  wb: Workbench
  focusedId: string
  changeLayout: (fn: (layout: LayoutNode) => LayoutNode) => void
  setFocusedPaneId: (paneId: string) => void
  /** The tabs of files only looked at. */
  previewFiles: ReadonlySet<string>
  setPreviewFiles: Dispatch<SetStateAction<ReadonlySet<string>>>
  setEditorJump: (jump: EditorJump | null) => void
  /** Called for a file opened from a chat, and for a page linked in a terminal. */
  openChatEditorRef: RefObject<(file: OpenChatEditor) => void>
  previewTerminalHtmlRef: RefObject<(link: terminals.TerminalLink) => void>
}) {
  const { wb, focusedId, changeLayout, setFocusedPaneId, previewFiles, setPreviewFiles, setEditorJump, openChatEditorRef, previewTerminalHtmlRef } = ctx
  const previewHtmlBeside = (path: string, sessionId?: string) => {
    const tab = htmlPreviewTabId(path)
    const holder = paneHolding(wb.layout, tab)
    if (holder) {
      changeLayout(layout => activateTab(layout, holder.id, tab))
      setFocusedPaneId(holder.id)
      return
    }
    const sourceId = (sessionId && paneHolding(wb.layout, sessionId)?.id) || focusedId
    const placed = splitPane(wb.layout, sourceId, 'right', tab)
    changeLayout(layout => layout === wb.layout ? placed.layout : splitPane(layout, sourceId, 'right', tab).layout)
    setFocusedPaneId(placed.paneId)
  }
  /**
   * Opens a file as a tab: where it is open already, else in the pane in use, in the place of a
   * file only looked at there. `keep` (a double press) keeps it; else it is only looked at until
   * it is edited.
   */
  const openEditorTab = (path: string, keep: boolean) => {
    const id = fileTabId(path)
    const holder = paneHolding(wb.layout, id)
    const target = holder ?? findPane(wb.layout, focusedId)
    if (!target) return
    const shown = target.sessionId
    if (holder) changeLayout((l) => activateTab(l, holder.id, id))
    else if (shown && isFileTab(shown) && previewFiles.has(shown)) changeLayout((l) => replaceTab(l, target.id, shown, id))
    else changeLayout((l) => setPaneSession(l, target.id, id))
    setFocusedPaneId(target.id)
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
      void openPdf(path).then((opened) => { if (!opened) openEditorTab(path, keep) })
    } else {
      const paneId = openEditorTab(path, keep)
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
