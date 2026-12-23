// Files whose name says they may hold passwords or keys. One outside the session's folder is not shown
// in the app, even when asked for: it opens in another app, as it always could.

import { phonePathHidden } from './mobileFiles.ts'

/** Names of sign-ins kept in the home folder by the tools and agents there (see also `phoneNameHidden`). */
const SIGN_INS = new Set(['.credentials.json', 'auth.json', 'oauth_creds.json', 'tokens.json', '.pgpass', '_netrc', '.my.cnf', '.htpasswd', '.yarnrc.yml', '.vault-token'])
/** Files of a common name that hold a sign-in in one folder only. */
const IN_FOLDER = new Set(['gh/hosts.yml', '.docker/config.json', '.cargo/credentials.toml', '.gem/credentials'])

/** Whether a file at `path` may hold passwords or keys, by the names on its way. */
export function mayHoldSecrets(path: string): boolean {
  if (phonePathHidden(path)) return true
  const parts = path.toLowerCase().split(/[\\/]/).filter(Boolean)
  return SIGN_INS.has(parts.at(-1) ?? '') || IN_FOLDER.has(parts.slice(-2).join('/')) || parts.includes('.password-store')
}
