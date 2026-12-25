// How the app's own Node connections go out: the phone's relay and the notifications sent to phones.
//
// The rest of the app goes out through Electron's network stack, which follows the proxy in the
// system's settings (or a PAC script, or the one the environment names, see proxyFromEnv) and trusts
// the certificates the system trusts. Node's own fetch and WebSocket do neither: on a computer that
// reaches out only through a company's proxy, which opens HTTPS again with the company's
// certificate, they cannot connect. These go the way Electron would for the same address, and trust
// the system's certificates as well as Node's own.

import { getCACertificates, setDefaultCACertificates } from 'node:tls'
import type { Agent, Dispatcher, ProxyAgent } from 'undici'
import { proxyFromEnv } from './proxyFromEnv.ts'

/** What Electron says of an address (session.resolveProxy): "DIRECT", or "PROXY host:port; DIRECT" and the like. */
type ResolveProxy = (url: string) => Promise<string>

let resolveProxy: ResolveProxy = async () => 'DIRECT'
/** Given by the app once Electron is ready (session.defaultSession.resolveProxy). */
export function setResolveProxy(resolve: ResolveProxy): void {
  resolveProxy = resolve
}

/** undici, loaded the first time it is needed: most starts of the app use no phone (it takes a few hundred ms to load). */
type Undici = typeof import('undici')
let undici: Promise<Undici> | null = null
function loadUndici(): Promise<Undici> {
  undici ??= import('undici')
  return undici
}

/**
 * The proxy of the first way that Node can take, from what Electron says of an address: a URL for
 * an HTTP or HTTPS proxy, or null to go directly. A SOCKS proxy, which these connections cannot use,
 * is passed over for the next way; with none left, they go directly. Only that way is taken: where
 * Electron goes on to the next way when a proxy does not answer, these fail and try again later.
 */
export function proxyOfRule(rule: string): string | null {
  for (const part of rule.split(';')) {
    const [kind, where] = part.trim().split(/\s+/)
    if (kind === 'DIRECT') return null
    if ((kind === 'PROXY' || kind === 'HTTPS') && where) return `${kind === 'HTTPS' ? 'https' : 'http'}://${where}`
  }
  return null
}

let trusted = false
/** Node's TLS in this process trusts the system's certificates too (a company's, installed there), once. */
function trustSystemCertificates(): void {
  if (trusted) return
  trusted = true
  try {
    setDefaultCACertificates([...new Set([...getCACertificates('default'), ...getCACertificates('system')])])
  } catch (err) {
    console.warn(`The system's certificates could not be added for the relay: ${err instanceof Error ? err.message : String(err)}`)
  }
}

let direct: Agent | null = null
const proxies = new Map<string, ProxyAgent>()

/** undici, and the dispatcher for its fetch or WebSocket to reach `url` the way the rest of the app would. */
export async function undiciFor(url: string): Promise<{ undici: Undici; dispatcher: Dispatcher }> {
  const u = await loadUndici()
  return { undici: u, dispatcher: await dispatcherFor(url, u) }
}

async function dispatcherFor(url: string, { Agent, ProxyAgent }: Undici): Promise<Dispatcher> {
  trustSystemCertificates()
  let rule = 'DIRECT'
  try {
    rule = await resolveProxy(url.replace(/^ws/, 'http'))
  } catch {
    // Electron could not say: directly, as before.
  }
  const proxy = proxyOfRule(rule)
  if (!proxy) return (direct ??= new Agent())
  let agent = proxies.get(proxy)
  if (!agent) {
    // A sign-in in the address the environment names goes to that proxy (Chromium is given it at its prompt).
    const env = proxyFromEnv(process.env)
    const login = env?.login && new URL(env.server).host === new URL(proxy).host ? env.login : null
    const token = login ? `Basic ${Buffer.from(`${login.username}:${login.password}`).toString('base64')}` : undefined
    agent = new ProxyAgent({ uri: proxy, ...(token ? { token } : {}) })
    proxies.set(proxy, agent)
  }
  return agent
}
