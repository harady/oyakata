// Undoes what one turn changed in the files of a folder on this computer, from the diff its agent recorded
// (see undoPatch.ts in core): all of it, or nothing. What each file becomes is worked out before the
// first is written, what they hold is kept (see filesBefore.ts), and a write that fails takes back
// those before it.

import { createHash } from 'node:crypto'
import { mkdir, realpath, unlink, writeFile } from 'node:fs/promises'
import { dirname, resolve, sep } from 'node:path'
import { patchedFiles, textBefore, type PatchedFile } from '@oyakata/core'
import type { UndoTurnResult } from '../shared/filesBefore.ts'
import { repoOf } from './changes.ts'
import { replaceFile } from './fileInPlace.ts'
import { keepFilesBefore, lookAt, settleFilesBefore } from './filesBefore.ts'

/** Git's name for a file's content, by the kind of name the diff has. */
const blobId = (data: Uint8Array, like: string): string =>
  createHash(like.length === 64 ? 'sha256' : 'sha1').update(`blob ${data.length}\0`).update(data).digest('hex')

/** One file: what it holds now (null: not there) and what it is to hold (null: to go). */
interface Step {
  path: string
  now: Buffer | null
  next: Buffer | null
  executable?: boolean
}

export async function undoTurn(folder: string, owner: string, turnId: string, diff: string, unkeptToo: boolean, trash: (path: string) => Promise<void>): Promise<UndoTurnResult> {
  const { files, unknown } = patchedFiles(diff)
  if (unknown.length) return { cannot: unknown }
  // The agent names them from the top of the repository, or from its folder where there is none.
  const top = await realpath((await repoOf(folder))?.top ?? folder)
  const at = (path: string): string | null => {
    const file = resolve(top, path)
    return file.startsWith(top.endsWith(sep) ? top : top + sep) ? file : null
  }
  const steps: Step[] = []
  const clashing: string[] = []
  for (const file of files) {
    const found = await stepsFor(file, at)
    // One the person took back themselves is as it is to be.
    if (found === 'undone') continue
    if (found) steps.push(...found)
    else clashing.push(file.path ?? file.oldPath!)
  }
  if (clashing.length) return { clashing }
  if (!steps.length) return 'nothing'
  const { id, unkept } = await keepFilesBefore(owner, steps.map((step) => step.path), unkeptToo, undefined, turnId)
  if (!id && !unkeptToo) return { unkept }
  const done: Step[] = []
  try {
    // Those that go are last: until then a stop in between has lost nothing that is only there.
    for (const step of [...steps].sort((a, b) => Number(a.next === null) - Number(b.next === null))) {
      if (!(await put(step, trash))) throw new Error('changed meanwhile')
      done.push(step)
    }
    return { done: steps.length }
  } catch {
    for (const step of done.reverse()) await put({ ...step, now: step.next, next: step.now }, unlink).catch(() => {})
    return 'failed'
  } finally {
    // With all of them as they were, nothing stays kept.
    if (id) await settleFilesBefore(id)
  }
}

async function stepsFor(file: PatchedFile, at: (path: string) => string | null): Promise<Step[] | 'undone' | null> {
  const path = file.path === null ? null : at(file.path)
  const oldPath = file.oldPath === null ? null : at(file.oldPath)
  if ((file.path !== null && !path) || (file.oldPath !== null && !oldPath)) return null
  const here = path ? await lookAt(path) : 'none'
  const there = oldPath && oldPath !== path ? await lookAt(oldPath) : oldPath ? here : 'none'
  if (here === 'other' || there === 'other') return null
  const before = there !== 'none' && file.oldId && blobId(there.data, file.oldId) === file.oldId
  if (oldPath ? before && (oldPath === path || here === 'none') : here === 'none') return 'undone'
  if (path && here === 'none') return null
  if (oldPath !== path && there !== 'none') return null
  const now = here === 'none' ? null : here.data
  const text = now ? now.toString('utf8') : ''
  // Not text as the diff holds it: writing it again would change more than the turn did.
  if (now && !Buffer.from(text, 'utf8').equals(now)) return null
  const asLeft = !now || (!!file.id && blobId(now, file.id) === file.id)
  // A file the turn made, written in since, is not only the turn's.
  if (!oldPath && !asLeft) return null
  const next = textBefore(file, text, asLeft)
  if (next === null) return null
  const data = Buffer.from(next, 'utf8')
  // Whole ids say what it is to become too: when that is not it, this diff was misread.
  if (asLeft && oldPath && file.oldId && blobId(data, file.oldId) !== file.oldId) return null
  const executable = here !== 'none' && (here.mode & 0o100) !== 0
  if (oldPath === path) return [{ path: path!, now, next: data }]
  return [
    ...(oldPath ? [{ path: oldPath, now: null, next: data, ...(file.executable || executable ? { executable: true } : {}) }] : []),
    ...(path ? [{ path, now, next: null, ...(executable ? { executable } : {}) }] : []),
  ]
}

/** Writes one file as it is to be, as long as it still is what was read; false when it is not. */
async function put({ path, now, next, executable }: Step, remove: (path: string) => Promise<void>): Promise<boolean> {
  if (now && next) return (await replaceFile(path, next, now)) === 'written'
  if (next) {
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, next, { flag: 'wx', flush: true, mode: executable ? 0o777 : 0o666 })
    return true
  }
  const found = await lookAt(path)
  if (typeof found === 'string' || !now || !found.data.equals(now)) return false
  await remove(path)
  return true
}
