import { JSON_SCHEMA, load } from 'js-yaml'

const COMMAND_MAX = 4000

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
  const command = setup.replace(/\0/g, '').replace(/\r\n?/g, '\n').trim()
  return command && command.length <= COMMAND_MAX ? command : undefined
}
