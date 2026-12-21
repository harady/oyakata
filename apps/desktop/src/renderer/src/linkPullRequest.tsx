// Tying a pull request to a session by hand, from the session's menu: for when the one found by the
// session's branch is not the one meant, or there is none. A number (#42) or the page's address is
// checked against the session's own repository before it is kept.

import { useEffect, useId, useRef, useState } from 'react'
import type { PullRequest } from '@oyakata/core'
import { t } from './i18n'

export function LinkPullRequestDialog({ root, onLinked, onClose }: {
  /** The repository's main folder. */
  root: string
  onLinked: (pr: PullRequest) => void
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
    if (!text.trim() || checking) return
    setChecking(true)
    setError('')
    void window.oyakata.checkPullRequestToTie(root, text).then(
      (reply) => {
        if (!live.current) return
        if (reply.ok) {
          dialog.current?.close()
          onLinked(reply.pullRequest)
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
    <header className="modal-head"><h1 id={title}>{t('Link a pull request')}</h1></header>
    <p className="hint">{t('Show this pull request for the session instead of the one its branch finds. Menu → Use the pull request of its branch undoes it.')}</p>
    <input
      aria-label={t('Pull request number or address')}
      placeholder={t('#42 or the address of its page')}
      value={text}
      autoFocus
      disabled={checking}
      onChange={(event) => { setText(event.currentTarget.value); setError('') }}
      onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); link() } }}
    />
    {error && <p role="alert">{error}</p>}
    <footer>
      <button type="button" disabled={checking} onClick={close}>{t('Cancel')}</button>
      <button type="button" className="primary" disabled={checking || !text.trim()} onClick={link}>{t(checking ? 'Checking…' : 'Link')}</button>
    </footer>
  </dialog>
}
