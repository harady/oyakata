// The web addresses a program on another machine tells of itself (`http://localhost:3000`): opened
// here, they would be this computer's own. A session's link to one is opened through a port of this
// computer that leads there (see main/farPorts.ts in the app).

import { parsePlace } from './place.ts'

/** On all addresses, as some servers say where they listen: no address to open, though browsers take it for this computer. */
const EVERY_ADDRESS = new Set(['0.0.0.0', '[::]'])

const isLoopback = (host: string): boolean => host === 'localhost' || host.endsWith('.localhost') || /^127(?:\.\d+){3}$/.test(host) || host === '[::1]'

function webAddress(address: string): URL | null {
  const url = URL.canParse(address) ? new URL(address) : null
  return url && /^https?:$/.test(url.protocol) && (isLoopback(url.hostname) || EVERY_ADDRESS.has(url.hostname)) ? url : null
}

/**
 * The machine reached over SSH, and its port, that an address in a session there leads to; null for
 * any other address or session. (A distribution of WSL is on this computer: Windows leads there itself.)
 */
export function farPortOf(address: string, cwd: string): { machine: string; port: number } | null {
  const machine = parsePlace(cwd)?.machine
  const url = machine?.kind === 'ssh' ? webAddress(address) : null
  return url ? { machine: machine!.name, port: Number(url.port) || (url.protocol === 'https:' ? 443 : 80) } : null
}

/** Below it, a port is not a program's of the person's own. */
const FIRST_FREE_PORT = 1024

/**
 * The machine reached over SSH, and its port, that a page to sign in at sends the browser back to
 * (`redirect_uri=http://localhost:1455/…`, as a command there that waits for it names it); null for
 * any other page or session. (As above, WSL is on this computer.)
 */
export function returnPortOf(address: string, cwd: string): { machine: string; port: number } | null {
  if (!URL.canParse(address)) return null
  const url = new URL(address)
  if (!/^https?:$/.test(url.protocol) || webAddress(address)) return null
  const back = url.searchParams.getAll('redirect_uri')
  const far = back.length === 1 && /^http:/i.test(back[0]!) ? farPortOf(back[0]!, cwd) : null
  return far && far.port >= FIRST_FREE_PORT ? far : null
}

/** The same address by the port of this computer that leads there. Its name stays: a page and its cookies go by it. */
export function addressHere(address: string, port: number): string {
  const url = webAddress(address)
  if (!url) return address
  // Only 127.0.0.1 is listened at here.
  if (!/^(?:localhost|.*\.localhost)$/.test(url.hostname)) url.hostname = url.hostname.startsWith('127.') ? '127.0.0.1' : 'localhost'
  url.port = String(port)
  return url.toString()
}
