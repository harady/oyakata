// A file of the file list being dragged. It is the file itself that is dragged, as from the file
// manager, so other programs take it too; the app's own places still have to know it as one of the list's.

import { isDrivePath, isNetworkPath } from '@oyakata/core'

/** Whether a file has a path here that another program can read: on this computer's own drives. */
export function canDragOut(path: string): boolean {
  return !isNetworkPath(path) && (isDrivePath(path) || path.startsWith('/'))
}

let dragged: string | null = null

/** The path of the list's file being dragged over this window; null for one from elsewhere, or that left the window meanwhile. */
export const draggedFromList = () => dragged

/** Hands the drag of a file over to the system. The page hears nothing of its end when that is outside. */
export function dragOut(path: string): void {
  dragged = path
  const over = () => {
    dragged = null
    document.removeEventListener('dragleave', left, true)
    document.removeEventListener('drop', dropped, true)
    document.removeEventListener('pointerdown', over, true)
  }
  const left = (e: DragEvent) => {
    if (!e.relatedTarget) over()
  }
  // Whoever takes the drop asks what it is first.
  const dropped = () => setTimeout(over)
  document.addEventListener('dragleave', left, true)
  document.addEventListener('drop', dropped, true)
  document.addEventListener('pointerdown', over, true)
  window.oyakata.dragFileOut(path)
}
