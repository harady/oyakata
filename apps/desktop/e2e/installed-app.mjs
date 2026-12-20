// Starts an app that is already installed (not this repository's build) with Playwright, as a person's
// first start, and takes a picture of the first screen. Used by .github/workflows/mac-check.yml on a
// Mac to see that the released app opens; it is not one of the checks `pnpm e2e` runs.
//
//   node e2e/installed-app.mjs <path of the program inside the app> <folder for the picture>
//
// Runs hidden, on a temporary data folder, and ends the app before it finishes.

import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { _electron as electron } from 'playwright-core'
import { tempFolder } from './testData.mjs'

const [program, out] = process.argv.slice(2)
if (!program || !out) {
  console.error('Usage: node e2e/installed-app.mjs <program> <folder for the picture>')
  process.exit(2)
}
mkdirSync(out, { recursive: true })
const userData = tempFolder()
const app = await electron.launch({
  executablePath: resolve(program),
  env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en' },
})
let failed = 0
try {
  const page = await app.firstWindow()
  await page.waitForSelector('.pane', { timeout: 60_000 })
  console.log('PASS the first screen shows')
  const version = await app.evaluate(({ app: a }) => a.getVersion())
  console.log(`     version ${version}`)
  const b64 = await app.evaluate(async ({ BrowserWindow }) => {
    const wc = BrowserWindow.getAllWindows()[0].webContents
    wc.invalidate()
    await new Promise((r) => setTimeout(r, 600))
    return (await wc.capturePage()).toPNG().toString('base64')
  })
  writeFileSync(join(out, 'first-screen.png'), Buffer.from(b64, 'base64'))
  console.log('PASS took a picture of the first screen')
} catch (error) {
  failed = 1
  console.log(`FAIL ${error instanceof Error ? error.message : error}`)
} finally {
  await app.close().catch(() => {})
}
process.exit(failed)
