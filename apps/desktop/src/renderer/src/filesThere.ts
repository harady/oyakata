// Files given to an agent on another machine: sent there before the message that names them goes
// (see src/main/farAttachments.ts). Kept here for each session, so its message box can say that
// they are on their way, or which one could not go and why.

import { useSyncExternalStore } from 'react'
import type { ChatAttachment } from '@oyakata/core'
import { FAR_FILE_MAX_BYTES, type FilesThere } from '../../shared/api'
import { t } from './i18n'
import { createListeners } from './listeners'

/** `machine`: its name, as the person knows it. */
type Refused = Extract<FilesThere, { ok: false }> & { machine: string }
type Going = { sending: string } | Refused

const going = new Map<string, Going>()
const listeners = createListeners()

function note(sessionId: string, state: Going | null): void {
  if (state) going.set(sessionId, state)
  else if (!going.delete(sessionId)) return
  listeners.tell()
}

/** Another message goes: nothing more is said of the files that did not. */
export const forgetRefused = (sessionId: string): void => note(sessionId, null)

/** A folder of the message is not there any more: said for why it did not go. */
export const noteGone = (sessionId: string, name: string): void => note(sessionId, { ok: false, problem: 'gone', name, machine: '' })

/** Sends files to the machine a session runs on; gives them with their paths there, or null when one could not go. */
export async function sendThere(sessionId: string, machine: string, attachments: readonly ChatAttachment[], chat: boolean): Promise<ChatAttachment[] | null> {
  note(sessionId, { sending: machine })
  const sent = await window.oyakata.sendFilesThere(sessionId, attachments, chat).catch((): FilesThere => ({ ok: false, problem: 'send', name: '' }))
  note(sessionId, sent.ok ? null : { ...sent, machine })
  return sent.ok ? sent.attachments : null
}

/** Why the files could not go, in words. */
function refusedWords({ problem, name, machine }: Refused): string {
  if (problem === 'folder') return t('{file} is a folder. Only files can be sent to {machine}.', { file: name, machine })
  if (problem === 'large') return t('{file} is over {size} MB, too large to send to {machine}.', { file: name, size: FAR_FILE_MAX_BYTES / 1024 / 1024, machine })
  if (problem === 'gone') return t('{file} could not be read, so nothing was sent.', { file: name })
  return t('The files could not be sent to {machine}. Check the connection, then try again.', { machine })
}

/** Why the last files of a session could not go; null when they went. */
export const refusedFiles = (sessionId: string): string | null => {
  const state = going.get(sessionId)
  return state && !('sending' in state) ? refusedWords(state) : null
}

/** For a message box: the machine files are on their way to, or why they could not go. */
export function useFilesThere(sessionId: string): { to: string | null; refused: string | null } {
  const state = useSyncExternalStore(listeners.subscribe, () => going.get(sessionId))
  return { to: state && 'sending' in state ? state.sending : null, refused: refusedFiles(sessionId) }
}
