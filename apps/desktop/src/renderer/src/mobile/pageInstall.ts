// Keeping the page on the phone's home screen as an app. Chrome says when it can install it
// (`beforeinstallprompt`), and is asked from a tap; an iPhone only adds it from Safari's Share menu.

import { useSyncExternalStore } from 'react'
import { loadItem, saveItem } from '../storage'
import { INSTALL_DISMISSED_KEY } from './phoneKeeps'

/** `prompt`: a button installs it; `share`: the person adds it from the Share menu; `none`: nothing to offer. */
export type InstallWay = 'prompt' | 'share' | 'none'

interface InstallPrompt extends Event {
  prompt(): Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

let asked: InstallPrompt | null = null
let installed = false
const listeners = new Set<() => void>()
const changed = () => listeners.forEach((l) => l())

/** Opened from the home screen: it is installed already. */
const standalone = () => matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true

// Said once, soon after the page opens: listened for as soon as this is loaded.
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault()
  asked = e as InstallPrompt
  changed()
})
window.addEventListener('appinstalled', () => {
  asked = null
  installed = true
  changed()
})

function installWay(): InstallWay {
  if (installed || standalone()) return 'none'
  if (asked) return 'prompt'
  return /iPhone|iPad|iPod/.test(navigator.userAgent) ? 'share' : 'none'
}

/** Asks the browser to install it (only from a tap); the browser's own question is shown once. */
export async function installApp(): Promise<void> {
  const prompt = asked
  if (!prompt) return
  asked = null
  await prompt.prompt()
  if ((await prompt.userChoice).outcome === 'accepted') installed = true
  changed()
}

/** Whether the person has put the offer away. */
const installDismissed = () => loadItem(INSTALL_DISMISSED_KEY) === '1'

export function dismissInstall(): void {
  saveItem(INSTALL_DISMISSED_KEY, '1')
  changed()
}

function onInstallChanged(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

// Read again once listened for: the browser may say it between the first drawing and that.
export const useInstallWay = () => useSyncExternalStore(onInstallChanged, installWay)
export const useInstallDismissed = () => useSyncExternalStore(onInstallChanged, installDismissed)
