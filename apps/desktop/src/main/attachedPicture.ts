// A picture attached to a message of a chat that is run without a terminal: it goes in the message
// itself, where the agent takes it so; one too large or of another kind is named by its path.

import { readFileSync, statSync } from 'node:fs'
import { extname } from 'node:path'
import { CHAT_IMAGE_MAX_BYTES } from '@oyakata/core'

const IMAGE_TYPES: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp' }

/** Whether an image of this size goes in a message itself, rather than by its path. */
export const sentAsPicture = (path: string, bytes: number): boolean => extname(path).toLowerCase() in IMAGE_TYPES && bytes <= CHAT_IMAGE_MAX_BYTES

/** An image attached to a message, as a data URL; null when it cannot be read or is too large. */
export function pictureData(path: string): string | null {
  const type = IMAGE_TYPES[extname(path).toLowerCase()]
  if (!type) return null
  try {
    if (statSync(path).size > CHAT_IMAGE_MAX_BYTES) return null
    return `data:${type};base64,${readFileSync(path).toString('base64')}`
  } catch {
    return null
  }
}
