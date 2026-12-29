import { createHash } from 'node:crypto'
import { realpath, stat } from 'node:fs/promises'
import { connect, createServer, type AddressInfo } from 'node:net'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import { seenText } from '@oyakata/core'
import { realChosenPlace, realInside, realPlace } from './drivePath.ts'
import { readBoundedFile } from './readBoundedFile.ts'
import type { PreviewProblem, PreviewProblemWhy, ProjectPreview, StartedPreview } from '../shared/api'

const LAUNCH_FILE = '.claude/launch.json'
const MAX_LAUNCH_BYTES = 64 * 1024

interface PreviewLaunch extends Omit<StartedPreview, 'command' | 'folder'> {
  /** Opened in place of the server's port on localhost. */
  url?: string
  args: string[]
  directory: string
  env: Record<string, string>
  port: number
  autoPort: boolean | undefined
}

const record = (value: unknown): Record<string, unknown> | undefined =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined

const text = (value: unknown): value is string => typeof value === 'string' && !/[\x00-\x1f\x7f]/.test(value)

function within(root: string, path: string): boolean {
  const fromRoot = relative(root, path)
  return !isAbsolute(fromRoot) && fromRoot !== '..' && !fromRoot.startsWith('..' + sep)
}

/** Why one configuration cannot be used; the others still are. */
class NotUsable extends Error {
  readonly why: PreviewProblemWhy
  readonly values?: Record<string, string>
  constructor(why: PreviewProblemWhy, values?: Record<string, string>) {
    super(why)
    this.why = why
    this.values = values
  }
}

const isHere = (url: URL): boolean => /^(localhost|.+\.localhost|127\.0\.0\.1|\[::1\])$/.test(url.hostname)

/**
 * The address a configuration gives. One on this computer is a server's own address alone, as a
 * path or query in a project's file could ask something of a server the person runs.
 */
function parseAddress(value: unknown): URL {
  const url = text(value) && value.length <= 2048 && URL.canParse(value) ? new URL(value) : null
  if (!url || !/^https?:$/.test(url.protocol) || url.username || url.password) throw new NotUsable('Its url must be an http or https address without a user name or password.')
  if (isHere(url) && (url.pathname !== '/' || url.search || url.hash)) throw new NotUsable('Its url must be {url} only, without a path or query.', { url: url.origin })
  return url
}

const portOf = (url: URL): number => Number(url.port || (url.protocol === 'https:' ? 443 : 80))

/** Where a started preview is opened: its own address when it has one, at the port it was given. */
export function previewAddress({ url }: Pick<PreviewLaunch, 'url'>, port: number): string {
  if (!url) return `http://localhost:${port}`
  const address = new URL(url)
  if (!isHere(address)) return url
  address.port = String(port)
  return address.origin
}

type Configuration = PreviewLaunch | { id: string; name: string; url: string }

const isStarted = (entry: Configuration): entry is PreviewLaunch => 'executable' in entry

async function parseLaunchFile(source: string): Promise<{ entries: Configuration[]; problems: PreviewProblem[] }> {
  // Loaded here: few folders have such a file, and it takes several ms of the app's start.
  const { default: JSON5 } = await import('json5')
  const file = record(JSON5.parse(source))
  if (!Array.isArray(file?.configurations) || file.configurations.length > 50) throw new Error('Invalid preview configurations.')
  const revision = createHash('sha256').update(source).digest('hex')
  const entries: Configuration[] = []
  const problems: PreviewProblem[] = []
  file.configurations.forEach((value: unknown, index: number) => {
    const config = record(value)
    const name = config && text(config.name) && config.name.length <= 120 ? config.name.trim() : ''
    try {
      if (!config || !name) throw new NotUsable('It needs a name of up to 120 characters.')
      entries.push(parseConfiguration(config, name, revision + ':' + index))
    } catch (error) {
      if (!(error instanceof NotUsable)) throw error
      problems.push({ ...(name ? { name: seenText(name) } : {}), place: index + 1, why: error.why, ...(error.values ? { values: error.values } : {}) })
    }
  })
  return { entries, problems }
}

function parseConfiguration(config: Record<string, unknown>, name: string, id: string): Configuration {
  const url = config.url === undefined ? undefined : parseAddress(config.url)
  if (config.program === undefined && config.runtimeExecutable === undefined) {
    if (!url) throw new NotUsable('It needs a command (runtimeExecutable or program) or a url.')
    if (!isHere(url)) throw new NotUsable('Without a command, its url must be on this computer.')
    return { id, name, url: url.origin }
  }
  const script = config.program
  const executable = script === undefined ? config.runtimeExecutable : 'node'
  const args: unknown = (script === undefined ? config.runtimeArgs : config.args) ?? []
  const unread = (field: string) => new NotUsable('Its {field} could not be read.', { field })
  if (!text(executable) || !executable.trim()) throw unread('runtimeExecutable')
  if (script !== undefined && (!text(script) || !script.trim() || script.startsWith('-'))) throw unread('program')
  if (!Array.isArray(args) || !args.every(text)) throw unread(script === undefined ? 'runtimeArgs' : 'args')
  const port = config.port ?? 3000
  if (typeof port !== 'number' || !Number.isInteger(port) || port < 1 || port > 65535) throw new NotUsable('Its port must be a number from 1 to 65535.')
  if (url && isHere(url) && portOf(url) !== port) throw new NotUsable('Its url must have the same port as its port setting, {port}.', { port: String(port) })
  const directory = config.cwd ?? '.'
  if (!text(directory)) throw unread('cwd')
  if (config.autoPort !== undefined && typeof config.autoPort !== 'boolean') throw unread('autoPort')
  const env = config.env === undefined ? {} : record(config.env)
  if (!env || !Object.entries(env).every(([key, value]) =>
    /^[A-Za-z_][A-Za-z0-9_]*$/.test(key) && typeof value === 'string' && !value.includes('\0'))) {
    throw unread('env')
  }
  return {
    id,
    name,
    executable,
    ...(url ? { url: isHere(url) ? url.origin : url.href } : {}),
    args: script === undefined ? args : [script as string, ...args],
    directory,
    env: Object.fromEntries(Object.entries(env).filter(([key]) => !/^(PORT$|OYAKATA_)/i.test(key))) as Record<string, string>,
    port,
    autoPort: config.autoPort,
  }
}

async function readLaunches(root: string): Promise<ReturnType<typeof parseLaunchFile>> {
  const base = await realpath(root)
  const path = await realInside(base, join(base, LAUNCH_FILE)).then(([, real]) => real).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return null
    throw error
  })
  if (!path) return { entries: [], problems: [] }
  if (!within(base, path) || !(await stat(path)).isFile()) throw new Error('The preview configuration must be a file inside the project.')
  const bytes = await readBoundedFile(path, MAX_LAUNCH_BYTES)
  if (!bytes) throw new Error('The preview configuration is too large or changed while being read.')
  return parseLaunchFile(bytes.toString('utf8'))
}

const word = (value: string): string => /^[\w@%+=:,./\\~-]+$/.test(value) ? value : `"${seenText(value.replace(/"/g, '\\"'))}"`

export async function projectPreviews(root: string): Promise<{ entries: ProjectPreview[]; problems: PreviewProblem[] }> {
  const { entries, problems } = await readLaunches(root)
  return { problems, entries: entries.map((entry) => {
    if (!isStarted(entry)) return entry
    const { id, name, executable, args, env, directory } = entry
    return {
      id, name, executable,
      command: [...Object.entries(env).map(([key, value]) => `${key}=${word(value)}`), word(executable), ...args.map(word)].join(' '),
      ...(/^(\.|\$\{workspaceFolder\})[\\/]?$/.test(directory) ? {} : { folder: seenText(directory) }),
    }
  }) }
}

export async function projectPreviewLaunch(root: string, id: string) {
  const launch = (await readLaunches(root)).entries.find((entry) => entry.id === id)
  if (!launch || !isStarted(launch)) throw new Error('The preview configuration changed. Open Quick commands and choose it again.')
  const base = await realChosenPlace(root)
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

/** A port the system has free on loopback. */
function portFromSystem(): Promise<number> {
  return new Promise((done, fail) => {
    const probe = createServer()
    probe.once('error', fail)
    probe.listen({ port: 0, host: '127.0.0.1', exclusive: true }, () => {
      const { port } = probe.address() as AddressInfo
      probe.close(() => done(port))
    })
  })
}

/** Keeps this port for a server about to start, until released; null when it is not free. */
export async function takePort(port: number): Promise<{ port: number; release: () => void } | null> {
  if (reservedPorts.has(port)) return null
  let held = true
  const release = () => {
    if (!held) return
    held = false
    reservedPorts.delete(port)
  }
  reservedPorts.add(port)
  try {
    if (await isFree(port)) return { port, release }
  } catch (error) {
    release()
    throw error
  }
  release()
  return null
}

const NEAR_PORTS = 100

/**
 * The preferred port, or with `autoPort` the next free one. Windows can keep hundreds of ports in a
 * row for itself (`netsh int ipv4 show excludedportrange tcp`), so when none nearby is free the
 * system is asked for one.
 */
export async function reservePreviewPort(preferred: number, autoPort: boolean): Promise<{ port: number; release: () => void }> {
  let port = preferred
  for (let attempt = 0; attempt < (autoPort ? NEAR_PORTS + 10 : 1); attempt++, port = port === 65535 ? 1024 : port + 1) {
    const taken = await takePort(attempt < NEAR_PORTS ? port : await portFromSystem())
    if (taken) return taken
  }
  throw new Error(autoPort ? 'No free port was found for the preview.' : 'The configured preview port is unavailable.')
}
