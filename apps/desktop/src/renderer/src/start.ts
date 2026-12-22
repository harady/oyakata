// Some modules read preferences as soon as they load. On the first start after an update,
// bring the desktop's drafts and preferences across before importing any of them.
const moved = 'previousPageStorageCopied'

async function start(): Promise<void> {
  try {
    if (location.protocol === 'oyakata-app:' && !localStorage.getItem(moved)) {
      const previous = await window.oyakata.previousPageStorage()
      // Another window may have finished while we waited. Never bring a deleted draft back.
      if (!localStorage.getItem(moved)) {
        for (const [key, value] of previous) {
          if (localStorage.getItem(key) === null) localStorage.setItem(key, value)
        }
        localStorage.setItem(moved, '1')
        window.oyakata.pageStorageChanged()
      }
    }
  } catch {
    // As with other storage failures, keep the window usable. Retry on the next start.
    console.warn('Could not copy previous page storage.')
  }
  await import('./main')
}

void start()
