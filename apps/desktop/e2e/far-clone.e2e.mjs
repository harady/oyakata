// End-to-end check of "Clone from URL…" into a folder on another machine (over SSH, or in WSL): git
// there makes the clone, how far it is shows, Cancel takes away what was made, what git says of a
// failure is shown, and the folder made is the one chosen. Hidden like layout.e2e.mjs.
//
//   pnpm build && pnpm e2e far-clone
//
// No network is used: git there is told of an `ssh` that runs the other end on the same machine.
// The machine is as in unixThere.mjs.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { mkdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { captureWindow } from './captureWindow.mjs'
import { closeApp, tempFolder } from './testData.mjs'
import { unixThere } from './unixThere.mjs'

const there = unixThere()
if (!there) process.exit(0)
const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const shotsDir = join(resolve(appDir, '../..'), '.scratch', 'e2e')
mkdirSync(shotsDir, { recursive: true })
const userData = tempFolder()

const folder = there.run('mktemp', '-d', `${there.home}/oyakata-clone-XXXXXX`)
const sh = (text) => there.run('sh', '-c', text)
there.write(`${folder}/source/hello.txt`, 'hello from there\n')
sh(`cd '${folder}/source' && git init -q -b main && git add . && git -c user.name=me -c user.email=me@example.com commit -qm first && git clone -q --bare . '${folder}/hello.git' && mkdir '${folder}/work'`)
// The other end, on the same machine. With a file named \`slow\` it says how far it is, and waits.
there.write(`${folder}/other-end`, `#!/bin/sh
# Asked first which ssh it is, with what it says thrown away.
[ "$1" = -G ] && exit 1
for last; do :; done
if [ -e '${folder}/slow' ]; then
  printf 'Receiving objects:  42%% (42/100)\\r' >&2
  while [ -e '${folder}/slow' ]; do sleep 0.2; done
fi
exec sh -c "$last"
`)
const before = sh('git config --global --get core.sshCommand || true')
there.run('git', 'config', '--global', 'core.sshCommand', `'${folder}/other-end'`)

let failed = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `  ${detail}`}`)
  if (!ok) failed++
}
const until = async (fn, ms = 20_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 150))) {
    try {
      if (await fn()) return true
    } catch {
      // Not there yet.
    }
  }
  return false
}

const app = await electron.launch({
  executablePath: createRequire(join(appDir, 'package.json'))('electron'),
  args: [appDir],
  env: { ...process.env, ...there.env, OYAKATA_USER_DATA: userData, CLAUDE_CONFIG_DIR: join(userData, 'claude-home'), OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: process.env.OYAKATA_E2E_LANGUAGE ?? 'en' },
})
try {
  const page = await app.firstWindow({ timeout: 40_000 })
  const shot = (name) => captureWindow(app, join(shotsDir, `far-clone-${name}.png`)).catch(() => {})
  await page.waitForSelector('.pane', { timeout: 40_000 })
  await page.getByRole('button', { name: 'New session', exact: true }).first().click()
  const draft = page.locator('.new-page')
  await draft.waitFor()
  const card = draft.getByRole('region', { name: 'Folder', exact: true })
  const chosen = () => card.getByRole('radio', { checked: true }).evaluateAll((all) => all.map((el) => el.title).join())
  const panel = draft.locator('.far-folder')
  const form = draft.locator('.clone-form')
  const said = () => form.innerText().catch(() => 'no form')
  const files = () => sh(`ls '${folder}/work'`)

  await card.getByRole('button', { name: /^Folder over SSH/ }).click()
  await panel.getByRole('radio', { name: new RegExp(`^${there.name.replaceAll('.', '\\.')}`) }).click()
  await panel.getByRole('button', { name: 'Connect', exact: true }).click()
  const agree = panel.getByRole('button', { name: 'Put them there and connect' })
  const path = panel.getByLabel(`Folder on ${there.name}`)
  // Another check may have put them there before.
  await until(async () => (await agree.isVisible()) || (await path.isVisible()), 90_000)
  if (await agree.isVisible()) await agree.click()
  await path.waitFor({ timeout: 240_000 })
  await path.fill(`${folder}/work`)
  await path.press('Enter')
  const use = panel.getByRole('button', { name: 'Use this folder' })
  await until(() => use.isEnabled(), 30_000)
  await shot('folder')
  await panel.getByRole('button', { name: 'Clone from URL…' }).click()
  const into = form.getByLabel('Put it in')
  check('the form has the folder there, and names its machine', await until(async () => (await into.inputValue()) === `${folder}/work` && (await said()).includes(`Folder on ${there.name}`)), await said())

  const address = form.getByLabel('Git address')
  const clone = form.getByRole('button', { name: 'Clone', exact: true })
  const source = (name) => `ssh://git@code.example${folder}/${name}.git`
  sh(`touch '${folder}/slow'`)
  await address.fill(source('hello'))
  await clone.click()
  check('how far git is there shows', await until(async () => /42%/.test(await said()), 60_000), await said())
  check('and nothing says a folder is to be chosen meanwhile', !(await draft.innerText()).includes('Choose a folder to start in.'))
  await shot('progress')
  check('the folder is being made there', files() === 'hello', files())
  await form.getByRole('button', { name: 'Cancel' }).click()
  check('Cancel takes away what was made', await until(async () => files() === '' && (await clone.isEnabled()), 30_000), `${files()} | ${await said()}`)
  sh(`rm '${folder}/slow'`)

  await address.fill(source('missing'))
  await clone.click()
  check('a clone that fails shows the words of git there', await until(async () => /not appear to be a git repository|does not exist|Could not read from remote/.test(await form.getByRole('alert').innerText()), 60_000), await said())
  check('and leaves nothing', files() === '', files())
  await shot('failed')

  await address.fill(source('hello'))
  await clone.click()
  check('cloned, the folder made there is chosen', await until(async () => (await chosen()) === there.place(`${folder}/work/hello`), 60_000), `${await chosen()} | ${await said()}`)
  check('with what is in the repository', sh(`cat '${folder}/work/hello/hello.txt'`) === 'hello from there')
  check('and the form is closed', (await form.count()) === 0)
  await shot('chosen')

  if (process.platform === 'win32') {
    // By the path Windows gives it, in the form of the folder list.
    sh(`rm -r '${folder}/work/hello'`)
    await card.getByRole('button', { name: 'Clone from URL…' }).click()
    await app.evaluate(({ dialog }, at) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [at] }) }, `\\\\wsl.localhost\\${there.name}${`${folder}/work`.replaceAll('/', '\\')}`)
    await form.getByRole('button', { name: 'Choose…' }).click()
    await address.fill(source('hello'))
    await clone.click()
    check('a folder in WSL given by its path in Windows is cloned into as well', await until(async () => files() === 'hello' && (await form.count()) === 0, 60_000), `${files()} | ${await said()}`)
  }
} finally {
  await closeApp(app)
  if (before) there.run('git', 'config', '--global', 'core.sshCommand', before)
  else there.run('git', 'config', '--global', '--unset', 'core.sshCommand')
  sh(`rm -r '${folder}'`)
}
console.log(failed ? `\n${failed} check(s) failed` : '\nAll passed')
process.exit(failed ? 1 : 0)
