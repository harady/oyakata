import { homedir } from 'node:os'
import { existsSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { execFileHidden } from '../shared/hiddenChild'
import { parseAgyUsage, parseAgyUsageText, sessionEnv, type VendorUsage } from '@oyakata/core'
import { acpAskAside } from './acpSessions.ts'
import { sessionById } from './appState'
import { isTestRun } from './hiddenRun'
import { pipeCommand } from './pipeCommand'
import { probe } from './probeProgram'

const USAGE_ARGS = ['-p', '/usage', '--output-format', 'json', '--print-timeout', '20s']
const CREDENTIAL_NAME = 'gemini:antigravity'

function identityQuery(file: string, args: string[], hasItem: (output: string) => boolean): Promise<boolean> {
  return new Promise((resolve) => {
    execFileHidden(file, args, { timeout: 3_000, maxBuffer: 16_384 }, (error, out) => resolve(!error && hasItem(out)))
  })
}

/** Check only the store's metadata. Its secret is left for the CLI to use itself. */
async function hasSignIn(): Promise<boolean> {
  const testHome = process.env.OYAKATA_ANTIGRAVITY_HOME
  if (isTestRun()) return !!testHome && existsSync(join(testHome, 'antigravity-oauth-token'))
  if (existsSync(join(homedir(), '.gemini', 'antigravity-cli', 'antigravity-oauth-token'))) return true
  if (process.platform === 'win32')
    return identityQuery('cmdkey.exe', ['/list:' + CREDENTIAL_NAME], (out) => out.toLowerCase().includes(CREDENTIAL_NAME))
  if (process.platform === 'darwin')
    return identityQuery('/usr/bin/security', ['find-generic-password', '-s', 'gemini', '-a', 'antigravity'], () => true)
  if (process.platform === 'linux')
    return identityQuery('gdbus', ['call', '--session', '--dest', 'org.freedesktop.secrets',
      '--object-path', '/org/freedesktop/secrets', '--method', 'org.freedesktop.Secret.Service.SearchItems',
      "{'service': 'gemini', 'username': 'antigravity'}"], (out) => /^\(\[\s*(?:objectpath )?'\/org\/freedesktop\/secrets\//.test(out))
  return false
}


let checked: { fingerprint: string; supported: boolean } | undefined
let needsSignIn: string | undefined

/** The CLI itself said it is signed out: it is not started again until the user presses refresh. */
export function agySaidSignedOut(command: string): boolean {
  return needsSignIn === command
}

/**
 * The quota as an Antigravity chat that is open and at rest says it: its CLI runs already, so none is
 * started, and it answers in about a second without a model. Null when there is no such chat, or its
 * words are not understood; the CLI is asked then (askAgy).
 */
export async function askAgyChat(): Promise<VendorUsage | null> {
  const text = await acpAskAside('usage', (id) => sessionById(id)?.vendor === 'antigravity')
  const usage = text === null ? null : parseAgyUsageText(text, Date.now())
  if (usage) needsSignIn = undefined
  return usage
}

/** Reads the quota once (when it is asked is in usageSources.ts); null when there is nothing to keep. */
export async function askAgy(command: string, inFront: () => boolean): Promise<VendorUsage | null> {
  const env = { ...sessionEnv(process.env), AGY_CLI_DISABLE_AUTO_UPDATE: 'true', NO_COLOR: '1' }
  const empty = (state: VendorUsage['state']): VendorUsage => ({ vendor: 'antigravity', state, windows: [], readAt: Date.now() })
  try {
    const program = pipeCommand(command, env)
    if (!await hasSignIn()) return empty('signed-out')
    if (!inFront()) return null
    const stat = statSync(program.file)
    const fingerprint = JSON.stringify([command, program.file, stat.size, stat.mtimeMs])
    if (checked?.fingerprint !== fingerprint) {
      const result = await probe(program, ['--version'], env, 12_000)
      const match = /(?:^|\s)v?(\d+)\.(\d+)\.(\d+)(-[\w.-]+)?(?=$|\s)/m.exec(result.text)
      const major = Number(match?.[1])
      const minor = Number(match?.[2])
      const patch = Number(match?.[3])
      const supported = result.code === 0 && (major > 1 || (major === 1 && (minor > 1 ||
        (minor === 1 && (patch > 11 || (patch === 11 && !match?.[4]))))))
      // Only a supported version is remembered. The file checked may be Node itself (a script, or an
      // npm shim), which does not change when the CLI is updated, so an older one is asked again on
      // the next attempt (spaced by the gaps above) and an update is seen without a restart.
      checked = supported ? { fingerprint, supported } : undefined
      if (!supported) return null
    }
    if (!checked?.supported || !inFront()) return null
    const result = await probe(program, USAGE_ARGS, env, 30_000)
    const usage = parseAgyUsage(result.text, Date.now())
    if (usage.state === 'signed-out') {
      needsSignIn = command
      return usage
    }
    if (needsSignIn === command && usage.state === 'ok') needsSignIn = undefined
    return result.code === 0 ? usage : empty('unavailable')
  } catch {
    return null
  }
}
