// Whether an agent's command line program has a newer release, from the version it prints and the
// newest one published. Only the three-part versions are compared: anything else gives no offer.

import type { VendorId } from './vendors.ts'

/** The npm package whose newest version is the newest release of an agent's program. */
export const UPDATE_PACKAGES: Partial<Record<VendorId, string>> = {
  claude: '@anthropic-ai/claude-code',
  codex: '@openai/codex',
}

/** The agents told of a newer release: those whose program updates itself with `<command> update`. */
export function offersUpdate(vendor: VendorId): boolean {
  return vendor === 'claude' || vendor === 'codex' || vendor === 'antigravity'
}

/** A newer release of an agent's program, and the step that brings it (see setupLine). */
export interface AgentUpdate { version: string; step: 'update' | 'install' }

/** The first Codex with an `update` command: an older one takes the word for a message to the model. */
const CODEX_UPDATES_SINCE = '0.126.0'

/** The step that brings the installed program (as its `--version` prints it) up to date: its own command, or its maker's installer where it has none. */
export function updateStep(vendor: VendorId, installed: string): AgentUpdate['step'] {
  return vendor === 'codex' && newerVersion(installed, CODEX_UPDATES_SINCE) ? 'install' : 'update'
}

/** The first x.y.z in what a program prints for `--version` ("2.1.5 (Claude Code)", "codex-cli 0.166.0"). */
export function versionIn(text: string): string | null {
  return /(?<![\d.])v?(\d{1,9}\.\d{1,9}\.\d{1,9})(?![\d.]|-)/.exec(text)?.[1] ?? null
}

/** The npm tag to compare with: Claude Code's `stable` channel follows the `stable` tag, everything else `latest`. */
export function npmTagFor(vendor: string, channel: string | null | undefined): string {
  return vendor === 'claude' && channel === 'stable' ? 'stable' : 'latest'
}

/** The published version when it is newer than the installed one, else null. Either unreadable gives null. */
export function newerVersion(installed: string | null | undefined, published: string | null | undefined): string | null {
  const have = installed ? versionIn(installed) : null
  const latest = published ? versionIn(published) : null
  if (!have || !latest) return null
  const a = have.split('.').map(Number)
  const b = latest.split('.').map(Number)
  for (let i = 0; i < 3; i++) {
    if (b[i]! !== a[i]!) return b[i]! > a[i]! ? latest : null
  }
  return null
}
