import { homedir } from 'node:os'
import { join, normalize } from 'node:path'
import type { ClaudeStreamEvent, CodexServerEvent } from '@oyakata/core'

type Warning = Extract<CodexServerEvent, { kind: 'warning' }>

/** Only the local project's configuration identifies this chat without a thread ID. */
function projectConfig(cwd: string | undefined): string | undefined {
  if (!cwd) return
  const config = join(cwd, '.codex', 'config.toml')
  if (key(config) === key(join(homedir(), '.codex', 'config.toml'))) return
  if (process.env.CODEX_HOME && key(config) === key(join(process.env.CODEX_HOME, 'config.toml'))) return
  return key(config)
}

function key(path: string): string {
  return process.platform === 'win32' ? normalize(path).toLowerCase() : normalize(path)
}

/** A server can repeat a global configuration warning as a warning with the chat's ID. */
export function codexChatWarnings(cwd: string | undefined, send: (event: ClaudeStreamEvent) => void) {
  const config = projectConfig(cwd)
  let threadId: string | undefined
  const pending: Warning[] = []
  const global = new Set<string>()
  let globalBytes = 0
  const warned = new Set<string>()

  function accept(event: Warning): void {
    const { message, configPath } = event
    if (!event.threadId && (!configPath || key(configPath) !== config)) {
      if (!global.has(message) && global.size < 100 && globalBytes < 256 * 1024) {
        global.add(message)
        globalBytes += message.length * 2
      }
      if (threadId && warned.delete(message)) send({ kind: 'codex-warning', threadId, message, withdrawn: true })
      return
    }
    if (global.has(message)) return
    // Warnings can come before the answer to thread/start.
    if (!threadId) {
      if (pending.length < 10 && !pending.some((w) => w.threadId === event.threadId && w.message === message)) pending.push(event)
      return
    }
    if (event.threadId && event.threadId !== threadId) return
    if (warned.size >= 10 || warned.has(message)) return
    warned.add(message)
    send({ kind: 'codex-warning', threadId, message })
  }

  return {
    open(id: string) {
      if (id === threadId) return
      threadId = id
      warned.clear()
      pending.splice(0).forEach(accept)
    },
    accept,
  }
}
