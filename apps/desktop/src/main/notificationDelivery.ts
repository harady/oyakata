// Whether the computer shows the notifications Oyakata sends. Windows and macOS say so when they refuse
// one (notifications are off for Oyakata, or for all apps). One held back by Do not disturb, or by a
// Linux desktop, is not told of.

import { Notification } from 'electron'
import type { NotificationHealth, NotificationTest } from '../shared/api'
import { openSystemPage } from './outsideApp'
import { hiddenWindow, say } from './mainContext'

/** Windows says "shown" even of one it refuses, and that it failed right after: "shown" counts once this long has passed. */
const SURE_MS = 1500
/** With no word at all by then, it was handed over, as far as is known. */
const ANSWER_MS = 5000

/** Notifications are numbered as they go, since the answer to one can come after the answer to the next. */
let sent = 0
let lastTaken = 0
let lastRefused = 0
const refused = () => lastRefused > lastTaken

/** Follows one until the computer has taken or refused it. Call it before `show()`. */
export function followNotification(notification: Notification): Promise<'sent' | 'failed'> {
  const number = ++sent
  return new Promise((resolve) => {
    const taken = () => {
      lastTaken = Math.max(lastTaken, number)
      resolve('sent')
    }
    let timer = setTimeout(taken, ANSWER_MS)
    notification.once('failed', () => {
      clearTimeout(timer)
      lastRefused = Math.max(lastRefused, number)
      resolve('failed')
    })
    notification.once('show', () => {
      clearTimeout(timer)
      timer = setTimeout(taken, SURE_MS)
    })
  })
}

/** A check gives the answer of the computer, since it shows nothing. */
const inCheck = () => (globalThis as { oyakataTestNotifying?: NotificationTest }).oyakataTestNotifying ?? 'sent'

export function notificationHealth(): NotificationHealth {
  if (hiddenWindow) return inCheck() === 'sent' ? 'ok' : inCheck() as NotificationHealth
  if (!Notification.isSupported()) return 'unsupported'
  return refused() ? 'failed' : 'ok'
}

/** Whether one saying that an agent needs the person was refused, and none was shown since. */
let missed = false
let missedChanged = (_missed: boolean): void => {}
export const requestMissed = (): boolean => missed
export function onRequestMissed(listener: (missed: boolean) => void): void {
  missedChanged = listener
}

/**
 * After the answer to a notification. `requestRefused`: it said that an agent needs the person,
 * and was itself refused (one sent later can be refused before the answer to this one). Only
 * Windows and macOS say that they refuse one, and have a page of settings to change it on.
 */
export function noteAnswer(requestRefused: boolean): void {
  const now = notificationHealth() === 'failed' && (missed || requestRefused) && process.platform !== 'linux'
  if (now === missed) return
  missed = now
  missedChanged(now)
}

/** Kept until its answer, or it may be collected before. */
let trying: Notification | null = null

export async function sendTestNotification(silent: boolean): Promise<NotificationTest> {
  if (hiddenWindow) {
    noteAnswer(false)
    return inCheck()
  }
  if (!Notification.isSupported()) return 'unsupported'
  trying = new Notification({
    title: 'Oyakata',
    body: say('This is how Oyakata tells you that an agent needs you.', 'エージェントが返事を待っているときは、このようにお知らせします。'),
    silent,
  })
  const answer = followNotification(trying)
  trying.show()
  return answer.finally(() => noteAnswer(false))
}

/** The page of the computer's settings where notifications are turned on for an app. Linux has none that every desktop shares. */
export function openNotificationSettings(): void {
  if (process.platform === 'win32') openSystemPage('ms-settings:notifications')
  else if (process.platform === 'darwin') openSystemPage('x-apple.systempreferences:com.apple.Notifications-Settings.extension')
}
