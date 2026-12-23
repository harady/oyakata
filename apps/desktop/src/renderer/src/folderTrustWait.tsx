// Shown on a phone for a session that waits for its folder to be trusted: what it waits for and the
// folder's whole path. Trust stays once given and lets what is in the folder run, so it is answered on
// the computer (chatComposer.tsx has that card), not here.

import { FolderTrustPath } from './folderTrustPath'
import { t } from './i18n'

export function FolderTrustWait({ folder }: { folder: string }) {
  return (
    <div className="folder-trust-wait" role="status">
      <strong>{t('Waiting for you to trust the folder')}</strong>
      <FolderTrustPath folder={folder} />
      <span>{t('Open this session on the computer and answer there.')}</span>
    </div>
  )
}
