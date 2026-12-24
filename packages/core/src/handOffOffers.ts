// Which agents can take over a conversation, and how much of its limit each has used: offered where a
// chat says its own agent's limit stopped it, on the computer and on a phone.

import { VENDORS, type VendorId } from './index.ts'
import { usageForTakingOver, type VendorUsage } from './usage.ts'

/** An agent offered to take over. */
export interface HandOffOffer {
  vendor: VendorId
  /** How much of its fullest limit is used, where that was read. */
  used?: { label: string; percent: number }
  /** It is at its limit too: shown, not to be chosen. */
  full?: true
}

/** The agents a conversation can be handed to: those known well, which read a brief; the others are started from the New session page. */
export function handOffTargets(vendor: VendorId) {
  return VENDORS.filter((v) => v.id !== 'shell' && !v.extra && v.id !== vendor)
}

/** The name a command starts a program by, as they are looked for. */
const programOf = (command: string): string => command.trim().split(/\s+/)[0] ?? ''

/** Of these agents, each with its command, those whose program is among the names found. */
export function agentsFound(asked: readonly (readonly [VendorId, string])[], names: readonly string[]): VendorId[] {
  return asked.flatMap(([vendor, command]) => (names.includes(programOf(command)) ? [vendor] : []))
}

/** The agents with their usage. It is read for the sign-ins of this computer: `here` is false for a session on another machine, whose may be others. */
export function handOffOffers(vendors: readonly VendorId[], usage: readonly VendorUsage[], here: boolean, now: number): HandOffOffer[] {
  return vendors.map((vendor) => {
    const used = here ? usageForTakingOver(usage.find((u) => u.vendor === vendor && !u.account), now) : null
    return {
      vendor,
      ...(used ? { used: { label: used.label, percent: Math.round(used.usedPercent) } } : {}),
      ...(used && used.usedPercent >= 100 ? { full: true as const } : {}),
    }
  })
}
