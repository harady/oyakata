import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { git } from './worktrees'

/** Only the head of this very pull request, in the same repository. Missing settings are not consent. */
export function canDeleteMergedBranch(pull: unknown, settings: unknown, repo: string, number: number, branch: string, head: string): boolean {
  const pr = pull as { number?: unknown; head?: { ref?: string; sha?: string; repo?: { full_name?: string } }; base?: { ref?: string; repo?: { full_name?: string } } } | null
  const project = settings as { full_name?: string; delete_branch_on_merge?: boolean; default_branch?: string; permissions?: { push?: boolean } } | null
  return project?.delete_branch_on_merge === false && project.permissions?.push === true && project.full_name?.toLowerCase() === repo && !!project.default_branch &&
    !!branch && branch !== project.default_branch && pr?.number === number && !!pr.base?.ref && pr.base.ref !== branch &&
    pr.base.repo?.full_name?.toLowerCase() === repo && pr.head?.repo?.full_name?.toLowerCase() === repo && pr.head.ref === branch &&
    /^[a-f0-9]{40}$/.test(head) && pr.head.sha === head
}

/** The lease checks the exact commit at the server, even if the branch moved after the last read.
 * A disposable bare repository keeps local branches, hooks, remotes and URL rewrites out of the push. */
export async function deleteGitHubBranch(repo: string, branch: string, head: string, token: string): Promise<boolean> {
  const folder = await mkdtemp(join(tmpdir(), 'oyakata-branch-'))
  try {
    const env: NodeJS.ProcessEnv = {
      GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: join(folder, 'empty'), GIT_CONFIG_COUNT: '0',
      GIT_DIR: folder, GIT_COMMON_DIR: undefined, GIT_WORK_TREE: undefined, GIT_CONFIG_PARAMETERS: undefined,
    }
    if (!(await git(folder, ['init', '--bare', '--template='], 10_000, undefined, { env })).ok) return false
    const ref = `refs/heads/${branch}`
    if (!(await git(folder, ['check-ref-format', ref], 10_000, undefined, { env })).ok) return false
    const auth = Buffer.from(`x-access-token:${token}`).toString('base64')
    const result = await git(folder, [
      '-c', 'http.followRedirects=false', '-c', 'credential.helper=', '--config-env=http.extraHeader=OYAKATA_GIT_HEADER',
      'push', '--porcelain', `--force-with-lease=${ref}:${head}`, '--', `https://github.com/${repo}.git`, `:${ref}`,
    ], 30_000, undefined, { env: { ...env, OYAKATA_GIT_HEADER: `Authorization: Basic ${auth}` } })
    return result.ok
  } finally {
    await rm(folder, { recursive: true, force: true }).catch(() => {})
  }
}
