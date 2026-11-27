// Checks whether a vendor CLI is installed and signed in, and reads the model
// lists the vendors keep on disk. Only read-only commands are run
// (`claude auth status`, `codex login status`, `grok models`, `agy --version`),
// in the same shell the sessions use, so PATH resolves the same way.

import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import {
  builtInModels,
  parseCodexModelsCache,
  parseGrokModelsCache,
  parseSignIn,
  signInCheckArgs,
  type ModelChoice,
  type VendorId,
} from '@oyakata/core'
import type { AgentCheck } from '../shared/api'

const CHECK_TIMEOUT_MS = 20_000

/** Results by vendor and command, until the user asks to check again. */
const cache = new Map<string, Promise<AgentCheck>>()

export function checkAgent(vendor: VendorId, command: string, force = false): Promise<AgentCheck> {
  const key = `${vendor}\n${command}`
  if (force) cache.delete(key)
  let result = cache.get(key)
  if (!result) {
    result = runCheck(vendor, command)
    cache.set(key, result)
  }
  return result
}

async function runCheck(vendor: VendorId, command: string): Promise<AgentCheck> {
  const models = readModels(vendor)
  if (!command) return { vendor, command, installed: null, signIn: 'unknown', models }
  const args = signInCheckArgs(vendor) ?? ['--version']
  const { output, code, timedOut } = await runInShell([command, ...args].join(' '))
  if (timedOut) return { vendor, command, installed: null, signIn: 'unknown', models, detail: 'The check timed out.' }
  if (looksNotFound(output, code)) return { vendor, command, installed: false, signIn: 'unknown', models }
  return { vendor, command, installed: true, signIn: parseSignIn(vendor, output), models }
}

/** PowerShell and POSIX shells word this differently. */
function looksNotFound(output: string, code: number | null): boolean {
  return code === 127 || /is not recognized as (the )?name of a cmdlet|is not recognized as an internal or external command|command not found|CommandNotFoundException/i.test(output)
}

function runInShell(commandLine: string): Promise<{ output: string; code: number | null; timedOut: boolean }> {
  const [file, args] =
    process.platform === 'win32'
      ? ['powershell.exe', ['-NoLogo', '-NonInteractive', '-Command', commandLine]]
      : [process.env.SHELL || '/bin/sh', ['-l', '-c', commandLine]]
  return new Promise((resolve) => {
    let output = ''
    let timedOut = false
    // stdin is closed, so a CLI that would ask a question gets EOF instead of waiting.
    const child = spawn(file, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, env: { ...process.env, NO_COLOR: '1' } })
    const timer = setTimeout(() => {
      timedOut = true
      child.kill()
    }, CHECK_TIMEOUT_MS)
    const take = (chunk: Buffer) => {
      if (output.length < 64_000) output += chunk.toString('utf8')
    }
    child.stdout.on('data', take)
    child.stderr.on('data', take)
    child.on('error', () => {
      clearTimeout(timer)
      resolve({ output, code: 127, timedOut })
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      resolve({ output, code, timedOut })
    })
  })
}

function readText(file: string): string {
  try {
    return readFileSync(file, 'utf8')
  } catch {
    return ''
  }
}

/** Models to offer: Claude Code's aliases, and the lists Codex and Grok cache for their own pickers. */
function readModels(vendor: VendorId): ModelChoice[] {
  if (vendor === 'codex') {
    return parseCodexModelsCache(readText(join(process.env.CODEX_HOME || join(homedir(), '.codex'), 'models_cache.json')))
  }
  if (vendor === 'grok') {
    return parseGrokModelsCache(readText(join(process.env.GROK_HOME || join(homedir(), '.grok'), 'models_cache.json')))
  }
  return builtInModels(vendor)
}
