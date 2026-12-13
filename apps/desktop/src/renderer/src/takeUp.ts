// A session asked to do something from somewhere other than its pane (a phone, "Your turn") may not
// be drawn in this window: its terminal is taken up first, unseen.

import type { Session } from '@oyakata/core'
import * as terminals from './terminalPool'

/** Whether the session's terminal can be typed into here, after waiting a while for it. */
export async function takeUp(session: Session): Promise<boolean> {
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
  // Drawn here or not, it may only now be taking the terminal up (a window just made again).
  if (!terminals.drawsHere(session.id)) terminals.startHidden(session)
  for (let i = 0; i < 100 && (!terminals.drawsHere(session.id) || terminals.statusOf(session.id) === 'not-started'); i++) await wait(100)
  return terminals.drawsHere(session.id)
}
