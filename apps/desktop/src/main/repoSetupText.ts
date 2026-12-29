import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

export const REPO_SETUP_FILE = 'oyakata.yaml'
const FILE_MAX = 64 * 1024

const COMMAND_MAX = 4000

// Control characters other than tab and newline, direction-changing and zero-width characters, and line/paragraph separators.
// They make what the person is shown differ from what runs, so a command that has any is not accepted.
const HIDDEN_CHARS = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F\u00AD\u200B-\u200F\u2028-\u202E\u2060-\u2069\uFEFF]/

/** The text of a repository's oyakata.yaml; null when it has none. */
export const readRepoFile = (root: string): Promise<string | null> => readFile(join(root, REPO_SETUP_FILE), 'utf8').then((text) => text.slice(0, FILE_MAX), () => null)

/** The commands an oyakata.yaml can have: for a new worktree, and before one is deleted. */
export type RepoScript = 'setup' | 'archive'

/** A command in the text of an oyakata.yaml (`scripts.setup`, `scripts.archive`), or undefined when it has none or is not valid. */
export async function repoSetupCommand(text: string, script: RepoScript = 'setup'): Promise<string | undefined> {
  // Loaded here: few repositories have such a file, and the app is to start without it.
  const { JSON_SCHEMA, load } = await import('js-yaml')
  let doc: unknown
  try {
    doc = load(text, { schema: JSON_SCHEMA })
  } catch {
    return undefined
  }
  const scripts = doc && typeof doc === 'object' ? (doc as Record<string, unknown>).scripts : undefined
  const found = scripts && typeof scripts === 'object' ? (scripts as Record<string, unknown>)[script] : undefined
  if (typeof found !== 'string') return undefined
  const command = found.replace(/\r\n?/g, '\n').trim()
  if (HIDDEN_CHARS.test(command)) return undefined
  return command && command.length <= COMMAND_MAX ? command : undefined
}
