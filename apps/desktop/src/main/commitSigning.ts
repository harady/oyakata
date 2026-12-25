// A repository whose commits have to be signed: what Git said when it could not sign one, and whether
// a window may be asking for the key's passphrase while a commit waits.
//
// Git speaks the person's language, and so does gpg, so their own words are not looked for alone.
// gpg's status lines ([GNUPG:] ...) and ssh-keygen's messages are the same in every language.

import { gitIn, type Repo } from './changes'

/** How the commits of a repository are signed: null when they are not. */
export type Signing = 'openpgp' | 'ssh' | 'x509' | null

export async function signingOf(repo: Repo): Promise<Signing> {
  const [sign, format] = await Promise.all([
    gitIn(repo, ['config', '--type=bool', '--get', 'commit.gpgSign'], 10_000),
    gitIn(repo, ['config', '--get', 'gpg.format'], 10_000),
  ])
  if (!sign.ok || sign.out.trim() !== 'true') return null
  const kind = format.ok ? format.out.trim().toLowerCase() : ''
  return kind === 'ssh' || kind === 'x509' ? kind : 'openpgp'
}

export const KEY_LOCKED = "The commit has to be signed, and the key's passphrase cannot be typed here. Unlock the key on the computer the repository is on (ssh-add for an SSH key; for GPG, sign once in a terminal), then commit again."
export const KEY_NOT_FOUND = 'The commit has to be signed, and the key Git is set to sign with (user.signingkey) was not found on the computer the repository is on.'
export const NOT_SIGNED = 'The commit has to be signed, and Git could not sign it.'

/**
 * Said by Git, gpg or ssh-keygen only when signing failed. Not Git's "failed to write commit object" alone:
 * a full disk says it too.
 */
const SIGNING = /gpg failed to sign|^\[GNUPG:\]|Load key |Couldn't load public key|ssh-keygen|ssh_askpass/m
/** The key needs its passphrase, which could not be asked for. */
const LOCKED = /incorrect passphrase supplied to decrypt private key|ssh_askpass|^\[GNUPG:\] (?:PINENTRY_LAUNCHED|BAD_PASSPHRASE|MISSING_PASSPHRASE|NEED_PASSPHRASE)/m
/** No key of that name. INV_SGNR: gpg has no secret key for the signer asked for. */
const MISSING = /Couldn't load public key|^\[GNUPG:\] INV_SGNR|No secret key/m

/**
 * The line that says why: gpg's last one (its sum, in any language), else ssh-keygen's of the key,
 * else Git's first error.
 */
function reasonLine(lines: readonly string[]): string | undefined {
  const said = lines.filter((line) => !line.startsWith('[GNUPG:]'))
  const sshKey = /Load key |Couldn't load public key/
  const sshLoad = said.find((line) => sshKey.test(line))
  return said.findLast((line) => line.startsWith('gpg: '))
    ?? (sshLoad && sshLoad.slice(sshLoad.search(sshKey)))
    ?? said.find((line) => /^(?:error|fatal): /.test(line))
}

/**
 * The words for a commit Git could not sign, with Git's line that says why; null when the failure was
 * not one of signing. `signing`: as signingOf found it before the commit.
 */
export function signingRefusal(output: string, signing: Signing): { error: string; said?: string } | null {
  if (!signing || !SIGNING.test(output)) return null
  const lines = output.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
  const said = reasonLine(lines)
  const error = LOCKED.test(output) ? KEY_LOCKED : MISSING.test(output) ? KEY_NOT_FOUND : NOT_SIGNED
  return { error, ...(said ? { said: said.slice(0, 300) } : {}) }
}
