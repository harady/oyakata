// What starting a session here (sessionRuntime.ts) and on another machine (startOnMachine.ts) both go by.

import { app } from 'electron'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { allowsSkippingPermissions, claudeWordsSkipPermissions, acpLoadMode, acpSessionConfig, acpSessionMode, isValidVendorSessionId } from '@oyakata/core'
import type { SpawnReply, SpawnRequest, StatusSource } from '../shared/api'
import type { AcpStart } from './acpSessions'
import { savedSettings } from './appState'
import type { CodexServerStart } from './codexAppServerSessions'
import { folderTrusted } from './folderTrust'
import { startsInMadeFolder } from './madeFolders'
import { stops } from './mainContext'
import type { Terminal } from './sessionHost'

/** Follows a session's process once it runs, to its end (see createSessionRuntime). */
export type RunTerminal = (req: SpawnRequest, p: Terminal, statusSource: StatusSource, codexStart?: CodexServerStart | null, acpStart?: AcpStart | null, codexReady?: (error?: string) => void) => void

type NotStarted = Extract<SpawnReply, { ok: false }>

export const STOPPED_FIRST: NotStarted = { ok: false, error: 'Stopped before it started' }

/** Why a start that threw did not start. */
export const notStarted = (err: unknown): NotStarted => ({ ok: false, error: err instanceof Error ? err.message : String(err) })

/** Whether session `id` is stopped from now on. Asked for before anything is waited for, so that a stop meanwhile counts. */
export function stopsFromNow(id: string) {
  const before = stops.get(id) ?? 0
  const stopped = (): boolean => (stops.get(id) ?? 0) !== before
  return {
    stopped,
    /** The same, ending what started meanwhile (`p`) if it is: it does not run. */
    ends(p: Terminal): boolean {
      if (!stopped()) return false
      p.kill()
      return true
    },
  }
}

/** Whether a chat may start in its folder here: `env` says where the agent keeps its own record of folders. */
export const chatFolderTrusted = async (req: SpawnRequest, env?: Record<string, string>): Promise<boolean> =>
  !!req.folderTrusted || startsInMadeFolder(req.cwd) || (await folderTrusted(savedSettings(), req.vendor, req.cwd, env))

/** Ends an agent that was left running, and waits for it to end, up to a limit. */
export function endLeft(p: Terminal): Promise<void> {
  return new Promise((done) => {
    const timer = setTimeout(done, 5000)
    p.onExit(() => {
      clearTimeout(timer)
      done()
    })
    p.kill()
  })
}

/**
 * Claude Code whose command would start it in Bypass permissions, when Settings forbid that, is
 * not started: its pane says why. The mode it reports once running is checked too (see App.tsx),
 * for what its words cannot show (a script that adds the flag, say).
 */
export function startForbidden(req: SpawnRequest, words: readonly string[], cwd: string): boolean {
  if (req.vendor !== 'claude' || allowsSkippingPermissions(savedSettings())) return false
  const read = (value: string): unknown => {
    try {
      return JSON.parse(value.trim().startsWith('{') ? value : readFileSync(resolve(cwd, value), 'utf8'))
    } catch {
      return undefined
    }
  }
  return claudeWordsSkipPermissions(words, read)
}

/** How an ACP agent's session is opened in `cwd` (its path where the agent runs), as the request asks. */
export function acpStartOf(req: SpawnRequest, cwd: string): AcpStart {
  const { resume, fork, options } = req.stream ?? {}
  const chosen = resume ? acpLoadMode(req.vendor, options?.permission) : null
  const mode = chosen?.mode ?? acpSessionMode(req.vendor, options?.permission)
  const config = acpSessionConfig(req.vendor, options)
  return { vendor: req.vendor, cwd, ...(resume ? { resume } : {}), ...(fork ? { fork } : {}), ...(mode ? { mode } : {}), ...(chosen && !chosen.required ? { modeOptional: true } : {}), ...(config.length ? { config } : {}), version: app.getVersion() }
}

/** Why a Codex chat cannot start as asked: a conversation to fork or a turn to rewind to that is not one. */
export function codexStreamProblem(req: SpawnRequest): { ok: false; error: string } | null {
  const fork = req.stream?.fork
  if (fork !== undefined && !isValidVendorSessionId(fork)) return { ok: false, error: 'Invalid conversation to fork' }
  const beforeTurn = req.stream?.beforeTurn
  if (beforeTurn !== undefined && (!fork || req.stream?.resume || !isValidVendorSessionId(beforeTurn))) return { ok: false, error: 'Invalid turn to rewind to' }
  return null
}
