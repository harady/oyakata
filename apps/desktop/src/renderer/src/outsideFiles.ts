// The files outside the sessions' folders shown in this window because the person asked, while their
// tabs are open. An agent can have such a tab opened, not the file shown. Never saved.

import { fileTabId } from '@oyakata/core'

const pictures = new Set<string>()
/** Each text file asked for, with where its path led then: leading elsewhere, it is asked for again. */
const texts = new Map<string, string>()
const told = new Set<() => void>()
/** Tells a tab already open that its file was asked for elsewhere (its name pressed in a chat). */
export function onTextAsked(changed: () => void): () => void {
  told.add(changed)
  return () => { told.delete(changed) }
}

export const pictureAsked = (path: string): boolean => pictures.has(path)
export const askForPicture = (path: string): void => { pictures.add(path) }
export const textAsked = (path: string): string | undefined => texts.get(path)
export const askForText = (path: string, real: string): void => {
  texts.set(path, real)
  for (const changed of told) changed()
}
export const forgetText = (path: string): void => { texts.delete(path) }

/** A tab closed takes its answer with it: opened again, the file is asked for again. */
export function forgetClosedOutside(openTabs: readonly string[]): void {
  for (const asked of [pictures, texts]) {
    for (const path of [...asked.keys()]) if (!openTabs.includes(fileTabId(path))) asked.delete(path)
  }
}
