// Hands over the messages kept back while an agent worked (see heldMessages.ts) when its turn ends,
// whichever tab or view is on the page then.

import { useEffect } from 'react'
import { RUNNING } from '../chatComposer'
import { heldOf, releaseHeld } from '../heldMessages'
import * as terminals from '../terminalPool'

export function useHeldRelease(): void {
  useEffect(
    () =>
      terminals.onStatus((id, status) => {
        if (status !== 'working' && status !== 'needs-approval' && RUNNING.includes(status) && heldOf(id).length) void releaseHeld(id)
      }),
    [],
  )
}
