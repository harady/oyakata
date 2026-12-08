// Words the app itself writes where an agent's words usually go: when a request or a failure
// comes with nothing of its own to show. Only these exact texts are translated; anything else
// is the agent's and stays as the agent said it.
//
// This module imports nothing, so the test for missing translations can read the list.

type Translate = (text: string, values?: Record<string, string | number>) => string

export const STAND_INS: readonly string[] = ['A tool', 'Tool', 'A command', 'File changes', 'Apply the changes it made', 'The turn failed']

export function standIn(text: string, t: Translate): string {
  return STAND_INS.includes(text) ? t(text) : text
}

/** A request's detail. A request to change files may add a line of the app's own naming the folder asked for. */
export function requestDetail(request: { toolName: string; summary: string; detail: string }, t: Translate): string {
  const grant = `Write access to ${request.summary}`
  if (request.toolName !== 'Edit' || !request.detail.includes(grant)) return standIn(request.detail, t)
  return request.detail
    .split('\n')
    .map((line) => (line === grant ? t('Write access to {path}', { path: request.summary }) : line))
    .join('\n')
}

/** What a scheduled run's history says about it: the app's own count of missed times, else as recorded. */
export function runDetail(detail: string, t: Translate): string {
  const missed = /^(\d+) times missed up to this one$/.exec(detail)
  return missed ? t('{count} times missed up to this one', { count: missed[1]! }) : detail
}
