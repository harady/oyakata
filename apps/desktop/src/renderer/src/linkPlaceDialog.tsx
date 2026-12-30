// The question the first press on a web link in a chat asks: in which browser to open it, then and
// from then on (Settings → Browser). Only while neither was ever chosen, and never on the phone,
// which does not draw this.

import { useEffect, useId, useRef, useSyncExternalStore } from 'react'
import { shownLinkAddress } from './linkAddress'
import { t } from './i18n'

interface Asked {
  url: string
  sessionId: string
}

let asked: Asked | null = null
/** Whether neither browser was ever chosen, as the drawn dialog last had it. */
let unchosen = false
const listeners = new Set<() => void>()
const change = (next: Asked | null) => {
  asked = next
  for (const listener of listeners) listener()
}
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

/** Asks where to open `url`, if that was never chosen. False: open it as the setting says. */
export function askLinkPlace(url: string, sessionId: string): boolean {
  if (!unchosen) return false
  if (!asked) change({ url, sessionId })
  return true
}

interface Props {
  /** The setting: undefined while neither was chosen; null while the settings are not read. */
  inApp: boolean | undefined | null
  choose: (inApp: boolean) => void
  open: (url: string, inApp: boolean, sessionId: string) => void
}

export function LinkPlaceDialog(props: Props) {
  const link = useSyncExternalStore(subscribe, () => asked)
  useEffect(() => {
    unchosen = props.inApp === undefined
    // Answered in another window meanwhile: this one asks no more.
    if (!unchosen && asked) change(null)
    return () => { unchosen = false }
  }, [props.inApp])
  return link && <Question link={link} choose={props.choose} open={props.open} />
}

function Question({ link, choose, open }: { link: Asked } & Pick<Props, 'choose' | 'open'>) {
  const dialog = useRef<HTMLDialogElement>(null)
  const heading = useId()
  useEffect(() => { dialog.current?.showModal() }, [])
  const close = () => change(null)
  const pick = (inApp: boolean) => {
    close()
    choose(inApp)
    open(link.url, inApp, link.sessionId)
  }
  return (
    <dialog ref={dialog} className="modal archive-command" aria-labelledby={heading} onCancel={(e) => { e.preventDefault(); close() }}>
      <h1 id={heading}>{t('Where should web links open?')}</h1>
      <pre className="setup-ask-command">{shownLinkAddress(link.url)}</pre>
      <p>{t('You can change this later in Settings → Browser.')}</p>
      <footer className="worktree-cleanup-actions">
        <button type="button" className="mini" autoFocus onClick={close}>{t('Cancel')}</button>
        <button type="button" className="mini" onClick={() => pick(false)}>{t('System browser')}</button>
        <button type="button" className="mini" onClick={() => pick(true)}>{t('Built-in browser')}</button>
      </footer>
    </dialog>
  )
}
