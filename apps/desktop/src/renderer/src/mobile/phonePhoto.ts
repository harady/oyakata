// A photo added in the phone's message box, made ready to send: shrunk, sent to the computer, and shown
// small by the picture that was sent. Any picture type is tried (the phone's library may hold HEIC);
// one that cannot be read or sent is left out, and the box says so.

import type { PendingAttachment } from '../attachments'

/** Numbers apart from the computer's message box's, which this page does not use. */
let next = 1_000_000

export async function phonePhoto(file: File, sendPhoto: (data: Uint8Array, mime: string) => Promise<{ id: string; preview: string } | null>): Promise<PendingAttachment | null> {
  if (!file.type.startsWith('image/') && !/\.(heic|heif|jpe?g|png|webp|gif|avif)$/i.test(file.name)) return null
  const sent = await sendPhoto(new Uint8Array(await file.arrayBuffer()), file.type || 'image/jpeg').catch(() => null)
  if (!sent) return null
  // Named by the id the computer gave it: the page has no path.
  return { id: next++, path: sent.id, image: true, name: file.name || 'photo', preview: sent.preview, size: file.size }
}
