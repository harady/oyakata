// What this phone (or another computer with the page open) calls itself, for the list of paired
// devices on the computer: its model where the browser tells it (Chrome on Android, which no longer
// puts it in the userAgent), and the browser.

import { phoneFetch } from './bridge'

interface UserAgentData {
  getHighEntropyValues(hints: string[]): Promise<{ model?: string }>
}

const computerIn = (ua: string) => /Windows NT/.test(ua) ? 'Windows' : /Macintosh/.test(ua) ? 'Mac' : /Linux|CrOS/.test(ua) ? 'Linux' : undefined

export async function ownPhoneName(): Promise<string> {
  const ua = navigator.userAgent
  const data = (navigator as { userAgentData?: UserAgentData }).userAgentData
  const model = (await data?.getHighEntropyValues(['model']).catch(() => undefined))?.model?.trim()
  const device = model || (/iPhone|iPad|Android|Pixel|Galaxy/.exec(ua)?.[0] ?? computerIn(ua) ?? 'Phone')
  const browser = /CriOS|Chrome/.test(ua) ? 'Chrome' : /FxiOS|Firefox/.test(ua) ? 'Firefox' : /Safari/.test(ua) ? 'Safari' : ''
  return [device, browser].filter(Boolean).join(model ? ' · ' : ' ')
}

/** Says this phone's name to the computer; the name the computer keeps, or null (one too old to be told). */
export async function tellPhoneName(token: string, said: { own: string; given?: string }): Promise<string | null> {
  try {
    const res = await phoneFetch('/api/device', { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(said) })
    return res.ok ? (((await res.json()) as { name?: string }).name ?? null) : null
  } catch {
    return null
  }
}
