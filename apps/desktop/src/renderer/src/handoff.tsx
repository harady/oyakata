// "Hand off": continue a conversation with another vendor's agent
// (requirement 7). The pane's options menu lists the other
// vendors; picking one opens that agent in the same folder (core: handOffSession),
// and sends it the conversation so far as its first message (core/handoff.ts). A chat its agent's
// usage limit stopped offers the same where it says so (LimitHandOff).

import { useEffect, useRef, useState } from 'react'
import { agentsFound, handoffBrief, handOffOffers, handOffTargets, hasChatView, isHere, machineKey, parsePlace, reduceChat, vendorById, type ChatAttachment, type ChatItem, type HandOffOffer, type Session, type VendorId, type VendorUsage } from '@oyakata/core'
import { ChipMenu, MenuItem, MenuList } from './agents'
import { sentences, t } from './i18n'

/**
 * The brief for the receiving agent (null when the conversation cannot be read now): from the source's own conversation file as the chat view reads
 * it, or, for another agent, as the main process finds it (see handoffSource.ts). The pictures the
 * person gave go with it, as the app's copies of them.
 */
export async function buildHandoff(session: Session): Promise<{ text: string; attachments: ChatAttachment[] } | null> {
  let source: { items: readonly ChatItem[]; path: string | null }
  if (hasChatView(session.vendor)) {
    const read = session.vendorSessionId ? await window.oyakata.readConversation(session.vendor, session.vendorSessionId) : { entries: [], path: null }
    source = { items: reduceChat([], read.entries), path: read.path }
  } else {
    source = await window.oyakata.handoffSource(session.id)
  }
  // Nothing to pass on (its file gone, its chat no longer running): no brief, and no session opened for one.
  if (!source.items.length) return null
  const brief = handoffBrief({ from: vendorById(session.vendor).label, items: source.items, transcriptPath: source.path, cwd: session.cwd })
  const paths = await Promise.all(brief.pictures.map((picture) => window.oyakata.chatImagePath(picture).catch(() => null)))
  return {
    text: brief.text(brief.pictures.filter((_, i) => paths[i])),
    attachments: paths.flatMap((path) => (path ? [{ path, image: true }] : [])),
  }
}

/** What was found on other machines, by machine and agent: asking there takes a second or two. */
const farFound = new Map<string, { at: number; installed: boolean }>()
const FAR_FOUND_MS = 5 * 60_000

/**
 * Those of them whose program is where the session works; null until any is known. On another machine
 * they are asked for one after another, and only with `askThere`; one that gives no clear answer is left out.
 */
export function useHandOffTargets(session: Session | null, commandFor: (vendor: VendorId) => string, askThere: boolean): readonly VendorId[] | null {
  const cwd = session?.cwd ?? ''
  const vendors = session ? handOffTargets(session.vendor).map((v) => v.id) : []
  const key = JSON.stringify([cwd, vendors.map((v) => [v, commandFor(v)])])
  const [found, setFound] = useState<{ key: string; vendors: VendorId[] } | null>(null)
  useEffect(() => {
    const [place, asked] = JSON.parse(key) as [string, [VendorId, string][]]
    if (!asked.length) return
    let live = true
    const tell = (list: VendorId[]) => live && setFound({ key, vendors: list })
    if (isHere(place)) {
      void window.oyakata.findAgents(asked.map(([, command]) => command)).then((names) => tell(agentsFound(asked, names)), () => {})
    } else {
      const machine = parsePlace(place)?.machine
      if (!machine) return
      void (async () => {
        const there: VendorId[] = []
        for (const [vendor] of asked) {
          if (!live) return
          const at = `${machineKey(place)}\n${vendor}`
          let known = farFound.get(at)
          if (!known || Date.now() - known.at > FAR_FOUND_MS) {
            if (!askThere) return
            const readiness = await window.oyakata.machineAgent(machine, vendor).catch(() => 'unknown' as const)
            known = { at: Date.now(), installed: readiness === 'ready' || readiness === 'needs-sign-in' }
            if (readiness !== 'unknown') farFound.set(at, known)
          }
          if (known.installed) there.push(vendor)
          tell([...there])
        }
      })()
    }
    return () => { live = false }
  }, [key, askThere])
  return found?.key === key ? found.vendors : null
}

/** In what a chat says of the limit that stopped it: another vendor's agent to go on with its work. None there, nothing is shown. */
export function LimitHandOff(props: { session: Session; commandFor: (vendor: VendorId) => string; onHandOff: (vendor: VendorId) => Promise<void> }) {
  const { session } = props
  const targets = useHandOffTargets(session, props.commandFor, true)
  const [busy, setBusy] = useState(false)
  const [usage, setUsage] = useState<readonly VendorUsage[]>([])
  const live = useRef(true)
  /** What the usage bar has read: nothing is asked of an agent for it. */
  const readUsage = () => void window.oyakata.readUsage({}).then((list) => live.current && setUsage(list), () => {})
  useEffect(() => {
    live.current = true
    readUsage()
    return () => { live.current = false }
  }, [])
  if (!targets?.length) return null
  return (
    <HandOffMenu
      offers={handOffOffers(targets, usage, isHere(session.cwd), Date.now())}
      goesOn={!!session.limitWait}
      disabled={busy}
      onOpen={readUsage}
      onPick={(v) => {
        setBusy(true)
        void props.onHandOff(v).finally(() => live.current && setBusy(false))
      }}
    />
  )
}

/** The button and its list of agents, on the computer and on a phone. */
export function HandOffMenu(props: {
  offers: readonly HandOffOffer[]
  /** The chat was to go on by itself, which a hand-off ends. */
  goesOn: boolean
  disabled: boolean
  /** The list lies over the page from its foot, as on a phone. */
  sheet?: boolean
  onOpen: () => void
  onPick: (vendor: VendorId) => void
}) {
  return (
    <ChipMenu className="limit-hand-off" label={t('Hand off…')} title={t('Hand off to')} disabled={props.disabled} onOpen={props.onOpen} below minRoomBelow={260}>
      {(close) => (
        <>
          {/* A tap beside the sheet only closes it. */}
          {props.sheet && <div className="menu-shade" onClick={() => close()} />}
          {props.sheet && <p className="menu-title">{t('Hand off to')}</p>}
          <MenuList>
            {props.offers.map(({ vendor, used, full }) => (
              <MenuItem
                key={vendor}
                label={vendorById(vendor).label}
                hint={full ? t('At its limit') : used ? t('{label} · {percent}% used', { label: used.label.split(' · ').map((part) => t(part)).join(' · '), percent: used.percent }) : undefined}
                unavailable={full}
                onPick={() => {
                  close()
                  props.onPick(vendor)
                }}
              />
            ))}
          </MenuList>
          <p className="menu-note">
            {sentences(t('The conversation so far is passed to a new session in the same folder. It counts toward the usage of the agent you choose.'),
              props.goesOn && t('This chat will then not continue automatically.'))}
          </p>
        </>
      )}
    </ChipMenu>
  )
}

/**
 * Waits for the source's turn to end, so the brief has its whole last reply: a hand-off asked for
 * while it is answering or waiting for approval goes through once it is done (at most `limitMs`;
 * after that the conversation so far is handed over).
 */
export async function waitForTurnEnd(statusOf: (id: string) => string, id: string, limitMs = 10 * 60_000): Promise<void> {
  const until = Date.now() + limitMs
  while (['working', 'needs-approval'].includes(statusOf(id)) && Date.now() < until) await new Promise((r) => setTimeout(r, 1000))
}
