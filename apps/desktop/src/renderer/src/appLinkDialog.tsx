// The question before a link in a chat opens another app: which app, and the whole address. See shared/appLinks.ts.

import { useEffect, useId, useRef, useSyncExternalStore } from 'react'
import { shownAppLink } from '../../shared/appLinks'
import { t } from './i18n'

interface Asked {
  url: string
  /** The app that opens it, as the system names it; '' when it has none. */
  app: string
  failed?: true
}

let asked: Asked | null = null
const listeners = new Set<() => void>()
const change = (next: Asked | null) => {
  asked = next
  for (const listener of listeners) listener()
}
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

/** Asks whether to open `url`, a link of another app. Nothing opens before the person says so. */
export async function askAppLink(url: string): Promise<void> {
  const app = await window.oyakata.appOfLink(url).catch(() => null)
  if (app !== null && !asked) change({ url, app })
}

export function AppLinkDialog() {
  const link = useSyncExternalStore(subscribe, () => asked)
  return link && <Question link={link} />
}

function Question({ link }: { link: Asked }) {
  const { url, app, failed } = link
  const dialog = useRef<HTMLDialogElement>(null)
  const heading = useId()
  useEffect(() => { dialog.current?.showModal() }, [])
  const close = () => change(null)
  const open = async () => {
    if (await window.oyakata.openAppLink(url).catch(() => false)) close()
    else change({ url, app, failed: true })
  }
  return (
    <dialog ref={dialog} className="modal archive-command" aria-labelledby={heading} onCancel={(e) => { e.preventDefault(); close() }}>
      <h1 id={heading}>{app ? t('Open this link in {app}?', { app }) : t('No app on this computer opens this link')}</h1>
      <pre className="setup-ask-command">{shownAppLink(url)}</pre>
      {failed ? <p role="alert">{t('The link could not be opened.')}</p> : app && <p>{t('Open it only if you trust it.')}</p>}
      <footer className="worktree-cleanup-actions">
        <button type="button" className="mini" autoFocus onClick={close}>{app ? t('Cancel') : t('Close')}</button>
        <button type="button" className="mini" onClick={() => { window.oyakata.copyText(url); close() }}>{t('Copy link')}</button>
        {app && <button type="button" className="mini" onClick={() => void open()}>{t('Open')}</button>}
      </footer>
    </dialog>
  )
}
