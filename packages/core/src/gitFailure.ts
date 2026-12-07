const MAX_LINES = 6
const MAX_LINE = 300

/** Advice and boilerplate that follow the reason and would push it out of the few lines shown. */
const NOISE = /^(hint:|To |remote:\s*$|error: failed to push some refs|Please make sure you have the correct access rights|and the repository exists|Command failed:)/

/**
 * The lines of a failed Git command that say why, to show beside the app's own sentence: its last
 * lines without advice. A sign-in written into an address is left out.
 */
export function gitFailureLines(stderr: string): string {
  return stderr
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '')
    .split(/[\r\n]+/)
    .map((line) => line.replace(/[\x00-\x1f\x7f]/g, ' ').trim())
    .filter((line) => line && !NOISE.test(line))
    .slice(-MAX_LINES)
    .map((line) => line.replace(/\b([a-z][a-z0-9+.-]*:\/\/)[^/\s'"]*@/gi, '$1').slice(0, MAX_LINE))
    .join('\n')
}
