import { seenText } from '@oyakata/core'

/** The folder a trust question is about: its whole place, a character that would not be seen spelled out. */
export function FolderTrustPath({ folder }: { folder: string }) {
  return <code className="folder-trust-path">{seenText(folder)}</code>
}
