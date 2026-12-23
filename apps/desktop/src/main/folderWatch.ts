// Watching a folder, and what comes of it once the folder is taken away.
//
// On Windows a watch of a folder that was deleted does not end: the same event, named with the
// folder's own full path, is told again and again without a pause, and takes a processor for
// itself. Every watch of a folder is made here, so that it ends then.

import { watch, type FSWatcher } from 'node:fs'
import { stat } from 'node:fs/promises'
import { isAbsolute } from 'node:path'
import { isNetworkPath } from '@oyakata/core'

interface HowToWatch {
  recursive?: boolean
  persistent?: boolean
}

/** How often a folder that was taken away is looked for. */
const BACK_MS = 5000

/** As `watch` of a folder, with an `error` when the folder is deleted; the watch is closed by then. Throws when it cannot be watched. */
export function watchUntilGone(folder: string, how: HowToWatch): FSWatcher {
  const watcher = watch(folder, how)
  watcher.on('change', (_kind, name) => {
    // What is in the folder is named from it; only the folder itself comes by its full path.
    if (typeof name !== 'string' || !isAbsolute(name)) return
    watcher.close()
    watcher.emit('error', Object.assign(new Error(`${folder} is gone`), { code: 'ENOENT' }))
  })
  return watcher
}

/**
 * Watches a folder until closed, and again when it was taken away and is back (a build that empties
 * its output, a branch without it). `changed` is given what changed, or null when that is not known,
 * as when it is back. `gone` is told whether it is looked for: if not, this watch is over. Throws
 * when it cannot be watched to begin with.
 */
export function keepWatching(folder: string, how: HowToWatch, changed: (name: string | null) => void, gone?: (lookedFor: boolean) => void): { close: () => void } {
  let watcher: FSWatcher | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let closed = false
  const start = () => {
    const w = watchUntilGone(folder, how)
    watcher = w
    w.on('change', (_kind, name) => {
      if (watcher === w) changed(name === null ? null : String(name))
    })
    w.on('error', () => {
      w.close()
      if (closed || watcher !== w) return
      watcher = undefined
      // One on another computer is not looked for: asking for it can take long while that cannot be reached.
      const lookedFor = !isNetworkPath(folder)
      if (lookedFor) lookLater()
      gone?.(lookedFor)
    })
  }
  const lookLater = () => {
    timer = setTimeout(async () => {
      const there = await stat(folder).then((found) => found.isDirectory(), () => false)
      if (closed) return
      try {
        if (!there) return lookLater()
        start()
      } catch {
        return lookLater()
      }
      changed(null)
    }, BACK_MS)
    timer.unref?.()
  }
  start()
  return {
    close: () => {
      closed = true
      clearTimeout(timer)
      watcher?.close()
    },
  }
}
