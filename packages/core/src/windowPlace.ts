// The window's size and place, kept between launches as Orca and the Claude
// desktop app keep theirs. Pure: the main process reads and writes the file.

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
