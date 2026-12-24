// GitHub Copilot's use of the month, as its own CLI says it: `copilot --headless --stdio` is started for
// a moment and asked `account.getQuota`. It only reads: no conversation is made and no model is asked,
// and the CLI's sign-in stays with the CLI. When it is asked is in usageSources.ts.

import { mkdtempSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseCopilotQuota, sessionEnv, takeFramedMessages, type VendorUsage } from '@oyakata/core'
import { canStart, runHidden } from './hiddenRun.ts'
import { removeFolderSync } from './removeFolder.ts'

const TIMEOUT_MS = 20_000
/** How long it is given to end once its input is closed, before it is stopped. */
const END_WAIT_MS = 3_000
const MAX_BYTES = 1_000_000

/** Asks once. Null when its program is not on this computer. A failure says why in `detail`. */
export async function askCopilot(command: string): Promise<VendorUsage | null> {
  if (!canStart(command)) return null
  const failed = (detail: string): VendorUsage => ({ vendor: 'copilot', state: 'unavailable', windows: [], readAt: Date.now(), detail })
  let folder = ''
  try {
    // It works in an empty folder, and writes its log there: each start leaves a log file otherwise.
    folder = mkdtempSync(join(tmpdir(), 'oyakata-copilot-'))
  } catch {
    return failed('The last reading could not be taken.')
  }
  return new Promise((resolve) => {
    const child = runHidden(`${command} --headless --stdio --no-auto-update --log-level none --log-dir .`, { input: true, cwd: folder, env: sessionEnv(process.env), background: true })
    let exited = false
    let done = false
    let rest: Uint8Array = new Uint8Array()
    const finish = (u: VendorUsage) => {
      if (done) return
      done = true
      clearTimeout(timer)
      // It ends when its input closes; one that does not is stopped after a while.
      child.end()
      setTimeout(() => {
        if (!exited) child.kill()
      }, END_WAIT_MS).unref()
      resolve(u)
    }
    const timer = setTimeout(() => finish(failed('GitHub Copilot did not answer in time.')), TIMEOUT_MS)
    const ask = (id: number, method: string) => {
      const body = JSON.stringify({ jsonrpc: '2.0', id, method, params: {} })
      child.write(`Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`)
    }
    child.onExit(() => {
      exited = true
      finish(failed('GitHub Copilot stopped before answering.'))
      try {
        removeFolderSync(folder)
      } catch {
        // The shell around it still holds the folder for a moment.
        void rm(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }).catch(() => {})
      }
    })
    child.onData((data) => {
      if (done) return
      const taken = rest.length + data.length > MAX_BYTES ? null : takeFramedMessages(Buffer.concat([rest, data]))
      // Words where messages are expected: a version that does not know what it was started with.
      if (!taken) return finish(failed('The last reading could not be taken.'))
      rest = taken.rest
      for (const message of taken.messages) {
        const m = message as { id?: unknown; result?: unknown; error?: { message?: unknown } } | null
        if (m?.id === 1) {
          if (m.error) return finish(failed('The last reading could not be taken.'))
          ask(2, 'account.getQuota')
        } else if (m?.id === 2) {
          const signedOut = m.error && /not authenticated|not (signed|logged) in/i.test(String(m.error.message))
          if (signedOut) return finish({ vendor: 'copilot', state: 'signed-out', windows: [], readAt: Date.now() })
          const reading = parseCopilotQuota(m.result, Date.now())
          return finish(reading.state === 'unavailable' ? failed('The last reading could not be taken.') : reading)
        }
      }
    })
    ask(1, 'connect')
  })
}
