// What quitting waits for, once it was agreed to: one thing at a time, and it goes on from there
// once. Asked to quit again meanwhile (a second click, the last window closing), the app waits on
// rather than going past what it waits for, or going on twice.

let holding = false

/** Whether quitting waits for something now. */
export function quitHeld(): boolean {
  return holding
}

/** Holds quitting until `what` is over, however it ends, then goes on with `then`. Held already, that one goes on. */
export function holdQuit(what: Promise<unknown>, then: () => void): void {
  if (holding) return
  holding = true
  const over = () => {
    holding = false
    then()
  }
  void what.then(over, over)
}
