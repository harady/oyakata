import { vendorById, type VendorId } from '@oyakata/core'
import { canStart, isTestRun } from './hiddenRun.ts'

/** Only a definite false should block a start. Check the program afresh without running it. */
export function agentInstalled(vendor: VendorId, command: string, hidden = isTestRun()): boolean | null {
  if (vendor === 'shell' || !command || (hidden && command === vendorById(vendor).command)) return null
  return canStart(command)
}
