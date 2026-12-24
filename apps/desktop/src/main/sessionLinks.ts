// Links that open the New session page with a message in it (see core's sessionLink.ts). Any page
// can hold one: what it says is shown, and nothing starts until the person starts it there.

import { isNetworkPath, recentFoldersHere, sameGitHubRepo, type AppSettings, type Session, type SessionLink, type SessionLinkProblem } from '@oyakata/core'
import type { OpenedSessionLink } from '../shared/openedSessionLink'
import { trustedHere } from './folderTrust'
import { githubNameAt } from './githubName'

/** Why a link opens nothing, in words: English and Japanese. */
export const LINK_PROBLEMS: Record<SessionLinkProblem, [string, string]> = {
  link: ['Oyakata cannot open this link.', 'このリンクは Oyakata では開けません。'],
  empty: ['The link has no message in it.', 'リンクに文が入っていません。'],
  long: ['The message in the link is too long to be read before starting (over 5,000 characters).', 'リンクの文が長すぎます（5,000 字まで）。'],
  command: ['The message in the link starts with / or !, which runs a command. It was not opened.', 'リンクの文が、コマンドになる「/」か「!」で始まっているため、開きませんでした。'],
  repo: ['The link names a repository that cannot be on GitHub. It was not opened.', 'リンクが指すリポジトリの名前が正しくないため、開きませんでした。'],
}

/** How many of the latest folders are looked in: each asks git. */
const FOLDERS_MAX = 40

/**
 * The folder for a link: the latest used of those on this computer that the person trusts and that
 * is of the repository the link names. Null when there is none; a link never brings in a folder.
 */
export async function folderForLink(link: SessionLink, sessions: readonly Session[], settings: AppSettings | undefined): Promise<string | null> {
  const { repo } = link
  if (!repo) return null
  const folders = recentFoldersHere(sessions, FOLDERS_MAX).filter((folder) => !isNetworkPath(folder))
  const named = await Promise.all(folders.map(async (folder) => {
    if (!(await trustedHere(settings, folder).catch(() => false))) return false
    const name = await githubNameAt(folder).catch(() => null)
    return name !== null && sameGitHubRepo(name, repo)
  }))
  return folders[named.indexOf(true)] ?? null
}

export const openedLink = (link: SessionLink, folder: string | null): OpenedSessionLink => ({ ...link, ...(folder ? { folder } : {}) })
