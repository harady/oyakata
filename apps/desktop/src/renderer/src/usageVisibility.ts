import { useSyncExternalStore } from 'react'
import { vendorsWith } from '@oyakata/core'

export const USAGE_VENDORS = vendorsWith('usage')
type UsageVendor = (typeof USAGE_VENDORS)[number]
const visibilityKey = (vendor: UsageVendor) => `oyakata.usageHidden.${vendor}`

function loadHidden(): readonly UsageVendor[] {
  try {
    return USAGE_VENDORS.filter((vendor) => localStorage.getItem(visibilityKey(vendor)) === 'true')
  } catch {
    return []
  }
}

let hidden = loadHidden()
const listeners = new Set<() => void>()

function publish(next: readonly UsageVendor[]) {
  hidden = next
  for (const listener of listeners) listener()
}

function onStorage(event: StorageEvent) {
  if (event.key === null || USAGE_VENDORS.some((vendor) => event.key === visibilityKey(vendor))) publish(loadHidden())
}

function subscribe(listener: () => void) {
  if (!listeners.size) window.addEventListener('storage', onStorage)
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
    if (!listeners.size) window.removeEventListener('storage', onStorage)
  }
}

const snapshot = () => hidden

export function useHiddenUsageVendors(): readonly UsageVendor[] {
  return useSyncExternalStore(subscribe, snapshot)
}

export function setUsageVisible(vendor: UsageVendor, visible: boolean): void {
  if (visible === !hidden.includes(vendor)) return
  try {
    if (visible) localStorage.removeItem(visibilityKey(vendor))
    else localStorage.setItem(visibilityKey(vendor), 'true')
  } catch {
    // Remembered for this window only.
  }
  publish(visible ? hidden.filter((entry) => entry !== vendor) : [...hidden, vendor])
}
