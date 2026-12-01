import type { Terminal } from '@xterm/xterm'

interface CoreServiceInside {
  triggerDataEvent(data: string, wasUserInput?: boolean): void
}

/**
 * xterm's public onData event combines keyboard, paste and answers from the output parser.
 * Suppress the latter while replaying old output. The flag is internal to the pinned version
 * of xterm and is set for keyboard input, including IME, and paste.
 */
export function muteReplayReplies(term: Terminal, replaying: () => boolean): boolean {
  const service = (term as unknown as { _core?: { coreService?: CoreServiceInside } })._core?.coreService
  const trigger = service?.triggerDataEvent
  if (!service || typeof trigger !== 'function') return false
  service.triggerDataEvent = (data, wasUserInput) => {
    if (wasUserInput || !replaying()) trigger.call(service, data, wasUserInput)
  }
  return true
}
