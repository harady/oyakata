// The panel over a page whose site asks for a user name and a password (see main/pageSignIn.ts). It is the
// app's, not the page's: the page can neither read what is typed nor answer it, and neither can an agent.

import { useLayoutEffect, useRef } from 'react'
import type { PageSignIn } from '../../shared/api/browser'
import { t } from './i18n'
import { createListeners } from './listeners'

const asks = new Map<number, PageSignIn>()
export const signInListeners = createListeners()

/** Follows what the pages of this window ask; returns how to stop. */
export function followSignIns(): () => void {
  return window.oyakata.onBrowserSignIn((guestId, ask) => {
    if (ask) asks.set(guestId, ask)
    else asks.delete(guestId)
    signInListeners.tell()
  })
}

/** The page a view shows and what its site asks. A page that has loaded nothing yet can ask too. */
export function signInOf(view: { getWebContentsId(): number } | undefined): { guestId: number; ask: PageSignIn } | null {
  if (!view || !asks.size) return null
  try {
    const guestId = view.getWebContentsId()
    const ask = asks.get(guestId)
    return ask ? { guestId, ask } : null
  } catch {
    return null
  }
}

/** Whether the keyboard may go to the panel: never away from something else the person writes in. */
function keyboardIsFree(view: Element | undefined): boolean {
  const at = document.activeElement
  return !at || at === document.body || at === view || at.closest('.web-bar') !== null
}

export function PageSignInPanel(props: { guestId: number; ask: PageSignIn; shown: boolean; view: HTMLElement | undefined }) {
  const { guestId, ask, view } = props
  const name = useRef<HTMLInputElement>(null)
  const password = useRef<HTMLInputElement>(null)
  useLayoutEffect(() => {
    if (!props.shown || !keyboardIsFree(view)) return
    name.current?.focus()
    // An address typed in the bar gives the keyboard to the page, which may take it only now.
    const again = setTimeout(() => {
      if (name.current?.value || password.current?.value || (document.activeElement !== name.current && !keyboardIsFree(view))) return
      name.current?.blur()
      name.current?.focus()
    }, 100)
    return () => clearTimeout(again)
  }, [props.shown, view])
  const answer = (given: boolean) => {
    if (given) window.oyakata.answerBrowserSignIn(guestId, ask.id, name.current?.value ?? '', password.current?.value ?? '')
    else window.oyakata.answerBrowserSignIn(guestId, ask.id)
    view?.focus()
  }
  return (
    <form
      className="web-failed web-sign-in"
      role="dialog"
      aria-label={t('Sign in to {site}', { site: ask.site })}
      autoComplete="off"
      onSubmit={(e) => {
        e.preventDefault()
        answer(true)
      }}
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || e.nativeEvent.isComposing) return
        e.preventDefault()
        e.stopPropagation()
        answer(false)
      }}
    >
      <div className="web-sign-in-box">
        <p>{t('This site asks for a user name and password:')}</p>
        <p className="web-sign-in-site" dir="ltr">{ask.site}</p>
        {!ask.secure && <p className="web-sign-in-note">{t('The connection to this site is not encrypted.')}</p>}
        {ask.again && <p className="web-sign-in-note" role="alert">{t('The user name or password was not accepted.')}</p>}
        <label>{t('User name')}<input ref={name} type="text" autoComplete="off" autoCapitalize="none" spellCheck={false} /></label>
        <label>{t('Password')}<input ref={password} type="password" autoComplete="off" /></label>
        <div className="web-sign-in-buttons">
          <button type="submit" className="primary">{t('Sign in')}</button>
          <button type="button" className="mini" onClick={() => answer(false)}>{t('Cancel')}</button>
        </div>
      </div>
    </form>
  )
}
