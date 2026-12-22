// The first paint, before anything is loaded or the saved state is read, in the theme the window was made in
// (it follows the saved theme, and the main process passes it), so a dark app does not draw a light frame first.
const startTheme = new URLSearchParams(window.location.search).get('theme')
document.documentElement.dataset.theme = startTheme === 'dark' || startTheme === 'light' ? startTheme : window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'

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
