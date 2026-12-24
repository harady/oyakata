import { join, win32 } from 'node:path'
import { seenText } from '@oyakata/core'
import { reservePreviewPort, takePort, type projectPreviewLaunch } from './projectPreviews.ts'
import { readBoundedFile } from './readBoundedFile.ts'

type Launch = Pick<Awaited<ReturnType<typeof projectPreviewLaunch>>, 'args' | 'autoPort' | 'cwd' | 'executable' | 'port'>

// Shown translated: their forms are in the renderer's ownWords.ts.
export const FIXED_PORT = (port: number): string => `Port ${port} is not free, and .claude/launch.json allows no other ("autoPort" is false). Close the program that uses the port, or change "port" there.`
export const PORT_IN_SCRIPT = (port: number, script: string): string => `Port ${port} is not free, and the script "${script}" in package.json has it written in, so the server was not started. Close the program that uses the port, or change the port in both the script and .claude/launch.json.`
export const PORT_UNKNOWN = (port: number): string => `Port ${port} is not free, and Oyakata could not tell whether the server can use another, so it was not started. Close the program that uses the port. Or, if the server reads its port from PORT, set "autoPort" to true in .claude/launch.json.`

const MAX_PACKAGE_BYTES = 1024 * 1024

/** The arguments with the port given by `--port` or `-p` changed; null when they do not give it. */
export function withPort(args: string[], from: number, to: number): string[] | null {
  let found = false
  const changed = args.map((arg, index) => {
    const joined = /^(--port=|-p=)(\d+)$/.exec(arg)
    if (joined ? Number(joined[2]) !== from : arg !== String(from) || !/^(--port|-p)$/.test(args[index - 1] ?? '')) return arg
    found = true
    return (joined?.[1] ?? '') + to
  })
  return found ? changed : null
}

/**
 * The package.json script a package manager is asked to run: its name, null when which one cannot
 * be told, or undefined when it is not asked to run one (`npm exec`, `bun server.ts`).
 */
function scriptAsked(executable: string, [first, second]: string[]): { name: string | null; sure: boolean } | undefined {
  const manager = /^(npm|yarn|pnpm|bun)(\.(cmd|exe|ps1))?$/i.exec(win32.basename(executable))?.[1]?.toLowerCase()
  if (!manager) return undefined
  if (first === 'run' || first === 'run-script') return { name: second && !second.startsWith('-') ? second : null, sure: true }
  // A flag first may name another folder or package (`pnpm --filter web dev`).
  if (!first || first.startsWith('-') || /^workspaces?$/.test(first)) return { name: null, sure: true }
  if (manager === 'npm') return /^(start|test|stop|restart)$/.test(first) ? { name: first, sure: true } : undefined
  return /[./\\]/.test(first) ? undefined : { name: first, sure: false }
}

/** Why the server cannot be moved to another port, when its script has this one written in it or could not be read. */
async function heldByScript({ executable, args, cwd, port }: Launch): Promise<string | null> {
  const asked = scriptAsked(executable, args)
  if (!asked) return null
  let script: unknown
  if (asked.name !== null) {
    try {
      const { scripts } = JSON.parse((await readBoundedFile(join(cwd, 'package.json'), MAX_PACKAGE_BYTES))!.toString('utf8'))
      script = Object.hasOwn(scripts ?? {}, asked.name) ? scripts[asked.name] : undefined
      if (script === undefined && !asked.sure) return null
    } catch {
      // No package.json, or one that cannot be read: not known.
    }
  }
  if (typeof script !== 'string') return PORT_UNKNOWN(port)
  return new RegExp(`(?<!\\d)${port}(?!\\d)`).test(script) ? PORT_IN_SCRIPT(port, seenText(asked.name!)) : null
}

/**
 * The port a preview is started at, and its arguments for it. When its own is not free it gets
 * another, unless its configuration forbids that or its script would go on using its own: the
 * page opened would then not be the server's.
 */
export async function previewStart(launch: Launch): Promise<{ port: number; args: string[]; release: () => void }> {
  const { port, args, autoPort } = launch
  const own = await takePort(port)
  if (own) return { ...own, args }
  if (autoPort === false) throw new Error(FIXED_PORT(port))
  const held = autoPort === undefined && !withPort(args, port, port) ? await heldByScript(launch) : null
  if (held) throw new Error(held)
  const other = await reservePreviewPort(port, true)
  return { ...other, args: withPort(args, port, other.port) ?? args }
}
