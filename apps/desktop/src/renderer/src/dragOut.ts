// A file of the file list being dragged. It is the file itself that is dragged, as from the file
// manager, so other programs take it too; the app's own places still have to know it as one of the list's.

import { useSyncExternalStore } from 'react'
import { isDrivePath, isNetworkPath } from '@oyakata/core'

/** Whether a file has a path here that another program can read: on this computer's own drives. */
export function canDragOut(path: string): boolean {
  return !isNetworkPath(path) && (isDrivePath(path) || path.startsWith('/'))
}

let dragged: string | null = null

/** The path of the list's file being dragged over this window; null for one from elsewhere, or that left the window meanwhile. */
export const draggedFromList = () => dragged

/** A row of the list being dragged, as the panes take it. */
export interface ListDrag {
  /** The file to open in a pane dropped on, for one that opens as a tab; null for a folder, a picture or another the app shows apart. */
  opens: string | null
}

let listDrag: ListDrag | null = null
/** Ends the list's drag under way, as when it is dropped. */
let endListDrag: (() => void) | null = null
const listeners = new Set<() => void>()
const setListDrag = (drag: ListDrag | null) => {
  if (listDrag === drag) return
  listDrag = drag
  for (const heard of listeners) heard()
}
const listen = (heard: () => void) => {
  listeners.add(heard)
  return () => void listeners.delete(heard)
}

/** The row of the list being dragged over this window, or null. */
export const useListDrag = () => useSyncExternalStore(listen, () => listDrag)

/**
 * A row of the list starts being dragged, within the page or (see dragOut) as the file itself: until it
 * is dropped, let go or taken out of the window, the panes offer to open it.
 */
export function dragFromList(drag: ListDrag): void {
  let ended = false
  const over = () => {
    ended = true
    dragged = null
    if (endListDrag === over) endListDrag = null
    // Only this drag's: a later one may have started meanwhile.
    if (listDrag === drag) setListDrag(null)
    document.removeEventListener('dragleave', left, true)
    document.removeEventListener('drop', dropped, true)
    document.removeEventListener('dragend', over, true)
    document.removeEventListener('pointerdown', over, true)
    document.removeEventListener('dragover', seen, true)
  }
  const left = (e: DragEvent) => {
    if (!e.relatedTarget) over()
  }
  // Whoever takes the drop asks what it is first.
  const dropped = () => setTimeout(over)
  document.addEventListener('dragleave', left, true)
  document.addEventListener('drop', dropped, true)
  document.addEventListener('dragend', over, true)
  document.addEventListener('pointerdown', over, true)
  // Once it is seen over the window: a page changed as it starts may call it off, and a file the
  // system was not handed after all (see dragOut in main) is never dragged.
  const seen = () => {
    document.removeEventListener('dragover', seen, true)
    if (!ended) setListDrag(drag)
  }
  document.addEventListener('dragover', seen, true)
  endListDrag = over
}

/** Hands the drag of a file over to the system. The page hears nothing of its end when that is outside. */
export function dragOut(path: string): void {
  dragged = path
  const end = endListDrag
  // Not handed to the system (the file went meanwhile): no drag goes on, and a file dragged in from
  // another program later is not taken for this one.
  void window.oyakata.dragFileOut(path).catch(() => false).then((handed) => {
    if (!handed && endListDrag === end) end?.()
  })
}
