// The other folders of its project that a session's agent is given as it starts (see projectFolders.ts
// in the core), and what the page is told of them.

import { statSync } from 'node:fs'
import { foldersToGive, withoutFolders, type GivenFolders } from '@oyakata/core'
import type { SpawnRequest } from '../shared/api'
import { savedSettings } from './appState'
import { trustedHereNow } from './folderTrust'
import { send } from './mainContext'
import { madeFrom } from './worktrees'

const given = new Map<string, GivenFolders>()

function isFolder(path: string): boolean {
  try {
    return statSync(path).isDirectory()
  } catch {
    return false
  }
}

function keep(sessionId: string, folders: GivenFolders): void {
  if (folders.given.length || folders.leftOut.length) given.set(sessionId, folders)
  else given.delete(sessionId)
  send('agent:info', sessionId, { folders })
}

/**
 * The folders to start a session's agent with: those that are there and that the user trusted. `takes`
 * is false for an agent that can be given none.
 */
export function giveFolders(req: Pick<SpawnRequest, 'sessionId' | 'folders'>, takes: boolean): string[] {
  const asked = Array.isArray(req.folders) ? req.folders : []
  const settings = savedSettings()
  // A worktree the app made of a trusted folder is as trusted, wherever the settings put it.
  const sorted = foldersToGive(asked, { trusted: (folder) => trustedHereNow(settings, folder) || trustedHereNow(settings, madeFrom(folder) ?? ''), there: isFolder })
  const folders = takes ? sorted : withoutFolders(sorted)
  keep(req.sessionId, folders)
  return folders.given
}

/** The agent said it takes no folders after all (an ACP agent does in its hello). */
export function foldersRefused(sessionId: string): void {
  const folders = given.get(sessionId)
  if (folders?.given.length) keep(sessionId, withoutFolders(folders))
}

/** The folders a session's agent was given as it started. */
export function givenFoldersOf(sessionId: string): readonly string[] {
  return given.get(sessionId)?.given ?? []
}
