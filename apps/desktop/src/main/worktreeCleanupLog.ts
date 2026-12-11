import { app } from 'electron'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { WorktreeCleanupRecord } from '../shared/api'

const KEEP = 50
const file = () => join(app.getPath('userData'), 'worktree-cleanup-log.json')

/** What manual cleanups did, newest first. A missing or unreadable file is an empty list. */
export async function readCleanupRecords(): Promise<WorktreeCleanupRecord[]> {
  try {
    const parsed: unknown = JSON.parse(await readFile(file(), 'utf8'))
    if (!Array.isArray(parsed)) return []
    return parsed.flatMap((item): WorktreeCleanupRecord[] => {
      const r = item as Partial<WorktreeCleanupRecord> | null
      return r && typeof r.at === 'number' && typeof r.title === 'string' && typeof r.branch === 'string' && typeof r.removed === 'boolean'
        ? [{ at: r.at, title: r.title, branch: r.branch, removed: r.removed, ...(r.branchDeleted === true ? { branchDeleted: true } : {}) }] : []
    }).slice(0, KEEP)
  } catch {
    return []
  }
}

/** Adds one record. The log is a convenience: a failed write never stops a cleanup. */
export async function addCleanupRecord(record: WorktreeCleanupRecord): Promise<void> {
  try {
    await writeFile(file(), JSON.stringify([record, ...(await readCleanupRecords())].slice(0, KEEP)))
  } catch {
    // Nothing to do: the worktree is already removed or kept.
  }
}
