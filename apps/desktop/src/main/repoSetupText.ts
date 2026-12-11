import { JSON_SCHEMA, load } from 'js-yaml'

const COMMAND_MAX = 4000

// Control characters other than tab and newline, direction-changing and zero-width characters, and line/paragraph separators.
// They make what the person is shown differ from what runs, so a command that has any is not accepted.
const HIDDEN_CHARS = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F\u00AD\u200B-\u200F\u2028-\u202E\u2060-\u2069\uFEFF]/

/** The command in the text of an oyakata.yaml (`scripts.setup`), or undefined when it has none or is not valid. */
export function repoSetupCommand(text: string): string | undefined {
  let doc: unknown
  try {
    doc = load(text, { schema: JSON_SCHEMA })
  } catch {
    return undefined
  }
  const scripts = doc && typeof doc === 'object' ? (doc as Record<string, unknown>).scripts : undefined
  const setup = scripts && typeof scripts === 'object' ? (scripts as Record<string, unknown>).setup : undefined
  if (typeof setup !== 'string') return undefined
  const command = setup.replace(/\r\n?/g, '\n').trim()
  if (HIDDEN_CHARS.test(command)) return undefined
  return command && command.length <= COMMAND_MAX ? command : undefined
}
