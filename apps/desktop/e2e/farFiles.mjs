// Sees that the Files panel shows the folder of the session shown, which is on another machine, that
// its files open and are saved, made, renamed and deleted there, and that nothing is offered that
// opens a program here; and that a file is downloaded from there.
// Used by the checks of each kind of machine, after changedRepository made the folder's repository.

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tempFolder } from './testData.mjs'

/** Says something of a file to the stand-in for an agent, which says it again: its reply names the file. */
/** `place`: the session's folder, as the app names it. */
export async function nameFileInChat(page, check, until, app, place) {
  const box = page.locator('.composer textarea')
  await until(() => box.isEnabled(), 60_000)
  await box.fill('look at `./a.txt` and `./none.txt`')
  await box.press('Enter')
  check('a file there that a reply names is a link', await until(async () => (await fileLinks(page).count()) > 0, 60_000), (await page.locator('.pane .chat').first().innerText().catch(() => '')).slice(-600))
  check('one that is not there is none', (await page.locator('.pane .chat .file-link').filter({ hasText: 'none.txt' }).count()) === 0)
  await until(() => box.isEnabled(), 60_000)
  await box.fill('see @new')
  const offered = page.locator('.picker').getByRole('option')
  check('@ finds a file there by its name', await until(async () => (await offered.allInnerTexts()).some((row) => row.includes('new.txt')), 30_000), (await page.locator('.pane').first().innerText().catch(() => '')).slice(-600))
  await page.keyboard.press('Escape')
  await box.fill('')
  // While the agent runs: a chat whose agent has ended takes no files.
  await fileLinks(page).last().click({ button: 'right' })
  await page.locator('.link-menu .menu-item').filter({ hasText: /^Attach to chat/ }).click()
  check('attached from its menu, the message names the file by where it is there', await until(async () => (await box.inputValue()).trim() === '@a.txt'), await box.inputValue())
  await page.waitForTimeout(1000)
  check('and no list of files is left open over it', (await page.locator('.picker').count()) === 0)
  await box.fill('')
  const { opened, forget } = openedBy(app)
  await forget()
  await fileLinks(page).last().click({ button: 'right' })
  await page.locator('.link-menu .menu-item').filter({ hasText: /^Open in VS Code$/ }).click()
  check('named with ./, it opens in VS Code by where it is there', await until(async () => (await opened())?.path === `${addressOf(place)}/a.txt:1`), JSON.stringify(await opened()))
  await forget()
}
const fileLinks = (page) => page.locator('.pane .chat .file-link').filter({ hasText: 'a.txt' })

/** Opens a file there by its name (Ctrl+P), and by words in it (Ctrl+Shift+F). */
async function findFilesThere(page, check, until, lines) {
  const key = (keys) => page.keyboard.press(process.platform === 'darwin' ? keys.replace('Control', 'Meta') : keys)
  const palette = page.locator('.quick-open')
  await key('Control+p')
  await palette.getByRole('textbox').fill('guide')
  const named = palette.getByRole('option').filter({ hasText: 'guide.md' })
  check('a file there is found by its name', await until(async () => (await named.count()) === 1, 30_000), await palette.innerText().catch(() => 'no palette'))
  await page.keyboard.press('Escape')
  await key('Control+Shift+F')
  await palette.getByRole('textbox').fill('made after the')
  await page.keyboard.press('Enter')
  const hit = palette.getByRole('option').filter({ hasText: 'later.txt:1' })
  check('and by words in it', await until(async () => (await hit.count()) === 1, 30_000), await palette.innerText().catch(() => 'no palette'))
  await hit.first().click()
  check('which opens it', await until(async () => /made after the list was read/.test(await lines()), 30_000), await lines().catch(() => ''))
}

/** Where the next download goes: no one is there to pick in the system's window. */
export const downloadTo = (app, path) => app.evaluate((_electron, to) => { process.env.OYAKATA_SAVE_COPY_TO = to }, path)

/** What the app would have opened outside, and the path in Windows of a folder in WSL. */
const openedBy = (app) => ({
  opened: () => app.evaluate(() => globalThis.oyakataTestOpened ?? null),
  forget: () => app.evaluate(() => { globalThis.oyakataTestOpened = undefined }),
})
/** The address VS Code opens what is there by. */
const addressOf = (place) => {
  const machine = place.replace(/^wsl:\/\//, 'wsl%2B').replace(/^ssh:\/\//, 'ssh-remote%2B').split('/')
  return `vscode://vscode-remote/${[machine[0], ...machine.slice(1).map(encodeURIComponent)].join('/')}`
}
const pathInWindows = (place) => {
  const wsl = /^wsl:\/\/([^/]+)(.*)$/.exec(place)
  return wsl && `\\\\wsl.localhost\\${wsl[1]}${wsl[2].replaceAll('/', '\\')}`
}

/** The session's folder there, opened by the programs of this computer that get to it. */
async function openFolderFromHere(page, check, until, app, place) {
  const inWindows = pathInWindows(place)
  const { opened, forget } = openedBy(app)
  const menu = page.locator('.session-menu')
  const open = async () => {
    await forget()
    await page.locator('.sidebar .session').first().click({ button: 'right' })
    await menu.waitFor()
    await menu.getByRole('menuitem', { name: 'Open in', exact: true }).waitFor({ timeout: 10_000 })
  }
  await open()
  const files = menu.locator('.mi-label').filter({ hasText: /^(File Explorer|Finder|File manager)$/ })
  if (inWindows) {
    await files.click()
    check('File Explorer opens the folder there by the path Windows gives it', await until(async () => (await opened())?.path === inWindows, 30_000), JSON.stringify(await opened()))
    await open()
  } else check('File Explorer, which gets to no folder over SSH, is not offered', (await files.count()) === 0, (await menu.innerText()))
  await menu.getByRole('menuitem', { name: 'Open in', exact: true }).hover()
  await page.locator('.menu-item').filter({ hasText: /^VS Code$/ }).click()
  const address = `${addressOf(place)}?windowId=_blank`
  check('VS Code opens it by the machine it is on', await until(async () => (await opened())?.path === address, 30_000), `${JSON.stringify(await opened())} for ${address}`)
  await forget()
}

/** The folder's own menu, at the foot of a chat. */
async function folderMenuAtFoot(page, check, until, app, place) {
  const inWindows = pathInWindows(place)
  const { opened, forget } = openedBy(app)
  const chip = page.locator('.pane .pane-location .loc-folder').first()
  const reveal = page.locator('.mi-label').filter({ hasText: /^(Reveal in|Open containing folder)/ })
  const copy = page.locator('.mi-label').filter({ hasText: /^Copy path$/ })
  await forget()
  await chip.click()
  await copy.waitFor()
  if (inWindows) {
    await reveal.click()
    check('the foot of the chat shows the folder in File Explorer', await until(async () => (await opened())?.path === inWindows, 30_000), JSON.stringify(await opened()))
    await chip.click()
  } else check('the foot of the chat offers no File Explorer over SSH', (await reveal.count()) === 0)
  await copy.click()
  const own = place.replace(/^[a-z]+:\/\/[^/]+/, '').replace(/^\/(?=[A-Z]:)/, '')
  const copied = () => app.evaluate(() => globalThis.oyakataTestClipboard)
  check('Copy path there copies the path it has on its machine', await until(async () => (await copied()) === own), `${await copied()} for ${own}`)
  await forget()
}

/** `write`: a file in the folder there, in a folder of it made when it is not there yet. `place`: the folder, as the app names it. */
export async function checkFilesThere(page, check, until, { app, write, place, chat = false, shot = async () => {} }) {
  // Committed by now in the check of the changes there (farChanges.mjs), so changed once more.
  write('a.txt', 'one\ntwo é\nmore\n')
  write('picture.svg', '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><rect width="40" height="40" fill="teal"/></svg>\n')
  write('large.png', 'not one the viewer takes\n'.repeat(360_000))
  write('docs/guide.md', 'See [the first file](../a.txt).\n')
  write('binary.dat', 'a\0b')
  write('long.log', 'a line of a log\n'.repeat(350_000))
  const side = page.locator('.right-side')
  const editor = page.locator('.pane .file-editor')
  const lines = async () => (await editor.locator('.view-lines').innerText()).replace(/\u00a0/g, ' ')
  const row = (path) => side.locator(`[data-path="${path}"]`)
  const text = async () => (await side.innerText().catch(() => '')).slice(0, 800)

  if (chat) {
    await folderMenuAtFoot(page, check, until, app, place)
    check('the link is there in the conversation as it is read again', await until(async () => (await fileLinks(page).count()) > 0, 60_000), (await page.locator('.pane .chat').first().innerText().catch(() => '')).slice(-600))
    await fileLinks(page).last().click()
    check('the link opens the file in the editor', await until(async () => /two é/.test(await lines()), 30_000), (await page.locator('.pane').first().innerText().catch(() => '')).slice(0, 600))
  }
  if (!(await side.isVisible())) await page.locator('.side-toggle').click()
  await side.getByRole('tab', { name: 'Files' }).click()
  check('the files there are listed', await until(async () => (await row('a.txt').isVisible()) && (await row('new.txt').isVisible()), 30_000), await text())
  check('with what git there says of them', await until(async () => (await row('a.txt').locator('.file-mark').innerText()) === 'M' && (await row('new.txt').locator('.file-mark').innerText()) === 'U', 30_000), await text())
  check('it says whose files they are', /These files are on .+\./.test(await text()), await text())
  await openFolderFromHere(page, check, until, app, place)

  await row('a.txt').dblclick()
  check('a file opens in the editor', await until(async () => /two é/.test(await lines()), 30_000), await editor.innerText().catch(() => 'no editor'))
  const onDisk = () => page.evaluate(async (at) => (await window.oyakata.readTextFile(`${at}/a.txt`)).text, place)
  await editor.locator('.view-lines').click()
  await page.keyboard.press('Control+End')
  await page.keyboard.type('typed here é')
  check('what is typed is saved there', await until(async () => /^one\ntwo é\nmore\ntyped here é\n?$/.test(await onDisk()), 20_000), JSON.stringify(await onDisk()))
  const kept = editor.getByText('This file was changed on disk. Your edits are kept here until you choose.')
  await page.keyboard.type(' and more')
  write('a.txt', 'the agent wrote this\n')
  check('what the agent wrote meanwhile is not written over', (await until(() => kept.isVisible(), 30_000)) && (await onDisk()) === 'the agent wrote this\n' && /and more/.test(await lines()), JSON.stringify([await onDisk(), await lines()]))
  await shot('files-changed')
  await editor.getByRole('button', { name: 'Keep my edits (overwrite)' }).click()
  check('until the person says so', (await until(async () => /typed here é and more/.test(await onDisk()), 20_000)) && (await until(async () => !(await kept.isVisible()))), JSON.stringify(await onDisk()))
  await shot('files')

  write('a.txt', 'one\ntwo é\nthree\n')
  write('later.txt', 'made after the list was read\n')
  check('a file made there meanwhile shows', await until(() => row('later.txt').isVisible(), 30_000), await text())
  check('and the open one shows what was written', await until(async () => /three/.test(await lines()), 30_000), await lines().catch(() => ''))

  await findFilesThere(page, check, until, lines)
  await row('a.txt').dblclick()
  await until(async () => /three/.test(await lines()), 30_000)

  await row('a.txt').click({ button: 'right' })
  const menu = page.locator('.link-menu')
  await menu.waitFor()
  const items = (await menu.locator('.menu-item').allInnerTexts()).map((item) => item.split('\n')[0])
  check('its menu opens it, copies its path and downloads it', ['Open file', 'Copy path', 'Copy relative path', 'Copy file name', 'Download…'].every((item) => items.includes(item)), items.join())
  const editors = items.filter((item) => item.startsWith('Open in '))
  check('it offers the editors that get to it there', editors.includes('Open in VS Code') && editors.every((item) => /^Open in (VS Code|VS Code Insiders|Cursor)$/.test(item)), items.join())
  check('and nothing else that opens it with a program here, nor a trash there', !items.some((item) => /^(Move|Reveal|Copy$|Save)/.test(item)), items.join())
  await shot('files-menu')
  await menu.locator('.menu-item').filter({ hasText: /^Copy path$/ }).click()
  const copied = () => app.evaluate(() => globalThis.oyakataTestClipboard)
  check('the path copied is the one it has there', await until(async () => (await copied()) === `${place.replace(/^[a-z]+:\/\/[^/]+/, '').replace(/^\/(?=[A-Z]:)/, '')}/a.txt`), await copied())

  const { opened, forget } = openedBy(app)
  await forget()
  await row('a.txt').click({ button: 'right' })
  await menu.locator('.menu-item').filter({ hasText: /^Open in VS Code$/ }).click()
  check('VS Code opens the file there, not as a folder', await until(async () => (await opened())?.path === `${addressOf(place)}/a.txt:1`), JSON.stringify(await opened()))
  await forget()

  // A folder is made, then a file in it, which gets another name, and both are deleted.
  const choose = async (path, label) => {
    await row(path).click({ button: 'right' })
    await menu.locator('.menu-item').filter({ hasText: new RegExp(`^${label}…`) }).click()
  }
  const dialog = page.locator('.file-tree-dialog')
  const name = async (text) => {
    await dialog.locator('input').fill(text)
    await dialog.locator('input').press('Enter')
  }
  const isThere = (sub, wanted) => page.evaluate(async ([at, sub, wanted]) => !!(await window.oyakata.folderEntries(at, sub))?.entries.some((e) => e.name === wanted), [place, sub, wanted])
  await choose('docs', 'New folder')
  await name('drafts')
  check('a folder is made there', (await until(() => row('docs/drafts').isVisible(), 30_000)) && (await isThere('docs', 'drafts')), await text())
  await choose('docs/drafts', 'New file')
  await name('first.txt')
  check('and a file in it, which opens', (await until(() => row('docs/drafts/first.txt').isVisible(), 30_000)) && (await until(() => page.locator('.pane').getByText('first.txt').first().isVisible())) && (await isThere('docs/drafts', 'first.txt')), await text())
  await choose('docs/drafts/first.txt', 'Rename')
  await name('second.txt')
  check('it gets another name there', (await until(() => row('docs/drafts/second.txt').isVisible(), 30_000)) && !(await isThere('docs/drafts', 'first.txt')), await text())
  // Deleted, or given another name, before what was typed in it is saved.
  const gone = editor.getByText('This file was deleted on disk. Your edits are kept here.')
  for (const [what, take] of [['renamed', (at) => window.oyakata.renameFolderEntry(at, 'docs/drafts/second.txt', 'third.txt')], ['deleted', (at) => window.oyakata.deleteFarEntry(at, 'docs/drafts/third.txt')]]) {
    const path = what === 'renamed' ? 'docs/drafts/second.txt' : 'docs/drafts/third.txt'
    await row(path).dblclick({ timeout: 30_000 })
    await until(async () => (await page.locator('.pane').getByText(path.split('/').at(-1)).count()) > 0 && (await lines()).trim() === '', 30_000)
    await editor.locator('.view-lines').click()
    await page.keyboard.type(`typed before it was ${what}`)
    await page.evaluate(take, place)
    check(`what is typed in a file that is ${what} meanwhile is kept, and it says so`, (await until(() => gone.isVisible(), 30_000)) && (await lines()).includes(`typed before it was ${what}`), await editor.innerText())
    if (what === 'renamed') {
      check('the file under its new name has none of it', (await page.evaluate(async (at) => (await window.oyakata.readTextFile(`${at}/docs/drafts/third.txt`)).text, place)) === '')
    }
    await editor.getByRole('button', { name: 'Save it again' }).click()
    check('and it is saved anew when asked', await until(async () => (await page.evaluate(async ([at, path]) => (await window.oyakata.readTextFile(`${at}/${path}`)).text, [place, path])) === `typed before it was ${what}`, 20_000))
  }
  await choose('docs/drafts', 'Delete permanently')
  check('deleting says that it is for good, and from which machine', /everything in it from .+\? This cannot be undone\./.test(await dialog.innerText()), await dialog.innerText())
  await shot('files-delete')
  await page.keyboard.press('Enter')
  check('Enter as it opens closes it, and nothing is deleted', (await until(async () => (await dialog.count()) === 0)) && await isThere('docs/drafts', 'second.txt'))
  await choose('docs/drafts', 'Delete permanently')
  await dialog.getByRole('button', { name: 'Delete permanently' }).click()
  check('and it is deleted with what is in it', (await until(async () => (await row('docs/drafts').count()) === 0, 30_000)) && !(await isThere('docs', 'drafts')), await text())

  await row('picture.svg').click()
  const viewer = page.locator('.image-viewer')
  check('a picture shows in the viewer', await until(async () => (await viewer.locator('img').evaluateAll((all) => all.some((img) => img.naturalWidth === 40))), 30_000))
  check('with no program here offered for it', (await viewer.getByText('Open in another app').count()) === 0)
  await viewer.locator('img').last().click({ button: 'right' })
  await menu.waitFor()
  const offered = await menu.innerText()
  check('nor saving a copy from its menu', /Copy path/.test(offered) && !/Save as/.test(offered), offered)
  await page.keyboard.press('Escape')
  await until(async () => (await menu.count()) === 0)
  await page.keyboard.press('Escape')
  await until(async () => (await viewer.count()) === 0)
  await row('large.png').click()
  check('one the viewer does not take says so in the editor', await until(() => editor.getByText('This file is too large to open here.').isVisible(), 30_000), await page.locator('.pane').first().innerText().catch(() => ''))

  // Opened already, by the folder made in it.
  await row('docs/guide.md').click({ timeout: 30_000 })
  await page.getByRole('button', { name: 'Preview', exact: true }).click({ timeout: 10_000 }).catch(() => {})
  await page.locator('.file-preview').getByRole('link', { name: 'the first file' }).click({ timeout: 30_000 })
  check('a link in the preview of a document in a folder below opens the file it names', await until(async () => /three/.test(await lines()), 30_000), await page.locator('.pane').first().innerText().catch(() => ''))
  await row('binary.dat').click()
  check('one that is not text says so', await until(() => editor.getByText('This file is not text.').isVisible(), 30_000), await editor.innerText().catch(() => 'no editor'))
  await row('long.log').click()
  check('nor does a very large one open', await until(() => editor.getByText('This file is too large to open here.').isVisible(), 30_000), await editor.innerText().catch(() => 'no editor'))

  // Downloaded from its tab, over one the person chose to have replaced, and from the menu of the list.
  const saves = join(tempFolder('far-saves-'), 'saved here')
  mkdirSync(saves)
  const shelf = side.locator('.web-download')
  const saved = (name) => (existsSync(join(saves, name)) ? readFileSync(join(saves, name), 'utf8') : null)
  writeFileSync(join(saves, 'log here.txt'), 'what was there before')
  await downloadTo(app, join(saves, 'log here.txt'))
  await editor.getByRole('button', { name: 'Download…' }).click()
  check('a file too large to open is downloaded from its tab', (await until(async () => /Completed/.test(await shelf.filter({ hasText: 'log here.txt' }).innerText()), 60_000)) && saved('log here.txt') === 'a line of a log\n'.repeat(350_000), `${await text()} ${saved('log here.txt')?.length}`)
  await downloadTo(app, join(saves, 'binary.dat'))
  await choose('binary.dat', 'Download')
  check('and one from the list, as it is there', (await until(async () => /Completed/.test(await shelf.filter({ hasText: 'binary.dat' }).innerText()), 60_000)) && saved('binary.dat') === 'a\0b', `${await text()} ${JSON.stringify(saved('binary.dat'))}`)
  check('it can be shown in its folder, and is not offered to be opened', (await shelf.first().getByRole('button', { name: 'Show in folder' }).isVisible()) && (await shelf.getByRole('button', { name: 'Open', exact: true }).count()) === 0, await text())
  check('with nothing else left beside them', readdirSync(saves).sort().join() === 'binary.dat,log here.txt', readdirSync(saves).join())
  await shot('files-downloaded')
  for (let left = 2; left; left--) {
    await shelf.first().getByRole('button', { name: 'Dismiss download' }).click()
    await until(async () => (await shelf.count()) === left - 1)
  }
  check('their rows go when they are dismissed', (await shelf.count()) === 0, await text())
  await row('docs').click({ button: 'right' })
  await menu.waitFor()
  check('a folder is not offered for it', !/Download/.test(await menu.innerText()), await menu.innerText())
  await page.keyboard.press('Escape')
  await until(async () => (await menu.count()) === 0)

  const refused = await page.evaluate(async (at) => {
    const above = at.slice(0, at.lastIndexOf('/'))
    return {
      above: await window.oyakata.folderEntries(above, ''),
      up: await window.oyakata.folderEntries(at, '..'),
      outside: await window.oyakata.readTextFile(`${above}/other.txt`),
      written: await window.oyakata.writeTextFile(`${above}/other.txt`, 'x', null, false),
      stale: await window.oyakata.writeTextFile(`${at}/a.txt`, 'x', 'not what is there', false),
      made: await window.oyakata.createFolderEntry(at, '..', 'made.txt', false),
      renamed: await window.oyakata.renameFolderEntry(at, '../other.txt', 'b.txt'),
      gone: await window.oyakata.deleteFarEntry(at, '../other.txt'),
      top: await window.oyakata.deleteFarEntry(at, ''),
      trashed: await window.oyakata.trashFolderEntry(at, 'a.txt'),
    }
  }, place)
  check('nothing outside the folder is read, written, made, renamed or deleted, nor the folder itself', refused.above === null && refused.up === null && refused.outside.error === 'unreadable' && refused.written.error === 'failed' && refused.stale.error === 'changed' && !!refused.made.error && !!refused.renamed.error && refused.gone === 'failed' && refused.top === 'failed' && refused.trashed === false, JSON.stringify(refused))
}
