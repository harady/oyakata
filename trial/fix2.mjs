import { readFileSync, writeFileSync } from 'node:fs'
const f = 'apps/desktop/e2e/chat.e2e.mjs'
const raw = readFileSync(f, 'utf8')
const s = raw.replace(/\r\n/g, '\n')
const at = "  await browserPane.locator('.tab.on .tab-x').click({ timeout: 5000 })\n  await guide.waitFor({ timeout: 5000 })\n"
if (!s.includes(at)) throw new Error('no match')
const out = s.replace(at, at + `  // A tab pressed lends the message box the keyboard a moment later, and the first Enter in a box on loan
  // sends nothing (see typingToComposer.ts): with the tab gone, the box is pressed, which ends a loan.
  await browserPane.waitFor({ state: 'detached', timeout: 5000 })
  await box.click()
`)
writeFileSync(f, raw.includes('\r\n') ? out.replace(/\n/g, '\r\n') : out)
