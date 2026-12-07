// Times for the checks of scheduled tasks. The app is told to look at its tasks as if it were then,
// while saving a task notes the real time: the times asked about must be later than now, so they are
// on tomorrow, and a date written into a check would stop working on that day.

const now = new Date()

/** The local time given, tomorrow. */
export const tomorrowAt = (hour, minute, second = 0) =>
  new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, hour, minute, second).getTime()
