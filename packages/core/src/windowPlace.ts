// The window's size and place, kept between launches. Pure: the main process reads and writes the file.

export interface WindowPlace {
  /** Left and top on the desktop. Unset: the system centers the window. */
  x?: number
  y?: number
  width: number
  height: number
  maximized?: boolean
}

/** A screen's usable area (without the taskbar), in the same desktop coordinates. */
export interface ScreenArea {
  x: number
  y: number
  width: number
  height: number
}

export const WINDOW_DEFAULT_SIZE = { width: 1400, height: 900 } as const
export const WINDOW_MIN_SIZE = { width: 800, height: 500 } as const

/** How much of the top of the window must be on a screen for it to keep its place: enough to grab it. */
const GRAB = { width: 120, height: 36 }

const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : undefined)

/**
 * Where to open the window, from what was saved. The size is kept between the
 * minimum and the largest screen. The place is kept only while a screen still
 * shows the top of the window (a screen may have been unplugged); otherwise
 * the window opens centered. Anything unreadable gives the default size.
 */
export function restoreWindowPlace(raw: unknown, screens: ScreenArea[]): WindowPlace {
  const saved = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  const maxWidth = Math.max(WINDOW_MIN_SIZE.width, ...screens.map((s) => s.width))
  const maxHeight = Math.max(WINDOW_MIN_SIZE.height, ...screens.map((s) => s.height))
  const clamp = (v: number | undefined, min: number, max: number, fallback: number) =>
    v === undefined ? Math.min(fallback, max) : Math.min(Math.max(v, min), max)
  const place: WindowPlace = {
    width: clamp(num(saved.width), WINDOW_MIN_SIZE.width, maxWidth, WINDOW_DEFAULT_SIZE.width),
    height: clamp(num(saved.height), WINDOW_MIN_SIZE.height, maxHeight, WINDOW_DEFAULT_SIZE.height),
  }
  if (saved.maximized === true) place.maximized = true
  const x = num(saved.x)
  const y = num(saved.y)
  if (x !== undefined && y !== undefined) {
    const grabbable = screens.some((s) => {
      const across = Math.min(x + place.width, s.x + s.width) - Math.max(x, s.x)
      return across >= GRAB.width && y >= s.y && y + GRAB.height <= s.y + s.height
    })
    if (grabbable) {
      place.x = x
      place.y = y
    }
  }
  return place
}

/**
 * Where an open window goes when the screens changed under it (one was unplugged while the app ran):
 * null while it can still be grabbed, else centered on the first screen listed (the main one), cut
 * to fit it. A window cannot be moved when it is not on any screen, so it must not be left there.
 */
export function reachablePlace(bounds: { x: number; y: number; width: number; height: number }, screens: ScreenArea[]): WindowPlace | null {
  const place = restoreWindowPlace(bounds, screens)
  if (place.x !== undefined) return null
  const on = screens[0]
  if (!on) return null
  const width = Math.min(place.width, on.width)
  const height = Math.min(place.height, on.height)
  return { x: on.x + Math.round((on.width - width) / 2), y: on.y + Math.round((on.height - height) / 2), width, height }
}

/** How far past a window's edge a tab must be let go to be out of it: less is a slip. */
const OUTSIDE_BY = 16

/** Whether a point is out of all these windows. */
export function outsideWindows(point: { x: number; y: number }, windows: readonly ScreenArea[]): boolean {
  return !windows.some((w) => point.x >= w.x - OUTSIDE_BY && point.x < w.x + w.width + OUTSIDE_BY && point.y >= w.y - OUTSIDE_BY && point.y < w.y + w.height + OUTSIDE_BY)
}

/** Where a window opens for a tab let go at a point: its tab about there, the whole of it on that screen. */
export function placeForDrop(point: { x: number; y: number }, size: { width: number; height: number }, screens: readonly ScreenArea[]): WindowPlace {
  const on = screens.find((s) => point.x >= s.x && point.x < s.x + s.width && point.y >= s.y && point.y < s.y + s.height) ?? screens[0]
  if (!on) return { width: size.width, height: size.height }
  const width = Math.max(WINDOW_MIN_SIZE.width, Math.min(size.width, on.width))
  const height = Math.max(WINDOW_MIN_SIZE.height, Math.min(size.height, on.height))
  const within = (v: number, from: number, room: number) => Math.round(Math.max(from, Math.min(v, from + room)))
  return { x: within(point.x - width / 4, on.x, on.width - width), y: within(point.y - 56, on.y, on.height - height), width, height }
}

/** A window as kept between launches: its size and place, and the workbench it showed. */
export interface KeptWindow extends WindowPlace {
  workbenchId?: string
}

/** No more windows than this are opened again (a file gone wrong must not open hundreds). */
const MAX_WINDOWS = 16

/**
 * The windows to open, from what was saved (`{ windows: [...] }`): each where it was (see
 * restoreWindowPlace), with the workbench it showed, in the order they were opened. A file saved
 * when there was one window (its place alone) is that window. Two that showed the same workbench
 * are one. Nothing readable: one window of the default size.
 */
export function restoreWindows(raw: unknown, screens: ScreenArea[]): KeptWindow[] {
  const list = raw && typeof raw === 'object' && Array.isArray((raw as { windows?: unknown }).windows) ? (raw as { windows: unknown[] }).windows : [raw]
  const shown = new Set<string>()
  const windows: KeptWindow[] = []
  for (const item of list) {
    if (windows.length >= MAX_WINDOWS) break
    const workbenchId = item && typeof item === 'object' ? (item as { workbenchId?: unknown }).workbenchId : undefined
    const wb = typeof workbenchId === 'string' && workbenchId ? workbenchId : undefined
    if (wb && shown.has(wb)) continue
    if (wb) shown.add(wb)
    windows.push({ ...restoreWindowPlace(item, screens), ...(wb ? { workbenchId: wb } : {}) })
  }
  return windows.length ? windows : [restoreWindowPlace(null, screens)]
}
