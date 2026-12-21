// End-to-end check of "Clone from URL…" in the New session page's folder list: a bad address is
// refused before git runs (no option, no other scheme), a clone that fails shows git's own words and
// leaves nothing behind, and a folder that is there already stops it. No network is used: the address
// points at a port nothing listens on. Drives a build of the app with Playwright, hidden.
//
//   pnpm build && node e2e/clone-from-url.e2e.mjs

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const repo = resolve(appDir, '../..')
const shotsDir = join(repo, '.scratch', 'e2e')
mkdirSync(shotsDir, { recursive: true })
const userData = tempFolder()
const place = join(userData, 'place')
mkdirSync(place)
const electronPath = createRequire(join(appDir, 'package.json'))('electron')

const standIn = join(userData, 'stand-in.mjs')
writeFileSync(standIn, `if (process.argv.includes('--version')) console.log('stand-in 1.2.3')\nelse process.stdin.resume()\n`)
writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    chosenPermissions: true,
    sessions: [],
    workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: null } }],
    activeWorkbenchId: 'wb_main',
    settings: { commands: { claude: `node "${standIn}"` } },
  }),
)

let failed = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `  ${detail}`}`)
  if (!ok) failed++
}
const until = async (fn, ms = 20000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 150))) {
    try {
      if (await fn()) return true
    } catch {
      // Not there yet.
    }
  }
  return false
}

const env = { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en' }
const app = await electron.launch({ executablePath: electronPath, args: [appDir], env })
try {
  const page = await app.firstWindow()
  await page.waitForSelector('.pane', { timeout: 40000 })
  await page.getByRole('button', { name: 'New session', exact: true }).click()
  const draft = page.locator('.new-page')
  await draft.waitFor()
  await draft.getByRole('radio', { name: /^Claude/ }).click()
  check('the form is not there until asked for', await draft.getByLabel('Git address').count() === 0)
  await draft.getByRole('button', { name: 'Clone from URL…' }).click()
  const address = draft.getByLabel('Git address')
  const into = draft.getByLabel('Put it in')
  const clone = draft.getByRole('button', { name: 'Clone', exact: true })
  await address.waitFor()
  check('the address field has the focus', await until(() => address.evaluate((el) => el === document.activeElement)))
  await into.fill(place)
  check('nothing to clone yet: the button waits', await clone.isDisabled())

  for (const [text, words] of [['--upload-pack=calc', /not a Git address/], ['http://example.com/o/r.git', /Only https and ssh/], ['ext::sh -c calc', /Only https and ssh|not a Git address/]]) {
    await address.fill(text)
    check(`"${text}" is refused where it is typed`, await draft.locator('.clone-problem').innerText().then((s) => words.test(s)).catch(() => false) && await clone.isDisabled())
  }

  await address.fill('https://user:secret@127.0.0.1:1/owner/app.git')
  await clone.click()
  check('a clone that fails shows git\'s words', await until(() => draft.locator('.clone-error').isVisible()), '')
  const said = await draft.locator('.clone-error').innerText().catch(() => '')
  check('the password in the address is not shown', !/secret/.test(said) && !/secret/.test(await draft.innerText()), said)
  check('nor is it left in the address field', !/secret/.test(await address.inputValue()) && !/secret/.test(await into.inputValue()), await address.inputValue())
  check('no folder is left behind', readdirSync(place).length === 0, readdirSync(place).join(','))
  check('the form is open to try again', await address.isEnabled() && await clone.isEnabled())
  await page.screenshot({ path: join(shotsDir, 'clone-from-url-failed.png') })

  mkdirSync(join(place, 'app'))
  writeFileSync(join(place, 'app', 'mine.txt'), 'mine')
  await clone.click()
  check('a name that is there already stops it', await until(async () => /there already/.test(await draft.locator('.clone-error').innerText().catch(() => ''))))
  check('and what is there is not touched', existsSync(join(place, 'app', 'mine.txt')))

  await address.press('Escape')
  check('Escape closes the form', await until(async () => (await draft.getByLabel('Git address').count()) === 0))
} finally {
  await app.close().catch(() => {})
}
console.log(failed ? `${failed} FAILED` : 'all passed')
process.exit(failed ? 1 : 0)
