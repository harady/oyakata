// Files whose name says they may hold passwords or keys. One outside the session's folder is not shown
// in the app, even when asked for: it opens in another app, as it always could.

import { phonePathHidden } from './mobileFiles.ts'

/** Names of sign-ins kept in the home folder by the tools and agents there, and of what was typed in a shell (see also `phoneNameHidden`). */
const SIGN_INS = new Set(['.credentials.json', 'auth.json', 'oauth_creds.json', 'tokens.json', '.pgpass', '_netrc', '.my.cnf', '.htpasswd', '.yarnrc.yml', '.vault-token', '.boto', '.s3cfg', 'application_default_credentials.json', 'adc.json', 'credentials.tfrc.json', '.bash_history', '.zsh_history', 'consolehost_history.txt'])
/** What infrastructure and VPN tools write their keys into (a `.tfstate.backup` too). */
const KEPT_IN = /\.(?:tfstate(?:\.backup)?|tfvars(?:\.json)?|ovpn)$/
/** Files of a common name that hold a sign-in in one folder only. */
const IN_FOLDER = new Set(['gh/hosts.yml', '.docker/config.json', '.cargo/credentials.toml', '.gem/credentials', '.m2/settings.xml', '.gradle/gradle.properties', '.config/hub'])
/** Folders that hold nothing else. */
const KEPT_UNDER = ['.password-store', 'keyrings']

/** Whether a file at `path` may hold passwords or keys, by the names on its way. */
export function mayHoldSecrets(path: string): boolean {
  if (phonePathHidden(path)) return true
  const parts = path.toLowerCase().split(/[\\/]/).filter(Boolean)
  const name = parts.at(-1) ?? ''
  return SIGN_INS.has(name) || KEPT_IN.test(name) || IN_FOLDER.has(parts.slice(-2).join('/')) || KEPT_UNDER.some((folder) => parts.includes(folder))
}
