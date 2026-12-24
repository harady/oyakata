// What a phone's "Your turn" asks about items beside their questions, as the computer does (see
// yourTurn.tsx): what comes after one that ended, and whether one whose pull requests were merged is
// done. The computer keeps the answers, and takes only one to a question that still stands.

import { useEffect, useState } from 'react'
import type { MobileItemEnded, MobileItemMerged, MobileItemNext } from '@oyakata/core'
import { t } from '../i18n'
import { finishWith } from '../items'
import { MergedQuestion, NextItems } from '../turnItems'
import { agoText } from '../usage'
import { actOnPhoneItem } from './bridge'

export const endedKey = (e: Pick<MobileItemEnded, 'n' | 'at'>) => `ended:${e.n}:${e.at}`
export const mergedKey = (m: Pick<MobileItemMerged, 'n'>) => `merged:${m.n}`

/** Whether what is at `place` has just come there: a tap may have been meant for what was there before. */
function useJustMoved(place: string, ms: number): boolean {
  const [settled, setSettled] = useState<string | null>(null)
  useEffect(() => {
    const later = setTimeout(() => setSettled(place), ms)
    return () => clearTimeout(later)
  }, [place, ms])
  return settled !== place
}

const SETTLE_MS = 500

type Shared = { off: boolean; /** How many rows are above: when that changes, this one moved. */ above: string }

export function PhoneNext(props: Shared & { of: MobileItemEnded; onStart: (item: MobileItemNext) => void }) {
  const { next, canceled } = props.of
  const moved = useJustMoved(`${props.above} ${next.map((i) => i.n).join()}`, SETTLE_MS)
  return <NextItems items={next} canceled={!!canceled} disabled={props.off || moved} full={(item) => !!item.full} onStart={props.onStart} later={async (n) => {
    const left = await actOnPhoneItem({ n, act: 'later' })
    return left.ok ? null : left.error
  }} />
}

/** An item that ended with others to come after it, which is not one done for the person and unseen (that has a row of its own). */
export function PhoneEndedRow(props: Shared & { of: MobileItemEnded; open: boolean; now: number; onPick: () => void; onStart: (item: MobileItemNext) => void }) {
  const { of } = props
  const told = of.canceled ? t('This item was canceled.') : of.result
  return (
    <li className={props.open ? 'open' : ''}>
      <div className="turn-row">
        <button type="button" className="turn-pick" aria-expanded={props.open} onClick={props.onPick}>
          <span className="item-mark" aria-hidden>#{of.n}</span>
          <span className="turn-title">{of.title ?? ''}</span>
          <span className="turn-meta">{[t('Item'), of.canceled ? t('Canceled') : t('Done'), agoText(of.at, props.now)].join(' · ')}</span>
        </button>
      </div>
      {props.open && told && <p className="turn-done">{told}</p>}
      {props.open && <PhoneNext of={of} off={props.off} above={props.above} onStart={props.onStart} />}
    </li>
  )
}

export function PhoneMergedRow(props: Shared & { of: MobileItemMerged; open: boolean; now: number; onPick: () => void; onSettled: () => void }) {
  const { n, title, at, pullRequests } = props.of
  const urls = pullRequests.map((pr) => pr.url)
  const moved = useJustMoved(`${props.above} ${urls.join(' ')}`, SETTLE_MS)
  return (
    <li className={props.open ? 'open' : ''}>
      <div className="turn-row">
        <button type="button" className="turn-pick" aria-expanded={props.open} onClick={props.onPick}>
          <span className="item-mark" aria-hidden>#{n}</span>
          <span className="turn-title">{title}</span>
          <span className="turn-meta">{[t('Item'), t('Merged'), agoText(at, props.now)].join(' · ')}</span>
        </button>
      </div>
      {props.open && (
        <MergedQuestion
          pullRequests={pullRequests}
          disabled={props.off || moved}
          notYet={async () => {
            const said = await actOnPhoneItem({ n, act: 'not-yet', urls })
            return said.ok ? null : said.error
          }}
          done={() => finishWith((anyway) => actOnPhoneItem({ n, act: 'done', urls, ...(anyway ? { anyway: true as const } : {}) }))}
          onSettled={props.onSettled}
        />
      )}
    </li>
  )
}
