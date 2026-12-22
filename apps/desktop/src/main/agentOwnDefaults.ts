// What an agent ran when a new chat gave it no model or effort: its own default, which its files do
// not say and which changes on its side, so each new chat writes it again. Kept while the app runs.
// A module of its own, so a chat can write it without loading the check of the agents.
import type { AgentDefaults, VendorId } from '@oyakata/core'

const ownDefaults = new Map<VendorId, AgentDefaults>()

/** Keeps what a new chat found the agent running by default, in place of the last one. */
export function rememberAgentDefaults(vendor: VendorId, defaults: AgentDefaults | undefined): void {
  if (!defaults) return
  // A chat that chose the model leaves the model as it was, and the other way round.
  ownDefaults.set(vendor, { ...ownDefaults.get(vendor), ...defaults })
}

export function ownDefaultsOf(vendor: VendorId): AgentDefaults | undefined {
  return ownDefaults.get(vendor)
}
