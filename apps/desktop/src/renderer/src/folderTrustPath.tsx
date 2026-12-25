import { seenText, vendorById, type VendorId } from '@oyakata/core'
import { t } from './i18n'

/** Whether the person trusts a folder, asked before an agent starts in it. */
export function FolderTrustQuestion(props: { folder: string; words: string; disabled?: boolean; onTrust: () => void }) {
  return (
    <div className="composer-note folder-trust" role="alertdialog" aria-label={t('Trust this folder?')}>
      <strong>{t('Do you trust the files in this folder?')}</strong>
      <FolderTrustPath folder={props.folder} />
      <span>{props.words}</span>
      <button type="button" className="primary" disabled={props.disabled} onClick={props.onTrust}>{t('Trust this folder')}</button>
    </div>
  )
}

/** What trusting it lets `vendor` do. Junie reads nothing of the folder's own until it is trusted, its instructions among them. */
export const trustWords = (vendor: VendorId): string =>
  vendor === 'junie'
    ? t('Agents read the instructions in this folder and can run what is in it. Trust it only if you know where it came from.')
    : vendor === 'codex'
    ? t('Codex can run commands and tools set up in this folder (hooks and MCP servers). Commands its rules (.codex/rules) allow run without asking, outside the sandbox, whatever permission you choose. Trust it only if you know where it came from.')
    : t('{agent} can run commands and tools set up in this folder (hooks and MCP servers). Trust it only if you know where it came from.', { agent: vendorById(vendor).label })

/** The folder a trust question is about: its whole place, a character that would not be seen spelled out. */
export function FolderTrustPath({ folder }: { folder: string }) {
  return <code className="folder-trust-path">{seenText(folder)}</code>
}
