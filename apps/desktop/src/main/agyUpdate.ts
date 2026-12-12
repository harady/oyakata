import { net } from 'electron'
import { existsSync } from 'node:fs'
import { isTestRun } from './hiddenRun'
import { agentVersion } from './agentCheck'

// Google's CLI installers read this platform manifest before fetching an archive.
const manifests = 'https://antigravity-cli-auto-updater-974169037036.us-central1.run.app/manifests'
let cached: { until: number; version: Promise<string | null> } | undefined

async function publishedVersion(): Promise<string | null> {
  if (isTestRun()) return process.env.OYAKATA_TEST_AGY_RELEASE ?? null
  const os = process.platform === 'win32' ? 'windows' : process.platform
  if (!['windows', 'darwin', 'linux'].includes(os) || !['x64', 'arm64'].includes(process.arch)) return null
  const arch = process.arch === 'x64' ? 'amd64' : 'arm64'
  const musl = os === 'linux' && existsSync(arch === 'amd64' ? '/lib/libc.musl-x86_64.so.1' : '/lib/libc.musl-aarch64.so.1')
  const response = await net.fetch(`${manifests}/${os}_${arch}${musl ? '_musl' : ''}.json`, {
    credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(5000),
  })
  if (!response.ok) return null
  const manifest = await response.json()
  return typeof manifest?.version === 'string' ? manifest.version : null
}

/** Only stable, three-part CLI versions give a definite update offer. */
export async function antigravityUpdate(command: string): Promise<string | null> {
  const version = /^(?:agy\s+)?v?(\d{1,9})\.(\d{1,9})\.(\d{1,9})$/i
  const installed = version.exec(await agentVersion('antigravity', command, true))
  if (!installed) return null
  if (!cached || cached.until <= Date.now()) {
    const result = publishedVersion().catch(() => null)
    cached = { until: Date.now() + 30 * 60_000, version: result }
    void result.then((value) => { if (!value && cached?.version === result) cached = undefined })
  }
  const latest = await cached.version
  const release = latest && version.exec(latest)
  if (!release) return null
  for (let i = 1; i <= 3; i++) {
    const difference = Number(release[i]) - Number(installed[i])
    if (difference !== 0) return difference > 0 ? latest : null
  }
  return null
}
