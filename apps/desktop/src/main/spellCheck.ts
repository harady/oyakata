// Whether misspelled words are marked: in the app's own windows, and in each profile of the built-in
// browser. Chromium has no switch over all of them, so each session is told as it is made.
//
// On Linux Chromium has no dictionary of its own: it begins to download those of a session's languages as the
// session is made, even with the marking off. So there a session has no language until it is known that the
// marking is wanted. They are taken away in the event itself, before the download has begun.

import { app, session, type Session } from 'electron'

const downloads = process.platform === 'linux'
const sessions = new Set<Session>()
/** The languages taken from a session while nothing is marked in it. */
const kept = new Map<Session, string[]>()
/** Not known yet until the settings are read. */
let on: boolean | null = null

function tell(made: Session): void {
  if (on) {
    const languages = kept.get(made)
    kept.delete(made)
    if (languages?.length) made.setSpellCheckerLanguages(languages)
  } else if (downloads && !kept.has(made)) {
    kept.set(made, made.getSpellCheckerLanguages())
    made.setSpellCheckerLanguages([])
  }
  // A session remembers this from one start to the next, so it is told of a yes too.
  if (on !== null) made.setSpellCheckerEnabled(on)
}

app.on('session-created', (made) => {
  sessions.add(made)
  tell(made)
})

/** First before any window opens, then as the setting changes. */
export function setSpellCheck(next: boolean): void {
  on = next
  for (const made of sessions.add(session.defaultSession)) tell(made)
}
