// Whether a conversation has no record in any folder its agent may keep it in: looked for once the
// agent itself said that it found none (see core's conversationGone.ts). Said only when every one of
// the folders could be read. The other lookups take a folder that cannot be read for an empty one
// (see chatRead.ts), which is no ground to tell a person that a conversation is not there.

import { lstat, readdir } from 'node:fs/promises'
import type { Dirent } from 'node:fs'
import { join } from 'node:path'
import { isValidVendorSessionId } from '@oyakata/core'
import { homesOfConversation } from './vendorHome.ts'

/** What is in a folder: nothing when there is no such folder. Fails when that cannot be told. */
async function listed(dir: string): Promise<Dirent[]> {
  try {
    return await readdir(dir, { withFileTypes: true })
  } catch (error) {
    // A link to a drive that is not connected has nothing behind it, but is itself there.
    const there = await lstat(dir).catch((e: NodeJS.ErrnoException) => {
      if (e.code === 'ENOENT') return null
      throw e
    })
    if (there) throw error
    return []
  }
}

/** Whether a folder has a file named with this ID, whatever it holds, down to `depth` folders below. */
async function holds(dir: string, id: string, depth: number): Promise<boolean> {
  for (const entry of await listed(dir)) {
    if (!entry.isDirectory() && entry.name.includes(id)) return true
    if (depth > 0 && !entry.isFile() && (await holds(join(dir, entry.name), id, depth - 1))) return true
  }
  return false
}

/** An agent run with another folder of its own, or in WSL: its records are not where they are looked for here. */
const KEPT_ELSEWHERE = /\bwsl\b|CLAUDE_CONFIG_DIR|CODEX_HOME/i

export async function conversationGone(vendor: unknown, id: unknown, command: unknown): Promise<boolean> {
  if ((vendor !== 'claude' && vendor !== 'codex') || !isValidVendorSessionId(id) || typeof command !== 'string' || KEPT_ELSEWHERE.test(command)) return false
  try {
    for (const home of homesOfConversation(vendor, id)) {
      // An account's folder that is not there at all may be on a drive that is not connected.
      await readdir(home)
      if (vendor === 'claude') {
        if (await holds(join(home, 'projects'), id, 1)) return false
      } else if ((await holds(join(home, 'sessions'), id, 3)) || (await holds(join(home, 'archived_sessions'), id, 3))) return false
    }
    return true
  } catch {
    return false
  }
}
