// The command or address a server is started or reached with, as it is shown in a list: without what it
// holds of secrets, such as a key given as an argument or the sign-in in an address.

import { withoutApiKeys } from './apiKeysInText.ts'

/** An address without its sign-in and its query, which can hold a key. */
export function plainAddress(address: string): string {
  if (!address) return ''
  try {
    const url = new URL(address)
    if (!url.username && !url.password && !url.search && !url.hash) return address
    return `${url.protocol}//${url.host}${url.pathname}${url.search ? '?…' : ''}`
  } catch {
    return address.replace(/^([a-z][a-z0-9+.-]*:\/\/)[^/?#]*@/i, '$1').replace(/[?#].*$/s, '?…')
  }
}

const ADDRESS = /[a-z][a-z0-9+.-]*:\/\/[^\s"']+/gi

/** What a secret is called: `--api-key`, `GITHUB_TOKEN`, `Authorization`. */
const SECRET = String.raw`[\w-]*(?:token|secret|password|passwd|passphrase|(?<![a-z])pass|key|auth|authorization|credentials?|cookie)`
const SECRET_FLAG = new RegExp(`^--?(?!-?no-)${SECRET}$`, 'i')
/** The same in a line of its own inside one argument, as after `bash -c`. */
const SECRET_FLAG_WITHIN = new RegExp(`((?:^|[\\s"'])--?(?!-?no-)${SECRET}\\s+)(?!--)(?:"[^"]*"|'[^']*'|[^\\s"']+)`, 'gi')
/** Its value in the same argument, after `=` or, as a header's, after a colon. */
const SECRET_VALUE = new RegExp(`((?:^|[\\s"'=])${SECRET}["']?(?:=|:(?!//)\\s*)).+$`, 'is')

/** A command line without the values of what is named as a secret, and with each address in it made plain. */
export function plainCommand(command: string, args: readonly string[]): string {
  const shown = args.map((arg, i) => {
    // `--api-key value`: the value is an argument of its own.
    if (SECRET_FLAG.test(args[i - 1] ?? '') && !arg.startsWith('--')) return '…'
    const named = arg.replace(SECRET_FLAG_WITHIN, '$1…').replace(SECRET_VALUE, '$1…')
    return withoutApiKeys(named) === named ? named : '…'
  })
  return [command, ...shown].join(' ').replace(ADDRESS, plainAddress)
}

/** A value named as a secret in a line where the arguments run on: up to the next space, or a header's, which may hold spaces, up to the next flag. */
const SECRET_VALUE_WITHIN = new RegExp(`((?:^|[\\s"'=])${SECRET}["']?)(?:(=)(?:"[^"]*"|'[^']*'|[^\\s"']+)|(:(?!//)\\s*)(?:"[^"]*"|'[^']*'|\\S.*?(?=\\s-|$)))`, 'gi')

/** The same for a command line whose arguments are already joined with spaces. */
export function plainCommandLine(line: string): string {
  const named = line.replace(ADDRESS, plainAddress).replace(SECRET_FLAG_WITHIN, '$1…').replace(SECRET_VALUE_WITHIN, '$1$2$3…')
  return named.split(' ').map((word) => (withoutApiKeys(word) === word ? word : '…')).join(' ')
}
