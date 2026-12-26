// The page a server names as it takes a push, where the review of the branch is started or goes on: GitLab,
// Bitbucket, Gitea and others write its address in their answer.

/** The pages meant: a merge or pull request, or the comparison one is made from. Not a notice of the server's. */
const REVIEW_PAGE = /\/(?:-\/merge_requests|merge_requests|pull-requests|pulls|compare)(?:\/|$)/

/** The host of a remote's address; none for a folder, or a name from the settings of ssh that has no dot. */
function hostOf(address: string): string | undefined {
  const scp = address.includes('://') ? undefined : /^(?:[\w.-]+@)?([\w-]+(?:\.[\w-]+)+):/.exec(address)?.[1]
  if (scp) return scp.toLowerCase()
  try {
    const url = new URL(address)
    return /^(?:https?|ssh|git):$/.test(url.protocol) ? url.hostname.toLowerCase() : undefined
  } catch {
    return undefined
  }
}

/** The first such page in what git printed of a push: only one over https, on the host that was pushed to. */
export function linkFromPush(said: string, remote: string): string | undefined {
  const host = hostOf(remote)
  // On GitHub the app makes the pull request itself.
  if (!host || /^(?:ssh\.|www\.)?github\.com$/.test(host)) return undefined
  for (const line of said.split(/[\r\n]+/)) {
    const address = /^remote:.*?(https:\/\/[^\s<>"']{1,2000})/.exec(line)?.[1]
    if (!address) continue
    try {
      const url = new URL(address)
      if (url.hostname === host && !url.username && !url.password && REVIEW_PAGE.test(url.pathname)) return url.href
    } catch { /* Not an address. */ }
  }
  return undefined
}
