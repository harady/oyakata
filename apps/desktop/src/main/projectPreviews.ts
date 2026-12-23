import { createHash } from 'node:crypto'
import { realpath, stat } from 'node:fs/promises'
import { connect, createServer } from 'node:net'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import JSON5 from 'json5'
import { realPlace } from './drivePath.ts'
import { readBoundedFile } from './readBoundedFile.ts'
import type { ProjectPreview } from '../shared/api'

const LAUNCH_FILE = '.claude/launch.json'
const MAX_LAUNCH_BYTES = 64 * 1024

interface PreviewLaunch extends Omit<ProjectPreview, 'command' | 'folder'> {
  args: string[]
  directory: string
  env: Record<string, string>
  port: number
  autoPort: boolean
}

const record = (value: unknown): Record<string, unknown> | undefined =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined

const text = (value: unknown): value is string => typeof value === 'string' && !/[\x00-\x1f\x7f]/.test(value)

function within(root: string, path: string): boolean {
  const fromRoot = relative(root, path)
  return !isAbsolute(fromRoot) && fromRoot !== '..' && !fromRoot.startsWith('..' + sep)
}

function parseLaunchFile(source: string): PreviewLaunch[] {
  const file = record(JSON5.parse(source))
  if (!Array.isArray(file?.configurations) || file.configurations.length > 50) throw new Error('Invalid preview configurations.')
  const revision = createHash('sha256').update(source).digest('hex')
  return file.configurations.map((value, index) => {
    const config = record(value)
    if (!config || !text(config.name) || !config.name.trim() || config.name.length > 120) throw new Error('Invalid preview name.')
    const script = config.program
    const executable = script === undefined ? config.runtimeExecutable : 'node'
    const args: unknown = (script === undefined ? config.runtimeArgs : config.args) ?? []
    if (!text(executable) || !executable.trim() ||
        (script !== undefined && (!text(script) || !script.trim() || script.startsWith('-'))) ||
        !Array.isArray(args) || !args.every(text)) throw new Error('Invalid preview command.')
    const port = config.port ?? 3000
    if (typeof port !== 'number' || !Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid preview port.')
    const directory = config.cwd ?? '.'
    if (!text(directory)) throw new Error('Invalid preview folder.')
    if (config.autoPort !== undefined && typeof config.autoPort !== 'boolean') throw new Error('Invalid preview autoPort setting.')
    const env = config.env === undefined ? {} : record(config.env)
    if (!env || !Object.entries(env).every(([key, value]) =>
      /^[A-Za-z_][A-Za-z0-9_]*$/.test(key) && typeof value === 'string' && !value.includes('\0'))) {
      throw new Error('Invalid preview environment.')
    }
    return {
      id: revision + ':' + index,
      name: config.name.trim(),
      executable,
      args: script === undefined ? args : [script as string, ...args],
      directory,
      env: Object.fromEntries(Object.entries(env).filter(([key]) => !/^(PORT$|OYAKATA_)/i.test(key))) as Record<string, string>,
      port,
      autoPort: config.autoPort !== false,
    }
  })
}

async function readLaunches(root: string): Promise<PreviewLaunch[]> {
  const base = await realpath(root)
  const path = await realpath(join(base, LAUNCH_FILE)).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return null
    throw error
  })
  if (!path) return []
  if (!within(base, path) || !(await stat(path)).isFile()) throw new Error('The preview configuration must be a file inside the project.')
  const bytes = await readBoundedFile(path, MAX_LAUNCH_BYTES)
  if (!bytes) throw new Error('The preview configuration is too large or changed while being read.')
  return parseLaunchFile(bytes.toString('utf8'))
}

/** What a reader would not see, or would take for something else: controls, marks that turn the text around, blanks other than a space, and spaces in a row. */
const UNSEEN = /(?! )[\p{C}\p{Z}\p{Default_Ignorable_Code_Point}\u2800]| {3,}/gu
const seen = (value: string): string => value.replace(UNSEEN, (found) => [...found].map((c) => `\\u{${c.codePointAt(0)!.toString(16)}}`).join(''))
const word = (value: string): string => /^[\w@%+=:,./\\~-]+$/.test(value) ? value : `"${seen(value.replace(/"/g, '\\"'))}"`

export async function projectPreviews(root: string): Promise<ProjectPreview[]> {
  return (await readLaunches(root)).map(({ id, name, executable, args, env, directory }) => ({
    id, name, executable,
    command: [...Object.entries(env).map(([key, value]) => `${key}=${word(value)}`), word(executable), ...args.map(word)].join(' '),
    ...(/^(\.|\$\{workspaceFolder\})[\\/]?$/.test(directory) ? {} : { folder: seen(directory) }),
  }))
}

export async function projectPreviewLaunch(root: string, id: string) {
  const launch = (await readLaunches(root)).find((entry) => entry.id === id)
  if (!launch) throw new Error('The preview configuration changed. Open Quick commands and choose it again.')
  const base = await realPlace(root)
  const directory = resolve(base, launch.directory.replace(/^\$\{workspaceFolder\}(?=$|[\\/])/, () => base))
  if (!within(base, directory)) throw new Error('The preview folder must be inside the project.')
  const cwd = await realPlace(directory)
  if (!within(base, cwd) || !(await stat(cwd)).isDirectory()) throw new Error('The preview folder must be inside the project.')
  return { ...launch, cwd }
}

const reservedPorts = new Set<number>()

export function canBind(port: number, host: '127.0.0.1' | '::1'): Promise<boolean> {
  return new Promise((done, fail) => {
    const ipv6 = host.includes(':')
    const probe = createServer()
    probe.once('error', (error: NodeJS.ErrnoException) => {
      if (ipv6 && (error.code === 'EAFNOSUPPORT' || error.code === 'EADDRNOTAVAIL' || error.code === 'EPROTONOSUPPORT')) done(true)
      else if (error.code === 'EADDRINUSE' || error.code === 'EACCES') done(false)
      else fail(error)
    })
    probe.listen({ port, host, ipv6Only: ipv6, exclusive: true }, () => probe.close(() => done(true)))
  })
}

/**
 * Whether a server here answers at this port. On Windows one on all addresses (`0.0.0.0`, `::`)
 * does not keep another from taking the same port of one address, which then gets what was meant for it.
 */
function answers(port: number, host: '127.0.0.1' | '::1'): Promise<boolean> {
  return new Promise((done) => {
    const probe = connect({ port, host })
    const end = (answered: boolean): void => {
      probe.destroy()
      done(answered)
    }
    probe.setTimeout(1_000, () => end(false))
    probe.once('connect', () => end(true))
    probe.once('error', () => end(false))
  })
}

async function isFree(port: number): Promise<boolean> {
  if (!(await canBind(port, '127.0.0.1')) || !(await canBind(port, '::1'))) return false
  return !(await Promise.all([answers(port, '127.0.0.1'), answers(port, '::1')])).includes(true)
}

export async function reservePreviewPort(preferred: number, autoPort: boolean): Promise<{ port: number; release: () => void }> {
  let port = preferred
  for (let attempt = 0; attempt < (autoPort ? 100 : 1); attempt++, port = port === 65535 ? 1024 : port + 1) {
    if (reservedPorts.has(port)) continue
    const candidate = port
    let held = true
    const release = () => {
      if (!held) return
      held = false
      reservedPorts.delete(candidate)
    }
    reservedPorts.add(candidate)
    try {
      if (await isFree(candidate)) return { port: candidate, release }
    } catch (error) {
      release()
      throw error
    }
    release()
  }
  throw new Error(autoPort ? 'No free port was found near the requested preview port.' : 'The configured preview port is unavailable.')
}
