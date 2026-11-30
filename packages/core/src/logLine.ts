// What a line of the app's log may hold. A log is looked at and attached to reports, so nothing
// secret goes in, whatever an error message carries: values named as secrets, credentials, keys,
// the secret part of an address, and any long unbroken run of letters and digits (a token, a
// key, a hash) are masked; and a line is cut short, so the text of a file or a conversation an
// error message happens to hold does not fill the log.

/** Longest line kept; the rest is cut, and said so. */
export const LOG_LINE_MAX = 2000

const MASK = '[hidden]'

/** Masks what may be secret in a line of the log, and cuts it to LOG_LINE_MAX. */
export function logLine(text: string): string {
  let s = text
    // Bearer / Basic credentials (first: a header's value is one of them).
    .replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/g, (_m, kind: string) => `${kind} ${MASK}`)
    // key=value / key: value, named as a secret.
    .replace(/\b([\w-]*(?:token|secret|password|passwd|api[_-]?key|apikey|auth|authorization|credential|cookie|session[_-]?key)[\w-]*)(["']?\s*[:=]\s*["']?)([^\s"'&,;]+)/gi, (_m, key: string, sep: string) => `${key}${sep}${MASK}`)
    // Vendor keys.
    .replace(/\b(sk|pk|xai|ghp|gho|ghs|github_pat|AIza)[-_][A-Za-z0-9_-]{8,}/g, MASK)
    // The secret part of an address (a long path segment or query value).
    .replace(/(https?:\/\/[^\s/]+)(\/[^\s]*)/g, (_m, origin: string, rest: string) => origin + rest.replace(/[A-Za-z0-9_-]{16,}/g, MASK))
    // Any long unbroken run of letters and digits: a token, a key or a hash.
    .replace(/[A-Za-z0-9+/_=-]{32,}/g, MASK)
  if (s.length > LOG_LINE_MAX) s = `${s.slice(0, LOG_LINE_MAX)}… (${s.length - LOG_LINE_MAX} more characters not kept)`
  // One line in the log per entry.
  return s.replace(/\r?\n/g, '\n    ')
}
