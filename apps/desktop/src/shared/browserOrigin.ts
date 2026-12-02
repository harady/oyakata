/** The origin of a normal browser page, in the form displayed before clearing site data. */
export function browserOrigin(address: string): string | null {
  try {
    const url = new URL(address)
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.origin : null
  } catch {
    return null
  }
}
