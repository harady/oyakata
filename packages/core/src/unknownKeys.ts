// What a reader of saved data keeps of what it does not know: through 1.x, going back one minor
// release keeps what the newer version saved (docs/development.md, Saved data).

/**
 * The keys of `saved` not among `known`, as they were: a newer version's, kept for going back to
 * it. Spread them first, so that a known key read and checked takes their place. A list of the
 * known keys is held to its type where it is made, so that a key read is never kept unchecked.
 */
export function unknownKeys(saved: object, known: ReadonlySet<string>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(saved).filter(([key]) => !known.has(key)))
}
