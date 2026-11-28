// Keeps the window's size and place in `window.json` in the data folder, and
// opens the next launch there (see packages/core/src/windowPlace.ts).

import { app, screen, type BrowserWindow } from 'electron'
import { readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { restoreWindowPlace, type WindowPlace } from '@oyakata/core'

const file = (): string => join(app.getPath('userData'), 'window.json')

/** Where to open the window: the last size and place, if a screen still shows it. */
export function savedWindowPlace(): WindowPlace {
  let raw: unknown = null
  try {
    raw = JSON.parse(readFileSync(file(), 'utf8'))
  } catch {
    // First launch, or an unreadable file: the default size, centered.
  }
  return restoreWindowPlace(raw, screen.getAllDisplays().map((d) => d.workArea))
}

/** Saves the window's size and place when it moves or resizes (shortly after), and when it closes. */
export function keepWindowPlace(w: BrowserWindow): void {
  let timer: ReturnType<typeof setTimeout> | undefined
  const save = () => {
    if (w.isDestroyed()) return
    // The size it returns to when un-maximized, so a maximized window still remembers it.
    const b = w.getNormalBounds()
    const place: WindowPlace = { x: b.x, y: b.y, width: b.width, height: b.height }
    if (w.isMaximized() || w.isFullScreen()) place.maximized = true
    try {
      writeFileSync(`${file()}.tmp`, JSON.stringify(place))
      renameSync(`${file()}.tmp`, file())
    } catch (err) {
      console.error('Could not save the window place:', err)
    }
  }
  const later = () => {
    clearTimeout(timer)
    timer = setTimeout(save, 500)
  }
  for (const event of ['resize', 'move', 'maximize', 'unmaximize', 'enter-full-screen', 'leave-full-screen'] as const) {
    w.on(event as 'resize', later)
  }
  w.on('close', () => {
    clearTimeout(timer)
    save()
  })
}
