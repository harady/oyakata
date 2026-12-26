// Which repository on GitHub a checkout is of, by its remotes, as gh takes it when it cannot ask:
// the one chosen with `gh repo set-default`, else the first of upstream, github and origin, else any.
// Runs on the machine the checkout is on (see farCalls/worktrees.ts).

import { isAbsolute } from 'node:path'
import { git } from './worktrees'

/** `owner/name` of an address on github.com, whichever way it is written; null for any other. */
export function githubNameOf(address: string): string | null {
  const { host, path } = partsOf(address)
  if (!/^(?:ssh\.|www\.)?github\.com$/i.test(host)) return null
  return asGithubName(path.replace(/^\/|\/$/g, '').replace(/\.git$/i, ''))
}

function partsOf(address: string): { host: string; path: string } {
  const scp = address.includes('://') ? null : /^(?:[\w.-]+@)?([\w.-]+):(.+)$/.exec(address)
  if (scp) return { host: scp[1]!, path: scp[2]! }
  try {
    const url = new URL(address)
    if (/^(?:https?|ssh|git):$/.test(url.protocol)) return { host: url.hostname, path: url.pathname }
  } catch { /* A folder, or nothing git can use. */ }
  return { host: '', path: '' }
}

/** Services that are not GitHub, by their own hosts or by the name a company gives its server (`gitlab.example.com`). */
const OTHER_HOSTS = /^(?:.+\.)?(?:gitlab\.com|bitbucket\.org|codeberg\.org|gitee\.com|dev\.azure\.com|visualstudio\.com)$|^(?:gitlab|bitbucket|gitea|forgejo)(?:[.-]|$)/i

/**
 * Whether an address is surely not on GitHub: a folder, or another service. A company's own GitHub can have
 * any host, and an address any name in the settings of ssh: one that cannot be told is not taken for another.
 */
export function surelyNotGitHub(address: string): boolean {
  if (isAbsolute(address) || /^(?:file:\/\/|[a-z]:[\\/]|[./~])/i.test(address)) return true
  return OTHER_HOSTS.test(partsOf(address).host)
}

/** Whether none of a checkout's remotes can be on GitHub; false when they cannot be read. */
export async function noneOnGitHub(root: string): Promise<boolean> {
  const listed = await git(root, ['remote', '-v'], 10_000)
  return listed.ok && listed.out.split(/\r?\n/).filter(Boolean).every((line) => surelyNotGitHub(/^\S+\t(.*?)(?: \((?:fetch|push)\).*)?$/.exec(line)?.[1] ?? ''))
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
