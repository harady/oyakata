// Which agents can take over a conversation, and how much of its limit each has used: offered where a
// chat says its own agent's limit stopped it, on the computer and on a phone.

import { accountMark, offeredAccount, sameAccountFolder, vendorAccounts, type VendorAccount } from './accounts.ts'
import { isHere, VENDORS, type AppState, type Session, type VendorId } from './index.ts'
import { usageForTakingOver, type VendorUsage } from './usage.ts'

/** An agent offered to take over. */
export interface HandOffOffer {
  vendor: VendorId
  /** The account it takes over with, where it has more than one: no mark and no name for its usual one. */
  account?: { mark?: string; name?: string }
  /** How much of its fullest limit is used, where that was read. */
  used?: { label: string; percent: number }
  /** It is at its limit too: shown, not to be chosen. */
  full?: true
}

/** The agents a conversation can be handed to: those known well, which read a brief; the others are started from the New session page. */
export function handOffTargets(vendor: VendorId) {
  return VENDORS.filter((v) => v.id !== 'shell' && !v.extra && v.id !== vendor)
}

/** The account an agent takes over a conversation with, the one a new session in its folder is offered, and whether it has more than one to tell apart. On another machine it has that machine's. */
export function handOffAccount(state: AppState, session: Pick<Session, 'cwd'>, vendor: VendorId): { account?: VendorAccount; several: boolean } {
  if (!isHere(session.cwd)) return { several: false }
  const account = offeredAccount(state, vendor, session.cwd)
  return { ...(account ? { account } : {}), several: vendorAccounts(state.settings, vendor).length > 0 }
}

/** The name a command starts a program by, as they are looked for. */
const programOf = (command: string): string => command.trim().split(/\s+/)[0] ?? ''

/** Of these agents, each with its command, those whose program is among the names found. */
export function agentsFound(asked: readonly (readonly [VendorId, string])[], names: readonly string[]): VendorId[] {
  return asked.flatMap(([vendor, command]) => (names.includes(programOf(command)) ? [vendor] : []))
}

/** The agents that can take over from a session, each with its account and that one's usage. It is read for the sign-ins of this computer: none for a session on another machine, whose may be others. */
export function handOffOffers(vendors: readonly VendorId[], usage: readonly VendorUsage[], state: AppState, session: Pick<Session, 'cwd'>, now: number): HandOffOffer[] {
  return vendors.map((vendor) => {
    const { account, several } = handOffAccount(state, session, vendor)
    const used = isHere(session.cwd) ? usageForTakingOver(usage.find((u) => u.vendor === vendor && sameAccountFolder(u.account, account?.folder)), now) : null
    return {
      vendor,
      ...(several ? { account: account ? { mark: accountMark(account), name: account.name } : {} } : {}),
      ...(used ? { used: { label: used.label, percent: Math.round(used.usedPercent) } } : {}),
      ...(used && used.usedPercent >= 100 ? { full: true as const } : {}),
    }
  })
}
