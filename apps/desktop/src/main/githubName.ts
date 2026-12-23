// Which repository on GitHub a checkout is of, by its remotes, as gh takes it when it cannot ask:
// the one chosen with `gh repo set-default`, else the first of upstream, github and origin, else any.
// Runs on the machine the checkout is on (see farCalls/worktrees.ts).

import { git } from './worktrees'

/** `owner/name` of an address on github.com, whichever way it is written; null for any other. */
export function githubNameOf(address: string): string | null {
  let host = ''
  let path = ''
  const scp = address.includes('://') ? null : /^(?:[\w.-]+@)?([\w.-]+):(.+)$/.exec(address)
  if (scp) [, host = '', path = ''] = scp
  else {
    try {
      const url = new URL(address)
      if (/^(?:https?|ssh|git):$/.test(url.protocol)) ({ hostname: host, pathname: path } = url)
    } catch {
      return null
    }
  }
  if (!/^(?:ssh\.|www\.)?github\.com$/i.test(host)) return null
  return asGithubName(path.replace(/^\/|\/$/g, '').replace(/\.git$/i, ''))
}

/** `owner/name`, when that is what `text` is. */
export function asGithubName(text: unknown): string | null {
  return typeof text === 'string' && /^[\w-]{1,100}\/[\w.-]{1,100}$/.test(text) && !/\/\.{1,2}$/.test(text) ? text : null
}

const FIRST = ['upstream', 'github', 'origin']

export async function githubNameAt(root: string): Promise<string | null> {
  const [listed, chosen] = await Promise.all([
    git(root, ['remote', '-v'], 10_000),
    git(root, ['config', '--get-regexp', '^remote\\..*\\.gh-resolved$'], 10_000),
  ])
  const remotes = new Map<string, string>()
  for (const line of listed.out.split(/\r?\n/)) {
    const [, remote, address] = /^(\S+)\s+(\S+)\s+\(fetch\)$/.exec(line.trim()) ?? []
    const name = address && githubNameOf(address)
    if (remote && name) remotes.set(remote, name)
  }
  for (const line of chosen.ok ? chosen.out.split(/\r?\n/) : []) {
    const [, remote, value] = /^remote\.(.+)\.gh-resolved (\S+)$/.exec(line.trim()) ?? []
    // `base`: the remote itself; else the repository it names.
    const name = value === 'base' ? remotes.get(remote!) : asGithubName(value)
    if (name) return name
  }
  return [...FIRST, ...remotes.keys()].map((remote) => remotes.get(remote)).find((name) => name !== undefined) ?? null
}
