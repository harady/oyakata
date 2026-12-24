// Asks for a file on another machine to be saved on this computer (see src/main/farDownload.ts), from its
// menu or its tab. How it goes on shows below the Files panel (farDownloads.tsx), which opens for it.

import { parsePlace } from '@oyakata/core'
import type { FarDownloadProblem } from '../../shared/api'
import { t } from './i18n'
import { createListeners } from './listeners'

const { subscribe, tell } = createListeners()
/** Told when one has started. */
export const onDownloadStarted = subscribe

/** Why one did not start or stopped, in words; null when there is nothing to say. */
export function whyNotDownloaded(why: FarDownloadProblem | undefined, machine: string): string | null {
  switch (why) {
    case 'apart': return t('The connection to {machine} was lost. Download the file again once it is back.', { machine })
    case 'outside': return t('This file is outside the session’s folder.')
    case 'unreadable': return t('This file cannot be read.')
    case 'changed': return t('The file changed while it was being downloaded. Download it again.')
    case 'session': return t('The session this file belongs to is no longer there.')
    case 'busy': return t('Three files are already being downloaded from {machine}. Wait until one of them is done.', { machine })
    case 'space': return t('There is not enough space for this file where you chose to save it.')
    case 'taken': return t('Another file got that name meanwhile, and was left as it is. Download the file again under another name.')
    case 'write': return t('The file could not be saved there.')
    default: return null
  }
}

/** Asks where the file at `place`, on another machine, goes, and saves it there. */
export async function downloadFar(place: string): Promise<void> {
  const machine = parsePlace(place)?.machine?.name ?? ''
  const before = new Set((await window.oyakata.farDownloads().catch(() => [])).map((row) => row.id))
  const why = await window.oyakata.downloadFar(place).catch((): FarDownloadProblem => 'unreadable')
  if (why) return alert(why === 'apart' ? t('Not connected to {machine}. Open or restart a session there to connect.', { machine }) : whyNotDownloaded(why, machine))
  // How it goes on shows there.
  if ((await window.oyakata.farDownloads().catch(() => [])).some((row) => !before.has(row.id))) tell()
}
