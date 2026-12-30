// Linking an issue or a pull request to a session by hand, from the session's menu: an issue it works
// on, or a pull request for when the one found by the session's branch is not the one meant, or there is
// none. A number (#42) or a pull request's address is checked against the session's own repository first.

import { useEffect, useId, useRef, useState } from 'react'
import type { PullRequest } from '@oyakata/core'
import { t } from './i18n'

export function LinkPullRequestDialog({ root, links, onLinked, onClose }: {
  /** The repository's main folder; none for a session that can only have a link taken off. */
  root?: string
  /** What is linked by hand now. */
  links: readonly { name: string; onUnlink: () => void }[]
  onLinked: (found: { pullRequest: PullRequest } | { issue: string }) => void
  onClose: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const title = useId()
  const [text, setText] = useState('')
  const [checking, setChecking] = useState(false)
  const [error, setError] = useState('')
  const live = useRef(true)
  useEffect(() => {
    live.current = true
    dialog.current?.showModal()
    return () => { live.current = false }
  }, [])
  const close = () => {
    dialog.current?.close()
    onClose()
  }
  const link = () => {
    if (!root || !text.trim() || checking) return
    setChecking(true)
    setError('')
    void window.oyakata.checkPullRequestToTie(root, text).then(
      (reply) => {
        if (!live.current) return
        if (reply.ok) {
          dialog.current?.close()
          onLinked(reply)
        } else {
          setError(reply.number ? t(reply.error, { number: String(reply.number) }) : t(reply.error))
          setChecking(false)
        }
      },
      () => {
        if (!live.current) return
        setError(t('The GitHub request failed.'))
        setChecking(false)
      },
    )
  }
  return <dialog ref={dialog} className="modal link-pr" aria-labelledby={title} onCancel={(event) => { event.preventDefault(); close() }}>
    <header className="modal-head"><h1 id={title}>{t('Link an issue or pull request')}</h1></header>
    <p className="hint">{t('An issue shows beside the session. A pull request shows in place of the one found from the branch.')}</p>
    {links.length > 0 && <ul className="link-pr-list" aria-label={t('Linked now')}>{links.map(({ name, onUnlink }) => <li key={name}>
      <span>{name}</span>
      <button type="button" className="mini" aria-label={t('Unlink {name}', { name })} onClick={onUnlink}>{t('Unlink')}</button>
    </li>)}</ul>}
    {root && <input
      aria-label={t('Issue or pull request number or address')}
      placeholder={t('#42 or the address of its page')}
      value={text}
      autoFocus
      disabled={checking}
      onChange={(event) => { setText(event.currentTarget.value); setError('') }}
      onKeyDown={(event) => { if (event.key === 'Enter' && !event.nativeEvent.isComposing && event.keyCode !== 229) { event.preventDefault(); link() } }}
    />}
    {error && <p role="alert">{error}</p>}
    <div className="pr-land-actions">
      {root && <button type="button" className="primary" disabled={checking || !text.trim()} onClick={link}>{t(checking ? 'Checking…' : 'Link')}</button>}
      <button type="button" className="mini" disabled={checking} onClick={close}>{t('Close')}</button>
    </div>
  </dialog>
}
