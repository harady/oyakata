import { useSyncExternalStore } from 'react'
import { vendorsWith } from '@oyakata/core'
import { loadItem, saveItem } from './storage'

/** Those known well, and GitHub Copilot, whose CLI says its use of the month (see main's copilotUsage.ts). */
export const USAGE_VENDORS = [...vendorsWith('usage'), 'copilot'] as const
type UsageVendor = (typeof USAGE_VENDORS)[number]
const visibilityKey = (vendor: UsageVendor) => `oyakata.usageHidden.${vendor}`

function loadHidden(): readonly UsageVendor[] {
  return USAGE_VENDORS.filter((vendor) => loadItem(visibilityKey(vendor)) === 'true')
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
  saveItem(visibilityKey(vendor), visible ? null : 'true')
  publish(visible ? hidden.filter((entry) => entry !== vendor) : [...hidden, vendor])
}
