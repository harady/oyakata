/** A message kept until its chat's conversation is open, for a sender who is told whether it went. */
export interface OnceOpen {
  /** It is being given to the agent now. False when its sender was told already that it did not go: it must not. */
  goes(): boolean
  /** The agent's process ended before it could be given. */
  lost(): void
}

/**
 * Sends a message to a chat still opening its conversation, and answers only once it is known whether
 * it went: true as it is given to the agent, false when the agent ends first or `ms` have passed (it is
 * not given after that, as its sender may send it again). `send` keeps it; false when it cannot.
 */
export function sentOnceOpen(ms: number, send: (kept: OnceOpen) => boolean): Promise<boolean> {
  return new Promise((resolve) => {
    let told: boolean | undefined
    const tell = (went: boolean): boolean => {
      if (told === undefined) {
        told = went
        clearTimeout(timer)
        resolve(went)
      }
      return told
    }
    const timer = setTimeout(() => tell(false), ms)
    if (!send({ goes: () => tell(true), lost: () => void tell(false) })) tell(false)
  })
}
