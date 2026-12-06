import { useEffect, useState } from 'react'
import type { CodexFollowUp, CodexFollowUpEdit } from '../../shared/api'
import { t } from './i18n'

export function useCodexFollowUps(sessionId: string, enabled: boolean): CodexFollowUp[] {
  const [entries, setEntries] = useState<CodexFollowUp[]>([])
  useEffect(() => {
    if (!enabled) return
    let live = true
    let changed = false
    const off = window.oyakata.onCodexFollowUps((id, entries) => {
      if (id !== sessionId) return
      changed = true
      setEntries(entries)
    })
    void window.oyakata.codexFollowUps(sessionId).then((entries) => {
      if (live && !changed) setEntries(entries)
    }).catch(() => {})
    return () => { live = false; off() }
  }, [sessionId, enabled])
  return entries
}

export function CodexFollowUpList({ entries, sendDisabled, onEdit }: {
  entries: readonly CodexFollowUp[]
  sendDisabled: boolean
  onEdit: (edit: CodexFollowUpEdit) => Promise<boolean>
}) {
  const [editing, setEditing] = useState<{ id: number; text: string } | null>(null)
  if (!entries.length) return null
  return (
    <ul className="codex-follow-ups" aria-label={t('Queued follow-ups')}>
      {entries.map(({ id, text, attachments }, index) => (
        <li key={id}>
          {editing?.id === id ? (
            <>
              <textarea autoFocus aria-label={t('Edit queued message')} value={editing.text} onChange={(e) => setEditing({ id, text: e.target.value })} />
              <button className="mini" onClick={() => setEditing(null)}>{t('Cancel')}</button>
              <button className="mini" disabled={!editing.text.trim() && !attachments.length} onClick={() => void onEdit({ kind: 'edit', id, text: editing.text }).then((ok) => { if (ok) setEditing(null) })}>{t('Save')}</button>
            </>
          ) : (
            <>
              <span className="codex-follow-up-text" title={text}>{text || t('Attachments')} {attachments.length ? `(${attachments.length})` : ''}</span>
              <button className="mini" onClick={() => setEditing({ id, text })}>{t('Edit')}</button>
              <button className="mini" aria-label={t('Move queued message up')} title={t('Move queued message up')} disabled={index === 0} onClick={() => void onEdit({ kind: 'move', id, by: -1 })}>↑</button>
              <button className="mini" aria-label={t('Move queued message down')} title={t('Move queued message down')} disabled={index === entries.length - 1} onClick={() => void onEdit({ kind: 'move', id, by: 1 })}>↓</button>
              <button className="mini" onClick={() => void onEdit({ kind: 'send', id })} disabled={sendDisabled}>{t('Send now')}</button>
              <button className="mini" onClick={() => void onEdit({ kind: 'delete', id })}>{t('Delete')}</button>
            </>
          )}
        </li>
      ))}
    </ul>
  )
}
