// The phone page's service worker (see src/renderer/src/mobile/pagePush.ts): it shows the notes the
// computer sends while the page is closed (Web Push, see src/main/mobile.ts), opens the page at the
// session a note is about when it is tapped, and keeps the page's own files, so that it opens (with
// the list last seen) with no network or nothing answering. It keeps nothing the computer says. It
// reads one thing the page keeps for it: the words to show in place of a note's own, when this phone
// is to hide them.

const PAGE_CACHE = 'oyakata-phone-page'
/** How long a kept page waits for a newer one before it is shown. */
const PAGE_WAIT_MS = 4000

/** Keeps the page and the files it names; the page last, so that what is kept is always whole. */
async function keepPage(response) {
  if (!response.ok) return
  const cache = await caches.open(PAGE_CACHE)
  const html = await response.clone().text()
  const before = await cache.match('/')
  if (before && (await before.text()) === html) return
  const files = [...new Set([...html.matchAll(/(?:src|href)="\.?(\/assets\/[^"]+)"/g)].map((m) => m[1]))]
  await cache.addAll(files)
  await cache.put('/', response)
  // Those of an older page. Parts loaded later are fetched again when next asked for.
  for (const kept of await cache.keys()) {
    const path = new URL(kept.url).pathname
    if (path.startsWith('/assets/') && !files.includes(path)) await cache.delete(kept)
  }
}

self.addEventListener('install', (event) => {
  self.skipWaiting()
  // Failing to keep it must not leave the phone without notes.
  event.waitUntil(fetch('/').then(keepPage).catch(() => {}))
})
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()))

self.addEventListener('fetch', (event) => {
  const request = event.request
  const url = new URL(request.url)
  if (request.method !== 'GET' || url.origin !== self.location.origin) return
  // The page: the newest one when it answers soon, else the one kept.
  if (request.mode === 'navigate' && (url.pathname === '/' || url.pathname === '/mobile.html')) {
    const fresh = fetch(request)
    event.waitUntil(fresh.then((response) => keepPage(response.clone())).catch(() => {}))
    event.respondWith(
      (async () => {
        const kept = await (await caches.open(PAGE_CACHE)).match('/')
        if (!kept) return fresh
        const late = new Promise((done) => setTimeout(done, PAGE_WAIT_MS))
        const response = await Promise.race([fresh.catch(() => null), late])
        return response && response.status < 500 ? response : kept
      })(),
    )
    return
  }
  // Its parts are named after what is in them, so a kept one never goes stale.
  if (url.pathname.startsWith('/assets/')) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(PAGE_CACHE)
        const kept = await cache.match(url.pathname)
        if (kept) return kept
        const response = await fetch(request)
        if (response.ok) event.waitUntil(cache.put(url.pathname, response.clone()))
        return response
      })(),
    )
  }
})

/** What to show instead of what a note says, or null to show it (see keepNoteWords in pagePush.ts). Not readable: shown as hidden. */
async function wordsInstead() {
  try {
    const kept = await (await caches.open('oyakata-phone-notes')).match('/note-words')
    return kept ? await kept.json() : null
  } catch {
    return { body: '' }
  }
}

/**
 * Apple's browsers take back a subscription whose pushes show no note, the page in front or not
 * (https://webkit.org/blog/12945/meet-web-push/), so there every push shows one. They are told by
 * their user agent: an iPad's reads as a Mac's, and Chrome's and Edge's name Chrome.
 */
function mustShow() {
  const agent = self.navigator.userAgent || ''
  return /AppleWebKit/.test(agent) && !/Chrome\/|Chromium|Android/.test(agent)
}

self.addEventListener('push', (event) => {
  let note = {}
  try {
    note = event.data ? event.data.json() : {}
  } catch {
    // Not a note from the computer: shown as a plain one.
  }
  const session = typeof note.session === 'string' ? note.session : ''
  const item = typeof note.item === 'number' ? note.item : null
  event.waitUntil(
    (async () => {
      // Older computers send no count. A badge failure must never prevent a notification.
      if (Number.isSafeInteger(note.badge) && note.badge >= 0) {
        try {
          if (note.badge) await self.navigator.setAppBadge?.(note.badge)
          else await self.navigator.clearAppBadge?.()
        } catch {}
      }
      // Notes of sessions looked at or answered since, elsewhere.
      const clear = Array.isArray(note.clear) ? note.clear : []
      if (clear.length) for (const n of await self.registration.getNotifications()) if (clear.includes(n.data && n.data.session)) n.close()
      // And of items answered or seen since, elsewhere.
      const clearItems = Array.isArray(note.clearItems) ? note.clearItems : []
      if (clearItems.length) for (const n of await self.registration.getNotifications()) if (n.data && clearItems.includes(n.data.item)) n.close()
      // The page is in front: it shows the session already.
      const pages = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
      if (!mustShow() && pages.some((p) => p.visibilityState === 'visible' && p.focused)) return
      const instead = await wordsInstead()
      await self.registration.showNotification(!instead && typeof note.title === 'string' && note.title ? note.title : 'Oyakata', {
        body: instead ? String(instead.body || '') : typeof note.body === 'string' ? note.body : '',
        // One note a session (or an item's question): a newer one takes its place.
        tag: session ? `session:${session}` : item !== null ? `item:${item}` : 'oyakata',
        renotify: true,
        data: { session, item, done: note.done === true, shownAt: Date.now() },
      })
    })(),
  )
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const data = event.notification.data || {}
  const session = data.session
  // An item's question is answered in "Your turn", whatever chat the page shows.
  const item = !session && typeof data.item === 'number' ? data.item : null
  const done = data.done === true
  const hash = session ? `#session=${encodeURIComponent(session)}` : item !== null ? `#item=${item}` : ''
  event.waitUntil(
    (async () => {
      const pages = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
      const page = pages[0]
      if (page) {
        // The page is open: brought in front, and told which session (it keeps its connection).
        await page.focus()
        page.postMessage(item !== null ? { kind: 'open-item', item } : { kind: 'open-session', session, done })
        return
      }
      await self.clients.openWindow(`/${hash}`)
    })(),
  )
})
