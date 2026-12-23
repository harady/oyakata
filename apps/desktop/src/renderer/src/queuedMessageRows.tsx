import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { CodexFollowUpEdit } from '../../shared/api'
import { t } from './i18n'

export type QueuedMessageChange = Extract<CodexFollowUpEdit, { kind: 'edit' | 'move' }>

/** The same inline editor and ordering controls for both kinds of chat queue. */
export function QueuedMessageRows<T extends { id: number; text: string; attachments?: readonly unknown[] }>({
  entries, held, onChange, onEditing, actions,
}: {
  entries: readonly T[]
  held?: boolean
  onChange: (change: QueuedMessageChange) => boolean | Promise<boolean>
  /** Told as one begins to be changed; what it returns is called once that is done. */
  onEditing?: () => () => void
  actions: (entry: T, index: number) => ReactNode
}) {
  const [editing, setEditing] = useState<{ id: number; text: string } | null>(null)
  const isEditing = entries.some((entry) => entry.id === editing?.id)
  const begin = useRef(onEditing)
  begin.current = onEditing
  useEffect(() => (isEditing ? begin.current?.() : undefined), [isEditing])
  const save = async (draft: { id: number; text: string }) => {
    if (await onChange({ kind: 'edit', ...draft })) setEditing((current) => current === draft ? null : current)
  }
  return entries.map((entry, index) => {
    const { id, text } = entry
    const files = entry.attachments?.length ?? 0
    return (
      <li key={id} className={held ? 'queued-message-row chat-sent-card' : 'queued-message-row'}>
        {held && <span className="chat-sent-state">{t('Queued')}</span>}
        {editing?.id === id ? (
          <>
            <textarea autoFocus aria-label={t('Edit queued message')} value={editing.text} onChange={(e) => setEditing({ id, text: e.target.value })} />
            <span className="queued-message-actions">
              <button className="mini" onClick={() => setEditing(null)}>{t('Cancel')}</button>
              <button className="mini" disabled={!editing.text.trim() && !files} onClick={() => void save(editing)}>{t('Save')}</button>
            </span>
          </>
        ) : (
          <>
            <span className={held ? 'chat-sent-text' : 'codex-follow-up-text'} title={text}>{text || t('Attachments')}{files ? ` (${files})` : ''}</span>
            <span className="queued-message-actions">
              <button className="mini" onClick={() => setEditing({ id, text })}>{t('Edit')}</button>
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
