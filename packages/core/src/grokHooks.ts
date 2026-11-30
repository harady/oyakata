// The Grok Build status hooks earlier versions of the app placed in Grok's own settings
// (`<GROK_HOME>/hooks`): a hook file, a relay script it ran, and an endpoint file for each running
// copy of the app. The app no longer places anything there (Grok's status is read from its record
// of the conversation: see grokEvents.ts); these names say which files were its own, to take them
// away again and nothing else.

/** The hook file. */
export const GROK_HOOK_FILE = 'oyakata-status.json'
/** The relay script, by platform. */
export const GROK_RELAY_FILES = ['oyakata-status-relay.cmd', 'oyakata-status-relay.sh'] as const
/** The endpoint files start with this (`oyakata-endpoint-<tag>.txt`). */
const GROK_ENDPOINT_PREFIX = 'oyakata-endpoint'

/** Whether a file in Grok's hooks folder is one the app placed there. */
export function isOwnGrokHookFile(name: string): boolean {
  return name === GROK_HOOK_FILE || (GROK_RELAY_FILES as readonly string[]).includes(name) || (name.startsWith(GROK_ENDPOINT_PREFIX) && name.endsWith('.txt'))
}
