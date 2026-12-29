import { useState } from 'react'
import type { SecretRequest } from '@oyakata/core'
import { t } from './i18n'
import { shownWords } from '../../shared/shownText'
import * as secrets from './secrets'

/**
 * The card an agent's request for a secret shows (see main/secrets.ts). What is typed stays in this
 * field until it is given; it goes to the main process alone, so it is never in the conversation.
 */
export function SecretCard(props: { request: SecretRequest; label: string }) {
  const { request } = props
  const label = shownWords(request.label)
  const [value, setValue] = useState('')
  const [shown, setShown] = useState(false)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const give = (given: string | null) => {
    setBusy(true)
    setFailed(false)
    void secrets
      .answerSecret(request, given)
      .then((ok) => {
        if (!ok) setFailed(true)
      })
      .finally(() => {
        setBusy(false)
        // Gone from this card the moment it is given.
        setValue('')
      })
  }
  return (
    <div className="approval secret-card" role="alertdialog" aria-label={t('{agent} asks for a secret', { agent: props.label })}>
      <div className="approval-head">
        <span className="approval-mark" aria-hidden>
          🔑
        </span>
        <span>
          {t('{agent} asks for', { agent: props.label })} <b>{label}</b>
        </span>
      </div>
      {request.reason && <div className="approval-summary secret-reason" tabIndex={0}>{shownWords(request.reason)}</div>}
      {request.url && <div className="approval-summary">{shownWords(request.url)}</div>}
      <form
        className="approval-actions secret-actions"
        onSubmit={(e) => {
          e.preventDefault()
          if (value && !busy) give(value)
        }}
      >
        <input
          type={shown ? 'text' : 'password'}
          value={value}
          autoComplete="off"
          spellCheck={false}
          disabled={busy}
          placeholder={t('Type it here; it is not sent into the chat')}
          aria-label={label}
          onChange={(e) => setValue(e.target.value)}
        />
        <button type="button" className="mini" onClick={() => setShown(!shown)}>
          {shown ? t('Hide') : t('Show')}
        </button>
        <button type="submit" className="primary" disabled={busy || !value}>
          {t('Save securely')}
        </button>
        <button type="button" className="mini" disabled={busy} onClick={() => give(null)}>
          {t('Decline')}
        </button>
      </form>
      <div className="approval-summary">{t('It goes to a file only you can read, and the agent is told only where it is. It is removed when the session ends, or after a day.')}</div>
      {failed && <div className="composer-note ask">{t('It could not be saved.')}</div>}
    </div>
  )
}
