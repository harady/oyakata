// "Hand off": continue a conversation with another vendor's agent
// (requirement 7). The pane header's button opens a menu of the other
// vendors; picking one opens that agent beside this one, in the same folder,
// and sends it the conversation so far as its first message (core/handoff.ts).

import { useEffect, useRef, useState } from 'react'
import { handoffPrompt, reduceChat, vendorById, VENDORS, type Session, type VendorId } from '@oyakata/core'
import { MenuList } from './agents'
import { t } from './i18n'

/** The brief for the receiving agent, from the source's own conversation file. */
export async function buildHandoff(session: Session): Promise<string> {
  const read = session.vendorSessionId ? await window.oyakata.readConversation(session.vendor, session.vendorSessionId) : { entries: [], path: null }
  return handoffPrompt({ from: vendorById(session.vendor).label, items: reduceChat([], read.entries), transcriptPath: read.path, cwd: session.cwd })
}

export function HandOffButton(props: { session: Session; onPick: (vendor: VendorId) => void }) {
  const [at, setAt] = useState<{ left: number; top: number } | null>(null)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!at) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setAt(null)
    const onDown = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setAt(null)
    window.addEventListener('keydown', onKey)
    window.addEventListener('mousedown', onDown, true)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('mousedown', onDown, true)
    }
  }, [at])
  // Handed to the agents known well, which read a brief; the others are started from the New session page.
  const others = VENDORS.filter((v) => v.id !== 'shell' && !v.extra && v.id !== props.session.vendor)
  return (
    <div className="chip-wrap" ref={ref} onMouseDown={(e) => e.stopPropagation()}>
      <button
        className="mini"
        title={t('Continue this conversation with another agent, beside this one')}
        aria-haspopup="menu"
        aria-expanded={at !== null}
        onClick={(e) => {
          if (at) return setAt(null)
          const r = e.currentTarget.getBoundingClientRect()
          setAt({ left: Math.max(8, Math.min(r.left, window.innerWidth - 268)), top: r.bottom + 4 })
        }}
      >
        {t('Hand off')}
      </button>
      {at && (
        <div className="options-menu" role="menu" aria-label={t('Hand off to')} style={{ left: at.left, top: at.top }}>
          <MenuList>
            <p className="menu-heading">{t('Continue with')}</p>
            {others.map((v) => (
              <button
                key={v.id}
                className="menu-item"
                role="menuitem"
                onClick={() => {
                  setAt(null)
                  props.onPick(v.id)
                }}
              >
                <span className="mi-text">
                  <span className="mi-label">{v.label}</span>
                </span>
              </button>
            ))}
            <p className="menu-note">{t('Opens beside this one in the same folder, with the conversation so far as its first message. This one keeps running.')}</p>
          </MenuList>
        </div>
      )}
    </div>
  )
}
