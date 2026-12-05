// The About box: facts only, in the same words in every language, so they can be copied into
// a bug report as they are.

export const REPOSITORY_URL = 'https://github.com/harady/oyakata'

/**
 * Where problems are reported: a new issue of the repository. Null while the repository is not
 * open to everyone (a report there could not be read or written by most people); Help › Report
 * a problem shows once it is set.
 */
export const PROBLEM_REPORTS_URL: string | null = null

/** A local draft with build facts that can also be shared by hand. */
export function problemReportDraft(facts: AboutFacts): string {
  return ['**What happened**', '', '', '**What you expected**', '', '', '**Steps to make it happen again**', '', '', '**Oyakata**', '', '```', ...aboutLines(facts), '```', ''].join('\n')
}

/**
 * The page to report a problem on, with the facts of this build filled in (the person adds what
 * happened); null while reports are not taken (see PROBLEM_REPORTS_URL).
 */
export function problemReportUrl(facts: AboutFacts, reportsUrl: string | null = PROBLEM_REPORTS_URL): string | null {
  if (!reportsUrl) return null
  return `${reportsUrl}?${new URLSearchParams({ body: problemReportDraft(facts) }).toString()}`
}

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
