import type { SessionLink } from '@oyakata/core'

/** What a window is told of a link that was opened: what it said, and the project it is for, when there is one. */
export interface OpenedSessionLink extends SessionLink {
  folder?: string
}
