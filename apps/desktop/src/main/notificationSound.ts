// The notification sounds the person can choose in place of the computer's own. They are made
// here from plain tones (no sound files), and played by a page of their own that no window shows:
// the app's pages are let go some time after their window is closed to the icon.

import { WebContentsView } from 'electron'
import { isNotificationSound, type NotificationSound } from '@oyakata/core'
import { appState } from './appState'
import { hiddenWindow } from './mainContext'

/** Each tone: its pitch in Hz, when it starts and how long it rings, in seconds, and its wave. */
const TONES: Record<NotificationSound, [hz: number, at: number, length: number, wave: OscillatorType][]> = {
  'two-tone': [[660, 0, 0.18, 'sine'], [880, 0.16, 0.28, 'sine']],
  ding: [[1320, 0, 0.7, 'sine'], [2640, 0, 0.35, 'sine']],
  blip: [[990, 0, 0.09, 'square']],
  bong: [[220, 0, 0.8, 'triangle'], [330, 0, 0.5, 'sine']],
}

/** Run in that page: resolves once the last tone has ended. */
const PLAY = `(tones, volume) => new Promise((done) => {
  const context = new AudioContext()
  const master = context.createGain()
  master.gain.value = volume * 0.3
  master.connect(context.destination)
  let end = 0
  for (const [hz, at, length, wave] of tones) {
    const tone = context.createOscillator()
    const fade = context.createGain()
    tone.type = wave
    tone.frequency.value = hz
    const start = context.currentTime + at
    fade.gain.setValueAtTime(0, start)
    fade.gain.linearRampToValueAtTime(1, start + 0.01)
    fade.gain.exponentialRampToValueAtTime(0.001, start + length)
    tone.connect(fade).connect(master)
    tone.start(start)
    tone.stop(start + length)
    end = Math.max(end, at + length)
  }
  setTimeout(() => void context.close().then(() => done(true)), end * 1000 + 100)
})`

/** How long the page is kept after its last sound, for the next one. */
const KEPT_MS = 5000

// A view that is put in no window: it is not counted among the app's windows.
let player: { view: WebContentsView; ready: Promise<void> } | null = null
let letGo: ReturnType<typeof setTimeout> | undefined
/** Sounds still being played: the page is let go only when there is none. */
let playing = 0

async function play(sound: NotificationSound, volume: number): Promise<void> {
  clearTimeout(letGo)
  if (!player || player.view.webContents.isDestroyed()) {
    const view = new WebContentsView({ webPreferences: { backgroundThrottling: false } })
    // A test run plays it without a sound.
    if (hiddenWindow) view.webContents.setAudioMuted(true)
    player = { view, ready: view.webContents.loadURL('about:blank') }
  }
  const { view, ready } = player
  playing++
  try {
    await ready
    await view.webContents.executeJavaScript(`(${PLAY})(${JSON.stringify(TONES[sound])}, ${volume / 100})`, true)
    if (hiddenWindow) {
      const tested = globalThis as { oyakataTestPlayedSounds?: unknown[] }
      tested.oyakataTestPlayedSounds = [...(tested.oyakataTestPlayedSounds ?? []), { sound, volume }]
    }
  } finally {
    playing--
    clearTimeout(letGo)
    if (!playing) {
      letGo = setTimeout(() => {
        if (player?.view === view) player = null
        if (!view.webContents.isDestroyed()) view.webContents.close()
      }, KEPT_MS)
    }
  }
}

/** Plays a sound at a volume in percent, to try it in the settings or for a notification. */
export function playSound(sound: unknown, volume: unknown): void {
  if (!isNotificationSound(sound)) return
  const percent = typeof volume === 'number' && volume >= 0 && volume <= 100 ? volume : 100
  void play(sound, percent).catch((error) => console.error('The notification sound could not be played', error))
}

/** Plays the chosen sound. False when the computer's own is chosen, and it is for the caller to make. */
export function playChosenSound(): boolean {
  const settings = (appState() as { settings?: { notificationSound?: unknown; notificationVolume?: unknown } } | null)?.settings
  if (!isNotificationSound(settings?.notificationSound)) return false
  playSound(settings.notificationSound, settings.notificationVolume)
  return true
}
