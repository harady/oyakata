// What goes wrong in a window's page, for the app's log (see FOR_THE_LOG). The log can be handed
// to someone else, so a line holds no words of a conversation and no path: an error's message can
// quote either, so only its kind, where it was thrown and the components around it are written.
import { FOR_THE_LOG } from '../../shared/pageLog.ts'

/** A page that fails over and over must not fill the log. */
const MOST_LINES = 30
const written = new Set<string>()

/** One line in the app's log, once per page for the same words. Give it fixed words and numbers only. */
export function logPageProblem(line: string): void {
  if (written.has(line) || written.size >= MOST_LINES) return
  written.add(line)
  console.warn(`${FOR_THE_LOG}${line}`)
}

/** An error's kind and place, and the components it was under, as one line. */
export function errorLine(where: string, error: unknown, componentStack?: string | null): string {
  const e = error instanceof Error ? error : null
  const name = e && /^[\w$]{1,60}$/.test(e.name) ? e.name : typeof error
  // React's own number for its own errors says what happened, and quotes nothing.
  const react = e?.message.match(/(?:Minified React error #\d{1,4}|Maximum update depth exceeded)/)?.[0]
  // A stack starts with the message, and a line of it can look like a frame. Only what follows the
  // message is read; if the message is not there as it is now, no line can be told from a frame.
  const message = e?.message ?? ''
  const stack = e?.stack ?? ''
  const end = message ? stack.indexOf(message) : 0
  const frames = end < 0 ? '' : stack.slice(end + message.length)
  const places = [...frames.matchAll(/^\s*at .*?([\w.-]+\.(?:m?js|tsx?))(?:\?[^:)]*)?:(\d+):(\d+)\)?\s*$/gm)]
    .slice(0, 6)
    .map((m) => `${m[1]}:${m[2]}:${m[3]}`)
  const components = [...(componentStack ?? '').matchAll(/^\s*(?:at |in )?([\w$.]{1,60})/gm)].map((m) => m[1]!).slice(0, 24)
  return [
    `${where}: ${name}${react ? ` (${react})` : ''}`,
    places.length ? `at ${places.join(' < ')}` : '',
    components.length ? `in ${components.join(' < ')}` : '',
  ].filter(Boolean).join('; ')
}

/** Errors nothing caught, and promises nothing waited for. */
export function watchPageProblems(): void {
  window.addEventListener('error', (event) => {
    // A notice of the browser's own, such as a ResizeObserver's, has no error and no line: it names the page at most.
    if (!event.error && !event.lineno) return
    const file = event.filename.split(/[/\\]/).pop()?.split('?')[0] ?? ''
    const line = errorLine('Uncaught error in a page', event.error)
    logPageProblem(event.error instanceof Error ? line : `${line}; at ${file}:${event.lineno}`)
  })
  window.addEventListener('unhandledrejection', (event) => logPageProblem(errorLine('Unhandled rejection in a page', event.reason)))
}
