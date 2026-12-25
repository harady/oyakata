// End-to-end check of the sidebar: the Workbenches section, the sessions
// grouped by project, and the group, sort and filter menu. Drives a build of the app
// with Playwright.
//
//   pnpm build && pnpm e2e
//
// Runs hidden like layout.e2e.mjs. Every session is a plain shell, so no
// agent is started.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { questionsOf } from './dialogs.mjs'
import { tempFolder } from './testData.mjs'
import { command, COMMAND, shownKeys } from './commandKey.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const repo = resolve(appDir, '../..')
const shotsDir = join(repo, '.scratch', 'e2e')
const userData = tempFolder()
mkdirSync(shotsDir, { recursive: true })
const electronPath = createRequire(join(appDir, 'package.json'))('electron')

// Two projects: the repository (two sessions) and the desktop app folder (one).
// "Zulu" was active most recently, so it leads its project, and its project leads.
const HOUR = 3600_000
const now = Date.now()
const shell = (id, title, cwd, createdAt, extra = {}) => ({ id, vendor: 'shell', cwd, title, createdAt, ...extra })
writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    sessions: [
      shell('s_alpha', 'Alpha', repo, now - 5 * HOUR),
      shell('s_zulu', 'Zulu', appDir, now - 4 * HOUR, { lastActiveAt: now - HOUR }),
      shell('s_beta', 'Beta', repo, now - 3 * HOUR),
    ],
    workbenches: [
      { id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: 's_alpha', tabs: ['s_alpha', 's_zulu'] } },
      { id: 'wb_review', name: 'Review', layout: { kind: 'pane', id: 'p_2', sessionId: 's_beta' } },
    ],
    activeWorkbenchId: 'wb_main',
  }),
)

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
}
const saved = () => JSON.parse(readFileSync(join(userData, 'state.json'), 'utf8'))
const settle = (page) => page.waitForTimeout(500)
const waitForSave = async (matches) => {
  for (const end = Date.now() + 10_000; Date.now() < end;) {
    try {
      if (matches(saved())) return true
    } catch (error) {
      // Replacing the saved file on Windows can briefly leave no file to read.
      if (error?.code !== 'ENOENT') throw error
    }
    await page.waitForTimeout(100)
  }
  return false
}

const app = await electron.launch({
  executablePath: electronPath,
  args: [appDir],
  env: { ...process.env, OYAKATA_USER_DATA: userData, CLAUDE_CONFIG_DIR: join(userData, 'claude-home'), OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en' },
})
const page = await app.firstWindow()
// The app's questions are answered in the page; a window of the system's would show on the
// user's screen, so none may open.
const questions = questionsOf(page)
let systemWindows = 0
page.on('dialog', (d) => {
  systemWindows++
  void d.accept()
})
const shot = async (name) => {
  const b64 = await app.evaluate(async ({ BrowserWindow }) => {
    const wc = BrowserWindow.getAllWindows()[0].webContents
    wc.invalidate()
    await new Promise((r) => setTimeout(r, 400))
    return (await wc.capturePage()).toPNG().toString('base64')
  })
  writeFileSync(join(shotsDir, name), Buffer.from(b64, 'base64'))
}
const sessionsSection = page.locator('section.side-section[aria-label="Sessions"]')
const workbenchSection = page.locator('section.side-section[aria-label="Workbenches"]')
const groupView = () =>
  sessionsSection.locator('section.project').evaluateAll((groups) =>
    groups.map((g) => `${g.querySelector('.project-name')?.textContent ?? ''}:${[...g.querySelectorAll('.s-title')].map((t) => t.textContent).join(',')}`).join(' | '),
  )
const openMenu = async () => {
  await sessionsSection.getByRole('button', { name: 'Filter and sort' }).click()
  const menu = page.getByRole('menu', { name: 'Filter and sort' })
  await menu.waitFor()
  return menu
}

try {
  await page.waitForSelector('.pane .xterm-rows')
  await settle(page)

  // Workbenches moved from the top bar to the sidebar.
  check('the top bar has no workbench chips', (await page.locator('.topbar .wb').count()) === 0)
  const wbNames = await workbenchSection.locator('.wb-name').allInnerTexts()
  check('the Workbenches section lists both', wbNames.join(',') === 'Main,Review', wbNames.join(','))
  check('the active one is marked', (await workbenchSection.locator('[aria-current="true"] .wb-name').innerText()) === 'Main')

  // A colour for each workbench; a session on screen is grey, and shows which workbenches it is open in.
  const wbColors = await workbenchSection.locator('.workbench .wb-dot').evaluateAll((dots) => dots.map((d) => d.getAttribute('data-color')))
  check('each workbench has its own colour, in the order they were made', wbColors.join(',') === 'orange,violet', wbColors.join(','))
  const listedRow = (title) => page.locator('.sidebar .sessions .session', { hasText: title })
  check('the session on screen in the pane in use is grey, one on screen only in another workbench is not', (await listedRow('Alpha').first().getAttribute('class')).includes('open focused') && !(await listedRow('Beta').first().getAttribute('class')).includes('open'))
  check('the top bar names the workbench this window shows, with its colour', (await page.locator('.topbar .window-workbench-name').innerText()) === 'Main' && (await page.locator('.topbar .window-workbench .wb-dot').getAttribute('data-color')) === 'orange')
  const band = page.locator('.window-band')
  check('a thin band along the window top edge has the colour of the workbench it shows', (await band.count()) === 1 && (await band.getAttribute('data-color')) === 'orange' && (await band.evaluate((el) => { const r = el.getBoundingClientRect(); return r.top === 0 && r.height >= 2 && r.height <= 4 && r.width === window.innerWidth && getComputedStyle(el).backgroundColor === 'rgb(245, 158, 11)' })))
  await shot('window-band.png')
  check('a tab behind another in the pane is not grey, but still shows its workbench dot', !(await listedRow('Zulu').first().getAttribute('class')).includes('open') && (await listedRow('Zulu').first().locator('.wb-dot').getAttribute('data-color')) === 'orange')
  check('a session shows the workbench it is open in as a dot of its colour', (await listedRow('Alpha').first().locator('.wb-dot').getAttribute('data-color')) === 'orange' && (await listedRow('Beta').first().locator('.wb-dot').getAttribute('data-color')) === 'violet')
  await workbenchSection.getByRole('button', { name: /Review/ }).click({ button: 'right' })
  await page.getByRole('radio', { name: '青緑' }).or(page.getByRole('radio', { name: 'teal' })).first().click()
  check('the workbench menu changes its colour', await waitForSave((state) => state.workbenches[1].color === 'teal'))
  check('and the dots follow', (await listedRow('Beta').first().locator('.wb-dot').getAttribute('data-color')) === 'teal')

  // Sessions grouped by project, the most recently active first.
  const defaultView = await groupView()
  check('sessions are grouped by project, last updated first', defaultView === 'desktop:Zulu | oyakata:Beta,Alpha', defaultView)
  await shot('sidebar-1-default.png')

  // Beta has no tab in Main. Zulu has one behind Alpha. Neither should come to the front.
  const selectedNames = async () => (await sessionsSection.locator('.session[aria-pressed="true"] .s-title').allTextContents()).join(',')
  const sameTabs = async () => await page.locator('.pane .tab').count() === 2 &&
    await page.locator('.pane .tab.on .tab-title').innerText() === 'Alpha'
  await listedRow('Beta').click({ modifiers: [COMMAND] })
  await listedRow('Zulu').click({ modifiers: [COMMAND] })
  check('Ctrl-click on ordinary sessions leaves the tabs and active session alone',
    await selectedNames() === 'Zulu,Beta' && await sameTabs())
  await listedRow('Zulu').click({ modifiers: [COMMAND] })
  check('Ctrl-click again removes just that row from the selection', await selectedNames() === 'Beta')
  await listedRow('Alpha').click({ modifiers: ['Shift'] })
  check('Shift-click selects the visible range across projects without changing tabs',
    await selectedNames() === 'Zulu,Beta,Alpha' && await sameTabs())
  await listedRow('Zulu').click({ modifiers: [COMMAND] })
  await listedRow('Beta').click({ button: 'right' })
  const removeSelected = page.getByRole('menuitem', { name: 'Remove 2 selected sessions…' })
  await removeSelected.waitFor()
  await shot('sidebar-1-selection.png')
  await questions.sayNoTo('Remove 2 selected sessions')
  await removeSelected.click()
  await questions.sayNoTo(null)
  check('canceling removal leaves the sessions and tabs as they were',
    (await questions.asked()).some((q) => q.startsWith('Remove 2 selected sessions?')) &&
    await groupView() === defaultView && await sameTabs())

  // Switch, rename, add and remove workbenches.
  // Switching to a workbench opens the projects it works in, and folds nothing; both are folded first here.
  const projectToggle = (name) => sessionsSection.locator('section.project', { has: page.locator('.project-name', { hasText: name }) }).locator('.project-toggle')
  await projectToggle('oyakata').click()
  await projectToggle('desktop').click()
  check('both projects are folded to start with', (await projectToggle('oyakata').getAttribute('aria-expanded')) === 'false' && (await projectToggle('desktop').getAttribute('aria-expanded')) === 'false')
  await workbenchSection.getByRole('button', { name: /Review/ }).click()
  await settle(page)
  check('switching to a workbench opens the folded project it works in', (await projectToggle('oyakata').getAttribute('aria-expanded')) === 'true')
  check('and leaves a folded project it has no session in', (await projectToggle('desktop').getAttribute('aria-expanded')) === 'false')
  await projectToggle('desktop').click()
  check('clicking a folded project opens it', (await projectToggle('desktop').getAttribute('aria-expanded')) === 'true')
  await settle(page)
  check('clicking a workbench switches to it', saved().activeWorkbenchId === 'wb_review')
  check('the pane shows its session', (await page.locator('.pane .tab.on .tab-title').innerText()) === 'Beta')
  // The project this workbench works in comes first (it has one session here, as the other has none);
  // in Main, one session each, the order stayed as it was.
  const reviewView = 'oyakata:Beta,Alpha | desktop:Zulu'
  check('switching to a workbench puts the project it works in first', (await groupView()) === reviewView, await groupView())
  await shot('sidebar-1b-project-first.png')
  await workbenchSection.getByRole('button', { name: /Main/ }).click()
  await settle(page)
  check('and back, the projects are as they were when each has the same number', (await groupView()) === defaultView, await groupView())
  await workbenchSection.getByRole('button', { name: /Review/ }).click()
  await settle(page)
  await workbenchSection.locator('.workbench', { hasText: 'Review' }).dblclick()
  await workbenchSection.locator('.wb-edit').fill('Code review')
  await workbenchSection.locator('.wb-edit').press('Enter')
  check('double-click renames a workbench', await waitForSave((state) => state.workbenches[1].name === 'Code review'))
  const reviewButton = workbenchSection.locator('.workbench', { hasText: 'Code review' })
  check('Enter returns focus to the renamed workbench', await reviewButton.evaluate((el) => document.activeElement === el))
  await page.keyboard.press('Shift+F10')
  await page.getByRole('menuitemradio', { name: /Rename/ }).press('Enter')
  await workbenchSection.locator('.wb-edit').fill('Discard this name')
  await page.keyboard.press('Escape')
  check('Escape keeps the old name and returns focus to the same workbench', await reviewButton.evaluate((el) => document.activeElement === el))
  // As it is when a session's news arrives at the same moment: another change of the app's state waits to be drawn as the name is taken.
  await workbenchSection.locator('.workbench', { hasText: 'Code review' }).dblclick()
  await workbenchSection.locator('.wb-edit').fill('Reviews of code')
  await workbenchSection.locator('.wb-edit').evaluate((input) => {
    input.closest('.workbench-list').querySelector('.workbench').click()
    input.blur()
  })
  check('a workbench is renamed while something else changes', await waitForSave((state) => state.workbenches[1].name === 'Reviews of code' && state.activeWorkbenchId === state.workbenches[0].id))
  check('and the window is still there', (await page.locator('.render-error').count()) === 0)
  await workbenchSection.locator('.workbench', { hasText: 'Reviews of code' }).dblclick()
  await workbenchSection.locator('.wb-edit').fill('Code review')
  await workbenchSection.locator('.wb-edit').press('Enter')
  await waitForSave((state) => state.workbenches[1].name === 'Code review' && state.activeWorkbenchId === state.workbenches[1].id)
  await workbenchSection.getByRole('button', { name: 'New workbench' }).click()
  await settle(page)
  check('＋ adds a workbench and switches to it', saved().workbenches.length === 3 && saved().activeWorkbenchId === saved().workbenches[2].id)
  await workbenchSection.locator('li', { hasText: 'Workbench 3' }).hover()
  await workbenchSection.getByRole('button', { name: 'Remove workbench Workbench 3' }).click()
  check('× removes a workbench', await waitForSave((state) => state.workbenches.length === 2))
  const asked = await questions.asked()
  check('it asked first, in the page, with no window of the system’s', asked.some((m) => m.includes('Workbench 3')) && systemWindows === 0, `${JSON.stringify(asked)} system windows: ${systemWindows}`)

  // Folding the Workbenches section keeps the current one in sight.
  await workbenchSection.locator('.section-toggle').click()
  check('a folded Workbenches section names the current one', (await workbenchSection.locator('.section-current').count()) === 1)
  await shot('sidebar-2-folded-workbenches.png')
  await workbenchSection.locator('.section-toggle').click()
  // Opened again, the list comes in with a short motion (opacity and position only).
  check('an opened list comes in with a short motion', (await workbenchSection.locator('.workbench-list').evaluate((el) => getComputedStyle(el).animationName)) === 'list-in')

  // The filter and sort menu. Review is the workbench in use here (it was renamed, and one added and removed).
  await workbenchSection.getByRole('button', { name: /Code review/ }).click()
  await settle(page)
  const switchedView = await groupView()
  let menu = await openMenu()
  check('Reset to default is off while the default is in use', await menu.getByRole('menuitem', { name: 'Reset to default' }).isDisabled())
  await shot('sidebar-3-menu.png')
  // Three parts: what shows, how the projects are ordered, how the sessions are. No grouping or direction to pick.
  const headings = await menu.locator('.menu-heading').allInnerTexts()
  check('the menu has three parts: Show, Projects and Sessions', headings.join(',') === 'Show,Projects,Sessions', headings.join(','))
  check('it offers no grouping, direction or pull request choice', (await menu.getByRole('menuitemradio', { name: /^(None|Date|Status|Folder|A to Z|Z to A|Newest first|Oldest first|Open for review)$/ }).count()) === 0)
  check('the projects are ordered by the workbench unless arranged', await menu.getByRole('menuitemradio', { name: 'Workbench first' }).getAttribute('aria-checked') === 'true')
  await menu.getByRole('menuitemradio', { name: 'Name' }).click()
  check('by name, the sessions go A to Z, and the workbench’s project stays first', (await groupView()) === 'oyakata:Alpha,Beta | desktop:Zulu', await groupView())
  await menu.getByRole('menuitemradio', { name: 'As arranged' }).click()
  check('as arranged, the projects go back to their own order', (await groupView()) === 'desktop:Zulu | oyakata:Alpha,Beta', await groupView())
  await menu.getByRole('menuitem', { name: 'Reset to default' }).click()
  check('Reset to default goes back to the workbench’s project first, last updated first', (await groupView()) === switchedView, await groupView())

  // All the projects folded at once, and opened again. One still open is enough for the menu to offer folding.
  const allToggles = () => sessionsSection.locator('section.project:not(.archived) .project-toggle').evaluateAll((all) => all.map((one) => one.getAttribute('aria-expanded')).join(','))
  await projectToggle('desktop').click()
  menu = await openMenu()
  await shot('sidebar-fold-all-menu.png')
  await menu.getByRole('menuitem', { name: 'Collapse all projects' }).click()
  check('the menu folds every project at once', (await allToggles()) === 'false,false', await allToggles())
  await shot('sidebar-fold-all.png')
  await page.reload()
  await page.waitForSelector('.pane .xterm-rows')
  check('and they stay folded after a reload', (await allToggles()) === 'false,false', await allToggles())
  menu = await openMenu()
  await menu.getByRole('menuitem', { name: 'Expand all projects' }).click()
  check('with all folded it opens them all', (await allToggles()) === 'true,true' && (await groupView()) === switchedView, await groupView())

  // The choice is remembered after a restart.
  menu = await openMenu()
  await menu.getByRole('menuitemradio', { name: 'Created' }).click()
  await page.keyboard.press('Escape')
  check('Escape closes the menu', (await page.getByRole('menu', { name: 'Filter and sort' }).count()) === 0)
  check('by creation, the newest session leads', (await groupView()) === 'oyakata:Beta,Alpha | desktop:Zulu', await groupView())
  await page.reload()
  await page.waitForSelector('.pane .xterm-rows')
  check('the group and sort choice comes back', (await groupView()) === 'oyakata:Beta,Alpha | desktop:Zulu', await groupView())

  menu = await openMenu()
  await menu.getByRole('menuitemradio', { name: 'Working', exact: true }).click()
  check('the active status is marked in the menu', (await menu.getByRole('menuitemradio', { name: 'Working', exact: true }).getAttribute('aria-checked')) === 'true')
  await shot('sidebar-5-status-menu.png')
  await page.keyboard.press('Escape')
  const clearFilter = sessionsSection.getByRole('button', { name: 'Clear status filter (Working)' })
  check('a filter with no matches leaves the panes open and can be cleared', (await groupView()) === '' &&
    (await sessionsSection.getByText('No sessions match this status.').isVisible()) &&
    (await page.locator('.pane .tab.on').count()) === 1 && (await clearFilter.isVisible()))
  await shot('sidebar-6-filtered.png')
  await page.keyboard.press(command('Control+Shift+J'))
  await page.getByRole('textbox', { name: 'Jump to a session' }).fill('Zulu')
  check('jump search still finds sessions hidden by the filter', (await page.getByRole('option', { name: /Zulu/ }).count()) === 1)
  await page.keyboard.press('Escape')
  await page.reload()
  await clearFilter.waitFor()
  check('the status filter survives a reload', (await groupView()) === '')
  await clearFilter.click()
  check('clearing the status filter restores sessions with the previous sort', (await groupView()) === 'oyakata:Beta,Alpha | desktop:Zulu', await groupView())

  menu = await openMenu()
  await menu.getByRole('menuitem', { name: 'Filter by project' }).click()
  const projects = page.getByRole('menu', { name: 'Filter by project' })
  await projects.getByRole('menuitemradio', { name: /^oyakata/ }).click()
  const clearProject = sessionsSection.getByRole('button', { name: 'Clear project filter (oyakata)' })
  check('the sidebar can show just one project', (await groupView()) === 'oyakata:Beta,Alpha' && await clearProject.isVisible())
  await shot('sidebar-7-project-filter.png')
  await page.reload()
  await clearProject.waitFor()
  check('the project filter survives a reload', (await groupView()) === 'oyakata:Beta,Alpha')
  await clearProject.click()
  check('clearing the project restores the other project', (await groupView()) === 'oyakata:Beta,Alpha | desktop:Zulu')

  const sessionRow = (title) => sessionsSection.getByRole('button', { name: new RegExp(`^${title}\\b`) })
  const sessionName = sessionsSection.getByRole('textbox', { name: 'Session name' })
  const activeTabTitle = () => page.locator('.pane .tab.on .tab-title').innerText()
  await workbenchSection.getByRole('button', { name: /^Main\b/ }).click()
  await sessionRow('Zulu').click()
  check('a single click shows the session without opening its name editor', (await activeTabTitle()) === 'Zulu' && (await sessionName.count()) === 0)

  await sessionRow('Beta').dispatchEvent('click', { detail: 2 })
  check('the second click does not run the show action', (await activeTabTitle()) === 'Zulu')
  const tabsBefore = await page.getByRole('tab').count()
  await sessionRow('Beta').dblclick()
  await sessionName.waitFor()
  check('double-click opens the inline editor with the current name selected', await sessionName.evaluate((input) =>
    document.activeElement === input && input.value === 'Beta' && input.selectionStart === 0 && input.selectionEnd === input.value.length,
  ))
  check('double-click adds only one session tab', (await activeTabTitle()) === 'Beta' && (await page.getByRole('tab').count()) === tabsBefore + 1)
  await shot('sidebar-4-session-rename.png')
  await sessionName.fill('Renamed Beta')
  await sessionName.press('Enter')
  const renamed = await waitForSave((state) => state.sessions.find((s) => s.id === 's_beta')?.title === 'Renamed Beta')
  check('Enter saves the name on the row, the tab and disk', renamed && (await sessionRow('Renamed Beta').count()) === 1 &&
    (await activeTabTitle()) === 'Renamed Beta')

  await sessionRow('Renamed Beta').dblclick()
  await sessionName.fill('Discard this name')
  await sessionName.press('Escape')
  check('Escape closes the editor and keeps the saved name', (await sessionName.count()) === 0 &&
    (await sessionRow('Renamed Beta').count()) === 1 && (await activeTabTitle()) === 'Renamed Beta')

  const projectHead = (name) => sessionsSection.getByRole('region', { name, exact: true }).locator('.project-head')
  await projectHead('desktop').dragTo(projectHead('oyakata'), { targetPosition: { x: 15, y: 2 } })
  const projectNames = () => sessionsSection.locator('.project-head .project-name').allTextContents()
  check('dragging a project header above another moves the whole group', (await projectNames()).join(',') === 'desktop,oyakata')
  await page.reload()
  await projectHead('desktop').waitFor()
  check('the manual project order survives a reload', (await projectNames()).join(',') === 'desktop,oyakata')
  await projectHead('desktop').locator('.project-toggle').press('Alt+ArrowDown')
  check('the keyboard moves a focused project header down', (await projectNames()).join(',') === 'oyakata,desktop')
  menu = await openMenu()
  await menu.getByRole('menuitem', { name: 'Reset to default' }).click()
  check('reset clears the manual project order', await page.evaluate(() => localStorage.getItem('oyakata.projectOrder') === '[]'))

  await sessionRow('Zulu').click({ modifiers: ['Alt'] })
  const shownTabs = () => page.locator('.pane .tab.on .tab-title').allInnerTexts()
  const focusedTab = () => page.locator('.pane.focused .tab.on .tab-title').innerText()
  check('Alt+click takes an existing tab out to the right of the focused pane', (await shownTabs()).join(',') === 'Renamed Beta,Zulu' && (await focusedTab()) === 'Zulu')
  await sessionRow('Renamed Beta').click({ modifiers: ['Alt'] })
  check('Alt+click focuses an already visible session without adding a pane', (await shownTabs()).join(',') === 'Renamed Beta,Zulu' && (await focusedTab()) === 'Renamed Beta')
  await sessionRow('Alpha').click({ button: 'right' })
  await page.getByRole('menu', { name: 'Session', exact: true }).getByText('Open in split view').click()
  check('the session menu can also open an existing session in a split', (await shownTabs()).join(',') === 'Renamed Beta,Alpha,Zulu' && (await focusedTab()) === 'Alpha')
  await sessionRow('Zulu').press('F2')
  await sessionName.waitFor()
  check('F2 edits the focused session without switching the tab', await sessionName.inputValue() === 'Zulu' &&
    await focusedTab() === 'Alpha')
  await sessionName.fill('Via keyboard')
  await sessionName.press('Enter')
  const keyboardRenamed = sessionRow('Via keyboard')
  check('finishing the keyboard rename puts focus back on its row', await keyboardRenamed.evaluate((el) => document.activeElement === el))
  await keyboardRenamed.press('F2')
  await sessionName.fill('Not saved')
  await sessionName.press('Escape')
  check('canceling the keyboard rename keeps the name and row focus', await keyboardRenamed.evaluate((el) => document.activeElement === el))
  for (const chord of ['Shift+F10', 'ContextMenu']) {
    await keyboardRenamed.press(chord)
    const rowMenu = page.getByRole('menu', { name: 'Session', exact: true })
    await rowMenu.waitFor()
    check(chord + ' opens the focused session menu', await rowMenu.getByRole('menuitemradio', { name: 'Rename…' }).evaluate(
      (item) => document.activeElement === item))
    await page.keyboard.press('ArrowDown')
    check('ArrowDown moves to the next item', await rowMenu.getByRole('menuitemradio', { name: /^Mark as/ }).evaluate(
      (item) => document.activeElement === item))
    await page.keyboard.press('ArrowUp')
    check('ArrowUp goes back to the first item', await rowMenu.getByRole('menuitemradio', { name: 'Rename…' }).evaluate(
      (item) => document.activeElement === item))
    await page.keyboard.press('Escape')
    check('closing the keyboard menu returns focus', await keyboardRenamed.evaluate((el) => document.activeElement === el))
  }
  await shot('sidebar-7-split.png')

  // Put two sessions away, then select them in the archive without opening either conversation.
  const putAway = async () => {
    await keyboardRenamed.click({ modifiers: [COMMAND] })
    await sessionRow('Renamed Beta').click({ modifiers: [COMMAND] })
    await keyboardRenamed.click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Archive 2 selected sessions' }).click()
  }
  await putAway()
  const archivedRows = sessionsSection.locator('.archived .session')
  await sessionsSection.locator('.archived .project-toggle').click()
  await archivedRows.last().waitFor()
  const beforeArchiveSelection = await shownTabs()
  const tabCount = await page.locator('.pane .tab').count()
  await shot('sidebar-archive.png')
  await archivedRows.first().click({ modifiers: [COMMAND] })
  await archivedRows.first().click({ modifiers: [COMMAND] })
  check('Ctrl-click toggles an archived row off again', await selectedNames() === '')
  await archivedRows.first().click({ modifiers: [COMMAND] })
  await archivedRows.last().click({ modifiers: ['Shift'] })
  check('Shift selects the archived range without opening a conversation or changing tabs',
    await sessionsSection.locator('.archived [aria-pressed="true"]').count() === 2 &&
    await page.locator('dialog[open]').count() === 0 && await page.locator('.pane .tab').count() === tabCount &&
    (await shownTabs()).join() === beforeArchiveSelection.join())
  await archivedRows.last().click({ button: 'right' })
  const archiveMenu = page.getByRole('menu', { name: 'Sessions', exact: true })
  await archiveMenu.waitFor()
  check('archived rows offer Unarchive and Remove together',
    (await archiveMenu.getByRole('menuitem').allTextContents()).join() === 'Unarchive,Remove 2 selected sessions…')
  await shot('sidebar-archive-selection.png')
  await archiveMenu.getByRole('menuitem', { name: 'Unarchive' }).click()
  check('both rows return without opening tabs or keeping the selection',
    await waitForSave((state) => state.sessions.length === 3 && state.sessions.every((s) => !s.archived && !s.archivedAt)) &&
    await keyboardRenamed.isVisible() && await sessionRow('Renamed Beta').isVisible() &&
    await selectedNames() === '' && await page.locator('.pane .tab').count() === tabCount)

  await putAway()
  await archivedRows.first().click({ modifiers: [COMMAND] })
  await archivedRows.last().click({ modifiers: [COMMAND] })
  await archivedRows.first().click({ button: 'right' })
  await archiveMenu.getByRole('menuitem', { name: 'Remove 2 selected sessions…' }).click()
  check('removing archived rows leaves the active session alone',
    await waitForSave((state) => state.sessions.length === 1 && state.sessions[0].id === 's_alpha'))

  // The way into the settings stays at the sidebar's foot, under lists too long for the window.
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(800, 500))
  const list = page.locator('.sidebar-list')
  const settingsRow = page.locator('.sidebar').getByRole('button', { name: 'Settings', exact: true })
  // As if there were more sessions than the window has room for.
  await list.evaluate((el) => { el.lastElementChild.style.marginBottom = '600px' })
  const place = async () => JSON.stringify(await settingsRow.boundingBox())
  await page.waitForFunction(() => innerHeight < 600)
  const atTop = await place()
  await list.evaluate((el) => el.scrollTo(0, el.scrollHeight))
  check('the lists scroll and the Settings row stays', (await list.evaluate((el) => el.scrollTop)) > 0 && (await place()) === atTop, `${atTop} -> ${await place()}`)
  check('it is at the foot of the sidebar, on top of nothing', await settingsRow.evaluate((el) => {
    const r = el.getBoundingClientRect()
    const side = document.querySelector('.sidebar').getBoundingClientRect()
    const lists = document.querySelector('.sidebar-list').getBoundingClientRect()
    return side.bottom - r.bottom >= 0 && side.bottom - r.bottom <= 8 && lists.bottom <= r.top && r.bottom <= innerHeight
  }))
  check('its tooltip names the shortcut', (await settingsRow.getAttribute('title')) === shownKeys('Settings (Ctrl+,)'), await settingsRow.getAttribute('title'))
  check('it is the only Settings button', (await page.getByRole('button', { name: 'Settings', exact: true }).count()) === 1)
  await shot('sidebar-8-foot.png')
  await settingsRow.click()
  const settings = page.getByRole('dialog', { name: 'Settings' })
  check('it opens the settings', await settings.waitFor({ timeout: 3000 }).then(() => true, () => false))
  await page.keyboard.press('Escape')
  await settings.waitFor({ state: 'detached' })
  check('closing them puts the keyboard back on the row', await settingsRow.evaluate((el) => document.activeElement === el))
} finally {
  await app.close().catch(() => {})
}

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
