// The browser's sessions: the built-in one, and one for each extra profile (cookies, site storage
// and cache kept apart). Shared by the app's page, which asks for a partition, and the main
// process, which grants only these.

export const BROWSER_PARTITION = 'persist:oyakata-browser'

const PROFILE_ID = /^[a-z0-9]{3,12}$/

/** The partition of a profile's session; the built-in one for none, or for anything that is not a profile ID. */
export function browserPartition(profile?: string): string {
  return profile && PROFILE_ID.test(profile) ? `${BROWSER_PARTITION}-${profile}` : BROWSER_PARTITION
}

/** Whether a partition is one of the browser's (the built-in one or a profile's). */
export function isBrowserPartition(partition: unknown): partition is string {
  return typeof partition === 'string' && (partition === BROWSER_PARTITION || partition.startsWith(`${BROWSER_PARTITION}-`) && PROFILE_ID.test(partition.slice(BROWSER_PARTITION.length + 1)))
}
