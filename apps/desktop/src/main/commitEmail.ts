// Whether a commit made now would have another email than the person's commits in the repository so
// far, as where a repository for work takes the personal one. Only read, and only said: the commit
// dialog shows both, and which one it is stays Git's own setting.

import type { CommitEmail } from '../shared/api'
import { folderOk, gitIn, repoOf } from './changes'

/** The latest commits looked at. */
const COMMITS_READ = 300
/** What GitHub puts on commits made on its pages, whatever is set on a computer: this, or the address of the account there, with GitHub as who committed it. */
const OF_GITHUB = /@users\.noreply\.github\.com$/i
const GITHUB_COMMITS_AS = 'noreply@github.com'
const same = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase()

/**
 * The email a commit here would have, and the one of the latest commit by the same name on the branches
 * of this computer, when none of them has the first. Null otherwise, also for a name with no commit here yet: nothing says then
 * which one is meant.
 */
export async function commitEmail(folder: unknown): Promise<CommitEmail | null> {
  const repo = folderOk(folder) ? await repoOf(folder) : null
  if (!repo) return null
  const [ident, log] = await Promise.all([
    // As Git itself would say it, from the variables and every settings file it reads.
    gitIn(repo, ['var', 'GIT_AUTHOR_IDENT'], 10_000),
    gitIn(repo, ['log', '--no-show-signature', '--no-color', `--max-count=${COMMITS_READ}`, '--format=%an%x00%ae%x00%ce', '--branches', 'HEAD', '--'], 10_000),
  ])
  const [, name, email] = (ident.ok && /^(.*) <([^<>]*)> \d+ [+-]\d{4}\s*$/.exec(ident.out)) || []
  if (!name || !email || !log.ok) return null
  const own = log.out.split('\n').flatMap((line) => {
    const [by, at, committer = ''] = line.split('\0')
    return by && at && same(by, name) ? [{ at, there: OF_GITHUB.test(at) || same(committer, GITHUB_COMMITS_AS) }] : []
  })
  if (own.some(({ at }) => same(at, email))) return null
  const usual = own.find(({ there }) => !there)?.at
  return usual ? { email, usual } : null
}
