// What the phone's page keeps of the phone itself: how it was set up, whichever computer it is paired
// with. Everything else in its storage is of the computer's sessions, and goes as the phone leaves
// that computer, what the parts of the chat keep there too. So a new thing kept is let go of unless
// it is named here.

import { forgetAllBut } from '../storage.ts'

export const TOKEN_KEY = 'oyakata-phone-token'
/** Set while the computer has not heard that this phone left: it still lists it. */
export const UNHEARD_KEY = 'oyakata-phone-unpair-unheard'
export const INVITE_KEY = 'oyakata-relay'
export const INSTALL_DISMISSED_KEY = 'oyakata-phone-install-dismissed'
export const NOTES_HIDDEN_KEY = 'oyakata-phone-notes-hidden'
export const PUSH_OFFERED_KEY = 'oyakata-phone-push-offered'
/** How diffs are shown (chatDiff.tsx). */
const DIFF_PREFS_KEY = 'oyakata.diffView'

/** The token and the way to the computer are let go of, or replaced, where the phone unpairs or pairs. */
export const OF_THE_PHONE: ReadonlySet<string> = new Set([TOKEN_KEY, UNHEARD_KEY, INVITE_KEY, INSTALL_DISMISSED_KEY, NOTES_HIDDEN_KEY, PUSH_OFFERED_KEY, DIFF_PREFS_KEY])

export const forgetTheComputers = (): void => forgetAllBut(OF_THE_PHONE)
