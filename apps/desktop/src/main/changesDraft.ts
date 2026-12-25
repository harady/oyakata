import { draftPrompt, parseCommitDraft, parsePullRequestDraft, pullRequestTemplatePath, RECENT_SUBJECTS, TEMPLATE_FOLDERS, vendorEnv, type DraftInput, type DraftKind } from '@oyakata/core'
import { savedSettings, sessionById } from './appState'
import { failed, hash, inCheckout, snapshot, stale } from './changePublish'
import { gitIn, type Repo } from './changes'
import { askAgentOnce, DRAFT_AGENTS, isDraftAgent } from './draftAgent'
import { folderTrusted, TRUST_FIRST } from './folderTrust'
import type { ChangesTextDraftResult } from '../shared/api'

/** One subject a line; a very long one is cut, as it only shows how they are written. */
const subjects = (log: string) => log.split('\n').filter(Boolean).map((subject) => subject.slice(0, 200))

/**
 * The repository's pull request template as it stands on the base branch, read from Git and not from
 * the folder, so a link in its place leads nowhere. Undefined when there is none or it cannot be read.
 */
async function pullRequestTemplate(repo: Repo, ref: string): Promise<string | undefined> {
  const top = ['ls-tree', '-z', '--full-tree', ref, '--']
  const lists = await Promise.all([gitIn(repo, top), gitIn(repo, [...top, ...TEMPLATE_FOLDERS.filter(Boolean)])])
  const files = new Map(lists.flatMap((list) => list.ok ? list.out.split('\0') : []).flatMap((line) => {
    const file = /^100\d{3} blob ([0-9a-f]{40,64})\t(.+)$/s.exec(line)
    return file ? [[file[2]!, file[1]!] as const] : []
  }))
  const path = pullRequestTemplatePath([...files.keys()])
  const text = path && await gitIn(repo, ['cat-file', 'blob', files.get(path)!])
  return text && text.ok ? text.out : undefined
}

/**
 * A draft of the commit message, or of the pull request's title and description, written by the
 * session's agent (Claude Code or Codex) from the changes it would commit or send. It is
 * only text for the person to read and edit; nothing is committed or posted.
 */
export function draftChangesText(folder: unknown, revision: unknown, kind: unknown, sessionId: unknown, base: unknown): Promise<ChangesTextDraftResult> {
  if ((kind !== 'commit' && kind !== 'pr') || typeof sessionId !== 'string' || typeof revision !== 'string') return Promise.resolve(failed('A draft could not be written.'))
  const what: DraftKind = kind
  const session = sessionById(sessionId)
  const agent = session?.vendor
  if (!isDraftAgent(agent)) return Promise.resolve(failed('Drafts are written by Claude Code or Codex only.'))
  if (what === 'pr' && (typeof base !== 'string' || !/^[\w][\w./-]{0,199}$/.test(base) || base.includes('..'))) return Promise.resolve(failed('A draft could not be written.'))
  return inCheckout(folder, async (repo): Promise<ChangesTextDraftResult> => {
    // The agent runs in the checkout, with what the checkout sets up for it.
    if (!(await folderTrusted(savedSettings(), agent, repo.top, vendorEnv(savedSettings(), agent, session?.account)))) return failed(TRUST_FIRST)
    const state = await snapshot(repo)
    if (!state) return stale()
    const input: DraftInput = { kind: what, branch: state.head.branch, stat: '', diff: '' }
    if (what === 'commit') {
      if (!state.index?.files.length || hash(state.revision, state.index.fingerprint) !== revision) return stale()
      const [stat, diff, log] = await Promise.all([
        gitIn(repo, ['diff', '--cached', '--stat', '--no-ext-diff', '--no-textconv']),
        gitIn(repo, ['diff', '--cached', '--no-ext-diff', '--no-textconv', '--no-color']),
        // Fails before the first commit: there is no way of writing to follow yet.
        gitIn(repo, ['log', '--no-merges', '--format=%s', '-n', String(RECENT_SUBJECTS), 'HEAD', '--']),
      ])
      if (!stat.ok || !diff.ok) return failed('Git could not read the changes.')
      input.stat = stat.out
      input.diff = diff.out
      input.recent = log.ok ? subjects(log.out) : undefined
    } else {
      if (state.revision !== revision) return stale()
      const range = `origin/${base as string}`
      const [stat, diff, log, template] = await Promise.all([
        gitIn(repo, ['diff', '--stat', '--no-ext-diff', '--no-textconv', `${range}...HEAD`, '--']),
        gitIn(repo, ['diff', '--no-ext-diff', '--no-textconv', '--no-color', `${range}...HEAD`, '--']),
        gitIn(repo, ['log', '--format=%s', '-n', '30', `${range}..HEAD`, '--']),
        pullRequestTemplate(repo, range),
      ])
      if (!stat.ok || !diff.ok) return failed('Git could not read the changes.')
      input.stat = stat.out
      input.diff = diff.out
      input.commits = log.ok ? subjects(log.out) : undefined
      input.template = template
    }
    const answer = await askAgentOnce(agent, draftPrompt(input), repo.top)
    if (!answer.ok) return failed(answer.error)
    if (what === 'commit') {
      const message = parseCommitDraft(answer.text)
      return message ? { ok: true, message } : failed(`${DRAFT_AGENTS[agent]} did not give a draft.`)
    }
    const pr = parsePullRequestDraft(answer.text)
    return pr ? { ok: true, title: pr.title, body: pr.body } : failed(`${DRAFT_AGENTS[agent]} did not give a draft.`)
  })
}
