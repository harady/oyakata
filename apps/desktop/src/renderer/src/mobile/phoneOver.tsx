// A screen of the phone's page that lies over the chat, which stays where it was: one step back.

import { useEffect, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { t } from '../i18n'
import './phoneChanges.css'

/** How many of these screens are open over the chat now. */
let screens = 0

/** Whether the phone's "back" leaves one of these screens, and not the chat under them. */
export const phoneChangesShown = (): boolean => screens > 0

/** A screen over the page: what is under it is out of reach meanwhile, and as it was after. */
export function Over(props: { title: string; detail?: string; right?: ReactNode; inert?: boolean; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const page = document.getElementById('root')
    const under = document.activeElement
    if (!screens++ && page) page.inert = true
    ref.current?.focus({ preventScroll: true })
    return () => {
      if (!--screens && page) page.inert = false
      if (under instanceof HTMLElement) under.focus({ preventScroll: true })
    }
  }, [])
  return createPortal(
    <div className="phone phone-over" role="dialog" aria-label={props.title} tabIndex={-1} ref={ref} inert={props.inert}>
      <header className="phone-head">
        <button className="phone-back" onClick={() => history.back()} aria-label={t('Back')}>‹</button>
        <span className="phone-over-title">
          <span>{props.title}</span>
          {props.detail && <small>{props.detail}</small>}
        </span>
        {props.right}
      </header>
      {props.children}
    </div>,
    document.body,
  )
}
