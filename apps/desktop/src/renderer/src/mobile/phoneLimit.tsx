// Above a chat its agent's usage limit stopped, on the phone's page: what the computer says of it, with
// the same two ways on, to continue when it resets or to have another agent take over.

import { useCallback, useEffect, useRef, useState } from 'react'
import type { HandOffOffer, MobileLimit, MobileSession } from '@oyakata/core'
import { HandOffMenu } from '../handoff'
import { t } from '../i18n'
import { LimitBand } from '../limitBand'
import { askOfLimit, continueAfterLimit, phoneHas, readFromComputer } from './bridge'

export function PhoneLimit(props: { session: MobileSession; off: boolean; onOpenSession: (id: string) => void }) {
  const { limit } = props.session
  return limit && phoneHas('usage-limit') ? <Band {...props} limit={limit} /> : null
}

function Band(props: { session: MobileSession; limit: MobileLimit; off: boolean; onOpenSession: (id: string) => void }) {
  const { session, limit, onOpenSession } = props
  const { id } = session
  const [offers, setOffers] = useState<HandOffOffer[]>([])
  const [busy, setBusy] = useState(false)
  const [said, setSaid] = useState('')
  /** Handed off from here: the new session is opened once it is there. */
  const pressed = useRef(false)
  const canHandOff = limit.canHandOff === true && !limit.handedTo
  const readOffers = useCallback(() => {
    void readFromComputer(`/api/hand-off?session=${encodeURIComponent(id)}`).then((r) => {
      const list = (r as { offers?: HandOffOffer[] } | undefined)?.offers
      if (Array.isArray(list)) setOffers(list)
    })
  }, [id])
  // Read again once the computer is back.
  useEffect(() => {
    if (canHandOff && !props.off) readOffers()
  }, [canHandOff, props.off, readOffers])
  const to = limit.handedTo?.id
  useEffect(() => {
    if (!to || !pressed.current) return
    pressed.current = false
    onOpenSession(to)
  }, [to, onOpenSession])
  const ask = async (what: Parameters<typeof askOfLimit>[1], failed: string): Promise<void> => {
    setBusy(true)
    setSaid('')
    const answer = await askOfLimit(id, what)
    setBusy(false)
    if (answer === 'done') return
    if (answer === 'no') pressed.current = false
    setSaid(answer === 'no' ? failed : t('The computer did not answer in time.'))
  }
  return (
    <LimitBand
      vendor={session.vendor}
      limit={limit}
      goesOn={limit.goesOn === true}
      disabled={busy || props.off}
      said={said}
      onContinue={() => continueAfterLimit(id)}
      onChoose={(on) => void ask({ kind: 'limit-wait', on }, t('That could not be changed. Try again in a moment.'))}
      onOpenSession={onOpenSession}
      handOff={canHandOff && offers.length > 0 && (
        <HandOffMenu
          sheet
          offers={offers}
          goesOn={limit.goesOn === true}
          disabled={busy || props.off}
          onOpen={readOffers}
          onPick={(vendor, account) => {
            pressed.current = true
            void ask({ kind: 'hand-off', vendor, ...(account ? { account } : {}) }, t('It was not handed off. Its conversation may not be readable now, or that agent not available.'))
          }}
        />
      )}
    />
  )
}
