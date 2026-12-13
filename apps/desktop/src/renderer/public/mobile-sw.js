// The phone page's service worker (see src/renderer/src/mobile/pagePush.ts): it shows the notes the
// computer sends while the page is closed (Web Push, see src/main/mobile.ts), and opens the page at
// the session a note is about when it is tapped. It keeps nothing and asks the computer nothing.

self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()))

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
      // The page is in front: it shows the session already.
      const pages = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
      if (pages.some((p) => p.visibilityState === 'visible' && p.focused)) return
      await self.registration.showNotification(typeof note.title === 'string' && note.title ? note.title : 'Oyakata', {
        body: typeof note.body === 'string' ? note.body : '',
        // One note a session: a newer one takes its place.
        tag: session ? `session:${session}` : 'oyakata',
        renotify: true,
        data: { session },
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
