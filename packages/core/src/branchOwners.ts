// Whose copy of a repository a branch here goes to, from git's settings: a pull request is found by
// the name of its branch, and two people can both have a branch of one name (`patch-1`).

/** The settings read for it (`git config -z --get-regexp`). */
export const BRANCH_OWNER_SETTINGS = '^(remote\\..+\\.(url|pushurl)|remote\\.pushdefault|branch\\..+\\.(remote|pushremote|merge))$'
/** The commits of the branches here, and of the copies of them last seen on each remote (`git for-each-ref`). */
export const BRANCH_TIP_REFS = ['--format=%(objectname) %(refname)', 'refs/heads', 'refs/remotes']

export interface BranchOwner {
  /** The account (small letters) git pushes it to, when that can be told. */
  to?: string
  /** Every account it may be pushed to: more than one when nothing here says which it is. */
  maybe: readonly string[]
  /** The pull request it was checked out from (`gh pr checkout` of one that cannot be pushed to). */
  pullRequest?: number
  /** Every account the remotes here name: old ones, when a repository or an account was renamed since. */
  known: readonly string[]
  /** The commits it is at here, and where it was last pushed: a pull request at one of them is its own, whatever its owner is called now. */
  at: readonly string[]
}

/** The account an address of a repository names (`https://host/owner/name`, `git@host:owner/name.git`), in small letters. */
export function ownerInAddress(address: string): string | undefined {
  return /(?:^|[/:])([A-Za-z0-9][\w-]*)\/[\w.-]+?\/*$/.exec(address.trim())?.[1]?.toLowerCase()
}

/** For each branch, whose it is by these settings. */
export function branchOwners(settings: string, refs = ''): (branch: string) => BranchOwner {
  const tips = new Map(refs.split('\n').map((line) => [line.slice(line.indexOf(' ') + 1).trim(), line.slice(0, line.indexOf(' '))]))
  const values = new Map<string, string>()
  for (const entry of settings.split('\0')) {
    const at = entry.indexOf('\n')
    // The first address of a remote is the one that names it; of anything else, the last one set counts.
    if (at > 0 && !(values.has(entry.slice(0, at)) && /^remote\..+url$/.test(entry.slice(0, at)))) values.set(entry.slice(0, at), entry.slice(at + 1))
  }
  const remotes = new Set([...values.keys()].flatMap((key) => /^remote\.(.+)\.(?:url|pushurl)$/.exec(key)?.[1] ?? []))
  // A branch may name an address in place of a remote (`gh pr checkout` of a fork).
  const ownerOf = (remote: string | undefined) => remote && ownerInAddress(values.get(`remote.${remote}.pushurl`) ?? values.get(`remote.${remote}.url`) ?? (/[/:]/.test(remote) ? remote : ''))
  const all = [...new Set([...remotes].flatMap((remote) => ownerOf(remote) || []))]
  const usual = remotes.has('origin') ? 'origin' : remotes.size === 1 ? [...remotes][0] : undefined
  return (branch) => {
    const merge = values.get(`branch.${branch}.merge`)
    const pullRequest = /^refs\/pull\/(\d{1,7})\/head$/.exec(merge ?? '')?.[1]
    if (pullRequest) return { maybe: [], pullRequest: Number(pullRequest), known: all, at: [] }
    const chosen = values.get(`branch.${branch}.pushremote`) ?? values.get('remote.pushdefault') ??
      (merge === `refs/heads/${branch}` ? values.get(`branch.${branch}.remote`) : undefined)
    const to = ownerOf(chosen ?? usual)
    const at = [`refs/heads/${branch}`, `refs/remotes/${chosen ?? usual}/${branch}`].flatMap((ref) => tips.get(ref) || [])
    return { ...(to ? { to } : {}), maybe: chosen && to ? [to] : all, known: all, at }
  }
}
