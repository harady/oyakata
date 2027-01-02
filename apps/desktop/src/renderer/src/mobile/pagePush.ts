// Notes on the phone while its page is closed: the page subscribes its browser to Web Push with
// the computer's key, and gives the computer the subscription (see /api/push in src/main/mobile.ts).
// The service worker (public/mobile-sw.js) shows each note, and opens the page at its session.
// The browser asks the person once; after that, each start of the page gives the computer the
// subscription again, so a computer that forgot it (the phone paired again) has it back.

import { phoneNoteStands, type MobileSession } from '@oyakata/core'
import { t } from '../i18n'
import { loadItem, saveItem } from '../storage'
import { phoneFetch } from './bridge'
import { NOTES_HIDDEN_KEY } from './phoneKeeps'

export type PushState = 'unsupported' | 'blocked' | 'off' | 'on'

/** The installed page's icon, where the browser and the system allow a badge. */
export async function showTurnBadge(count: number): Promise<void> {
  try {
    if (count) await navigator.setAppBadge?.(count)
    else await navigator.clearAppBadge?.()
  } catch {
    // The browser can deny badges even when it offers the methods.
  }
}

/** In a tab of another computer's Oyakata (see otherComputer.tsx), which gives a page no notifications. */
export const inAppTab = /\bOyakataTab\//.test(navigator.userAgent)

const supported = () => !inAppTab && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window && window.isSecureContext

let registered: Promise<ServiceWorkerRegistration> | null = null

/** The page's service worker, registered once. */
function worker(): Promise<ServiceWorkerRegistration> {
  registered ??= navigator.serviceWorker.register('/mobile-sw.js', { scope: '/' }).then(() => navigator.serviceWorker.ready)
  return registered
}

/** Whether notes can come here, and whether they are on. */
export async function pushState(): Promise<PushState> {
  if (!supported()) return 'unsupported'
  if (Notification.permission === 'denied') return 'blocked'
  try {
    const subscription = await (await worker()).pushManager.getSubscription()
    return subscription && Notification.permission === 'granted' ? 'on' : 'off'
  } catch {
    return 'unsupported'
  }
}

function fromBase64Url(text: string): Uint8Array<ArrayBuffer> {
  const s = atob(text.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (text.length % 4)) % 4))
  return Uint8Array.from(s, (c) => c.charCodeAt(0))
}

async function tell(token: string, body: unknown): Promise<boolean> {
  try {
    const res = await phoneFetch('/api/push', { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(body) })
    return res.ok
  } catch {
    return false
  }
}

/**
 * Turns notes on: asks the person (the browser's own question, so only from a tap), subscribes
 * with the computer's key, and gives the computer the subscription. A subscription made with
 * another computer's key is made again.
 */
export async function turnPushOn(token: string): Promise<PushState> {
  if (!supported()) return 'unsupported'
  if ((await Notification.requestPermission()) !== 'granted') return Notification.permission === 'denied' ? 'blocked' : 'off'
  const res = await phoneFetch('/api/push', { headers: { authorization: `Bearer ${token}` } })
  if (!res.ok) return 'off'
  const { key } = (await res.json()) as { key: string }
  const computerKey = fromBase64Url(key)
  const manager = (await worker()).pushManager
  let subscription = await manager.getSubscription()
  const kept = subscription?.options.applicationServerKey
  const same = !!kept && kept.byteLength === computerKey.length && new Uint8Array(kept).every((b, i) => b === computerKey[i])
  if (subscription && !same) {
    await subscription.unsubscribe()
    subscription = null
  }
  subscription ??= await manager.subscribe({ userVisibleOnly: true, applicationServerKey: computerKey })
  return (await tell(token, { subscription: subscription.toJSON() })) ? 'on' : 'off'
}

/** Turns notes off here: the computer forgets this subscription, and the browser ends it. */
export async function turnPushOff(token: string): Promise<PushState> {
  if (!supported()) return 'unsupported'
  const subscription = await (await worker()).pushManager.getSubscription()
  if (subscription) {
    await tell(token, { subscription: { endpoint: subscription.endpoint }, off: true })
    await subscription.unsubscribe().catch(() => false)
  }
  return 'off'
}

/** At the page's start: the service worker in place, and a subscription the person turned on given to the computer again. */
export async function refreshPush(token: string): Promise<void> {
  if (!supported()) return
  try {
    const subscription = await (await worker()).pushManager.getSubscription()
    if (subscription && Notification.permission === 'granted') await tell(token, { subscription: subscription.toJSON() })
  } catch {
    // Notes stay as they were; the person can turn them on again.
  }
}

/** Whether notes here say what they are about: a lock screen is read by others too. */
export const notesSayWhat = (): boolean => loadItem(NOTES_HIDDEN_KEY) !== '1'

/** Has notes here say what they are about, or only that an agent waits. Kept on this phone, whatever the computer's version: the service worker puts the words in. */
export async function setNotesSayWhat(on: boolean): Promise<void> {
  const kept = await caches.open('oyakata-phone-notes')
  if (on) await kept.delete('/note-words')
  else await kept.put('/note-words', new Response(JSON.stringify({ body: t('An agent is waiting for you.') })))
  saveItem(NOTES_HIDDEN_KEY, on ? null : '1')
}

/** Takes away the notes shown on this phone up to `before` of the sessions `done` says need none any more. */
export async function closeNotes(done: (sessionId: string) => boolean, before = Date.now()): Promise<void> {
  if (!supported() || Notification.permission !== 'granted') return
  try {
    for (const note of await (await worker()).getNotifications()) {
      const { session, shownAt } = (note.data ?? {}) as { session?: unknown; shownAt?: number }
      if (typeof session === 'string' && session && !((shownAt ?? 0) > before) && done(session)) note.close()
    }
  } catch {
    // They stay, to be swiped away.
  }
}

let standing: string | null = null
/**
 * Keeps the notes to what still waits, as the sessions change: looked at or answered elsewhere, theirs
 * go. `heardAt`: when the computer said these, as a note shown since tells of something newer.
 * `again`: the page is back in front, and notes may have come though the sessions are the same.
 */
export function tidyNotes(sessions: readonly MobileSession[], heardAt: number, again = false): void {
  const stand = new Set(sessions.filter((s) => phoneNoteStands(s)).map((s) => s.id))
  const now = [...stand].sort().join(' ')
  if (now === standing && !again) return
  standing = now
  void closeNotes((id) => !stand.has(id), heardAt)
}

let standingItems: string | null = null
/** Keeps the notes of items to those that still wait (asked, or done and not seen): answered or seen elsewhere, theirs go. */
export function tidyItemNotes(items: readonly number[], heardAt: number, again = false): void {
  const stand = new Set(items)
  const now = [...stand].sort((a, b) => a - b).join(' ')
  if (now === standingItems && !again) return
  standingItems = now
  if (!supported() || Notification.permission !== 'granted') return
  void (async () => {
    try {
      for (const note of await (await worker()).getNotifications()) {
        const { item, shownAt } = (note.data ?? {}) as { item?: unknown; shownAt?: number }
        if (typeof item === 'number' && !((shownAt ?? 0) > heardAt) && !stand.has(item)) note.close()
      }
    } catch {
      // They stay, to be swiped away.
    }
  })()
}

/** A tapped note asks to open a session (see mobile-sw.js): `open` is called with its id, and whether the note said its turn is over. */
export function onNoteTapped(open: (sessionId: string, done: boolean) => void, openItem: (n: number) => void): () => void {
  if (!supported()) return () => {}
  const listen = (e: MessageEvent) => {
    const m = e.data as { kind?: unknown; session?: unknown; item?: unknown; done?: unknown } | null
    if (m?.kind === 'open-session' && typeof m.session === 'string' && m.session) open(m.session, m.done === true)
    if (m?.kind === 'open-item' && typeof m.item === 'number') openItem(m.item)
  }
  navigator.serviceWorker.addEventListener('message', listen)
  return () => navigator.serviceWorker.removeEventListener('message', listen)
}
