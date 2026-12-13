// Notes on the phone while its page is closed: the page subscribes its browser to Web Push with
// the computer's key, and gives the computer the subscription (see /api/push in src/main/mobile.ts).
// The service worker (public/mobile-sw.js) shows each note, and opens the page at its session.
// The browser asks the person once; after that, each start of the page gives the computer the
// subscription again, so a computer that forgot it (the phone paired again) has it back.

import { phoneFetch } from './bridge'

export type PushState = 'unsupported' | 'blocked' | 'off' | 'on'

const supported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window && window.isSecureContext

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

/** A tapped note asks to open a session (see mobile-sw.js): `open` is called with its id. */
export function onNoteTapped(open: (sessionId: string) => void): () => void {
  if (!supported()) return () => {}
  const listen = (e: MessageEvent) => {
    const m = e.data as { kind?: unknown; session?: unknown } | null
    if (m?.kind === 'open-session' && typeof m.session === 'string' && m.session) open(m.session)
  }
  navigator.serviceWorker.addEventListener('message', listen)
  return () => navigator.serviceWorker.removeEventListener('message', listen)
}
