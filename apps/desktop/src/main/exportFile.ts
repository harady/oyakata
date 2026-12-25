import { lstat, open, realpath, unlink } from 'node:fs/promises'
import { replaceFile } from './fileInPlace.ts'

// Create a new file exclusively. For an overwrite, keep the previous export until the new
// one is complete, following a link to the file the person chose.
export async function exportTo(file: string, text: string): Promise<boolean> {
  let handle
  try {
    handle = await open(file, 'wx')
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err
    return await replaceFile(await realpath(file), Buffer.from(text), null) === 'written'
  }
  try {
    await handle.writeFile(text)
    await handle.sync()
  } catch (err) {
    // Someone else may have replaced the file while it was open.
    const [created, current] = await Promise.all([handle.stat(), lstat(file)])
    if (created.dev === current.dev && created.ino === current.ino) await unlink(file).catch(() => {})
    throw err
  } finally {
    await handle.close()
  }
  return true
}
