// The proxy a computer names in its environment (HTTPS_PROXY and the like).
//
// Electron's own network stack (the updater, the browser's pages, net.fetch) follows the proxy
// set in the system's settings, but on Windows it does not read these variables, which is where
// a company's proxy is often named. When one is set, the stack is told to use it, so what goes
// out from the app goes the same way as what the agents it runs send out.

export interface ProxySetting {
  /** For Chromium's `proxy-server` switch, e.g. `http://proxy.example:8080`. */
  server: string
  /** For `proxy-bypass-list` (entries separated by `;`), from NO_PROXY. Empty when none. */
  bypass: string
  /** The sign-in written in the address, if any (Chromium does not take it from the address). */
  login: { username: string; password: string } | null
}

function named(env: NodeJS.ProcessEnv, name: string): string {
  return (env[name] ?? env[name.toLowerCase()] ?? '').trim()
}

/** The proxy to use from the environment, or null when none is named (or it cannot be read). */
export function proxyFromEnv(env: NodeJS.ProcessEnv): ProxySetting | null {
  const raw = named(env, 'HTTPS_PROXY') || named(env, 'HTTP_PROXY') || named(env, 'ALL_PROXY')
  if (!raw) return null
  let url: URL
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `http://${raw}`)
  } catch {
    return null
  }
  if (!url.hostname || !['http:', 'https:', 'socks:', 'socks4:', 'socks5:'].includes(url.protocol)) return null
  const login = url.username ? { username: decodeURIComponent(url.username), password: decodeURIComponent(url.password) } : null
  const server = `${url.protocol}//${url.host}`
  const bypass = named(env, 'NO_PROXY')
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean)
    .join(';')
  return { server, bypass, login }
}
