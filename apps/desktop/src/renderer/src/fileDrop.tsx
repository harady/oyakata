// A file of the file list dragged over a pane. Near an edge it splits the pane and opens there, as a
// tab dragged to that edge does; in the middle it goes where the pane's own content takes it: a chat
// attaches it, a terminal writes its path, and a page, a file or an empty pane opens it as a tab.
// Before it is let go, the pane says which. Over a chat or a terminal the edges are narrower, and
// over a chat's message box it is always attached, so that a file meant for the agent is not opened
// beside it. Files from other programs are not taken here: the chat and the terminal take them as before.

import { useState, type DragEvent } from 'react'
import { FILE_PATH_DRAG, type DropSide } from '@oyakata/core'
import { draggedFromList, type ListDrag } from './dragOut'
import { t } from './i18n'

/** What a pane shows, as a file dropped on it goes. */
export type FileDropPane = 'chat' | 'terminal' | 'opens'

/** Where in a pane a file of the list is over: an edge, or the middle with what it does there. */
type FileDropZone = Exclude<DropSide, 'center'> | 'here' | 'attach' | 'path'

/** How near an edge splits: over a chat or a terminal, the outer 15% of it; over the rest, a quarter as for tabs. */
const NARROW_EDGE = 0.15
const EDGE = 0.25

function edgeAt(e: DragEvent<HTMLElement>, within: number): Exclude<DropSide, 'center'> | null {
  const r = e.currentTarget.getBoundingClientRect()
  if (!r.width || !r.height) return null
  const x = (e.clientX - r.left) / r.width
  const y = (e.clientY - r.top) / r.height
  const edges: [Exclude<DropSide, 'center'>, number][] = [
    ['left', x],
    ['right', 1 - x],
    ['top', y],
    ['bottom', 1 - y],
  ]
  const [side, distance] = edges.reduce((a, b) => (b[1] < a[1] ? b : a))
  return distance < within ? side : null
}

const over = (e: DragEvent<HTMLElement>, box: DOMRect | undefined) =>
  !!box && e.clientX >= box.left && e.clientX <= box.right && e.clientY >= box.top && e.clientY <= box.bottom

export function FileDropTarget(props: {
  drag: ListDrag
  pane: FileDropPane | 'empty'
  /** Where it starts, below the pane's header. */
  top: number
  /** The chat's message box, which always attaches. */
  messageBox: () => Element | null
  /** Opens the file in the pane, or (an edge) in a pane split off on that side. */
  onOpen: (path: string, side: DropSide) => void
  onAttach: (files: File[]) => void
  onWritePath: (path: string) => void
}) {
  const [zone, setZone] = useState<FileDropZone | null>(null)
  const opens = props.drag.opens

  const zoneAt = (e: DragEvent<HTMLElement>): FileDropZone | null => {
    // A file of this computer is dragged as the file itself (see dragOut); one of another is only a path.
    const asFile = e.dataTransfer.types.includes('Files')
    switch (props.pane) {
      case 'chat':
        if (opens && !over(e, props.messageBox()?.getBoundingClientRect())) {
          const side = edgeAt(e, NARROW_EDGE)
          if (side) return side
        }
        return asFile ? 'attach' : null
      case 'terminal':
        return (opens && edgeAt(e, NARROW_EDGE)) || 'path'
      case 'opens':
        return opens ? (edgeAt(e, EDGE) ?? 'here') : null
      case 'empty':
        return opens ? 'here' : null
    }
  }

  return (
    <div
      className="drop-target file-drop-target"
      style={{ top: props.top }}
      onDragOver={(e) => {
        const at = zoneAt(e)
        if (at !== zone) setZone(at)
        if (!at) return
        e.preventDefault()
        e.dataTransfer.dropEffect = 'copy'
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setZone(null)
      }}
      onDrop={(e) => {
        const at = zoneAt(e)
        setZone(null)
        if (!at) return
        e.preventDefault()
        e.stopPropagation()
        if (at === 'attach') props.onAttach(Array.from(e.dataTransfer.files))
        else if (at === 'path') {
          const path = draggedFromList() ?? e.dataTransfer.getData(FILE_PATH_DRAG)
          if (path) props.onWritePath(path)
        } else if (opens) props.onOpen(opens, at === 'here' ? 'center' : at)
      }}
    >
      {zone === 'attach' || zone === 'path' ? (
        // Handed to the pane's session, as a file from another program is.
        <div className="chat-drop" aria-hidden="true">
          {zone === 'attach' ? t('Drop to attach') : t('Write the path')}
        </div>
      ) : zone && (
        <div className={`drop-zone zone-${zone === 'here' ? 'center' : zone} file-drop-zone`}>
          <span className="drop-zone-says">{zone === 'here' ? t('Open in this pane') : t('Open here')}</span>
        </div>
      )}
    </div>
  )
}
