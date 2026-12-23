// "Hand off": continue a conversation with another vendor's agent
// (requirement 7). The pane's options menu lists the other
// vendors; picking one opens that agent in the same folder (core: handOffSession),
// and sends it the conversation so far as its first message (core/handoff.ts). A chat its agent's
// usage limit stopped offers the same where it says so (LimitHandOff).

import { useEffect, useRef, useState } from 'react'
import { handoffPrompt, hasChatView, isHere, machineKey, parsePlace, reduceChat, usageForTakingOver, vendorById, VENDORS, type ChatItem, type Session, type VendorId, type VendorUsage } from '@oyakata/core'
import { ChipMenu, MenuItem, MenuList } from './agents'
import { t } from './i18n'

/**
 * The brief for the receiving agent (null when the conversation cannot be read now): from the source's own conversation file as the chat view reads
 * it, or, for another agent, as the main process finds it (see handoffSource.ts).
 */
export async function buildHandoff(session: Session): Promise<string | null> {
  let source: { items: readonly ChatItem[]; path: string | null }
  if (hasChatView(session.vendor)) {
    const read = session.vendorSessionId ? await window.oyakata.readConversation(session.vendor, session.vendorSessionId) : { entries: [], path: null }
    source = { items: reduceChat([], read.entries), path: read.path }
  } else {
    source = await window.oyakata.handoffSource(session.id)
  }
  // Nothing to pass on (its file gone, its chat no longer running): no brief, and no session opened for one.
  if (!source.items.length) return null
  return handoffPrompt({ from: vendorById(session.vendor).label, items: source.items, transcriptPath: source.path, cwd: session.cwd })
}

/** The agents a conversation can be handed to: those known well, which read a brief; the others are started from the New session page. */
export function handOffTargets(vendor: VendorId) {
  return VENDORS.filter((v) => v.id !== 'shell' && !v.extra && v.id !== vendor)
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
      const first = (command: string) => command.trim().split(/\s+/)[0] ?? ''
      void window.oyakata.findAgents(asked.map(([, command]) => command)).then((names) => tell(asked.flatMap(([v, command]) => (names.includes(first(command)) ? [v] : []))), () => {})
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
    <ChipMenu className="limit-hand-off" label={t('Hand off…')} title={t('Hand off to')} disabled={busy} onOpen={readUsage} below minRoomBelow={260}>
      {(close) => (
        <>
          <MenuList>
            {targets.map((v) => {
              // Usage is read for the sign-ins of this computer; another machine's may be others.
              const used = isHere(session.cwd) ? usageForTakingOver(usage.find((u) => u.vendor === v && !u.account), Date.now()) : null
              const full = used !== null && used.usedPercent >= 100
              return (
                <MenuItem
                  key={v}
                  label={vendorById(v).label}
                  hint={full ? t('At its limit') : used ? t('{label} · {percent}% used', { label: used.label.split(' · ').map((part) => t(part)).join(' · '), percent: Math.round(used.usedPercent) }) : undefined}
                  unavailable={full}
                  onPick={() => {
                    close()
                    setBusy(true)
                    void props.onHandOff(v).finally(() => live.current && setBusy(false))
                  }}
                />
              )
            })}
          </MenuList>
          <p className="menu-note">
            {t('The conversation so far is passed to a new session in the same folder. It counts toward the usage of the agent you choose.')}
            {session.limitWait ? ' ' + t('This chat will then not continue automatically.') : ''}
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
