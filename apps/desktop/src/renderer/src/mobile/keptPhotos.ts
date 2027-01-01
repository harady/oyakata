// The photos and files attached in a chat's box on the phone, kept while the page is open: the chat
// can be left for the list and come back to. The computer holds each for an hour (see main/mobile.ts).

import type { PendingAttachment } from '../attachments'

const kept = new Map<string, readonly PendingAttachment[]>()

export const keptPhotos = (sessionId: string): readonly PendingAttachment[] => kept.get(sessionId) ?? []

export function keepPhotos(sessionId: string, photos: readonly PendingAttachment[]): void {
  if (photos.length) kept.set(sessionId, photos)
  else kept.delete(sessionId)
}

/** Sent, or taken out: also when the box that sent them has been left since. */
export function dropPhotos(sessionId: string, ids: ReadonlySet<number>): void {
  keepPhotos(sessionId, keptPhotos(sessionId).filter((p) => !ids.has(p.id)))
}

export const forgetKeptPhotos = (): void => kept.clear()
