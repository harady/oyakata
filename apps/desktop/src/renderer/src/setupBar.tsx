// A line over a terminal that Install or Sign in opened: what to do there, and the way back.

import { vendorProgram, type AgentReadiness, type VendorId } from '@oyakata/core'
import { t } from './i18n'

type Setup = { vendor: VendorId; step: 'install' | 'sign-in'; page: string }

/** The terminals opened for a step of setting an agent up, by session, each with the New session page it is for. */
const setups = new Map<string, Setup>()

export function noteSetup(sessionId: string, setup: Setup): void {
  setups.set(sessionId, setup)
}

/** The terminals of a page whose step worked, by what the agent was just found to be. */
export function doneSetups(page: string, vendor: VendorId, readiness: AgentReadiness): string[] {
  const works = (step: Setup['step']): boolean => readiness === 'ready' || (step === 'install' && readiness === 'needs-sign-in')
  return [...setups].filter(([, s]) => s.page === page && s.vendor === vendor && works(s.step)).map(([id]) => id)
}

function words({ vendor, step }: Setup): string {
  const agent = vendorProgram(vendor)
  if (step === 'sign-in') return t('Press Enter to sign in to {agent}. When it is done, go back to New session.', { agent })
  // Its installer ends by asking "Start Codex now?": started there, it would run in this terminal.
  if (vendor === 'codex') return t('Press Enter to install {agent}. If it asks to start {agent}, answer N, then go back to New session.', { agent })
  return t('Press Enter to install {agent}. When it is done, go back to New session.', { agent })
}

/** `tabs`: what the pane holds. With the page closed or already started there is nothing to go back to. */
export function SetupBar(props: { sessionId: string; tabs: readonly { id: string; draft?: unknown }[]; onBack: (page: string) => void }) {
  const setup = setups.get(props.sessionId)
  if (!setup || !props.tabs.some((tab) => tab.id === setup.page && tab.draft)) return null
  return (
    <div className="sign-in-bar usage-limit setup-next" role="status">
      <span>{words(setup)}</span>
      <button className="mini" onClick={() => props.onBack(setup.page)}>{t('Back to New session')}</button>
    </div>
  )
}
