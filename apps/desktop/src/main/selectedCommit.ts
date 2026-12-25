import type { BranchChanges } from '@oyakata/core'

/** The object already read for its first parent by git cat-file --batch. The
 * author date is an instant in seconds. Never send the email or signature. */
export function selectedCommit(object: string): BranchChanges['selectedCommit'] {
  const split = object.indexOf('\n\n')
  if (split < 0) return
  const author = /^author (.*?) <[^>\n]*> (-?\d+) [+-]\d{4}$/m.exec(object.slice(0, split))
  if (!author) return
  const authoredAt = Number(author[2]) * 1000
  if (!Number.isFinite(new Date(authoredAt).getTime())) return
  const message = object.slice(split + 2).replace(/\r\n/g, '\n').replace(/^\n+/, '').trimEnd()
  const end = message.indexOf('\n')
  const subject = end < 0 ? message : message.slice(0, end)
  const body = end < 0 ? '' : message.slice(end + 1).replace(/^\n+/, '')
  return { author: author[1]!, authoredAt, subject, body }
}
