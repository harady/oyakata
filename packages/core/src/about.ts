// The About box: facts only, in the same words in every language, so they can be copied into
// a bug report as they are.

export const REPOSITORY_URL = 'https://github.com/harady/oyakata'

export interface AboutFacts {
  version: string
  /** The commit the app was built from; empty when it was not known at build time. */
  commit: string
  /** When it was built, as an ISO date and time; empty when not known. */
  built: string
  electron: string
  chromium: string
  node: string
  v8: string
  /** The operating system: its name, architecture and version. */
  os: string
}

/** The lines of the About box, one fact each; those not known are left out. */
export function aboutLines(facts: AboutFacts): string[] {
  const lines: [string, string][] = [
    ['Version', facts.version],
    ['Commit', facts.commit],
    ['Date', facts.built],
    ['Electron', facts.electron],
    ['Chromium', facts.chromium],
    ['Node.js', facts.node],
    ['V8', facts.v8],
    ['OS', facts.os],
    ['License', 'MIT'],
  ]
  return lines.filter(([, value]) => value).map(([name, value]) => `${name}: ${value}`)
}
