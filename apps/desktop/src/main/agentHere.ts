// The one place that says what an agent is run with on this computer beside its sessions (a draft, a
// question to another agent, a list its CLI gives): its command and its environment, for the account of
// the session it is run for. Whoever runs one says which account: `null` is the agent's usual one.
// agentAccounts.test.ts keeps every start of an agent going through here, or listed there with why not.

import { hasAccounts, sessionEnv, vendorCommand, vendorEnv, type AppSettings, type VendorAccount, type VendorId } from '@oyakata/core'
import { existsSync } from 'node:fs'

/** `own`: variables the way it is started needs; those the person set for the agent come after them. */
export function agentHere(settings: AppSettings | undefined, vendor: VendorId, account: VendorAccount | null | undefined, own?: Record<string, string>): { command: string; env: NodeJS.ProcessEnv } {
  return { command: vendorCommand(settings, vendor), env: { ...sessionEnv(process.env), ...own, ...vendorEnv(settings, vendor, account) } }
}

/** Whether the account's folder is gone, and its sign-in with it: the agent is not run then. */
export const accountGone = (vendor: VendorId, account: VendorAccount | null | undefined): boolean => !!account && hasAccounts(vendor) && !existsSync(account.folder)
