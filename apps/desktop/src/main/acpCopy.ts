// Copies an ACP chat's conversation (`session/fork`), for an agent whose terminal has no option to
// make the copy itself. A process of its own makes it and ends; the chat is not disturbed.

import { acpForkSessionLine, acpInitializeLine, isSessionConversationId, type VendorId, JsonLineSplitter, parseAcpLine } from '@oyakata/core'
import { spawnHidden } from '../shared/hiddenChild'
import { startAsSession } from '../shared/sessionPriority'
import { pipeCommand } from './pipeCommand'

const TIMEOUT_MS = 30_000

/** The copy's ID, or null when the agent could not make one. */
export async function copyAcpConversation(
  vendor: VendorId,
  conversationId: string,
  { cwd, command, args: agentArgs, env, version }: { cwd: string; command: string; args: readonly string[]; env: NodeJS.ProcessEnv; version: string },
): Promise<string | null> {
  if (!isSessionConversationId(vendor, conversationId)) return null
  try {
    const { file, args } = pipeCommand(command, env)
    const child = startAsSession(() => spawnHidden(file, [...args, ...agentArgs], { cwd, env }))
    const lines = new JsonLineSplitter()
    let timeout: NodeJS.Timeout | undefined
    try {
      return await new Promise<string | null>((resolve) => {
        const fail = () => resolve(null)
        timeout = setTimeout(fail, TIMEOUT_MS)
        child.once('error', fail)
        child.once('exit', fail)
        child.stderr?.resume()
        child.stdout?.setEncoding('utf8').on('data', (data: string) => {
          for (const line of lines.push(data)) {
            for (const event of parseAcpLine(line)) {
              if (event.kind !== 'response') continue
              if (event.error !== undefined) fail()
              else if (event.id === 1) child.stdin?.write(acpForkSessionLine(2, conversationId, cwd) + '\n')
              else if (event.id === 2) {
                const copy = (event.result as { sessionId?: unknown } | undefined)?.sessionId
                resolve(typeof copy === 'string' && copy !== conversationId && isSessionConversationId(vendor, copy) ? copy : null)
              }
            }
          }
        })
        child.stdin?.write(acpInitializeLine(1, version) + '\n')
      })
    } finally {
      clearTimeout(timeout)
      child.stdin?.end()
      if (child.exitCode === null && child.signalCode === null) child.kill()
    }
  } catch {
    return null
  }
}
