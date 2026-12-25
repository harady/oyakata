// Whether misspelled words are marked: in the app's own windows, and in each profile of the built-in
// browser. Chromium has no switch over all of them, so each session is told as it is made. On Linux
// Chromium fetches a dictionary once a page of a session opens: told before that, one turned off fetches none.

import { app, session, type Session } from 'electron'

const sessions = new Set<Session>()
let on: boolean | null = null

app.on('session-created', (made) => {
  sessions.add(made)
  if (on !== null) made.setSpellCheckerEnabled(on)
})

/** First before any window opens, then as the setting changes. A session remembers it, so it is told of a yes too. */
export function setSpellCheck(next: boolean): void {
  on = next
  for (const made of sessions.add(session.defaultSession)) made.setSpellCheckerEnabled(on)
}
