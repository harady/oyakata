// On the phone, the messages written while its computer is away, over the message box: when each
// goes, or why it does not go by itself (see mobile/waitingMessages.ts).

import { useEffect, useState, useSyncExternalStore } from 'react'
import { chatTerminal } from './chatTerminal'
import { t } from './i18n'
import type { StoppedWhy, WaitingMessage } from './mobile/waitingMessages'

const WHY: Record<StoppedWhy, string> = {
  late: 'Written over 30 minutes ago. Tap Send to send it.',
  other: 'Another message was sent to this session since. Check the chat, then tap Send.',
  asking: 'The agent is waiting for your answer. Answer it first, then tap Send.',
  unknown: 'Oyakata was restarted on the computer, so what happened since is not known. Check the chat, then tap Send.',
  older: 'This version of Oyakata on the computer needs you to tap Send.',
  failed: 'The message could not be sent. Tap Send to try again.',
  unsure: 'Could not confirm that the message was sent. Check the chat before you send it again.',
}

export function WaitingMessageRows(props: {
  sessionId: string
  /** The box was sent with a message that cannot wait; what it holds now. */
  cannotWait: boolean
  text: string
  files: boolean
}) {
  const waiting = chatTerminal().waiting!
  const list = useSyncExternalStore(waiting.subscribe, () => waiting.messages.of(props.sessionId))
  const connected = useSyncExternalStore(waiting.subscribe, waiting.connected)
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null)
  const changed = list.find((m) => m.id === editing?.id)
  useEffect(() => (changed ? waiting.messages.keepWhileChanging(changed) : undefined), [changed?.id])
  const refused = props.cannotWait ? waiting.refuses(props.sessionId, props.text, props.files) : null

  const says = (m: WaitingMessage, index: number): string => {
    if (m.state === 'stopped') return t(WHY[m.why ?? 'failed'])
    if (m.state === 'sending') return t('Sending…')
    if (index > 0 && list[0]?.state === 'stopped') return t('Its turn comes once the message before it is sent or removed')
    if (m.state === 'asking') return t('Checks whether it was sent when reconnected')
    if (connected) return t('Sending…')
    const computer = waiting.computer()
    return computer ? t('Sends when reconnected to {computer}', { computer }) : t('Sends when reconnected')
  }

  return (
    <>
      {list.length > 0 && (
        <ul className="chat-sent chat-waiting" aria-label={t('Messages waiting to be sent')}>
          {list.map((m, index) => (
            <li key={m.id} className={`chat-sent-card waiting-message${m.state === 'stopped' ? ' lost' : ''}`}>
              <span className="chat-sent-state" role="status">{says(m, index)}</span>
              {editing && changed?.id === m.id && waiting.messages.mayChange(m) ? (
                <>
                  <textarea autoFocus dir="auto" aria-label={t('Edit the waiting message')} value={editing.text} onChange={(e) => setEditing({ id: m.id, text: e.target.value })} />
                  <span className="queued-message-actions">
                    <button type="button" className="mini" onClick={() => setEditing(null)}>{t('Cancel')}</button>
                    <button type="button" className="mini" disabled={!editing.text.trim()} onClick={() => {
                      waiting.messages.edit(m, editing.text)
                      setEditing(null)
                    }}>{t('Save')}</button>
                  </span>
                </>
              ) : (
                <>
                  <span className="chat-sent-text" dir="auto">{m.text}</span>
                  <span className="queued-message-actions">
                    {m.state === 'stopped' && index === 0 && (
                      <button type="button" className="mini primary" disabled={!connected} onClick={() => void waiting.messages.sendNow(m)}>{t('Send')}</button>
                    )}
                    {waiting.messages.mayChange(m) && <button type="button" className="mini" onClick={() => setEditing({ id: m.id, text: m.text })}>{t('Edit')}</button>}
                    {waiting.messages.mayChange(m) && (
                      <button type="button" className="mini" aria-label={t('Remove the waiting message')} title={t('Remove the waiting message')} onClick={() => waiting.messages.drop(m)}>×</button>
                    )}
                  </span>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      {refused && (
        <div className="composer-note ask" role="alert">{t(refused === 'away'
          ? 'Not connected to the computer. Commands, and messages with photos or files, cannot wait here. Send it once reconnected.'
          : 'Send or remove the waiting messages first.')}</div>
      )}
    </>
  )
}
