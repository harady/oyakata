// Install, pressed by someone who has just installed Oyakata: the agent's own installer from its maker,
// then found, and on to the maker's sign-in screen. The real installers and the released files, on
// GitHub's fresh machines (.github/workflows/install-button.yml), with no account and no key.
// It ends with 1 when Oyakata is at fault, and with 2 when the maker's installer does not work outside Oyakata either.
//   AGENT=claude|codex  CHECK_ROOT=<a folder for pictures and data>  APP_EXE=<the installed app>
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { button, enter, missing, newSession, shots, terminal, until, vendor, withApp, worksOutside } from './installedWalk.mjs'

let installed = false
try {
  await withApp('installed', async (page) => {
    await newSession(page)
    assert(await missing(page), vendor.label + ' is on this machine before the check starts')
    await button(page, 'Install').click()
    await enter(page, 'install')
    // Until it says so, or is back at the prompt without having said so.
    let last = '', since = Date.now()
    await until(async () => {
      const now = await terminal(page)
      if (now !== last) { last = now; since = Date.now() }
      if (/\[y\/N\]:?\s*$/i.test(now)) { await page.keyboard.press('Enter'); await wait(2000) }
      return /installed successfully|successfully installed|installation complete/i.test(now) || (Date.now() - since > 8000 && /(^PS [^>]*>|[$%#])$/.test(now.split('\n').at(-1).trim()))
    }, 360)
    await wait(4000)
    console.log(await terminal(page))
    await page.screenshot({ path: join(shots, 'installer.png') })
    await newSession(page)
    if (await missing(page)) { await button(page, 'Check again').click(); await wait(9000) }
    assert(!await missing(page), vendor.label + ' is not found after its installer ended')
    installed = true
    console.log('ok found after Install')
  })
  await withApp('signing-in', async (page) => {
    await newSession(page)
    assert(!await missing(page), vendor.label + ' is not found after Oyakata was opened again')
    console.log('ok found after opening Oyakata again')
    await button(page, 'Sign in').click()
    await enter(page, 'sign-in')
    const reached = await until(async () => /Select login method|Choose the text style|auth\.openai\.com|Paste code|Let's get started|Browser didn't open/i.test(await terminal(page)), 40)
    console.log(await terminal(page))
    assert(reached, 'Sign in did not reach the sign-in screen of ' + vendor.label)
    console.log('ok Sign in reaches the sign-in screen of', vendor.label)
  })
} catch (error) {
  console.log('FAILED:', String(error?.message ?? error).slice(0, 900))
  if (!installed && !worksOutside()) {
    console.log('::error::The installer of ' + vendor.label + ' does not work outside Oyakata either: its maker\'s server, or a change in how it is installed.')
    process.exit(2)
  }
  console.log('::error::' + vendor.label + ': ' + String(error?.message ?? error).split('\n')[0].slice(0, 300))
  process.exit(1)
}
process.exit(0)
