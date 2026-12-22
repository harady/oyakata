// End-to-end check of a project's heading in the sidebar: it can be pinned (it goes to the top) and archived
// (it leaves the list and is listed under Archived, to be brought back from there). A project with a session
// that runs is not archived, and says why. A session started in an archived project brings it back.
//
//   pnpm build && pnpm e2e sidebar-projects
//
// Runs hidden like layout.e2e.mjs. Every session is a plain shell, so no agent is started.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const userData = tempFolder()
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const folders = Object.fromEntries(['alpha', 'beta', 'gamma'].map((name) => [name, join(userData, 'work', name)]))
for (const folder of Object.values(folders)) mkdirSync(folder, { recursive: true })

const now = Date.now()
const shell = (id, title, cwd) => ({ id, vendor: 'shell', cwd, title, createdAt: now - 60_000, lastActiveAt: now - 60_000 })
writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    sessions: [shell('s_a', 'In alpha', folders.alpha), shell('s_b', 'In beta', folders.beta), shell('s_g', 'In gamma', folders.gamma)],
    workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: 's_a' } }],
    activeWorkbenchId: 'wb_main',
  }),
)

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
}

const app = await electron.launch({
  executablePath: electronPath,
  args: [appDir],
  env: { ...process.env, OYAKATA_USER_DATA: userData, CLAUDE_CONFIG_DIR: join(userData, 'claude-home'), OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en' },
})
const page = await app.firstWindow()
const section = page.locator('section.side-section[aria-label="Sessions"]')
const headings = async () => (await section.locator('section.project:not(.archived) .project-head .project-name').allInnerTexts()).join(',')
const head = (name) => section.locator('section.project:not(.archived) .project-head', { has: page.getByText(name, { exact: true }) })
const archivedSection = section.locator('section.project.archived')
const until = async (matches) => {
  for (const end = Date.now() + 10_000; Date.now() < end;) {
    if (await Promise.resolve(matches()).catch(() => false)) return true
    await page.waitForTimeout(100)
  }
  return false
}
const menuOf = (name) => page.getByRole('menu', { name, exact: true })

try {
  await page.waitForSelector('.pane .xterm-rows')
  check('the three projects are listed', await until(async () => (await headings()).split(',').length === 3), await headings())
  const before = await headings()
  const marks = await head('gamma').locator('svg').count()

  await head('gamma').click({ button: 'right' })
  await menuOf('gamma').getByRole('menuitem', { name: 'Pin to the top', exact: true }).click()
  check('a pinned project goes to the top', await until(async () => (await headings()).split(',')[0] === 'gamma'), await headings())
  check('and shows it is pinned', await until(async () => (await head('gamma').locator('svg').count()) > marks))

  await page.reload()
  await page.waitForSelector('.pane .xterm-rows')
  check('it stays at the top after the window loads again', await until(async () => (await headings()).split(',')[0] === 'gamma'), await headings())

  await head('gamma').click({ button: 'right' })
  await menuOf('gamma').getByRole('menuitem', { name: 'Unpin', exact: true }).click()
  check('Unpin puts it back in its place', await until(async () => (await headings()) === before), await headings())

  // Project settings, from the project's menu, open the repository preferences at that project.
  await head('beta').click({ button: 'right' })
  await menuOf('beta').getByRole('menuitem', { name: 'Project settings', exact: true }).click()
  const pickedProject = page.locator('.settings').getByRole('combobox', { name: 'Project', exact: true })
  check('Project settings opens that project’s repository preferences', await until(async () => (await pickedProject.evaluate((el) => el.selectedOptions[0]?.textContent).catch(() => '')) === 'beta'))
  await page.keyboard.press('Escape')

  // A project's mark can be letters or an emoji, without moving the name or the rows.
  const settings = page.locator('.settings')
  const chooseMark = async (act) => {
    await page.getByRole('button', { name: 'Settings', exact: true }).first().click()
    await settings.getByRole('searchbox', { name: 'Search settings' }).fill('Sidebar badge')
    await settings.getByRole('button', { name: /Repository preferences/ }).click()
    await settings.getByRole('combobox', { name: 'Project', exact: true }).selectOption({ label: 'gamma' })
    await act()
    await page.keyboard.press('Escape')
  }
  const mark = head('gamma').locator('.project-badge')
  const places = async () => {
    const name = await head('gamma').locator('.project-name').boundingBox()
    const row = await head('gamma').boundingBox()
    return `${name.x},${row.height}`
  }
  await chooseMark(() => settings.getByRole('combobox', { name: 'Sidebar badge' }).selectOption('square'))
  const withShape = await places()
  await chooseMark(() => settings.getByRole('combobox', { name: 'Sidebar badge' }).selectOption('text'))
  check('a mark in letters starts as the project’s initial', await until(async () => (await mark.innerText()) === 'G'))
  check('with the name and the row where a shape left them', (await places()) === withShape, `${await places()} / ${withShape}`)
  await chooseMark(() => settings.getByRole('textbox', { name: 'Letters or emoji' }).fill('🚀 rocket'))
  check('an emoji typed there is shown alone', await until(async () => (await mark.innerText()) === '🚀'), await mark.innerText())
  check('in the same place', (await places()) === withShape, `${await places()} / ${withShape}`)
  await chooseMark(() => settings.getByRole('combobox', { name: 'Sidebar badge' }).selectOption(''))

  await head('beta').click({ button: 'right' })
  await menuOf('beta').getByRole('menuitem', { name: 'Archive', exact: true }).click()
  check('an archived project leaves the list', await until(async () => !(await headings()).split(',').includes('beta')), await headings())
  check('and is listed under Archived', await until(async () => (await archivedSection.count()) === 1))
  await archivedSection.locator('button.project-toggle').click()
  const archivedRow = archivedSection.locator('button.archived-project', { has: page.getByText('beta', { exact: true }) })
  check('its row is there, with the way back', await until(async () => (await archivedRow.count()) === 1))

  await page.reload()
  await page.waitForSelector('.pane .xterm-rows')
  check('it stays archived after the window loads again', await until(async () => !(await headings()).split(',').includes('beta')), await headings())

  await archivedRow.click()
  check('a click on its row brings the project back', await until(async () => (await headings()).split(',').includes('beta')), await headings())

  await head('alpha').click({ button: 'right' })
  await menuOf('alpha').getByRole('menuitem', { name: 'Archive', exact: true }).click()
  check('a project with a session that runs is not archived', await until(async () => (await headings()).split(',').includes('alpha')), await headings())
  check('and says why', await until(async () => (await section.getByText('Not archived: alpha has sessions running', { exact: false }).count()) === 1))
} finally {
  await app.close().catch(() => {})
}

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
