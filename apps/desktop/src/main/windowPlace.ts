// Keeps the windows open, each with its size, place and workbench, in `window.json` in the data
// folder, and opens them again at the next launch (see packages/core/src/windowPlace.ts).
//
// A window closed while others stay open is not opened again. The last one closed (to the
// notification area, or quitting where there is none), one folded, and every one open as the app
// quits are.

import { app, screen, type BrowserWindow } from 'electron'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { reachablePlace, restoreWindows, type KeptWindow, type ScreenArea, type WindowPlace } from '@oyakata/core'
import { isUnread, readJsonKeepingUnreadable, renameSyncInTime } from './fileInPlace'
import { timed } from '../shared/slowCalls.ts'

const file = (): string => join(app.getPath('userData'), 'window.json')

/** A window kept: the window while it is open (null once it is gone but kept), and what is saved of it. */
export interface KeptEntry {
  win: BrowserWindow | null
  place: WindowPlace
  workbench: () => string | null
  /** The workbench it showed when it went. */
  lastWorkbench: string | null
}

const kept: KeptEntry[] = []
let timer: ReturnType<typeof setTimeout> | undefined

/** The windows to open at the start: those open when the app last went, where they were. */
export function windowsToOpen(): KeptWindow[] {
  let raw: unknown = null
  try {
    raw = readJsonKeepingUnreadable(file())
  } catch {
    // First launch, or an unreadable file: one window of the default size, centered.
  }
  return restoreWindows(raw, screen.getAllDisplays().map((d) => d.workArea))
}

export function placeOf(w: BrowserWindow): WindowPlace {
  // The size it returns to when un-maximized, so a maximized window still remembers it.
  const b = w.getNormalBounds()
  const place: WindowPlace = { x: b.x, y: b.y, width: b.width, height: b.height }
  if (w.isMaximized() || w.isFullScreen()) place.maximized = true
  return place
}

function write(): void {
  clearTimeout(timer)
  timer = undefined
  const windows: KeptWindow[] = kept.map((k) => {
    if (k.win && !k.win.isDestroyed()) {
      k.place = placeOf(k.win)
      k.lastWorkbench = k.workbench()
    }
    return { ...k.place, ...(k.lastWorkbench ? { workbenchId: k.lastWorkbench } : {}) }
  })
  if (isUnread(file())) return
  try {
    timed('saving the places of the windows', () => {
      writeFileSync(`${file()}.tmp`, JSON.stringify({ windows }))
      renameSyncInTime(`${file()}.tmp`, file())
    })
  } catch (err) {
    console.error('Could not save the window places:', err)
  }
}

/**
 * Puts each open window that no screen shows any more (a monitor unplugged while the app ran) back
 * on the main screen. Screens are those listed, the main one first.
 */
export function bringWindowsIntoReach(screens: ScreenArea[] = [screen.getPrimaryDisplay(), ...screen.getAllDisplays().filter((d) => d.id !== screen.getPrimaryDisplay().id)].map((d) => d.workArea)): void {
  for (const k of kept) {
    const w = k.win
    if (!w || w.isDestroyed() || w.isMaximized() || w.isFullScreen() || w.isMinimized()) continue
    const place = reachablePlace(w.getBounds(), screens)
    if (place) w.setBounds({ x: place.x!, y: place.y!, width: place.width, height: place.height })
  }
}

/** Watches the screens: a window left on one that was unplugged is brought back (the system does not always). */
export function keepWindowsReachable(): void {
  let later: ReturnType<typeof setTimeout> | undefined
  const soon = () => {
    clearTimeout(later)
    // The system moves windows itself first, where it does; this only catches those it leaves.
    later = setTimeout(() => bringWindowsIntoReach(), 400)
  }
  screen.on('display-removed', soon)
  screen.on('display-metrics-changed', soon)
}

/** Saved shortly: after a window moved, was resized, or shows another workbench. */
export function windowPlacesChanged(): void {
  clearTimeout(timer)
  timer = setTimeout(write, 500)
}

/**
 * Keeps a window's size, place and workbench, saved when they change (shortly after) and when it
 * closes. A window made again in place of one kept (a folded window opened again) takes its entry.
 */
export function keepWindowPlace(w: BrowserWindow, workbench: () => string | null, entry?: KeptEntry): void {
  const k: KeptEntry = entry ?? { win: w, place: placeOf(w), workbench, lastWorkbench: workbench() }
  k.win = w
  k.workbench = workbench
  if (!entry) kept.push(k)
  for (const event of ['resize', 'move', 'maximize', 'unmaximize', 'enter-full-screen', 'leave-full-screen'] as const) {
    w.on(event as 'resize', windowPlacesChanged)
  }
  w.on('close', () => {
    if (w.isDestroyed()) return
    k.place = placeOf(w)
    k.lastWorkbench = k.workbench()
  })
  windowPlacesChanged()
}

/**
 * A window has gone. Kept (`keep`) when it is opened again: the last one, one folded, or the app
 * quitting. Otherwise it is closed for good, and the next launch does not open it.
 */
export function windowGone(w: BrowserWindow, keep: boolean): void {
  const at = kept.findIndex((k) => k.win === w)
  if (at < 0) return
  if (keep) {
    const k = kept[at]!
    // What it shows is read again as it goes: its page may have switched workbench after the
    // window was closed to its icon (a change sent just before, applied once it came).
    k.lastWorkbench = k.workbench() ?? k.lastWorkbench
    k.win = null
  } else kept.splice(at, 1)
  write()
}

/**
 * The windows to open at the start, kept unopened instead (the app opened at login, by its icon):
 * as if folded, each opens where it was when the app is asked to show itself.
 */
export function keepWindowsAway(windows: KeptWindow[]): void {
  for (const { workbenchId, ...place } of windows) {
    const lastWorkbench = workbenchId ?? null
    kept.push({ win: null, place, workbench: () => lastWorkbench, lastWorkbench })
  }
}

/** The windows kept that are not open (a window folded): to open again, each where it was. */
export function keptWindowsAway(): KeptEntry[] {
  return kept.filter((k) => !k.win)
}
