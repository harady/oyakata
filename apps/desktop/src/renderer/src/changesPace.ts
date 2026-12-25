// How often a folder's changes are read again as its files change. Each reading runs Git several
// times, and once or twice more for each diff left open: in a large repository, on a busy computer or
// with many diffs open, Git must not be kept at it while an agent or a build writes.

/** The folder is left alone for this many times what reading it took, all of its diffs with it. */
const REST = 4
/** A reading that starts this soon after another ended belongs with it (the diffs, after the list). */
const TOGETHER_MS = 100
/** While it is being read, it is looked at again whether that is over at least this much later. */
const LEAST_MS = 250

interface Reading {
  open: number
  start: number
  end: number
}
const readings = new Map<string, Reading>()

/** Counts the time `reading` takes as time spent on the folder. */
export function readingChanges<T>(folder: string, reading: Promise<T>): Promise<T> {
  const now = Date.now()
  const spent = readings.get(folder) ?? { open: 0, start: now, end: 0 }
  readings.set(folder, spent)
  if (!spent.open && now - spent.end > TOGETHER_MS) spent.start = now
  spent.open++
  const over = () => {
    spent.open--
    spent.end = Date.now()
  }
  reading.then(over, over)
  return reading
}

/** How long to wait before the folder is read again because its files changed; 0 when it may be now. */
export function changesRestMs(folder: string): number {
  const spent = readings.get(folder)
  if (!spent) return 0
  if (spent.open) return Math.max(LEAST_MS, REST * (Date.now() - spent.start))
  return Math.max(0, spent.end + REST * (spent.end - spent.start) - Date.now())
}
