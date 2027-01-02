import { useEffect, useRef, useState } from 'react'
import type { CodexFollowUp, CodexFollowUpEdit } from '../../shared/api'
import { t } from './i18n'
import { keepQueuedEdit } from './queuedEdits'
import { QueuedMessageRows, type OpenEdit } from './queuedMessageRows'

const NONE: CodexFollowUp[] = []

/** `read`: the app has said what the queue holds, be it nothing. */
export function useCodexFollowUps(sessionId: string, enabled: boolean): { entries: CodexFollowUp[]; read: boolean } {
  const [entries, setEntries] = useState<CodexFollowUp[] | null>(null)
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
      if (live && !changed && entries) setEntries(entries)
    }).catch(() => {})
    return () => { live = false; off() }
  }, [sessionId, enabled])
  return { entries: entries ?? NONE, read: entries !== null }
}

export function CodexFollowUpList({ sessionId, entries, working, sendDisabled, onEdit, onLeft }: {
  sessionId: string
  entries: readonly CodexFollowUp[]
  working: boolean
  sendDisabled: boolean
  onEdit: (edit: CodexFollowUpEdit) => Promise<boolean>
  onLeft: (edit: OpenEdit) => void
}) {
  // Whether the one being edited is told changed, so that only a change of it is told.
  const changed = useRef(false)
  if (!entries.length) return null
  const hold = (on: boolean) => {
    changed.current = false
    void window.oyakata.editCodexFollowUp(sessionId, { kind: 'hold', on }).catch(() => {})
  }
  return (
    <ul className="codex-follow-ups" aria-label={t('Queued follow-ups')}>
      <QueuedMessageRows entries={entries} onEditing={() => {
        hold(true)
        return () => hold(false)
      }} onTyped={(edit) => {
        keepQueuedEdit(sessionId, edit, true)
        // Told too, for a window that goes while nothing is changed: its hold is let go then.
        if (changed.current === !!edit) return
        changed.current = !!edit
        void window.oyakata.editCodexFollowUp(sessionId, { kind: 'changed', on: !!edit }).catch(() => {})
      }} onLeft={onLeft} onChange={onEdit} actions={({ id }) => (
        <>
          <button className="mini" onClick={() => void onEdit({ kind: 'send', id })} disabled={sendDisabled}>{working ? t('Steer') : t('Send')}</button>
          <button className="mini" onClick={() => void onEdit({ kind: 'delete', id })}>{t('Delete')}</button>
        </>
      )} />
    </ul>
  )
}
