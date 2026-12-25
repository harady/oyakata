// The app's own request to an agent that was cut off, to go on. Apart from what types it into a terminal, as the chat, which a phone shows too, knows it by its words.

import { t } from './i18n'
import type { GoOnCause } from './terminalTypes'

/**
 * What a session cut off mid-turn is asked as it resumes, or told when only the work it had left in
 * the background was cut off. It says what was restarted, so an agent
 * whose session host alone was restarted does not take it for the app gone down.
 */
export const goOnWords = (cause: GoOnCause = 'app') => {
  switch (cause) {
    case 'app': return t('Oyakata restarted while you were working, so your work stopped partway. Please continue from where you left off.')
    case 'host': return t("Oyakata's session host was restarted while you were working, so your work stopped partway. Please continue from where you left off.")
    case 'app-background': return t('Oyakata restarted, so the work you had left running in the background stopped, and will not report back. Check how far it got, then start again what you still need.')
    case 'host-background': return t("Oyakata's session host was restarted, so the work you had left running in the background stopped, and will not report back. Check how far it got, then start again what you still need.")
  }
}
const GO_ON_CAUSES: readonly GoOnCause[] = ['app', 'host', 'app-background', 'host-background']
/**
 * The Japanese requests as they were worded before the app was called by its name in them. A
 * conversation written then still holds them, and a box can still hold one a run of the app typed
 * before it was updated, so they are known as the request to go on too.
 */
const FORMER_GO_ON_WORDS = [
  '親方が再起動したため、作業が途中で止まりました。止まったところから続けてください。',
  '親方のセッションホストを再起動したため、作業が途中で止まりました。止まったところから続けてください。',
]
/** Whether words are one of the requests to go on, whatever cut the session off. */
export const isGoOnWords = (text: string, same: (a: string, b: string) => boolean = (a, b) => a === b) =>
  GO_ON_CAUSES.some((cause) => same(text, goOnWords(cause))) || FORMER_GO_ON_WORDS.some((former) => same(text, former))
