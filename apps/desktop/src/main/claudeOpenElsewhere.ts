// Whether a Claude Code conversation is open in another program, asked before Oyakata goes on with
// it too: Claude Code lets two processes write to one conversation, and the next resume then
// follows one of them and leaves out what was said in the other.
import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { execFileHidden } from '../shared/hiddenChild.ts'
import { readBoundedFile } from './readBoundedFile.ts'
import { claudeHomes } from './vendorHome.ts'

/** How much later than its record says a process may seem to have started, and still be the one that wrote it. */
const CLOCK_SLACK_MS = 60_000

/**
 * Whether a running process has the conversation open, by the records Claude Code keeps of its live
 * sessions. A record outlives a process that was killed, and its number can be another program's by
 * now, so when that process started is looked at too. False whenever it cannot be told: asking
 * about a conversation that is open nowhere would be in the way each time.
 */
export async function claudeOpenElsewhere(id: string, startedAt: (pid: number) => Promise<number | null> = processStartedAt): Promise<boolean> {
  for (const home of claudeHomes()) {
    const folder = join(home, 'sessions')
    for (const name of await readdir(folder).catch(() => [])) {
      if (!/^\d+\.json$/.test(name)) continue
      const record = await recordIn(join(folder, name))
      if (record?.sessionId !== id || typeof record.startedAt !== 'number') continue
      const pid = Number(name.slice(0, -5))
      if (record.pid !== pid || !isRunning(pid)) continue
      if (await startedSince(pid, record.startedAt, startedAt) === false) return true
    }
  }
  return false
}

/** Whether a process started only after a record was written, so is another than the one that wrote it; null when it cannot be told. */
export async function startedSince(pid: number, recordedAt: number, startedAt: (pid: number) => Promise<number | null> = processStartedAt): Promise<boolean | null> {
  const began = await startedAt(pid).catch(() => null)
  return began === null ? null : began > recordedAt + CLOCK_SLACK_MS
}

async function recordIn(file: string): Promise<{ sessionId?: unknown; pid?: unknown; startedAt?: unknown } | null> {
  try {
    return JSON.parse((await readBoundedFile(file, 64 * 1024))?.toString('utf8') ?? 'null')
  } catch {
    return null
  }
}

function isRunning(pid: number): boolean {
  if (!Number.isSafeInteger(pid) || pid <= 0 || pid > 0x7fffffff) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    // Running, as another user.
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}

/** When a process started, or null when the system does not say. */
export function processStartedAt(pid: number): Promise<number | null> {
  const [file, args] = process.platform === 'win32'
    ? ['powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', `(Get-Process -Id ${pid} -ErrorAction Stop).StartTime.ToUniversalTime().ToString('o')`]] as const
    : ['ps', ['-o', 'lstart=', '-p', String(pid)]] as const
  return new Promise((resolve) => {
    execFileHidden(file, args, { timeout: 5000, env: { ...process.env, LC_ALL: 'C' } }, (error, stdout) => {
      const at = error ? NaN : Date.parse(stdout.trim())
      resolve(Number.isNaN(at) ? null : at)
    })
  })
}
