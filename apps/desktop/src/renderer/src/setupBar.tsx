// A line over a terminal that Install or Sign in opened: what to do there, and the way back.

import { vendorProgram } from '@oyakata/core'
import { t } from './i18n'
import { shownWords } from '../../shared/shownText'
import { setupOf, type Setup } from './setupTerminals'

function words({ vendor, step, accountName }: Setup): string {
  const agent = vendorProgram(vendor)
  if (step === 'sign-in' && accountName) return t('Press Enter to sign in to {agent} with the account {account}. When it is done, go back to New session.', { agent, account: shownWords(accountName) })
  if (step === 'sign-in') return t('Press Enter to sign in to {agent}. When it is done, go back to New session.', { agent })
  // Its installer ends by asking "Start Codex now?": started there, it would run in this terminal.
  if (vendor === 'codex') return t('Press Enter to install {agent}. If it asks to start {agent}, answer N, then go back to New session.', { agent })
  return t('Press Enter to install {agent}. When it is done, go back to New session.', { agent })
}

/** `tabs`: what the pane holds. With the page closed or already started there is nothing to go back to. */
export function SetupBar(props: { sessionId: string; tabs: readonly { id: string; draft?: unknown }[]; onBack: (page: string) => void }) {
  const setup = setupOf(props.sessionId)
  if (!setup || !props.tabs.some((tab) => tab.id === setup.page && tab.draft)) return null
  return (
    <div className="sign-in-bar usage-limit setup-next" role="status">
      <span>{words(setup)}</span>
      <button className="mini" onClick={() => props.onBack(setup.page)}>{t('Back to New session')}</button>
    </div>
  )
}
