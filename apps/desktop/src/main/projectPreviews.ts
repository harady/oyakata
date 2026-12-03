import { createHash } from 'node:crypto'
import { open, realpath, stat } from 'node:fs/promises'
import { createServer } from 'node:net'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import JSON5 from 'json5'
import type { ProjectPreview } from '../shared/api'

const LAUNCH_FILE = '.claude/launch.json'
const MAX_LAUNCH_BYTES = 64 * 1024

interface PreviewLaunch extends ProjectPreview {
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
  const file = await open(path, 'r')
  try {
    const bytes = Buffer.alloc(MAX_LAUNCH_BYTES + 1)
    let length = 0
    while (length < bytes.length) {
      const { bytesRead } = await file.read(bytes, length, bytes.length - length, length)
      if (!bytesRead) break
      length += bytesRead
    }
    if (length > MAX_LAUNCH_BYTES) throw new Error('The preview configuration is too large.')
    return parseLaunchFile(bytes.toString('utf8', 0, length))
  } finally {
    await file.close()
  }
}

export async function projectPreviews(root: string): Promise<ProjectPreview[]> {
  return (await readLaunches(root)).map(({ id, name, executable }) => ({ id, name, executable }))
}

export async function projectPreviewLaunch(root: string, id: string) {
  const launch = (await readLaunches(root)).find((entry) => entry.id === id)
  if (!launch) throw new Error('The preview configuration changed. Open Quick commands and choose it again.')
  const base = await realpath(root)
  const directory = resolve(base, launch.directory.replace(/^\$\{workspaceFolder\}(?=$|[\\/])/, () => base))
  if (!within(base, directory)) throw new Error('The preview folder must be inside the project.')
  const cwd = await realpath(directory)
  if (!within(base, cwd) || !(await stat(cwd)).isDirectory()) throw new Error('The preview folder must be inside the project.')
  return { ...launch, cwd }
}

const reservedPorts = new Set<number>()

// Check the actual loopback addresses as well as wildcards. Some systems allow a wildcard
// listener to share a port with a socket already bound to a specific address.
function canBind(port: number, host: string): Promise<boolean> {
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
      if (await canBind(candidate, '127.0.0.1') && await canBind(candidate, '::1') &&
          await canBind(candidate, '0.0.0.0') && await canBind(candidate, '::')) return { port: candidate, release }
    } catch (error) {
      release()
      throw error
    }
    release()
  }
  throw new Error(autoPort ? 'No free port was found near the requested preview port.' : 'The configured preview port is unavailable.')
}
