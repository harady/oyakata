// Whether an agent's program has a newer release than the one installed, for the notice with its
// Update button (a terminal with `<command> update` typed, never run by the app).
//
// It is asked only when a screen that shows the agent is open (Settings → Agents, the New session
// page), never at launch or on a timer. The newest version is read from npm's public registry for
// Claude Code and Codex (a request that names the package and nothing about the person), and from
// Antigravity's own manifest (agyUpdate.ts). An answer is kept for hours; a failed one for less.

import { net } from 'electron'
import { newerVersion, UPDATE_PACKAGES, versionIn, type VendorId } from '@oyakata/core'
import { agentVersion } from './agentCheck'
import { antigravityUpdate } from './agyUpdate'
import { isTestRun } from './hiddenRun'

const KEPT_MS = 6 * 60 * 60_000
const FAILED_KEPT_MS = 30 * 60_000

const published = new Map<VendorId, { until: number; version: Promise<string | null> }>()

async function fetchPublished(vendor: VendorId): Promise<string | null> {
  const name = UPDATE_PACKAGES[vendor]
  if (!name) return null
  // Tests never reach the network: the version a test names, or none.
  if (isTestRun()) return process.env[`OYAKATA_TEST_${vendor.toUpperCase()}_RELEASE`] ?? null
  const response = await net.fetch(`https://registry.npmjs.org/${name}/latest`, {
    credentials: 'omit', redirect: 'error', headers: { accept: 'application/json' }, signal: AbortSignal.timeout(5000),
  })
  if (!response.ok) return null
  const body = await response.json()
  return typeof body?.version === 'string' ? versionIn(body.version) : null
}

function publishedVersion(vendor: VendorId): Promise<string | null> {
  const kept = published.get(vendor)
  if (kept && kept.until > Date.now()) return kept.version
  const version = fetchPublished(vendor).catch(() => null)
  const entry = { until: Date.now() + KEPT_MS, version }
  published.set(vendor, entry)
  void version.then((value) => {
    if (!value) entry.until = Date.now() + FAILED_KEPT_MS
  })
  return version
}

/** The newer release of an agent's program, or null: none, not installed, or not known. */
export async function agentUpdate(vendor: VendorId, command: string): Promise<string | null> {
  if (vendor === 'antigravity') return antigravityUpdate(command)
  if (!UPDATE_PACKAGES[vendor] || !command) return null
  const installed = await agentVersion(vendor, command, true)
  if (!installed) return null
  return newerVersion(installed, await publishedVersion(vendor))
}
