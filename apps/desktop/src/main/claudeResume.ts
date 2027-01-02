// The local Claude Code conversation chosen by the person who starts the desktop executable.
import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { processStartedAt, startedSince } from './claudeOpenElsewhere.ts'
import { readBoundedFile } from './readBoundedFile.ts'
import { claudeHomes } from './vendorHome.ts'

const CONVERSATION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function checkedClaudeResumeId(value: unknown): string | null {
  return typeof value === 'string' && value.length === 36 && CONVERSATION_ID.test(value) ? value.toLowerCase() : null
}

export function claudeResumeArg(args: readonly string[]): { id: string | null } | undefined {
  const at = args.indexOf('--resume-claude')
  return at < 0 ? undefined : { id: checkedClaudeResumeId(args[at + 1]) }
}

/**
 * Claude Code registers live local sessions by process ID and removes their records on exit. One left
 * by a killed process is passed over when its number is surely another process's by now.
 */
export async function claudeConversationInUse(id: string, startedAt: (pid: number) => Promise<number | null> = processStartedAt): Promise<boolean> {
  for (const home of claudeHomes()) if (await inUseIn(join(home, 'sessions'), id, startedAt)) return true
  return false
}

async function inUseIn(folder: string, id: string, startedAt: (pid: number) => Promise<number | null>): Promise<boolean> {
  let names: string[]
  try {
    names = await readdir(folder)
  } catch (error) {
    // An absent directory has no registered sessions; other errors leave the state unknown.
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false
    throw error
  }
  for (const name of names) {
    if (!/^\d+\.json$/.test(name)) continue
    let record: { sessionId?: unknown; pid?: unknown; startedAt?: unknown } | null
    try {
      const text = await readBoundedFile(join(folder, name), 64 * 1024)
      if (!text) throw new Error('Could not read Claude Code session metadata')
      record = JSON.parse(text.toString('utf8')) as { sessionId?: unknown; pid?: unknown; startedAt?: unknown } | null
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue
      throw error
    }
    if (checkedClaudeResumeId(record?.sessionId) !== id) continue
    const pid = typeof record?.pid === 'number' ? record.pid : Number(name.slice(0, -5))
    if (!Number.isSafeInteger(pid) || pid <= 0 || pid > 0x7fffffff) return true
    try {
      process.kill(pid, 0)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ESRCH') continue
    }
    if (typeof record?.startedAt === 'number' && await startedSince(pid, record.startedAt, startedAt)) continue
    return true
  }
  return false
}
