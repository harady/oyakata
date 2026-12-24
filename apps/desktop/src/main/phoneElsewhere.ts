// What a phone reads of a session on another machine: its changes and its files, asked for there
// while the app is connected to it (see farFolder.ts), which this never does itself. The phone names a
// session of the app and a path inside its folder, never a machine or a full path. Nothing is written.
// What comes back is checked before it goes on (see mobileElsewhere.ts in @oyakata/core), and no words
// of that machine's own are passed on, such as an error with a path in it.

import { changesFromElsewhere, fileFromElsewhere, folderFromElsewhere, isHere, mobileChanges, mobileFileDiff, parsePlace, patchFromElsewhere, phonePathHidden, windowsReadsOtherwise, type MobileFile, type MobileFileAsk, type MobileFolder, type Session } from '@oyakata/core'
import { machineName } from './farConversations'
import { askFar } from './farFolder'
import { farSessionCurrent } from './machineIdentity'
import { machineSystem } from './machineReady'
import type { PhoneChangesAnswer } from './phoneChanges'

/** How many questions of one phone may wait for another machine at a time. */
const AT_ONCE = 4
const waiting = new Map<string, number>()

/** Whether a session is on another machine, so that a phone's questions about its folder go there. */
export const isElsewhere = (session: Session | undefined): boolean => !!session && !isHere(session.cwd)

type Answer = { value: unknown } | 'apart' | 'none'

/**
 * Asks about a session as it is now: `find` gives it, or nothing once it is gone. Not one put away or
 * not started yet, nor one whose machine's name another machine has taken since it was started; looked at again
 * once the answer is there, which can take a while.
 */
async function ask(find: () => Session | undefined, phone: string, call: string, path: string | null, ...args: unknown[]): Promise<Answer> {
  const session = find()
  const machine = session && parsePlace(session.cwd)?.machine
  if (!machine) return 'none'
  const holds = (): boolean => {
    const now = find()
    return !!now && !now.archived && !now.draft && now.cwd === session.cwd && farSessionCurrent(now.id, machineName(machine))
  }
  if (!holds()) return 'none'
  if (path !== null && machineSystem(machine) === 'win32' && windowsReadsOtherwise(path)) return 'none'
  const open = waiting.get(phone) ?? 0
  if (open >= AT_ONCE) return 'none'
  waiting.set(phone, open + 1)
  try {
    const answer = await askFar<unknown>(session.cwd, call, (folder) => [folder, ...args])
    if (!holds()) return 'none'
    return answer.ok ? { value: answer.value } : answer.why === 'apart' ? 'apart' : 'none'
  } catch {
    return 'none'
  } finally {
    const left = waiting.get(phone)! - 1
    if (left) waiting.set(phone, left)
    else waiting.delete(phone)
  }
}

const UNREAD = { uncommitted: [], committed: [], base: null, unread: true } as const

/** The changes of a session's folder there, or with `file` the diff of that one. What could not be read says so: it is never "no changes". */
export async function changesElsewhere(find: () => Session | undefined, phone: string, file?: MobileFileAsk): Promise<PhoneChangesAnswer> {
  if (!file) {
    const answer = await ask(find, phone, 'changes:list', null)
    const changes = typeof answer === 'object' ? changesFromElsewhere(answer.value) : null
    return { changes: mobileChanges(changes ?? { ...UNREAD, uncommitted: [], committed: [], ...(answer === 'apart' ? { apart: true as const } : {}) }) }
  }
  const paths = [file.path, ...(file.oldPath !== undefined ? [file.oldPath] : [])]
  if (paths.some(phonePathHidden)) return { diff: null }
  const answer = await ask(find, phone, 'changes:diff', paths.join('/'), file.group, file.path, file.oldPath)
  const patch = typeof answer === 'object' ? patchFromElsewhere(answer.value) : null
  return { diff: patch && mobileFileDiff(patch) }
}

/** One folder of a session's folder there; `apart` while its machine is not connected, null when it cannot be read. */
export async function folderElsewhere(find: () => Session | undefined, phone: string, path: string): Promise<MobileFolder | 'apart' | null> {
  if (phonePathHidden(path)) return null
  const answer = await ask(find, phone, 'phone:folder', path, path)
  return typeof answer === 'object' ? folderFromElsewhere(answer.value) : answer === 'apart' ? 'apart' : null
}

/** One file of a session's folder there, as text or a picture. */
export async function fileElsewhere(find: () => Session | undefined, phone: string, path: string): Promise<MobileFile> {
  if (phonePathHidden(path)) return { kind: 'none', why: 'hidden' }
  const answer = await ask(find, phone, 'phone:file', path, path)
  if (answer === 'apart') return { kind: 'none', why: 'apart' }
  return (typeof answer === 'object' && fileFromElsewhere(answer.value, path)) || { kind: 'none', why: 'unread' }
}
