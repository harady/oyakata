/** Time spent out of every pane. A missing start means the tab is still on screen. */
export function browserIdleDelay(hours: number, hiddenSince: number | null, now: number): number | null {
  if (!Number.isInteger(hours) || hours < 1 || hours > 24 || hiddenSince === null ||
      !Number.isFinite(hiddenSince) || !Number.isFinite(now) || now < hiddenSince) return null
  return Math.max(0, hours * 3_600_000 - (now - hiddenSince))
}

interface BrowserActivity {
  loading: boolean
  playing: boolean
  editing: boolean
  downloading: boolean
  agent: boolean
  debugging: boolean
  captured: boolean
  hasHistory: boolean
}

/** Require a positive answer from every check. A new GET cannot restore a back/forward list. */
export function canReleasePage(url: string, activity: Partial<BrowserActivity>): boolean {
  return /^https?:\/\//i.test(url) && activity.loading === false && activity.playing === false &&
    activity.editing === false && activity.downloading === false && activity.agent === false &&
    activity.debugging === false && activity.captured === false && activity.hasHistory === false
}

export interface BrowserPosition {
  x: number
  y: number
}

/** Only scroll coordinates cross back from the isolated document check. */
export function browserPosition(value: unknown): BrowserPosition | null {
  if (!value || typeof value !== 'object') return null
  const { x, y } = value as BrowserPosition
  return Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null
}
