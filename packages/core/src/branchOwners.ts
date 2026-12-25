// Whose copy of a repository a branch here goes to, from git's settings: a pull request is found by
// the name of its branch, and two people can both have a branch of one name (`patch-1`).

/** The settings read for it (`git config -z --get-regexp`). */
export const BRANCH_OWNER_SETTINGS = '^(remote\\..+\\.(url|pushurl)|remote\\.pushdefault|branch\\..+\\.(remote|pushremote|merge))$'

export interface BranchOwner {
  /** The account (small letters) git pushes it to, when that can be told. */
  to?: string
  /** Every account it may be pushed to: more than one when nothing here says which it is. */
  maybe: readonly string[]
  /** The pull request it was checked out from (`gh pr checkout` of one that cannot be pushed to). */
  pullRequest?: number
}

/** The account an address of a repository names (`https://host/owner/name`, `git@host:owner/name.git`), in small letters. */
export function ownerInAddress(address: string): string | undefined {
  return /(?:^|[/:])([A-Za-z0-9][\w-]*)\/[\w.-]+?\/*$/.exec(address.trim())?.[1]?.toLowerCase()
}

/** For each branch, whose it is by these settings. */
export function branchOwners(settings: string): (branch: string) => BranchOwner {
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
    if (pullRequest) return { maybe: [], pullRequest: Number(pullRequest) }
    const chosen = values.get(`branch.${branch}.pushremote`) ?? values.get('remote.pushdefault') ??
      (merge === `refs/heads/${branch}` ? values.get(`branch.${branch}.remote`) : undefined)
    const to = ownerOf(chosen ?? usual)
    return { ...(to ? { to } : {}), maybe: chosen && to ? [to] : all }
  }
}
