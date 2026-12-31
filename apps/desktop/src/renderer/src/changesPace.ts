// How often a folder's changes are read again as its files change. Each reading runs Git several
// times, and once or twice more for each diff left open: in a large repository, on a busy computer or
// with many diffs open, Git must not be kept at it while an agent or a build writes.

/** The folder is left alone for this many times what reading it took, all of its diffs with it. */
const REST = 4
/** But no longer than this: the person is waiting to see what they wrote. */
const MOST_MS = 10_000
/** What is read this soon after the list belongs with it: its open diffs. A diff opened later counts by itself. */
const TOGETHER_MS = 100
/** How often the rest is left out for writing that has stopped, at most. */
const HURRY_MS = 30_000
/** While it is being read, it is looked at this much later whether that is over. */
const LOOK_MS = 250

interface Reading {
  open: number
  /** When its list was last asked for, or a diff by itself. Each time counts alone: many in a row (hunks staged one after another) do not add up. */
  start: number
  end: number
  /** Whether others are read beside the list, and then how long the list took: the rest counts it as if they were in turn. */
  beside?: boolean
  listed: number
  /** When the rest was last left out, and how much of it the next rest still has to make up. */
  hurried?: number
  owed?: number
  /** The list after the hurried one is being paid for. */
  paying?: boolean
}
const readings = new Map<string, Reading>()

/** Counts the time `reading` takes as time spent on the folder: of its list, or of what is read after it. */
export function readingChanges<T>(folder: string, reading: Promise<T>, list = false): Promise<T> {
  const spent: Reading = readings.get(folder) ?? { open: 0, start: Date.now(), end: 0, listed: 0 }
  readings.set(folder, spent)
  if (list || (!spent.open && Date.now() - spent.end > TOGETHER_MS)) {
    // The rest after the hurried list makes up what was left out; once the next list begins, it has.
    // So has a folder left unread for long, whatever made it so.
    if (spent.owed && !spent.open && Date.now() - spent.end >= MOST_MS) {
      spent.owed = 0
      spent.paying = false
    } else if (list && spent.owed) {
      if (spent.paying) spent.owed = 0
      spent.paying = !spent.paying
    }
    spent.start = Date.now()
    spent.listed = 0
    spent.beside = false
  }
  spent.open++
  const began = Date.now()
  const over = () => {
    spent.open--
    spent.end = Date.now()
    if (list && spent.beside) spent.listed = spent.end - began
  }
  reading.then(over, over)
  return reading
}

/** Says that what is read now beside the folder's list would have been read after it. */
export function readBesideList(folder: string): void {
  const spent = readings.get(folder)
  if (spent) spent.beside = true
}

/**
 * How long to wait before the folder is read again because its files changed; 0 when it may be now.
 * Once the writing has stopped (`settled`) the last of it is not made to wait out the rest. What was
 * left of it is added to the next one, so that an agent that writes and pauses again and again has the
 * folder read no more often.
 */
export function changesRestMs(folder: string, settled = false): number {
  const spent = readings.get(folder)
  if (!spent) return 0
  const now = Date.now()
  // One that does not end holds nothing up.
  if (spent.open) return now - spent.start < MOST_MS ? LOOK_MS : 0
  const took = spent.end - spent.start + spent.listed
  const rest = Math.max(0, spent.end + Math.min(MOST_MS, REST * took + (spent.owed ?? 0)) - now)
  if (rest && settled && !spent.owed && now - (spent.hurried ?? -HURRY_MS) >= HURRY_MS) {
    spent.hurried = now
    spent.owed = rest
    return 0
  }
  return rest
}
