// Editing a pull request changes only its title and description. Use the same
// account to read the exact current text and to submit only the fields changed.
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs'
import { pullRequestActivityArgs, type PullRequest } from '@oyakata/core'
import type { EditablePullRequest, PullRequestEditResult } from '../shared/api'
import { found, gh, githubCredential, GITHUB_READ_MESSAGES, knownPullRequest, reviewResource } from './pullRequests'

const pending = new Set<string>()
const changed = 'The title or description changed while you were editing. Nothing was saved.'
const denied = 'You can no longer edit this pull request with this account.'
const uncertain = 'Could not confirm the save. Check the pull request before trying again.'
const mutation = 'mutation($input:UpdatePullRequestInput!) { updatePullRequest(input:$input) { pullRequest { id title body } } }'

/** Use the original Markdown, including whitespace, even when the description is empty. */
export function editablePullRequest(raw: string, pr: PullRequest): EditablePullRequest | undefined {
  try {
    const r = JSON.parse(raw)
    if (r.viewerCanUpdate === true && typeof r.login === 'string' && r.login && typeof r.id === 'string' && r.id &&
        r.url === pr.url && pr.url.startsWith('https://github.com/') && typeof r.title === 'string' &&
        typeof r.description === 'string' && r.description.length <= 65000 && r.title.length <= 256) {
      return { id: r.id, url: r.url, login: r.login, title: r.title, body: r.description }
    }
  } catch { /* No permission could be read. */ }
  return
}

export async function editPullRequest(root: string, number: number, before: EditablePullRequest, title: string, body: string): Promise<PullRequestEditResult> {
  const target = reviewResource(root, number)
  const pr = target && knownPullRequest(root, number)
  const args = pr && pullRequestActivityArgs(pr)
  if (!target || !pr || !args || !before || before.url !== pr.url || pending.has(pr.url)) return { ok: false, error: denied }
  if (typeof title !== 'string' || !title.trim() || title.length > 256 || /[\r\n\0]/.test(title) ||
      typeof body !== 'string' || body.length > 65000 || body.includes('\0')) return { ok: false, error: 'Check the title and description.' }
  pending.add(pr.url)
  try {
    const fixture = process.env.OYAKATA_HIDDEN === '1' && process.env.OYAKATA_E2E_PULL_REQUEST_VIEW
    const token = fixture ? undefined : await githubCredential(root) ?? undefined
    if (!fixture && !token) return { ok: false, error: GITHUB_READ_MESSAGES.authentication }
    const all = fixture && JSON.parse(readFileSync(fixture, 'utf8'))
    const result = fixture ? { out: JSON.stringify(all[number]), failed: false } as const
      : await gh(root, args, undefined, false, { token })
    if (result.failed) return { ok: false, error: GITHUB_READ_MESSAGES[result.kind] }
    const now = editablePullRequest(result.out, pr)
    if (!now || now.id !== before.id || now.login !== before.login || knownPullRequest(root, number)?.url !== pr.url) return { ok: false, error: denied }
    const done = (title: string, body: string): PullRequestEditResult => {
      const list = found.get(root)
      if (list) for (const [branch, item] of Object.entries(list)) {
        if (item.url === pr.url) list[branch] = { ...item, title }
      }
      return { ok: true, edit: { ...now, title, body } }
    }
    // A previous save may have arrived even though its answer did not.
    if (now.title === title && now.body === body) return done(title, body)
    if (now.title !== before.title || now.body !== before.body) return { ok: false, error: changed, conflict: true }
    const input = { pullRequestId: now.id, ...(title !== now.title ? { title } : {}), ...(body !== now.body ? { body } : {}) }
    let saved: { id: string; title: string; body: string } | undefined
    if (fixture) {
      appendFileSync(fixture + '.writes', JSON.stringify(input) + '\n')
      const lose = all[number].lose
      delete all[number].lose
      Object.assign(all[number], { title, description: body })
      writeFileSync(fixture, JSON.stringify(all))
      if (!lose) saved = { id: now.id, title, body }
    } else {
      const sent = await gh(root, ['api', '--hostname', 'github.com', 'graphql', '--input', '-'], 1024 * 1024, false,
        { token, input: JSON.stringify({ query: mutation, variables: { input } }) })
      if (!sent.failed) saved = JSON.parse(sent.out).data?.updatePullRequest?.pullRequest
    }
    if (!saved || saved.id !== now.id || typeof saved.title !== 'string' || typeof saved.body !== 'string') return { ok: false, error: uncertain }
    return done(saved.title, saved.body)
  } catch {
    return { ok: false, error: uncertain }
  } finally {
    pending.delete(pr.url)
  }
}
