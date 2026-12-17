// The phone page's service worker (see src/renderer/src/mobile/pagePush.ts): it shows the notes the
// computer sends while the page is closed (Web Push, see src/main/mobile.ts), and opens the page at
// the session a note is about when it is tapped. It asks the computer nothing, and reads one thing the
// page keeps for it: the words to show in place of a note's own, when this phone is to hide them.

self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()))

/** What to show instead of what a note says, or null to show it (see keepNoteWords in pagePush.ts). Not readable: shown as hidden. */
async function wordsInstead() {
  try {
    const kept = await (await caches.open('oyakata-phone-notes')).match('/note-words')
    return kept ? await kept.json() : null
  } catch {
    return { body: '' }
  }
}

self.addEventListener('push', (event) => {
  let note = {}
  try {
    note = event.data ? event.data.json() : {}
  } catch {
    // Not a note from the computer: shown as a plain one.
  }
  const session = typeof note.session === 'string' ? note.session : ''
  event.waitUntil(
    (async () => {
      // Notes of sessions looked at or answered since, elsewhere.
      const clear = Array.isArray(note.clear) ? note.clear : []
      if (clear.length) for (const n of await self.registration.getNotifications()) if (clear.includes(n.data && n.data.session)) n.close()
      // The page is in front: it shows the session already.
      const pages = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
      if (pages.some((p) => p.visibilityState === 'visible' && p.focused)) return
      const instead = await wordsInstead()
      await self.registration.showNotification(!instead && typeof note.title === 'string' && note.title ? note.title : 'Oyakata', {
        body: instead ? String(instead.body || '') : typeof note.body === 'string' ? note.body : '',
        // One note a session (or an item's question): a newer one takes its place.
        tag: session ? `session:${session}` : typeof note.item === 'number' ? `item:${note.item}` : 'oyakata',
        renotify: true,
        data: { session, shownAt: Date.now() },
      })
    })(),
  )
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const session = event.notification.data && event.notification.data.session
  const hash = session ? `#session=${encodeURIComponent(session)}` : ''
  event.waitUntil(
    (async () => {
      const pages = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
      const page = pages[0]
      if (page) {
        // The page is open: brought in front, and told which session (it keeps its connection).
        await page.focus()
        page.postMessage({ kind: 'open-session', session })
        return
      }
      await self.clients.openWindow(`/${hash}`)
    })(),
  )
})
