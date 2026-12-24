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

let refused = false

/** Follows one until the computer has taken or refused it. Call it before `show()`. */
export function followNotification(notification: Notification): Promise<'sent' | 'failed'> {
  return new Promise((resolve) => {
    let timer = setTimeout(() => resolve('sent'), ANSWER_MS)
    notification.once('failed', () => {
      clearTimeout(timer)
      refused = true
      resolve('failed')
    })
    notification.once('show', () => {
      clearTimeout(timer)
      timer = setTimeout(() => {
        refused = false
        resolve('sent')
      }, SURE_MS)
    })
  })
}

/** A check gives the answer of the computer, since it shows nothing. */
const inCheck = () => (globalThis as { oyakataTestNotifying?: NotificationTest }).oyakataTestNotifying ?? 'sent'

export function notificationHealth(): NotificationHealth {
  if (hiddenWindow) return inCheck() === 'sent' ? 'ok' : inCheck() as NotificationHealth
  if (!Notification.isSupported()) return 'unsupported'
  return refused ? 'failed' : 'ok'
}

/** Kept until its answer, or it may be collected before. */
let trying: Notification | null = null

export async function sendTestNotification(silent: boolean): Promise<NotificationTest> {
  if (hiddenWindow) return inCheck()
  if (!Notification.isSupported()) return 'unsupported'
  trying = new Notification({
    title: 'Oyakata',
    body: say('This is how Oyakata tells you that an agent needs you.', 'エージェントが返事を待っているときは、このようにお知らせします。'),
    silent,
  })
  const answer = followNotification(trying)
  trying.show()
  return answer
}

/** The page of the computer's settings where notifications are turned on for an app. Linux has none that every desktop shares. */
export function openNotificationSettings(): void {
  if (process.platform === 'win32') openSystemPage('ms-settings:notifications')
  else if (process.platform === 'darwin') openSystemPage('x-apple.systempreferences:com.apple.Notifications-Settings.extension')
}
