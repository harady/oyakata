import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { CodexFollowUpEdit } from '../../shared/api'
import { t } from './i18n'

export type QueuedMessageChange = Extract<CodexFollowUpEdit, { kind: 'edit' | 'move' }>

/** The same inline editor and ordering controls for both kinds of chat queue. */
/** A queued message being changed: the words now, and as they were. `went`: it was sent with the words now. */
export interface OpenEdit {
  id: number
  text: string
  was: string
  /** The paths of the files queued with them. */
  files?: readonly string[]
  went?: true
}

export function QueuedMessageRows<T extends { id: number; text: string; attachments?: readonly { path: string }[] }>({
  entries, held, onChange, onEditing, onTyped, onLeft, actions,
}: {
  entries: readonly T[]
  held?: boolean
  onChange: (change: QueuedMessageChange) => boolean | Promise<boolean>
  /** Told as one begins to be changed, with what reads the change as it is; what it returns is called once that is done. */
  onEditing?: (open: () => OpenEdit | null) => () => void
  /** Told of a change as it is typed, and null once there is none to keep. */
  onTyped: (edit: OpenEdit | null) => void
  /** A change neither saved nor canceled: this list went from the page, another is changed now, or its message is gone. */
  onLeft: (edit: OpenEdit) => void
  actions: (entry: T, index: number) => ReactNode
}) {
  const [editing, setEditing] = useState<OpenEdit | null>(null)
  const open = useRef<OpenEdit | null>(null)
  const edit = (next: OpenEdit | null) => {
    open.current = next
    told.current.onTyped(next && next.text.trim() && next.text !== next.was ? next : null)
    setEditing(next)
  }
  const isEditing = entries.some((entry) => entry.id === editing?.id)
  const told = useRef({ onEditing, onTyped, onLeft })
  told.current = { onEditing, onTyped, onLeft }
  const leave = () => {
    const left = open.current
    open.current = null
    if (left) told.current.onTyped(null)
    if (left && !left.went && left.text.trim() && left.text !== left.was) told.current.onLeft(left)
  }
  useEffect(() => {
    if (!isEditing) return
    const over = told.current.onEditing?.(() => open.current)
    return () => {
      leave()
      over?.()
    }
  }, [isEditing])
  const save = async (draft: OpenEdit) => {
    if (await onChange({ kind: 'edit', id: draft.id, text: draft.text }) && open.current === draft) edit(null)
  }
  return entries.map((entry, index) => {
    const { id, text } = entry
    const files = entry.attachments?.length ?? 0
    return (
      <li key={id} className={held ? 'queued-message-row chat-sent-card' : 'queued-message-row'}>
        {held && <span className="chat-sent-state">{t('Queued')}</span>}
        {editing?.id === id ? (
          <>
            <textarea autoFocus aria-label={t('Edit queued message')} value={editing.text} onChange={(e) => edit({ ...editing, text: e.target.value })} />
            <span className="queued-message-actions">
              <button className="mini" onClick={() => edit(null)}>{t('Cancel')}</button>
              <button className="mini" disabled={!editing.text.trim() && !files} onClick={() => void save(editing)}>{t('Save')}</button>
            </span>
          </>
        ) : (
          <>
            <span className={held ? 'chat-sent-text' : 'codex-follow-up-text'} title={text}>{text || t('Attachments')}{files ? ` (${files})` : ''}</span>
            <span className="queued-message-actions">
              <button className="mini" onClick={() => {
                leave()
                edit({ id, text, was: text, files: (entry.attachments ?? []).map((a) => a.path) })
              }}>{t('Edit')}</button>
              <button className="mini" aria-label={t('Move queued message up')} title={t('Move queued message up')} disabled={index === 0} onClick={() => void onChange({ kind: 'move', id, by: -1 })}>↑</button>
              <button className="mini" aria-label={t('Move queued message down')} title={t('Move queued message down')} disabled={index === entries.length - 1} onClick={() => void onChange({ kind: 'move', id, by: 1 })}>↓</button>
              {actions(entry, index)}
            </span>
          </>
        )}
      </li>
    )
  })
}
