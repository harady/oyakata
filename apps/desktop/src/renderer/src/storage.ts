// What this window keeps in its storage (localStorage): view preferences and small records. The
// storage can be full or unavailable, and then throws; what is kept there is a convenience, so a
// read then finds nothing and a write is kept for this window only.

let kept = (): void => {}
/** Tells `listener` each time something is kept here, for it to be on disk soon (see the main process's pageStorage.ts). */
export function onKept(listener: () => void): void {
  kept = listener
}

/** What is kept under `key`: null when nothing is, or the storage cannot be read. */
export function loadItem(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

/** Keeps `value` under `key`; null forgets what was. */
export function saveItem(key: string, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(key)
    else localStorage.setItem(key, value)
    kept()
  } catch {
    // Kept for this window only.
  }
}

/** Lets go of everything the app keeps here but what is under `keys`. */
export function forgetAllBut(keys: ReadonlySet<string>): void {
  try {
    for (const key of Object.keys(localStorage)) if (key.startsWith('oyakata') && !keys.has(key)) localStorage.removeItem(key)
    kept()
  } catch {
    // Nothing could be kept either.
  }
}

/** What is kept under `key`, read as JSON: undefined when nothing is, or it cannot be read. */
export function loadJson(key: string): unknown {
  const text = loadItem(key)
  if (text === null) return undefined
  try {
    return JSON.parse(text) as unknown
  } catch {
    return undefined
  }
}

/** Keeps `value` under `key`, written as JSON. */
export function saveJson(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value))
    kept()
  } catch {
    // Kept for this window only.
  }
}
