// When an agent ends because it has no record of the conversation it was to resume. Claude Code
// deletes old ones (after 30 days, unless its `cleanupPeriodDays` says otherwise), and neither it
// nor Codex writes one before the first message.

import type { VendorId } from './index.ts'
import { isValidVendorSessionId } from './resume.ts'

/**
 * Whether an agent's own words, on its terminal's screen or as its chat ended, say that it found no
 * conversation of this ID (checked with Claude Code 2.1.353 and Codex 0.177.3). Claude Code says the
 * same of a record it may not read, so the record is looked for too before a person is told.
 */
export function saysNoConversation(vendor: VendorId, words: string, id: string): boolean {
  if (!isValidVendorSessionId(id)) return false
  // A terminal breaks a line where it reaches the edge, in the middle of a word too.
  const said = words.replace(/\s+/g, '')
  if (vendor === 'claude') return said.includes(`NoconversationfoundwithsessionID:${id}`)
  if (vendor !== 'codex') return false
  return (
    said.includes(`NosavedsessionfoundwithID${id}`) ||
    said.includes(`norolloutfoundforthreadid${id}`) ||
    // Its lists still name the file of one deleted since.
    new RegExp(`failedtoresolverolloutpath\`[^\`]*${id}[^\`]*\`:filedoesnotexist`).test(said)
  )
}
