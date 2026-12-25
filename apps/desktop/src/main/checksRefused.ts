import type { GitHubReadError } from '@oyakata/core'

const CHECKS_FIELD = 'statusCheckRollup'

/**
 * Asks `gh` for pull requests with their checks, and without them when GitHub refuses. A fine-grained
 * token cannot be given access to check runs, and gh then answers with nothing at all: without the
 * second try, one refused field would hide every pull request.
 */
export async function askWithChecks<R extends { failed: boolean; kind?: GitHubReadError }>(fields: string, ask: (fields: string) => Promise<R>): Promise<R> {
  const read = await ask(fields)
  if (!read.failed || read.kind !== 'forbidden') return read
  const rest = fields.split(',').filter((field) => field !== CHECKS_FIELD).join(',')
  return rest === fields ? read : ask(rest)
}
