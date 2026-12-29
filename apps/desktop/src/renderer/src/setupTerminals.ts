// The terminals Install and Sign in opened from a New session page, in memory: what each is for, and
// which of them have done it.

import { machineKey, panesOf, type AgentReadiness, type AppState, type Session, type VendorId } from '@oyakata/core'

/** What of a New session page a step is for: that page, with its agent, folder and account as they are then. */
type Page = Pick<Session, 'id' | 'vendor' | 'cwd' | 'account'>

export interface Setup {
  vendor: VendorId
  step: 'install' | 'sign-in'
  page: string
  /** The machine and the account's folder: found ready elsewhere, an agent says nothing of this step. */
  machine: string
  account?: string
  accountName?: string
  /** It was archived once. Brought back by the person, it stays. */
  settled?: true
}

const setups = new Map<string, Setup>()

const machineOf = (page: Page): string => machineKey(page.cwd) ?? 'local'

export function noteSetup(sessionId: string, page: Page, step: Setup['step']): void {
  setups.set(sessionId, { vendor: page.vendor, step, page: page.id, machine: machineOf(page), ...(page.account ? { account: page.account.folder, accountName: page.account.name } : {}) })
}

export function setupOf(sessionId: string): Setup | undefined {
  return setups.get(sessionId)
}

/** The terminals of a page whose step worked, by what its agent was just found to be on its machine, for its account. */
export function doneSetups(page: Page, readiness: AgentReadiness): string[] {
  const works = (step: Setup['step']): boolean => readiness === 'ready' || (step === 'install' && readiness === 'needs-sign-in')
  return [...setups].filter(([, s]) => !s.settled && s.page === page.id && s.vendor === page.vendor && works(s.step) &&
    s.machine === machineOf(page) && s.account === page.account?.folder).map(([id]) => id)
}

/** The sessions a person has in sight: in this window's workbench, and in those other windows show (`elsewhere`). */
export function sessionsInSight(state: Pick<AppState, 'workbenches' | 'activeWorkbenchId'>, elsewhere: ReadonlySet<string>): Set<string> {
  const open = state.workbenches.filter((w) => w.id === state.activeWorkbenchId || elsewhere.has(w.id))
  return new Set(open.flatMap((w) => panesOf(w.layout).flatMap((p) => p.sessionId ?? [])))
}

export function settleSetup(sessionId: string): void {
  const setup = setups.get(sessionId)
  if (setup) setup.settled = true
}
