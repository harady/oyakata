// For tests only: two changes made at once to something saved (see "Two changes at once" in docs/development.md).

/** A change to what is saved, and how to see in it that the change is there. */
export interface ChangeAtOnce<Saved, Sent> {
  /** What is sent to be saved, made from what was saved when neither knew of the other's change. */
  make: (seen: Saved) => Sent
  /** Whether what is saved has the change: look at the values themselves. */
  stands: (saved: Saved) => boolean
}

/**
 * Makes two changes from the same start and saves them in both orders: both must stand each time.
 * Each is also saved alone, where the other must not be seen, so that a look that always says yes
 * proves nothing by mistake. `start` gives what is saved, anew each time.
 */
export async function bothStand<Saved, Sent>(
  start: () => Saved | Promise<Saved>,
  save: (saved: Saved, sent: Sent) => Saved | Promise<Saved>,
  one: ChangeAtOnce<Saved, Sent>,
  two: ChangeAtOnce<Saved, Sent>,
): Promise<void> {
  const names = new Map([[one, 'the first change'], [two, 'the second change']])
  for (const [earlier, later] of [[one, two], [two, one]] as const) {
    const seen = await start()
    const [a, b] = [earlier.make(seen), later.make(seen)]
    const alone = await save(await start(), a)
    if (!earlier.stands(alone)) throw new Error(`Saved alone, ${names.get(earlier)} is not there.`)
    if (later.stands(alone)) throw new Error(`${names.get(later)} is said to be there though only the other was saved.`)
    const saved = await save(await save(await start(), a), b)
    if (!earlier.stands(saved)) throw new Error(`${names.get(earlier)} is gone once ${names.get(later)} is saved after it.`)
    if (!later.stands(saved)) throw new Error(`${names.get(later)} is not there when saved after ${names.get(earlier)}.`)
  }
}
