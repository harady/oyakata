import { useContext, useId, useState } from 'react'
import { mcpFieldProblem, type ApprovalRequest, type McpAnswer, type McpAsk, type McpField, type McpValue, type McpValues } from '@oyakata/core'
import { shownText } from '../../shared/shownText'
import * as approvals from './approvals'
import { useCardDraft } from './cardDrafts'
import { FollowLatest } from './chatContexts'
import { t } from './i18n'

/**
 * What an MCP server asks of the person (see mcpAsk.ts in @oyakata/core): a yes or no, values to give, or
 * a page to open, whose address is shown and which opens only when pressed. The answer goes to the
 * server alone; the app writes it nowhere, neither in the chat nor in its storage.
 */
export function McpAskCard(props: { request: ApprovalRequest; ask: McpAsk }) {
  const { request, ask } = props
  const [values, setValues] = useCardDraft<McpValues>(request.id, 'values', Object.fromEntries(ask.fields.flatMap((f) => (f.initial === undefined ? [] : [[f.key, f.initial]]))))
  const [sent, setSent] = useState(false)
  const [failed, setFailed] = useState(false)
  const unreached = approvals.useUnreached(request.id)
  // What is wrong is said once it was tried to send, not while it is still being filled in.
  const [tried, setTried] = useState(false)
  const followLatest = useContext(FollowLatest)
  const answer = (given: McpAnswer) => {
    followLatest()
    setSent(true)
    setFailed(false)
    void approvals.answer(request, { behavior: 'mcp', answer: given }).then((ok) => {
      if (ok) return
      setSent(false)
      setFailed(true)
    })
  }
  const valueOf = (f: McpField) => (Object.hasOwn(values, f.key) ? values[f.key] : undefined)
  const give = () => {
    if (sent) return
    setTried(true)
    if (!ask.fields.some((f) => mcpFieldProblem(f, valueOf(f)))) answer({ action: 'accept', values })
  }
  const set = (key: string, value: McpValue | undefined) => setValues((now) => Object.fromEntries([...Object.entries(now).filter(([k]) => k !== key), ...(value === undefined ? [] : [[key, value] as const])]))
  // The server's words, with each letter that cannot be seen as its code.
  const title = t('The MCP server {server} asks', { server: shownText(ask.server) })
  return (
    <div className="question-card mcp-ask" role="group" aria-label={title}>
      <div className="question-head">
        <span className="question-hint mcp-ask-server" dir="auto">{title}</span>
        <button className="question-dismiss" aria-label={t('Dismiss')} title={t('Dismiss')} disabled={sent} onClick={() => answer({ action: 'cancel' })}>
          ×
        </button>
      </div>
      {ask.message && <span className="question-text" dir="auto">{shownText(ask.message)}</span>}
      {/* Whose page it is stays in sight however long the address is. */}
      {ask.url && (
        <div className="mcp-ask-url" dir="ltr">
          <b>{new URL(ask.url).host}</b>
          <code>{ask.url}</code>
        </div>
      )}
      {ask.fields.map((f) => (
        <Field key={f.key} field={f} value={valueOf(f)} disabled={sent} problem={tried ? mcpFieldProblem(f, valueOf(f)) : undefined} onChange={(value) => set(f.key, value)} onEnter={give} />
      ))}
      {failed && <div className="composer-note ask">{unreached ? t('Could not reach the computer. Try again once it is connected.') : t('The answer could not be sent.')}</div>}
      <div className="approval-actions">
        {ask.url ? (
          // On the computer it opens in the browser its links open in, on a phone in the phone's.
          <button className="primary" disabled={sent} onClick={() => {
            window.open(ask.url, '_blank', 'noopener,noreferrer')
            answer({ action: 'accept' })
          }}>{t('Open page')}</button>
        ) : (
          <button className="primary" disabled={sent} onClick={give}>{sent ? t('Sent') : ask.fields.length ? t('Submit') : t('Accept')}</button>
        )}
        <button className="mini" disabled={sent} onClick={() => answer({ action: 'decline' })}>{t('Decline')}</button>
      </div>
    </div>
  )
}

const INPUT_TYPE = { email: 'email', uri: 'url', date: 'date', 'date-time': 'datetime-local' } as const

/** A date and time in UTC, as its field shows it: in this computer's time. */
function localTime(utc: string): string {
  const at = new Date(utc)
  return Number.isNaN(at.getTime()) ? '' : new Date(at.getTime() - at.getTimezoneOffset() * 60_000).toISOString().slice(0, 16)
}

function Field(props: { field: McpField; value: McpValue | undefined; disabled: boolean; problem: 'missing' | 'invalid' | undefined; onChange: (value: McpValue | undefined) => void; onEnter: () => void }) {
  const { field: f, value, disabled, onChange } = props
  const id = useId()
  const choices: { value: string | boolean; label: string }[] | undefined = f.kind === 'boolean' ? [{ value: true, label: t('Yes') }, { value: false, label: t('No') }] : f.choices
  const many = f.kind === 'many'
  const chosen = Array.isArray(value) ? value : []
  const limits = [f.min, f.max].some((n) => n !== undefined) && f.kind !== 'text' ? `${f.min ?? ''}–${f.max ?? ''}` : ''
  const pick = (v: string | boolean) => {
    if (many) onChange(chosen.includes(v as string) ? chosen.filter((x) => x !== v) : [...chosen, v as string])
    else onChange(value === v ? undefined : v)
  }
  const time = f.format === 'date-time'
  return (
    <div className="mcp-ask-field" role={choices ? 'group' : undefined} aria-labelledby={choices ? id : undefined}>
      <label id={id} htmlFor={choices ? undefined : `${id}-in`} dir="auto">
        {shownText(f.label)}
        {!f.required && <span className="question-hint"> {t('(optional)')}</span>}
      </label>
      {f.description && <span className="question-hint" dir="auto">{shownText(f.description)}</span>}
      {many && <span className="question-hint">{t('Choose any')}{limits && ` (${limits})`}</span>}
      {choices ? (
        <div className="question-options">
          {choices.map((c) => {
            const on = many ? chosen.includes(c.value as string) : value === c.value
            return (
              <button key={String(c.value)} type="button" className={`question-option${on ? ' on' : ''}`} aria-pressed={on} disabled={disabled} onClick={() => pick(c.value)}>
                <span className="question-badge" aria-hidden>{on ? '✓' : ''}</span>
                <span className="question-option-words"><span className="question-option-label" dir="auto">{shownText(c.label)}</span></span>
              </button>
            )
          })}
        </div>
      ) : (
        <input id={`${id}-in`} className="question-other" dir="auto" autoComplete="off" spellCheck={false}
          type={f.format ? INPUT_TYPE[f.format] : 'text'} inputMode={f.kind === 'number' ? (f.integer && (f.min ?? -1) >= 0 ? 'numeric' : 'text') : undefined}
          placeholder={f.kind === 'number' ? limits : undefined} aria-invalid={!!props.problem} disabled={disabled}
          value={typeof value !== 'string' ? '' : time ? localTime(value) : value}
          onChange={(e) => {
            const typed = e.currentTarget.value
            const at = time && typed ? new Date(typed) : null
            onChange(at ? (Number.isNaN(at.getTime()) ? undefined : at.toISOString()) : typed || undefined)
          }}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' || e.nativeEvent.isComposing || e.keyCode === 229) return
            e.preventDefault()
            props.onEnter()
          }} />
      )}
      {props.problem && <span className="mcp-ask-problem" role="status">{props.problem === 'missing' ? t('Fill this in.') : t('Check this value.')}</span>}
    </div>
  )
}
